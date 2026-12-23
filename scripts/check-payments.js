// Usage: npm run check-payments            (offline checks of your .env)
//        npm run check-payments -- --live  (also asks Razorpay to confirm your keys work; creates nothing, charges nothing)
import { config } from '../server/config.js';
import { ping } from '../server/razorpay.js';

const rz = config.razorpay; const out = []; let bad = 0;
const row = (ok, msg, fix) => { out.push(`${ok === true ? '  OK  ' : ok === 'warn' ? ' WARN ' : ' FAIL '} ${msg}${ok !== true && fix ? `\n         -> ${fix}` : ''}`); if (ok === false) bad++; };

const idOk = /^rzp_(test|live)_[A-Za-z0-9]{8,}$/.test(rz.keyId);
const mode = rz.keyId.startsWith('rzp_live_') ? 'LIVE' : rz.keyId.startsWith('rzp_test_') ? 'TEST' : '?';
row(!!rz.keyId, 'RAZORPAY_KEY_ID is set', 'Dashboard -> Account & Settings -> API Keys -> Generate Key');
if (rz.keyId) row(idOk, `Key ID looks valid (${mode} mode)`, 'It should look like rzp_test_xxxxxxxx or rzp_live_xxxxxxxx');
row(rz.keySecret.length >= 20, 'RAZORPAY_KEY_SECRET is set', 'Shown once when you generate the key; regenerate if lost');
row(!!rz.webhookSecret && rz.webhookSecret.length >= 12, 'RAZORPAY_WEBHOOK_SECRET is set (12+ chars)', 'You choose it when you add the webhook in the dashboard; paste the same value here');
row(!/^https?:\/\/(localhost|127\.)/.test(config.siteUrl) || mode !== 'LIVE', 'SITE_URL is a public address for live payments', 'Live mode needs your real https:// domain');
if (mode === 'LIVE') {
  row(config.isProd, 'NODE_ENV=production for live payments', 'Set NODE_ENV=production in .env');
  row(config.siteUrl.startsWith('https://'), 'SITE_URL uses https://', 'Live payments must run over HTTPS');
} else if (mode === 'TEST') row('warn', 'TEST keys: no real money moves. Switch to rzp_live_ keys only after KYC is approved.');
out.push(`\n  Webhook URL to enter in Razorpay:  ${config.siteUrl}/api/payments/webhook`);
out.push('  Events to tick:                    payment.captured, payment.authorized, payment.failed, refund.processed');

if (process.argv.includes('--live')) {
  if (!rz.enabled) row(false, 'Cannot reach Razorpay without keys');
  else try { await ping(); row(true, 'Razorpay accepted your key ID + secret'); } catch (e) { row(false, `Razorpay rejected the request (${e.status || 'network'}): ${e.message}`, 'Check the keys, and that this PC can reach api.razorpay.com'); }
}
console.log('\nPayment gateway check\n' + out.join('\n') + `\n\n${bad ? `${bad} problem(s) to fix.` : 'All checks passed.'}\n`);
process.exit(bad ? 1 : 0);
