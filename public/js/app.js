'use strict';
(function () {
  const S = { user: null, cart: [], all: null };
  const CATS = [['rings', 'Rings'], ['necklaces', 'Necklaces'], ['earrings', 'Earrings'], ['bangles', 'Bangles'], ['pendants', 'Pendants'], ['mangalsutra', 'Mangalsutra']];
  const main = document.getElementById('main');
  const I = {
    bag: '<svg viewBox="0 0 24 24"><path d="M5 8h14l-1 12H6L5 8Z"/><path d="M9 8a3 3 0 0 1 6 0"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></svg>',
  };

  /* ---------- cart (browser only stores product ids + quantities; the SERVER prices everything) ---------- */
  try { S.cart = (JSON.parse(localStorage.getItem('sj_cart')) || []).filter((i) => Number.isInteger(i.id) && Number.isInteger(i.qty)).slice(0, 20); } catch { S.cart = []; }
  function saveCart() {
    try { localStorage.setItem('sj_cart', JSON.stringify(S.cart)); } catch { /* private mode */ }
    const n = S.cart.reduce((s, i) => s + i.qty, 0);
    for (const id of ['bag-count', 'bag-count2']) { const b = document.getElementById(id); b.textContent = n; b.hidden = !n; }
  }
  function addToCart(id, qty = 1) {
    const it = S.cart.find((i) => i.id === id);
    if (it) it.qty = Math.min(5, it.qty + qty); else S.cart.push({ id, qty: Math.min(5, qty) });
    saveCart(); toast('Added to your bag');
  }

  /* ---------- session ---------- */
  async function loadMe() {
    try { const d = await API.get('/auth/me'); S.user = d.user; API.csrf = d.csrf; } catch { S.user = null; }
  }

  /* ---------- helpers ---------- */
  const parseHash = () => {
    const h = location.hash.replace(/^#/, '') || '/';
    const [p, q = ''] = h.split('?');
    return { path: p, q: new URLSearchParams(q) };
  };
  const go = (h) => { if (location.hash === h) route(); else location.hash = h; };
  const loadAll = async () => (S.all ||= (await API.get('/products?limit=48')).products);
  const errBox = (e) => html`<div class="empty"><p>${e.message || 'Something went wrong.'}</p><a class="btn ghost sm" href="#/">Back to home</a></div>`;
  const discount = (p) => (p.mrp_paise && p.mrp_paise > p.price_paise ? Math.round((1 - p.price_paise / p.mrp_paise) * 100) : 0);


  /* ---------- responsive HD images: AVIF -> WebP -> JPEG, DPR-aware srcset, vector fallback ---------- */
  const mediaUrl = (im, w, ext) => '/media/p/' + im.key + '/w' + w + '.' + ext;
  function art(p, sizes, o = {}) {
    const im = p.images && p.images[o.index || 0];
    const eager = o.eager ? 'eager' : 'lazy';
    if (!im) return html`<img class="${o.cls || ''}" src="${p.image}" alt="${o.alt ?? p.name}" width="${o.w || 400}" height="${o.h || 400}" loading="${eager}" decoding="async">`;
    const set = (ext) => im.widths.map((w) => mediaUrl(im, w, ext) + ' ' + w + 'w').join(', ');
    const mid = im.widths.find((w) => w >= 800) || im.widths[im.widths.length - 1];
    return html`<picture><source type="image/avif" srcset="${set('avif')}" sizes="${sizes}"><source type="image/webp" srcset="${set('webp')}" sizes="${sizes}"><img class="${o.cls || ''}" src="${mediaUrl(im, mid, 'jpg')}" srcset="${set('jpg')}" sizes="${sizes}" alt="${o.alt ?? (im.alt || p.name)}" width="${im.w}" height="${im.h}" loading="${eager}" fetchpriority="${o.eager ? 'high' : 'auto'}" decoding="async"></picture>`;
  }
  let gal = { p: null, i: 0 };

  function card(p) {
    const off = discount(p);
    return html`<article class="card">
      <a class="ph" href="${'#/p/' + p.slug}">${art(p, '(min-width: 900px) 24vw, 48vw')}
        ${!p.in_stock ? html`<span class="tag out">Sold out</span>` : p.low_stock ? html`<span class="tag warn">Only ${p.low_stock} left</span>` : p.featured ? html`<span class="tag">Bestseller</span>` : ''}</a>
      <div class="bd"><a href="${'#/p/' + p.slug}"><h3>${p.name}</h3></a>
        <div class="meta">${p.metal} • ${p.purity}${p.weight_g ? ` • ${p.weight_g} g` : ''}</div>
        <div><span class="price">${rupees(p.price_paise)}</span>${off ? html`<span class="mrp">${rupees(p.mrp_paise)}</span><span class="off">${off}% off</span>` : ''}</div>
        <div class="add"><button class="btn dark sm block" data-action="add" data-id="${p.id}" ${p.in_stock ? '' : 'disabled'}>${p.in_stock ? 'Add to bag' : 'Sold out'}</button></div></div></article>`;
  }

  /* ---------- views ---------- */
  async function home() {
    const all = await loadAll();
    const featured = all.filter((p) => p.featured).slice(0, 8);
    const cover = (c) => all.find((p) => p.category === c)?.image;
    const heroP = all.find((p) => p.slug === 'tara-temple-necklace') || all[0];
    return html`
    <section class="hero"><div class="hero-in"><div>
      <small>Wedding &amp; festive collection</small><h1>Jewellery that tells<br>your story</h1>
      <p>BIS hallmarked gold, rose gold and silver, handcrafted in Mumbai and delivered insured to your door.</p>
      <a class="btn" href="#/shop">Shop the collection</a></div>
      ${heroP.images && heroP.images[0] ? art(heroP, '(min-width: 900px) 340px, 70vw', { cls: 'hero-art', alt: 'Featured jewellery', eager: true }) : html`<img class="hero-art" src="${heroP.image}" alt="Featured necklace" width="340" height="340" fetchpriority="high">`}</div></section>
    <div class="wrap">
      <section class="sec"><div class="sec-head"><h2>Shop by category</h2></div>
        <div class="cats">${CATS.map(([id, n]) => html`<a class="cat" href="${'#/shop?category=' + id}"><img src="${cover(id)}" alt="" loading="lazy" width="120" height="120">${n}</a>`)}</div></section>
      <section class="sec"><div class="sec-head"><h2>Bestsellers</h2><a href="#/shop">View all</a></div>
        <div class="grid">${featured.map(card)}</div></section>
      <section class="sec trust">
        <div><b>BIS Hallmarked</b>Certified purity on every piece</div><div><b>Insured delivery</b>Tracked and fully insured</div>
        <div><b>7-day returns</b>Easy, no-questions returns</div><div><b>Secure payments</b>UPI, cards &amp; net banking</div></section>
    </div>`;
  }

  async function shop(q) {
    const cat = q.get('category') || '', term = q.get('q') || '', sort = q.get('sort') || 'new';
    const params = new URLSearchParams({ limit: '48', sort }); if (cat) params.set('category', cat); if (term) params.set('q', term);
    const d = await API.get('/products?' + params);
    const link = (c) => '#/shop?' + new URLSearchParams({ ...(c ? { category: c } : {}), ...(term ? { q: term } : {}), sort });
    return html`<div class="wrap"><h1>${cat ? (CATS.find((c) => c[0] === cat)?.[1] ?? 'Shop') : 'All jewellery'}</h1>
      <form class="bar" data-form="search"><div class="search"><input type="search" name="q" value="${term}" placeholder="Search rings, gold, earrings…" aria-label="Search" maxlength="60" id="q"></div>
        <select class="sort" name="sort" aria-label="Sort" data-action="sort">${[['new', 'Newest'], ['low', 'Price: low'], ['high', 'Price: high'], ['name', 'A–Z']].map(([v, n]) => html`<option value="${v}" ${v === sort ? 'selected' : ''}>${n}</option>`)}</select></form>
      <div class="chips"><a class="chip ${cat ? '' : 'on'}" href="${link('')}">All</a>${CATS.map(([id, n]) => html`<a class="chip ${cat === id ? 'on' : ''}" href="${link(id)}">${n}</a>`)}</div>
      ${d.products.length ? html`<div class="grid">${d.products.map(card)}</div>` : html`<div class="empty"><p>No pieces match your search.</p></div>`}</div>`;
  }

  async function product(slug) {
    const { product: p, related } = await API.get('/products/' + encodeURIComponent(slug));
    const off = discount(p);
    document.title = p.name + ' | Sakshi Jewelry';
    gal = { p, i: 0 };
    return html`<div class="wrap"><div class="pdp"><div><div class="gal" id="gal"><button class="zoombtn" data-action="zoom" aria-label="Zoom photo">${art(p, '(min-width: 900px) 50vw, 100vw', { eager: true, w: 800, h: 800 })}<span class="zh">Tap to zoom</span></button></div>
        ${(p.images || []).length > 1 ? html`<div class="thumbs">${p.images.map((im, i) => html`<button class="th ${i === 0 ? 'on' : ''}" data-action="thumb" data-i="${i}" aria-label="${'Photo ' + (i + 1)}"><img src="${mediaUrl(im, im.widths[0], 'jpg')}" alt="" width="64" height="64" loading="lazy"></button>`)}</div>` : ''}</div>
      <div><p class="meta"><a href="${'#/shop?category=' + p.category}">${p.category}</a></p><h1>${p.name}</h1>
        <div><span class="price">${rupees(p.price_paise)}</span>${off ? html`<span class="mrp">${rupees(p.mrp_paise)}</span><span class="off">${off}% off</span>` : ''}</div>
        <p class="note">Inclusive of all taxes. ${p.price_paise >= 1000000 ? 'Free insured shipping.' : 'Free shipping above ₹10,000.'}</p>
        <p>${p.description}</p>
        <div class="specs"><div><b>Metal</b>${p.metal}</div><div><b>Purity</b>${p.purity}</div><div><b>Weight</b>${p.weight_g ? p.weight_g + ' g' : '—'}</div><div><b>Hallmark</b>BIS certified</div></div>
        ${p.low_stock ? html`<p class="err">Only ${p.low_stock} left in stock</p>` : ''}
        <div class="stickybuy"><span class="p">${rupees(p.price_paise)}</span>
          <button class="btn dark" data-action="add" data-id="${p.id}" ${p.in_stock ? '' : 'disabled'}>${p.in_stock ? 'Add to bag' : 'Sold out'}</button>
          <button class="btn" data-action="buy" data-id="${p.id}" ${p.in_stock ? '' : 'disabled'}>Buy now</button></div></div></div>
      ${related.length ? html`<section class="sec"><h2>You may also like</h2><div class="grid">${related.map(card)}</div></section>` : ''}</div>`;
  }

  async function bag() {
    if (!S.cart.length) return html`<div class="wrap empty">${raw(I.bag)}<h2>Your bag is empty</h2><p>Find something you love.</p><a class="btn" href="#/shop">Start shopping</a></div>`;
    let q;
    try { q = await API.post('/cart/quote', { items: S.cart }); }
    catch (e) { if (e.status === 409) { S.cart = []; saveCart(); } throw e; }
    const ok = q.lines.every((l) => l.available);
    S.cart = q.lines.map((l) => ({ id: l.id, qty: l.qty })); saveCart();
    return html`<div class="wrap"><h1>Your bag</h1><div class="layout2"><div>
      ${q.lines.map((l) => html`<div class="line"><a href="${'#/p/' + l.slug}"><img src="${l.image}" alt="" width="76" height="76"></a>
        <div><h3>${l.name}</h3><div class="price">${rupees(l.price_paise)}</div>
          ${l.available ? '' : html`<div class="err">Not enough stock for this quantity</div>`}
          <div class="qty"><button data-action="qty" data-id="${l.id}" data-d="-1" aria-label="Decrease">−</button><span>${l.qty}</span><button data-action="qty" data-id="${l.id}" data-d="1" aria-label="Increase">+</button></div></div>
        <button class="link" data-action="remove" data-id="${l.id}">Remove</button></div>`)}</div>
      <div><div class="sum"><div><span>Subtotal</span><span>${rupees(q.subtotal_paise)}</span></div>
        <div><span>Shipping</span><span>${q.shipping_paise ? rupees(q.shipping_paise) : 'Free'}</span></div>
        <div class="tot"><span>Total</span><span>${rupees(q.total_paise)}</span></div></div>
        <button class="btn block" data-action="checkout" ${ok ? '' : 'disabled'}>Checkout securely</button>
        <p class="note">🔒 Encrypted checkout. Prices are verified by our server.</p></div></div></div>`;
  }

  async function checkout() {
    if (!S.user) return go('#/login?next=checkout');
    if (!S.cart.length) return go('#/bag');
    const q = await API.post('/cart/quote', { items: S.cart });
    const u = S.user;
    const f = (n, l, ex = {}) => html`<div class="fld"><label for="${n}">${l}</label><input id="${n}" name="${n}" ${ex.type ? raw('type="' + ex.type + '"') : ''} ${ex.ac ? raw('autocomplete="' + ex.ac + '"') : ''} ${ex.inputmode ? raw('inputmode="' + ex.inputmode + '"') : ''} maxlength="${ex.max || 120}" ${ex.opt ? '' : 'required'} value="${ex.v || ''}"></div>`;
    return html`<div class="wrap"><h1>Checkout</h1><div class="layout2"><form class="f" data-form="checkout" novalidate>
      <div class="panel"><h3>Delivery address</h3>
        ${f('name', 'Full name', { ac: 'name', v: u.name, max: 80 })}${f('phone', 'Mobile number', { type: 'tel', ac: 'tel', inputmode: 'numeric', v: u.phone || '', max: 13 })}
        ${f('line1', 'Address line 1', { ac: 'address-line1' })}${f('line2', 'Address line 2 (optional)', { ac: 'address-line2', opt: 1 })}
        <div class="two">${f('city', 'City', { ac: 'address-level2', max: 60 })}${f('state', 'State', { ac: 'address-level1', max: 60 })}</div>
        ${f('pincode', 'PIN code', { ac: 'postal-code', inputmode: 'numeric', max: 6 })}</div>
      <div class="panel"><h3>Payment</h3>
        <label class="opt"><input type="radio" name="pay" value="online" checked><span><b>Pay online</b><br><span class="note">UPI, cards, net banking</span></span></label>
        <div class="fld"></div>
        <label class="opt"><input type="radio" name="pay" value="cod"><span><b>Cash on delivery</b><br><span class="note">Orders up to ₹25,000</span></span></label></div>
      <p class="err" id="ferr" role="alert"></p>
      <button class="btn block" id="place" type="submit">Place order • ${rupees(q.total_paise)}</button>
      <p class="note">${raw(I.shield)} We never see or store your card details. Payments are handled by the gateway.</p></form>
      <div class="sum"><h3>Order summary</h3>${q.lines.map((l) => html`<div><span>${l.name} × ${l.qty}</span><span>${rupees(l.price_paise * l.qty)}</span></div>`)}
        <div><span>Shipping</span><span>${q.shipping_paise ? rupees(q.shipping_paise) : 'Free'}</span></div><div class="tot"><span>Total</span><span>${rupees(q.total_paise)}</span></div></div></div></div>`;
  }

  async function orderView(no, isNew) {
    const { order: o } = await API.get('/orders/' + encodeURIComponent(no));
    return html`<div class="wrap">${isNew ? html`<div class="empty"><div class="ok-badge">${raw(I.check)}</div><h2>Thank you, ${S.user?.name?.split(' ')[0] || ''}!</h2><p>Your order is placed. We'll message you when it ships.</p></div>` : html`<h1>Order</h1>`}
      <div class="panel"><div class="two"><div><b>${o.order_no}</b><div class="note">${dateFmt(o.created_at)}</div></div><div>
        <span class="status ${o.status}">${o.status}</span> <span class="status ${o.payment_status}">${o.payment_method === 'cod' ? 'Pay on delivery' : o.payment_status}</span></div></div>
        ${o.items.map((i) => html`<div class="sum"><div><span>${i.name} × ${i.qty}</span><span>${rupees(i.price_paise * i.qty)}</span></div></div>`)}
        <div class="sum"><div class="tot"><span>Total</span><span>${rupees(o.total_paise)}</span></div></div>
        <p class="note">Deliver to: ${o.address.name}, ${o.address.line1}${o.address.line2 ? ', ' + o.address.line2 : ''}, ${o.address.city}, ${o.address.state} ${o.address.pincode}</p></div>
      <a class="btn ghost" href="#/shop">Continue shopping</a></div>`;
  }

  async function login(q) {
    if (S.user) return go('#/account');
    const m = q.get('mode'); const mode = m === 'register' ? 'register' : m === 'reset' ? 'reset' : 'login';
    const fld = (n, l, t = 'text', ac = '', ex = '') => html`<div class="fld"><label for="${n}">${l}</label><input id="${n}" name="${n}" type="${t}" autocomplete="${ac}" required ${raw(ex)}></div>`;
    const phoneBox = html`<div class="fld"><label for="phone">Mobile number</label><div class="otprow"><span class="cc">+91</span><input id="phone" name="phone" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="10-digit number" required><button class="btn ghost sm" type="button" data-action="otp" id="otpbtn">Send OTP</button></div></div>
      <div class="fld"><label for="otp">6-digit code (SMS)</label><input id="otp" name="otp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" required></div>`;
    const tabs = mode === 'reset' ? '' : html`<div class="seg"><button data-action="mode" data-m="login" class="${mode === 'login' ? 'on' : ''}">Sign in</button><button data-action="mode" data-m="register" class="${mode === 'register' ? 'on' : ''}">Create account</button></div>`;
    const body = mode === 'register' ? html`${fld('name', 'Full name', 'text', 'name', 'maxlength="60"')}${phoneBox}${fld('password', 'Create a password', 'password', 'new-password', 'maxlength="128"')}<p class="note">At least 10 characters, with letters and numbers. We send a code by SMS to confirm your mobile number.</p>`
      : mode === 'reset' ? html`<h2 class="rh">Reset password</h2><p class="note">Enter your registered mobile number. This also unlocks your account.</p>${phoneBox}${fld('password', 'New password', 'password', 'new-password', 'maxlength="128"')}`
      : html`${fld('login', 'Mobile number or e-mail', 'text', 'username', 'maxlength="254" inputmode="email" autocapitalize="none" spellcheck="false"')}${fld('password', 'Password', 'password', 'current-password', 'maxlength="128"')}<p class="note">After 3 wrong passwords, sign-in locks for 15 minutes.</p><a class="lnk" href="#/login?mode=reset${q.get('next') ? '&next=checkout' : ''}">Forgot password? Reset with SMS code</a>`;
    return html`<div class="wrap">${tabs}
      <form class="f" data-form="${mode}" novalidate>${body}
        <p class="err" id="ferr" role="alert"></p><button class="btn block" type="submit">${mode === 'register' ? 'Create account' : mode === 'reset' ? 'Set new password' : 'Sign in'}</button></form>
      ${mode === 'reset' ? html`<p class="note"><a class="lnk" href="#/login">Back to sign in</a></p>` : ''}</div>`;
  }

  async function account() {
    if (!S.user) return go('#/login');
    const { orders } = await API.get('/orders');
    return html`<div class="wrap"><h1>Hello, ${S.user.name.split(' ')[0]}</h1><p class="note">${S.user.phone ? '+91 ' + S.user.phone : ''}${S.user.phone && S.user.email ? ' · ' : ''}${S.user.email || ''}</p>
      ${S.user.role === 'admin' ? html`<p><a class="btn sm" href="/admin">Open admin panel</a></p>` : ''}
      <h2>Your orders</h2>${orders.length ? orders.map((o) => html`<a class="panel" href="${'#/order/' + o.order_no}"><b>${o.order_no}</b> <span class="status ${o.status}">${o.status}</span><div class="note">${dateFmt(o.created_at)} • ${rupees(o.total_paise)}</div></a>`) : html`<div class="empty"><p>No orders yet.</p></div>`}
      <h2>Change password</h2><form class="f panel" data-form="password" novalidate>
        <div class="fld"><label for="current">Current password</label><input id="current" name="current" type="password" autocomplete="current-password" required></div>
        <div class="fld"><label for="next">New password</label><input id="next" name="next" type="password" autocomplete="new-password" required></div>
        <p class="err" id="ferr" role="alert"></p><button class="btn dark sm" type="submit">Update password</button></form>
      <button class="btn ghost block" data-action="logout">Sign out</button></div>`;
  }

  /* ---------- router ---------- */
  let seq = 0;
  async function route() {
    const my = ++seq;
    const { path, q } = parseHash();
    document.title = 'Sakshi Jewelry | Hallmarked gold, silver & diamond jewellery';
    let tab = 'home', view;
    try {
      if (path === '/') view = await home();
      else if (path === '/shop') { tab = 'shop'; view = await shop(q); }
      else if (path.startsWith('/p/')) { tab = 'shop'; view = await product(path.slice(3)); }
      else if (path === '/bag') { tab = 'bag'; view = await bag(); }
      else if (path === '/checkout') { tab = 'bag'; view = await checkout(); }
      else if (path.startsWith('/order/')) { tab = 'account'; view = await orderView(path.slice(7), q.get('new') === '1'); }
      else if (path === '/login') { tab = 'account'; view = await login(q); }
      else if (path === '/account') { tab = 'account'; view = await account(); }
      else view = html`<div class="empty"><h2>Page not found</h2><a class="btn" href="#/">Home</a></div>`;
    } catch (e) {
      if (e.status === 401) { S.user = null; return go('#/login'); }
      view = errBox(e);
    }
    if (my !== seq || !view) return;
    main.innerHTML = view.toString();
    $$('.tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
    window.scrollTo(0, 0);
    if (q.get('focus')) $('#q')?.focus();
  }

  /* ---------- actions ---------- */
  const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (label) btn.textContent = label; };
  function loadRazorpay() {
    return new Promise((res, rej) => {
      if (window.Razorpay) return res();
      const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the payment window.')); document.head.appendChild(s);
    });
  }
  async function payOnline(order) {
    const p = order.payment;
    if (p.mode === 'demo') {
      if (!window.__DEMO__ && !confirm('DEMO PAYMENT (development only)\n\nPress OK to simulate a successful payment.')) throw new Error('Payment cancelled. Your order is held for 30 minutes.');
      await API.post('/payments/demo-confirm', { order_no: order.order_no }); return;
    }
    await loadRazorpay();
    await new Promise((res, rej) => {
      const rz = new window.Razorpay({ key: p.key_id, order_id: p.gateway_order_id, amount: p.amount, currency: p.currency, name: 'Sakshi Jewelry',
        prefill: { name: S.user.name, ...(S.user.email ? { email: S.user.email } : {}) },
        handler: async (r) => { try { await API.post('/payments/verify', { order_no: order.order_no, razorpay_payment_id: r.razorpay_payment_id, razorpay_order_id: r.razorpay_order_id, razorpay_signature: r.razorpay_signature }); res(); } catch (e) { rej(e); } },
        modal: { ondismiss: () => rej(new Error('Payment cancelled. Your order is held for 30 minutes.')) } });
      rz.open();
    });
  }


  /* ---------- full-screen zoom: pinch, wheel, double-tap, drag (all via CSSOM, CSP-safe) ---------- */
  function openZoom() {
    const p = gal.p; if (!p) return;
    const ov = document.createElement('div'); ov.className = 'lb'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Zoomed photo');
    const stage = document.createElement('div'); stage.className = 'lb-stage';
    const hasPhoto = p.images && p.images[gal.i];
    stage.innerHTML = (hasPhoto
      ? art(p, '100vw', { index: gal.i, eager: true, cls: 'lb-img' })
      : html`<img class="lb-img" src="${p.image}" alt="${p.name}" width="1200" height="1200">`).toString();
    const x = document.createElement('button'); x.className = 'lb-x'; x.setAttribute('aria-label', 'Close'); x.textContent = '×';
    ov.append(stage, x); document.body.append(ov); document.body.classList.add('noscroll'); x.focus();
    const img = stage.querySelector('img');
    let sc = 1, tx = 0, ty = 0, onImg = false; const pts = new Map(); let pd = 0, last = 0;
    const apply = () => { sc = Math.min(6, Math.max(1, sc)); if (sc === 1) { tx = 0; ty = 0; } img.style.transform = `translate(${tx}px,${ty}px) scale(${sc})`; };
    const close = () => { ov.remove(); document.body.classList.remove('noscroll'); document.removeEventListener('keydown', key); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key); x.addEventListener('click', close);
    ov.addEventListener('click', (e) => { if ((e.target === ov || e.target === stage) && !onImg) close(); });   // pointer capture retargets taps on the photo to the stage
    stage.addEventListener('wheel', (e) => { e.preventDefault(); sc *= e.deltaY < 0 ? 1.15 : 0.87; apply(); }, { passive: false });
    stage.addEventListener('pointerdown', (e) => {
      onImg = e.target === img; stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pd = Math.hypot(a[0] - b[0], a[1] - b[1]); }
      const t = Date.now(); if (pts.size === 1 && t - last < 300) { sc = sc > 1 ? 1 : 2.5; apply(); } last = t;
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return; const o = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pd) { sc *= d / pd; apply(); } pd = d; }
      else if (sc > 1) { tx += e.clientX - o[0]; ty += e.clientY - o[1]; apply(); }
    });
    const up = (e) => { pts.delete(e.pointerId); pd = 0; };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  }
  document.addEventListener('load', (e) => { if (e.target.tagName === 'IMG') e.target.classList.add('ld'); }, true);

  const A = {
    zoom() { openZoom(); },
    thumb(el) {
      gal.i = +el.dataset.i;
      const b = $('#gal .zoombtn'); if (!b) return;
      b.innerHTML = art(gal.p, '(min-width: 900px) 50vw, 100vw', { index: gal.i, eager: true, w: 800, h: 800 }).toString() + '<span class="zh">Tap to zoom</span>';
      $$('.thumbs .th').forEach((t, i) => t.classList.toggle('on', i === gal.i));
    },
    add: (el) => addToCart(+el.dataset.id),
    buy: (el) => { addToCart(+el.dataset.id); go('#/bag'); },
    qty: (el) => { const it = S.cart.find((i) => i.id === +el.dataset.id); if (it) { it.qty = Math.max(1, Math.min(5, it.qty + +el.dataset.d)); saveCart(); route(); } },
    remove: (el) => { S.cart = S.cart.filter((i) => i.id !== +el.dataset.id); saveCart(); route(); },
    checkout: () => go(S.user ? '#/checkout' : '#/login?next=checkout'),
    async otp(el) {                                // request an SMS code for the number typed in the form
      const f = el.closest('form'), err = f.querySelector('#ferr'), phone = f.elements.phone.value.replace(/[\s-]/g, '');
      err.textContent = '';
      if (!/^(\+?91)?[6-9]\d{9}$/.test(phone)) { err.textContent = 'Enter a valid 10-digit Indian mobile number.'; return; }
      const purpose = f.dataset.form === 'reset' ? 'reset' : 'register';
      el.disabled = true;
      try {
        const r = await API.post('/auth/otp/request', { phone, purpose });
        toast(r.dev_code ? 'Dev code: ' + r.dev_code : (r.wait ? 'Please wait a little before asking again.' : 'Code sent by SMS'));
        let left = r.cooldown || 30; const tick = () => { if (!el.isConnected) return; if (left <= 0) { el.disabled = false; el.textContent = 'Resend OTP'; return; } el.textContent = 'Resend in ' + left-- + 's'; setTimeout(tick, 1000); };
        tick(); f.elements.otp.focus();
      } catch (x) { err.textContent = x.message; el.disabled = false; }
    },
    mode: (el) => go('#/login?mode=' + el.dataset.m + (parseHash().q.get('next') ? '&next=checkout' : '')),
    logout: async () => { try { await API.post('/auth/logout'); } catch {} S.user = null; API.csrf = null; await loadMe(); toast('Signed out'); go('#/'); },
    sort: (el) => { const { q } = parseHash(); q.set('sort', el.value); go('#/shop?' + q); },
  };
  document.addEventListener('click', (e) => { const el = e.target.closest('[data-action]'); if (el && el.tagName !== 'SELECT' && A[el.dataset.action]) { e.preventDefault(); A[el.dataset.action](el); } });
  document.addEventListener('change', (e) => { if (e.target.dataset?.action === 'sort') A.sort(e.target); });

  const F = {
    search: (_f, d) => { const { q } = parseHash(); d.q ? q.set('q', d.q) : q.delete('q'); go('#/shop?' + q); },
    async login(f, d) { const r = await API.post('/auth/login', { login: d.login.trim(), password: d.password }); S.user = r.user; API.csrf = r.csrf; done(); },
    async register(f, d) { const r = await API.post('/auth/register', { name: d.name, phone: d.phone.replace(/[\s-]/g, ''), otp: d.otp.trim(), password: d.password }); S.user = r.user; API.csrf = r.csrf; done(); },
    async reset(f, d) { await API.post('/auth/reset', { phone: d.phone.replace(/[\s-]/g, ''), otp: d.otp.trim(), password: d.password }); toast('Password updated. Please sign in.'); go('#/login'); },
    async password(f, d) { await API.post('/auth/password', d); f.reset(); toast('Password updated'); },
    async checkout(f, d) {
      const order = await API.post('/orders', { items: S.cart, payment_method: d.pay,
        address: { name: d.name, phone: d.phone.replace(/[\s-]/g, ''), line1: d.line1, line2: d.line2 || '', city: d.city, state: d.state, pincode: d.pincode } });
      if (d.pay === 'online') await payOnline(order);
      S.cart = []; saveCart(); go('#/order/' + order.order_no + '?new=1');
    },
  };
  function done() { const n = parseHash().q.get('next'); toast('Welcome, ' + S.user.name.split(' ')[0]); go(n === 'checkout' && S.cart.length ? '#/checkout' : '#/account'); }
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f)); const err = f.querySelector('#ferr'); const btn = f.querySelector('[type=submit]'); const label = btn?.textContent;
    if (err) err.textContent = ''; busy(btn, true, 'Please wait…');
    try { await F[f.dataset.form](f, d); } catch (x) { if (err) err.textContent = x.message; else toast(x.message); }
    finally { if (btn?.isConnected) busy(btn, false, label); }
  });

  /* ---------- speed: start loading a product the moment a finger/pointer lands on it ---------- */
  const warm = (e) => { const a = e.target.closest?.('a[href^="#/p/"]'); if (a) API.prefetch('/products/' + encodeURIComponent(a.getAttribute('href').slice(4).split('?')[0])); };
  document.addEventListener('touchstart', warm, { passive: true });
  document.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') warm(e); }, { passive: true });

  /* ---------- boot ---------- */
  document.getElementById('yr').textContent = new Date().getFullYear();
  window.addEventListener('hashchange', route);
  saveCart();
  loadMe().then(route);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !window.__DEMO__) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
