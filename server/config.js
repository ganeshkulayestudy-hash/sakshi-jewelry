import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (no dependency). Real environment variables win.
(function loadEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})();

const env = process.env;
export const isProd = env.NODE_ENV === 'production';
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });

function appSecret() {
  if (env.APP_SECRET && env.APP_SECRET.length >= 32) return env.APP_SECRET;
  if (isProd) {
    console.error('FATAL: APP_SECRET (>= 32 chars) is required in production.');
    process.exit(1);
  }
  // Development convenience: persistent random secret, never a hard-coded one.
  const f = path.join(ROOT, 'data', '.dev-secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('base64url'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}

export const config = {
  isProd,
  port: Number(env.PORT) || 3000,
  siteUrl: (env.SITE_URL || `http://localhost:${Number(env.PORT) || 3000}`).replace(/\/$/, ''),
  trustProxy: Math.max(0, Math.min(5, parseInt(env.TRUST_PROXY, 10) || 0)),   // number of proxies in front of the app
  secret: appSecret(),
  dbPath: env.DB_PATH || path.join(ROOT, 'data', 'jewelry.db'),
  razorpay: {
    keyId: env.RAZORPAY_KEY_ID || '',
    keySecret: env.RAZORPAY_KEY_SECRET || '',
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET || '',
    // Override is honoured ONLY outside production (lets tests talk to a local mock gateway).
    apiBase: (!isProd && env.RAZORPAY_API_BASE) || 'https://api.razorpay.com/v1',
  },
  uploadDir: env.UPLOAD_DIR || path.join(path.dirname(env.DB_PATH || path.join(ROOT, 'data', 'x')), 'uploads'),
  adminAllowedIps: (env.ADMIN_ALLOWED_IPS || '').split(',').map((x) => x.trim()).filter(Boolean),
  breachCheck: env.BREACH_CHECK ? ['1', 'true'].includes(env.BREACH_CHECK) : isProd,
  hibpBase: (!isProd && env.HIBP_API_BASE) || 'https://api.pwnedpasswords.com',
  otp: {
    required: !(!isProd && env.REQUIRE_OTP === '0'),          // phone + OTP sign-up (the legacy e-mail path exists only for automated tests)
    provider: env.SMS_PROVIDER || 'console',                   // console (prints to the server terminal) | twilio
    devEcho: !isProd && env.OTP_DEV_ECHO === '1',              // tests only: return the code in the API response
    ttlMs: 5 * 60e3, maxVerifyTries: 5, cooldownMs: Number(env.OTP_COOLDOWN_MS) || 30e3, maxPerHour: 5, ipPerHour: Number(env.OTP_IP_PER_HOUR) || 12,
    twilio: { sid: env.TWILIO_ACCOUNT_SID || '', token: env.TWILIO_AUTH_TOKEN || '', from: env.TWILIO_FROM || '', service: env.TWILIO_MESSAGING_SERVICE_SID || '',
      apiBase: (!isProd && env.TWILIO_API_BASE) || 'https://api.twilio.com' },
  },
  maxLoginFails: 3, lockMs: 15 * 60e3,
  securityContact: env.SECURITY_CONTACT || '',
  demoPayments: !isProd && env.DEMO_PAYMENTS !== '0',
  reconcileEveryMs: Number(env.RECONCILE_EVERY_MS) || 5 * 60e3,
  authRateMax: Number(env.AUTH_RATE_MAX) || 15,
  sessionDays: 7,
  adminSessionHours: 2,
  freeShippingPaise: 1000000, // free shipping above Rs 10,000
  shippingPaise: 15000,
};
config.razorpay.enabled = !!(config.razorpay.keyId && config.razorpay.keySecret);
if (isProd && !config.siteUrl.startsWith('https://')) {
  console.error('FATAL: SITE_URL must be https:// in production.');
  process.exit(1);
}
