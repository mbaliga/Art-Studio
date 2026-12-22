// Stand-ins for what Cloudflare gives the Worker: D1 on node:sqlite, R2 in memory, static
// files from disk, and an Access team with its own signing keys.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));

export function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(join(root, 'migrations/0001_start.sql'), 'utf8'));
  const run = (s, mode) => {
    const st = db.prepare(s.sql);
    if (mode === 'first') return st.get(...s.args) ?? null;
    if (mode === 'all') return { success: true, results: st.all(...s.args), meta: {} };
    const r = st.run(...s.args);
    return { success: true, results: [], meta: { changes: Number(r.changes) } };
  };
  const wrap = (sql, args = []) => ({
    sql, args,
    bind: (...a) => {
      for (const v of a) if (v === undefined || typeof v === 'boolean') throw new TypeError(`D1 does not take ${v}`);
      return wrap(sql, a);
    },
    first: async () => run({ sql, args }, 'first'),
    all: async () => run({ sql, args }, 'all'),
    run: async () => run({ sql, args }, 'run'),
  });
  return {
    raw: db,
    prepare: (sql) => wrap(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try { const out = list.map((s) => run(s, 'run')); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

export function r2() {
  const map = new Map();
  return {
    map,
    put: async (k, v, o) => { map.set(k, { bytes: new Uint8Array(v), httpMetadata: o?.httpMetadata ?? {} }); },
    get: async (k) => { const v = map.get(k); return v ? { body: new Blob([v.bytes]).stream(), httpMetadata: v.httpMetadata, httpEtag: `"${k.length}"` } : null; },
    delete: async (k) => { for (const x of [k].flat()) map.delete(x); },
  };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
export function file(pathname) {
  let p = normalize(join(root, 'public', decodeURIComponent(pathname)));
  if (!p.startsWith(join(root, 'public'))) return null;
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  else if (!existsSync(p) && existsSync(`${p}.html`)) p += '.html';
  return existsSync(p) ? new Response(readFileSync(p), { headers: { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' } }) : null;
}
// like the real thing, files come with the headers from public/_headers already on them
export const assets = { fetch: async (request) => {
  const res = file(new URL(request.url).pathname) ?? new Response('Not found', { status: 404 });
  res.headers.set('content-security-policy', "default-src 'none'; script-src 'self' /* from _headers */");
  return res;
} };

export const TEAM = 'https://test-team.cloudflareaccess.com';
export const AUD = 'a1'.repeat(32);
const enc = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

export async function signer(kid = 'key-1') {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid, use: 'sig', alg: 'RS256' };
  const token = async (email, claims = {}, header = {}) => {
    const t = Math.floor(Date.now() / 1000);
    const body = `${enc({ alg: 'RS256', kid, typ: 'JWT', ...header })}.${enc({ iss: TEAM, aud: [AUD], email, iat: t, nbf: t, exp: t + 600, sub: 'x', type: 'app', ...claims })}`;
    return `${body}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(body))).toString('base64url')}`;
  };
  return { jwk, token };
}

// Answers only the certificates address; any other outgoing request is a mistake.
export function accessCerts(getKeys) {
  const calls = { n: 0 };
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (url === `${TEAM}/cdn-cgi/access/certs`) { calls.n++; return Response.json({ keys: getKeys() }); }
    if (url.startsWith('http://localhost')) return real(input, init);
    throw new Error(`unexpected outgoing request: ${url}`);
  };
  return calls;
}

export const makeEnv = (over = {}) => ({ DB: d1(), PICTURES: r2(), ASSETS: assets, ACCESS_TEAM: TEAM, ACCESS_AUD: AUD, OWNER_EMAIL: 'owner@example.com', ...over });
