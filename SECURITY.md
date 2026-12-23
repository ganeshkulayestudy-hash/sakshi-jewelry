# Security design

| Threat | Defence in this project |
|---|---|
| Stolen password database | Passwords hashed with **scrypt** (N=2¹⁵, per-user salt), constant-time compare; never logged or returned |
| Brute force / credential stuffing | Per-IP rate limits on auth, **account lockout** (5 fails → 15 min), generic error messages, equal-time hashing for unknown users |
| Session theft / fixation | Random 256-bit tokens, only the **SHA-256 hash is stored**; cookie `HttpOnly`, `SameSite=Strict`, `Secure` + `__Host-` prefix in production; session rotated at login; idle + absolute expiry (admin: 30 min idle / 2 h); other sessions revoked on password change |
| CSRF | `Origin` allow-list + JSON-only + per-session `X-CSRF-Token` + SameSite=Strict |
| XSS | Strict **CSP** (`script-src 'self'`, no inline/eval, `frame-ancestors 'none'`), auto-escaping templates, strict server-side validation, SVG served with a locked-down CSP |
| SQL injection | 100% parameterised queries; sort/filter values come from whitelists |
| Price / stock tampering | Browser sends only product ids + qty; **server prices everything**; strict schemas reject extra fields; atomic stock decrement in a DB transaction (no overselling) |
| IDOR | Every order query includes the logged-in `user_id` |
| Payment fraud | Card data never touches this server (Razorpay hosted checkout). Payments are only accepted after **HMAC-SHA256 signature verification**; webhook signature + replay protection + amount check; paid-but-unreported orders are recovered by reconciliation with the gateway (never cancelled while a payment exists); unpaid ones expire and restock; admin refunds are locked against double-submit |
| Admin takeover | Separate role, **mandatory TOTP two-factor** (replay-protected), short sessions, audit log, strict input schemas |
| Data at rest | TOTP seeds encrypted with AES-256-GCM (key derived from `APP_SECRET`); SQLite file kept outside the web root |
| Transport / headers | HSTS (production), HTTPS redirect, nosniff, Referrer-Policy, Permissions-Policy, COOP/CORP, no `X-Powered-By` |
| DoS | Body limit 20 KB, request timeouts, global + endpoint rate limits |
| Supply chain | Only 5 small, well-known dependencies; `npm audit` = 0 vulnerabilities at build time |
| Info leaks | Generic error bodies, no stack traces, audit log of security events |

## Not covered by code (you must do these)
- HTTPS certificate and a WAF/CDN (Cloudflare), server patching, firewall, encrypted off-site backups.
- E-mail/SMS verification and password-reset flow (needs a mail provider).
- Razorpay account / KYC, GST invoicing, DPDP-Act privacy notice and consent text.
- Periodic third-party penetration test before large-scale launch. No software can honestly promise "unhackable"; this is a strong, standards-based baseline.

## Hardening round 3 (see docs/IMAGES-AND-SECURITY.md)
Encrypted PII at rest, HMAC-chained audit log (`npm run verify-audit`), leaked-password check, optional admin IP allow-list, 5-session cap, locked-down photo-upload pipeline (decoder allow-list, content sniffing, re-encoding, EXIF removal), encrypted backups (`npm run backup` / `npm run restore`), security.txt. Install scripts are disabled (`.npmrc ignore-scripts=true`) as supply-chain protection; `sharp` is pinned to an audited version.

## Mobile-number accounts, OTP and the 3-attempt lock
- **Sign-up needs a one-time password (OTP)** sent by SMS to the mobile number. Codes are 6 digits, valid 5 minutes, stored only as an HMAC (never the code), single use, bound to the number and purpose; 5 wrong guesses burn the code; 30 s between sends; max 5 SMS per number per hour plus a per-IP cap.
- **Sign-in by mobile number or e-mail + password.** After **3 wrong passwords** the account locks for **15 minutes**; the right password is refused while locked. Unknown numbers/e-mails get the same counter, messages and lock, so nobody can tell whether an account exists. Admin TOTP failures count too.
- **Forgot password / unlock now:** reset with an SMS code. A reset clears the lock and signs out every device.
- The mobile number is encrypted at rest (AES-256-GCM) and looked up through a keyed hash (`phone_hash`).
- The OTP request answer is identical whether or not the number is registered (no account enumeration).
