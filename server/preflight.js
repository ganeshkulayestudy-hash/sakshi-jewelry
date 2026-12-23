// Go-live gate. In production the server REFUSES to start if an error is found (a half-configured live shop is worse than a stopped one).
// Warnings are printed but do not stop the server. Pure function: easy to test.
export function checkProd(c, env = process.env) {
  const errors = [], warnings = [];
  const E = (m) => errors.push(m), W = (m) => warnings.push(m);
  if (!c.isProd) E('NODE_ENV must be "production".');
  if (!c.siteUrl.startsWith('https://')) E('SITE_URL must be your public https:// address.');
  if (/localhost|127\.0\.0\.1|example\./.test(c.siteUrl)) E('SITE_URL still points at a local/example address.');
  const sec = c.secret || '';
  if (sec.length < 48 || new Set(sec).size < 16) E('APP_SECRET must be 48+ random characters. Generate: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"');
  if (!c.trustProxy) E('TRUST_PROXY must be set (1 = one proxy such as Caddy/Nginx, 2 = CDN + proxy). The app speaks plain HTTP and must sit behind an HTTPS reverse proxy; without this, HTTPS redirects loop and every visitor shares one IP for rate limits.');
  if (!c.razorpay.enabled) E('Razorpay keys are missing (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).');
  else if (!c.razorpay.keyId.startsWith('rzp_live_')) W('Razorpay key is a TEST key: customers will not really be charged.');
  if (c.razorpay.enabled && (c.razorpay.webhookSecret || '').length < 12) E('RAZORPAY_WEBHOOK_SECRET (12+ chars) is required so payments are confirmed even if a customer closes the page.');
  if (c.otp.provider === 'console') E('SMS_PROVIDER=console cannot send real SMS. Set SMS_PROVIDER=twilio (or add your Indian SMS provider) so customers can receive OTPs.');
  if (c.otp.provider === 'twilio' && !(c.otp.twilio.sid && c.otp.twilio.token && (c.otp.twilio.from || c.otp.twilio.service))) E('Twilio is selected but TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM (or TWILIO_MESSAGING_SERVICE_SID) are missing.');
  if (!c.otp.required) E('REQUIRE_OTP must not be disabled in production.');
  if (!c.breachCheck) W('BREACH_CHECK is off: customers can choose passwords that are in public breach lists.');
  if (!c.adminAllowedIps.length) W('ADMIN_ALLOWED_IPS is empty: the admin panel is reachable from anywhere (still protected by password + 2FA). Restrict it to your office/home IP if it is static.');
  if (!env.BACKUP_PASSPHRASE || env.BACKUP_PASSPHRASE === c.secret) W('BACKUP_PASSPHRASE is not a separate secret. Set a different long passphrase and store it OFFLINE; backups cannot be opened without it.');
  if (!c.securityContact) W('SECURITY_CONTACT is empty: researchers have nowhere to report a problem (/.well-known/security.txt).');
  if (!/^([a-zA-Z]:\\|\/)/.test(c.dbPath)) W('DB_PATH is a relative path. Use an absolute path on a persistent, backed-up disk.');
  return { errors, warnings };
}

export function printReport({ errors, warnings }, log = console.error) {
  for (const m of errors) log('  BLOCKER  ' + m);
  for (const m of warnings) log('  warning  ' + m);
}
