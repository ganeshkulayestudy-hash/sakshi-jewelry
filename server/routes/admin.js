import { Router } from 'express';
import { z } from 'zod';
import { db, audit, tx, now } from '../db.js';
import { removeFiles } from '../images.js';
import { config } from '../config.js';
import { refundPayment } from '../razorpay.js';
import { openJson } from '../security.js';
import { requireAdmin, writeLimiter } from '../middleware.js';
import { parse, productSchema } from '../validate.js';
import { cancelAndRestock } from './orders.js';

const r = Router();
r.use(requireAdmin, writeLimiter);

r.get('/orders', (_req, res) => {
  const rows = db.prepare(`SELECT o.*, u.name customer, u.email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 200`).all();
  res.json({ orders: rows.map((o) => ({
    order_no: o.order_no, status: o.status, payment_method: o.payment_method, payment_status: o.payment_status,
    total_paise: o.total_paise, created_at: o.created_at, customer: o.customer, email: o.email,
    address: openJson(o.address_json),
    items: db.prepare('SELECT name,price_paise,qty FROM order_items WHERE order_id=?').all(o.id),
  })) });
});

const NEXT = { pending: ['confirmed', 'cancelled'], confirmed: ['packed', 'cancelled'], packed: ['shipped', 'cancelled'],
  shipped: ['delivered'], delivered: [], cancelled: [] };
r.patch('/orders/:no', (req, res) => {
  const d = parse(z.object({ status: z.enum(['confirmed', 'packed', 'shipped', 'delivered', 'cancelled']) }).strict(), req.body, res);
  if (!d) return;
  const o = db.prepare('SELECT status,payment_method,payment_status FROM orders WHERE order_no=?').get(String(req.params.no));
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  if (!NEXT[o.status].includes(d.status)) return res.status(400).json({ error: `Cannot move from ${o.status} to ${d.status}.` });
  if (d.status === 'cancelled') {
    if (o.payment_status === 'paid') return res.status(400).json({ error: 'This order is paid. Use “Refund” to return the money and cancel it.' });
    cancelAndRestock(req.params.no, 'admin');
  } else {
    db.prepare('UPDATE orders SET status=? WHERE order_no=?').run(d.status, req.params.no);
  }
  audit(req, 'admin_order_status', `${req.params.no} -> ${d.status}`);
  res.json({ ok: true });
});

// Refund a paid online order in full (money goes back to the customer's original payment method).
const refunding = new Set();                       // blocks double-clicks / parallel refunds of the same order
r.post('/orders/:no/refund', async (req, res) => {
  const no = String(req.params.no);
  const o = db.prepare('SELECT * FROM orders WHERE order_no=?').get(no);
  if (!o) return res.status(404).json({ error: 'Order not found.' });
  if (o.payment_method !== 'online' || o.payment_status !== 'paid' || !o.gateway_payment_id)
    return res.status(400).json({ error: 'Only paid online orders can be refunded.' });
  if (refunding.has(no)) return res.status(409).json({ error: 'A refund is already in progress.' });
  refunding.add(no);
  try {
    const demo = o.gateway_payment_id.startsWith('demo_');
    if (demo && config.razorpay.enabled) return res.status(400).json({ error: 'Demo payment cannot be refunded.' });
    if (!demo) await refundPayment(o.gateway_payment_id, o.total_paise, no);
    tx(() => {
      db.prepare("UPDATE orders SET payment_status='refunded' WHERE id=? AND payment_status='paid'").run(o.id);
      if (['pending', 'confirmed', 'packed'].includes(o.status)) {            // not shipped yet: put the items back on the shelf
        for (const it of db.prepare('SELECT product_id,qty FROM order_items WHERE order_id=?').all(o.id))
          db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(it.qty, it.product_id);
        db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run(o.id);
      }
    });
    audit(req, 'admin_refund', `${no} ${o.total_paise}`);
    res.json({ ok: true });
  } catch (e) {
    audit(req, 'admin_refund_failed', `${no} ${e.status || ''}`);
    res.status(e.gateway ? 502 : 500).json({ error: e.gateway ? `Gateway refused the refund: ${e.message}` : 'Refund failed.' });
  } finally { refunding.delete(no); }
});

r.get('/products', (_req, res) => {
  const ps = db.prepare('SELECT * FROM products ORDER BY id DESC').all();
  const im = db.prepare('SELECT id,product_id,key,w,h,alt FROM product_images ORDER BY sort,id').all();
  res.json({ products: ps.map((p) => ({ ...p, images: im.filter((i) => i.product_id === p.id) })) });
});

r.delete('/products/:id/images/:imgId', async (req, res) => {
  const img = db.prepare('SELECT * FROM product_images WHERE id=? AND product_id=?').get(parseInt(req.params.imgId), parseInt(req.params.id));
  if (!img) return res.status(404).json({ error: 'Photo not found.' });
  db.prepare('DELETE FROM product_images WHERE id=?').run(img.id);
  await removeFiles(img.key);
  audit(req, 'admin_image_delete', `${img.product_id} ${img.key}`);
  res.json({ ok: true });
});
r.post('/products/:id/images/:imgId/main', (req, res) => {
  const pid = parseInt(req.params.id), iid = parseInt(req.params.imgId);
  if (!db.prepare('SELECT 1 FROM product_images WHERE id=? AND product_id=?').get(iid, pid)) return res.status(404).json({ error: 'Photo not found.' });
  tx(() => {
    db.prepare('UPDATE product_images SET sort=sort+1 WHERE product_id=?').run(pid);
    db.prepare('UPDATE product_images SET sort=0 WHERE id=?').run(iid);
  });
  audit(req, 'admin_image_main', `${pid} ${iid}`);
  res.json({ ok: true });
});
r.patch('/products/:id/images/:imgId', (req, res) => {
  const d = parse(z.object({ alt: z.string().trim().max(120).regex(/^[^<>\u0000-\u001f]*$/) }).strict(), req.body, res); if (!d) return;
  const u = db.prepare('UPDATE product_images SET alt=? WHERE id=? AND product_id=?').run(d.alt, parseInt(req.params.imgId), parseInt(req.params.id));
  u.changes ? res.json({ ok: true }) : res.status(404).json({ error: 'Photo not found.' });
});

r.post('/products', (req, res) => {
  const p = parse(productSchema, req.body, res); if (!p) return;
  try {
    const info = db.prepare(`INSERT INTO products (slug,name,category,metal,purity,description,price_paise,mrp_paise,stock,weight_g,featured,active,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(p.slug, p.name, p.category, p.metal, p.purity, p.description, p.price_paise,
      p.mrp_paise ?? null, p.stock, p.weight_g ?? null, p.featured ? 1 : 0, p.active === false ? 0 : 1, Date.now());
    audit(req, 'admin_product_create', p.slug);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch { res.status(409).json({ error: 'That slug already exists.' }); }
});

r.put('/products/:id', (req, res) => {
  const id = parseInt(req.params.id); const p = parse(productSchema, req.body, res); if (!p || !id) return;
  try {
    const u = db.prepare(`UPDATE products SET slug=?,name=?,category=?,metal=?,purity=?,description=?,price_paise=?,mrp_paise=?,stock=?,weight_g=?,featured=?,active=? WHERE id=?`)
      .run(p.slug, p.name, p.category, p.metal, p.purity, p.description, p.price_paise, p.mrp_paise ?? null, p.stock,
        p.weight_g ?? null, p.featured ? 1 : 0, p.active === false ? 0 : 1, id);
    if (!u.changes) return res.status(404).json({ error: 'Not found.' });
    audit(req, 'admin_product_update', `${id} ${p.slug}`);
    res.json({ ok: true });
  } catch { res.status(409).json({ error: 'That slug already exists.' }); }
});

r.get('/audit', (_req, res) => res.json({ log: db.prepare('SELECT ts,user_id,action,ip,detail FROM audit_log ORDER BY id DESC LIMIT 100').all() }));

export default r;
