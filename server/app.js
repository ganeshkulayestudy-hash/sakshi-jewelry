import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import path from 'node:path';
import { config, ROOT } from './config.js';
import { db } from './db.js';
import { loadSession, csrfGuard, csrfGuardRaw, requireAdmin, uploadLimiter, globalLimiter } from './middleware.js';
import { processUpload, fileFor, MAX_BYTES } from './images.js';
import { audit } from './db.js';
import { productSvg } from './art.js';
import authRoutes from './routes/auth.js';
import productRoutes from './routes/products.js';
import { purgeOtps } from './otp.js';
import orderRoutes, { startExpiryJob } from './routes/orders.js';
import paymentRoutes, { webhook } from './routes/payments.js';
import adminRoutes from './routes/admin.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  // Health probe for the load balancer / container runtime: before the host and HTTPS checks, reveals nothing.
  app.get('/healthz', (_req, res) => res.set('Cache-Control', 'no-store').type('text/plain').send('ok'));

  // Internet-facing guards ------------------------------------------------------------------
  const siteHost = new URL(config.siteUrl).host.toLowerCase();
  app.use((req, res, next) => {            // Host-header allow-list: stops host-header poisoning and stray domains pointing at the server
    const h = String(req.headers.host || '').toLowerCase();
    if (h === siteHost || (!config.isProd && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h))) return next();
    res.status(421).type('text/plain').send('Misdirected request');
  });
  app.use((req, res, next) => {            // This is a same-origin app: pages are GET/HEAD only, the API takes writes. Everything else (TRACE, OPTIONS, PUT on pages...) is refused.
    const api = req.path.startsWith('/api/');
    if (req.method === 'GET' || req.method === 'HEAD' || (api && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method))) return next();
    res.set('Allow', api ? 'GET, HEAD, POST, PUT, PATCH, DELETE' : 'GET, HEAD').status(405).type('text/plain').send('Method not allowed');
  });
  if (config.isProd || process.env.ACCESS_LOG === '1') {   // one line per request; no query string, cookies or bodies are ever logged
    app.use((req, res, next) => {
      const t0 = process.hrtime.bigint();
      res.on('finish', () => console.log(JSON.stringify({ t: new Date().toISOString(), ip: req.ip, m: req.method, p: req.path.slice(0, 200), s: res.statusCode, ms: Math.round(Number(process.hrtime.bigint() - t0) / 1e6) })));
      next();
    });
  }

  if (config.isProd) {                       // force HTTPS behind the proxy
    app.use((req, res, next) => (req.secure ? next() : res.redirect(308, config.siteUrl + req.originalUrl)));
  }

  const rz = config.razorpay.enabled;
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'", ...(rz ? ['https://checkout.razorpay.com'] : [])],   // no inline scripts, no eval
        styleSrc: ["'self'"],                                                       // no inline styles
        imgSrc: ["'self'", 'data:', ...(rz ? ['https://*.razorpay.com'] : [])],
        fontSrc: ["'self'"],
        connectSrc: ["'self'", ...(rz ? ['https://api.razorpay.com', 'https://lumberjack.razorpay.com'] : [])],
        frameSrc: rz ? ['https://api.razorpay.com', 'https://checkout.razorpay.com'] : ["'none'"],
        manifestSrc: ["'self'"], workerSrc: ["'self'"],
        formAction: ["'self'"], baseUri: ["'none'"], objectSrc: ["'none'"], frameAncestors: ["'none'"],
        ...(config.isProd ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: config.isProd ? { maxAge: 63072000, includeSubDomains: true, preload: true } : false,
    crossOriginOpenerPolicy: { policy: rz ? 'same-origin-allow-popups' : 'same-origin' },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self), usb=(), interest-cohort=()');
    next();
  });
  app.use(compression());

  // Webhook first: needs the raw body for signature verification.
  app.post('/api/payments/webhook', globalLimiter, ...webhook);

  const api = express.Router();
  api.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  api.use(globalLimiter);
  api.use(express.json({ limit: '20kb', strict: true }));
  // Photo upload: binary body, so it has its own guard chain (session -> origin + CSRF token -> admin -> rate limit -> size cap).
  api.post('/admin/products/:id/images', loadSession, csrfGuardRaw, requireAdmin, uploadLimiter,
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: MAX_BYTES }), async (req, res) => {
      const id = parseInt(req.params.id);
      if (!id || !db.prepare('SELECT 1 FROM products WHERE id=?').get(id)) return res.status(404).json({ error: 'Product not found.' });
      if (db.prepare('SELECT COUNT(*) n FROM product_images WHERE product_id=?').get(id).n >= 8)
        return res.status(400).json({ error: 'A product can have up to 8 photos.' });
      const alt = String(req.query.alt ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 120);
      try {
        const r = await processUpload(req.body);
        const sort = (db.prepare('SELECT MAX(sort) m FROM product_images WHERE product_id=?').get(id).m ?? -1) + 1;
        db.prepare('INSERT INTO product_images (product_id,key,w,h,widths,color,alt,sort,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(id, r.key, r.w, r.h, r.widths.join(','), r.color, alt, sort, Date.now());
        audit(req, 'admin_image_upload', `${id} ${r.key} ${r.w}x${r.h}`);
        res.status(201).json({ image: { key: r.key, w: r.w, h: r.h, widths: r.widths } });
      } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not process that image.' }); }
    });
  api.use(loadSession);
  api.use(csrfGuard);
  api.use('/auth', authRoutes);
  api.use(productRoutes);
  api.use(orderRoutes);
  api.use(paymentRoutes);
  api.use('/admin', adminRoutes);
  api.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  api.use((err, _req, res, _next) => {       // never leak stack traces or internals
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large.' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    console.error('[api error]', err?.message);
    res.status(500).json({ error: 'Something went wrong.' });
  });
  app.use('/api', api);

  // Product art (slug is looked up in the DB: no user-controlled file paths anywhere).
  app.get('/img/p/:file', (req, res) => {
    const slug = String(req.params.file).replace(/\.svg$/, '');
    const p = db.prepare('SELECT slug,category,metal FROM products WHERE slug=?').get(slug);
    if (!p) return res.status(404).end();
    res.type('image/svg+xml').setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(productSvg(p));
  });

  // Processed photos only: key + file name are validated against strict patterns, so no path can be chosen by a visitor.
  app.get('/media/p/:key/:file', (req, res) => {
    const f = fileFor(String(req.params.key), String(req.params.file));
    if (!f) return res.status(404).end();
    res.set({ 'Content-Type': f.mime, 'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.sendFile(f.abs, { dotfiles: 'deny', headers: {} }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
  });
  app.get('/robots.txt', (_req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /admin\nDisallow: /api/\n'));
  app.get('/.well-known/security.txt', (_req, res) => {
    if (!config.securityContact) return res.status(404).end();
    res.type('text/plain').send(`Contact: ${config.securityContact}\nExpires: ${new Date(Date.now() + 365 * 864e5).toISOString()}\nPreferred-Languages: en\nCanonical: ${config.siteUrl}/.well-known/security.txt\n`);
  });

  const pub = path.join(ROOT, 'public');
  app.use(express.static(pub, {
    dotfiles: 'deny', index: false, etag: true, maxAge: config.isProd ? '1h' : 0,
    setHeaders: (res, f) => {
      if (f.endsWith('sw.js') || f.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      if (/admin\.(html|js)$/.test(f)) { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow'); }
    },
  }));
  const page = (f) => (_req, res) => res.sendFile(path.join(pub, f));
  app.get('/admin', (_req, res) => { res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }); res.sendFile(path.join(pub, 'admin.html')); });
  app.get('/', page('index.html'));
  app.get('*', (req, res) => (req.path.includes('.') ? res.status(404).end() : res.sendFile(path.join(pub, 'index.html'))));

  app.use((err, _req, res, _next) => {     // last resort for anything outside /api: no stack traces, ever
    console.error('[error]', err?.message);
    if (!res.headersSent) res.status(err?.status === 404 ? 404 : 500).type('text/plain').send('Something went wrong.');
  });

  startExpiryJob();
  setInterval(() => { try { purgeOtps(); } catch {} }, 3600e3).unref();
  return app;
}
