import { $, el, rupees, titleOf, detailsOf, memory, calm, sheet } from './util.js';
import { createScene, VIEWS } from './scene.js';
import { setUpAsk, setUpTell } from './enquiry.js';
import { setUpTryOn } from './tryon.js';
import { setUpSound } from './sound.js';

const root = document.documentElement;

// The live collection comes from the API. Where there is no backend at all (a plain file
// server, a preview) the snapshot that ships with the site is shown, and the forms say that
// they aren't connected. If a backend exists but is failing, an old snapshot could show a
// piece that was taken down, so the page says it can't open instead.
async function load() {
  if (globalThis.PREVIEW) return { ...globalThis.PREVIEW, connected: false };
  let res = null;
  try { res = await fetch('api/gallery', { signal: AbortSignal.timeout(12000) }); } catch { /* handled below */ }
  const isJson = res && /json/.test(res.headers.get('content-type') || '');
  const data = isJson ? await res.json().catch(() => null) : null;
  if (res?.ok && data?.works) return { ...data, connected: true };
  if (!res || (isJson && data?.error && data.error !== 'not_configured')) throw new Error('down');
  const snap = await fetch('snapshot.json');
  if (!snap.ok) throw new Error('no snapshot');
  return { ...await snap.json(), connected: false };
}

function wordmark(title) {
  const m = /^(.+?)(['’]s)(\s.*)?$/.exec(title);
  $('mark').replaceChildren(...(m ? [m[1], el('em', {}, m[2]), m[3] || ''] : [title]));
  document.title = title;
}

function theme(policy) {
  const device = matchMedia('(prefers-color-scheme: light)');
  const set = (light) => {
    root.dataset.theme = light ? 'light' : 'dark';
    document.querySelector('meta[name="theme-color"]').content = light ? '#ebe7df' : '#0b0b0c';
    $('theme').setAttribute('aria-label', light ? 'Dim the room' : 'Light the room');
  };
  const chosen = policy === 'visitor' ? memory.get('theme', null) : null;
  set(policy === 'light' || (policy !== 'dark' && (chosen ? chosen === 'light' : device.matches)));
  if (policy === 'auto') device.addEventListener('change', (e) => set(e.matches));
  if (policy !== 'visitor') return;
  $('theme').hidden = false;
  $('theme').addEventListener('click', () => { const light = root.dataset.theme !== 'light'; set(light); memory.set('theme', light ? 'light' : 'dark'); });
}

function empty(settings) {
  document.body.classList.add('loading');
  $('boot').firstElementChild.textContent = `${settings.title}: the first pieces are being hung.`;
}

async function open() {
  $('bootRetry').hidden = true;
  $('bootText').textContent = 'Hanging the pictures';
  let data;
  try { data = await load(); } catch {
    $('bootText').textContent = 'The gallery can’t open just now.';
    $('bootRetry').hidden = false;
    return;
  }
  const { settings, works, connected } = data;
  wordmark(settings.title);
  theme(settings.theme);
  if (!works.length) return empty(settings);
  start(settings, works, connected);
}

function start(settings, works, connected) {
  const body = document.body, views = settings.views.filter((v) => VIEWS[v]);
  if (!views.length) views.push('rack');
  let isSolo = false;
  const sound = setUpSound($('sound'));
  const saved = new Set(memory.get('saved', []).filter((id) => works.some((w) => w.id === id)));

  // ---- caption ----
  const priceLine = (w) => {
    if (w.status === 'sold') return ['Sold'];
    const bits = w.price ? [el('span', {}, rupees(w.price)), ...(w.was ? [el('s', {}, rupees(w.was))] : [])] : [];
    if (w.status === 'reserved') bits.push(el('b', {}, `${bits.length ? '  ·  ' : ''}Reserved`));
    return bits;
  };
  const plainPrice = (w) => (w.status === 'sold' ? 'Sold' : [w.price ? rupees(w.price) : '', w.status === 'reserved' ? 'Reserved' : ''].filter(Boolean).join('  ·  '));
  function paint() {
    const i = scene.focus, w = works[i];
    const place = `${i + 1} / ${works.length}`;
    $('capTitle').textContent = titleOf(w);
    $('capMeta').textContent = detailsOf(w) || place;
    $('capPrice').replaceChildren(...priceLine(w));
    $('capNote').textContent = w.note || '';
    scene.sign([titleOf(w), detailsOf(w) || place, plainPrice(w)]);
    const kept = saved.has(w.id);
    $('saveBtn').textContent = kept ? '♥ Saved' : '♡ Save';
    $('saveBtn').setAttribute('aria-pressed', kept);
    $('tellBtn').hidden = w.status === 'sold';
    $('wallBtn').hidden = !(w.w && w.h);
    $('savedOpen').hidden = !saved.size;
    $('savedOpen').textContent = `Saved ${saved.size}`;
  }

  // ---- the room ----
  const hint = $('hint');
  const hush = () => hint.classList.add('gone');
  const scene = createScene($('stage'), works, {
    onFocus: (i, dir, quiet) => { if (!quiet) sound.tick(dir); paint(); if (isSolo) showSolo(); },
    onOpen: () => openSolo(),
    onMove: hush,
  });
  scene.still = calm.matches;
  calm.addEventListener('change', () => { scene.still = calm.matches; });

  function setView(v) {
    body.dataset.view = v;
    scene.setMode(v);
    for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.view === v);
    hint.textContent = VIEWS[v].hint;
  }
  if (views.length > 1) $('views').append(...views.map((v) => el('button', { type: 'button', 'data-view': v, 'aria-pressed': 'false', onclick: () => { setView(v); sound.tick(1); memory.set('view', v); } }, VIEWS[v].label)));
  const size = () => { if ($('stage').clientWidth < 760) body.dataset.small = ''; else delete body.dataset.small; if (isSolo) showSolo(); };
  addEventListener('resize', size); size();

  // ---- one piece alone ----
  const img = $('soloImg');
  function place() {
    const w = works[scene.focus], small = innerWidth < 760, short = innerHeight < 520;
    // on a phone held sideways there is room beside the words, not above them
    const top = short ? 50 : small ? 74 : 92, bottom = short ? 18 : ($('caption').offsetHeight || 90) + (small ? 46 : 56), side = innerWidth * (short ? 0.3 : 0.06);
    const k = Math.min((innerWidth - side * 2) / w.px, Math.max(innerHeight - top - bottom, 160) / w.py);
    const width = w.px * k, height = w.py * k;
    Object.assign(img.style, { width: `${width}px`, height: `${height}px`, left: `${(innerWidth - width) / 2}px`, top: `${top + (innerHeight - top - bottom - height) / 2}px` });
  }
  function showSolo() {
    const w = works[scene.focus];
    if (img.dataset.id !== w.id) {
      img.dataset.id = w.id; img.alt = w.alt; img.src = w.s;
      const big = new Image(); big.src = w.l;
      big.decode().then(() => { if (img.dataset.id === w.id) img.src = w.l; }, () => {});
    }
    $('ask').textContent = 'Inquire';
    place();
  }
  function openSolo() {
    if (isSolo) return;
    const from = scene.rect();
    isSolo = true; hush();
    body.classList.add('solo-open'); $('solo').inert = false; $('solo').setAttribute('aria-hidden', 'false'); $('stage').inert = true;
    $('ask').hidden = false;
    showSolo();
    if (!calm.matches && img.animate) {
      const to = img.getBoundingClientRect();
      img.animate([{ transform: `translate(${from.x + from.width / 2 - to.x - to.width / 2}px, ${from.y + from.height / 2 - to.y - to.height / 2}px) scale(${from.width / to.width}, ${from.height / to.height})` }, { transform: 'none' }], { duration: 460, easing: 'cubic-bezier(.22,.61,.36,1)' });
    }
    $('soloClose').focus({ preventScroll: true });
  }
  function closeSolo() {
    if (!isSolo) return;
    isSolo = false;
    body.classList.remove('solo-open'); $('solo').inert = true; $('solo').setAttribute('aria-hidden', 'true'); $('stage').inert = false;
    outside();
    scene.refocus();
  }
  const outside = () => { $('ask').textContent = innerWidth < 760 ? 'Commission' : 'Commission a piece'; $('ask').hidden = !settings.open; };
  outside(); addEventListener('resize', () => { if (!isSolo) outside(); });
  $('soloClose').addEventListener('click', closeSolo);
  let swipe = null;
  $('solo').addEventListener('pointerdown', (e) => { swipe = { x: e.clientX, y: e.clientY }; });
  $('solo').addEventListener('pointerup', (e) => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y; swipe = null;
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy)) scene.step(dx < 0 ? 1 : -1);
    else if (Math.hypot(dx, dy) < 8 && !e.target.closest('button')) closeSolo();
  });

  addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey) return;
    const on = e.target.closest?.('button, a, input');
    const run = { ArrowRight: () => scene.step(1), ArrowLeft: () => scene.step(-1), Home: scene.first, End: scene.last, Escape: closeSolo }[e.key];
    if (run) { e.preventDefault(); hush(); run(); } else if ((e.key === 'Enter' || e.key === ' ') && !on && !isSolo) { e.preventDefault(); openSolo(); }
  });

  // ---- saving, asking, trying ----
  $('saveBtn').addEventListener('click', () => {
    const { id } = works[scene.focus];
    if (!saved.delete(id)) saved.add(id);
    memory.set('saved', [...saved]); sound.tick(saved.has(id) ? 1 : -1); paint();
  });
  const savedSheet = $('savedSheet'); sheet(savedSheet);
  $('savedOpen').addEventListener('click', () => {
    $('savedList').replaceChildren(...works.filter((w) => saved.has(w.id)).map((w) => el('button', { type: 'button', onclick: () => { savedSheet.close(); scene.go(works.indexOf(w)); openSolo(); } },
      el('img', { src: w.s, alt: w.alt, width: Math.round(148 * w.px / w.py), height: 148 }), el('span', {}, titleOf(w)))));
    savedSheet.showModal();
  });
  const ask = setUpAsk({ settings, connected }), tell = setUpTell({ settings, connected }), tryOn = setUpTryOn();
  $('ask').addEventListener('click', () => ask(isSolo ? works[scene.focus] : null));
  $('tellBtn').addEventListener('click', () => tell(works[scene.focus]));
  $('wallBtn').addEventListener('click', () => tryOn(works[scene.focus]));

  // start a little way in, so there is something on both sides
  scene.begin(Math.min(5, Math.floor(works.length / 2)));
  const last = memory.get('view', null);
  setView(views.includes(last) ? last : views[0]);
  paint();
  requestAnimationFrame(() => body.classList.remove('loading'));
  setTimeout(hush, 9000);
  globalThis.gallery = { scene, setView, openSolo, closeSolo, works };
}

$('bootRetry').addEventListener('click', open);
open();
