// Builds preview/index.html: the real storefront (same HTML/CSS/JS) with an in-browser demo API,
// so it can be opened anywhere without running the server. Run: npm run build-preview
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../server/config.js';
import { PRODUCTS } from '../server/seed-data.js';
import { productSvg } from '../server/art.js';

const read = (f) => fs.readFileSync(path.join(ROOT, 'public', f), 'utf8');
const products = PRODUCTS.map((p, i) => ({ ...p, id: i + 1, active: 1,
  image: 'data:image/svg+xml;base64,' + Buffer.from(productSvg(p)).toString('base64') }));
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');
let page = read('index.html')
  .replace('<link rel="stylesheet" href="/css/styles.css">', `<style>${read('css/styles.css')}</style>`)
  .replace(/<link rel="(manifest|apple-touch-icon)"[^>]*>\n?/g, '')
  .replace(/<link rel="icon"[^>]*>/, '')
  .replace('</title>', '</title>\n<meta name="claude:search" content="Sakshi Jewelry is a mobile-first online jewellery store with gold, rose gold and silver rings, necklaces, earrings, bangles, pendants and mangalsutra. Browse the catalogue, add pieces to a bag and try the checkout flow with demo data. Ivory, maroon and gold styling. Similar to Tanishq or CaratLane.">')
  .replace(/<script src="\/js\/util.js"><\/script>\n<script src="\/js\/api.js"><\/script>\n<script src="\/js\/app.js"><\/script>/,
    () => `<script>window.__DEMO_PRODUCTS__=${safe(JSON.stringify(products))};</script>\n<script>${safe(read('js/util.js'))}</script>\n<script>${safe(read('js/api.js'))}</script>\n<script>${safe(read('js/demo-api.js'))}</script>\n<script>${safe(read('js/app.js'))}</script>`);
fs.mkdirSync(path.join(ROOT, 'preview'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'preview', 'index.html'), page);
console.log('preview/index.html written (' + Math.round(page.length / 1024) + ' KB)');
