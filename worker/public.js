// What anyone can call. Nothing here ever returns something a visitor sent.
import { fail, json, text, email, phone, oneOf, newId, sha256, readForm, readJson, sameOrigin, limit } from './lib.js';
import { readSettings } from './settings.js';
import { openSlots, takesBookings } from './slots.js';
import { refusal, net, withCoupon, label, today } from './coupons.js';
import { takeImage } from './images.js';

export const MAX_FILES = 6;
const MAX_FILE = 5 * 1048576;
const MAX_FORM = 20 * 1048576;

export function publicWork(w) {
  const out = { id: w.id, title: w.title, medium: w.medium, w: w.w_cm, h: w.h_cm, year: w.year, note: w.note, alt: w.alt, status: w.status, l: w.img_l, s: w.img_s, px: w.px, py: w.py, tone: w.tone };
  if (w.show_price && w.price && w.status !== 'sold') {
    out.price = net(w);
    if (w.discount) { out.was = w.price; out.discount = w.discount; }
  }
  return out;
}

export async function gallery(request, env) {
  const settings = await readSettings(env.DB);
  const { results } = await env.DB.prepare('SELECT * FROM works WHERE published = 1 ORDER BY pos, id').all();
  const body = JSON.stringify({
    v: 1,
    settings: { title: settings.title, artist: settings.artist, views: settings.views, theme: settings.theme, open: settings.open, note: settings.note, bookings: takesBookings(settings.hours) },
    works: results.map(publicWork),
  });
  const etag = `"${(await sha256(body)).slice(0, 24)}"`;
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', etag };
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(body, { headers });
}

async function freeSlots(env, settings) {
  const all = openSlots(settings.hours);
  if (!all.length) return [];
  const { results } = await env.DB.prepare('SELECT slot FROM bookings WHERE slot >= ? AND slot <= ?').bind(all[0], all[all.length - 1]).all();
  const taken = new Set(results.map((r) => r.slot));
  return all.filter((s) => !taken.has(s));
}

export async function slots(request, env) {
  const settings = await readSettings(env.DB);
  return json({ tz: settings.hours?.tz ?? null, minutes: settings.hours?.minutes ?? null, slots: await freeSlots(env, settings) });
}

export async function picture(env, path) {
  const m = /^\/img\/(works\/([a-z0-9]{1,16})\/[a-z0-9-]{4,40}\.(?:jpg|png|webp))$/.exec(path);
  if (!m) fail(404, 'missing', 'Not found.');
  const row = await env.DB.prepare('SELECT 1 AS yes FROM works WHERE id = ? AND published = 1 AND (img_l = ? OR img_s = ?)').bind(m[2], path.slice(1), path.slice(1)).first();
  const object = row && await env.PICTURES.get(m[1]);
  if (!object) fail(404, 'missing', 'Not found.');
  // short on purpose: a piece taken off the site should be gone soon after
  return new Response(object.body, { headers: { 'content-type': object.httpMetadata.contentType, 'cache-control': 'public, max-age=300', etag: object.httpEtag } });
}

async function publishedWork(env, id) {
  if (!id) return null;
  const w = await env.DB.prepare('SELECT * FROM works WHERE id = ? AND published = 1').bind(String(id)).first();
  if (!w) fail(422, 'work', 'That piece is no longer on the site.');
  return w;
}

async function usableCoupon(env, settings, code, workId) {
  const c = await env.DB.prepare('SELECT * FROM coupons WHERE code = ?').bind(code.toUpperCase()).first();
  const used = c ? (await env.DB.prepare('SELECT COUNT(*) AS n FROM redemptions WHERE coupon_id = ?').bind(c.id).first()).n : 0;
  // one answer for every reason, so codes can't be mapped out by trying
  if (refusal(c, { workId, used, day: today(settings) })) fail(422, 'code', 'That code can’t be used for this piece.', { field: 'code' });
  return c;
}

export async function tryCode(request, env) {
  sameOrigin(request);
  await limit(env, request, 'code', { perHour: 20, everyone: 1000 });
  const body = await readJson(request, 1024);
  const work = await publishedWork(env, text(body.work, { name: 'work', min: 1, max: 16 }));
  const c = await usableCoupon(env, await readSettings(env.DB), text(body.code, { name: 'code', min: 1, max: 24 }), work.id);
  const shown = publicWork(work).price;
  return json({ label: label(c), price: shown === undefined ? null : withCoupon(shown, c) });
}

export async function enquire(request, env) {
  sameOrigin(request);
  await limit(env, request, 'enquiry', { perHour: 6, everyone: 200 });
  const form = await readForm(request, MAX_FORM);
  // people never see this field; form-filling robots do. They get the same answer and nothing is kept.
  if (form.get('website')) return json({ ok: true }, 201);

  const settings = await readSettings(env.DB);
  const work = await publishedWork(env, form.get('work'));
  if (!work && !settings.open) fail(403, 'closed', 'The studio is not taking commissions just now.');
  const name = text(form.get('name'), { name: 'name', min: 1, max: 80 });
  const tel = phone(form.get('phone'));
  const mail = email(form.get('email'));
  const message = text(form.get('message'), { name: 'message', min: 10, max: 3000, lines: true });
  if (form.get('consent') !== 'yes') fail(422, 'invalid', 'Please agree to the studio keeping these details to answer you.', { field: 'consent' });
  const reply = oneOf(form.get('reply'), ['call', 'slot'], 'reply');
  let slot = null;
  if (reply === 'slot') {
    slot = String(form.get('slot') || '');
    if (!openSlots(settings.hours).includes(slot)) fail(409, 'slot', 'That time isn’t open. Please pick another.', { field: 'slot' });
  }
  const typed = text(form.get('code'), { name: 'code', max: 24 });
  const coupon = typed ? await usableCoupon(env, settings, typed, work?.id) : null;

  const files = form.getAll('images').filter((f) => typeof f !== 'string' && f.size);
  if (files.length > MAX_FILES) fail(422, 'image', `Up to ${MAX_FILES} pictures, please.`, { field: 'images' });
  const images = [];
  for (const f of files) images.push(await takeImage(f, { maxBytes: MAX_FILE, maxSide: 12000 }));

  const id = newId();
  const keys = images.map((img, i) => `enquiries/${id}/${i + 1}-${newId(8)}.${img.ext}`);
  try {
    for (let i = 0; i < images.length; i++) await env.PICTURES.put(keys[i], images[i].bytes, { httpMetadata: { contentType: images[i].type } });
    const at = new Date().toISOString();
    const steps = [env.DB.prepare(
      'INSERT INTO enquiries(id, created_at, work_id, work_title, name, phone, email, message, reply, slot, coupon_id, files) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    ).bind(id, at, work?.id ?? null, work ? work.title || 'Untitled' : '', name, tel, mail, message, reply, slot, coupon?.id ?? null, JSON.stringify(keys))];
    // `slot` is the primary key, and both rows go in together or not at all:
    // two people sending the same time at the same moment cannot both get it.
    if (slot) steps.push(env.DB.prepare('INSERT INTO bookings(slot, enquiry_id) VALUES(?, ?)').bind(slot, id));
    await env.DB.batch(steps);
  } catch (e) {
    if (keys.length) await env.PICTURES.delete(keys).catch(() => {});
    if (slot && await env.DB.prepare('SELECT 1 AS yes FROM bookings WHERE slot = ?').bind(slot).first()) {
      fail(409, 'slot', 'Someone just took that time. Please pick another.', { field: 'slot' });
    }
    throw e;
  }
  return json({ ok: true, slot }, 201);
}

// "Tell me if this piece changes": kept for the studio, who writes by hand. Nothing is sent from here.
export async function watch(request, env) {
  sameOrigin(request);
  await limit(env, request, 'watch', { perHour: 20, everyone: 500 });
  const body = await readJson(request, 2048);
  if (body.website) return json({ ok: true, token: newId(24) }, 201);
  const work = await publishedWork(env, text(body.work, { name: 'work', min: 1, max: 16 }));
  const mail = email(body.email);
  if (body.consent !== true) fail(422, 'invalid', 'Please agree to the studio keeping your address for this.', { field: 'consent' });
  const token = newId(24);
  // the answer is the same whether or not the address was already there
  await env.DB.prepare('INSERT OR IGNORE INTO watches(id, work_id, email, created_at, token) VALUES(?,?,?,?,?)')
    .bind(newId(), work.id, mail, new Date().toISOString(), await sha256(token)).run();
  return json({ ok: true, token }, 201);
}

export async function unwatch(request, env) {
  sameOrigin(request);
  await limit(env, request, 'unwatch', { perHour: 60 });
  const body = await readJson(request, 1024);
  await env.DB.prepare('DELETE FROM watches WHERE token = ?').bind(await sha256(text(body.token, { name: 'token', min: 24, max: 24 }))).run();
  return json({ ok: true });
}
