// Opening hours are kept in the studio's own time zone; a booked time is kept as an instant.
import { fail, date, whole } from './lib.js';

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function localParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, asUtc: Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) };
}

// "2026-12-24" + "14:30" in a zone -> instant. Asked twice so a clock change lands right.
export function instant(day, time, tz) {
  const wall = Date.parse(`${day}T${time}:00Z`);
  let ms = wall - (localParts(wall, tz).asUtc - wall);
  ms = wall - (localParts(ms, tz).asUtc - ms);
  return localParts(ms, tz).asUtc === wall ? ms : null; // null: that wall time is skipped by the clock change
}

const minutes = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function checkHours(h) {
  if (h === null) return null;
  const bad = (m) => fail(422, 'invalid', m, { field: 'hours' });
  if (typeof h !== 'object' || Array.isArray(h)) bad('Opening hours could not be read.');
  let tz = h.tz;
  try { tz = new Intl.DateTimeFormat('en', { timeZone: String(h.tz) }).resolvedOptions().timeZone; } catch { bad('That time zone is not known.'); }
  const out = {
    tz: String(h.tz || tz),
    minutes: whole(h.minutes, { name: 'Length of a call', min: 10, max: 240 }),
    notice: whole(h.notice, { name: 'Hours of notice', min: 0, max: 336 }),
    ahead: whole(h.ahead, { name: 'Days ahead', min: 1, max: 60 }),
    week: {},
    closed: [],
  };
  for (const d of DAYS) {
    const spans = h.week?.[d] ?? [];
    if (!Array.isArray(spans) || spans.length > 4) bad('A day can have up to four stretches of time.');
    let last = -1;
    out.week[d] = spans.map((s) => {
      if (!Array.isArray(s) || s.length !== 2 || !s.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) bad('Times look like 09:30.');
      const [a, b] = s.map(minutes);
      if (a >= b) bad('Each stretch has to end after it starts.');
      if (a < last) bad('Two stretches on the same day overlap.');
      last = b;
      return [s[0], s[1]];
    });
  }
  if (!Array.isArray(h.closed ?? []) || (h.closed ?? []).length > 100) bad('Too many closed days.');
  out.closed = [...new Set((h.closed ?? []).map((d) => date(d, 'A closed day', false)))].sort();
  return DAYS.some((d) => out.week[d].length) ? out : { ...out };
}

export const takesBookings = (h) => !!h && DAYS.some((d) => h.week[d].length);

// Every time that could be booked, as ISO instants, before taking out the ones already booked.
export function openSlots(h, now = Date.now()) {
  if (!takesBookings(h)) return [];
  const out = [];
  const first = now + h.notice * 3600e3;
  const today = localParts(now, h.tz).day;
  for (let n = 0; n <= h.ahead; n++) {
    const day = new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    if (h.closed.includes(day)) continue;
    for (const [from, to] of h.week[DAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]]) {
      for (let m = minutes(from); m + h.minutes <= minutes(to); m += h.minutes) {
        const ms = instant(day, clock(m), h.tz);
        if (ms !== null && ms >= first) out.push(new Date(ms).toISOString());
      }
    }
  }
  return out;
}
