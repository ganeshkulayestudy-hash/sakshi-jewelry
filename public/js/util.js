'use strict';
/* Safe templating: every interpolated value is HTML-escaped unless wrapped by raw(). */
(function (g) {
  class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
  const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => MAP[c]);
  const one = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(one).join('') : esc(v));
  g.raw = (s) => new Safe(s);
  g.html = (strs, ...vals) => new Safe(strs.reduce((o, s, i) => o + s + (i < vals.length ? one(vals[i]) : ''), ''));
  g.esc = esc;
  g.rupees = (paise) => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  g.$ = (s, r = document) => r.querySelector(s);
  g.$$ = (s, r = document) => [...r.querySelectorAll(s)];
  let tt;
  g.toast = (msg) => { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 2600); };
  g.dateFmt = (ms) => new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
})(window);
