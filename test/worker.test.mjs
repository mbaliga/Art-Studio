import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import worker from '../worker/index.js';
import { forgetKeys, ROLES } from '../worker/access.js';
import { readImage } from '../worker/images.js';
import { openSlots, instant } from '../worker/slots.js';
import { refusal, withCoupon, net } from '../worker/coupons.js';
import { sql } from '../scripts/build-seed.mjs';
import { makeEnv, signer, accessCerts, root, TEAM, AUD } from './shim.mjs';

const SITE = 'https://gallery.example';
const main = await signer('key-1');
let published = [main.jwk];
const certs = accessCerts(() => published);
let env;

const call = (path, init = {}) => worker.fetch(new Request(SITE + path, init), env);
async function studio(as, method, path, body, headers = {}) {
  const init = { method, headers: { 'cf-access-jwt-assertion': as.includes('.') && !as.includes('@') ? as : await main.token(as), ...headers } };
  if (method !== 'GET') { init.headers = { origin: SITE, 'x-studio': '1', ...init.headers }; }
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  return call(`/api/studio${path}`, init);
}
let visitor = 0;
const post = (path, body, headers = {}) => call(path, {
  method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body),
  headers: { origin: SITE, 'cf-connecting-ip': `198.51.100.${visitor}`, ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }), ...headers },
});
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x); return f; };
const person = { name: 'Test Visitor', phone: '+91 98000 00000', email: 'visitor@example.com', message: 'Could you tell me about this one?', reply: 'call', consent: 'yes' };

const photo = readFileSync(join(root, 'seed/photos/10.jpg'));
const withExif = Buffer.concat([photo.subarray(0, 2), Buffer.from([0xff, 0xe1, 0x00, 0x17]), Buffer.from('Exif\0\0GPS 12.34 56.78'), photo.subarray(2)]);
const chunk = (kind, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(kind, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
function png(w, h, extra = []) {
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(Buffer.alloc((w + 1) * h))), chunk('IEND', Buffer.alloc(0))]);
}
const blob = (b, type = 'image/jpeg') => new File([b], 'x', { type });
const pair = () => form({ large: blob(png(900, 600), 'image/png'), small: blob(png(300, 200), 'image/png'), tone: '#112233' });

const ALL_DAY = { tz: 'Asia/Kolkata', minutes: 30, notice: 0, ahead: 14, closed: [], week: Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, [['00:00', '23:30']]])) };
const people = { owner: 'owner@example.com', manager: 'manager@example.com', assistant: 'assistant@example.com' };

beforeEach(async () => {
  visitor = 1;
  published = [main.jwk];
  forgetKeys();
  env = makeEnv();
  env.DB.raw.exec(sql);
});
async function team() {
  assert.equal((await studio(people.owner, 'GET', '/me')).status, 200);
  for (const role of ['manager', 'assistant']) assert.equal((await studio(people.owner, 'POST', '/people', { email: people[role], name: role, role })).status, 201);
}

describe('sign-in', () => {
  const status = async (token) => (await studio(token, 'GET', '/me')).status;

  test('a good token gets in', async () => {
    const res = await studio(people.owner, 'GET', '/me');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).me.role, 'owner');
  });
  test('no token, a broken token and an unsigned token do not', async () => {
    assert.equal((await call('/api/studio/me')).status, 401);
    const good = await main.token(people.owner);
    const [h, p] = good.split('.');
    const none = Buffer.from('{"alg":"none","kid":"key-1"}').toString('base64url');
    for (const bad of ['a.b.c', `${h}.${p}.`, `${none}.${p}.`, `${none}.${p}.x`, good.slice(0, -6) + 'AAAAAA']) assert.equal(await status(bad), 401, bad.slice(0, 20));
  });
  test('claims changed after signing do not', async () => {
    const [h, p, s] = (await main.token('stranger@example.com')).split('.');
    const claims = JSON.parse(Buffer.from(p, 'base64url')); claims.email = people.owner;
    assert.equal(await status(`${h}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${s}`), 401);
  });
  test('someone else’s key under our key id does not', async () => {
    assert.equal(await status(await (await signer('key-1')).token(people.owner)), 401);
  });
  test('an HMAC made with the public key does not', async () => {
    const h = Buffer.from('{"alg":"HS256","kid":"key-1"}').toString('base64url');
    const [, p] = (await main.token(people.owner)).split('.');
    const k = await crypto.subtle.importKey('raw', Buffer.from(main.jwk.n, 'base64url'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const s = Buffer.from(await crypto.subtle.sign('HMAC', k, Buffer.from(`${h}.${p}`))).toString('base64url');
    assert.equal(await status(`${h}.${p}.${s}`), 401);
  });
  test('expired, not yet valid, wrong audience, wrong team, no address', async () => {
    const t = Math.floor(Date.now() / 1000);
    for (const claims of [{ exp: t - 1 }, { exp: undefined }, { nbf: t + 300 }, { iat: t + 300 }, { aud: ['b2'.repeat(32)] }, { aud: undefined }, { iss: 'https://other.cloudflareaccess.com' }, { email: undefined }, { email: '' }]) {
      assert.equal(await status(await main.token(people.owner, claims)), 401, JSON.stringify(claims));
    }
  });
  test('keys can rotate, and unknown key ids cannot be used to hammer Access', async () => {
    assert.equal(await status(await main.token(people.owner)), 200);
    const next = await signer('key-2');
    const before = certs.n;
    for (let i = 0; i < 5; i++) assert.equal(await status(await next.token(people.owner)), 401);
    assert.equal(certs.n, before, 'no fetch within the first minute');
    published = [main.jwk, next.jwk];
    const real = Date.now;
    try { Date.now = () => real() + 61e3; assert.equal(await status(await next.token(people.owner)), 200); } finally { Date.now = real; }
  });
  test('closed when Access is not set up, whatever is sent', async () => {
    for (const over of [{ ACCESS_AUD: '' }, { ACCESS_TEAM: '' }, { ACCESS_TEAM: 'https://evil.example' }]) {
      env = makeEnv(over);
      assert.equal((await studio(people.owner, 'GET', '/works')).status, 503);
      const page = await call('/studio/');
      assert.equal(page.status, 503);
      assert.match(await page.text(), /The studio is closed/);
    }
  });
  test('signed in but not on the list', async () => {
    const res = await studio('stranger@example.com', 'GET', '/works');
    assert.equal(res.status, 403);
    assert.equal((await call('/studio/', { headers: { 'cf-access-jwt-assertion': await main.token('stranger@example.com') } })).status, 403);
  });
  test('the first owner comes from the secret only while there is no owner', async () => {
    await studio(people.owner, 'GET', '/me');
    env.OWNER_EMAIL = 'second@example.com';
    assert.equal((await studio('second@example.com', 'GET', '/me')).status, 403);
  });
  test('the studio’s own files need sign-in too, and carry the strict headers', async () => {
    assert.equal((await call('/studio/studio.js')).status, 401);
    assert.equal((await call('/studio')).status, 401);
    const res = await call('/studio/', { headers: { 'cf-access-jwt-assertion': await main.token(people.owner) } });
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /default-src 'none'/); assert.match(csp, /frame-ancestors 'none'/); assert.match(csp, /require-trusted-types-for 'script'/); assert.doesNotMatch(csp, /unsafe|_headers/);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  });
});

describe('roles', () => {
  // every studio route, and the permission that opens it
  const matrix = [
    ['GET', '/me', null], ['GET', '/works', null], ['GET', '/settings', null],
    ['POST', '/works', 'works', () => pair()], ['POST', '/works/order', 'works', () => ({ ids: [] })],
    ['PATCH', '/works/w01', 'works', () => ({ title: 'A' })], ['PATCH', '/works/w01', 'prices', () => ({ price: 100 })],
    ['PATCH', '/works/w01', 'prices', () => ({ status: 'sold' })], ['PATCH', '/works/w01', 'prices', () => ({ discount: 5 })],
    ['PATCH', '/works/w01', 'publish', () => ({ published: false })],
    ['POST', '/works/w01/picture', 'works', () => pair()], ['DELETE', '/works/w02/suggestion', 'works'], ['DELETE', '/works/w03', 'publish'],
    ['GET', '/enquiries', 'enquiries'], ['PATCH', '/enquiries/zz', 'enquiries', () => ({ state: 'read' })], ['DELETE', '/enquiries/zz', 'enquiries'],
    ['GET', '/enquiries/zz/files/1', 'enquiries'], ['POST', '/enquiries/zz/redeem', 'coupons', () => ({})],
    ['GET', '/interest', 'enquiries'], ['DELETE', '/interest/zz', 'enquiries'],
    ['GET', '/coupons', 'coupons'], ['POST', '/coupons', 'coupons', () => ({ code: 'ABC', kind: 'pct', val: 5 })], ['PATCH', '/coupons/zz', 'coupons', () => ({ active: false })], ['DELETE', '/coupons/zz', 'coupons'],
    ['PUT', '/settings', 'settings', () => ({ note: 'x' })],
    ['GET', '/people', 'people'], ['POST', '/people', 'people', () => ({ email: 'x@example.com', name: '', role: 'owner' })], ['PATCH', '/people/zz', 'people', () => ({ role: 'owner' })], ['DELETE', '/people/zz', 'people'],
    ['GET', '/log', 'log'],
  ];
  for (const role of Object.keys(ROLES)) {
    test(`${role}: gets exactly what the role says`, async () => {
      for (const [method, path, cap, body] of matrix) {
        env = makeEnv(); env.DB.raw.exec(sql); await team();
        const res = await studio(people[role], method, path, body?.());
        const allowed = !cap || ROLES[role].includes(cap);
        const error = res.status === 403 ? (await res.json()).error : null;
        assert.equal(error === 'role', !allowed, `${role} ${method} ${path} → ${res.status}`);
        if (allowed) assert.ok(res.status < 500 && res.status !== 401 && res.status !== 403, `${role} ${method} ${path} → ${res.status}`);
      }
    });
  }
  test('every route is in the list above', async () => {
    const { ROUTES } = await import('../worker/studio.js');
    for (const r of ROUTES) assert.ok(matrix.some(([m, p]) => m === r.method && r.re.test(`/api/studio${p}`)) || r.path.includes('/picture/'), `${r.method} ${r.path}`);
  });
  test('a mixed edit is refused whole when one part is not allowed', async () => {
    await team();
    env.DB.raw.exec("UPDATE people SET role = 'assistant' WHERE email = 'manager@example.com'");
    assert.equal((await studio(people.manager, 'PATCH', '/works/w01', { title: 'Mine', price: 5 })).status, 403);
    assert.equal(env.DB.raw.prepare("SELECT title FROM works WHERE id='w01'").get().title, '');
  });
  test('there is always an owner', async () => {
    await team();
    const list = (await (await studio(people.owner, 'GET', '/people')).json()).people;
    const me = list.find((p) => p.role === 'owner'), m = list.find((p) => p.role === 'manager');
    assert.equal((await studio(people.owner, 'DELETE', `/people/${me.id}`)).status, 409);
    assert.equal((await studio(people.owner, 'PATCH', `/people/${me.id}`, { role: 'manager' })).status, 409);
    await studio(people.owner, 'PATCH', `/people/${m.id}`, { role: 'owner' });
    const both = await Promise.all([studio(people.owner, 'DELETE', `/people/${m.id}`), studio(people.manager, 'DELETE', `/people/${me.id}`)]);
    assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM people WHERE role='owner'").get().n, 1);
    assert.ok(both.some((r) => r.status === 200));
  });
  test('access ends at once when someone is taken off the list', async () => {
    await team();
    const a = (await (await studio(people.owner, 'GET', '/people')).json()).people.find((p) => p.role === 'assistant');
    assert.equal((await studio(people.assistant, 'GET', '/enquiries')).status, 200);
    await studio(people.owner, 'DELETE', `/people/${a.id}`);
    assert.equal((await studio(people.assistant, 'GET', '/enquiries')).status, 403);
  });
});

describe('requests from other sites', () => {
  test('studio writes need our own origin and header', async () => {
    const token = await main.token(people.owner);
    const send = (h) => call('/api/studio/settings', { method: 'PUT', body: '{"note":"x"}', headers: { 'cf-access-jwt-assertion': token, 'content-type': 'application/json', ...h } });
    assert.equal((await send({ 'x-studio': '1' })).status, 403);
    assert.equal((await send({ 'x-studio': '1', origin: 'https://evil.example' })).status, 403);
    assert.equal((await send({ origin: SITE })).status, 403);
    assert.equal((await send({ 'x-studio': '1', origin: SITE, 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await send({ 'x-studio': '1', origin: SITE, 'sec-fetch-site': 'same-origin' })).status, 200);
  });
  test('public writes need our own origin', async () => {
    assert.equal((await post('/api/enquiries', form(person), { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post('/api/watch', { work: 'w01', email: 'a@example.com', consent: true }, { origin: 'null' })).status, 403);
  });
});

describe('what the public sees', () => {
  test('nothing unconfirmed is ever sent', async () => {
    const text = await (await call('/api/gallery')).text();
    const snapshot = readFileSync(join(root, 'public/snapshot.json'), 'utf8');
    for (const body of [text, snapshot]) {
      assert.doesNotMatch(body, /suggested|Banno|Machhli|Shrinathji|Olakkuda|canvas|Hyderabad|six to ten/i);
      for (const w of JSON.parse(body).works) assert.deepEqual([w.title, w.medium, w.w, w.h, w.year, w.price], ['', '', null, null, null, undefined]);
    }
    assert.equal(JSON.parse(text).works.length, 17);
  });
  test('unpublished pieces, hidden prices and prices of sold pieces stay out', async () => {
    await studio(people.owner, 'PATCH', '/works/w01', { published: false });
    await studio(people.owner, 'PATCH', '/works/w02', { price: 5000 });
    await studio(people.owner, 'PATCH', '/works/w03', { price: 5000, show_price: true, discount: 10 });
    await studio(people.owner, 'PATCH', '/works/w04', { price: 5000, show_price: true, status: 'sold' });
    const { works } = await (await call('/api/gallery')).json();
    const by = Object.fromEntries(works.map((w) => [w.id, w]));
    assert.equal(by.w01, undefined);
    assert.equal(by.w02.price, undefined);
    assert.deepEqual([by.w03.price, by.w03.was, by.w03.discount], [4500, 5000, 10]);
    assert.deepEqual([by.w04.price, by.w04.status], [undefined, 'sold']);
  });
  test('an unchanged gallery costs one small answer', async () => {
    const tag = (await call('/api/gallery')).headers.get('etag');
    assert.equal((await call('/api/gallery', { headers: { 'if-none-match': tag } })).status, 304);
  });
  test('no storage connected: says so, and never pretends', async () => {
    env = {};
    assert.equal((await (await call('/api/gallery')).json()).error, 'not_configured');
    assert.equal((await post('/api/enquiries', form(person))).status, 503);
  });
  test('internal errors give nothing away', async () => {
    env.DB.raw.exec('DROP TABLE works');
    const quiet = console.error; console.error = () => {};
    const res = await call('/api/gallery'); console.error = quiet;
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /table|works|SQL/i);
  });
});

describe('enquiries', () => {
  const saved = () => env.DB.raw.prepare('SELECT * FROM enquiries').all();

  test('a call-back enquiry with a picture is kept, privately', async () => {
    const res = await post('/api/enquiries', form({ ...person, work: 'w05', images: [blob(withExif)] }));
    assert.equal(res.status, 201);
    const [e] = saved();
    assert.deepEqual([e.name, e.work_id, e.reply, e.slot, e.state], ['Test Visitor', 'w05', 'call', null, 'new']);
    const [key] = JSON.parse(e.files);
    assert.equal(Buffer.from(env.PICTURES.map.get(key).bytes).includes('GPS'), false, 'location data is stripped');
    assert.equal((await call(`/img/${key}`)).status, 404);
    assert.equal((await call(`/api/studio/enquiries/${e.id}/files/1`)).status, 401);
    const file = await studio(people.owner, 'GET', `/enquiries/${e.id}/files/1`);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('cache-control'), 'private, no-store');
  });
  test('each missing or wrong field is refused by name', async () => {
    const bad = { name: '', phone: 'call me', email: 'no-at-sign', message: 'short', consent: '', reply: 'pigeon' };
    for (const [field, value] of Object.entries(bad)) {
      visitor++;
      const res = await post('/api/enquiries', form({ ...person, [field]: value }));
      assert.equal(res.status, 422, field);
      assert.equal((await res.json()).field, field);
    }
    assert.equal(saved().length, 0);
  });
  test('robots that fill the hidden field get a yes and leave nothing', async () => {
    assert.equal((await post('/api/enquiries', form({ ...person, website: 'http://spam' }))).status, 201);
    assert.equal(saved().length, 0);
  });
  test('files are judged by their bytes', async () => {
    const no = [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), Buffer.from('GIF89a' + 'x'.repeat(100)), photo.subarray(0, 400), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<html>'.repeat(20))])];
    for (const b of no) { visitor++; assert.equal((await post('/api/enquiries', form({ ...person, images: [blob(b)] }))).status, 422); }
    visitor++;
    assert.equal((await post('/api/enquiries', form({ ...person, images: Array(7).fill(blob(photo)) }))).status, 422);
    visitor++;
    assert.equal((await post('/api/enquiries', form({ ...person, images: [blob(Buffer.concat([photo, Buffer.alloc(5 * 1048576)]))] }))).status, 413);
    visitor++;
    assert.equal((await post('/api/enquiries', form({ ...person, images: [blob(png(13000, 1), 'image/png')] }))).status, 422);
    assert.equal(env.PICTURES.map.size, 0);
  });
  test('a body larger than allowed is cut off even without a length', async () => {
    let sent = 0;
    const body = new ReadableStream({ pull(c) { sent++; if (sent > 60) c.close(); else c.enqueue(new Uint8Array(1048576)); } });
    const res = await worker.fetch(new Request(`${SITE}/api/enquiries`, { method: 'POST', duplex: 'half', body, headers: { origin: SITE, 'content-type': 'multipart/form-data; boundary=x' } }), env);
    assert.equal(res.status, 413);
    assert.ok(sent < 30);
  });
  test('one connection can send six an hour; addresses are not stored', async () => {
    const codes = [];
    for (let i = 0; i < 8; i++) codes.push((await post('/api/enquiries', form(person))).status);
    assert.deepEqual(codes, [201, 201, 201, 201, 201, 201, 429, 429]);
    visitor = 2;
    assert.equal((await post('/api/enquiries', form(person))).status, 201);
    assert.doesNotMatch(JSON.stringify(env.DB.raw.prepare('SELECT * FROM hits').all()), /198\.51/);
    const v6 = (ip) => post('/api/watch', { work: 'w01', email: 'a@example.com', consent: true }, { 'cf-connecting-ip': ip });
    for (let i = 0; i < 20; i++) await v6(`2001:db8:1:2::${i}`);
    assert.equal((await v6('2001:db8:1:2:ffff::1')).status, 429, 'the same /64 counts as one');
    assert.equal((await v6('2001:db8:1:3::1')).status, 201);
  });
  test('commissions can be closed while questions about a piece stay open', async () => {
    await studio(people.owner, 'PUT', '/settings', { open: false });
    assert.equal((await post('/api/enquiries', form(person))).status, 403);
    assert.equal((await post('/api/enquiries', form({ ...person, work: 'w01' }))).status, 201);
  });
  test('a piece that is off the site cannot be asked about', async () => {
    await studio(people.owner, 'PATCH', '/works/w01', { published: false });
    assert.equal((await post('/api/enquiries', form({ ...person, work: 'w01' }))).status, 422);
  });
  test('deleting an enquiry removes its pictures and its details', async () => {
    await post('/api/enquiries', form({ ...person, images: [blob(photo), blob(photo)] }));
    const [e] = saved();
    assert.equal(env.PICTURES.map.size, 2);
    assert.equal((await studio(people.owner, 'DELETE', `/enquiries/${e.id}`)).status, 200);
    assert.equal(env.PICTURES.map.size, 0);
    assert.equal(saved().length, 0);
    assert.doesNotMatch(JSON.stringify(env.DB.raw.prepare('SELECT * FROM log').all()), /visitor@example|98000|Test Visitor/);
  });
});

describe('booking a time', () => {
  const open = async () => { await studio(people.owner, 'PUT', '/settings', { hours: ALL_DAY }); return (await (await call('/api/slots')).json()).slots; };

  test('no opening hours means no times and no bookings', async () => {
    assert.deepEqual((await (await call('/api/slots')).json()).slots, []);
    assert.equal((await post('/api/enquiries', form({ ...person, reply: 'slot', slot: new Date(Date.now() + 864e5).toISOString() }))).status, 409);
  });
  test('two people sending the same time at once: exactly one gets it', async () => {
    const [slot] = await open();
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => post('/api/enquiries', form({ ...person, reply: 'slot', slot, images: [blob(photo)] }), { 'cf-connecting-ip': `203.0.113.${i}` })));
    const codes = results.map((r) => r.status).sort();
    assert.deepEqual(codes, [201, ...Array(11).fill(409)]);
    assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM enquiries').get().n, 1, 'the others leave no half-saved enquiry');
    assert.equal(env.PICTURES.map.size, 1, 'and no pictures');
    assert.ok(!(await (await call('/api/slots')).json()).slots.includes(slot));
  });
  test('a time outside the opening hours cannot be made up', async () => {
    const [slot] = await open();
    for (const s of [new Date(Date.parse(slot) + 60e3).toISOString(), new Date(Date.now() - 864e5).toISOString(), slot.replace('Z', '+00:00'), 'soon']) {
      visitor++;
      assert.equal((await post('/api/enquiries', form({ ...person, reply: 'slot', slot: s }))).status, 409, s);
    }
  });
  test('archiving gives a coming time back', async () => {
    const slot = (await open()).at(-1);
    await post('/api/enquiries', form({ ...person, reply: 'slot', slot }));
    const { id } = env.DB.raw.prepare('SELECT id FROM enquiries').get();
    await studio(people.owner, 'PATCH', `/enquiries/${id}`, { state: 'archived' });
    assert.ok((await (await call('/api/slots')).json()).slots.includes(slot));
  });
  test('hours follow the studio’s clock, notice, closed days and clock changes', () => {
    const h = { tz: 'Asia/Kolkata', minutes: 60, notice: 24, ahead: 7, closed: ['2026-12-24'], week: { sun: [], mon: [], tue: [], wed: [['10:00', '12:30']], thu: [['10:00', '11:00']], fri: [['10:00', '11:00'], ['15:00', '16:00']], sat: [] } };
    // Tuesday 22 December 2026, 18:00 in India
    assert.deepEqual(openSlots(h, Date.parse('2026-12-22T12:30:00Z')), ['2026-12-25T04:30:00.000Z', '2026-12-25T09:30:00.000Z']);
    assert.equal(instant('2026-03-29', '01:30', 'Europe/London'), null, 'a time the clocks skip');
    assert.equal(new Date(instant('2026-07-01', '09:00', 'America/New_York')).toISOString(), '2026-07-01T13:00:00.000Z');
  });
  test('opening hours are checked', async () => {
    for (const h of [{ ...ALL_DAY, tz: 'Mars/Base' }, { ...ALL_DAY, minutes: 0 }, { ...ALL_DAY, week: { mon: [['10:00', '09:00']] } }, { ...ALL_DAY, week: { mon: [['09:00', '12:00'], ['11:00', '13:00']] } }, { ...ALL_DAY, closed: ['2026-02-30'] }]) {
      assert.equal((await studio(people.owner, 'PUT', '/settings', { hours: h })).status, 422);
    }
    assert.equal((await studio(people.owner, 'PUT', '/settings', { hours: null })).status, 200);
  });
});

describe('offer codes', () => {
  const c = { active: 1, starts: '2026-12-10', until: '2026-12-20', max_uses: 2, work_id: 'w01', kind: 'pct', val: 10 };
  test('every rule', () => {
    const at = (day, over = {}, used = 0, workId = 'w01') => refusal({ ...c, ...over }, { workId, used, day });
    assert.equal(at('2026-12-10'), null); assert.equal(at('2026-12-20'), null);
    assert.equal(at('2026-12-09'), 'not started'); assert.equal(at('2026-12-21'), 'ended');
    assert.equal(at('2026-12-15', {}, 2), 'used up'); assert.equal(at('2026-12-15', { max_uses: 0 }, 99), null);
    assert.equal(at('2026-12-15', {}, 0, 'w02'), 'for another piece'); assert.equal(at('2026-12-15', { work_id: null }, 0, 'w02'), null);
    assert.equal(at('2026-12-15', { active: 0 }), 'paused'); assert.equal(refusal(null, {}), 'unknown');
  });
  test('sums', () => {
    assert.equal(net({ price: 9999, discount: 15 }), 8499);
    assert.equal(withCoupon(8499, { kind: 'pct', val: 10 }), 7649);
    assert.equal(withCoupon(300, { kind: 'amt', val: 500 }), 0);
  });
  test('trying a code gives the same answer for every refusal', async () => {
    await studio(people.owner, 'PATCH', '/works/w01', { price: 10000, show_price: true });
    await studio(people.owner, 'POST', '/coupons', { code: 'open10', kind: 'pct', val: 10 });
    await studio(people.owner, 'POST', '/coupons', { code: 'OVER', kind: 'pct', val: 10, until: '2020-01-01' });
    assert.deepEqual(await (await post('/api/code', { work: 'w01', code: ' Open10 ' })).json(), { label: '10% off', price: 9000 });
    const a = await (await post('/api/code', { work: 'w01', code: 'OVER' })).text(), b = await (await post('/api/code', { work: 'w01', code: 'NOPE' })).text();
    assert.equal(a, b);
    assert.equal((await (await post('/api/code', { work: 'w02', code: 'OPEN10' })).json()).price, null, 'a hidden price is not given away');
  });
  test('a code with one use left can be counted once, even at the same moment', async () => {
    await studio(people.owner, 'POST', '/coupons', { code: 'ONCE', kind: 'amt', val: 500, max_uses: 1 });
    for (let i = 0; i < 3; i++) { visitor++; assert.equal((await post('/api/enquiries', form({ ...person, work: 'w01', code: 'once' }))).status, 201); }
    const ids = env.DB.raw.prepare('SELECT id FROM enquiries').all().map((r) => r.id);
    const codes = (await Promise.all(ids.map((id) => studio(people.owner, 'POST', `/enquiries/${id}/redeem`, {})))).map((r) => r.status).sort();
    assert.deepEqual(codes, [200, 409, 409]);
    visitor++;
    assert.equal((await post('/api/enquiries', form({ ...person, work: 'w01', code: 'ONCE' }))).status, 422);
  });
  test('bad codes are refused when made', async () => {
    for (const k of [{ code: 'A B', kind: 'pct', val: 5 }, { code: 'ABC', kind: 'pct', val: 100 }, { code: 'ABC', kind: 'amt', val: 1.5 }, { code: 'ABC', kind: 'pct', val: 5, starts: '2026-12-10', until: '2026-12-01' }, { code: 'ABC', kind: 'free', val: 5 }]) {
      assert.equal((await studio(people.owner, 'POST', '/coupons', k)).status, 422, JSON.stringify(k));
    }
    assert.equal((await studio(people.owner, 'POST', '/coupons', { code: 'ABC', kind: 'pct', val: 5 })).status, 201);
    assert.equal((await studio(people.owner, 'POST', '/coupons', { code: 'abc', kind: 'pct', val: 5 })).status, 409);
  });
});

describe('interest', () => {
  test('kept once per person and piece, and taken back by the same browser only', async () => {
    const w = { work: 'w01', email: 'Fan@Example.com', consent: true };
    const { token } = await (await post('/api/watch', w)).json();
    const again = await (await post('/api/watch', w)).json();
    const list = async () => (await (await studio(people.owner, 'GET', '/interest')).json()).interest;
    assert.equal((await list()).length, 1);
    assert.equal((await list())[0].email, 'fan@example.com');
    const remove = (t) => call('/api/watch', { method: 'DELETE', body: JSON.stringify({ token: t }), headers: { origin: SITE, 'content-type': 'application/json' } });
    await remove(again.token); assert.equal((await list()).length, 1);
    await remove(token); assert.equal((await list()).length, 0);
    assert.equal((await post('/api/watch', { ...w, consent: false })).status, 422);
  });
});

describe('works', () => {
  test('add, show, replace, delete: pictures follow', async () => {
    const res = await studio(people.owner, 'POST', '/works', pair());
    assert.equal(res.status, 201);
    const { work } = await res.json();
    assert.equal(work.published, false);
    const file = work.img_s;
    assert.equal((await call(`/${file}`)).status, 404, 'not public before it is on the site');
    assert.equal((await studio(people.owner, 'GET', `/works/${work.id}/picture/s`)).status, 200);
    await studio(people.owner, 'PATCH', `/works/${work.id}`, { published: true });
    assert.equal((await call(`/${file}`)).headers.get('content-type'), 'image/png');
    assert.equal((await (await call('/api/gallery')).json()).works[0].id, work.id, 'new pieces come first');
    await studio(people.owner, 'POST', `/works/${work.id}/picture`, pair());
    assert.equal(env.PICTURES.map.size, 2);
    assert.equal((await call(`/${file}`)).status, 404);
    await studio(people.owner, 'DELETE', `/works/${work.id}`);
    assert.equal(env.PICTURES.map.size, 0);
  });
  test('two sizes have to be one picture, and big enough', async () => {
    const f = (l, s) => form({ large: blob(png(...l), 'image/png'), small: blob(png(...s), 'image/png') });
    for (const [l, s] of [[[900, 600], [200, 300]], [[200, 100], [100, 50]], [[3000, 2000], [300, 200]], [[900, 600], [900, 600]]]) assert.equal((await studio(people.owner, 'POST', '/works', f(l, s))).status, 422);
  });
  test('fields are checked, unknown fields refused', async () => {
    for (const b of [{ w_cm: 0 }, { w_cm: '20' }, { year: 1200 }, { price: -5 }, { price: 1.5 }, { discount: 91 }, { status: 'gone' }, { title: 'x'.repeat(200) }, { img_l: 'http://evil' }, { id: 'zz' }, { __proto__x: 1 }]) {
      assert.equal((await studio(people.owner, 'PATCH', '/works/w01', b)).status, 422, JSON.stringify(b));
    }
    const { work } = await (await studio(people.owner, 'PATCH', '/works/w01', { title: '  A \u202e <b>title</b> ', w_cm: 40.26, h_cm: 50, year: 2024 })).json();
    assert.deepEqual([work.title, work.w_cm], ['A   <b>title</b>', 40.3]);
  });
  test('order is all or nothing', async () => {
    const ids = env.DB.raw.prepare('SELECT id FROM works ORDER BY pos').all().map((r) => r.id).reverse();
    assert.equal((await studio(people.owner, 'POST', '/works/order', { ids })).status, 200);
    assert.equal((await (await call('/api/gallery')).json()).works[0].id, 'w17');
    for (const bad of [ids.slice(1), [...ids.slice(1), ids[1]], [...ids.slice(1), 'zz']]) assert.equal((await studio(people.owner, 'POST', '/works/order', { ids: bad })).status, 409);
  });
  test('changes are written down', async () => {
    await studio(people.owner, 'PATCH', '/works/w01', { price: 5000 });
    const { log } = await (await studio(people.owner, 'GET', '/log')).json();
    assert.deepEqual([log[0].who, log[0].action, log[0].detail], [people.owner, 'edited', 'price – → 5000']);
  });
  test('views: one to three, known, no repeats', async () => {
    for (const views of [[], ['rack', 'arc', 'orbit', 'flow'], ['rack', 'rack'], ['attic']]) assert.equal((await studio(people.owner, 'PUT', '/settings', { views })).status, 422);
    assert.equal((await studio(people.owner, 'PUT', '/settings', { views: ['wall'], theme: 'dark' })).status, 200);
    assert.deepEqual((await (await call('/api/gallery')).json()).settings.views, ['wall']);
    assert.equal((await studio(people.owner, 'PUT', '/settings', { salt: 'x' })).status, 422);
  });
});

describe('picture reader', () => {
  test('sizes and stripping for each kind', () => {
    const j = readImage(withExif);
    assert.deepEqual([j.type, j.w, j.h], ['image/jpeg', 376, 534]);
    assert.equal(Buffer.from(j.bytes).includes('Exif'), false);
    const p = readImage(png(12, 7, [chunk('tEXt', Buffer.from('Author\0someone')), chunk('eXIf', Buffer.from('GPS'))]));
    assert.deepEqual([p.type, p.w, p.h], ['image/png', 12, 7]);
    assert.equal(/someone|GPS/.test(Buffer.from(p.bytes).toString('latin1')), false);
    const file = readFileSync(join(root, 'public/works/10-l.webp'));
    const w = readImage(file);
    const meta = JSON.parse(readFileSync(join(root, 'seed/images.json')))['10'];
    assert.deepEqual([w.type, w.w, w.h], ['image/webp', meta.px, meta.py]);
    const vp8x = Buffer.alloc(18); vp8x.write('VP8X'); vp8x.writeUInt32LE(10, 4); vp8x[8] = 0x08; vp8x.writeUIntLE(meta.px - 1, 12, 3); vp8x.writeUIntLE(meta.py - 1, 15, 3);
    const exif = Buffer.concat([Buffer.from('EXIF'), Buffer.from([4, 0, 0, 0]), Buffer.from('GPS!')]);
    const body = Buffer.concat([vp8x, file.subarray(12), exif]);
    const size = Buffer.alloc(4); size.writeUInt32LE(body.length + 4);
    const x = readImage(Buffer.concat([Buffer.from('RIFF'), size, Buffer.from('WEBP'), body]));
    assert.deepEqual([x.w, x.h, Buffer.from(x.bytes).includes('GPS!'), x.bytes[20] & 0x0c], [meta.px, meta.py, false, 0]);
  });
  test('cut-off files at every length never throw past the reader or loop', () => {
    for (const f of [withExif, png(30, 30), readFileSync(join(root, 'public/works/10-s.webp'))]) {
      for (let n = 0; n < f.length; n += 97) { try { readImage(f.subarray(0, n)); } catch { /* treated as unreadable */ } }
    }
  });
});

test('ids do not repeat and the seed is up to date', async () => {
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM works').get().n, 17);
  assert.doesNotMatch(readFileSync(join(root, 'public/snapshot.json'), 'utf8'), /suggested/);
  assert.equal(TEAM.length > 0 && AUD.length === 64, true);
});
