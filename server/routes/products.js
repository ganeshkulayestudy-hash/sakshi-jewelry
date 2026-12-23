import { Router } from 'express';
import { db } from '../db.js';

const r = Router();
export const CATEGORIES = [
  { id: 'rings', name: 'Rings' }, { id: 'necklaces', name: 'Necklaces' }, { id: 'earrings', name: 'Earrings' },
  { id: 'bangles', name: 'Bangles' }, { id: 'pendants', name: 'Pendants' }, { id: 'mangalsutra', name: 'Mangalsutra' },
];
const SORTS = {
  new: 'created_at DESC, id DESC', low: 'price_paise ASC', high: 'price_paise DESC', name: 'name ASC',
};
const cols = 'id,slug,name,category,metal,purity,description,price_paise,mrp_paise,stock,weight_g,featured';
const imgsFor = (ids) => {
  const by = new Map();
  if (!ids.length) return by;
  for (const i of db.prepare(`SELECT product_id,key,w,h,widths,color,alt FROM product_images WHERE product_id IN (${ids.map(() => '?').join(',')}) ORDER BY sort,id`).all(...ids)) {
    if (!by.has(i.product_id)) by.set(i.product_id, []);
    by.get(i.product_id).push({ key: i.key, w: i.w, h: i.h, widths: i.widths.split(',').map(Number), color: i.color, alt: i.alt });
  }
  return by;
};
const pub = (p, imgs = [], all = false) => ({
  id: p.id, slug: p.slug, name: p.name, category: p.category, metal: p.metal, purity: p.purity,
  description: p.description, price_paise: p.price_paise, mrp_paise: p.mrp_paise, weight_g: p.weight_g,
  featured: !!p.featured, in_stock: p.stock > 0, low_stock: p.stock > 0 && p.stock <= 3 ? p.stock : null,
  image: imgs[0] ? `/media/p/${imgs[0].key}/w400.jpg` : `/img/p/${p.slug}.svg`,
  images: all ? imgs : imgs.slice(0, 1),
});

r.get('/categories', (_q, res) => res.json({ categories: CATEGORIES }));

r.get('/products', (req, res) => {
  const where = ['active=1'], args = [];
  const cat = String(req.query.category ?? '');
  if (CATEGORIES.some((c) => c.id === cat)) { where.push('category=?'); args.push(cat); }
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    where.push("(name LIKE ? ESCAPE '\\' OR metal LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')");
    args.push(like, like, like);
  }
  if (req.query.featured === '1') where.push('featured=1');
  const sort = SORTS[req.query.sort] ?? SORTS.new;      // whitelist: never interpolate user input into SQL
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 24, 1), 48);
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const total = db.prepare(`SELECT COUNT(*) n FROM products WHERE ${where.join(' AND ')}`).get(...args).n;
  const rows = db.prepare(`SELECT ${cols} FROM products WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT ? OFFSET ?`)
    .all(...args, limit, (page - 1) * limit);
  const im = imgsFor(rows.map((r) => r.id));
  res.json({ total, page, products: rows.map((p) => pub(p, im.get(p.id))) });
});

r.get('/products/:slug', (req, res) => {
  const p = db.prepare(`SELECT ${cols} FROM products WHERE slug=? AND active=1`).get(String(req.params.slug));
  if (!p) return res.status(404).json({ error: 'Product not found.' });
  const related = db.prepare(`SELECT ${cols} FROM products WHERE category=? AND id<>? AND active=1 ORDER BY featured DESC LIMIT 4`)
    .all(p.category, p.id);
  const im = imgsFor([p.id, ...related.map((r) => r.id)]);
  res.json({ product: pub(p, im.get(p.id), true), related: related.map((r) => pub(r, im.get(r.id))) });
});

export default r;
