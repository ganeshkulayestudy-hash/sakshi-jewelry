# Going live on the internet — Sakshi Jewelry

The server refuses to start in production if anything dangerous is misconfigured. Check yourself any time:

    npm run preflight

## 1. Server and domain
- Any small Linux VPS (Ubuntu 24.04, 1 GB RAM is enough) in India, e.g. Mumbai region. Point your domain's A record at it.
- Firewall: allow only 22 (SSH, keys only), 80 and 443. **Never expose port 3000**; the app listens only behind the proxy.
- Install Node 22, Caddy (`deploy/Caddyfile` = automatic HTTPS + HSTS), unpack the project to `/opt/sakshi-jewelry`, run `npm ci --omit=dev --ignore-scripts && npm rebuild sharp`.
- Or use Docker: `docker build -t sakshi . && docker run -d --restart=always -p 127.0.0.1:3000:3000 -v sakshi-data:/data --env-file .env sakshi`.
- Run it as a normal user with `deploy/sakshi-jewelry.service`.

## 2. `.env` (only on the server; never in git, chat or e-mail)
    NODE_ENV=production
    SITE_URL=https://your-domain.in
    TRUST_PROXY=1                      # 2 if Cloudflare is also in front
    HOST=127.0.0.1
    APP_SECRET=<48+ random chars>      # node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
    BACKUP_PASSPHRASE=<different long passphrase, keep a copy OFFLINE>
    DB_PATH=/var/lib/sakshi/jewelry.db
    RAZORPAY_KEY_ID=rzp_live_...  RAZORPAY_KEY_SECRET=...  RAZORPAY_WEBHOOK_SECRET=...
    SMS_PROVIDER=twilio  TWILIO_ACCOUNT_SID=...  TWILIO_AUTH_TOKEN=...  TWILIO_FROM=...
    ADMIN_ALLOWED_IPS=<your office/home IP>   # strongly recommended
    SECURITY_CONTACT=mailto:you@your-domain.in
Losing `APP_SECRET` makes encrypted addresses and phone numbers unrecoverable: back it up offline.
`chmod 600 .env`. India SMS needs DLT registration (or a provider such as MSG91).

## 3. First run
1. `npm run create-admin -- you@your-domain.in "Your Name"` — save the password and the 2FA key; add the key to an authenticator app; sign in at `/admin`, change the password.
2. Add your real products and photos in the admin panel (remove the sample products).
3. Razorpay dashboard → Webhooks → `https://your-domain.in/api/payments/webhook`, events payment.captured, payment.authorized, payment.failed, refund.processed; same secret as `.env`.
4. `npm run preflight` must say READY, then `npm run check-payments -- --live`.
5. Place one real small order and refund it.

## 4. Keep it safe
- **Backups:** cron daily `npm run backup`, copy the files off the server; test `npm run restore` once.
- **Audit log:** weekly `npm run verify-audit`.
- **Updates:** monthly `npm audit --omit=dev` and `npm test`, OS updates (`unattended-upgrades`), then restart.
- **Logs:** one JSON line per request (no cookies, bodies or query strings). Rotate them (Caddy config already does).
- **Monitoring:** free uptime check on `https://your-domain.in/healthz` (UptimeRobot etc.).
- Optional: Cloudflare in front (free) for DDoS protection; then TRUST_PROXY=2.
- Submit the domain to https://hstspreload.org once HTTPS works for a week.

## What the app already enforces in production
HTTPS redirect + HSTS preload, strict CSP, host-header allow-list, `__Host-` HttpOnly SameSite=Strict cookies, CSRF, per-route rate limits, 3-wrong-password lock, OTP limits, encrypted personal data, tamper-evident audit log, server-side pricing, upload hardening, no stack traces, request timeouts, refusal to boot when unsafe.
