// Offline shell only. API traffic and anything with credentials is NEVER cached.
const V = 'sj-v2';
const IMG = 'sj-img-v1';   // photos are immutable (random key in the URL), so cache-first is safe
const SHELL = ['/', '/css/styles.css', '/js/util.js', '/js/api.js', '/js/app.js', '/icons/icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V && k !== IMG).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (u.pathname.startsWith('/media/')) {
    e.respondWith(caches.open(IMG).then((c) => c.match(e.request).then((m) => m || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && (SHELL.includes(u.pathname) || u.pathname.startsWith('/img/'))) { const c = r.clone(); caches.open(V).then((x) => x.put(e.request, c)); }
    return r;
  }).catch(() => caches.match(e.request).then((m) => m || caches.match('/'))));
});
