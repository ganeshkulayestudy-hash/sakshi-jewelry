// Go-live gate and internet-facing guards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { checkProd } from '../server/preflight.js';

const PORT = 3994, BASE = `http://localhost:${PORT}`;
Object.assign(process.env, { DB_PATH: path.join(os.tmpdir(), `sj-prod-${process.pid}.db`), NODE_ENV: 'development', PORT: String(PORT), SITE_URL: BASE,
  RAZORPAY_KEY_ID: '', RAZORPAY_WEBHOOK_SECRET: '', BREACH_CHECK: '0', REQUIRE_OTP: '0' });

const good = () => ({
  isProd: true, siteUrl: 'https://shop.sakshijewelry.in', secret: 'k3Jx9QwLm2Zp7RtYv4Bn8Hc1Dg5Fs6Aa0Ue3Oi9Xz7Wq2Er4Ty6Ui8Op', trustProxy: 1,
  razorpay: { enabled: true, keyId: 'rzp_live_abcdefgh1234', webhookSecret: 'webhook-secret-123456' }, otp: { provider: 'twilio', required: true, twilio: { sid: 'AC1', token: 't', from: '+911', service: '' } },
  breachCheck: true, adminAllowedIps: ['203.0.113.7'], securityContact: 'mailto:sec@x.in', dbPath: '/var/lib/sj/jewelry.db' });
const env = { BACKUP_PASSPHRASE: 'a-different-long-passphrase' };

test('a fully configured production setup has no blockers', () => {
  const r = checkProd(good(), env);
  assert.deepEqual(r.errors, []); assert.deepEqual(r.warnings, []);
});
test('each unsafe production setting is a blocker', () => {
  const bad = (mut) => { const c = good(); mut(c); return checkProd(c, env).errors.length; };
  assert.ok(bad((c) => { c.siteUrl = 'http://shop.in'; }), 'http site');
  assert.ok(bad((c) => { c.siteUrl = 'https://localhost:3000'; }), 'local site');
  assert.ok(bad((c) => { c.secret = 'short'; }), 'weak secret');
  assert.ok(bad((c) => { c.secret = 'a'.repeat(64); }), 'low-entropy secret');
  assert.ok(bad((c) => { c.trustProxy = 0; }), 'no proxy');
  assert.ok(bad((c) => { c.razorpay.enabled = false; }), 'no razorpay');
  assert.ok(bad((c) => { c.razorpay.webhookSecret = ''; }), 'no webhook secret');
  assert.ok(bad((c) => { c.otp.provider = 'console'; }), 'console sms');
  assert.ok(bad((c) => { c.otp.twilio.sid = ''; }), 'twilio keys missing');
  assert.ok(bad((c) => { c.otp.required = false; }), 'otp off');
  assert.ok(bad((c) => { c.isProd = false; }), 'not production');
});
test('test keys and missing extras only warn', () => {
  const c = good(); c.razorpay.keyId = 'rzp_test_abcdefgh1234'; c.adminAllowedIps = []; c.securityContact = '';
  const r = checkProd(c, {});
  assert.equal(r.errors.length, 0); assert.ok(r.warnings.length >= 4);
});

let server;
before(async () => { const { createApp } = await import('../server/app.js'); server = createApp().listen(PORT); await new Promise((r) => server.once('listening', r)); });
after(() => server?.close());
const raw = (method, p, headers = {}) => new Promise((resolve, reject) => {
  import('node:http').then(({ default: http }) => {
    const rq = http.request({ host: 'localhost', port: PORT, method, path: p, headers }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b })); });
    rq.on('error', reject); rq.end();
  });
});

test('health probe, robots.txt and method filtering', async () => {
  assert.equal((await raw('GET', '/healthz')).body, 'ok');
  const rb = await raw('GET', '/robots.txt'); assert.match(rb.body, /Disallow: \/admin/); assert.match(rb.body, /Disallow: \/api\//);
  assert.equal((await raw('TRACE', '/')).status, 405);
  assert.equal((await raw('PUT', '/index.html')).status, 405);
  assert.equal((await raw('DELETE', '/')).status, 405);
});
test('Host header must match SITE_URL', async () => {
  assert.equal((await raw('GET', '/api/products', { Host: 'evil.example.com' })).status, 421);
  assert.equal((await raw('GET', '/api/products')).status, 200);
});
test('admin page is never cached or indexed; powered-by hidden', async () => {
  const r = await raw('GET', '/admin');
  assert.match(r.headers['cache-control'], /no-store/); assert.match(r.headers['x-robots-tag'], /noindex/); assert.equal(r.headers['x-powered-by'], undefined);
});
