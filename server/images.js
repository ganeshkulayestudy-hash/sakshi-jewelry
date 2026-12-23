// Secure product-photo pipeline. Takes ONE untrusted upload and produces fresh, safe, responsive files:
// AVIF + WebP + JPEG at several widths up to 2560px (4K-class), sRGB, EXIF/GPS stripped, never upscaled.
import sharp from 'sharp';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

// Decoder allow-list: even if a crafted file slips past our checks, libvips will only open these 3 formats
// (no SVG, GIF, TIFF, PDF, HEIC...), which removes whole classes of image-library vulnerabilities.
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({ operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadWebp'] });
sharp.cache(false);
sharp.concurrency(2);

export const WIDTHS = [400, 800, 1280, 1920, 2560];
export const MIN_SIDE = 800;                 // smaller than this looks soft on phones
export const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_PIXELS = 100e6;             // decompression-bomb guard (e.g. 10000 x 10000)

const FORMATS = {
  avif: (p) => p.avif({ quality: 55, effort: 3 }),
  webp: (p) => p.webp({ quality: 80, effort: 4 }),
  jpg: (p) => p.jpeg({ quality: 84, mozjpeg: true, progressive: true }),
};
export const MIME = { avif: 'image/avif', webp: 'image/webp', jpg: 'image/jpeg' };

/** Magic-byte sniff. The Content-Type header and file name are never trusted. */
export function sniff(b) {
  if (b.length < 16) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}

const fail = (m) => Object.assign(new Error(m), { status: 400 });

export async function processUpload(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw fail('No image received.');
  if (buf.length > MAX_BYTES) throw Object.assign(new Error('Image is larger than 25 MB.'), { status: 413 });
  if (!sniff(buf)) throw fail('Only JPEG, PNG or WebP photos are accepted.');
  let meta;
  try { meta = await sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).metadata(); }
  catch { throw fail('That file is not a valid image.'); }
  const swap = (meta.orientation ?? 1) >= 5;                       // EXIF rotation swaps width/height
  const W = swap ? meta.height : meta.width, H = swap ? meta.width : meta.height;
  if (!W || !H || Math.min(W, H) < MIN_SIDE) throw fail(`Photo is too small. Use at least ${MIN_SIDE}px on the short side (2560px+ recommended for 4K screens).`);
  if (W / H > 4 || H / W > 4) throw fail('Photo has an unusual shape. Use a normal product photo.');

  const key = crypto.randomBytes(16).toString('hex');
  const dir = path.join(config.uploadDir, 'products', key);
  await fs.mkdir(dir, { recursive: true, mode: 0o750 });
  try {
    // rotate() applies EXIF orientation; metadata (EXIF, GPS, ICC) is dropped by default; output is sRGB.
    const base = () => sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).rotate().toColourspace('srgb');
    const widths = WIDTHS.filter((w) => w < W);
    if (!widths.includes(Math.min(W, 2560))) widths.push(Math.min(W, 2560));       // always include the largest real size
    widths.sort((a, b) => a - b);
    for (const w of widths)
      for (const [ext, enc] of Object.entries(FORMATS))
        await enc(base().resize({ width: w, withoutEnlargement: true, kernel: 'lanczos3' })).toFile(path.join(dir, `w${w}.${ext}`));
    const px = await base().resize(1, 1).raw().toBuffer();
    const color = '#' + [...px.subarray(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join('');
    return { key, w: W, h: H, widths, color };
  } catch (e) {
    await fs.rm(dir, { recursive: true, force: true });
    throw e.status ? e : fail('Could not process that image.');
  }
}

export const removeFiles = (key) =>
  /^[a-f0-9]{32}$/.test(key) ? fs.rm(path.join(config.uploadDir, 'products', key), { recursive: true, force: true }) : Promise.resolve();

export const fileFor = (key, file) => {
  const m = /^w(\d{3,4})\.(avif|webp|jpg)$/.exec(file);
  if (!/^[a-f0-9]{32}$/.test(key) || !m || +m[1] > 2560 || +m[1] < 100) return null;
  return { abs: path.join(config.uploadDir, 'products', key, file), mime: MIME[m[2]] };
};
