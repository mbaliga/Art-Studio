// One Worker for the gallery and the studio. Static files are served by Cloudflare directly,
// except /studio, which always comes through here so that sign-in is checked first.
import { HttpError, json, sameOrigin, fail } from './lib.js';
import { whoIs } from './access.js';
import { gallery, slots, picture, enquire, tryCode, watch, unwatch } from './public.js';
import { ROUTES } from './studio.js';

const PUBLIC = {
  'GET /api/gallery': gallery, 'GET /api/slots': slots, 'POST /api/enquiries': enquire,
  'POST /api/code': tryCode, 'POST /api/watch': watch, 'DELETE /api/watch': unwatch,
};

const EVERYWHERE = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
const STUDIO_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'";

function seal(response, extra = {}) {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries({ ...EVERYWHERE, ...extra })) if (!(k === 'content-security-policy' && out.headers.has(k))) out.headers.set(k, v);
  return out;
}

function closedPage(e) {
  const line = {
    access_off: 'Sign-in has not been set up yet, so this page stays closed.',
    not_listed: 'You are signed in, but this address is not on the studio’s list. An owner can add it.',
  }[e.code] || 'Please sign in to open the studio.';
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Studio</title><link rel="stylesheet" href="/closed.css"><main><h1>The studio is closed</h1><p>${line}</p><p><a href="/">Go to the gallery</a></p></main></html>`,
    { status: e.status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

async function studio(request, env, url) {
  const api = url.pathname.startsWith('/api/studio/');
  let me;
  try { me = await whoIs(request, env); } catch (e) {
    if (e instanceof HttpError && !api) return closedPage(e);
    throw e;
  }
  if (!api) {
    if (request.method !== 'GET' && request.method !== 'HEAD') fail(405, 'method', 'Not allowed.');
    const asset = await env.ASSETS.fetch(request);
    const file = new Response(asset.body, asset);
    file.headers.set('cache-control', 'private, no-cache');
    file.headers.set('content-security-policy', STUDIO_CSP); // in place of the gallery's, which public/_headers puts on every file
    return file;
  }
  if (request.method !== 'GET') {
    sameOrigin(request);
    // a plain form on another page cannot set this header
    if (request.headers.get('x-studio') !== '1') fail(403, 'origin', 'This has to be sent from the studio.');
  }
  for (const r of ROUTES) {
    const m = r.method === request.method && r.re.exec(url.pathname);
    if (m) return r.run({ request, env, me }, ...m.slice(1));
  }
  return fail(404, 'missing', 'Not found.');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const isStudio = path === '/studio' || path.startsWith('/studio/') || path.startsWith('/api/studio');
    const headers = isStudio
      ? { 'content-security-policy': STUDIO_CSP, 'x-robots-tag': 'noindex, nofollow' }
      : { 'content-security-policy': "default-src 'none'; frame-ancestors 'none'" };
    try {
      if (!env.DB || !env.PICTURES) fail(503, 'not_configured', 'The studio’s storage is not connected yet.');
      if (isStudio) return seal(await studio(request, env, url), headers);
      if (path.startsWith('/img/') && request.method === 'GET') return seal(await picture(env, path), headers);
      const run = Object.hasOwn(PUBLIC, `${request.method} ${path}`) && PUBLIC[`${request.method} ${path}`];
      if (run) return seal(await run(request, env), headers);
      return seal(json({ error: 'missing', message: 'Not found.' }, 404), headers);
    } catch (e) {
      if (e instanceof HttpError) return seal(json({ error: e.code, message: e.message, ...e.extra }, e.status), headers);
      console.error(request.method, path, e?.message); // no request data: it may hold someone's details
      return seal(json({ error: 'server', message: 'Something went wrong here. Please try again.' }, 500), headers);
    }
  },
};
