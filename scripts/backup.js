// Encrypted, consistent database backup.
//   npm run backup                 -> data/backups/jewelry-YYYYMMDD-HHMMSS.sjb  (keeps the newest BACKUP_KEEP, default 14)
// Format: "SJB1" | salt(16) | iv(12) | tag(16) | AES-256-GCM(gzip(sqlite file)). Key = scrypt(BACKUP_PASSPHRASE or APP_SECRET).
// Store copies OFF this machine (another disk / cloud drive). Without the passphrase/APP_SECRET a backup cannot be opened.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../server/config.js';

export const MAGIC = Buffer.from('SJB1');
export const passphrase = () => process.env.BACKUP_PASSPHRASE || config.secret;
export const deriveKey = (salt) => crypto.scryptSync(passphrase(), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });

export function encryptBuffer(plain) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', deriveKey(salt), iv);
  const ct = Buffer.concat([c.update(zlib.gzipSync(plain, { level: 9 })), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), ct]);
}

export function backupNow({ dir = process.env.BACKUP_DIR || path.join(path.dirname(config.dbPath), 'backups'), keep = +(process.env.BACKUP_KEEP || 14) } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.tmp-${crypto.randomBytes(6).toString('hex')}.db`);
  const src = new DatabaseSync(config.dbPath);
  try { src.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); } finally { src.close(); }   // consistent snapshot, safe while the site runs
  const out = path.join(dir, `jewelry-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.sjb`);
  try { fs.writeFileSync(out, encryptBuffer(fs.readFileSync(tmp)), { mode: 0o600 }); } finally { fs.rmSync(tmp, { force: true }); }
  const all = fs.readdirSync(dir).filter((f) => /^jewelry-\d{14}\.sjb$/.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - keep))) fs.rmSync(path.join(dir, f), { force: true });
  return out;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('backup.js')) {
  try {
    const f = backupNow();
    console.log(`Backup written: ${f}\nCopy it somewhere safe (another disk or cloud). Keep your APP_SECRET / BACKUP_PASSPHRASE: you need it to restore.`);
  } catch (e) { console.error('Backup failed:', e.message); process.exit(1); }
}
