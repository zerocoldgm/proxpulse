import { Router } from 'express';
import { BackupError, MAX_FILE_BYTES, backupFileName, openBackup } from '../core/backup.js';
import { testWebdav } from '../core/offsite.js';
import { AGENT_MOVE_KEY } from '../core/settings.js';
import { log } from '../lib/log.js';

const URL_RE = /^https?:\/\/[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/;
/** Corpo della richiesta di ripristino: il file di backup (vedi MAX_FILE_BYTES) più il resto del JSON. */
export const RESTORE_BODY_LIMIT = MAX_FILE_BYTES + 64 * 1024;

const fail = (res, err) => {
  if (err instanceof BackupError) return res.status(400).json({ error: err.message });
  throw err;
};

/**
 * Backup, ripristino e spostamento degli agent su un nuovo indirizzo.
 * Le operazioni che leggono o cambiano i token chiedono di nuovo la password.
 */
export function backupRoutes({ auth, backups, offsite, settings }) {
  const r = Router();
  const {
    autoBackupStatus,
    backupFilePath,
    createBackup,
    listBackupFiles,
    restoreServers,
    runAutoBackup,
    verifyBackupFile,
  } = backups;
  const offsiteView = () => ({ ...offsite.getPublicOffsite(), emailReady: offsite.isEmailReady() });

  r.get('/backup', (_req, res) => {
    res.json({
      auto: { ...autoBackupStatus(), files: listBackupFiles() },
      offsite: offsiteView(),
      agentMoveTo: settings.get(AGENT_MOVE_KEY),
    });
  });

  /** Destinazioni della copia esterna (WebDAV, email). */
  r.put('/backup/offsite', (req, res) => {
    const { errors, value } = offsite.validate(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    offsite.saveOffsite(value);
    offsite.clearDisabledIssues(value);
    res.json({ offsite: offsiteView() });
  });

  /** Prova la cartella WebDAV con i dati del form (password vuota = quella salvata solo se origine e utente coincidono). */
  r.post('/backup/offsite/test', async (req, res) => {
    const incoming = req.body?.webdav && typeof req.body.webdav === 'object' ? req.body.webdav : {};
    if (!String(incoming.password || '').trim()) {
      const saved = offsite.getOffsite().webdav;
      if (saved.password) {
        let sameOrigin;
        try {
          sameOrigin =
            Boolean(saved.url) &&
            new URL(String(incoming.url || '').trim()).origin === new URL(saved.url).origin;
        } catch {
          sameOrigin = false;
        }
        const sameUser = String(incoming.user || '').trim() === saved.user;
        if (!sameOrigin || !sameUser) {
          return res
            .status(400)
            .json({ error: 'Inserisci la password WebDAV per provare un indirizzo o un utente diverso' });
        }
      }
    }
    const { errors, value } = offsite.validate({
      webdav: { ...incoming, enabled: true },
      email: { enabled: false },
    });
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    try {
      await testWebdav(value.webdav);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  /** Backup automatico adesso, con copia su tutte le destinazioni attive. */
  r.post('/backup/run', async (_req, res) => {
    if (!autoBackupStatus().enabled)
      return res.status(400).json({ error: 'Backup automatici disattivati: imposta BACKUP_PASSPHRASE' });
    try {
      const result = await runAutoBackup({ force: true });
      if (!result) return res.status(400).json({ error: 'Nessuna sede da salvare' });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: `Backup non riuscito: ${err.message}` });
    }
  });

  /** Verifica integrità crittografica (decifratura + controllo schema) dell'ultimo backup su disco. */
  r.post('/backup/verify', async (req, res) => {
    try {
      const verification = await verifyBackupFile(req.body?.name || null);
      res.json({ ok: true, verification, auto: { ...autoBackupStatus(), files: listBackupFiles() } });
    } catch (err) {
      fail(res, err);
    }
  });

  r.get('/backup/files/:name', (req, res) => {
    const file = backupFilePath(req.params.name);
    if (!file) return res.status(404).json({ error: 'Backup non trovato' });
    log.security('backup_downloaded', req.ip);
    res.download(file, req.params.name, { headers: { 'Cache-Control': 'no-store' } });
  });

  r.post('/backup/export', auth.requirePassword, async (req, res) => {
    try {
      const content = await createBackup(req.body?.passphrase);
      log.security('backup_exported', req.ip);
      res
        .type('application/octet-stream')
        .set('Cache-Control', 'no-store')
        .attachment(backupFileName())
        .send(content);
    } catch (err) {
      fail(res, err);
    }
  });

  r.post('/backup/restore', auth.requirePassword, async (req, res) => {
    try {
      const backup = await openBackup(req.body?.backup, req.body?.passphrase);
      const servers = restoreServers(backup);
      log.security('backup_restored', req.ip);
      res.json({ ok: true, servers, createdAt: backup.createdAt });
    } catch (err) {
      fail(res, err);
    }
  });

  r.put('/backup/agent-move', auth.requirePassword, (req, res) => {
    const url = String(req.body?.url || '')
      .trim()
      .replace(/\/+$/, '');
    if (!URL_RE.test(url))
      return res.status(400).json({ error: 'Indirizzo non valido (es. https://proxpulse.nuovodominio.it)' });
    if (!url.startsWith('https://') && req.body?.allowHttp !== true)
      return res.status(400).json({ error: 'Il nuovo indirizzo deve essere HTTPS' });
    settings.set(AGENT_MOVE_KEY, url);
    log.security('agent_move_set', req.ip);
    res.json({ agentMoveTo: url });
  });

  r.delete('/backup/agent-move', (req, res) => {
    settings.set(AGENT_MOVE_KEY, null);
    res.json({ agentMoveTo: null });
  });

  return r;
}
