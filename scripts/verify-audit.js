// Walks the tamper-evident audit chain and reports the first broken/edited/removed row.  npm run verify-audit
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { config } from '../server/config.js';
import { auditKey } from '../server/security.js';

export function verifyChain(db) {
  const h = (prev, r) => crypto.createHmac('sha256', auditKey)
    .update([prev, r.ts, r.user_id ?? '', r.action, r.ip ?? '', r.detail ?? ''].join('\u001f')).digest('hex');
  let prev = 'GENESIS', n = 0, legacy = 0;
  for (const r of db.prepare('SELECT * FROM audit_log ORDER BY id').all()) {
    if (r.hash == null) { if (n) return { ok: false, at: r.id, reason: 'unchained row after chain start' }; legacy++; continue; }
    if (r.prev_hash !== prev) return { ok: false, at: r.id, reason: 'row removed or reordered (previous hash does not match)' };
    if (h(prev, r) !== r.hash) return { ok: false, at: r.id, reason: 'row content was modified' };
    prev = r.hash; n++;
  }
  return { ok: true, rows: n, legacy };
}

if (process.argv[1]?.endsWith('verify-audit.js')) {
  const db = new DatabaseSync(config.dbPath, { readOnly: true });
  const r = verifyChain(db);
  if (r.ok) console.log(`Audit log intact: ${r.rows} chained entries verified${r.legacy ? ` (+${r.legacy} older unchained)` : ''}.`);
  else { console.error(`AUDIT LOG TAMPERING DETECTED at entry #${r.at}: ${r.reason}`); process.exit(2); }
}
