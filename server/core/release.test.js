import test from 'node:test';
import assert from 'node:assert/strict';
import { createReleaseChecker, isNewerSemver } from './release.js';

test('isNewerSemver confronta correttamente versioni con o senza prefisso v', () => {
  assert.equal(isNewerSemver('0.1.0', 'v0.2.0'), true);
  assert.equal(isNewerSemver('0.1.0', 'v1.0.0'), true);
  assert.equal(isNewerSemver('1.2.0', 'v1.2.0'), false);
  assert.equal(isNewerSemver('1.2.1', 'v1.2.0'), false);
});

test('release checker: rileva release GitHub, usa la cache e gestisce fallback/errori', async () => {
  let calls = 0;
  const clock = 1000;
  const fetcher = async (url) => {
    calls++;
    if (String(url).includes('/releases/latest')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: 'v0.3.0',
          html_url: 'https://github.com/zerocoldgm/proxpulse/releases/tag/v0.3.0',
          published_at: '2026-12-28T10:00:00Z',
        }),
      };
    }
    throw new Error('unexpected');
  };

  const checker = createReleaseChecker({
    demo: false,
    fetcher: /** @type {any} */ (fetcher),
    now: () => clock,
    currentVersion: '0.1.0',
    currentCommit: 'abc1234',
  });

  const first = await checker.check();
  assert.equal(first.updateAvailable, true);
  assert.equal(first.latestTag, 'v0.3.0');
  assert.equal(calls, 1);

  // seconda chiamata entro 6 ore: usa la cache
  await checker.check();
  assert.equal(calls, 1);

  // con force=true ricontrolla subito
  await checker.check({ force: true });
  assert.equal(calls, 2);

  // fallback su commits/main se non esistono release formali (404)
  const fallbackChecker = createReleaseChecker({
    demo: false,
    currentVersion: '0.1.0',
    currentCommit: '1111111',
    fetcher: /** @type {any} */ (
      async (url) =>
        String(url).includes('/releases/latest')
          ? { ok: false, status: 404 }
          : {
              ok: true,
              status: 200,
              json: async () => ({
                sha: '2222222abcdef',
                html_url: 'https://github.com/zerocoldgm/proxpulse/commit/2222222',
                commit: { committer: { date: '2026-12-28T10:00:00Z' } },
              }),
            }
    ),
  });
  const fb = await fallbackChecker.check();
  assert.equal(fb.updateAvailable, true);
  assert.equal(fb.latestCommit, '2222222');

  // in modalità demo non esegue chiamate esterne
  let demoCalls = 0;
  const demoChecker = createReleaseChecker({
    demo: true,
    fetcher: /** @type {any} */ (
      async () => {
        demoCalls++;
        return { ok: false, status: 500 };
      }
    ),
  });
  const demoRes = await demoChecker.check({ force: true });
  assert.equal(demoCalls, 0);
  assert.equal(demoRes.updateAvailable, false);
  assert.ok(demoRes.commits.length >= 1);
});

test('versionHistory registra automaticamente le nuove build senza duplicare quella corrente', () => {
  const bag = new Map();
  const settings = { get: (k) => bag.get(k), set: (k, v) => bag.set(k, v) };

  const c1 = createReleaseChecker({ settings, currentVersion: '0.1.0', currentCommit: 'aaaa111' });
  assert.equal(c1.history().length, 1);
  // chiamate successive con la stessa build non duplicano la riga
  assert.equal(c1.history().length, 1);

  const c2 = createReleaseChecker({ settings, currentVersion: '0.2.0', currentCommit: 'bbbb222' });
  const h = c2.history();
  assert.equal(h.length, 2);
  assert.equal(h[0].version, '0.2.0');
  assert.equal(h[0].commit, 'bbbb222');
  assert.equal(h[1].version, '0.1.0');
});
