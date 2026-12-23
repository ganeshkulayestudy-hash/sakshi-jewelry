// Usage: npm run preflight        (checks your .env as it will behave in PRODUCTION; changes nothing)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.NODE_ENV = 'production';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!fs.existsSync(path.join(root, '.env')) && !process.env.APP_SECRET) { console.error('No .env file found. Copy .env.example to .env and fill it in first.'); process.exit(1); }
const { config } = await import('../server/config.js');
const { checkProd, printReport } = await import('../server/preflight.js');
const r = checkProd(config);
console.log('\nSakshi Jewelry - go-live check\n');
if (!r.errors.length && !r.warnings.length) console.log('  All good.');
printReport(r, console.log);
try {                                            // is there a real admin with two-factor?
  const { db } = await import('../server/db.js');
  const a = db.prepare("SELECT COUNT(*) n, SUM(totp_secret_enc IS NOT NULL) t FROM users WHERE role='admin'").get();
  if (!a.n) { console.log('  BLOCKER  No admin account yet. Run: npm run create-admin -- you@yourdomain.in "Your Name"'); r.errors.push('admin'); }
  else if (!a.t) { console.log('  BLOCKER  An admin account has no 2-factor key. Re-run create-admin for it.'); r.errors.push('2fa'); }
  const p = db.prepare('SELECT COUNT(*) n FROM products').get().n;
  if (!p) console.log('  warning  The catalogue is empty. Add your products in the admin panel.');
  else console.log('  note     The database holds ' + p + ' products. If they are the sample products from "npm run seed", replace them with your own before launch.');
} catch (e) { console.log('  note     Could not read the database (' + e.message + ').'); }
console.log(r.errors.length ? '\n  NOT READY: fix the BLOCKER lines above, then run this again.\n' : '\n  READY: no blockers. Review any warnings, then follow docs/GO-LIVE.md.\n');
process.exit(r.errors.length ? 1 : 0);
