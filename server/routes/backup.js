import { Router } from 'express';
import {
  BackupError,
  autoBackupStatus,
  backupFileName,
  backupFilePath,
  createBackup,
  listBackupFiles,
  openBackup,
  restoreServers,
  runAutoBackup,
} from '../core/backup.js';
import {
  clearDisabledIssues,
  emailReady,
  getPublicOffsite,
  saveOffsite,
  testWebdav,
  validateOffsite,
} from '../core/offsite.js';
import { getSetting, setSetting } from '../core/settings.js';
import { log } from '../lib/log.js';

export const AGENT_MOVE_KEY = 'agentMoveTo';
const URL_RE = /^https?:\/\/[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/;

const fail = (res, err) => {
  if (err instanceof BackupError) return res.status(400).json({ error: err.message });
  throw err;
};

/**
 * Backup, ripristino e spostamento degli agent su un nuovo indirizzo.
 * Le operazioni che leggono o cambiano i token chiedono di nuovo la password.
 */
export function backupRoutes({ auth }) {
  const r = Router();

  r.get('/backup', (_req, res) => {
    res.json({
      auto: { ...autoBackupStatus(), files: listBackupFiles() },
      offsite: { ...getPublicOffsite(), emailReady: emailReady() },
      agentMoveTo: getSetting(AGENT_MOVE_KEY),
    });
  });

  /** Destinazioni della copia esterna (WebDAV, email). */
  r.put('/backup/offsite', (req, res) => {
    const { errors, value } = validateOffsite(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join('. ') });
    saveOffsite(value);
    clearDisabledIssues(value);
    res.json({ offsite: { ...getPublicOffsite(), emailReady: emailReady() } });
  });

  /** Prova la cartella WebDAV con i dati del form (password vuota = quella salvata). */
  r.post('/backup/offsite/test', async (req, res) => {
    const { errors, value } = validateOffsite({
      webdav: { ...req.body?.webdav, enabled: true },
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
    setSetting(AGENT_MOVE_KEY, url);
    log.security('agent_move_set', req.ip);
    res.json({ agentMoveTo: url });
  });

  r.delete('/backup/agent-move', (req, res) => {
    setSetting(AGENT_MOVE_KEY, null);
    res.json({ agentMoveTo: null });
  });

  return r;
}
