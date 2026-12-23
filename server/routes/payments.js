import { Router } from 'express';
import express from 'express';
import { z } from 'zod';
import { db, tx, now, audit } from '../db.js';
import { config } from '../config.js';
import { hmac, safeEqual } from '../security.js';
import { requireAuth, writeLimiter } from '../middleware.js';
import { parse } from '../validate.js';
import { capturePayment } from '../razorpay.js';

const r = Router();

export function markPaid(orderNo, paymentId, expectedAmount) {
  return tx(() => {
    const o = db.prepare('SELECT * FROM orders WHERE order_no=?').get(orderNo);
    if (!o || o.payment_method !== 'online') return false;
    if (expectedAmount != null && o.total_paise !== expectedAmount) return false; // amount tampering guard
    if (o.payment_status === 'paid') return true;                                  // idempotent
    if (o.status === 'cancelled') return false;
    db.prepare("UPDATE orders SET payment_status='paid', status='confirmed', gateway_payment_id=? WHERE id=?").run(paymentId, o.id);
    return true;
  });
}

// Browser hands us the gateway's signed result. We trust ONLY the HMAC, never the browser's word.
const verifySchema = z.object({
  order_no: z.string().regex(/^SJ[0-9A-F]{14}$/),
  razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
  razorpay_order_id: z.string().regex(/^order_[A-Za-z0-9]{6,40}$/),
  razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

r.post('/payments/verify', requireAuth, writeLimiter, (req, res) => {
  const d = parse(verifySchema, req.body, res); if (!d) return;
  if (!config.razorpay.enabled) return res.status(503).json({ error: 'Payments not configured.' });
  const o = db.prepare('SELECT * FROM orders WHERE order_no=? AND user_id=?').get(d.order_no, req.user.id);
  if (!o || o.gateway_order_id !== d.razorpay_order_id) return res.status(404).json({ error: 'Order not found.' });
  const expected = hmac(config.razorpay.keySecret, `${d.razorpay_order_id}|${d.razorpay_payment_id}`);
  if (!safeEqual(expected, d.razorpay_signature)) {
    audit(req, 'payment_bad_signature', d.order_no);
    return res.status(400).json({ error: 'Payment could not be verified.' });
  }
  if (!markPaid(d.order_no, d.razorpay_payment_id, null)) return res.status(409).json({ error: 'Order cannot be paid.' });
  audit(req, 'payment_ok', d.order_no);
  res.json({ ok: true });
});

// Development-only stand-in for the gateway (disabled in production and whenever Razorpay keys exist).
r.post('/payments/demo-confirm', requireAuth, writeLimiter, (req, res) => {
  if (!config.demoPayments || config.razorpay.enabled) return res.status(404).json({ error: 'Not found.' });
  const d = parse(z.object({ order_no: z.string().regex(/^SJ[0-9A-F]{14}$/) }).strict(), req.body, res); if (!d) return;
  const o = db.prepare('SELECT 1 FROM orders WHERE order_no=? AND user_id=?').get(d.order_no, req.user.id);
  if (!o || !markPaid(d.order_no, 'demo_' + Date.now(), null)) return res.status(404).json({ error: 'Order not found.' });
  res.json({ ok: true });
});

// Gateway -> server webhook. Needs the RAW body to check the signature; mounted before express.json().
export const webhook = [
  express.raw({ type: '*/*', limit: '100kb' }),
  (req, res) => {
    const secret = config.razorpay.webhookSecret;
    const sig = req.get('x-razorpay-signature') || '';
    if (!secret || !Buffer.isBuffer(req.body) || !safeEqual(hmac(secret, req.body), sig)) return res.status(400).end();
    const eventId = req.get('x-razorpay-event-id') || '';
    if (eventId) {
      const seen = db.prepare('INSERT OR IGNORE INTO webhook_events (id,ts) VALUES (?,?)').run(eventId, now());
      if (seen.changes === 0) return res.json({ ok: true, duplicate: true }); // replay protection
    }
    try {
      const ev = JSON.parse(req.body.toString('utf8'));
      const pay = ev?.payload?.payment?.entity;
      if (pay?.order_id) {
        const o = db.prepare('SELECT order_no FROM orders WHERE gateway_order_id=?').get(pay.order_id);
        if (o && ev.event === 'payment.captured') markPaid(o.order_no, pay.id, pay.amount);
        if (o && ev.event === 'payment.authorized' && pay.amount === db.prepare('SELECT total_paise t FROM orders WHERE order_no=?').get(o.order_no).t) {
          // Auto-capture is off in the Razorpay dashboard: capture so the money is not auto-refunded after ~5 days.
          capturePayment(pay.id, pay.amount).catch(() => {});
        }
        if (o && ev.event === 'payment.failed')
          db.prepare("UPDATE orders SET payment_status='failed' WHERE order_no=? AND payment_status='unpaid'").run(o.order_no);
      }
      const rf = ev?.payload?.refund?.entity;
      if (ev.event === 'refund.processed' && rf?.payment_id)
        db.prepare("UPDATE orders SET payment_status='refunded' WHERE gateway_payment_id=? AND payment_status='paid'").run(rf.payment_id);
    } catch { /* ignore malformed JSON after a valid signature */ }
    res.json({ ok: true });
  },
];

export default r;
