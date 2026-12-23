# HD photos and the extra security layers

## Product photos (HD / 4K-class)
1. `npm install` (adds the `sharp` image library), then start the site and sign in to **/admin**.
2. **Products -> Edit -> Photos -> Add photo.** JPEG, PNG or WebP, at least 800 px on the short side (2000-4000 px gives crisp zoom). Up to 8 photos per product; the first is the main photo.
3. The server never keeps your upload. It re-encodes it into **AVIF + WebP + JPEG** at 400 / 800 / 1280 / 1920 / 2560 px wide (never enlarged), converts to sRGB and **removes EXIF/GPS data**. Phones receive the smallest file their screen needs, in the newest format they support, so pages stay fast and sharp on high-density screens.
4. Shoppers see a gallery with thumbnails; **tap to zoom** opens a full-screen viewer (pinch, double-tap, drag, mouse wheel).
5. iPhone HEIC photos are not accepted (a deliberate safety choice): export them as JPEG first. Until a product has a photo, a built-in vector illustration is shown (sharp at any size, but not a photograph).

## Security layers added
| Layer | What it does |
|---|---|
| Encrypted personal data | Delivery addresses and phone numbers are AES-256-GCM encrypted in the database. A stolen database file does not reveal them. |
| Tamper-evident audit log | Each log entry is chained to the previous one with an HMAC. `npm run verify-audit` finds any edited or deleted entry. |
| Leaked-password check | Sign-up and password change refuse passwords seen in public breaches (only 5 characters of a hash are sent; if the service is down, sign-up still works). |
| Admin IP allow-list | Set `ADMIN_ALLOWED_IPS` so only your office/home IP can use the admin panel. |
| Session cap | At most 5 signed-in devices per account; the oldest are signed out. |
| Hardened uploads | Admin + CSRF + rate limit; real file type checked by content, not name; only JPEG/PNG/WebP decoded; decompression-bomb limit; files are regenerated, never stored as sent; served with `nosniff` and a sandbox policy. |
| Encrypted backups | `npm run backup` writes an encrypted, compressed snapshot (keeps the last 14). `npm run restore -- <file>` decrypts to a NEW file and never touches the live database. |
| security.txt | Set `SECURITY_CONTACT` to publish how to report vulnerabilities. |

## Important: keep your APP_SECRET safe
The encryption keys for addresses, phone numbers, 2-step codes and the audit chain are derived from `APP_SECRET` in your `.env`. **If you lose it, those fields cannot be recovered.** Save a copy in a password manager, and copy backups off this machine.

## Routine
- Daily: `npm run backup` (schedule it with Windows Task Scheduler) and copy the file to cloud storage.
- Weekly: `npm run verify-audit`.
- After every update: `npm audit --omit=dev` and `npm test`.
