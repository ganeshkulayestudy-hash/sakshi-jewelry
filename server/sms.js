// SMS delivery. Providers: "console" (development: prints the message in the server terminal) and "twilio".
// India note: commercial SMS needs DLT registration of your sender ID and template. Use a provider that handles it
// (e.g. MSG91, Fast2SMS) - add a small function below, same signature - or Twilio with a registered sender.
import { config } from './config.js';

const twilio = async (to, body) => {
  const t = config.otp.twilio;
  if (!t.sid || !t.token || (!t.from && !t.service)) throw new Error('Twilio is not configured');
  const form = new URLSearchParams({ To: '+91' + to, Body: body });
  t.service ? form.set('MessagingServiceSid', t.service) : form.set('From', t.from);
  const r = await fetch(`${t.apiBase}/2010-04-01/Accounts/${encodeURIComponent(t.sid)}/Messages.json`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Basic ' + Buffer.from(`${t.sid}:${t.token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  if (!r.ok) throw new Error('SMS provider refused the message (' + r.status + ')');
};

export async function sendSms(phone10, text) {
  switch (config.otp.provider) {
    case 'twilio': return twilio(phone10, text);
    case 'console':
      if (config.isProd) throw new Error('SMS_PROVIDER=console cannot be used in production. Configure a real SMS provider.');
      console.log(`\n[SMS to +91${phone10}] ${text}\n`); return;
    default: throw new Error('Unknown SMS_PROVIDER');
  }
}
