// The studio. It only ever shows what the server sends and asks the server for changes:
// who may do what is decided there, and hidden buttons here are a courtesy, not a lock.
const $ = (id) => document.getElementById(id);
const main = $('main');

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}
const button = (text, onclick, cls = 'plain') => el('button', { type: 'button', class: cls, onclick }, text);

// ---- talking to the server ----
class Refused extends Error { constructor(status, data) { super(data.message || 'Something went wrong. Please try again.'); this.status = status; this.field = data.field; } }
async function api(method, path, body) {
  if (globalThis.PREVIEW_API) return globalThis.PREVIEW_API(method, path, body).catch((e) => { throw new Refused(0, { message: e.message }); });
  const headers = method === 'GET' ? {} : { 'x-studio': '1' };
  if (body && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; body = JSON.stringify(body); }
  let res;
  // Access answers an ended session with a redirect to its sign-in page
  try { res = await fetch(`../api/studio${path}`, { method, headers, body, redirect: 'manual' }); } catch { throw new Refused(0, { message: 'No connection. Nothing was changed.' }); }
  if (res.type === 'opaqueredirect' || res.status === 401) { signIn(); throw new Refused(401, { message: 'Please sign in again.' }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Refused(res.status, data);
  return data;
}
function signIn() { dirty = null; main.replaceChildren(el('h1', {}, 'Signed out'), el('p', { class: 'soft' }, 'Your sign-in has ended.'), button('Sign in again', () => location.reload(), 'key')); }

let toastTimer = 0;
function toast(text) { $('toast').textContent = text; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3600); }
const tried = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e instanceof Refused ? e.message : 'Something went wrong. Please try again.'); if (!(e instanceof Refused)) console.error(e); return undefined; } };
function sure(text, yes) {
  $('askText').textContent = text; $('askYes').textContent = yes;
  const box = $('ask'); box.returnValue = ''; box.showModal(); $('askNo').focus();
  return new Promise((done) => { box.onclose = () => done(box.returnValue === 'yes'); });
}
$('askYes').onclick = () => $('ask').close('yes');
$('askNo').onclick = () => $('ask').close();

// ---- small pieces ----
const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
const titleOf = (w) => w.title || 'Untitled';
const when = (iso) => {
  const d = new Date(iso), h = (Date.now() - d) / 3600e3;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.floor(h)} h ago`;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};
const dayText = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const slotText = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: settings.hours?.tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const source = (w, size) => globalThis.PREVIEW_PICTURE?.(w, size) ?? (w[`img_${size}`].startsWith('img/') ? `../api/studio/works/${w.id}/picture/${size}?${w[`img_${size}`].split('/').pop()}` : `../${w[`img_${size}`]}`);
const picture = (w, size, props = {}) => el('img', { src: source(w, size), alt: w.alt || titleOf(w), width: w.px, height: w.py, loading: size === 's' ? 'lazy' : 'eager', ...props });
function info(text) {
  const p = el('p', { class: 'info-text', hidden: true }, text);
  const b = el('button', { type: 'button', class: 'info', 'aria-label': 'About this', 'aria-expanded': 'false', onclick: () => { p.hidden = !p.hidden; b.setAttribute('aria-expanded', !p.hidden); } }, 'i');
  return [b, p];
}
function heading(tag, text, about) { if (!about) return [el(tag, {}, text)]; const [b, p] = info(about); return [el(tag, {}, text, b), p]; }
let count = 0;
function field(label, input, { hint = '', cls = '' } = {}) {
  const small = el('small', { id: `h${++count}` }, hint);
  input.setAttribute('aria-describedby', small.id);
  const box = el('label', { class: `f ${cls}` }, el('span', {}, label), input, small);
  box.say = (m) => { small.textContent = m || hint; small.classList.toggle('bad', !!m); if (m) input.focus(); };
  input.addEventListener('input', () => box.say(''));
  return box;
}

// ---- what is known ----
let me = null, works = [], settings = {}, enquiries = [], dirty = null;
const can = (cap) => me.can.includes(cap);
const find = (id) => works.find((w) => w.id === id);
const put = (w) => { const i = works.findIndex((x) => x.id === w.id); const old = works[i] || {}; works[i < 0 ? works.unshift(w) - 1 : i] = { watching: old.watching ?? 0, asked: old.asked ?? 0, ...w }; };
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

// ---- pictures are made ready here, in two sizes, before they are sent ----
async function ready(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch { throw new Refused(0, { message: `${file.name} couldn’t be read as a picture. JPG works everywhere.` }); }
    const w = img.naturalWidth, h = img.naturalHeight;
    if (Math.min(w, h) < 300) throw new Refused(0, { message: 'That picture is too small. The short side needs at least 300 pixels.' });
    const draw = (side) => {
      const k = Math.min(1, side / Math.max(w, h));
      const c = el('canvas', { width: Math.round(w * k), height: Math.round(h * k) }), g = c.getContext('2d');
      g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      return c;
    };
    const blob = (c, q) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('blob'))), 'image/jpeg', q));
    const small = draw(640), one = el('canvas', { width: 1, height: 1 }).getContext('2d');
    one.drawImage(small, 0, 0, 1, 1);
    const form = new FormData();
    form.set('large', await blob(draw(2000), 0.88), 'l.jpg'); form.set('small', await blob(small, 0.82), 's.jpg');
    form.set('tone', `#${[...one.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`);
    return form;
  } finally { URL.revokeObjectURL(url); }
}
function choose(multiple) {
  const f = $('file'); f.multiple = multiple; f.value = '';
  return new Promise((done) => { f.onchange = () => done([...f.files]); f.oncancel = () => done([]); f.click(); });
}

// ==== works ====
let filter = 'all', carrying = null;
const missing = (w) => [!w.title && 'title', !(w.w_cm && w.h_cm) && 'size', !w.price && w.status !== 'sold' && 'price'].filter(Boolean);
const FILTERS = { all: ['All', () => true], on: ['On the site', (w) => w.published], off: ['Not on the site', (w) => !w.published], needs: ['Details to fill in', (w) => missing(w).length], sold: ['Sold', (w) => w.status === 'sold'] };

function pageWorks(arranging = false) {
  const add = tried(async () => {
    const files = await choose(true);
    let last = null;
    for (const [i, f] of files.entries()) {
      toast(files.length > 1 ? `Adding ${i + 1} of ${files.length}` : 'Adding the picture');
      last = (await api('POST', '/works', await ready(f))).work; put(last);
    }
    if (last) { toast('Added. It is not on the site yet.'); if (files.length === 1) location.hash = `#works/${last.id}`; else pageWorks(); }
  });
  const shown = arranging ? works : works.filter(FILTERS[filter][1]);
  const tile = (w) => {
    const needs = missing(w);
    const body = [picture(w, 's'), el('span', { class: 't' }, titleOf(w)),
      el('span', { class: w.status === 'sold' ? 'mark-sold' : w.published ? 'mark-on' : 'mark-off' }, [w.published ? 'On the site' : 'Not on the site', w.status !== 'available' ? w.status : ''].filter(Boolean).join(', ')),
      !arranging && needs.length > 0 && el('span', {}, `Needs ${needs.join(', ')}`)];
    if (!arranging) return el('a', { class: `piece${w.published ? '' : ' off'}`, href: `#works/${w.id}` }, body);
    return el('button', { type: 'button', class: 'piece', 'aria-pressed': String(carrying === w.id), onclick: tried(async () => {
      if (carrying === null || carrying === w.id) { carrying = carrying === w.id ? null : w.id; return pageWorks(true); }
      const list = works.filter((x) => x.id !== carrying), from = works.findIndex((x) => x.id === carrying), to = works.findIndex((x) => x.id === w.id);
      list.splice(list.findIndex((x) => x.id === w.id) + (from < to ? 1 : 0), 0, find(carrying));
      await api('POST', '/works/order', { ids: list.map((x) => x.id) });
      works = list; carrying = null; pageWorks(true); return toast('Moved');
    }) }, body);
  };
  main.replaceChildren(
    el('div', { class: 'head' }, el('h1', {}, arranging ? 'Arrange' : 'Works'),
      can('works') && !arranging && button('Add paintings', add, 'key'),
      can('works') && works.length > 1 && button(arranging ? 'Done' : 'Arrange', () => { carrying = null; pageWorks(!arranging); })),
    arranging ? el('p', { class: 'soft tabs' }, carrying ? 'Now press the picture whose place it should take.' : 'Press a picture to pick it up.')
      : el('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, Object.entries(FILTERS).map(([k, [name, test]]) => el('button', { type: 'button', 'aria-pressed': String(filter === k), onclick: () => { filter = k; pageWorks(); } }, `${name} ${works.filter(test).length}`))),
    el('div', { class: `hang${arranging ? ' arranging' : ''}` }, shown.map(tile)),
    !shown.length && el('p', { class: 'soft' }, works.length ? 'Nothing here.' : 'No paintings yet. Add the first one.'),
  );
}

function pageWork(id) {
  const w = find(id);
  if (!w) return gone('#works');
  const edit = can('works'), money = can('prices'), change = {}, boxes = {}, s = edit ? w.suggested || {} : {};
  const bar = el('div', { class: 'bar', hidden: true }, button('Save', () => save(), 'key'), button('Undo', () => { dirty = null; pageWork(id); }));
  const set = (k, v) => { change[k] = v; if (v === w[k]) delete change[k]; bar.hidden = !Object.keys(change).length; dirty = bar.hidden ? null : save; };
  const number = (v) => (v.trim() === '' ? null : Number(v.replace(/[,\s₹]/g, '')));
  const line = (k, label, { type = 'text', on = edit, cls = '', hint = '', tag = 'input', max = 120 } = {}) => {
    const input = el(tag, { value: w[k] ?? '', disabled: !on, maxLength: max, ...(tag === 'input' ? { type: 'text', inputMode: type === 'text' ? 'text' : 'decimal' } : {}) });
    input.addEventListener('input', () => set(k, type === 'text' ? input.value.trim() : number(input.value)));
    boxes[k] = field(label, input, { cls, hint });
    const guess = s[k];
    if (guess !== undefined && guess !== null && !w[k]) {
      const g = el('p', { class: 'guess' }, `Suggested, please confirm: ${guess}`, button('Use', () => { input.value = guess; input.dispatchEvent(new Event('input')); g.remove(); }, ''));
      return el('div', {}, boxes[k], g);
    }
    return boxes[k];
  };
  const tick = (k, label, on) => { const i = el('input', { type: 'checkbox', checked: !!w[k], disabled: !on, onchange: () => set(k, i.checked) }); return el('label', { class: 'switch' }, i, label); };
  async function save() {
    try {
      const { work } = await api('PATCH', `/works/${id}`, change);
      put(work); dirty = null; toast('Saved'); if (location.hash === `#works/${id}`) pageWork(id); return true;
    } catch (e) {
      const key = { 'The title': 'title', 'The medium': 'medium', 'The note': 'note', 'The description': 'alt', Width: 'w_cm', Height: 'h_cm', Year: 'year', Price: 'price', Discount: 'discount' }[e.field];
      if (boxes[key]) boxes[key].say(e.message); toast(e.message); return false;
    }
  }
  const net = (c) => { const p = c.price ?? w.price, d = c.discount ?? w.discount; return p && d ? `${rupees(Math.round(p * (100 - d) / 100))} after ${d}% off` : ''; };
  const sum = el('p', { class: 'soft' }, net({}));
  const asked = enquiries.filter((e) => e.work_id === id && e.state !== 'archived');
  main.replaceChildren(el('div', { class: 'narrow' },
    el('a', { class: 'back', href: '#works' }, 'Works'),
    picture(w, 'l', { class: 'shown' }),
    edit && button('Change the photo', tried(async () => { const [f] = await choose(false); if (!f) return; toast('Sending the picture'); put((await api('POST', `/works/${id}/picture`, await ready(f))).work); toast('Changed'); pageWork(id); })),
    line('title', 'Title', { cls: 'title', hint: 'Shown as Untitled while this is empty' }),
    Object.keys(s).length > 0 && el('p', { class: 'guess' }, 'The suggestions on this page are guesses that nobody has confirmed. They are never shown on the site.', button('Remove them', tried(async () => { put((await api('DELETE', `/works/${id}/suggestion`)).work); pageWork(id); }), '')),
    line('medium', 'Medium'),
    el('div', { class: 'cols' }, line('w_cm', 'Width, cm', { type: 'n' }), line('h_cm', 'Height, cm', { type: 'n' }), line('year', 'Year', { type: 'n' })),
    line('note', 'About the piece', { tag: 'textarea', max: 1200 }),
    line('alt', 'What is in the picture', { tag: 'textarea', max: 300, hint: 'Read out to people who can’t see it' }),
    el('fieldset', {}, el('legend', {}, 'Status'), el('div', { class: 'pick' }, [['available', 'Available'], ['reserved', 'Reserved'], ['sold', 'Sold']].map(([v, t]) => el('label', {}, el('input', { type: 'radio', name: 'status', value: v, checked: w.status === v, disabled: !money, onchange: () => set('status', v) }), t)))),
    el('div', { class: 'cols' }, line('price', 'Price, ₹', { type: 'n', on: money }), line('discount', 'Discount, %', { type: 'n', on: money })), sum,
    tick('show_price', 'Show the price on the site', money), el('br'),
    tick('published', 'On the site', can('publish')),
    (asked.length > 0 || w.watching > 0) && [el('h2', {}, 'Who asked'), el('div', { class: 'list' }, asked.map(mail)), w.watching > 0 && el('p', {}, el('a', { href: '#interest' }, `${w.watching} ${w.watching === 1 ? 'person wants' : 'people want'} to hear if it changes`))],
    can('publish') && edit && el('p', {}, el('br'), button('Delete this piece', tried(async () => { if (!await sure(`Delete “${titleOf(w)}” and its photo for good? To only take it off the site, untick “On the site” instead.`, 'Delete it')) return; await api('DELETE', `/works/${id}`); works = works.filter((x) => x.id !== id); dirty = null; location.hash = '#works'; toast('Deleted'); }), 'plain no')),
    bar));
  if (boxes.price) for (const k of ['price', 'discount']) boxes[k].querySelector('input').addEventListener('input', () => { sum.textContent = net(change); });
  return undefined;
}

// ==== enquiries ====
let pile = 'open';
const mail = (e) => {
  const w = e.work_id && find(e.work_id);
  return el('a', { class: `mail${e.state === 'new' ? ' new' : ''}`, href: `#enquiries/${e.id}` },
    w ? picture(w, 's') : el('span'), el('span', { class: 'n' }, e.name), el('time', {}, when(e.created_at)),
    el('span', { class: 'a' }, [w ? titleOf(w) : e.work_title || 'Commission', e.slot ? `call ${slotText(e.slot)}` : 'call back', e.state === 'answered' ? 'answered' : ''].filter(Boolean).join('  ·  ')),
    el('span', { class: 'm' }, e.message));
};
const enquiryTabs = (at) => el('div', { class: 'tabs' }, el('a', { href: '#enquiries', ...(at === 'mail' ? { 'aria-current': 'page' } : {}) }, 'Messages'), el('a', { href: '#interest', ...(at === 'interest' ? { 'aria-current': 'page' } : {}) }, 'Wants to hear'));
function pageEnquiries() {
  const list = enquiries.filter((e) => (pile === 'open' ? e.state !== 'archived' : e.state === 'archived'));
  const old = enquiries.length - enquiries.filter((e) => e.state !== 'archived').length;
  main.replaceChildren(el('div', { class: 'narrow' }, el('h1', {}, 'Enquiries'), enquiryTabs('mail'), el('div', { class: 'list' }, list.map(mail)),
    !list.length && el('p', { class: 'soft' }, pile === 'open' ? 'No messages waiting.' : 'Nothing put away.'),
    (old > 0 || pile !== 'open') && el('p', {}, el('br'), button(pile === 'open' ? `Put away, ${old}` : 'Back to open messages', () => { pile = pile === 'open' ? 'old' : 'open'; pageEnquiries(); }))));
}
async function pageEnquiry(id) {
  const e = enquiries.find((x) => x.id === id);
  if (!e) return gone('#enquiries');
  const w = e.work_id && find(e.work_id);
  const state = (s, done) => tried(async () => { await api('PATCH', `/enquiries/${id}`, { state: s }); e.state = s; paintNav(); toast(done); location.hash = '#enquiries'; });
  main.replaceChildren(el('div', { class: 'narrow' },
    el('a', { class: 'back', href: '#enquiries' }, 'Enquiries'), el('h1', {}, e.name), el('p', { class: 'soft' }, when(e.created_at)),
    w ? el('a', { class: 'about', href: `#works/${w.id}` }, picture(w, 's'), titleOf(w)) : el('p', { class: 'soft' }, e.work_title ? `About ${e.work_title}, since deleted` : 'A commission'),
    el('p', { class: 'said' }, e.message),
    e.files > 0 && el('div', { class: 'pics' }, Array.from({ length: e.files }, (_, i) => { const src = `../api/studio/enquiries/${id}/files/${i + 1}`; return el('a', { href: src, target: '_blank', rel: 'noopener' }, el('img', { src, alt: `Reference picture ${i + 1}` })); })),
    el('dl', {}, el('dt', {}, 'Call'), el('dd', {}, e.slot ? slotText(e.slot) : 'Whenever suits you'), el('dt', {}, 'Phone'), el('dd', {}, el('a', { href: `tel:${e.phone.replace(/[^+\d]/g, '')}` }, e.phone)),
      el('dt', {}, 'E-mail'), el('dd', {}, el('a', { href: `mailto:${encodeURIComponent(e.email)}?subject=${encodeURIComponent(w ? titleOf(w) : 'Your message')}` }, e.email)),
      e.code && [el('dt', {}, 'Offer code'), el('dd', {}, `${e.code}  `, e.redeemed ? el('span', { class: 'soft' }, 'counted as used') : can('coupons') && button('Count it as used', tried(async () => { await api('POST', `/enquiries/${id}/redeem`, {}); e.redeemed = 'now'; toast('Counted'); pageEnquiry(id); })))]),
    el('div', { class: 'row' },
      e.state !== 'answered' && button('Mark as answered', state('answered', 'Marked as answered'), 'key'),
      e.state !== 'archived' ? button('Put away', state('archived', e.slot ? 'Put away, and the time is free again' : 'Put away')) : button('Take back out', state('read', 'Back with the open messages')),
      button('Delete', tried(async () => { if (!await sure(`Delete this message, with ${e.name}’s details and pictures, for good?`, 'Delete it')) return; await api('DELETE', `/enquiries/${id}`); enquiries = enquiries.filter((x) => x.id !== id); paintNav(); location.hash = '#enquiries'; toast('Deleted'); }), 'plain no'))));
  if (e.state === 'new') { try { await api('PATCH', `/enquiries/${id}`, { state: 'read' }); e.state = 'read'; paintNav(); } catch { /* stays marked new */ } }
  return undefined;
}
async function pageInterest() {
  const { interest } = await api('GET', '/interest');
  const by = works.map((w) => [w, interest.filter((i) => i.work_id === w.id)]).filter(([, l]) => l.length);
  main.replaceChildren(el('div', { class: 'narrow' }, el('h1', {}, 'Enquiries'), enquiryTabs('interest'),
    ...heading('h3', 'People who want to hear if a piece changes', 'They left an address on the site. Nothing is sent by itself: “Write to them” opens your own mail program with everyone in Bcc, so they don’t see each other.'),
    by.map(([w, list]) => el('div', {}, el('a', { class: 'about', href: `#works/${w.id}` }, picture(w, 's'), titleOf(w)),
      list.map((i) => el('div', { class: 'item' }, el('span', { class: 'c' }, i.email), el('span', { class: 'soft' }, when(i.created_at)), el('div', { class: 'row' }, button('Remove', tried(async () => { await api('DELETE', `/interest/${i.id}`); w.watching--; await pageInterest(); }))))),
      el('a', { class: 'plain', href: `mailto:?bcc=${list.map((i) => encodeURIComponent(i.email)).join(',')}&subject=${encodeURIComponent(titleOf(w))}` }, 'Write to them'))),
    !by.length && el('p', { class: 'soft' }, 'Nobody yet.')));
}

// ==== offer codes ====
async function pageOffers() {
  if (!can('coupons')) return gone('#works');
  const { coupons } = await api('GET', '/coupons');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: settings.hours?.tz || 'Asia/Kolkata' }).format(new Date());
  const row = (k) => {
    const w = k.work_id && find(k.work_id), up = k.max_uses > 0 && k.used >= k.max_uses, over = k.until && k.until < today;
    const why = !k.active ? 'Paused' : over ? 'Ended' : up ? 'Used up' : k.starts && k.starts > today ? 'Not started' : 'In use';
    const act = (fn, done) => tried(async () => { await fn(); toast(done); await pageOffers(); });
    return el('div', { class: `item${why === 'In use' ? '' : ' dull'}` }, el('span', { class: 'c' }, el('b', {}, k.code), k.kind === 'pct' ? `${k.val}% off` : `${rupees(k.val)} off`),
      el('span', { class: 'soft' }, [why, k.work_id ? (w ? titleOf(w) : 'a deleted piece') : 'any piece', k.starts && `from ${dayText(k.starts)}`, k.until ? `until ${dayText(k.until)}` : 'no end date', k.max_uses ? `used ${k.used} of ${k.max_uses}` : `used ${k.used}`].filter(Boolean).join('  ·  ')),
      el('div', { class: 'row' }, button(k.active ? 'Pause' : 'Resume', act(() => api('PATCH', `/coupons/${k.id}`, { active: !k.active }), k.active ? 'Paused' : 'In use again')),
        button('Delete', tried(async () => { if (await sure(`Delete the code ${k.code}?`, 'Delete it')) { await api('DELETE', `/coupons/${k.id}`); await pageOffers(); } }), 'plain no')));
  };
  const code = el('input', { maxLength: 24, autocapitalize: 'characters', spellcheck: false }), val = el('input', { inputMode: 'numeric' });
  const kind = el('select', {}, el('option', { value: 'pct' }, 'Per cent'), el('option', { value: 'amt' }, 'Rupees'));
  const piece = el('select', {}, el('option', { value: '' }, 'Any piece'), works.map((w, i) => el('option', { value: w.id }, w.title || `Untitled, number ${i + 1}`)));
  const from = el('input', { type: 'date' }), until = el('input', { type: 'date' }), uses = el('input', { inputMode: 'numeric' });
  const f = { code: field('Code', code, { hint: 'Letters, numbers and dashes' }), val: field('Takes off', val), until: field('Last day', until, { hint: 'Empty means no end' }) };
  const make = tried(async () => {
    const n = (i) => (i.value.trim() === '' ? 0 : Number(i.value));
    try { await api('POST', '/coupons', { code: code.value, kind: kind.value, val: n(val), work_id: piece.value || null, starts: from.value || null, until: until.value || null, max_uses: n(uses) }); } catch (e) { const box = { code: f.code, 'The code': f.code, 'Per cent off': f.val, 'Rupees off': f.val, until: f.until }[e.field]; if (box) box.say(e.message); throw e; }
    toast('Made'); await pageOffers();
  });
  main.replaceChildren(el('div', { class: 'narrow' }, ...heading('h1', 'Offers', 'A buyer types the code when asking about a piece. The site checks it and shows the reduced price if the price is public. Nothing is charged here: you count a code as used from the buyer’s message once the sale is made.'),
    el('div', { class: 'list' }, coupons.map(row)), !coupons.length && el('p', { class: 'soft' }, 'No codes yet.'),
    el('h2', {}, 'New code'), f.code, el('div', { class: 'cols' }, f.val, field('In', kind), field('How many uses', uses, { hint: 'Empty means no limit' })), field('For', piece),
    el('div', { class: 'cols' }, field('First day', from), f.until), el('br'), button('Make the code', make, 'key')));
  return undefined;
}

// ==== the site ====
const GLYPH = {
  rack: ['M8 12l9 5v38l-9 5zM22 12l9 5v38l-9 5z', 'M42 10h32v52H42z', 'M84 12l9 5v38l-9 5zM98 12l9 5v38l-9 5z'],
  arc: ['M4 14l22 7v30L4 60zM112 14l-22 7v30l22 9z', 'M42 22h32v28H42z', 'M4 68q54-18 108 0'],
  orbit: ['M12 28l12 3v22l-12-5zM104 28l-12 3v22l12-5zM32 14h14v10H32zM52 12h14v10H52zM72 14h14v10H72z', 'M42 34h32v28H42z', ''],
  flow: ['M6 18l12 5v32L6 60zM22 16l14 6v32l-14 6zM110 18l-12 5v32l12 5zM94 16l-14 6v32l14 6z', 'M42 12h32v50H42z', ''],
  drift: ['M12 28h16v20H12zM40 12h10v13H40zM88 14h7v9h-7zM74 46h8v10h-8z', 'M48 28h24v32H48z', ''],
  corridor: ['M54 26q34 2 58-16M54 50q34-2 58 18M54 26v24', 'M14 14l22 8v32l-22 8z', 'M4 6q36 10 50 20M4 70q36-10 50-20'],
  wall: ['M4 26h20v24H4zM92 26h20v24H92z', 'M42 18h32v38H42z', 'M2 66h112M50 10h16'],
};
const WAYS = { rack: 'Rack', arc: 'Arc', orbit: 'Orbit', flow: 'Flow', drift: 'Drift', corridor: 'Corridor', wall: 'Wall' };
const DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
function glyph(name) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 116 76'); s.setAttribute('aria-hidden', 'true');
  GLYPH[name].forEach((d, i) => { if (!d) return; const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); if (i === 1) p.setAttribute('class', 'on'); s.append(p); });
  return s;
}
async function pageSite() {
  const may = can('settings');
  const change = tried(async (c, say = 'Saved') => { settings = (await api('PUT', '/settings', c)).settings; toast(say); paintMark(); await pageSite(); });
  const views = settings.views;
  const text = (k, label, hint, max) => {
    const i = el('input', { value: settings[k], maxLength: max, disabled: !may }), b = button('Save', () => change({ [k]: i.value }), 'plain'); b.hidden = true;
    i.addEventListener('input', () => { b.hidden = i.value === settings[k]; });
    return el('div', {}, field(label, i, { hint }), b);
  };
  const parts = [
    ...heading('h1', 'Site', 'Changes on this page are live as soon as they are saved.'),
    ...heading('h2', 'Ways to walk', 'Choose up to three. The first one chosen is what visitors see first. With only one, the choice disappears from the site.'),
    el('div', { class: 'ways' }, Object.entries(WAYS).map(([k, name]) => el('button', { type: 'button', class: 'way', disabled: !may, 'aria-pressed': String(views.includes(k)), onclick: () => {
      if (views.includes(k) && views.length === 1) return toast('Keep at least one.');
      if (!views.includes(k) && views.length === 3) return toast('Three at most. Press one of the chosen ones first to let it go.');
      return change({ views: views.includes(k) ? views.filter((v) => v !== k) : [...views, k] });
    } }, glyph(k), el('span', { class: 't' }, name), views[0] === k ? el('span', { class: 'soft' }, ', first') : null))),
    el('h2', {}, 'Light'),
    el('div', { class: 'pick' }, [['light', 'Always light'], ['dark', 'Always dark'], ['auto', 'As the visitor’s device'], ['visitor', 'Visitors choose']].map(([v, t]) => el('label', {}, el('input', { type: 'radio', name: 'theme', checked: settings.theme === v, disabled: !may, onchange: () => change({ theme: v }) }), t))),
    el('h2', {}, 'Commissions'),
    el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: settings.open, disabled: !may, onchange: (e) => change({ open: e.target.checked }, e.target.checked ? 'Taking commissions' : 'Commissions closed') }), 'Taking commissions'),
    text('note', 'Said at the top of the commission form', 'For example how long a commission takes. Empty is fine.', 240),
    el('h2', {}, 'Names'), text('title', 'Name of the site', '', 60), text('artist', 'Name of the artist', 'Used in sentences such as “… will call you”', 60),
    ...hours(may, change),
  ];
  if (can('people')) parts.push(...await peoplePart());
  if (can('log')) parts.push(...await logPart());
  main.replaceChildren(el('div', { class: 'narrow' }, parts));
}
function hours(may, change) {
  const now = settings.hours, zone = now?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const week = {}, out = [...heading('h2', 'Times for calls', 'Visitors can book a call inside these times. Leave every day empty and the site only offers a call back.')];
  const save = button('Save the times', () => {
    const h = { tz: tz.value, minutes: Number(len.value), notice: Number(notice.value), ahead: Number(ahead.value), closed: closed.value.split(/[\s,]+/).filter(Boolean), week: {} };
    for (const [d] of DAYS) h.week[d] = [...week[d].children].filter((s) => s.a).map((s) => [s.a.value, s.b.value]).filter(([a, b]) => a || b).sort();
    change({ hours: h });
  }, 'key');
  const span = (a = '', b = '') => { const s = el('span', { class: 'span' }); s.a = el('input', { type: 'time', value: a, disabled: !may, 'aria-label': 'From' }); s.b = el('input', { type: 'time', value: b, disabled: !may, 'aria-label': 'To' }); s.append(s.a, 'to', s.b, may ? el('button', { type: 'button', class: 'plain', 'aria-label': 'Remove these times', onclick: () => s.remove() }, '×') : ''); return s; };
  for (const [d, name] of DAYS) {
    week[d] = el('div', { class: 'spans' }, (now?.week[d] || []).map(([a, b]) => span(a, b)));
    const add = may && button('Add times', () => { add.before(span('', '')); add.previousSibling.a.focus(); }); if (add) week[d].append(add);
    out.push(el('div', { class: 'line' }, el('span', {}, name), week[d]));
  }
  const pick = (value, options) => el('select', { disabled: !may }, [...new Map([[value, options[value] || String(value)], ...Object.entries(options).map(([k, v]) => [Number(k), v])]).entries()].sort((a, b) => a[0] - b[0]).map(([v, t]) => el('option', { value: v, selected: v === value }, t)));
  const len = pick(now?.minutes ?? 30, { 15: '15 minutes', 20: '20 minutes', 30: '30 minutes', 45: '45 minutes', 60: 'An hour' });
  const notice = pick(now?.notice ?? 24, { 0: 'None', 2: '2 hours', 12: '12 hours', 24: 'A day', 48: 'Two days', 168: 'A week' }), ahead = pick(now?.ahead ?? 21, { 7: 'A week', 14: 'Two weeks', 21: 'Three weeks', 42: 'Six weeks', 60: '60 days' });
  const tz = el('input', { value: zone, disabled: !may, spellcheck: false }), closed = el('input', { value: (now?.closed || []).join(', '), disabled: !may, placeholder: '2027-01-26, 2027-03-22' });
  out.push(el('div', { class: 'cols' }, field('A call takes', len), field('Notice needed', notice), field('Bookable ahead', ahead)), field('Days off', closed, { hint: 'Dates as year-month-day' }), field('Time zone', tz), el('br'), may ? save : '');
  return out;
}
async function peoplePart() {
  const { people } = await api('GET', '/people');
  const ROLE = { owner: 'Owner', manager: 'Manager', assistant: 'Assistant' };
  const mail = el('input', { type: 'email', autocomplete: 'off' }), name = el('input', { maxLength: 60 });
  const role = el('select', {}, Object.entries(ROLE).map(([v, t]) => el('option', { value: v, selected: v === 'assistant' }, t)));
  const box = field('E-mail they sign in with', mail);
  return [
    ...heading('h2', 'People', 'An owner can do everything. A manager can do everything except change who has access. An assistant only sees and answers enquiries. The server checks this on every request. Someone new also has to be let through by your Cloudflare Access policy, unless that policy already admits them.'),
    el('div', { class: 'list' }, people.map((p) => el('div', { class: 'item' }, el('span', { class: 'c' }, p.name || p.email, p.email === me.email ? ' (you)' : ''), el('span', { class: 'soft' }, p.name ? p.email : ''),
      el('div', { class: 'row' }, el('select', { 'aria-label': `Role of ${p.name || p.email}`, onchange: async (e) => { const v = e.target.value; await tried(async () => { await api('PATCH', `/people/${p.id}`, { role: v }); toast('Changed'); })(); await pageSite(); } }, Object.entries(ROLE).map(([v, t]) => el('option', { value: v, selected: p.role === v }, t))),
        button('Remove', tried(async () => { if (!await sure(`Take ${p.name || p.email} off the list? They lose access at once.`, 'Remove')) return; await api('DELETE', `/people/${p.id}`); toast('Removed'); await pageSite(); }), 'plain no'))))),
    box, el('div', { class: 'cols' }, field('Name', name), field('Role', role)), el('br'),
    button('Give access', tried(async () => { try { await api('POST', '/people', { email: mail.value, name: name.value, role: role.value }); } catch (e) { if (e.field === 'email') box.say(e.message); throw e; } toast('On the list'); await pageSite(); }), 'key'),
  ];
}
async function logPart() {
  const { log } = await api('GET', '/log');
  const rows = (n) => log.slice(0, n).map((l) => el('p', {}, el('span', { class: 'soft' }, new Date(l.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })), el('span', {}, `${l.who} ${l.action}${l.target ? ` ${l.target}` : ''}`, l.detail && !l.detail.startsWith('{') ? el('span', { class: 'soft' }, `  ${l.detail}`) : '')));
  const box = el('div', { class: 'log' }, rows(8), log.length > 8 && button(`Show ${log.length}`, () => box.replaceChildren(...rows(200))));
  return [...heading('h2', 'What was changed', 'Every change to works, prices, codes, the site and people is written down here with who made it. Buyers’ details are not.'), box, !log.length && el('p', { class: 'soft' }, 'Nothing yet.')];
}

// ==== getting around ====
const gone = (to) => { main.replaceChildren(el('h1', {}, 'Not here any more'), el('a', { href: to }, 'Back')); };
function paintMark() {
  const m = /^(.+?)(['’]s)(\s.*)?$/.exec(settings.title); $('mark').replaceChildren(...(m ? [m[1], el('em', {}, m[2]), m[3] || ''] : [settings.title]));
  document.title = `${settings.title}, studio`;
}
let at = '';
function paintNav() {
  const fresh = enquiries.filter((e) => e.state === 'new').length;
  $('nav').replaceChildren(...[['works', 'Works', true], ['enquiries', 'Enquiries', can('enquiries')], ['offers', 'Offers', can('coupons')], ['site', 'Site', can('settings')]].filter((x) => x[2]).map(([k, t]) => el('a', { href: `#${k}`, ...(at === k || (at === 'interest' && k === 'enquiries') ? { 'aria-current': 'page' } : {}) }, t, k === 'enquiries' && fresh ? el('b', {}, String(fresh), el('span', { hidden: true }, ' new')) : null)));
}
let here = '';
const route = tried(async () => {
  if (dirty && location.hash !== here) {
    const save = dirty, next = location.hash;
    if (await sure('You have changes that are not saved.', 'Save them')) { if (!await save()) { history.replaceState(null, '', here); return; } } else { history.replaceState(null, '', here); return; }
    location.hash = next;
  }
  here = location.hash || '#works';
  const [page, id] = here.slice(1).split('/');
  at = page; paintNav();
  if (page === 'enquiries' && can('enquiries')) enquiries = (await api('GET', '/enquiries')).enquiries;
  paintNav();
  if (page === 'works' && id) pageWork(id);
  else if (page === 'enquiries' && can('enquiries')) id ? await pageEnquiry(id) : pageEnquiries();
  else if (page === 'interest' && can('enquiries')) await pageInterest();
  else if (page === 'offers') await pageOffers();
  else if (page === 'site' && can('settings')) await pageSite();
  else pageWorks();
  scrollTo(0, 0); main.focus({ preventScroll: true });
});
(async () => {
  try {
    me = (await api('GET', '/me')).me;
    [{ works }, { settings }, { enquiries }] = await Promise.all([api('GET', '/works'), api('GET', '/settings'), can('enquiries') ? api('GET', '/enquiries') : { enquiries: [] }]);
  } catch (e) { if (e.status !== 401) main.replaceChildren(el('h1', {}, 'The studio can’t open'), el('p', { class: 'soft' }, e.message), button('Try again', () => location.reload(), 'key')); return; }
  $('who').textContent = me.name || me.email; $('demo').hidden = !globalThis.PREVIEW_API;
  paintMark();
  addEventListener('hashchange', route); route();
})();
