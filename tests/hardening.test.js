// Tests for the extra layers: PII encryption, audit chain, breached passwords, admin IP lock, session cap,
// photo-upload hardening, media serving, encrypted backups.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import sharp from 'sharp';

const PORT = 3990, HIBP = 3991, BASE = `http://localhost:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sj-hard-'));
Object.assign(process.env, {
  REQUIRE_OTP: '0', DB_PATH: path.join(tmp, 'j.db'), NODE_ENV: 'development', AUTH_RATE_MAX: '500', PORT: String(PORT), SITE_URL: BASE,
  RAZORPAY_KEY_ID: '', RAZORPAY_WEBHOOK_SECRET: '', BREACH_CHECK: 'true', HIBP_API_BASE: `http://localhost:${HIBP}`,
  UPLOAD_DIR: path.join(tmp, 'uploads'), BACKUP_DIR: path.join(tmp, 'backups'),
});
const BAD_PW = 'Sunshine-2024-Breach';
const badHash = crypto.createHash('sha1').update(BAD_PW).digest('hex').toUpperCase();
let hibpDown = false; const hibpSeen = [];
const hibp = http.createServer((req, res) => {
  hibpSeen.push(req.url);
  if (hibpDown) { res.writeHead(503); return res.end(); }
  const prefix = req.url.split('/range/')[1];
  res.end(prefix === badHash.slice(0, 5) ? `${badHash.slice(5)}:4821\r\n0018A45C4D1DEF81644B54AB7F969B88D65:0\r\n` : '0018A45C4D1DEF81644B54AB7F969B88D65:0\r\n');
});

let server, db, sec, config, adminCookie, adminCsrf;
const j = (h = {}) => ({ 'Content-Type': 'application/json', Origin: BASE, ...h });
async function call(method, p, body, { cookie, csrf } = {}) {
  const r = await fetch(BASE + p, { method, headers: j({ ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }), body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.getSetCookie?.().find((c) => c.startsWith('sid='));
  return { status: r.status, data: await r.json().catch(() => ({})), cookie: sc ? sc.split(';')[0] : null };
}
async function upload(buf, { type = 'image/jpeg', cookie = adminCookie, csrf = adminCsrf, id = 1, alt = '' } = {}) {
  const h = { 'Content-Type': type, Origin: BASE, ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}) };
  const r = await fetch(`${BASE}/api/admin/products/${id}/images${alt ? '?alt=' + encodeURIComponent(alt) : ''}`, { method: 'POST', headers: h, body: buf });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const photo = (w, h, fmt = 'jpeg', exif = false) => {
  let s = sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 150, b: 60 } } });
  if (exif) s = s.withExif({ IFD0: { Copyright: 'SECRET-LOCATION-TAG' } });
  return s[fmt]().toBuffer();
};
const addr = { name: 'Asha Rao', phone: '9876543210', line1: '12 Marine Drive', line2: '', city: 'Mumbai', state: 'Maharashtra', pincode: '400020' };

before(async () => {
  await new Promise((r) => hibp.listen(HIBP, r));
  const app = (await import('../server/app.js')).createApp();
  server = app.listen(PORT);
  db = (await import('../server/db.js')).db; sec = await import('../server/security.js'); config = (await import('../server/config.js')).config;
  db.prepare('INSERT INTO products (slug,name,category,metal,purity,description,price_paise,stock,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run('t-ring', 'Test Ring', 'rings', 'Gold', '22K', 'desc', 500000, 20, Date.now());
  const secret = sec.newTotpSecret();
  db.prepare("INSERT INTO users (email,name,pass_hash,role,totp_secret_enc,created_at) VALUES (?,?,?,'admin',?,?)")
    .run('boss@x.co', 'Boss', await sec.hashPassword('AdminPass-4321x'), sec.encrypt(secret), Date.now());
  const ok = await call('POST', '/api/auth/login', { email: 'boss@x.co', password: 'AdminPass-4321x', otp: sec.totpAt(secret, Math.floor(Date.now() / 30000)) });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); adminCookie = ok.cookie; adminCsrf = ok.data.csrf;
});
after(() => { server.close(); hibp.close(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Windows keeps the SQLite file locked until the process exits; the OS temp folder is cleaned later */ } setTimeout(() => process.exit(0), 100).unref(); });

/* ---------------- PII at rest ---------------- */
test('addresses and phone numbers are encrypted in the database but readable through the API', async () => {
  const reg = await call('POST', '/api/auth/register', { name: 'Pii User', email: 'pii@x.co', password: 'Str0ngPass99xyz', phone: '9123456780' });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const u = { cookie: reg.cookie, csrf: reg.data.csrf };
  const o = await call('POST', '/api/orders', { items: [{ id: 1, qty: 1 }], address: addr, payment_method: 'cod' }, u);
  assert.equal(o.status, 201, JSON.stringify(o.data));
  const raw = db.prepare('SELECT address_json FROM orders WHERE order_no=?').get(o.data.order_no).address_json;
  assert.ok(raw.startsWith('enc1:') && !raw.includes('Marine Drive') && !raw.includes('400020'), 'address must be sealed at rest');
  const ph = db.prepare('SELECT phone FROM users WHERE email=?').get('pii@x.co').phone;
  if (ph) assert.ok(ph.startsWith('enc1:') && !ph.includes('9123456780'), 'phone must be sealed at rest');
  const mine = await call('GET', '/api/orders', undefined, u);
  assert.equal(mine.data.orders[0].address.line1, '12 Marine Drive');
  const adm = await call('GET', '/api/admin/orders', undefined, { cookie: adminCookie });
  assert.equal(adm.data.orders.find((x) => x.order_no === o.data.order_no).address.pincode, '400020');
});

test('sealed data is authenticated: tampering is detected; legacy plaintext still reads', () => {
  const s = sec.seal('hello'); assert.equal(sec.open(s), 'hello');
  const bad = s.slice(0, -3) + (s.endsWith('AAA') ? 'BBB' : 'AAA');
  assert.throws(() => sec.open(bad));
  assert.equal(sec.open('{"legacy":true}'), '{"legacy":true}');
  assert.notEqual(sec.seal('hello'), sec.seal('hello'), 'random IV: same text must not give same ciphertext');
});

/* ---------------- tamper-evident audit log ---------------- */
test('audit log is a hash chain: edits and deletions are detected', async () => {
  const { verifyChain } = await import('../scripts/verify-audit.js');
  const { auditRow } = await import('../server/db.js');
  auditRow(null, 'test.one', '1.1.1.1', 'a'); auditRow(null, 'test.two', '1.1.1.1', 'b'); auditRow(null, 'test.three', '1.1.1.1', 'c');
  assert.equal(verifyChain(db).ok, true);
  const ids = db.prepare("SELECT id FROM audit_log WHERE action LIKE 'test.%' ORDER BY id").all().map((r) => r.id);
  db.prepare('UPDATE audit_log SET detail=? WHERE id=?').run('forged', ids[1]);
  let r = verifyChain(db); assert.equal(r.ok, false); assert.equal(r.at, ids[1]);
  db.prepare('UPDATE audit_log SET detail=? WHERE id=?').run('b', ids[1]);
  assert.equal(verifyChain(db).ok, true, 'restoring the original makes the chain valid again');
  const saved = db.prepare('SELECT * FROM audit_log WHERE id=?').get(ids[1]);
  db.prepare('DELETE FROM audit_log WHERE id=?').run(ids[1]);
  r = verifyChain(db); assert.equal(r.ok, false); assert.match(r.reason, /removed|reordered/);
  db.prepare('INSERT INTO audit_log (id,ts,user_id,action,ip,detail,prev_hash,hash) VALUES (?,?,?,?,?,?,?,?)')
    .run(saved.id, saved.ts, saved.user_id, saved.action, saved.ip, saved.detail, saved.prev_hash, saved.hash);
  assert.equal(verifyChain(db).ok, true);
});

/* ---------------- leaked passwords ---------------- */
test('breached passwords are rejected; only a 5-char hash prefix leaves the server; fails open if the service is down', async () => {
  const r = await call('POST', '/api/auth/register', { name: 'Leaky', email: 'leaky@x.co', password: BAD_PW });
  assert.equal(r.status, 400); assert.match(r.data.error, /breach/i);
  assert.ok(hibpSeen.some((u) => u === '/range/' + badHash.slice(0, 5)));
  assert.ok(hibpSeen.every((u) => /^\/range\/[0-9A-F]{5}$/.test(u)), 'never send more than the 5-char prefix');
  hibpDown = true;
  const ok = await call('POST', '/api/auth/register', { name: 'Fine', email: 'fine@x.co', password: BAD_PW });
  assert.equal(ok.status, 201, 'service outage must not block sign-up'); hibpDown = false;
});

/* ---------------- admin IP allow-list & session cap ---------------- */
test('admin IP allow-list blocks admin API from other addresses', async () => {
  config.adminAllowedIps.push('203.0.113.9');
  try {
    assert.equal((await call('GET', '/api/admin/orders', undefined, { cookie: adminCookie })).status, 403);
  } finally { config.adminAllowedIps.length = 0; }
  assert.equal((await call('GET', '/api/admin/orders', undefined, { cookie: adminCookie })).status, 200);
});

test('a user can hold at most 5 live sessions', async () => {
  await call('POST', '/api/auth/register', { name: 'Many', email: 'many@x.co', password: 'Str0ngPass99xyz' });
  const jars = [];
  for (let i = 0; i < 7; i++) jars.push((await call('POST', '/api/auth/login', { email: 'many@x.co', password: 'Str0ngPass99xyz' })).cookie);
  const alive = [];
  for (const c of jars) alive.push((await call('GET', '/api/auth/me', undefined, { cookie: c })).data?.user ? 1 : 0);
  assert.ok(alive.reduce((a, b) => a + b, 0) <= 5, 'oldest sessions must be revoked: ' + alive);
  assert.equal(alive.at(-1), 1, 'newest session stays valid');
});

/* ---------------- photo upload ---------------- */
test('upload is admin-only, CSRF-protected and needs a real image', async () => {
  const img = await photo(1200, 1200);
  const anon = await upload(img, { cookie: null, csrf: null }); assert.equal(anon.status, 401);
  const noCsrf = await upload(img, { csrf: null }); assert.equal(noCsrf.status, 403);
  const reg = await call('POST', '/api/auth/register', { name: 'Cust', email: 'cust@x.co', password: 'Str0ngPass99xyz' });
  assert.equal((await upload(img, { cookie: reg.cookie, csrf: reg.data.csrf })).status, 403);
});

test('hostile or unsuitable uploads are rejected', async () => {
  const bad = {
    svg: [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>'), 'image/jpeg'],
    html: [Buffer.from('<html><script>alert(1)</script></html> '.repeat(5)), 'image/jpeg'],
    gif: [await photo(1000, 1000, 'gif'), 'image/jpeg'],
    tiff: [await photo(1000, 1000, 'tiff'), 'image/jpeg'],
    tooSmall: [await photo(300, 300), 'image/jpeg'],
    tooWide: [await photo(4000, 900), 'image/jpeg'],
    wrongType: [await photo(1000, 1000), 'text/html'],
    empty: [Buffer.alloc(0), 'image/jpeg'],
    polyglot: [Buffer.concat([Buffer.from('<?php system($_GET[0]); ?>'), await photo(1000, 1000)]), 'image/jpeg'],
  };
  for (const [k, [b, t]] of Object.entries(bad)) {
    const r = await upload(b, { type: t });
    assert.ok(r.status >= 400 && r.status < 500, `${k} must be refused (got ${r.status})`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) c FROM product_images').get().c, 0, 'nothing stored for rejected files');
});

let uploaded;
test('a valid photo becomes AVIF/WebP/JPEG variants, re-encoded, metadata stripped, never upscaled', async () => {
  const src = await photo(2200, 1600, 'jpeg', true);
  assert.ok((await sharp(src).metadata()).exif, 'sanity: the source photo carries EXIF');
  const r = await upload(src, { alt: 'Gold ring <b>x</b>' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const row = db.prepare('SELECT * FROM product_images WHERE product_id=1').get(); uploaded = row;
  assert.match(row.key, /^[0-9a-f]{32}$/); assert.equal(row.w, 2200);
  const widths = row.widths.split(',').map(Number); assert.ok(widths.includes(400) && widths.includes(1920) && !widths.includes(2560), 'no upscaling past 2200');
  for (const ext of ['avif', 'webp', 'jpg']) {
    const res = await fetch(`${BASE}/media/p/${row.key}/w1280.${ext}`); assert.equal(res.status, 200);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (ext === 'avif') { assert.equal(bytes.subarray(4, 12).toString(), 'ftypavif'); assert.ok(!bytes.includes(Buffer.from('SECRET-LOCATION-TAG'))); }   // AVIF decoding is deliberately blocked in this process
    else { const meta = await sharp(bytes).metadata(); assert.equal(meta.width, 1280); assert.ok(!meta.exif, ext + ' must have no EXIF'); }
    assert.match(res.headers.get('cache-control'), /immutable/); assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
  const jpg = Buffer.from(await (await fetch(`${BASE}/media/p/${row.key}/w800.jpg`)).arrayBuffer());
  assert.ok(!jpg.includes(Buffer.from('SECRET-LOCATION-TAG')), 'EXIF text must not survive re-encoding');
  assert.ok(!/<b>/.test(row.alt), 'alt text is sanitised');
  const list = await call('GET', '/api/products');
  const p = list.data.products.find((x) => x.slug === 't-ring');
  assert.ok(p.image.startsWith('/media/p/' + row.key), 'product image now points at the photo');
});

test('media route is traversal-safe and only serves known file names', async () => {
  for (const p of ['/media/p/..%2f..%2fserver%2fconfig.js', '/media/p/%2e%2e/w400.jpg', `/media/p/${uploaded.key}/..%2fw400.jpg`, `/media/p/${uploaded.key}/w400.svg`, `/media/p/${uploaded.key}/w999999.jpg`, '/media/p/nothex/w400.jpg', `/media/p/${uploaded.key}/w400.jpg/extra`]) {
    const r = await fetch(BASE + p); const t = await r.text();
    assert.ok(r.status >= 400, p + ' -> ' + r.status); assert.ok(!t.includes('APP_SECRET'));
  }
});

test('admin can set the main photo and delete photos (files removed too)', async () => {
  const r2 = await upload(await photo(1400, 1400)); assert.equal(r2.status, 201);
  const [a, b] = db.prepare('SELECT * FROM product_images WHERE product_id=1 ORDER BY sort,id').all();
  assert.equal((await call('POST', `/api/admin/products/1/images/${b.id}/main`, {}, { cookie: adminCookie, csrf: adminCsrf })).status, 200);
  assert.equal(db.prepare('SELECT id FROM product_images WHERE product_id=1 ORDER BY sort,id').get().id, b.id);
  const del = await call('DELETE', `/api/admin/products/1/images/${a.id}`, {}, { cookie: adminCookie, csrf: adminCsrf });
  assert.equal(del.status, 200, JSON.stringify(del.data));
  assert.equal(fs.existsSync(path.join(config.uploadDir, 'products', a.key)), false);
  assert.equal((await fetch(`${BASE}/media/p/${a.key}/w400.jpg`)).status, 404);
});

test('security.txt is served only when a contact is configured', async () => {
  assert.equal((await fetch(BASE + '/.well-known/security.txt')).status, 404);
  config.securityContact = 'mailto:security@example.com';
  try { const r = await fetch(BASE + '/.well-known/security.txt'); assert.equal(r.status, 200); assert.match(await r.text(), /Contact: mailto:security@example.com/); }
  finally { config.securityContact = ''; }
});

/* ---------------- encrypted backups ---------------- */
test('backup is encrypted, restorable, and tamper-evident', async () => {
  const { backupNow } = await import('../scripts/backup.js');
  const { decryptBuffer } = await import('../scripts/restore.js');
  const f = backupNow({ dir: path.join(tmp, 'bk'), keep: 2 });
  const enc = fs.readFileSync(f);
  assert.ok(!enc.includes(Buffer.from('SQLite format')) && !enc.includes(Buffer.from('boss@x.co')), 'backup must not contain readable data');
  const plain = decryptBuffer(enc); assert.ok(plain.subarray(0, 15).toString().startsWith('SQLite format 3'));
  const flipped = Buffer.from(enc); flipped[flipped.length - 5] ^= 0xff;
  assert.throws(() => decryptBuffer(flipped), /Cannot decrypt/);
  assert.throws(() => decryptBuffer(Buffer.from('not a backup at all, definitely')), /Not a Sakshi/);
  backupNow({ dir: path.join(tmp, 'bk'), keep: 2 }); await new Promise((r) => setTimeout(r, 1100)); backupNow({ dir: path.join(tmp, 'bk'), keep: 2 });
  assert.ok(fs.readdirSync(path.join(tmp, 'bk')).filter((x) => x.endsWith('.sjb')).length <= 2, 'old backups pruned');
});
