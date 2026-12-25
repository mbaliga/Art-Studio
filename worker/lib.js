// Small helpers shared by the public and the studio side.

export class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
export const fail = (status, code, message, extra) => { throw new HttpError(status, code, message, extra); };

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
export function newId(length = 12) {
  // 31 symbols: reject the few bytes that would make some letters likelier than others
  let out = '';
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < 248 && out.length < length) out += ALPHABET[b % 31];
    }
  }
  return out;
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Control characters never belong in what people type; newlines are kept only where asked for.
export function text(value, { name, min = 0, max, lines = false }) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') fail(422, 'invalid', `${name} should be text.`, { field: name });
  let v = value.replace(/\r\n?/g, '\n').replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g : /[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ');
  v = v.trim();
  if (v.length < min) fail(422, 'invalid', min > 1 ? `${name} is too short.` : `${name} is missing.`, { field: name });
  if (v.length > max) fail(422, 'invalid', `${name} is too long.`, { field: name });
  return v;
}

export function email(value) {
  const v = text(value, { name: 'email', min: 1, max: 254 }).toLowerCase();
  if (!/^[^\s@<>,;:"()[\]\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) fail(422, 'invalid', 'Check the e-mail address.', { field: 'email' });
  return v;
}

export function phone(value) {
  const v = text(value, { name: 'phone', min: 1, max: 32 });
  const digits = v.replace(/\D/g, '').length;
  if (!/^[+\d][\d\s().-]*$/.test(v) || digits < 7 || digits > 15) fail(422, 'invalid', 'Check the phone number.', { field: 'phone' });
  return v;
}

export function whole(value, { name, min, max, empty = false }) {
  if (empty && (value === null || value === '' || value === undefined)) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(422, 'invalid', `${name} should be a whole number from ${min} to ${max}.`, { field: name });
  }
  return value;
}

export function oneOf(value, list, name) {
  if (!list.includes(value)) fail(422, 'invalid', `${name} isn't one of the choices.`, { field: name });
  return value;
}

export function flag(value, name) {
  if (typeof value !== 'boolean') fail(422, 'invalid', `${name} should be on or off.`, { field: name });
  return value ? 1 : 0;
}

export function date(value, name, empty = true) {
  if (empty && (value === null || value === '' || value === undefined)) return null;
  const ok = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);
  const d = ok ? new Date(`${value}T00:00:00Z`) : null;
  if (!d || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== value) fail(422, 'invalid', `${name} should be a date.`, { field: name });
  return value;
}

// Reads a body but gives up as soon as it is larger than allowed, whatever Content-Length says.
export async function readCapped(request, max) {
  if (Number(request.headers.get('content-length') || 0) > max) fail(413, 'too_large', 'That is more than can be sent at once.');
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      fail(413, 'too_large', 'That is more than can be sent at once.');
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return all;
}

export async function readJson(request, max = 32 * 1024) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) fail(415, 'type', 'Expected JSON.');
  const bytes = await readCapped(request, max);
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { fail(400, 'json', 'That could not be read.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'json', 'That could not be read.');
  return data;
}

export async function readForm(request, max) {
  const type = request.headers.get('content-type') || '';
  if (!/^multipart\/form-data\b/i.test(type)) fail(415, 'type', 'Expected a form.');
  const bytes = await readCapped(request, max);
  try { return await new Response(bytes, { headers: { 'content-type': type } }).formData(); } catch { return fail(400, 'form', 'That could not be read.'); }
}

// A page on another site must not be able to make a visitor's browser write here.
export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (origin !== new URL(request.url).origin || (site && site !== 'same-origin')) {
    fail(403, 'origin', 'This has to be sent from the site itself.');
  }
}

// ---- how often one connection may do a thing ----

function network(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  // one household or phone usually holds a whole IPv6 /64
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
}

async function salt(db) {
  await db.prepare("INSERT OR IGNORE INTO settings(key, value) VALUES('salt', ?)").bind(newId(32)).run();
  return (await db.prepare("SELECT value FROM settings WHERE key = 'salt'").first()).value;
}

// Addresses are never stored: only a salted hash, for as long as the window lasts.
export async function limit(env, request, what, { perHour, everyone = 0 }) {
  const hour = Math.floor(Date.now() / 3600e3);
  const who = await sha256(`${await salt(env.DB)}|${hour}|${what}|${network(request)}`);
  const bump = (key) => env.DB.prepare(
    'INSERT INTO hits(key, hour, n) VALUES(?, ?, 1) ON CONFLICT(key, hour) DO UPDATE SET n = n + 1 RETURNING n',
  ).bind(key, hour).first();
  const mine = (await bump(who)).n;
  if (mine === 1) await env.DB.prepare('DELETE FROM hits WHERE hour < ?').bind(hour).run();
  if (mine > perHour) fail(429, 'slow_down', 'Too many tries from this connection. Please try again in an hour.');
  if (everyone && (await bump(`all|${what}`)).n > everyone) fail(429, 'busy', 'Too many requests just now. Please try again in an hour.');
}
