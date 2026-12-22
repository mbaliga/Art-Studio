// Runs the site in Cloudflare's own runtime (workerd, with its D1 and R2) and checks what the
// stand-ins in shim.mjs cannot: routing, headers on static files, transactions, uploads.
//   node smoke/run.mjs "npx wrangler@VERSION"
import { spawn, execSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { root, signer, TEAM, AUD } from '../test/shim.mjs';

const wrangler = process.argv[2], port = 8788, SITE = `http://localhost:${port}`;
if (!wrangler) { console.error('Say how to start wrangler, for example: node smoke/run.mjs "npx wrangler@4"'); process.exit(1); }
const state = mkdtempSync(join(tmpdir(), 'smoke-')), config = `-c ${join(root, 'smoke/wrangler.jsonc')} --persist-to ${state}`;
const sh = (c) => execSync(c, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CI: '1' } });
sh(`${wrangler} d1 migrations apply DB --local ${config}`);
sh(`${wrangler} d1 execute DB --local --file ${join(root, 'seed/seed.sql')} ${config}`);

const key = await signer(), jwk = Buffer.from(JSON.stringify(key.jwk)).toString('base64');
const dev = spawn(`${wrangler} dev --port ${port} ${config} --var ACCESS_TEAM:${TEAM} --var ACCESS_AUD:${AUD} --var OWNER_EMAIL:owner@example.com --var SMOKE_KEY:${jwk}`, { cwd: root, shell: true, detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
const stop = () => { try { process.kill(-dev.pid); } catch { /* already gone */ } };
let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log(`ok  ${name}`); };

try {
  for (let i = 0; ; i++) {
    if (i > 90) throw new Error('wrangler dev did not start');
    try { if ((await fetch(`${SITE}/api/gallery`)).ok) break; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const token = await key.token('owner@example.com');
  const studio = (method, path, body) => fetch(`${SITE}/api/studio${path}`, { method, body: body instanceof FormData ? body : body && JSON.stringify(body),
    headers: { 'cf-access-jwt-assertion': token, origin: SITE, 'x-studio': '1', ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) } });
  const enquire = (slot, files = []) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ name: 'Smoke Test', phone: '+91 00000 00000', email: 'smoke@example.com', message: 'A message from the smoke test.', consent: 'yes', reply: slot ? 'slot' : 'call', ...(slot ? { slot } : {}) })) f.set(k, v);
    for (const b of files) f.append('images', new Blob([b], { type: 'image/jpeg' }), 'x.jpg');
    return fetch(`${SITE}/api/enquiries`, { method: 'POST', body: f, headers: { origin: SITE } });
  };
  const photo = readFileSync(join(root, 'seed/photos/10.jpg'));

  await check('the gallery page is served with its security headers', async () => {
    const r = await fetch(`${SITE}/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    assert.equal((await fetch(`${SITE}/nowhere`)).status, 404);
  });
  await check('the gallery has 17 pieces and no guesses', async () => {
    const t = await (await fetch(`${SITE}/api/gallery`)).text();
    assert.equal(JSON.parse(t).works.length, 17); assert.doesNotMatch(t, /suggested|Banno/);
  });
  await check('the studio is closed without a token, page and API alike', async () => {
    for (const p of ['/studio', '/studio/', '/studio/studio.js', '/studio/index.html', '/api/studio/works', '/api/studio/me']) assert.equal((await fetch(SITE + p, { redirect: 'manual' })).status, 401, p);
  });
  await check('and open with one', async () => {
    const r = await fetch(`${SITE}/studio/`, { headers: { 'cf-access-jwt-assertion': token } });
    assert.equal(r.status, 200);
    assert.match(await r.text(), /studio\.js/);
    assert.match(r.headers.get('content-security-policy'), /require-trusted-types-for/);
    assert.equal((await (await studio('GET', '/me')).json()).me.role, 'owner');
  });
  await check('a picture goes in, shows only once published, and comes out again', async () => {
    const f = new FormData();
    f.set('large', new Blob([photo]), 'l.jpg'); f.set('small', new Blob([photo]), 's.jpg'); f.set('tone', '#112233');
    const add = await studio('POST', '/works', f);
    assert.equal(add.status, 201);
    const { work } = await add.json();
    assert.equal((await fetch(`${SITE}/${work.img_l}`)).status, 404);
    await studio('PATCH', `/works/${work.id}`, { published: true });
    const r = await fetch(`${SITE}/${work.img_l}`);
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.ok((await r.arrayBuffer()).byteLength > 1000);
    assert.equal((await studio('DELETE', `/works/${work.id}`)).status, 200);
    assert.equal((await fetch(`${SITE}/${work.img_l}`)).status, 404);
  });
  await check('one time, four people, one booking', async () => {
    const week = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, [['00:00', '23:00']]]));
    assert.equal((await studio('PUT', '/settings', { hours: { tz: 'Asia/Kolkata', minutes: 60, notice: 0, ahead: 5, closed: [], week } })).status, 200);
    const [slot] = (await (await fetch(`${SITE}/api/slots`)).json()).slots;
    const codes = (await Promise.all([1, 2, 3, 4].map(() => enquire(slot, [photo])))).map((r) => r.status).sort();
    assert.deepEqual(codes, [201, 409, 409, 409]);
    const { enquiries } = await (await studio('GET', '/enquiries')).json();
    assert.equal(enquiries.length, 1);
    assert.equal((await studio('GET', `/enquiries/${enquiries[0].id}/files/1`)).headers.get('content-type'), 'image/jpeg');
    assert.equal((await studio('DELETE', `/enquiries/${enquiries[0].id}`)).status, 200);
  });
  await check('a code with one use is counted once', async () => {
    assert.equal((await studio('POST', '/coupons', { code: 'SMOKE', kind: 'pct', val: 5, max_uses: 1 })).status, 201);
    const f = new FormData();
    for (const [k, v] of Object.entries({ name: 'Smoke Test', phone: '+91 00000 00000', email: 'smoke@example.com', message: 'A message from the smoke test.', consent: 'yes', reply: 'call', work: 'w01', code: 'smoke' })) f.set(k, v);
    assert.equal((await fetch(`${SITE}/api/enquiries`, { method: 'POST', body: f, headers: { origin: SITE } })).status, 201);
    const { enquiries } = await (await studio('GET', '/enquiries')).json();
    assert.equal((await studio('POST', `/enquiries/${enquiries[0].id}/redeem`, {})).status, 200);
    assert.equal((await (await studio('GET', '/coupons')).json()).coupons[0].used, 1);
  });
  await check('writes from another site are refused', async () => {
    assert.equal((await fetch(`${SITE}/api/watch`, { method: 'POST', body: '{}', headers: { origin: 'https://evil.example', 'content-type': 'application/json' } })).status, 403);
  });
  console.log(`${passed} checks passed in Cloudflare's runtime`);
} finally { stop(); }
process.exit(0);
