import { localParts } from './slots.js';

export const today = (settings, now = Date.now()) => localParts(now, settings.hours?.tz || 'Asia/Kolkata').day;

// Why a code can't be used, or null when it can. `used` is how often it was redeemed.
export function refusal(c, { workId, used, day }) {
  if (!c) return 'unknown';
  if (!c.active) return 'paused';
  if (c.starts && day < c.starts) return 'not started';
  if (c.until && day > c.until) return 'ended';
  if (c.max_uses > 0 && used >= c.max_uses) return 'used up';
  if (c.work_id && c.work_id !== workId) return 'for another piece';
  return null;
}

export const net = (w) => Math.round(w.price * (100 - (w.discount || 0)) / 100);

export function withCoupon(price, c) {
  return Math.max(0, c.kind === 'pct' ? Math.round(price * (100 - c.val) / 100) : price - c.val);
}

export const label = (c) => (c.kind === 'pct' ? `${c.val}% off` : `₹${c.val.toLocaleString('en-IN')} off`);
