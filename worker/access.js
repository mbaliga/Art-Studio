// Sign-in for the studio. Cloudflare Access does the signing in; this checks the signed
// token Access puts on every request, so that nothing depends on Access being in front.
import { fail } from './lib.js';

const KEEP_KEYS = 60 * 60e3;       // look for rotated keys at least hourly
const REFETCH_AFTER = 60e3;        // an unknown key id may trigger at most one fetch a minute
const SKEW = 30;                   // seconds of clock difference allowed on "not before"
let store = null;                  // { team, at, keys: Map(kid -> CryptoKey) }

const b64url = (s) => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('not base64url');
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
};
const part = (s) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b64url(s)));

export const accessConfigured = (env) =>
  /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM || '') && /^[0-9a-f]{64}$/.test(env.ACCESS_AUD || '');

async function loadKeys(team) {
  const res = await fetch(`${team}/cdn-cgi/access/certs`, { redirect: 'error' });
  if (!res.ok) throw new Error(`certs ${res.status}`);
  const keys = new Map();
  for (const jwk of (await res.json()).keys || []) {
    if (jwk.kty !== 'RSA' || !jwk.kid || (jwk.alg && jwk.alg !== 'RS256') || (jwk.use && jwk.use !== 'sig')) continue;
    keys.set(jwk.kid, await crypto.subtle.importKey(
      'jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256' }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
    ));
  }
  if (!keys.size) throw new Error('no keys');
  return keys;
}

async function keyFor(team, kid) {
  const now = Date.now();
  const fresh = store && store.team === team && now - store.at < KEEP_KEYS;
  if (fresh && store.keys.has(kid)) return store.keys.get(kid);
  if (fresh && now - store.at < REFETCH_AFTER) return null;
  store = { team, at: now, keys: await loadKeys(team) };
  return store.keys.get(kid) || null;
}

export const forgetKeys = () => { store = null; };

// Returns the verified e-mail address, or throws 401/503. Never says which check failed.
export async function signedInEmail(request, env) {
  if (!accessConfigured(env)) fail(503, 'access_off', 'Sign-in is not set up yet, so the studio is closed.');
  const no = () => fail(401, 'signed_out', 'Please sign in again.');
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token || token.length > 8192) no();
  const bits = token.split('.');
  if (bits.length !== 3) no();
  let head, claims, signature;
  try { head = part(bits[0]); claims = part(bits[1]); signature = b64url(bits[2]); } catch { no(); }
  if (!head || !claims || head.alg !== 'RS256' || typeof head.kid !== 'string') no();
  let key;
  try { key = await keyFor(env.ACCESS_TEAM, head.kid); } catch { fail(503, 'access_down', 'Sign-in cannot be checked just now.'); }
  if (!key) no();
  const signed = new TextEncoder().encode(`${bits[0]}.${bits[1]}`);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signed))) no();
  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== env.ACCESS_TEAM || !aud.includes(env.ACCESS_AUD)) no();
  if (typeof claims.exp !== 'number' || claims.exp <= now) no();
  if (typeof claims.nbf === 'number' && claims.nbf > now + SKEW) no();
  if (typeof claims.iat !== 'number' || claims.iat > now + SKEW) no();
  if (typeof claims.email !== 'string' || !claims.email.includes('@')) no();
  return claims.email.trim().toLowerCase();
}

// What each role may do. Every studio call names one of these and is checked here, on the server.
export const ROLES = {
  owner: ['works', 'prices', 'publish', 'enquiries', 'coupons', 'settings', 'people', 'log'],
  manager: ['works', 'prices', 'publish', 'enquiries', 'coupons', 'settings', 'log'],
  assistant: ['enquiries'],
};

export async function whoIs(request, env) {
  const address = await signedInEmail(request, env);
  let person = await env.DB.prepare('SELECT id, email, name, role FROM people WHERE email = ?').bind(address).first();
  if (!person && env.OWNER_EMAIL && address === env.OWNER_EMAIL.trim().toLowerCase()) {
    // the very first owner comes from a secret, and only while there is no owner at all
    await env.DB.prepare(
      "INSERT INTO people(id, email, name, role, created_at) SELECT 'owner', ?, '', 'owner', ? WHERE NOT EXISTS (SELECT 1 FROM people WHERE role = 'owner')",
    ).bind(address, new Date().toISOString()).run();
    person = await env.DB.prepare('SELECT id, email, name, role FROM people WHERE email = ?').bind(address).first();
  }
  if (!person || !Object.hasOwn(ROLES, person.role)) fail(403, 'not_listed', 'This address is not on the studio’s list.');
  return { ...person, can: ROLES[person.role] };
}

export function need(person, cap) {
  if (!person.can.includes(cap)) fail(403, 'role', 'Your role does not include this.');
}
