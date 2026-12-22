import { fail, text, oneOf, flag } from './lib.js';
import { checkHours } from './slots.js';

export const VIEWS = ['rack', 'arc', 'orbit', 'flow', 'drift', 'corridor', 'wall'];
export const THEMES = ['light', 'dark', 'auto', 'visitor'];
export const DEFAULTS = {
  title: 'Art studio', artist: '', views: ['rack', 'corridor', 'wall'], theme: 'visitor', open: true, note: '', hours: null,
};

export async function readSettings(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'site'").first();
  return { ...DEFAULTS, ...(row ? JSON.parse(row.value) : {}) };
}

export function checkSettings(change) {
  const out = {};
  for (const [k, v] of Object.entries(change)) {
    if (k === 'title') out.title = text(v, { name: 'The site’s name', min: 1, max: 60 });
    else if (k === 'artist') out.artist = text(v, { name: 'The artist’s name', max: 60 });
    else if (k === 'note') out.note = text(v, { name: 'The note', max: 240 });
    else if (k === 'theme') out.theme = oneOf(v, THEMES, 'Appearance');
    else if (k === 'open') out.open = !!flag(v, 'Commissions');
    else if (k === 'hours') out.hours = checkHours(v);
    else if (k === 'views') {
      if (!Array.isArray(v) || !v.every((x) => VIEWS.includes(x)) || new Set(v).size !== v.length) fail(422, 'invalid', 'Unknown view.', { field: 'views' });
      if (v.length < 1 || v.length > 3) fail(422, 'invalid', 'Choose from one to three views.', { field: 'views' });
      out.views = v;
    } else fail(422, 'invalid', `There is no setting called ${String(k).slice(0, 40)}.`);
  }
  if (!Object.keys(out).length) fail(422, 'invalid', 'Nothing to change.');
  return out;
}
