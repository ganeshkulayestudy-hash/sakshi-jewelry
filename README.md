# Sakshi Jewelry – secure, mobile-first online jewellery store

Stack: **Node.js 22+ · Express · SQLite (built-in `node:sqlite`) · vanilla-JS PWA frontend** (no heavy framework, no native modules, so it installs cleanly on Windows).

## Run it (Windows / Mac / Linux)
Needs Node.js 22.13 or newer (https://nodejs.org – LTS).
```
cd C:\Users\thega\Claude\Jewelry
npm install
npm run seed            # loads 16 demo products
npm run create-admin -- you@example.com "Your Name"   # prints a one-time password + 2FA key
npm start               # http://localhost:3000   (admin: http://localhost:3000/admin)
npm test                # 15 automated security tests
```
Or double-click `start.bat`. Open on your phone (same Wi-Fi) with `http://<PC-IP>:3000`
(set `SITE_URL=http://<PC-IP>:3000` in `.env` first so the Origin/CSRF check allows it).

## Folders
| Path | What |
|---|---|
| `server/` | Express app, security middleware, routes (`auth`, `products`, `orders`, `payments`, `admin`) |
| `public/` | Storefront (mobile-first PWA) and `/admin` panel |
| `scripts/` | `seed`, `create-admin`, `build-preview` |
| `tests/` | Security test-suite |
| `data/` | SQLite database (never committed, never served) |
| `preview/` | Single-file clickable demo (uses an in-browser fake API) |

## Going live (checklist)
1. Host on a Node host (Render, Railway, Fly.io, a VPS…) behind HTTPS. Set `NODE_ENV=production`, `SITE_URL=https://yourdomain`, `TRUST_PROXY=1`, and a 48+ byte random `APP_SECRET`.
2. Put Cloudflare (or similar) in front for DDoS/WAF/bot protection.
3. Payments: follow **docs/PAYMENTS.md** (Razorpay test keys -> `npm run check-payments -- --live` -> webhook -> go live). Admin can refund paid orders from the Orders tab.
4. Replace demo products/photos in `/admin` (real photos: add an `image` upload step or serve from a CDN and update the CSP `img-src`).
5. Back up `data/jewelry.db` daily (encrypted, off-site). Run `npm audit` and `npm test` before each deploy.
6. Add legal pages (Privacy, Terms, Returns, Shipping) and your GSTIN – required in India. Add an SMS/e-mail provider for order notifications and password reset.

See `SECURITY.md` for what is protected and what is still on your checklist.

## HD photos and extra security
Upload product photos in **Admin -> Products -> Edit -> Photos** (AVIF/WebP/JPEG at up to 2560 px, tap-to-zoom gallery). Run `npm install` after pulling this update (adds `sharp`). New commands: `npm run backup`, `npm run restore -- <file>`, `npm run verify-audit`. Full details: `docs/IMAGES-AND-SECURITY.md`.

## Mobile sign-up with OTP
Customers register and sign in with their mobile number. Locally, `SMS_PROVIDER=console` prints the OTP in the server window (add `OTP_DEV_ECHO=1` to also see it in the page). For real SMS set `SMS_PROVIDER=twilio` and the `TWILIO_*` values in `.env` yourself (India needs DLT registration; an Indian provider such as MSG91 can be added in `server/sms.js`). Three wrong passwords lock the account for 15 minutes; "Forgot password" resets it by SMS code.
