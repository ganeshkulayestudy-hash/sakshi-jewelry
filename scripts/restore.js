// Decrypt a backup to a NEW file (never overwrites the live database).
//   npm run restore -- data/backups/jewelry-20261221120000.sjb [output.db]
// Then stop the site, review the file, and replace data/jewelry.db yourself if you really want to roll back.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { MAGIC, deriveKey } from './backup.js';

export function decryptBuffer(buf) {
  if (buf.length < 48 || !buf.subarray(0, 4).equals(MAGIC)) throw new Error('Not a Sakshi Jewelry backup file.');
  const salt = buf.subarray(4, 20), iv = buf.subarray(20, 32), tag = buf.subarray(32, 48), ct = buf.subarray(48);
  const d = crypto.createDecipheriv('aes-256-gcm', deriveKey(salt), iv); d.setAuthTag(tag);
  try { return zlib.gunzipSync(Buffer.concat([d.update(ct), d.final()])); }
  catch { throw new Error('Cannot decrypt: wrong passphrase/APP_SECRET, or the file is damaged or tampered with.'); }
}

if (process.argv[1]?.endsWith('restore.js')) {
  const [inp, outArg] = process.argv.slice(2);
  if (!inp) { console.error('Usage: npm run restore -- <backup.sjb> [output.db]'); process.exit(1); }
  const out = outArg || inp.replace(/\.sjb$/, '') + '.restored.db';
  if (fs.existsSync(out)) { console.error(`Refusing to overwrite ${out}. Choose another output name.`); process.exit(1); }
  try { fs.writeFileSync(out, decryptBuffer(fs.readFileSync(inp)), { mode: 0o600, flag: 'wx' }); console.log(`Restored to ${out}\nThe live database was NOT touched.`); }
  catch (e) { console.error(e.message); process.exit(1); }
}
