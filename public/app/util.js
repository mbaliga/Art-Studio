export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const ease = (t) => t * t * (3 - 2 * t);
export const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
export const titleOf = (w) => w.title || 'Untitled';
export const calm = matchMedia('(prefers-reduced-motion: reduce)');

export function detailsOf(w) {
  return [w.medium, w.w && w.h ? `${w.w} × ${w.h} cm` : '', w.year || ''].filter(Boolean).join('  ·  ');
}

// localStorage can be missing or refuse (private windows); the gallery works without it
export const memory = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not kept */ } },
};

export async function send(path, options = {}) {
  let res;
  try { res = await fetch(path, options); } catch { return { ok: false, status: 0, data: { message: 'No connection. Please try again.' } }; }
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// dialogs close on Escape by themselves; this adds the close buttons and a tap outside
export function sheet(dialog, onClose) {
  dialog.addEventListener('click', (e) => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close(); });
  if (onClose) dialog.addEventListener('close', onClose);
}
