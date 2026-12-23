'use strict';
/* PREVIEW ONLY: an in-browser stand-in for the server, used by the single-file preview build.
   It is NOT included in the real site (the real site talks to the secure Node/SQLite backend). */
window.__DEMO__ = true;
(function () {
  const DB = window.__DEMO_PRODUCTS__;
  let user = null, orders = [];
  const pub = (p) => ({ ...p, in_stock: p.stock > 0, low_stock: p.stock > 0 && p.stock <= 3 ? p.stock : null, featured: !!p.featured, image: p.image, images: [] });
  const fail = (m, s = 400) => Promise.reject(Object.assign(new Error(m), { status: s }));
  const ok = (d) => Promise.resolve(JSON.parse(JSON.stringify(d)));
  API.request = async function (method, path, body) {
    const [p, qs = ''] = path.split('?'); const q = new URLSearchParams(qs);
    await new Promise((r) => setTimeout(r, 120));
    if (p === '/auth/me') return ok({ user, csrf: user ? 'demo' : null });
    if (p === '/auth/otp/request') { if (!/^(\+?91)?[6-9]\d{9}$/.test(body.phone || '')) return fail('Enter a valid 10-digit Indian mobile number.'); return ok({ ok: true, cooldown: 30, dev_code: '123456' }); }   // preview only: no real SMS
    if (p === '/auth/register') { if (!body.name || !/^(\+?91)?[6-9]\d{9}$/.test(body.phone || '')) return fail('Enter your name and a valid mobile number.'); if (body.otp !== '123456') return fail('That code is wrong or has expired. Request a new one.'); if ((body.password || '').length < 10) return fail('Password must be at least 10 characters.'); user = { id: 1, name: body.name, email: null, phone: body.phone.slice(-10), role: 'customer' }; return ok({ user, csrf: 'demo' }); }
    if (p === '/auth/reset') { if (body.otp !== '123456') return fail('That code is wrong or has expired. Request a new one.'); return ok({ ok: true }); }
    if (p === '/auth/login') { const id = (body.login || '').trim(); if (!id || !body.password) return fail('Incorrect details. You have 2 attempts left before sign-in is locked for 15 minutes.', 401); user = { id: 1, name: id.includes('@') ? id.split('@')[0] : 'Guest', email: id.includes('@') ? id : null, phone: id.includes('@') ? null : id.slice(-10), role: 'customer' }; return ok({ user, csrf: 'demo' }); }
    if (p === '/auth/logout') { user = null; return ok({ ok: true }); }
    if (p === '/auth/password') return ok({ ok: true });
    if (p === '/products') {
      let r = DB.filter((x) => x.active !== 0);
      if (q.get('category')) r = r.filter((x) => x.category === q.get('category'));
      if (q.get('featured') === '1') r = r.filter((x) => x.featured);
      const t = (q.get('q') || '').toLowerCase(); if (t) r = r.filter((x) => (x.name + x.metal + x.category).toLowerCase().includes(t));
      const s = q.get('sort'); if (s === 'low') r.sort((a, b) => a.price_paise - b.price_paise); if (s === 'high') r.sort((a, b) => b.price_paise - a.price_paise); if (s === 'name') r.sort((a, b) => a.name.localeCompare(b.name));
      return ok({ total: r.length, page: 1, products: r.map(pub) });
    }
    if (p.startsWith('/products/')) { const x = DB.find((d) => d.slug === decodeURIComponent(p.slice(10))); if (!x) return fail('Product not found.', 404); return ok({ product: pub(x), related: DB.filter((d) => d.category === x.category && d.id !== x.id).slice(0, 4).map(pub) }); }
    const price = (items) => { const lines = items.map((i) => { const d = DB.find((x) => x.id === i.id); return { id: d.id, slug: d.slug, name: d.name, price_paise: d.price_paise, qty: i.qty, available: d.stock >= i.qty, image: d.image }; });
      const sub = lines.reduce((s, l) => s + l.price_paise * l.qty, 0); const ship = sub >= 1000000 ? 0 : 15000; return { lines, subtotal_paise: sub, shipping_paise: ship, total_paise: sub + ship }; };
    if (p === '/cart/quote') return ok(price(body.items));
    if (p === '/orders' && method === 'POST') {
      if (!user) return fail('Please sign in.', 401);
      const t = price(body.items); if (body.payment_method === 'cod' && t.total_paise > 2500000) return fail('Cash on delivery is available up to ₹25,000. Please pay online.');
      const no = 'SJ' + new Date().toISOString().slice(2, 10).replace(/-/g, '') + Math.random().toString(16).slice(2, 10).toUpperCase().padEnd(8, '0');
      orders.unshift({ order_no: no, status: body.payment_method === 'cod' ? 'confirmed' : 'pending', payment_method: body.payment_method, payment_status: 'unpaid', subtotal_paise: t.subtotal_paise, shipping_paise: t.shipping_paise, total_paise: t.total_paise, address: body.address, created_at: Date.now(), items: t.lines.map((l) => ({ name: l.name, price_paise: l.price_paise, qty: l.qty })) });
      return ok(body.payment_method === 'cod' ? { order_no: no } : { order_no: no, payment: { mode: 'demo' } });
    }
    if (p === '/payments/demo-confirm') { const o = orders.find((x) => x.order_no === body.order_no); if (o) { o.payment_status = 'paid'; o.status = 'confirmed'; } return ok({ ok: true }); }
    if (p === '/orders') return user ? ok({ orders }) : fail('Please sign in.', 401);
    if (p.startsWith('/orders/')) { const o = orders.find((x) => x.order_no === decodeURIComponent(p.slice(8))); return o ? ok({ order: o }) : fail('Order not found.', 404); }
    return fail('Not found.', 404);
  };
})();
