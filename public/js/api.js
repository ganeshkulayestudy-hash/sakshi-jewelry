'use strict';
window.API = {
  csrf: null,
  async request(method, path, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (method !== 'GET') {
      opts.headers['Content-Type'] = 'application/json';
      if (API.csrf) opts.headers['X-CSRF-Token'] = API.csrf;
      opts.body = JSON.stringify(body ?? {});
    }
    let r;
    try { r = await fetch('/api' + path, opts); } catch { throw new Error('Network error. Check your connection.'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = r.status; throw e; }
    return data;
  },
  async upload(path, file) {                 // raw binary (not JSON): server re-encodes it and ignores the file name/type
    let r;
    try { r = await fetch('/api' + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type, 'X-CSRF-Token': API.csrf }, body: file }); }
    catch { throw new Error('Network error. Check your connection.'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || 'Upload failed.'); e.status = r.status; throw e; }
    return data;
  },
  // Public catalogue reads only: 30 s in-memory cache + de-duplicated in-flight requests, so a tap that was already
  // prefetched on touch-down opens instantly. Never used for account, cart or order data.
  _c: new Map(),
  get(p) {
    if (!p.startsWith('/products')) return API.request('GET', p);
    const hit = API._c.get(p), t = Date.now();
    if (hit && t - hit.t < 30000) return hit.v;
    const v = API.request('GET', p).catch((e) => { API._c.delete(p); throw e; });
    API._c.set(p, { t, v }); if (API._c.size > 80) API._c.delete(API._c.keys().next().value);
    return v;
  },
  prefetch(p) { API.get(p).catch(() => {}); },
  post(p, b) { API._c.clear(); return API.request('POST', p, b); },
  del(p) { return API.request('DELETE', p, {}); },
};
