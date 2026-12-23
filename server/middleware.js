import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { db, now } from './db.js';
import { randomToken, sha256, safeEqual, open } from './security.js';

export const COOKIE = config.isProd ? '__Host-sid' : 'sid';

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookieOpts(maxAgeMs) {
  // HttpOnly: JS cannot read it. SameSite=Strict: never sent on cross-site requests.
  // Secure + __Host- prefix in production: HTTPS only, no Domain attribute, Path=/.
  return { httpOnly: true, sameSite: 'strict', secure: config.isProd, path: '/', maxAge: maxAgeMs };
}

export function createSession(res, user) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const ttl = user.role === 'admin' ? config.adminSessionHours * 3600e3 : config.sessionDays * 86400e3;
  const t = now();
  db.prepare('INSERT INTO sessions (id_hash,user_id,csrf,created_at,expires_at,last_seen) VALUES (?,?,?,?,?,?)')
    .run(sha256(token), user.id, csrf, t, t + ttl, t);
  // At most 5 live sessions per account: a stolen-password attacker cannot hoard unlimited sessions.
  db.prepare(`DELETE FROM sessions WHERE user_id=? AND id_hash NOT IN
    (SELECT id_hash FROM sessions WHERE user_id=? ORDER BY created_at DESC LIMIT 5)`).run(user.id, user.id);
  res.cookie(COOKIE, token, cookieOpts(ttl));
  return csrf;
}

export function dropOldSession(req) {
  const tok = parseCookies(req.headers.cookie)[COOKIE];
  if (tok) db.prepare('DELETE FROM sessions WHERE id_hash=?').run(sha256(tok));
}

export function destroySession(req, res) {
  dropOldSession(req);
  res.clearCookie(COOKIE, { ...cookieOpts(0), maxAge: undefined });
}

/** Attach req.user / req.session if the cookie maps to a live server-side session. */
export function loadSession(req, _res, next) {
  req.user = null; req.session = null;
  const tok = parseCookies(req.headers.cookie)[COOKIE];
  if (tok && tok.length >= 40 && tok.length <= 64) {
    const row = db.prepare(`SELECT s.id_hash, s.csrf, s.expires_at, s.last_seen, u.id, u.email, u.name, u.phone, u.role
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`).get(sha256(tok));
    const t = now();
    const idle = row && row.role === 'admin' ? 30 * 60e3 : 3 * 86400e3; // idle timeout
    if (row && row.expires_at > t && t - row.last_seen < idle) {
      req.user = { id: row.id, email: row.email, name: row.name, phone: open(row.phone), role: row.role };
      req.session = { id_hash: row.id_hash, csrf: row.csrf };
      if (t - row.last_seen > 60e3) db.prepare('UPDATE sessions SET last_seen=? WHERE id_hash=?').run(t, row.id_hash);
    } else if (row) {
      db.prepare('DELETE FROM sessions WHERE id_hash=?').run(row.id_hash);
    }
  }
  next();
}

const allowedOrigins = new Set([config.siteUrl]);
if (!config.isProd) {
  allowedOrigins.add(`http://localhost:${config.port}`);
  allowedOrigins.add(`http://127.0.0.1:${config.port}`);
}

/** CSRF defence in depth: Origin allow-list + JSON-only (except binary uploads) + per-session token header. */
function csrf(req, res, next, allowRaw) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path === '/payments/webhook') return next(); // server-to-server, authenticated by HMAC signature
  const origin = req.headers.origin;
  if (!origin || !allowedOrigins.has(origin)) return res.status(403).json({ error: 'Blocked: invalid origin.' });
  if (!allowRaw && !req.is('application/json')) return res.status(415).json({ error: 'JSON required.' });
  if (req.user) {
    const sent = req.get('x-csrf-token') || '';
    if (!safeEqual(sent, req.session.csrf)) return res.status(403).json({ error: 'Blocked: bad CSRF token.' });
  }
  next();
}
export const csrfGuard = (req, res, next) => csrf(req, res, next, false);
export const csrfGuardRaw = (req, res, next) => csrf(req, res, next, true);   // image upload route only

/** Optional: restrict the admin account to office / home IPs (ADMIN_ALLOWED_IPS=1.2.3.4,5.6.7.8). */
export const adminIpOk = (req) => !config.adminAllowedIps.length || config.adminAllowedIps.includes(req.ip);

export const requireAuth = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: 'Please sign in.' });

export const requireAdmin = (req, res, next) =>
  req.user?.role === 'admin' && adminIpOk(req) ? next() : res.status(req.user ? 403 : 401).json({ error: 'Not allowed.' });

const limiter = (windowMs, limit, message) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: message }),
});
export const globalLimiter = limiter(15 * 60e3, 600, 'Too many requests. Please slow down.');
export const authLimiter = limiter(15 * 60e3, config.authRateMax, 'Too many attempts. Try again in a few minutes.');
export const otpLimiter = limiter(60 * 60e3, config.otp.ipPerHour, 'Too many code requests. Please try again later.');
export const orderLimiter = limiter(60 * 60e3, 20, 'Too many orders from this device. Try later.');
export const writeLimiter = limiter(60 * 1000, 60, 'Too many requests. Please slow down.');
export const uploadLimiter = limiter(60 * 60e3, 60, 'Too many uploads. Try again later.');
