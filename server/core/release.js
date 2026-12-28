// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENT_VERSION } from '../agent/report.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO = 'zerocoldgm/proxpulse';
const CACHE_MS = 6 * 60 * 60 * 1000;
const ERROR_CACHE_MS = 10 * 60 * 1000;
const HISTORY_KEY = 'versionHistory';
const MAX_HISTORY = 20;

/** Legge la versione da package.json una sola volta. */
function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Legge l'identificativo del commit in esecuzione (da APP_COMMIT in Docker oppure git locale). */
function readCurrentCommit() {
  const fromEnv = (process.env.APP_COMMIT || '').trim();
  if (/^[0-9a-f]{7,40}$/i.test(fromEnv)) return fromEnv.slice(0, 7);
  try {
    const out = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    if (/^[0-9a-f]{7,12}$/i.test(out)) return out;
  } catch {
    /* non è un checkout git (es. container senza APP_COMMIT) */
  }
  return null;
}

/** Confronta due versioni semver tipo "1.2.3" / "v1.2.4". Restituisce true se `latest` è più recente. */
export function isNewerSemver(/** @type {string} */ current, /** @type {string} */ latest) {
  const parse = (/** @type {string} */ s) =>
    s
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(latest);
  for (let i = 0; i < Math.max(a.length, b.length, 3); i++) {
    const da = a[i] || 0;
    const db = b[i] || 0;
    if (db !== da) return db > da;
  }
  return false;
}

/** Converte una lista di commit dell'API GitHub nel formato compatto per il pannello. */
function mapCommits(/** @type {any[]} */ list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 8)
    .map((c) => ({
      sha: typeof c?.sha === 'string' ? c.sha.slice(0, 7) : '',
      message: String(c?.commit?.message || '')
        .split('\n')[0]
        .trim()
        .slice(0, 140),
      date: typeof c?.commit?.committer?.date === 'string' ? c.commit.committer.date : null,
      url: typeof c?.html_url === 'string' ? c.html_url : null,
    }))
    .filter((c) => c.sha && c.message);
}

/**
 * Controllo aggiornamenti del software ProxPulse (VPS) verso GitHub Releases / branch main,
 * con changelog dei commit e cronologia automatica delle versioni installate.
 * Non invia mai dati dei server; memorizza l'esito in cache per 6 ore; in modalità demo non esce su internet.
 *
 * @param {object} [opts]
 * @param {{ get: (key: string) => any, set: (key: string, value: any) => void }} [opts.settings]
 * @param {boolean} [opts.demo]
 * @param {typeof fetch} [opts.fetcher]
 * @param {() => number} [opts.now]
 * @param {string} [opts.currentVersion]
 * @param {string | null} [opts.currentCommit]
 */
export function createReleaseChecker({
  settings,
  demo = false,
  fetcher = fetch,
  now = Date.now,
  currentVersion = readPackageVersion(),
  currentCommit = readCurrentCommit(),
} = {}) {
  /** @type {any} */
  let cached = null;
  let checkedAtMs = 0;
  /** @type {Promise<any> | null} */
  let inFlight = null;
  let bootRecorded = false;

  const baseInfo = () => ({
    currentVersion,
    currentCommit,
    agentVersion: AGENT_VERSION,
    repoUrl: `https://github.com/${REPO}`,
    updateCommand: 'proxpulse-update',
    fallbackCommand: 'sudo bash /opt/proxpulse/deploy/update.sh',
  });

  /**
   * Registra automaticamente la build attuale nella cronologia quando la VPS parte con una versione o
   * un commit diverso dal precedente.
   * @returns {{ version: string, commit: string | null, agentVersion: number, seenAt: string }[]}
   */
  function history() {
    if (!settings) {
      return [
        {
          version: currentVersion,
          commit: currentCommit,
          agentVersion: AGENT_VERSION,
          seenAt: new Date(now()).toISOString(),
        },
      ];
    }
    const raw = settings.get(HISTORY_KEY);
    /** @type {{ version: string, commit: string | null, agentVersion: number, seenAt: string }[]} */
    const list = Array.isArray(raw) ? raw : [];
    if (!bootRecorded) {
      bootRecorded = true;
      const head = list[0];
      const same =
        head &&
        head.version === currentVersion &&
        (head.commit || null) === (currentCommit || null) &&
        head.agentVersion === AGENT_VERSION;
      if (!same) {
        const entry = {
          version: currentVersion,
          commit: currentCommit,
          agentVersion: AGENT_VERSION,
          seenAt: new Date(now()).toISOString(),
        };
        const next = [entry, ...list].slice(0, MAX_HISTORY);
        settings.set(HISTORY_KEY, next);
        return next;
      }
    }
    return list;
  }

  /** Restituisce l'ultimo stato noto senza bloccare su chiamate di rete. */
  function status() {
    if (cached) return cached;
    return {
      ...baseInfo(),
      latestTag: null,
      latestCommit: null,
      latestUrl: null,
      latestDate: null,
      releaseNotes: null,
      commits: [],
      behindCount: 0,
      updateAvailable: false,
      checkedAt: null,
      checkError: null,
      demo,
    };
  }

  /** Interroga GitHub (Releases + changelog commit su main) rispettando la cache di 6 ore. */
  async function check({ force = false } = {}) {
    if (demo) {
      const iso = new Date(now()).toISOString();
      cached = {
        ...baseInfo(),
        latestTag: `v${currentVersion}`,
        latestCommit: currentCommit,
        latestUrl: `https://github.com/${REPO}`,
        latestDate: iso,
        releaseNotes: null,
        commits: [
          {
            sha: currentCommit || '7e7c46e',
            message: 'Aggiornamenti sicuri con backup preventivo, verifica avvio e rollback automatico',
            date: iso,
            url: `https://github.com/${REPO}/commits/main`,
          },
          {
            sha: '6702e49',
            message: 'Cockpit visuale per sedi e singoli server con schede nodi e Bay dischi integrati',
            date: iso,
            url: `https://github.com/${REPO}/commits/main`,
          },
        ],
        behindCount: 0,
        updateAvailable: false,
        checkedAt: iso,
        checkError: null,
        demo: true,
      };
      checkedAtMs = now();
      return cached;
    }
    const ttl = cached?.checkError ? ERROR_CACHE_MS : CACHE_MS;
    if (!force && cached && now() - checkedAtMs < ttl) return cached;
    if (inFlight) return inFlight;

    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': `ProxPulse/${currentVersion}`,
    };

    const run = async () => {
      try {
        const relRes = await fetcher(`https://api.github.com/repos/${REPO}/releases/latest`, {
          headers,
          signal: AbortSignal.timeout(5000),
        });
        if (relRes.ok) {
          const rel = await relRes.json();
          const tag = typeof rel.tag_name === 'string' ? rel.tag_name : null;
          const updateAvailable = Boolean(tag && isNewerSemver(currentVersion, tag));
          const body = typeof rel.body === 'string' ? rel.body.trim().slice(0, 1500) : null;
          cached = {
            ...baseInfo(),
            latestTag: tag,
            latestCommit: null,
            latestUrl:
              typeof rel.html_url === 'string' ? rel.html_url : `https://github.com/${REPO}/releases`,
            latestDate: typeof rel.published_at === 'string' ? rel.published_at : null,
            releaseNotes: body || null,
            commits: [],
            behindCount: 0,
            updateAvailable,
            checkedAt: new Date(now()).toISOString(),
            checkError: null,
            demo: false,
          };
          checkedAtMs = now();
          return cached;
        }

        // Nessuna release formale pubblicata: confronta con main e raccoglie il changelog
        const commitRes = await fetcher(`https://api.github.com/repos/${REPO}/commits/main`, {
          headers,
          signal: AbortSignal.timeout(5000),
        });
        if (!commitRes.ok) throw new Error(`GitHub ha risposto HTTP ${commitRes.status}`);
        const c = await commitRes.json();
        const sha = typeof c.sha === 'string' ? c.sha.slice(0, 7) : null;
        const updateAvailable = Boolean(
          sha && currentCommit && sha.toLowerCase() !== currentCommit.toLowerCase(),
        );

        let commits = [];
        let behindCount = 0;
        if (updateAvailable && currentCommit) {
          try {
            const cmpRes = await fetcher(
              `https://api.github.com/repos/${REPO}/compare/${currentCommit}...main`,
              {
                headers,
                signal: AbortSignal.timeout(5000),
              },
            );
            if (cmpRes.ok) {
              const cmp = await cmpRes.json();
              behindCount = Number(cmp.ahead_by) || 0;
              commits = mapCommits([...(cmp.commits || [])].reverse());
            }
          } catch {
            /* changelog opzionale */
          }
        }
        if (!commits.length) {
          commits = mapCommits([c]);
        }

        cached = {
          ...baseInfo(),
          latestTag: null,
          latestCommit: sha,
          latestUrl: typeof c.html_url === 'string' ? c.html_url : `https://github.com/${REPO}/commits/main`,
          latestDate: typeof c.commit?.committer?.date === 'string' ? c.commit.committer.date : null,
          releaseNotes: null,
          commits,
          behindCount,
          updateAvailable,
          checkedAt: new Date(now()).toISOString(),
          checkError: null,
          demo: false,
        };
        checkedAtMs = now();
        return cached;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Controllo non riuscito';
        cached = {
          ...status(),
          checkedAt: new Date(now()).toISOString(),
          checkError: msg,
        };
        checkedAtMs = now();
        return cached;
      }
    };

    inFlight = run().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return { status, check, history };
}
