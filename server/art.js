// Procedurally drawn product art (SVG). Keeps the demo self-contained: no external image hosts,
// so the strict Content-Security-Policy (img-src 'self') still holds. Replace with real photos later.
const METALS = {
  'Gold': ['#f6dc8e', '#d4a437', '#8a6414'],
  'Rose Gold': ['#f7d3c4', '#d98e78', '#8d4f40'],
  'White Gold': ['#f4f6f8', '#bcc4cc', '#6b7580'],
  'Silver': ['#fafafa', '#c6cbd1', '#767d86'],
  'Platinum': ['#eef1f5', '#aab3bf', '#5e6772'],
};
const GEMS = ['#e63b5a', '#3b82e6', '#2fb67c', '#f2f2ff', '#8e4bd6', '#f0a02b'];

function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

export function productSvg({ slug, category, metal }) {
  const [hi, mid, lo] = METALS[metal] ?? METALS.Gold;
  const gem = GEMS[hash(slug) % GEMS.length];
  const defs = `<defs>
<linearGradient id="m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hi}"/><stop offset=".5" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></linearGradient>
<radialGradient id="g" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff"/><stop offset=".35" stop-color="${gem}"/><stop offset="1" stop-color="#1b1020"/></radialGradient>
<radialGradient id="bg" cx=".5" cy=".4" r=".9"><stop offset="0" stop-color="#fffaf0"/><stop offset="1" stop-color="#eadfcb"/></radialGradient>
<linearGradient id="sh" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<radialGradient id="vg" cx=".5" cy=".5" r=".75"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#3a2a10" stop-opacity=".18"/></radialGradient>
<filter id="s" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#4a3510" flood-opacity=".28"/></filter></defs>`;
  let art = '';
  switch (category) {
    case 'rings':
      art = `<g filter="url(#s)"><ellipse cx="200" cy="260" rx="92" ry="98" fill="none" stroke="url(#m)" stroke-width="26"/>
<path d="M160 168 L200 120 L240 168 L200 196 Z" fill="url(#m)"/><path d="M178 150 L200 112 L222 150 L200 170 Z" fill="url(#g)"/>
<circle cx="200" cy="262" r="3" fill="${hi}"/></g>`; break;
    case 'necklaces':
      art = `<g filter="url(#s)"><path d="M70 90 Q200 360 330 90" fill="none" stroke="url(#m)" stroke-width="9" stroke-linecap="round" stroke-dasharray="1 11"/>
<path d="M70 90 Q200 360 330 90" fill="none" stroke="url(#m)" stroke-width="5" stroke-linecap="round"/>
<path d="M200 262 l-28 -30 28 -22 28 22 z" fill="url(#m)"/><path d="M200 300 l-30 -42 h60 z" fill="url(#g)"/></g>`; break;
    case 'earrings':
      art = [110, 290].map((x) => `<g filter="url(#s)"><circle cx="${x}" cy="130" r="14" fill="url(#m)"/><path d="M${x} 144 v36" stroke="url(#m)" stroke-width="5"/>
<path d="M${x} 180 q-46 34 0 112 q46 -78 0 -112 z" fill="url(#m)"/><path d="M${x} 205 q-22 22 0 58 q22 -36 0 -58 z" fill="url(#g)"/></g>`).join(''); break;
    case 'bangles':
      art = `<g filter="url(#s)"><circle cx="200" cy="205" r="118" fill="none" stroke="url(#m)" stroke-width="30"/>
<circle cx="200" cy="205" r="118" fill="none" stroke="${lo}" stroke-opacity=".35" stroke-width="30" stroke-dasharray="3 14"/>
<circle cx="200" cy="205" r="92" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="3"/></g>`; break;
    case 'mangalsutra':
      art = `<g filter="url(#s)"><path d="M70 80 Q200 330 330 80" fill="none" stroke="#161216" stroke-width="12" stroke-linecap="round" stroke-dasharray="1 14"/>
<path d="M70 80 Q200 330 330 80" fill="none" stroke="url(#m)" stroke-width="4"/>
<circle cx="200" cy="262" r="26" fill="url(#m)"/><circle cx="200" cy="262" r="14" fill="url(#g)"/><path d="M200 288 v40" stroke="url(#m)" stroke-width="5"/>
<circle cx="200" cy="336" r="12" fill="#161216"/></g>`; break;
    default: // pendants
      art = `<g filter="url(#s)"><path d="M120 70 Q200 180 280 70" fill="none" stroke="url(#m)" stroke-width="5"/>
<path d="M200 138 c-40 -34 -96 14 -52 66 l52 62 52 -62 c44 -52 -12 -100 -52 -66 z" fill="url(#m)"/>
<path d="M200 168 c-24 -20 -56 8 -30 38 l30 36 30 -36 c26 -30 -6 -58 -30 -38 z" fill="url(#g)"/></g>`;
  }
  const h = hash(slug), sx = 120 + (h % 160), sy = 110 + ((h >> 8) % 120);
  const spark = (x, y, r) => `<path d="M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r} Z" fill="#fff" fill-opacity=".9"/>`;
  const finish = `<rect width="400" height="400" fill="url(#vg)"/><rect x="-60" y="0" width="90" height="400" fill="url(#sh)" transform="rotate(18 200 200) translate(${(h % 5) * 70} 0)" opacity=".5"/>${spark(sx, sy, 11)}${spark(sx + 58, sy + 46, 6)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" role="img">${defs}<rect width="400" height="400" fill="url(#bg)"/>${art}${finish}</svg>`;
}
