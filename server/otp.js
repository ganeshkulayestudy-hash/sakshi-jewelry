// One-time passwords: 6 digits, 5 minutes, stored only as an HMAC (never the code itself), single use,
// only the newest code for a number+purpose is ever checked, 5 wrong guesses kill it, 30 s between sends, 5 sends per hour per number.
import crypto from 'node:crypto';
import { db, now } from './db.js';
import { config } from './config.js';
import { phoneHash, otpKey, safeEqual } from './security.js';
import { sendSms } from './sms.js';

const mac = (ph, purpose, code) => crypto.createHmac('sha256', otpKey).update(`${ph}|${purpose}|${code}`).digest('hex');

/** Returns {sent, wait?, code?}. Never throws for "too soon"; the caller answers identically either way. */
export async function issueOtp(phone10, purpose, deliver = true) {   // deliver=false: ineligible number - same timing/cooldown, nothing sent
  const ph = phoneHash(phone10), t = now(), o = config.otp;
  const last = db.prepare('SELECT created_at FROM otp_codes WHERE phone_hash=? ORDER BY id DESC LIMIT 1').get(ph);
  if (last && t - last.created_at < o.cooldownMs) return { sent: false, wait: Math.ceil((o.cooldownMs - (t - last.created_at)) / 1000) };
  const n = db.prepare('SELECT COUNT(*) c FROM otp_codes WHERE phone_hash=? AND created_at>?').get(ph, t - 3600e3).c;
  if (n >= o.maxPerHour) return { sent: false, wait: 3600 };
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  db.prepare('INSERT INTO otp_codes (phone_hash,purpose,code_hash,created_at,expires_at) VALUES (?,?,?,?,?)').run(ph, purpose, mac(ph, purpose, code), t, t + o.ttlMs);
  if (deliver) await sendSms(phone10, `${code} is your Sakshi Jewelry verification code. It expires in 5 minutes. Do not share it with anyone.`);
  return { sent: deliver, code: deliver ? code : undefined };
}

/** True once, then the code is burnt. */
export function consumeOtp(phone10, purpose, code) {
  const ph = phoneHash(phone10);
  const row = db.prepare('SELECT * FROM otp_codes WHERE phone_hash=? AND purpose=? ORDER BY id DESC LIMIT 1').get(ph, purpose);
  if (!row || row.expires_at < now() || row.tries >= config.otp.maxVerifyTries) return false;
  if (!/^\d{6}$/.test(String(code ?? ''))) return false;
  if (!safeEqual(row.code_hash, mac(ph, purpose, String(code)))) { db.prepare('UPDATE otp_codes SET tries=tries+1 WHERE id=?').run(row.id); return false; }
  db.prepare('DELETE FROM otp_codes WHERE phone_hash=? AND purpose=?').run(ph, purpose);   // burn this and every older code
  return true;
}
export const purgeOtps = () => db.prepare('DELETE FROM otp_codes WHERE expires_at<?').run(now() - 3600e3);
