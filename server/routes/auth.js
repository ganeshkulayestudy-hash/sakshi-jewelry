import { Router } from 'express';
import { db, now, audit } from '../db.js';
import { hashPassword, verifyPassword, DUMMY_HASH, passwordProblem, decrypt, verifyTotp, seal, open, passwordBreached, normalizePhone, phoneHash, sha256 } from '../security.js';
import { issueOtp, consumeOtp } from '../otp.js';
import { createSession, destroySession, dropOldSession, requireAuth, authLimiter, otpLimiter, adminIpOk } from '../middleware.js';
import { parse, registerSchema, legacyRegisterSchema, otpRequestSchema, resetSchema, loginSchema, passwordSchema } from '../validate.js';
import { config } from '../config.js';

const r = Router();
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email?.endsWith('@phone.invalid') ? null : u.email, phone: open(u.phone), role: u.role });
const BREACHED = 'That password appears in known data breaches. Please choose a different one.';
const MAX_FAILS = config.maxLoginFails, LOCK_MS = config.lockMs;
const BAD_CODE = 'That code is wrong or has expired. Request a new one.';

r.get('/me', (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null, csrf: req.session?.csrf ?? null });
});

r.post('/otp/request', otpLimiter, async (req, res) => {
  const d = parse(otpRequestSchema, req.body, res); if (!d) return;
  const ph = normalizePhone(d.phone), h = phoneHash(ph);
  const exists = !!db.prepare('SELECT 1 FROM users WHERE phone_hash=?').get(h);
  const eligible = d.purpose === 'register' ? !exists : exists;      // the answer is identical either way (no account enumeration)
  try {
    const r2 = await issueOtp(ph, d.purpose, eligible);
    audit(req, 'otp_request', `${d.purpose} ${sha256(ph).slice(0, 8)}`);
    const out = { ok: true, cooldown: Math.ceil(config.otp.cooldownMs / 1000), message: 'If this number can be used, a 6-digit code has been sent by SMS.' };
    if (!r2.sent && r2.wait) out.wait = r2.wait;
    if (config.otp.devEcho && r2.code) out.dev_code = r2.code;
    res.json(out);
  } catch (e) { console.error('[otp]', e.message); res.status(503).json({ error: 'Could not send the SMS right now. Please try again shortly.' }); }
});

r.post('/register', authLimiter, async (req, res) => {
  const legacy = !config.otp.required;
  const d = parse(legacy ? legacyRegisterSchema : registerSchema, req.body, res); if (!d) return;
  const ph = d.phone ? normalizePhone(d.phone) : null;
  const mail = d.email || (ph ? `${ph}@phone.invalid` : null);
  const problem = passwordProblem(d.password, mail ?? '');
  if (problem) return res.status(400).json({ error: problem });
  if (await passwordBreached(d.password)) return res.status(400).json({ error: BREACHED });
  if (!legacy && !consumeOtp(ph, 'register', d.otp)) { audit(req, 'register_bad_otp'); return res.status(400).json({ error: BAD_CODE }); }
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(mail) || (ph && db.prepare('SELECT 1 FROM users WHERE phone_hash=?').get(phoneHash(ph))))
    return res.status(409).json({ error: 'An account with these details already exists. Try signing in.' });
  const hash = await hashPassword(d.password);
  const info = db.prepare('INSERT INTO users (email,name,phone,phone_hash,pass_hash,created_at) VALUES (?,?,?,?,?,?)')
    .run(mail, d.name, seal(ph), ph ? phoneHash(ph) : null, hash, now());
  const user = { id: Number(info.lastInsertRowid), email: mail, name: d.name, phone: ph, role: 'customer' };
  const csrf = createSession(res, user);
  audit(req, 'register', ph ? 'phone ' + sha256(ph).slice(0, 8) : mail, user.id);
  res.status(201).json({ user: publicUser(user), csrf });
});

// ---- sign-in: at most 3 wrong passwords, then a 15-minute lock (or unlock at once with an SMS code) ----
const attemptsLeft = (fails) => Math.max(0, MAX_FAILS - fails);
const failMsg = (fails) => fails >= MAX_FAILS
  ? 'Too many wrong attempts. For your safety sign-in is locked for 15 minutes. You can unlock it now with "Forgot password" (SMS code).'
  : `Incorrect details. You have ${attemptsLeft(fails)} attempt${attemptsLeft(fails) === 1 ? '' : 's'} left before sign-in is locked for 15 minutes.`;

r.post('/login', authLimiter, async (req, res) => {
  const d = parse(loginSchema, req.body, res); if (!d) return;
  const ident = (d.login ?? d.email).trim();
  const ph = ident.includes('@') ? null : normalizePhone(ident);
  const u = ident.includes('@') ? db.prepare('SELECT * FROM users WHERE email=?').get(ident)
    : ph ? db.prepare('SELECT * FROM users WHERE phone_hash=?').get(phoneHash(ph)) : undefined;
  // Unknown identifiers get the very same counter/lock behaviour, so the response never reveals whether an account exists.
  const key = u ? null : 'x:' + sha256(ident);
  const state = u ? { fails: u.failed_logins, locked: u.locked_until } : (db.prepare('SELECT fails, locked_until locked FROM login_attempts WHERE key=?').get(key) ?? { fails: 0, locked: 0 });
  if (state.locked > now()) {
    audit(req, 'login_locked', ident.includes('@') ? ident : 'phone', u?.id ?? null);
    return res.status(429).json({ error: failMsg(MAX_FAILS), locked: true });
  }
  const ok = await verifyPassword(d.password, u ? u.pass_hash : DUMMY_HASH);   // full hash always, so timing does not reveal the account
  let good = !!(u && ok);
  let step = 0;

  if (good && u.role === 'admin' && !adminIpOk(req)) { audit(req, 'admin_ip_blocked', ident, u.id); good = false; }
  else if (good && u.role === 'admin') {       // Admins MUST pass TOTP two-factor.
    if (!u.totp_secret_enc) good = config.isProd ? false : true;
    else {
      step = verifyTotp(decrypt(u.totp_secret_enc), d.otp ?? '') ?? 0;
      if (!step || step <= u.totp_last_step) good = false; // wrong code or replayed code
    }
  }
  if (!good) {
    const fails = (state.fails || 0) + 1, lock = fails >= MAX_FAILS;
    if (u) db.prepare('UPDATE users SET failed_logins=?, locked_until=? WHERE id=?').run(lock ? 0 : fails, lock ? now() + LOCK_MS : 0, u.id);
    else db.prepare('INSERT INTO login_attempts (key,fails,locked_until,updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET fails=excluded.fails, locked_until=excluded.locked_until, updated_at=excluded.updated_at')
      .run(key, lock ? 0 : fails, lock ? now() + LOCK_MS : 0, now());
    audit(req, 'login_fail', ident.includes('@') ? ident : 'phone', u?.id ?? null);
    return res.status(lock ? 429 : 401).json({ error: failMsg(fails), locked: lock, attempts_left: lock ? 0 : attemptsLeft(fails) });
  }
  db.prepare('UPDATE users SET failed_logins=0, locked_until=0, totp_last_step=MAX(totp_last_step,?) WHERE id=?').run(step, u.id);
  dropOldSession(req);                         // never reuse a pre-login session id (fixation)
  const csrf = createSession(res, u);
  audit(req, 'login_ok', ident.includes('@') ? ident : 'phone', u.id);
  res.json({ user: publicUser(u), csrf });
});

// Forgot password / unlock: needs an SMS code sent to the registered number.
r.post('/reset', authLimiter, async (req, res) => {
  const d = parse(resetSchema, req.body, res); if (!d) return;
  const ph = normalizePhone(d.phone);
  const u = db.prepare('SELECT * FROM users WHERE phone_hash=?').get(phoneHash(ph));
  const problem = passwordProblem(d.password, '');                    // checked first so a weak password does not burn the code
  if (problem) return res.status(400).json({ error: problem });
  if (await passwordBreached(d.password)) return res.status(400).json({ error: BREACHED });
  if (!u || u.role === 'admin' || !consumeOtp(ph, 'reset', d.otp)) { audit(req, 'reset_fail'); return res.status(400).json({ error: BAD_CODE }); }
  db.prepare('UPDATE users SET pass_hash=?, failed_logins=0, locked_until=0 WHERE id=?').run(await hashPassword(d.password), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);        // sign out every device
  audit(req, 'password_reset', '', u.id);
  res.json({ ok: true });
});

r.post('/logout', (req, res) => {
  if (req.user) audit(req, 'logout');
  destroySession(req, res);
  res.json({ ok: true });
});

r.post('/password', requireAuth, authLimiter, async (req, res) => {
  const d = parse(passwordSchema, req.body, res); if (!d) return;
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  if (!(await verifyPassword(d.current, u.pass_hash))) return res.status(401).json({ error: 'Current password is incorrect.' });
  const problem = passwordProblem(d.next, u.email);
  if (problem) return res.status(400).json({ error: problem });
  if (await passwordBreached(d.next)) return res.status(400).json({ error: BREACHED });
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(await hashPassword(d.next), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=? AND id_hash<>?').run(u.id, req.session.id_hash); // sign out other devices
  audit(req, 'password_change');
  res.json({ ok: true });
});

export default r;
