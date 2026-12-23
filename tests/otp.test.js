// Mobile-number sign-up with SMS OTP, 3-attempt lockout, OTP password reset. SMS goes to a local mock (Twilio-shaped).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const PORT = 3992, SMS = 3993, BASE = `http://localhost:${PORT}`;
Object.assign(process.env, {
  DB_PATH: path.join(os.tmpdir(), `sj-otp-${process.pid}.db`), NODE_ENV: 'development', AUTH_RATE_MAX: '500', PORT: String(PORT), SITE_URL: BASE,
  RAZORPAY_KEY_ID: '', RAZORPAY_WEBHOOK_SECRET: '', BREACH_CHECK: '0', OTP_COOLDOWN_MS: '300', OTP_IP_PER_HOUR: '500',
  SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+15005550006', TWILIO_API_BASE: `http://localhost:${SMS}`,
});
const sent = [];
const sms = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    sent.push({ auth: req.headers.authorization, url: req.url, form: Object.fromEntries(new URLSearchParams(b)) });
    res.writeHead(201, { 'Content-Type': 'application/json' }); res.end('{}');
  });
});
let server, db;
const j = (h = {}) => ({ 'Content-Type': 'application/json', Origin: BASE, ...h });
async function call(method, p, body, { cookie } = {}) {
  const r = await fetch(BASE + p, { method, headers: j(cookie ? { Cookie: cookie } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.getSetCookie?.().find((c) => c.startsWith('sid='));
  return { status: r.status, data: await r.json().catch(() => ({})), cookie: sc ? sc.split(';')[0] : null };
}
const lastCode = () => sent.at(-1).form.Body.match(/^(\d{6}) /)[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'Str0ngPass99xyz';

before(async () => {
  await new Promise((r) => sms.listen(SMS, r));
  const app = (await import('../server/app.js')).createApp(); db = (await import('../server/db.js')).db;
  server = app.listen(PORT);
});
after(() => { server.close(); sms.close(); setTimeout(() => process.exit(0), 100).unref(); });

test('OTP is sent by SMS to the +91 number; the code is not in the API response', async () => {
  const r = await call('POST', '/api/auth/otp/request', { phone: '9876501234', purpose: 'register' });
  assert.equal(r.status, 200); assert.ok(!JSON.stringify(r.data).match(/\d{6}/) || !r.data.dev_code);
  assert.equal(sent.length, 1); assert.equal(sent[0].form.To, '+919876501234'); assert.match(sent[0].form.Body, /^\d{6} is your Sakshi Jewelry/);
  assert.match(sent[0].auth, /^Basic /);
  const stored = db.prepare('SELECT * FROM otp_codes').get();
  assert.ok(!JSON.stringify(stored).includes(lastCode()), 'only a hash of the code is stored');
});

test('registration needs the right code; wrong codes die after 5 tries; code works once', async () => {
  const code = lastCode(); const good = { name: 'Asha Rao', phone: '9876501234', password: PW };
  assert.equal((await call('POST', '/api/auth/register', { ...good, otp: code === '000000' ? '111111' : '000000' })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', good)).status, 400, 'otp is mandatory');
  assert.equal((await call('POST', '/api/auth/register', { ...good, phone: '9876509999', otp: code })).status, 400, 'code is bound to its number');
  const ok = await call('POST', '/api/auth/register', { ...good, otp: code });
  assert.equal(ok.status, 201, JSON.stringify(ok.data)); assert.equal(ok.data.user.phone, '9876501234'); assert.equal(ok.data.user.email, null);
  const row = db.prepare('SELECT phone, phone_hash FROM users WHERE name=?').get('Asha Rao');
  assert.ok(row.phone.startsWith('enc1:') && !row.phone_hash.includes('9876501234'));
  assert.equal((await call('POST', '/api/auth/register', { ...good, otp: code })).status, 400, 'code cannot be reused');

  await sleep(350); await call('POST', '/api/auth/otp/request', { phone: '9123400001', purpose: 'register' });
  const real = lastCode(); const wrong = real === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/register', { name: 'Bob Roy', phone: '9123400001', password: PW, otp: wrong });
  assert.equal((await call('POST', '/api/auth/register', { name: 'Bob Roy', phone: '9123400001', password: PW, otp: real })).status, 400, 'code is burnt after 5 wrong guesses');
});

test('an already-registered number gets no SMS but the same answer (no enumeration); cooldown and hourly cap apply', async () => {
  await sleep(350); const n = sent.length;
  const a = await call('POST', '/api/auth/otp/request', { phone: '9876501234', purpose: 'register' });
  const b = await call('POST', '/api/auth/otp/request', { phone: '9000000001', purpose: 'register' });
  assert.equal(a.status, 200); assert.equal(b.status, 200); assert.deepEqual(Object.keys(a.data).sort(), Object.keys(b.data).sort());
  assert.equal(sent.length, n + 1, 'only the new number received an SMS');
  const fast = await call('POST', '/api/auth/otp/request', { phone: '9000000001', purpose: 'register' });
  assert.ok(fast.data.wait, 'resend inside the cooldown is refused'); assert.equal(sent.length, n + 1);
  for (let i = 0; i < 7; i++) { await sleep(320); await call('POST', '/api/auth/otp/request', { phone: '9000000002', purpose: 'register' }); }
  assert.ok(sent.filter((m) => m.form.To === '+919000000002').length <= 5, 'max 5 SMS per hour per number');
  assert.equal((await call('POST', '/api/auth/otp/request', { phone: '12345', purpose: 'register' })).status, 400);
});

test('sign in with mobile number; exactly 3 wrong passwords lock it; OTP reset unlocks', async () => {
  const bad = (pw) => call('POST', '/api/auth/login', { login: '9876501234', password: pw });
  assert.equal((await call('POST', '/api/auth/login', { login: '+91 98765 01234'.replace(/ /g, ''), password: PW })).status, 200, '+91 form works too');
  const f1 = await bad('wrong-pass-1'); assert.equal(f1.status, 401); assert.equal(f1.data.attempts_left, 2); assert.match(f1.data.error, /2 attempts left/);
  assert.equal((await bad('wrong-pass-2')).data.attempts_left, 1);
  const f3 = await bad('wrong-pass-3'); assert.equal(f3.status, 429); assert.equal(f3.data.locked, true);
  assert.equal((await bad(PW)).status, 429, 'right password refused while locked');

  await sleep(350); await call('POST', '/api/auth/otp/request', { phone: '9876501234', purpose: 'reset' });
  const code = lastCode(); assert.equal(sent.at(-1).form.To, '+919876501234');
  assert.equal((await call('POST', '/api/auth/reset', { phone: '9876501234', otp: code, password: 'weak' })).status, 400);
  const NEW = 'Another-Str0ng-Pass7';
  assert.equal((await call('POST', '/api/auth/reset', { phone: '9876501234', otp: code, password: NEW })).status, 200, 'weak password did not burn the code');
  assert.equal((await call('POST', '/api/auth/login', { login: '9876501234', password: PW })).status, 401, 'old password is dead');
  assert.equal((await call('POST', '/api/auth/login', { login: '9876501234', password: NEW })).status, 200, 'lock cleared by reset');
  assert.equal((await call('POST', '/api/auth/reset', { phone: '9876501234', otp: code, password: NEW + 'x' })).status, 400, 'reset code is single-use');
});

test('a successful sign-in resets the wrong-password counter', async () => {
  const L = (pw) => call('POST', '/api/auth/login', { login: '9876501234', password: pw });
  await L('nope-nope-11'); await L('nope-nope-12');
  assert.equal((await L('Another-Str0ng-Pass7')).status, 200);
  assert.equal((await L('nope-nope-13')).data.attempts_left, 2);
});

test('SMS provider failure gives a clean error, nothing leaks', async () => {
  sms.close(); await sleep(350);
  const r = await call('POST', '/api/auth/otp/request', { phone: '9555500001', purpose: 'register' });
  assert.equal(r.status, 503); assert.ok(!JSON.stringify(r.data).includes('tok'));
});
