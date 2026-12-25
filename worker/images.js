// Pictures are judged by their bytes, never by the name or type the browser gives.
import { fail } from './lib.js';

const be32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const tag = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

// Each reader walks the file, returns its size in pixels, and leaves out everything that
// can carry a location, a name or a comment. The picture data itself is not touched.
function jpeg(b) {
  const keep = [b.subarray(0, 2)];
  let i = 2, size = null;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    while (b[i] === 0xff && b[i + 1] === 0xff) i++;
    const m = b[i + 1];
    if (m === 0xd9) return null;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (len < 8) return null;
      size = { w: (b[i + 7] << 8) | b[i + 8], h: (b[i + 5] << 8) | b[i + 6] };
    }
    const personal = m === 0xfe || (m >= 0xe1 && m <= 0xef && m !== 0xee && m !== 0xe2);
    if (!personal) keep.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
    if (m === 0xda) {
      if (!size) return null;
      // drop anything appended after the last end-of-image mark
      let end = b.length;
      while (end > i + 1 && !(b[end - 2] === 0xff && b[end - 1] === 0xd9)) end--;
      if (end <= i + 1) return null;
      keep.push(b.subarray(i, end));
      return { type: 'image/jpeg', ext: 'jpg', ...size, bytes: join(keep) };
    }
  }
  return null;
}

function png(b) {
  const keep = [b.subarray(0, 8)];
  let i = 8, size = null;
  while (i + 12 <= b.length) {
    const len = be32(b, i), kind = tag(b, i + 4), end = i + 12 + len;
    if (end > b.length) return null;
    if (kind === 'IHDR') size = { w: be32(b, i + 8), h: be32(b, i + 12) };
    if (!size) return null;
    if (['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'pHYs'].includes(kind)) keep.push(b.subarray(i, end));
    i = end;
    if (kind === 'IEND') return { type: 'image/png', ext: 'png', ...size, bytes: join(keep) };
  }
  return null;
}

function webp(b) {
  const total = Math.min(b.length, le32(b, 4) + 8);
  const keep = [];
  let i = 12, size = null;
  while (i + 8 <= total) {
    const kind = tag(b, i), len = le32(b, i + 4), end = i + 8 + len + (len & 1);
    if (i + 8 + len > total) return null;
    const d = i + 8;
    if (kind === 'VP8X') {
      size = { w: 1 + (b[d + 4] | (b[d + 5] << 8) | (b[d + 6] << 16)), h: 1 + (b[d + 7] | (b[d + 8] << 8) | (b[d + 9] << 16)) };
      const chunk = b.slice(i, end);
      chunk[8] &= ~0x0c; // no EXIF, no XMP
      keep.push(chunk);
    } else if (kind === 'VP8 ' || kind === 'VP8L') {
      if (!size && kind === 'VP8 ') size = { w: (b[d + 6] | (b[d + 7] << 8)) & 0x3fff, h: (b[d + 8] | (b[d + 9] << 8)) & 0x3fff };
      if (!size) size = { w: 1 + (((b[d + 2] & 0x3f) << 8) | b[d + 1]), h: 1 + (((b[d + 4] & 0x0f) << 10) | (b[d + 3] << 2) | (b[d + 2] >> 6)) };
      keep.push(b.subarray(i, end));
    } else if (kind === 'ALPH' || kind === 'ICCP') keep.push(b.subarray(i, end));
    else if (kind === 'ANIM' || kind === 'ANMF') return null;
    i = end;
  }
  if (!size || !keep.length) return null;
  const body = join(keep);
  const head = b.slice(0, 12);
  new DataView(head.buffer).setUint32(4, body.length + 4, true);
  return { type: 'image/webp', ext: 'webp', ...size, bytes: join([head, body]) };
}

export function readImage(b) {
  if (b.length < 32) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return jpeg(b);
  if (be32(b, 0) === 0x89504e47 && be32(b, 4) === 0x0d0a1a0a) return png(b);
  if (tag(b, 0) === 'RIFF' && tag(b, 8) === 'WEBP') return webp(b);
  return null;
}

export async function takeImage(file, { maxBytes, minSide = 1, maxSide }) {
  if (!file || typeof file === 'string') fail(422, 'image', 'A picture is missing.');
  if (file.size > maxBytes) fail(413, 'too_large', `Each picture can be up to ${Math.round(maxBytes / 1048576)} MB.`);
  let img = null;
  try { img = readImage(new Uint8Array(await file.arrayBuffer())); } catch { /* cut-off files end up here */ }
  if (!img) fail(422, 'image', 'Only JPG, PNG or WebP pictures can be used.');
  if (img.w < minSide || img.h < minSide) fail(422, 'image', `That picture is too small. The short side needs at least ${minSide} pixels.`);
  if (img.w > maxSide || img.h > maxSide) fail(422, 'image', `That picture is too large. The long side can be up to ${maxSide} pixels.`);
  return img;
}
