import { Router } from 'express';
import crypto from 'node:crypto';
import { db, now, tx, audit, auditRow } from '../db.js';
import { sealJson, openJson } from '../security.js';
import { config } from '../config.js';
import { requireAuth, orderLimiter } from '../middleware.js';
import { parse, orderSchema, itemsSchema } from '../validate.js';
import { z } from 'zod';
import { createOrder, orderPayments, capturePayment } from '../razorpay.js';
import { markPaid } from './payments.js';

const r = Router();
const COD_MAX = 2500000; // Rs 25,000: higher-value orders must be prepaid (fraud control)

function priceItems(items) {
  const merged = new Map();
  for (const i of items) merged.set(i.id, Math.min(5, (merged.get(i.id) ?? 0) + i.qty));
  const lines = [];
  for (const [id, qty] of merged) {
    const p = db.prepare('SELECT id,slug,name,price_paise,stock,active FROM products WHERE id=?').get(id);
    if (!p || !p.active) throw Object.assign(new Error('An item in your bag is no longer available.'), { status: 409 });
    lines.push({ ...p, qty });
  }
  const subtotal = lines.reduce((s, l) => s + l.price_paise * l.qty, 0);
  const shipping = subtotal >= config.freeShippingPaise ? 0 : config.shippingPaise;
  return { lines, subtotal, shipping, total: subtotal + shipping };
}

// Prices ALWAYS come from the database, never from the browser.
r.post('/cart/quote', (req, res) => {
  const items = parse(itemsSchema, req.body?.items, res); if (!items) return;
  try {
    const q = priceItems(items);
    res.json({
      lines: q.lines.map((l) => ({ id: l.id, slug: l.slug, name: l.name, price_paise: l.price_paise, qty: l.qty,
        available: l.stock >= l.qty,
        image: (() => { const k = db.prepare('SELECT key FROM product_images WHERE product_id=? ORDER BY sort,id LIMIT 1').get(l.id)?.key; return k ? `/media/p/${k}/w400.jpg` : `/img/p/${l.slug}.svg`; })() })),
      subtotal_paise: q.subtotal, shipping_paise: q.shipping, total_paise: q.total,
    });
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

const orderNo = () => 'SJ' + new Date().toISOString().slice(2, 10).replace(/-/g, '') + crypto.randomBytes(4).toString('hex').toUpperCase();

r.post('/orders', requireAuth, orderLimiter, async (req, res) => {
  const d = parse(orderSchema, req.body, res); if (!d) return;
  let order;
  try {
    order = tx(() => {
      const q = priceItems(d.items);
      if (d.payment_method === 'cod' && q.total > COD_MAX)
        throw Object.assign(new Error('Cash on delivery is available up to ₹25,000. Please pay online.'), { status: 400 });
      const no = orderNo();
      const info = db.prepare(`INSERT INTO orders (order_no,user_id,status,subtotal_paise,shipping_paise,total_paise,
        payment_method,payment_status,address_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(no, req.user.id, d.payment_method === 'cod' ? 'confirmed' : 'pending', q.subtotal, q.shipping, q.total,
          d.payment_method, 'unpaid', sealJson(d.address), now());
      const oid = Number(info.lastInsertRowid);
      for (const l of q.lines) {
        // Atomic stock decrement: fails (0 rows) rather than overselling under concurrent orders.
        const u = db.prepare('UPDATE products SET stock=stock-? WHERE id=? AND stock>=?').run(l.qty, l.id, l.qty);
        if (u.changes !== 1) throw Object.assign(new Error(`Sorry, "${l.name}" just went out of stock.`), { status: 409 });
        db.prepare('INSERT INTO order_items (order_id,product_id,name,price_paise,qty) VALUES (?,?,?,?,?)')
          .run(oid, l.id, l.name, l.price_paise, l.qty);
      }
      return { id: oid, order_no: no, total_paise: q.total, payment_method: d.payment_method };
    });
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not place the order.' });
  }
  audit(req, 'order_create', `${order.order_no} ${order.total_paise}`);
  if (order.payment_method === 'cod') return res.status(201).json({ order_no: order.order_no });

  try {
    if (config.razorpay.enabled) {
      const gid = (await createOrder(order)).id;
      db.prepare('UPDATE orders SET gateway_order_id=? WHERE id=?').run(gid, order.id);
      return res.status(201).json({ order_no: order.order_no, payment: { mode: 'razorpay', key_id: config.razorpay.keyId,
        gateway_order_id: gid, amount: order.total_paise, currency: 'INR' } });
    }
    if (config.demoPayments) return res.status(201).json({ order_no: order.order_no, payment: { mode: 'demo' } });
    throw new Error('No payment gateway configured');
  } catch {
    cancelAndRestock(order.order_no, 'gateway_error');
    res.status(502).json({ error: 'Online payment is unavailable right now. Please try again or choose Cash on Delivery.' });
  }
});

export function cancelAndRestock(orderNo, reason) {
  tx(() => {
    const o = db.prepare("SELECT id,status,payment_status FROM orders WHERE order_no=?").get(orderNo);
    if (!o || o.status === 'cancelled' || o.payment_status === 'paid') return;
    for (const it of db.prepare('SELECT product_id,qty FROM order_items WHERE order_id=?').all(o.id))
      db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(it.qty, it.product_id);
    db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run(o.id);
    auditRow(null, 'order_cancel', null, `${orderNo} ${reason}`);
  });
}

// Safety net for "customer paid but closed the browser / webhook missed": ask Razorpay what really happened.
// Returns true when the order turned out to be paid (or a payment is still being processed).
export async function reconcileOrder(o) {
  if (!config.razorpay.enabled || !o.gateway_order_id) return false;
  const { items = [] } = await orderPayments(o.gateway_order_id);
  for (const p of items) {
    if (p.amount !== o.total_paise || p.currency !== 'INR') continue;      // amount must match OUR price
    if (p.status === 'authorized') { try { await capturePayment(p.id, o.total_paise); } catch { /* retried next run */ } }
    if (p.status === 'captured' || p.status === 'authorized') {
      if (markPaid(o.order_no, p.id, o.total_paise)) { auditRow(null, 'payment_reconciled', null, o.order_no); return true; }
    }
  }
  return false;
}

// Unpaid online orders: reconcile with the gateway first, release the stock only after 30 minutes with no payment.
export function startExpiryJob() {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return; busy = true;
    try {
      const open = db.prepare("SELECT * FROM orders WHERE status='pending' AND payment_status='unpaid' AND payment_method='online' AND created_at<?")
        .all(now() - 3 * 60e3);
      for (const o of open) {
        let paid = false;
        try { paid = await reconcileOrder(o); } catch { if (o.gateway_order_id) continue; } // gateway unreachable: never cancel blindly
        if (!paid && o.created_at < now() - 30 * 60e3) cancelAndRestock(o.order_no, 'payment_timeout');
      }
    } finally { busy = false; }
  }, config.reconcileEveryMs);
  t.unref();
}

function view(o) {
  const items = db.prepare('SELECT product_id,name,price_paise,qty FROM order_items WHERE order_id=?').all(o.id);
  return { order_no: o.order_no, status: o.status, payment_method: o.payment_method, payment_status: o.payment_status,
    subtotal_paise: o.subtotal_paise, shipping_paise: o.shipping_paise, total_paise: o.total_paise,
    address: openJson(o.address_json), created_at: o.created_at, items };
}

// Customers only ever see their OWN orders (user_id is part of every query: no IDOR).
r.get('/orders', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.user.id);
  res.json({ orders: rows.map(view) });
});
r.get('/orders/:no', requireAuth, (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE order_no=? AND user_id=?').get(String(req.params.no), req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  res.json({ order: view(o) });
});

export default r;
