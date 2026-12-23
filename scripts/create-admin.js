// Usage: npm run create-admin -- you@example.com "Your Name"
// Generates a strong random password + TOTP secret and prints them ONCE. Nothing is stored in plain text.
import crypto from 'node:crypto';
import { db, now } from '../server/db.js';
import { hashPassword, newTotpSecret, encrypt } from '../server/security.js';

const [email, name = 'Store Admin'] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error('Usage: npm run create-admin -- you@example.com "Your Name"'); process.exit(1); }
const password = crypto.randomBytes(15).toString('base64url');
const secret = newTotpSecret();
const hash = await hashPassword(password);
db.prepare(`INSERT INTO users (email,name,pass_hash,role,totp_secret_enc,created_at) VALUES (?,?,?,'admin',?,?)
  ON CONFLICT(email) DO UPDATE SET pass_hash=excluded.pass_hash, role='admin', totp_secret_enc=excluded.totp_secret_enc, failed_logins=0, locked_until=0`)
  .run(email.toLowerCase(), name, hash, encrypt(secret), now());
console.log('\nAdmin ready. SAVE THESE NOW (shown only once):\n');
console.log('  E-mail   :', email.toLowerCase());
console.log('  Password :', password);
console.log('  2FA key  :', secret, '(add to Google Authenticator / Authy: "enter a setup key", type = time-based)');
console.log('  otpauth  :', `otpauth://totp/Sakshi%20Jewelry:${encodeURIComponent(email)}?secret=${secret}&issuer=Sakshi%20Jewelry\n`);
console.log('Sign in at /admin.html and change the password afterwards.\n');
