import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const tmp = path.join(os.tmpdir(), `sj-test-${process.pid}.db`);
process.env.DB_PATH = tmp; process.env.NODE_ENV = 'development'; process.env.AUTH_RATE_MAX = '200';
process.env.PORT = '3987'; process.env.REQUIRE_OTP = '0'; process.env.RAZORPAY_KEY_ID = ''; process.env.RAZORPAY_WEBHOOK_SECRET = '';
const BASE = 'http://localhost:3987';
let server, db, sec;

const j = (h = {}) => ({ 'Content-Type': 'application/json', Origin: BASE, ...h });
async function call(method, p, body, { cookie, csrf, headers } = {}) {
  const r = await fetch(BASE + p, { method, redirect: 'manual', headers: j({ ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}), ...headers }), body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  const sc = r.headers.getSetCookie?.().find((c) => c.startsWith('sid=')) ?? null;
  return { status: r.status, data, headers: r.headers, cookie: sc ? sc.split(';')[0] : null, setCookie: sc };
}
async function signup(email, name = 'Test User') {
  const r = await call('POST', '/api/auth/register', { name, email, password: 'Str0ngPass99xyz' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { cookie: r.cookie, csrf: r.data.csrf, setCookie: r.setCookie };
}
const addr = { name: 'Asha Rao', phone: '9876543210', line1: '12 Marine Drive', line2: '', city: 'Mumbai', state: 'Maharashtra', pincode: '400020' };

before(async () => {
  const app = (await import('../server/app.js')).createApp();
  db = (await import('../server/db.js')).db; sec = await import('../server/security.js');
  const { PRODUCTS } = await import('../server/seed-data.js');
  const ins = db.prepare('INSERT INTO products (slug,name,category,metal,purity,description,price_paise,stock,created_at) VALUES (?,?,?,?,?,?,?,?,?)');
  PRODUCTS.slice(0, 3).forEach((p, i) => ins.run(p.slug, p.name, p.category, p.metal, p.purity, p.description, p.price_paise, i === 0 ? 1 : 10, Date.now()));
  server = app.listen(3987);
});
after(() => { server.close(); setTimeout(() => process.exit(0), 100).unref(); });

test('security headers present, no fingerprinting', async () => {
  const r = await fetch(BASE + '/'); const h = r.headers;
  assert.match(h.get('content-security-policy'), /default-src 'none'/);
  assert.match(h.get('content-security-policy'), /script-src 'self'/);
  assert.doesNotMatch(h.get('content-security-policy'), /unsafe-inline|unsafe-eval/);
  assert.match(h.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(h.get('x-content-type-options'), 'nosniff');
  assert.equal(h.get('x-powered-by'), null);
  assert.ok(h.get('referrer-policy'));
});

test('SQL injection strings are inert', async () => {
  for (const q of ["' OR 1=1 --", "'; DROP TABLE products;--", '%', '_', '\\']) {
    const r = await call('GET', '/api/products?q=' + encodeURIComponent(q) + '&sort=' + encodeURIComponent('price_paise; DROP TABLE users'));
    assert.equal(r.status, 200);
  }
  assert.equal((await call('GET', '/api/products')).data.total, 3);
});

test('CSRF: missing/foreign Origin and wrong content-type are blocked', async () => {
  const body = JSON.stringify({ email: 'a@b.co', password: 'x' });
  let r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  assert.equal(r.status, 403);
  r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body });
  assert.equal(r.status, 403);
  r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: BASE }, body });
  assert.equal(r.status, 415);
});

test('registration: weak password, mass-assignment, XSS payload are rejected', async () => {
  assert.equal((await call('POST', '/api/auth/register', { name: 'Eve', email: 'eve@x.co', password: 'short1' })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { name: 'Eve', email: 'eve@x.co', password: 'password123' })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { name: 'Eve', email: 'eve@x.co', password: 'Str0ngPass99xyz', role: 'admin' })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { name: '<script>alert(1)</script>', email: 'eve@x.co', password: 'Str0ngPass99xyz' })).status, 400);
});

test('session cookie is HttpOnly + SameSite=Strict, and the DB stores only a hash', async () => {
  const u = await signup('cookie@x.co');
  assert.match(u.setCookie, /HttpOnly/i); assert.match(u.setCookie, /SameSite=Strict/i);
  const token = u.cookie.split('=')[1];
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE id_hash=?').get(token).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE id_hash=?').get(sec.sha256(token)).n, 1);
  const row = db.prepare('SELECT pass_hash FROM users WHERE email=?').get('cookie@x.co');
  assert.match(row.pass_hash, /^scrypt\$/); assert.doesNotMatch(row.pass_hash, /Str0ngPass99xyz/);
});

test('authenticated writes need the CSRF token', async () => {
  const u = await signup('csrf@x.co');
  const body = { items: [{ id: 2, qty: 1 }], address: addr, payment_method: 'cod' };
  assert.equal((await call('POST', '/api/orders', body, { cookie: u.cookie })).status, 403);
  assert.equal((await call('POST', '/api/orders', body, { cookie: u.cookie, csrf: 'wrong' })).status, 403);
  assert.equal((await call('POST', '/api/orders', body, { cookie: u.cookie, csrf: u.csrf })).status, 201);
});

test('login: identical errors for known/unknown, locked after exactly 3 wrong passwords', async () => {
  await signup('lock@x.co');
  const bad = (e) => call('POST', '/api/auth/login', { email: e, password: 'nope-nope-1' });
  const a = await bad('lock@x.co'), b = await bad('ghost@x.co');
  assert.equal(a.status, 401); assert.deepEqual(a.data, b.data); assert.equal(a.data.attempts_left, 2); // no user enumeration
  assert.equal((await bad('lock@x.co')).data.attempts_left, 1);
  const third = await bad('lock@x.co'); assert.equal(third.status, 429); assert.equal(third.data.locked, true);
  const locked = await call('POST', '/api/auth/login', { email: 'lock@x.co', password: 'Str0ngPass99xyz' });
  assert.equal(locked.status, 429); // even the right password is refused while locked
  await bad('ghost@x.co'); const g = await bad('ghost@x.co');
  assert.equal(g.status, 429); assert.deepEqual(g.data, third.data); // unknown accounts lock the same way
});

test('prices come from the server; tampering fields are rejected; no overselling', async () => {
  const u = await signup('buyer@x.co');
  let r = await call('POST', '/api/orders', { items: [{ id: 2, qty: 1, price_paise: 1 }], address: addr, payment_method: 'cod' }, u);
  assert.equal(r.status, 400);
  r = await call('POST', '/api/orders', { items: [{ id: 2, qty: -3 }], address: addr, payment_method: 'cod' }, u);
  assert.equal(r.status, 400);
  r = await call('POST', '/api/orders', { items: [{ id: 1, qty: 2 }], address: addr, payment_method: 'online' }, u); // only 1 in stock
  assert.equal(r.status, 409);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id=1').get().stock, 1); // rolled back
  r = await call('POST', '/api/orders', { items: [{ id: 1, qty: 1 }], address: addr, payment_method: 'online' }, u);
  assert.equal(r.status, 201);
  const o = db.prepare('SELECT total_paise,subtotal_paise FROM orders WHERE order_no=?').get(r.data.order_no);
  assert.equal(o.subtotal_paise, db.prepare('SELECT price_paise p FROM products WHERE id=1').get().p);
  r = await call('POST', '/api/orders', { items: [{ id: 1, qty: 1 }], address: addr, payment_method: 'online' }, u);
  assert.equal(r.status, 409); // sold out now
  r = await call('POST', '/api/orders', { items: [{ id: 3, qty: 1 }], address: addr, payment_method: 'cod' }, u);
  assert.equal(r.status, 400); // COD refused above Rs 25,000
});

test('IDOR: a customer cannot read another customer\'s order', async () => {
  const a = await signup('ida@x.co'), b = await signup('idb@x.co');
  const o = await call('POST', '/api/orders', { items: [{ id: 3, qty: 1 }], address: addr, payment_method: 'online' }, a);
  assert.equal((await call('GET', '/api/orders/' + o.data.order_no, undefined, a)).status, 200);
  assert.equal((await call('GET', '/api/orders/' + o.data.order_no, undefined, b)).status, 404);
  assert.equal((await call('GET', '/api/orders/' + o.data.order_no)).status, 401);
});

test('admin API is closed to anonymous users and customers', async () => {
  const u = await signup('cust@x.co');
  assert.equal((await call('GET', '/api/admin/orders')).status, 401);
  assert.equal((await call('GET', '/api/admin/orders', undefined, u)).status, 403);
  assert.equal((await call('POST', '/api/admin/products', {}, u)).status, 403);
});

test('admin login requires a valid, non-replayed TOTP code', async () => {
  const secret = sec.newTotpSecret();
  db.prepare("INSERT INTO users (email,name,pass_hash,role,totp_secret_enc,created_at) VALUES (?,?,?,'admin',?,?)")
    .run('boss@x.co', 'Boss', await sec.hashPassword('AdminPass-4321x'), sec.encrypt(secret), Date.now());
  assert.equal((await call('POST', '/api/auth/login', { email: 'boss@x.co', password: 'AdminPass-4321x' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { email: 'boss@x.co', password: 'AdminPass-4321x', otp: '000000' })).status, 401);
  const code = sec.totpAt(secret, Math.floor(Date.now() / 30000));
  const ok = await call('POST', '/api/auth/login', { email: 'boss@x.co', password: 'AdminPass-4321x', otp: code });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.user.role, 'admin');
  assert.equal((await call('POST', '/api/auth/login', { email: 'boss@x.co', password: 'AdminPass-4321x', otp: code })).status, 401); // replay
  const list = await call('GET', '/api/admin/orders', undefined, { cookie: ok.cookie });
  assert.equal(list.status, 200);
});

test('webhook rejects unsigned / badly signed requests', async () => {
  const r = await fetch(BASE + '/api/payments/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'a'.repeat(64) }, body: '{"event":"payment.captured"}' });
  assert.equal(r.status, 400);
});

test('static server does not expose source, env or traversal', async () => {
  for (const p of ['/.env', '/server/config.js', '/package.json', '/data/jewelry.db', '/..%2fserver%2fconfig.js', '/%2e%2e/package.json', '/img/p/..%2f..%2fserver%2fdb.js']) {
    const r = await fetch(BASE + p);
    const t = await r.text();
    assert.ok(!t.includes('DatabaseSync') && !t.includes('APP_SECRET'), p);
  }
});

test('oversized and malformed bodies are refused cleanly', async () => {
  let r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: j(), body: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(30000) }) });
  assert.equal(r.status, 413);
  r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: j(), body: '{bad json' });
  assert.equal(r.status, 400); assert.doesNotMatch(await r.text(), /at |node_modules/);
});

test('rate limiting kicks in on the auth endpoints', async () => {
  const dbp = path.join(os.tmpdir(), `sj-rl-${process.pid}.db`);
  const child = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: '3988', DB_PATH: dbp, AUTH_RATE_MAX: '3', SITE_URL: 'http://localhost:3988' }, stdio: 'ignore' });
  try {
    await new Promise((r) => setTimeout(r, 1500));
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await fetch('http://localhost:3988/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3988' }, body: JSON.stringify({ email: 'x@y.co', password: 'abcdefgh12' }) })).status);
    assert.deepEqual(codes.slice(3), [429, 429]);
  } finally { child.kill(); }
});
