// Writes what is made from seed/works.json: the snapshot the gallery falls back to, and the
// SQL that fills a new database.   node scripts/build-seed.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { publicWork } from '../worker/public.js';

const root = new URL('..', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const { works, settings } = read('seed/works.json');
const images = read('seed/images.json');

const rows = works.map((w, i) => ({
  id: `w${w.n}`, pos: i + 1, title: '', medium: '', w_cm: null, h_cm: null, year: null, note: '', alt: w.alt,
  price: null, discount: 0, show_price: 0, status: 'available', published: 1,
  img_l: `works/${w.n}-l.webp`, img_s: `works/${w.n}-s.webp`, ...images[w.n], suggested: JSON.stringify(w.suggested),
}));
export const seedRows = rows;
export const seedSettings = { ...settings, hours: null };

const q = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
const cols = [...Object.keys(rows[0]), 'created_at', 'updated_at'];
const at = '2026-12-22T00:00:00.000Z';
export const sql = [
  '-- Made by scripts/build-seed.mjs from seed/works.json. Safe to run twice: it never overwrites.',
  `INSERT OR IGNORE INTO settings(key, value) VALUES('site', ${q(JSON.stringify(seedSettings))});`,
  ...rows.map((r) => `INSERT OR IGNORE INTO works(${cols.join(', ')}) VALUES(${[...Object.values(r), at, at].map(q).join(', ')});`),
  '',
].join('\n');
const snapshot = `${JSON.stringify({ v: 1, settings: { ...settings, bookings: false }, works: rows.map(publicWork) }, null, 1)}\n`;

if (import.meta.main) {
  let stale = false;
  for (const [path, body] of [['public/snapshot.json', snapshot], ['seed/seed.sql', sql]]) {
    if (process.argv.includes('--check')) {
      if (readFileSync(new URL(path, root), 'utf8') !== body) { stale = true; console.error(`${path} is out of date: run node scripts/build-seed.mjs`); }
    } else writeFileSync(new URL(path, root), body);
  }
  if (stale) process.exit(1);
}
