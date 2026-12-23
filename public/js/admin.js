'use strict';
(function () {
  const main = document.getElementById('main');
  let tab = 'orders', editing = null;
  const NEXT = { pending: ['confirmed', 'cancelled'], confirmed: ['packed', 'cancelled'], packed: ['shipped', 'cancelled'], shipped: ['delivered'], delivered: [], cancelled: [] };

  async function boot() {
    const d = await API.get('/auth/me'); API.csrf = d.csrf;
    document.getElementById('logout').hidden = !d.user;
    if (!d.user || d.user.role !== 'admin') return (main.innerHTML = loginView().toString());
    return show();
  }
  const loginView = () => html`<div class="wrap"><h1>Admin sign in</h1><form class="f panel" data-form="login" novalidate>
    <div class="fld"><label for="email">E-mail</label><input id="email" name="email" type="email" autocomplete="username" required></div>
    <div class="fld"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required></div>
    <div class="fld"><label for="otp">6-digit authenticator code</label><input id="otp" name="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div>
    <p class="err" id="ferr" role="alert"></p><button class="btn block" type="submit">Sign in</button></form></div>`;

  async function show() {
    main.innerHTML = html`<div class="wrap"><div class="chips">${['orders', 'products', 'audit'].map((t) => html`<button class="chip ${t === tab ? 'on' : ''}" data-tab="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`)}</div><div id="body"><div class="loading">Loading…</div></div></div>`.toString();
    const body = document.getElementById('body');
    try { body.innerHTML = (await ({ orders, products, audit })[tab]()).toString(); }
    catch (e) { body.innerHTML = html`<p class="err">${e.message}</p>`.toString(); if (e.status === 401 || e.status === 403) setTimeout(boot, 800); }
  }

  async function orders() {
    const { orders: os } = await API.get('/admin/orders');
    if (!os.length) return html`<div class="empty">No orders yet.</div>`;
    return os.map((o) => html`<div class="panel"><b>${o.order_no}</b> <span class="status ${o.status}">${o.status}</span> <span class="status ${o.payment_status}">${o.payment_method === 'cod' ? 'COD' : o.payment_status}</span>
      <div class="note">${dateFmt(o.created_at)} • ${o.customer} • ${o.email} • <b>${rupees(o.total_paise)}</b></div>
      <div class="note">${o.items.map((i) => i.name + ' ×' + i.qty).join(', ')}</div>
      <div class="note">${o.address.name}, ${o.address.phone}, ${o.address.line1} ${o.address.line2}, ${o.address.city}, ${o.address.state} ${o.address.pincode}</div>
      <div>${o.payment_method === 'online' && o.payment_status === 'paid' ? html`<button class="btn sm ghost" data-refund="${o.order_no}">Refund ₹${(o.total_paise / 100).toLocaleString('en-IN')}</button> ` : ''}${NEXT[o.status].map((s) => html`<button class="btn sm ${s === 'cancelled' ? 'ghost' : 'dark'}" data-status="${s}" data-no="${o.order_no}">Mark ${s}</button> `)}</div></div>`);
  }

  async function products() {
    const { products: ps } = await API.get('/admin/products');
    const e = editing ? ps.find((p) => p.id === editing) : null;
    const v = (k, d = '') => (e ? e[k] ?? d : d);
    const fld = (n, l, val, t = 'text') => html`<div class="fld"><label for="f_${n}">${l}</label><input id="f_${n}" name="${n}" type="${t}" value="${val}" required></div>`;
    const sel = (n, l, opts, cur) => html`<div class="fld"><label for="f_${n}">${l}</label><select id="f_${n}" name="${n}">${opts.map((o) => html`<option ${o === cur ? 'selected' : ''}>${o}</option>`)}</select></div>`;
    return html`<form class="f panel" data-form="product"><h3>${e ? 'Edit product' : 'Add product'}</h3>
      ${fld('name', 'Name', v('name'))}${fld('slug', 'Slug (a-z, 0-9, dashes)', v('slug'))}
      <div class="two">${sel('category', 'Category', ['rings', 'necklaces', 'earrings', 'bangles', 'pendants', 'mangalsutra'], v('category'))}${sel('metal', 'Metal', ['Gold', 'Rose Gold', 'White Gold', 'Silver', 'Platinum'], v('metal'))}</div>
      <div class="two">${fld('purity', 'Purity (22K, 925…)', v('purity'))}${fld('weight_g', 'Weight (g)', v('weight_g'), 'number')}</div>
      <div class="two">${fld('price', 'Price ₹', e ? e.price_paise / 100 : '', 'number')}${fld('mrp', 'MRP ₹ (optional)', e && e.mrp_paise ? e.mrp_paise / 100 : '', 'number')}</div>
      ${fld('stock', 'Stock', v('stock', 0), 'number')}
      <div class="fld"><label for="f_description">Description</label><textarea id="f_description" name="description" rows="4" required>${v('description')}</textarea></div>
      <label class="opt"><input type="checkbox" name="featured" ${v('featured') ? 'checked' : ''}> Featured</label>
      <label class="opt"><input type="checkbox" name="active" ${!e || v('active') ? 'checked' : ''}> Visible in store</label>
      <p class="err" id="ferr"></p><button class="btn block" type="submit">${e ? 'Save changes' : 'Add product'}</button>
      ${e ? html`<button class="btn ghost block" type="button" data-edit="0">Cancel</button>` : ''}</form>
      ${e ? html`<div class="panel"><h3>Photos (${(e.images || []).length}/8)</h3>
        <p class="note">Upload JPEG, PNG or WebP, at least 800 px on the shorter side (2000+ px recommended for sharp zoom). Photos are re-encoded to AVIF/WebP/JPEG at several sizes; location data is stripped. The first photo is the main one.</p>
        ${(e.images || []).map((im, i) => html`<div class="adm-img"><img src="${'/media/p/' + im.key + '/w400.jpg'}" alt="" width="64" height="64">
          <span class="note">${im.w}×${im.h}${i === 0 ? ' • main' : ''}</span>
          ${i === 0 ? '' : html`<button class="btn sm ghost" data-imgmain="${im.id}">Make main</button>`}
          <button class="btn sm ghost" data-imgdel="${im.id}">Delete</button></div>`)}
        ${(e.images || []).length < 8 ? html`<div class="fld"><label for="f_photo">Add photo</label><input id="f_photo" type="file" accept="image/jpeg,image/png,image/webp" data-upload="${e.id}"></div>` : ''}</div>` : ''}
      ${ps.map((p) => html`<div class="panel"><b>${p.name}</b> ${p.active ? '' : html`<span class="status cancelled">hidden</span>`}
        <div class="note">${p.category} • ${p.metal} ${p.purity} • ${rupees(p.price_paise)} • stock ${p.stock}</div><button class="btn sm ghost" data-edit="${p.id}">Edit</button></div>`)}`;
  }

  async function audit() {
    const { log } = await API.get('/admin/audit');
    return html`<div class="panel">${log.map((l) => html`<div class="note">${new Date(l.ts).toLocaleString('en-IN')} • <b>${l.action}</b> • user ${l.user_id ?? '-'} • ${l.ip ?? ''} • ${l.detail ?? ''}</div>`)}</div>`;
  }

  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab],[data-status],[data-refund],[data-edit],[data-imgdel],[data-imgmain],#logout'); if (!t) return;
    if (t.id === 'logout') { await API.post('/auth/logout'); return boot(); }
    if (t.dataset.tab) { tab = t.dataset.tab; editing = null; return show(); }
    if (t.dataset.edit !== undefined) { editing = +t.dataset.edit || null; return show(); }
    if (t.dataset.imgdel) {
      if (!confirm('Delete this photo?')) return;
      try { await API.del('/admin/products/' + editing + '/images/' + t.dataset.imgdel); toast('Photo deleted'); } catch (x) { toast(x.message); }
      return show();
    }
    if (t.dataset.imgmain) {
      try { await API.post('/admin/products/' + editing + '/images/' + t.dataset.imgmain + '/main'); toast('Main photo set'); } catch (x) { toast(x.message); }
      return show();
    }
    if (t.dataset.refund) {
      if (!confirm('Refund the full amount to the customer? This cannot be undone.')) return;
      try { await API.request('POST', '/admin/orders/' + t.dataset.refund + '/refund', {}); toast('Refunded'); } catch (x) { toast(x.message); }
      show();
    } else if (t.dataset.status) {
      if (t.dataset.status === 'cancelled' && !confirm('Cancel this order and restock the items?')) return;
      try { await API.request('PATCH', '/admin/orders/' + t.dataset.no, { status: t.dataset.status }); toast('Updated'); } catch (x) { toast(x.message); }
      show();
    }
  });
  document.addEventListener('change', async (e) => {
    const inp = e.target.closest('input[data-upload]'); if (!inp || !inp.files[0]) return;
    const file = inp.files[0]; inp.disabled = true; toast('Processing photo…');
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Use a JPEG, PNG or WebP photo (export iPhone HEIC photos as JPEG).');
      await API.upload('/admin/products/' + inp.dataset.upload + '/images', file);
      toast('Photo added');
    } catch (x) { toast(x.message); }
    show();
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault();
    const d = Object.fromEntries(new FormData(f)); const err = f.querySelector('#ferr'); err.textContent = '';
    try {
      if (f.dataset.form === 'login') { const r = await API.post('/auth/login', d); API.csrf = r.csrf; return boot(); }
      const body = { name: d.name, slug: d.slug, category: d.category, metal: d.metal, purity: d.purity, description: d.description,
        price_paise: Math.round(+d.price * 100), mrp_paise: d.mrp ? Math.round(+d.mrp * 100) : null, stock: parseInt(d.stock, 10),
        weight_g: d.weight_g ? +d.weight_g : null, featured: !!d.featured, active: !!d.active };
      if (editing) await API.request('PUT', '/admin/products/' + editing, body); else await API.post('/admin/products', body);
      toast('Saved'); editing = null; show();
    } catch (x) { err.textContent = x.message; }
  });
  boot().catch((e) => (main.innerHTML = html`<p class="err">${e.message}</p>`.toString()));
})();
