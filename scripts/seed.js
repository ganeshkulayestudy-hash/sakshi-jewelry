import { db } from '../server/db.js';
import { PRODUCTS } from '../server/seed-data.js';

const n = db.prepare('SELECT COUNT(*) n FROM products').get().n;
if (n > 0 && !process.argv.includes('--force')) { console.log(`Catalogue already has ${n} products. Use --force to add missing demo items.`); process.exit(0); }
const ins = db.prepare(`INSERT OR IGNORE INTO products (slug,name,category,metal,purity,description,price_paise,mrp_paise,stock,weight_g,featured,active,created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)`);
let c = 0;
for (const p of PRODUCTS) c += Number(ins.run(p.slug, p.name, p.category, p.metal, p.purity, p.description, p.price_paise, p.mrp_paise, p.stock, p.weight_g, p.featured, Date.now() - c * 1000).changes);
console.log(`Seeded ${c} products.`);
