import crypto from 'node:crypto';
import { config } from './config.js';

/* ---------- Passwords: scrypt (memory-hard), per-user salt, constant-time compare ---------- */
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 64, maxmem: 128 * 1024 * 1024 };

function scrypt(password, salt, o) {
  return new Promise((res, rej) =>
    crypto.scrypt(password.normalize('NFKC'), salt, o.keylen, { N: o.N, r: o.r, p: o.p, maxmem: SCRYPT.maxmem },
      (e, k) => (e ? rej(e) : res(k))));
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [alg, N, r, p, saltB, keyB] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const key = Buffer.from(keyB, 'base64');
    const test = await scrypt(password, Buffer.from(saltB, 'base64'), { N: +N, r: +r, p: +p, keylen: key.length });
    return crypto.timingSafeEqual(key, test);
  } catch { return false; }
}

// Used to burn the same time when the e-mail does not exist (prevents user enumeration by timing).
export const DUMMY_HASH = await hashPassword(crypto.randomBytes(12).toString('hex'));

const COMMON = new Set(['password', 'password1', 'password123', '123456789', '1234567890', 'qwertyuiop', 'iloveyou1',
  'welcome123', 'admin12345', 'letmein123', 'sakshijewelry', 'abcd123456', '0123456789', 'india12345', 'changeme123']);

export function passwordProblem(pw, email = '') {
  if (pw.length < 10) return 'Password must be at least 10 characters.';
  if (pw.length > 128) return 'Password is too long.';
  if (COMMON.has(pw.toLowerCase())) return 'That password is too common.';
  if (email && pw.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length > 3)
    return 'Password must not contain your e-mail name.';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use both letters and numbers.';
  if (/^(.)\1+$/.test(pw)) return 'Password is too repetitive.';
  return null;
}

/* ---------- Tokens ---------- */
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');

export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* ---------- Encryption of secrets at rest (TOTP seeds): AES-256-GCM ---------- */
const encKey = crypto.createHash('sha256').update('enc:' + config.secret).digest();
export function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey, iv);
  const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}
export function decrypt(blob) {
  const [iv, tag, ct] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', encKey, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

/* ---------- TOTP (RFC 6238) for admin two-factor ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf) {
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
export function base32Decode(s) {
  let bits = '';
  for (const ch of s.replace(/=+$/, '')) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
export function totpAt(secret, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const code = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}
export function verifyTotp(secret, code, now = Date.now()) {
  if (!/^\d{6}$/.test(String(code))) return null;
  const step = Math.floor(now / 30000);
  for (const d of [-1, 0, 1]) if (safeEqual(totpAt(secret, step + d), code)) return step + d; // returns counter (replay guard)
  return null;
}

/* ---------- PII at rest (addresses, phone numbers): AES-256-GCM with a purpose-bound key ---------- */
const piiKey = crypto.createHash('sha256').update('pii:' + config.secret).digest();
const PII = 'enc1:';
export function seal(text) {
  if (text == null) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', piiKey, iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return PII + [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}
export function open(blob) {
  if (blob == null) return null;
  if (!String(blob).startsWith(PII)) return blob;             // legacy plaintext row (before encryption was added)
  const [iv, tag, ct] = blob.slice(PII.length).split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', piiKey, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}
export const sealJson = (o) => seal(JSON.stringify(o));
export const openJson = (b) => JSON.parse(open(b));

/* ---------- Tamper-evident audit chain key (separate from every other key) ---------- */
export const auditKey = crypto.createHash('sha256').update('audit:' + config.secret).digest();

/* ---------- Leaked-password check (Have I Been Pwned, k-anonymity: only 5 hash chars leave this server) ---------- */
export async function passwordBreached(pw) {
  if (!config.breachCheck) return false;
  try {
    const h = crypto.createHash('sha1').update(pw).digest('hex').toUpperCase();
    const r = await fetch(`${config.hibpBase}/range/${h.slice(0, 5)}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'sakshi-jewelry-password-check' },
      signal: AbortSignal.timeout(2500), redirect: 'error',
    });
    if (!r.ok) return false;                                   // fail OPEN: never block sign-up because the service is down
    const suffix = h.slice(5);
    return (await r.text()).split('\n').some((l) => {
      const [s, n] = l.trim().split(':'); return s === suffix && Number(n) > 0;
    });
  } catch { return false; }
}

/* ---------- Mobile numbers: one canonical form, a lookup hash (the stored number itself is encrypted) ---------- */
export const normalizePhone = (p) => { const d = String(p ?? '').replace(/[\s-]/g, '').replace(/^\+91/, ''); return /^[6-9]\d{9}$/.test(d) ? d : null; };
const phoneKey = crypto.createHash('sha256').update('phone:' + config.secret).digest();
export const phoneHash = (p) => crypto.createHmac('sha256', phoneKey).update(p).digest('hex');
export const otpKey = crypto.createHash('sha256').update('otp:' + config.secret).digest();
