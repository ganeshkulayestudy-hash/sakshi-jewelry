// Razorpay integration tests against a LOCAL MOCK gateway (no real money, no network).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = 3988, GW = 3989, BASE = `http://localhost:${PORT}`;
Object.assign(process.env, {
  DB_PATH: path.join(os.tmpdir(), `sj-pay-${process.pid}.db`), NODE_ENV: 'development', AUTH_RATE_MAX: '200', PORT: String(PORT),
  REQUIRE_OTP: '0', RAZORPAY_KEY_ID: 'rzp_test_mock', RAZORPAY_KEY_SECRET: 'mock_secret_value', RAZORPAY_WEBHOOK_SECRET: 'whsec_mock',
  RAZORPAY_API_BASE: `http://localhost:${GW}/v1`, SITE_URL: BASE,
});
const hm = (k, m) => crypto.createHmac('sha256', k).update(m).digest('hex');

// ---- mock Razorpay ----
const gw = { orders: [], payments: {}, captured: [], refunds: [], failRefund: false };
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers.authorization !== 'Basic ' + Buffer.from('rzp_test_mock:mock_secret_value').toString('base64')) return send(401, { error: { description: 'bad auth' } });
    const body = b ? JSON.parse(b) : {}; let m;
    if (req.method === 'POST' && req.url === '/v1/orders') { const o = { id: 'order_MockOrd' + String(gw.orders.length + 1).padStart(6, '0'), ...body }; gw.orders.push(o); return send(200, o); }
    if ((m = req.url.match(/^\/v1\/orders\/(\w+)\/payments$/))) return send(200, { items: gw.payments[m[1]] || [] });
    if ((m = req.url.match(/^\/v1\/payments\/(\w+)\/capture$/))) { gw.captured.push({ id: m[1], ...body }); return send(200, { id: m[1], status: 'captured' }); }
    if ((m = req.url.match(/^\/v1\/payments\/(\w+)\/refund$/))) { if (gw.failRefund) return send(400, { error: { description: 'already refunded' } }); gw.refunds.push({ id: m[1], ...body }); return send(200, { id: 'rfnd_1' }); }
    send(404, {});
  });
});

let server, db, sec, orders;
const j = (h = {}) => ({ 'Content-Type': 'application/json', Origin: BASE, ...h });
async function call(method, p, body, { cookie, csrf, raw, headers } = {}) {
  const r = await fetch(BASE + p, { method, headers: raw ? headers : j({ ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }), body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const sc = r.headers.getSetCookie?.().find((c) => c.startsWith('sid='));
  return { status: r.status, data: await r.json().catch(() => ({})), cookie: sc ? sc.split(';')[0] : null };
}
const addr = { name: 'Asha Rao', phone: '9876543210', line1: '12 Marine Drive', line2: '', city: 'Mumbai', state: 'Maharashtra', pincode: '400020' };
let n = 0;
async function customer() { const r = await call('POST', '/api/auth/register', { name: 'Pay Tester', email: `pay${++n}@x.co`, password: 'Str0ngPass99xyz' }); return { cookie: r.cookie, csrf: r.data.csrf }; }
async function placeOnline(u, qty = 1) {
  const r = await call('POST', '/api/orders', { items: [{ id: 1, qty }], address: addr, payment_method: 'online' }, u);
  assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data;
}
const row = (no) => db.prepare('SELECT * FROM orders WHERE order_no=?').get(no);

before(async () => {
  await new Promise((r) => mock.listen(GW, r));
  const app = (await import('../server/app.js')).createApp();
  db = (await import('../server/db.js')).db; sec = await import('../server/security.js'); orders = await import('../server/routes/orders.js');
  const { PRODUCTS } = await import('../server/seed-data.js');
  const ins = db.prepare('INSERT INTO products (slug,name,category,metal,purity,description,price_paise,stock,created_at) VALUES (?,?,?,?,?,?,?,?,?)');
  PRODUCTS.slice(0, 2).forEach((p) => ins.run(p.slug, p.name, p.category, p.metal, p.purity, p.description, p.price_paise, 50, Date.now()));
  server = app.listen(PORT);
});
after(() => { server.close(); mock.close(); setTimeout(() => process.exit(0), 100).unref(); });

test('gateway order is created with the SERVER price, in paise', async () => {
  const u = await customer(); const o = await placeOnline(u, 2);
  const mine = row(o.order_no);
  assert.equal(o.payment.mode, 'razorpay'); assert.equal(o.payment.key_id, 'rzp_test_mock');
  assert.equal(gw.orders.at(-1).amount, mine.total_paise); assert.equal(gw.orders.at(-1).currency, 'INR');
  assert.equal(gw.orders.at(-1).receipt, o.order_no);
  assert.ok(!JSON.stringify(o).includes('mock_secret_value'), 'key secret must never reach the browser');
});

test('checkout signature: forged rejected, genuine accepted, other user cannot confirm', async () => {
  const u = await customer(); const o = await placeOnline(u); const gid = o.payment.gateway_order_id;
  const body = (sig) => ({ order_no: o.order_no, razorpay_order_id: gid, razorpay_payment_id: 'pay_AbCd1234Ef', razorpay_signature: sig });
  assert.equal((await call('POST', '/api/payments/verify', body('0'.repeat(64)), u)).status, 400);
  assert.equal(row(o.order_no).payment_status, 'unpaid');
  const thief = await customer();
  assert.equal((await call('POST', '/api/payments/verify', body(hm('mock_secret_value', `${gid}|pay_AbCd1234Ef`)), thief)).status, 404);
  assert.equal((await call('POST', '/api/payments/verify', body(hm('mock_secret_value', `${gid}|pay_AbCd1234Ef`)), u)).status, 200);
  const p = row(o.order_no); assert.equal(p.payment_status, 'paid'); assert.equal(p.status, 'confirmed');
});

test('webhook: bad signature rejected; amount mismatch ignored; replay ignored', async () => {
  const u = await customer(); const o = await placeOnline(u); const gid = o.payment.gateway_order_id;
  const ev = (amount) => JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_Hook1234567', order_id: gid, amount } } } });
  const post = (b, sig, id) => call('POST', '/api/payments/webhook', undefined, { raw: b, headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sig, 'x-razorpay-event-id': id } });
  let b = ev(row(o.order_no).total_paise);
  assert.equal((await post(b, 'f'.repeat(64), 'evt_1')).status, 400);
  b = ev(100);                                              // attacker/bug: wrong amount, but validly signed
  await post(b, hm('whsec_mock', b), 'evt_2');
  assert.equal(row(o.order_no).payment_status, 'unpaid');
  b = ev(row(o.order_no).total_paise);
  assert.equal((await post(b, hm('whsec_mock', b), 'evt_3')).status, 200);
  assert.equal(row(o.order_no).payment_status, 'paid');
  assert.equal((await post(b, hm('whsec_mock', b), 'evt_3')).data.duplicate, true);
});

test('reconcile: paid-but-browser-closed order is recovered; wrong amount is not; authorized is captured', async () => {
  const u = await customer();
  const a = await placeOnline(u), b = await placeOnline(u), c = await placeOnline(u);
  const A = row(a.order_no), B = row(b.order_no), C = row(c.order_no);
  gw.payments[A.gateway_order_id] = [{ id: 'pay_Recon000001', status: 'captured', amount: A.total_paise, currency: 'INR' }];
  gw.payments[B.gateway_order_id] = [{ id: 'pay_Recon000002', status: 'captured', amount: 1, currency: 'INR' }];
  gw.payments[C.gateway_order_id] = [{ id: 'pay_Recon000003', status: 'authorized', amount: C.total_paise, currency: 'INR' }];
  assert.equal(await orders.reconcileOrder(A), true);  assert.equal(row(a.order_no).payment_status, 'paid');
  assert.equal(await orders.reconcileOrder(B), false); assert.equal(row(b.order_no).payment_status, 'unpaid');
  assert.equal(await orders.reconcileOrder(C), true);  assert.ok(gw.captured.some((x) => x.id === 'pay_Recon000003' && x.amount === C.total_paise));
});

test('expiry never cancels an order that Razorpay says is paid', async () => {
  const u = await customer(); const o = await placeOnline(u); const O = row(o.order_no);
  gw.payments[O.gateway_order_id] = [{ id: 'pay_Late0000001', status: 'captured', amount: O.total_paise, currency: 'INR' }];
  db.prepare('UPDATE orders SET created_at=? WHERE id=?').run(Date.now() - 40 * 60e3, O.id);   // 40 minutes old
  const { config } = await import('../server/config.js'); config.reconcileEveryMs = 50;
  orders.startExpiryJob(); await new Promise((r) => setTimeout(r, 400));
  assert.equal(row(o.order_no).status, 'confirmed'); assert.equal(row(o.order_no).payment_status, 'paid');
});

test('expiry cancels + restocks a genuinely unpaid order', async () => {
  const u = await customer(); const before = db.prepare('SELECT stock FROM products WHERE id=1').get().stock;
  const o = await placeOnline(u); const O = row(o.order_no);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id=1').get().stock, before - 1);
  db.prepare('UPDATE orders SET created_at=? WHERE id=?').run(Date.now() - 40 * 60e3, O.id);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(row(o.order_no).status, 'cancelled'); assert.equal(db.prepare('SELECT stock FROM products WHERE id=1').get().stock, before);
});

async function adminLogin() {
  const secret = sec.newTotpSecret();
  db.prepare("INSERT OR REPLACE INTO users (email,name,pass_hash,role,totp_secret_enc,created_at) VALUES (?,?,?,'admin',?,?)")
    .run('payboss@x.co', 'Boss', await sec.hashPassword('AdminPass-4321x'), sec.encrypt(secret), Date.now());
  const r = await call('POST', '/api/auth/login', { email: 'payboss@x.co', password: 'AdminPass-4321x', otp: sec.totpAt(secret, Math.floor(Date.now() / 30000)) });
  assert.equal(r.status, 200, JSON.stringify(r.data)); return { cookie: r.cookie, csrf: r.data.csrf };
}

test('admin refund: customers cannot; admin refunds full amount once, restocks, marks refunded', async () => {
  const u = await customer(); const o = await placeOnline(u); const O = row(o.order_no);
  const sig = hm('mock_secret_value', `${O.gateway_order_id}|pay_Refund00001`);
  await call('POST', '/api/payments/verify', { order_no: o.order_no, razorpay_order_id: O.gateway_order_id, razorpay_payment_id: 'pay_Refund00001', razorpay_signature: sig }, u);
  assert.equal((await call('POST', `/api/admin/orders/${o.order_no}/refund`, {}, u)).status, 403);       // customer blocked
  const adm = await adminLogin(); const stock = db.prepare('SELECT stock FROM products WHERE id=1').get().stock;
  assert.equal((await call('PATCH', `/api/admin/orders/${o.order_no}`, { status: 'cancelled' }, adm)).status, 400); // must use Refund
  const r = await call('POST', `/api/admin/orders/${o.order_no}/refund`, {}, adm);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(gw.refunds.at(-1), { id: 'pay_Refund00001', amount: O.total_paise, receipt: o.order_no });
  const after = row(o.order_no); assert.equal(after.payment_status, 'refunded'); assert.equal(after.status, 'cancelled');
  assert.equal(db.prepare('SELECT stock FROM products WHERE id=1').get().stock, stock + 1);
  assert.equal((await call('POST', `/api/admin/orders/${o.order_no}/refund`, {}, adm)).status, 400);       // no double refund
});

test('admin refund: gateway failure leaves the order untouched', async () => {
  const u = await customer(); const o = await placeOnline(u); const O = row(o.order_no);
  await call('POST', '/api/payments/verify', { order_no: o.order_no, razorpay_order_id: O.gateway_order_id, razorpay_payment_id: 'pay_Refund00002', razorpay_signature: hm('mock_secret_value', `${O.gateway_order_id}|pay_Refund00002`) }, u);
  const adm = await adminLogin(); gw.failRefund = true;
  const r = await call('POST', `/api/admin/orders/${o.order_no}/refund`, {}, adm); gw.failRefund = false;
  assert.equal(r.status, 502); assert.equal(row(o.order_no).payment_status, 'paid'); assert.equal(row(o.order_no).status, 'confirmed');
});

test('demo-confirm is disabled once Razorpay keys exist', async () => {
  const u = await customer(); const o = await placeOnline(u);
  assert.equal((await call('POST', '/api/payments/demo-confirm', { order_no: o.order_no }, u)).status, 404);
});
