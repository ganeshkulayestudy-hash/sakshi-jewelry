import { config } from './config.js';
import { createApp } from './app.js';
import { checkProd, printReport } from './preflight.js';
import fs from 'node:fs';
import path from 'node:path';

if (config.isProd) {                                       // refuse to go live half-configured
  const r = checkProd(config);
  if (r.errors.length) { console.error('\nNot starting: this server is not safe to put on the internet yet.\n'); printReport(r); console.error('\nRun "npm run preflight" for the full report.\n'); process.exit(1); }
  printReport({ errors: [], warnings: r.warnings }, console.warn);
  if (process.platform !== 'win32') for (const p of [config.dbPath, path.dirname(config.dbPath), config.uploadDir]) try { fs.chmodSync(p, fs.statSync(p).isDirectory() ? 0o700 : 0o600); } catch {}   // only this OS user can read the data
}

const app = createApp();
const server = app.listen(config.port, process.env.HOST || (config.isProd ? '127.0.0.1' : undefined), () => {
  console.log(`\n  Sakshi Jewelry running at ${config.siteUrl}  (${config.isProd ? 'production' : 'development'})`);
  if (!config.isProd) console.log('  Dev mode: demo payments ' + (config.demoPayments && !config.razorpay.enabled ? 'ON' : 'off') + '\n');
});
server.maxHeadersCount = 50; server.requestTimeout = 15000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000; // slow-loris protection
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => server.close(() => process.exit(0)));
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e?.message));
process.on('uncaughtException', (e) => { console.error('[uncaughtException]', e?.message); process.exit(1); });   // let the supervisor (systemd/Docker) restart a clean process
