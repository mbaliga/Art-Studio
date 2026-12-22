// Runs the whole site on this computer with nothing installed:
//   node scripts/dev.mjs [--demo] [--as owner|manager|assistant] [--port 8787]
// The Worker is the real one. Storage lives in memory and is gone when you stop. Sign-in goes
// through the same checks as the live site, with a throwaway key made at start-up.
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.js';
import { sql } from './build-seed.mjs';
import { fillDemo } from './demo-data.mjs';
import { makeEnv, signer, accessCerts, file, root } from '../test/shim.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const port = Number(arg('port', 8787)), as = `${arg('as', 'owner')}@example.com`;
const key = await signer();
accessCerts(() => [key.jwk]);
const env = makeEnv();
env.DB.raw.exec(sql);
if (process.argv.includes('--demo')) fillDemo(env.DB);

const first = JSON.parse(readFileSync(`${root}/wrangler.jsonc`, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')).assets.run_worker_first;
const toWorker = (p) => first.some((f) => (f.endsWith('/*') ? p.startsWith(f.slice(0, -1)) : p === f));
const headers = {};
for (const line of readFileSync(`${root}/public/_headers`, 'utf8').split('\n/')[0].split('\n').slice(1)) { const [k, ...v] = line.trim().split(': '); if (k) headers[k] = v.join(': '); }

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  let out;
  if (toWorker(url.pathname)) {
    const h = new Headers(req.headers);
    h.set('cf-connecting-ip', '127.0.0.1');
    if (url.pathname.startsWith('/studio') || url.pathname.startsWith('/api/studio')) h.set('cf-access-jwt-assertion', await key.token(as));
    out = await worker.fetch(new Request(url, { method: req.method, headers: h, ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: Readable.toWeb(req), duplex: 'half' }) }), env);
  } else {
    out = file(url.pathname) ?? new Response(readFileSync(`${root}/public/404.html`), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
    for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  }
  out.headers.delete('strict-transport-security');
  res.writeHead(out.status, Object.fromEntries(out.headers));
  if (out.body) Readable.fromWeb(out.body).pipe(res); else res.end();
}).listen(port, '127.0.0.1', () => console.log(`gallery  http://localhost:${port}/\nstudio   http://localhost:${port}/studio/  (as ${as})`));
