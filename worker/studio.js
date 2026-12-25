// Everything behind the sign-in. Each route names the permission it needs; index.js has already
// checked who is asking, and nothing below trusts what the page thinks the person may do.
import { fail, json, text, email, whole, oneOf, flag, date, newId, readForm, readJson } from './lib.js';
import { need, ROLES } from './access.js';
import { readSettings, checkSettings } from './settings.js';
import { takeImage } from './images.js';

const now = () => new Date().toISOString();

// Who did what, when. Buyers' details never go in here.
const note = (env, me, action, target, detail = '') => env.DB.prepare('INSERT INTO log(at, who, action, target, detail) VALUES(?,?,?,?,?)')
  .bind(now(), me.email, action, String(target).slice(0, 120), String(detail).slice(0, 500));

const one = async (env, table, id) => {
  const row = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(String(id)).first();
  if (!row) fail(404, 'missing', 'That is no longer here.');
  return row;
};

const nameOf = (w) => w.title || `Untitled (${w.id})`;
const studioWork = (w) => ({ ...w, suggested: w.suggested ? JSON.parse(w.suggested) : null, show_price: !!w.show_price, published: !!w.published });

// ---- works ----

const FIELDS = {
  title: ['works', (v) => text(v, { name: 'The title', max: 120 })],
  medium: ['works', (v) => text(v, { name: 'The medium', max: 120 })],
  note: ['works', (v) => text(v, { name: 'The note', max: 1200, lines: true })],
  alt: ['works', (v) => text(v, { name: 'The description', max: 300 })],
  w_cm: ['works', (v) => size(v, 'Width')],
  h_cm: ['works', (v) => size(v, 'Height')],
  year: ['works', (v) => whole(v, { name: 'Year', min: 1900, max: new Date().getUTCFullYear() + 1, empty: true })],
  price: ['prices', (v) => whole(v, { name: 'Price', min: 1, max: 1e9, empty: true })],
  discount: ['prices', (v) => whole(v, { name: 'Discount', min: 0, max: 90 })],
  show_price: ['prices', (v) => flag(v, 'Show the price')],
  status: ['prices', (v) => oneOf(v, ['available', 'reserved', 'sold'], 'Status')],
  published: ['publish', (v) => flag(v, 'On the site')],
};
function size(v, name) {
  if (v === null || v === '' || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 1 || v > 2000) fail(422, 'invalid', `${name} should be from 1 to 2000 cm.`, { field: name });
  return Math.round(v * 10) / 10;
}

async function works(c) {
  const { results } = await c.env.DB.prepare(`SELECT w.*,
    (SELECT COUNT(*) FROM watches x WHERE x.work_id = w.id) AS watching,
    (SELECT COUNT(*) FROM enquiries e WHERE e.work_id = w.id AND e.state <> 'archived') AS asked
    FROM works w ORDER BY pos, id`).all();
  return json({ works: results.map(studioWork) });
}

const SMALL_MAX = 700, LARGE_MAX = 2600;
async function takePair(form) {
  const large = await takeImage(form.get('large'), { maxBytes: 8 * 1048576, minSide: 300, maxSide: LARGE_MAX });
  const small = await takeImage(form.get('small'), { maxBytes: 1 * 1048576, minSide: 40, maxSide: SMALL_MAX });
  if (Math.abs(large.w / large.h - small.w / small.h) > 0.03 * (large.w / large.h)) fail(422, 'image', 'The two sizes are not the same picture.');
  const tone = String(form.get('tone') || '');
  return { large, small, tone: /^#[0-9a-f]{6}$/.test(tone) ? tone : '#8a8178' };
}
async function storePair(env, id, pair) {
  const stamp = newId(8);
  const l = `works/${id}/${stamp}-l.${pair.large.ext}`, s = `works/${id}/${stamp}-s.${pair.small.ext}`;
  await env.PICTURES.put(l, pair.large.bytes, { httpMetadata: { contentType: pair.large.type } });
  await env.PICTURES.put(s, pair.small.bytes, { httpMetadata: { contentType: pair.small.type } });
  return { l: `img/${l}`, s: `img/${s}` };
}
const stored = (w) => [w.img_l, w.img_s].filter((p) => p.startsWith('img/works/')).map((p) => p.slice(4));

async function addWork(c) {
  need(c.me, 'works');
  const pair = await takePair(await readForm(c.request, 10 * 1048576));
  const id = newId();
  const paths = await storePair(c.env, id, pair);
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO works(id, pos, img_l, img_s, px, py, tone, created_at, updated_at)
        SELECT ?, COALESCE(MIN(pos), 1) - 1, ?, ?, ?, ?, ?, ?, ? FROM works`)
        .bind(id, paths.l, paths.s, pair.large.w, pair.large.h, pair.tone, now(), now()),
      note(c.env, c.me, 'added a piece', id),
    ]);
  } catch (e) { await c.env.PICTURES.delete([paths.l.slice(4), paths.s.slice(4)]).catch(() => {}); throw e; }
  return json({ work: studioWork(await one(c.env, 'works', id)) }, 201);
}

async function replacePicture(c, id) {
  need(c.me, 'works');
  const w = await one(c.env, 'works', id);
  const pair = await takePair(await readForm(c.request, 10 * 1048576));
  const paths = await storePair(c.env, id, pair);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE works SET img_l=?, img_s=?, px=?, py=?, tone=?, updated_at=? WHERE id=?').bind(paths.l, paths.s, pair.large.w, pair.large.h, pair.tone, now(), id),
    note(c.env, c.me, 'changed the photo', nameOf(w)),
  ]);
  if (stored(w).length) await c.env.PICTURES.delete(stored(w));
  return json({ work: studioWork(await one(c.env, 'works', id)) });
}

async function editWork(c, id) {
  const w = await one(c.env, 'works', id);
  const body = await readJson(c.request);
  const set = {};
  for (const [k, v] of Object.entries(body)) {
    if (!Object.hasOwn(FIELDS, k)) fail(422, 'invalid', `There is no field called ${k.slice(0, 40)}.`);
    const [cap, check] = FIELDS[k];
    need(c.me, cap);
    set[k] = check(v);
  }
  const changed = Object.keys(set).filter((k) => set[k] !== w[k]);
  if (changed.length) {
    const detail = changed.map((k) => (['title', 'medium', 'note', 'alt'].includes(k) ? k : `${k} ${w[k] ?? '–'} → ${set[k] ?? '–'}`)).join(', ');
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE works SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...changed.map((k) => set[k]), now(), id),
      note(c.env, c.me, 'edited', nameOf({ ...w, ...set }), detail),
    ]);
  }
  return json({ work: studioWork(await one(c.env, 'works', id)) });
}

async function dropSuggestion(c, id) {
  need(c.me, 'works');
  await one(c.env, 'works', id);
  await c.env.DB.prepare('UPDATE works SET suggested = NULL WHERE id = ?').bind(id).run();
  return json({ work: studioWork(await one(c.env, 'works', id)) });
}

async function orderWorks(c) {
  need(c.me, 'works');
  const { ids } = await readJson(c.request);
  const { results } = await c.env.DB.prepare('SELECT id FROM works').all();
  const have = new Set(results.map((r) => r.id));
  if (!Array.isArray(ids) || ids.length !== have.size || new Set(ids).size !== ids.length || !ids.every((i) => have.has(i))) {
    fail(409, 'order', 'The list changed meanwhile. Reload and arrange again.');
  }
  await c.env.DB.batch([...ids.map((id, i) => c.env.DB.prepare('UPDATE works SET pos = ? WHERE id = ?').bind(i + 1, id)), note(c.env, c.me, 'rearranged the works', '')]);
  return json({ ok: true });
}

async function deleteWork(c, id) {
  need(c.me, 'works'); need(c.me, 'publish');
  const w = await one(c.env, 'works', id);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM watches WHERE work_id = ?').bind(id),
    c.env.DB.prepare('UPDATE coupons SET active = 0 WHERE work_id = ?').bind(id),
    c.env.DB.prepare('UPDATE enquiries SET work_id = NULL WHERE work_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM works WHERE id = ?').bind(id),
    note(c.env, c.me, 'deleted a piece', nameOf(w)),
  ]);
  if (stored(w).length) await c.env.PICTURES.delete(stored(w));
  return json({ ok: true });
}

// pictures of pieces that are not on the site yet
async function workPicture(c, id, which) {
  const w = await one(c.env, 'works', id);
  const path = which === 'l' ? w.img_l : w.img_s;
  return sendPicture(c.env, path.replace(/^img\//, ''));
}
async function sendPicture(env, key) {
  const object = await env.PICTURES.get(key);
  if (!object) fail(404, 'missing', 'That picture is no longer here.');
  return new Response(object.body, { headers: { 'content-type': object.httpMetadata.contentType, 'cache-control': 'private, no-store', 'content-security-policy': "default-src 'none'; sandbox" } });
}

// ---- enquiries ----

async function enquiries(c) {
  need(c.me, 'enquiries');
  const { results } = await c.env.DB.prepare(`SELECT e.*, k.code AS code, r.at AS redeemed FROM enquiries e
    LEFT JOIN coupons k ON k.id = e.coupon_id LEFT JOIN redemptions r ON r.enquiry_id = e.id ORDER BY e.created_at DESC LIMIT 500`).all();
  return json({ enquiries: results.map(({ files, ...e }) => ({ ...e, files: JSON.parse(files).length })) });
}

async function editEnquiry(c, id) {
  need(c.me, 'enquiries');
  const e = await one(c.env, 'enquiries', id);
  const body = await readJson(c.request);
  const state = oneOf(body.state, ['new', 'read', 'answered', 'archived'], 'State');
  if (state === e.state) return json({ ok: true });
  const steps = [c.env.DB.prepare('UPDATE enquiries SET state = ? WHERE id = ?').bind(state, id)];
  // putting an enquiry away gives its time back, unless the call has already happened
  if (state === 'archived') steps.push(c.env.DB.prepare('DELETE FROM bookings WHERE enquiry_id = ? AND slot > ?').bind(id, now()));
  if (state !== 'read') steps.push(note(c.env, c.me, `marked an enquiry ${state}`, id));
  await c.env.DB.batch(steps);
  return json({ ok: true });
}

async function deleteEnquiry(c, id) {
  need(c.me, 'enquiries');
  const e = await one(c.env, 'enquiries', id);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM bookings WHERE enquiry_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM enquiries WHERE id = ?').bind(id),
    note(c.env, c.me, 'deleted an enquiry', id),
  ]);
  const keys = JSON.parse(e.files);
  if (keys.length) await c.env.PICTURES.delete(keys);
  return json({ ok: true });
}

async function enquiryFile(c, id, n) {
  need(c.me, 'enquiries');
  const key = JSON.parse((await one(c.env, 'enquiries', id)).files)[Number(n) - 1];
  if (!key) fail(404, 'missing', 'That picture is no longer here.');
  return sendPicture(c.env, key);
}

async function redeem(c, id) {
  need(c.me, 'coupons');
  const e = await one(c.env, 'enquiries', id);
  if (!e.coupon_id) fail(422, 'code', 'No offer code came with this enquiry.');
  const k = await one(c.env, 'coupons', e.coupon_id);
  // one statement, so a code with one use left cannot be used twice at the same moment
  const done = await c.env.DB.prepare(`INSERT OR IGNORE INTO redemptions(enquiry_id, coupon_id, at)
    SELECT ?1, id, ?2 FROM coupons WHERE id = ?3 AND (max_uses = 0 OR (SELECT COUNT(*) FROM redemptions WHERE coupon_id = ?3) < max_uses)`)
    .bind(id, now(), k.id).run();
  if (!done.meta.changes) {
    if (await c.env.DB.prepare('SELECT 1 AS yes FROM redemptions WHERE enquiry_id = ?').bind(id).first()) return json({ ok: true });
    fail(409, 'code', 'That code has been used as often as it allows.');
  }
  await note(c.env, c.me, 'counted an offer code', k.code, id).run();
  return json({ ok: true });
}

async function interest(c) {
  need(c.me, 'enquiries');
  const { results } = await c.env.DB.prepare('SELECT id, work_id, email, created_at FROM watches ORDER BY created_at DESC LIMIT 2000').all();
  return json({ interest: results });
}
async function deleteInterest(c, id) {
  need(c.me, 'enquiries');
  await one(c.env, 'watches', id);
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM watches WHERE id = ?').bind(id), note(c.env, c.me, 'removed someone from the interest list', id)]);
  return json({ ok: true });
}

// ---- offer codes ----

async function coupons(c) {
  need(c.me, 'coupons');
  const { results } = await c.env.DB.prepare('SELECT k.*, (SELECT COUNT(*) FROM redemptions r WHERE r.coupon_id = k.id) AS used FROM coupons k ORDER BY created_at DESC').all();
  return json({ coupons: results.map((k) => ({ ...k, active: !!k.active })) });
}
async function addCoupon(c) {
  need(c.me, 'coupons');
  const b = await readJson(c.request);
  const code = text(b.code, { name: 'The code', min: 3, max: 24 }).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]*$/.test(code)) fail(422, 'invalid', 'A code can have letters, numbers and dashes.', { field: 'code' });
  const kind = oneOf(b.kind, ['pct', 'amt'], 'What it takes off');
  const val = whole(b.val, kind === 'pct' ? { name: 'Per cent off', min: 1, max: 90 } : { name: 'Rupees off', min: 1, max: 1e8 });
  const starts = date(b.starts, 'The first day'), until = date(b.until, 'The last day');
  if (starts && until && until < starts) fail(422, 'invalid', 'The last day is before the first day.', { field: 'until' });
  const uses = whole(b.max_uses ?? 0, { name: 'Number of uses', min: 0, max: 10000 });
  if (b.work_id) await one(c.env, 'works', b.work_id);
  if (await c.env.DB.prepare('SELECT 1 AS yes FROM coupons WHERE code = ?').bind(code).first()) fail(409, 'code', 'There is already a code with that name.', { field: 'code' });
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO coupons(id, code, kind, val, work_id, starts, until, max_uses, created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .bind(newId(), code, kind, val, b.work_id || null, starts, until, uses, now()),
    note(c.env, c.me, 'made an offer code', code, kind === 'pct' ? `${val}%` : `₹${val}`),
  ]);
  return json({ ok: true }, 201);
}
async function editCoupon(c, id) {
  need(c.me, 'coupons');
  const k = await one(c.env, 'coupons', id);
  const on = flag((await readJson(c.request)).active, 'In use');
  await c.env.DB.batch([c.env.DB.prepare('UPDATE coupons SET active = ? WHERE id = ?').bind(on, id), note(c.env, c.me, on ? 'resumed an offer code' : 'paused an offer code', k.code)]);
  return json({ ok: true });
}
async function deleteCoupon(c, id) {
  need(c.me, 'coupons');
  const k = await one(c.env, 'coupons', id);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM redemptions WHERE coupon_id = ?').bind(id),
    c.env.DB.prepare('UPDATE enquiries SET coupon_id = NULL WHERE coupon_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM coupons WHERE id = ?').bind(id),
    note(c.env, c.me, 'deleted an offer code', k.code),
  ]);
  return json({ ok: true });
}

// ---- the site, people, history ----

async function getSettings(c) { return json({ settings: await readSettings(c.env.DB) }); }
async function putSettings(c) {
  need(c.me, 'settings');
  const change = checkSettings(await readJson(c.request));
  const next = { ...await readSettings(c.env.DB), ...change };
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO settings(key, value) VALUES('site', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(next)),
    note(c.env, c.me, 'changed the site', Object.keys(change).join(', '), JSON.stringify(change)),
  ]);
  return json({ settings: next });
}

async function people(c) {
  need(c.me, 'people');
  return json({ people: (await c.env.DB.prepare('SELECT id, email, name, role FROM people ORDER BY created_at').all()).results });
}
async function addPerson(c) {
  need(c.me, 'people');
  const b = await readJson(c.request);
  const mail = email(b.email), name = text(b.name, { name: 'The name', max: 60 }), role = oneOf(b.role, Object.keys(ROLES), 'Role');
  const done = await c.env.DB.prepare('INSERT OR IGNORE INTO people(id, email, name, role, created_at) VALUES(?,?,?,?,?)').bind(newId(), mail, name, role, now()).run();
  if (!done.meta.changes) fail(409, 'email', 'That address is already on the list.', { field: 'email' });
  await note(c.env, c.me, 'gave access', mail, role).run();
  return json({ ok: true }, 201);
}
// the check for "is there another owner" sits inside the statement itself, so two owners
// removing each other at the same moment cannot leave the studio without one
const NOT_LAST = "(role <> 'owner' OR (SELECT COUNT(*) FROM people WHERE role = 'owner') > 1)";
const lastOwner = () => fail(409, 'last_owner', 'The studio needs at least one owner.');
async function editPerson(c, id) {
  need(c.me, 'people');
  const p = await one(c.env, 'people', id);
  const role = oneOf((await readJson(c.request)).role, Object.keys(ROLES), 'Role');
  if (role === p.role) return json({ ok: true });
  const done = await c.env.DB.prepare(`UPDATE people SET role = ? WHERE id = ? AND ${NOT_LAST}`).bind(role, id).run();
  if (!done.meta.changes) lastOwner();
  await note(c.env, c.me, 'changed a role', p.email, `${p.role} → ${role}`).run();
  return json({ ok: true });
}
async function deletePerson(c, id) {
  need(c.me, 'people');
  const p = await one(c.env, 'people', id);
  const done = await c.env.DB.prepare(`DELETE FROM people WHERE id = ? AND ${NOT_LAST}`).bind(id).run();
  if (!done.meta.changes) lastOwner();
  await note(c.env, c.me, 'removed access', p.email).run();
  return json({ ok: true });
}

async function log(c) {
  need(c.me, 'log');
  return json({ log: (await c.env.DB.prepare('SELECT at, who, action, target, detail FROM log ORDER BY id DESC LIMIT 200').all()).results });
}

const ID = '([a-z0-9]{1,16})';
export const ROUTES = [
  ['GET', '/me', (c) => json({ me: { email: c.me.email, name: c.me.name, role: c.me.role, can: c.me.can } })],
  ['GET', '/works', works], ['POST', '/works', addWork], ['POST', '/works/order', orderWorks],
  ['PATCH', `/works/${ID}`, editWork], ['DELETE', `/works/${ID}`, deleteWork],
  ['POST', `/works/${ID}/picture`, replacePicture], ['GET', `/works/${ID}/picture/([ls])`, workPicture],
  ['DELETE', `/works/${ID}/suggestion`, dropSuggestion],
  ['GET', '/enquiries', enquiries], ['PATCH', `/enquiries/${ID}`, editEnquiry], ['DELETE', `/enquiries/${ID}`, deleteEnquiry],
  ['GET', `/enquiries/${ID}/files/([1-9])`, enquiryFile], ['POST', `/enquiries/${ID}/redeem`, redeem],
  ['GET', '/interest', interest], ['DELETE', `/interest/${ID}`, deleteInterest],
  ['GET', '/coupons', coupons], ['POST', '/coupons', addCoupon], ['PATCH', `/coupons/${ID}`, editCoupon], ['DELETE', `/coupons/${ID}`, deleteCoupon],
  ['GET', '/settings', getSettings], ['PUT', '/settings', putSettings],
  ['GET', '/people', people], ['POST', '/people', addPerson], ['PATCH', `/people/${ID}`, editPerson], ['DELETE', `/people/${ID}`, deletePerson],
  ['GET', '/log', log],
].map(([method, path, run]) => ({ method, path, re: new RegExp(`^/api/studio${path}$`), run }));
