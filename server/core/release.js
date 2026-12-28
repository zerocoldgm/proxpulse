// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENT_VERSION } from '../agent/report.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO = 'zerocoldgm/proxpulse';
const CACHE_MS = 6 * 60 * 60 * 1000;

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

/**
 * Controllo aggiornamenti del software ProxPulse (VPS) verso GitHub Releases / branch main.
 * Non invia mai dati dei server; memorizza l'esito in cache per 6 ore; in modalità demo non esce su internet.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.demo]
 * @param {typeof fetch} [opts.fetcher]
 * @param {() => number} [opts.now]
 * @param {string} [opts.currentVersion]
 * @param {string | null} [opts.currentCommit]
 */
export function createReleaseChecker({
  demo = false,
  fetcher = fetch,
  now = Date.now,
  currentVersion = readPackageVersion(),
  currentCommit = readCurrentCommit(),
} = {}) {
  /** @type {any} */
  let cached = null;
  let checkedAtMs = 0;

  const baseInfo = () => ({
    currentVersion,
    currentCommit,
    agentVersion: AGENT_VERSION,
    repoUrl: `https://github.com/${REPO}`,
    updateCommand: 'proxpulse-update',
    fallbackCommand: 'sudo bash /opt/proxpulse/deploy/update.sh',
  });

  /** Restituisce l'ultimo stato noto senza bloccare su chiamate di rete. */
  function status() {
    if (cached) return cached;
    return {
      ...baseInfo(),
      latestTag: null,
      latestCommit: null,
      latestUrl: null,
      latestDate: null,
      updateAvailable: false,
      checkedAt: null,
      checkError: null,
      demo,
    };
  }

  /** Interroga GitHub (Releases, con fallback all'ultimo commit su main) rispettando la cache di 6 ore. */
  async function check({ force = false } = {}) {
    if (demo) {
      cached = {
        ...baseInfo(),
        latestTag: `v${currentVersion}`,
        latestCommit: currentCommit,
        latestUrl: `https://github.com/${REPO}`,
        latestDate: new Date(now()).toISOString(),
        updateAvailable: false,
        checkedAt: new Date(now()).toISOString(),
        checkError: null,
        demo: true,
      };
      checkedAtMs = now();
      return cached;
    }
    if (!force && cached && now() - checkedAtMs < CACHE_MS) return cached;

    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': `ProxPulse/${currentVersion}`,
    };

    try {
      const relRes = await fetcher(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (relRes.ok) {
        const rel = await relRes.json();
        const tag = typeof rel.tag_name === 'string' ? rel.tag_name : null;
        const updateAvailable = Boolean(tag && isNewerSemver(currentVersion, tag));
        cached = {
          ...baseInfo(),
          latestTag: tag,
          latestCommit: null,
          latestUrl: typeof rel.html_url === 'string' ? rel.html_url : `https://github.com/${REPO}/releases`,
          latestDate: typeof rel.published_at === 'string' ? rel.published_at : null,
          updateAvailable,
          checkedAt: new Date(now()).toISOString(),
          checkError: null,
          demo: false,
        };
        checkedAtMs = now();
        return cached;
      }

      // Nessuna release formale pubblicata: confronta con l'ultimo commit su main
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
      cached = {
        ...baseInfo(),
        latestTag: null,
        latestCommit: sha,
        latestUrl: typeof c.html_url === 'string' ? c.html_url : `https://github.com/${REPO}/commits/main`,
        latestDate: typeof c.commit?.committer?.date === 'string' ? c.commit.committer.date : null,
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
  }

  return { status, check };
}
