// The room. One set of canvases, seven ways to hang them.
// `pos` counts pieces, not pixels: 3.5 is halfway between the fourth and the fifth.
import { el, clamp, mix, ease, titleOf } from './util.js';

const RAD = Math.PI / 180;
const DEPTH = 3.6;                 // how deep a stretched canvas is, cm
const STOCK = { area: 4500, tall: 96 }; // used while a piece has no confirmed size: same area for all, true proportions

export const VIEWS = {
  rack: { label: 'Rack', hint: 'Drag to leaf through', floor: true, mirror: true },
  arc: { label: 'Arc', hint: 'Drag to turn', floor: true, mirror: true },
  orbit: { label: 'Orbit', hint: 'Drag to spin the ring', floor: true, mirror: true, loops: true },
  flow: { label: 'Flow', hint: 'Drag to flip through', floor: true, mirror: true },
  drift: { label: 'Drift', hint: 'Scroll or drag to drift on', walk: true },
  corridor: { label: 'Corridor', hint: 'Scroll or drag to walk on', walk: true },
  wall: { label: 'Wall', hint: 'Drag to walk along the wall' },
};

const wobble = (i, salt) => { const x = Math.sin((i + 1) * 127.1 + salt * 311.7) * 43758.5453; return x - Math.floor(x) - 0.5; };

export function createScene(stage, works, { onFocus, onOpen, onMove }) {
  const N = works.length;
  const track = el('div', { class: 'track' });
  const shell = el('div', { class: 'cor-shell', 'aria-hidden': 'true' });
  const lamp = el('div', { class: 'cor-lamp', 'aria-hidden': 'true' });
  const sign = el('div', { class: 'cor-sign', 'aria-hidden': 'true' }, el('b'), el('span'), el('span'));
  const floor = el('div', { class: 'floor', 'aria-hidden': 'true' });
  const cards = el('div', { class: 'scene cards' }, floor, track);
  const wallTrack = el('div', { class: 'track' });
  const hallFloor = el('div', { class: 'hall-floor', 'aria-hidden': 'true' }, el('div', { class: 'spill' }));
  const wall = el('div', { class: 'scene wall' }, hallFloor, wallTrack);
  track.append(shell, lamp, sign);
  stage.append(cards, wall);

  let mode = null, pos = 0, target = 0, focus = 0, frame = 0, last = 0, still = false;
  let W = 0, H = 0, small = false, G = {};

  // ---- the canvases ----
  const picture = (w, cls) => el('img', { class: cls, alt: '', draggable: false, decoding: 'async' });
  const items = works.map((w, i) => {
    const ar = w.px / w.py;
    // a larger piece hangs larger, but gently, so that a very small one can still be seen.
    // Its shape always comes from the photo.
    const real = w.w && w.h, grow = real ? clamp((w.w * w.h) / STOCK.area, 0.02, 40) ** 0.28 : 1;
    const tall = Math.min(Math.sqrt(STOCK.area / ar), STOCK.tall) * grow;
    const label = `${titleOf(w)}. ${w.alt ? `${w.alt}. ` : ''}${i + 1} of ${N}`;
    const it = { i, w, cmH: tall, cmW: tall * ar, front: picture(w), mirror: picture(w, 'mirror'), shade: el('i', { class: 'shade' }), side: el('i', { class: 'side' }), top: el('i', { class: 'top' }), back: el('i', { class: 'back' }) };
    it.node = el('div', { class: 'slab', role: 'button', tabIndex: -1, 'aria-label': label }, it.mirror, it.back, el('div', { class: 'front' }, it.front, it.shade), it.side, it.top);
    track.append(it.node);
    // the same piece, hung on the straight wall
    it.wFront = picture(w); it.wSide = el('i', { class: 'side' });
    it.art = el('div', { class: 'art', role: 'button', tabIndex: -1, 'aria-label': label }, el('div', { class: 'front' }, it.wFront, el('i', { class: 'shade' }), el('i', { class: 'sheen' })), it.wSide);
    it.lampEl = el('div', { class: 'lamp' }, el('i', { class: 'arm' }), el('i', { class: 'hood' }), el('i', { class: 'glow' }));
    it.pool = el('div', { class: 'pool' });
    it.panel = el('div', { class: 'panel' });
    it.bay = el('div', { class: 'bay' }, it.panel, it.pool, it.lampEl, it.art);
    wallTrack.append(it.bay);
    for (const n of [it.node, it.art]) {
      n.style.setProperty('--tone', w.tone);
      n.addEventListener('focus', () => { if (n.matches(':focus-visible')) go(i); });
    }
    return it;
  });
  const wallPaint = el('div', { class: 'wall-paint', 'aria-hidden': 'true' }, el('i', { class: 'rail' }), el('i', { class: 'skirt' }));
  wallTrack.prepend(wallPaint);
  const blanks = Array.from({ length: 8 }, (_, k) => { const p = el('div', { class: 'panel blank' }); wallTrack.append(p); return { p, side: k % 2 ? 1 : -1, n: (k >> 1) + 1 }; });

  const tallest = Math.max(...items.map((t) => t.cmH)), widest = Math.max(...items.map((t) => t.cmW));

  // Small pictures first; the large file only for what is close enough to be looked at.
  function load(it, large) {
    if (!it.small) {
      it.small = true;
      for (const img of [it.front, it.mirror, it.wFront]) img.src = it.w.s;
      it.side.style.backgroundImage = it.top.style.backgroundImage = it.wSide.style.backgroundImage = `url("${it.w.s}")`;
    }
    if (large && !it.large) {
      it.large = true;
      const img = new Image();
      img.src = it.w.l;
      img.decode().then(() => { it.front.src = it.wFront.src = it.w.l; }, () => { it.large = false; });
    }
  }
  function loadNear() {
    const near = [...items].sort((a, b) => gap(a.i, pos) - gap(b.i, pos));
    near.forEach((it, n) => { if (n < 7) load(it, n < 3); });
    clearTimeout(loadNear.rest);
    loadNear.rest = setTimeout(() => near.forEach((it) => load(it, false)), 900);
  }
  const loops = () => VIEWS[mode]?.loops && N > 4;
  const wrap = (d) => (loops() ? d - N * Math.round(d / N) : d);
  const gap = (i, p) => Math.abs(wrap(i - p));

  function size(it, k) {
    const w = Math.round(it.cmW * k), h = Math.round(it.cmH * k), d = Math.max(5, Math.round(DEPTH * k));
    it.pw = w; it.ph = h; it.pd = d;
    const s = it.node.style;
    s.width = `${w}px`; s.height = `${h}px`;
    it.side.style.width = `${d}px`; it.side.style.transform = `rotateY(-90deg) translateX(${-d}px)`; it.side.style.backgroundSize = `${w}px ${h}px`;
    it.top.style.height = `${d}px`; it.top.style.transform = `rotateX(90deg) translateY(${-d}px)`; it.top.style.backgroundSize = `${w}px ${h}px`;
    it.back.style.transform = `translateZ(${-d}px) rotateY(180deg)`;
  }

  // ---- measuring, once per view and window size ----
  function layout() {
    W = stage.clientWidth; H = stage.clientHeight; small = W < 760;
    if (!W || !H) return;
    const short = H < 520;
    const top = short ? 52 : small ? 112 : 104, bottom = short ? 58 : small ? 158 : 132;
    const room = H - top - bottom;
    stage.dataset.small = small;
    if (mode === 'wall') return layoutWall();
    const upright = small ? 1 : clamp((H / W) * 1.15, 1, 1.6);  // a tall tablet can give a piece more of its width
    const fit = (height, width) => Math.min((room * height) / tallest, (W * width * upright) / widest);
    const base = top + room;
    G = { base, mid: top + room / 2, top, room };
    cards.style.perspectiveOrigin = `50% ${Math.round(((top + room * 0.5) / H) * 100)}%`;
    let k;
    if (mode === 'rack') {
      k = fit(0.94, small ? 0.62 : 0.4);
      Object.assign(G, { P: small ? 1000 : 1500, pitch: 25 * k, drag: small ? 95 : 130 });
    } else if (mode === 'arc') {
      k = fit(0.78, small ? 0.6 : 0.26);
      const R = small ? 560 : Math.max(1000, W * 0.84);
      Object.assign(G, { P: small ? 760 : R * 0.82, R, step: (60 * k + (small ? 30 : 34)) / R, drag: 62 * k + 50 });
    } else if (mode === 'orbit') {
      k = fit(0.62, small ? 0.6 : 0.26);
      const ring = Math.max(N, 9);
      const R = Math.max(small ? 330 : 420, (ring * (52 * k + 26)) / (2 * Math.PI));
      Object.assign(G, { P: small ? 1000 : 1500, R, step: (2 * Math.PI) / ring, drag: small ? 130 : 190 });
    } else if (mode === 'flow') {
      k = fit(0.82, small ? 0.6 : 0.3);
      Object.assign(G, { P: small ? 900 : 1300, side: small ? 62 : 58 * k * 0.42, apart: small ? 30 * k * 0.5 : 24 * k, drag: small ? 110 : 150 });
    } else if (mode === 'drift') {
      k = fit(0.80, small ? 0.6 : 0.3);
      Object.assign(G, { P: 1000, deep: small ? 620 : 760, out: small ? W * 0.17 : Math.min(W * 0.19, 330), drag: small ? 170 : 240 });
    } else layoutCorridor(room, top);
    if (mode !== 'corridor') { items.forEach((it) => size(it, k)); G.k = k; }
    // when the width decides the size there is height to spare: lift the row towards the middle
    if (VIEWS[mode].floor) G.base = base - Math.max(0, room - tallest * k * (mode === 'orbit' ? 1.5 : 0.92)) * (mode === 'orbit' ? 0.3 : 0.45);
    if (mode !== 'corridor') track.style.transform = mode === 'orbit' ? `translate3d(0,${Math.round(-G.R * Math.sin(9 * RAD))}px,0) rotateX(-9deg)` : '';
    track.style.transformOrigin = mode === 'corridor' ? '0 0' : `50% ${G.base}px ${mode === 'orbit' ? -G.R : 0}px`;
    cards.style.perspective = `${Math.round(G.P)}px`;
    floor.style.top = `${Math.round(G.base)}px`;
    render();
  }

  // A hall that bends to the left, seen from inside it. The picture hangs on the near wall;
  // that wall then curves out of sight, so whatever comes next is really round the bend, and
  // the far wall swings across to face you. The camera stands still and the ring turns.
  const HALL = { near: 1400, far: 2260, eye: 1960, seg: 6, at: 15, step: 37 };
  function layoutCorridor(room, top) {
    const P = small ? 760 : Math.max(900, W * 0.7);
    const a = HALL.at * RAD;
    const ax = HALL.near * Math.cos(a) - HALL.eye, az = HALL.near * Math.sin(a);
    const away = Math.hypot(ax, az), toArt = Math.atan2(-ax, az);
    const yaw = toArt - Math.atan((small ? 0.05 : 0.2) * W / P);
    const k = Math.min((room * (small ? 0.66 : 0.85)) / tallest, (W * (small ? 0.66 : 0.34)) / widest / 0.72) * (away * Math.cos(toArt - yaw)) / P;
    items.forEach((it) => size(it, k));
    const mid = top + room * 0.5;
    const high = Math.max(tallest * k * 1.62, 620);
    Object.assign(G, { P, yaw, k, mid, up: mid - high * 0.52, down: mid + high * 0.48, drag: small ? 190 : 320, base: top + room });
    cards.style.perspectiveOrigin = `50% ${((mid / H) * 100).toFixed(2)}%`;
    G.view = `translate3d(${W / 2}px,0,${P}px) rotateY(${(-yaw / RAD).toFixed(3)}deg) translate3d(${-HALL.eye}px,0,0)`;
    track.style.transform = G.view;
    if (!shell.childElementCount) {
      const make = (which, from, to, cls = 'cor-seg') => { for (let s = from; s < to; s += HALL.seg) shell.append(Object.assign(el('div', { class: `${cls} ${which}` }, el('i')), { a: s, which })); };
      make('near', -18, 54); make('far', -12, 108); make('down', -12, 108, 'cor-tile'); make('up', -12, 108, 'cor-tile');
    }
    // nothing that reaches behind the eye is drawn: it could not be seen anyway
    const depth = (r, deg) => (HALL.eye - r * Math.cos(deg * RAD)) * Math.sin(yaw) + r * Math.sin(deg * RAD) * Math.cos(yaw);
    for (const s of shell.children) {
      const middle = s.a + HALL.seg / 2, m = middle * RAD, flat = s.which === 'down' || s.which === 'up';
      const r = s.which === 'near' ? HALL.near : HALL.far, wide = 2 * r * Math.tan((HALL.seg / 2) * RAD) + 1.5;
      s.hidden = Math.min(depth(HALL.far, s.a - HALL.seg), depth(flat || s.which === 'near' ? HALL.near : HALL.far, s.a - HALL.seg)) < 40 && s.which !== 'near';
      if (flat) {
        // a slice of the ring: narrower at the near wall than at the far one
        const across = HALL.far - HALL.near + 4, inner = (HALL.near / HALL.far) * 100 / 2;
        s.style.width = `${across}px`; s.style.height = `${wide}px`; s.style.left = `${-across / 2}px`; s.style.top = `${-wide / 2}px`;
        s.style.clipPath = `polygon(0 ${50 - inner}%, 100% 0, 100% 100%, 0 ${50 + inner}%)`;
        const c = (HALL.far + HALL.near) / 2;
        s.style.transform = `translate3d(${(c * Math.cos(m)).toFixed(1)}px,${s.which === 'down' ? G.down : G.up}px,${(-c * Math.sin(m)).toFixed(1)}px) rotateY(${middle}deg) rotateX(90deg)`;
        continue;
      }
      s.style.width = `${wide}px`; s.style.height = `${G.down - G.up}px`; s.style.left = `${-wide / 2}px`; s.style.top = `${G.up}px`;
      s.style.transform = `translate3d(${(r * Math.cos(m)).toFixed(1)}px,0,${(-r * Math.sin(m)).toFixed(1)}px) rotateY(${s.which === 'near' ? 90 + middle : middle - 90}deg)`;
    }
    // the pool of light on the near wall, and the title painted on the far one
    const lw = widest * k * 3.4, lh = high;
    lamp.style.width = `${lw}px`; lamp.style.height = `${lh}px`; lamp.style.left = `${-lw / 2}px`; lamp.style.top = `${G.up}px`;
    lamp.style.transform = `translate3d(${((HALL.near + 2) * Math.cos(a)).toFixed(1)}px,0,${(-(HALL.near + 2) * Math.sin(a)).toFixed(1)}px) rotateY(${90 + HALL.at}deg)`;
    const look = yaw - Math.atan(0.215 * W / P);            // where across the window the title should sit
    const dir = [-Math.sin(look), Math.cos(look)];
    const b = HALL.eye * dir[0], t = -b + Math.sqrt(b * b + (HALL.far - 60) ** 2 - HALL.eye ** 2);
    const sa = Math.atan2(t * dir[1], HALL.eye + t * dir[0]);
    G.signScale = t * Math.cos(yaw - look) / P;
    const sw = 900;
    sign.style.width = `${sw}px`; sign.style.left = `${-sw / 2}px`;
    sign.style.transform = `translate3d(${((HALL.far - 60) * Math.cos(sa)).toFixed(1)}px,0,${(-(HALL.far - 60) * Math.sin(sa)).toFixed(1)}px) rotateY(${(sa / RAD - 90).toFixed(2)}deg)`;
    sign.hidden = small;
    fitSign();
  }

  // A long title is set smaller, and the words stay centred on the wall whatever their number.
  function fitSign() {
    if (mode !== 'corridor' || sign.hidden || !G.signScale) return;
    const long = Math.min(1, Math.max(0.4, Math.sqrt(11 / Math.max(sign.children[0].textContent.length, 1))));
    sign.style.fontSize = `${(W * 0.044 * G.signScale * long).toFixed(1)}px`;
    for (const s of [sign.children[1], sign.children[2]]) s.style.fontSize = `${(0.32 / long).toFixed(3)}em`;
    sign.style.top = `${Math.round(G.mid - sign.offsetHeight / 2)}px`;
  }

  // A straight wall in dim light, with a lamp over the piece you are at.
  function layoutWall() {
    const top = small ? 104 : 92, bottom = small ? 172 : 136;
    const skirtY = H - bottom + (small ? 26 : 18);         // where wall meets floor
    const room = skirtY - top;
    const k = Math.min((room * (small ? 0.56 : 0.64)) / tallest, (W * (small ? 0.6 : 0.3)) / widest);
    const mid = top + room * 0.5;
    const P = small ? 900 : 1200;
    wall.style.perspective = `${P}px`; wall.style.perspectiveOrigin = `50% ${((mid / H) * 100).toFixed(2)}%`;
    const air = small ? 74 : 150;
    let x = 0;
    for (const it of items) {
      const w = Math.round(it.cmW * k), h = Math.round(it.cmH * k), d = Math.max(5, Math.round(DEPTH * k));
      const bay = Math.max(w + air * 2, small ? 250 : 380);
      it.wx = x + bay / 2; it.bayW = bay; x += bay;
      const b = it.bay.style; b.left = `${it.wx}px`; b.top = `${mid}px`;
      const a = it.art.style; a.width = `${w}px`; a.height = `${h}px`; a.left = `${-w / 2}px`; a.top = `${-h / 2}px`; a.transform = `translateZ(${d}px)`;
      it.wSide.style.width = `${d}px`; it.wSide.style.transform = `rotateY(-90deg) translateX(${-d}px)`; it.wSide.style.backgroundSize = `${w}px ${h}px`;
      const lw = clamp(w * 0.5, 54, 150), ly = -h / 2 - Math.max(26, room * 0.05);
      it.lampEl.style.width = `${lw}px`; it.lampEl.style.left = `${-lw / 2}px`; it.lampEl.style.top = `${ly}px`;
      it.lampEl.style.setProperty('--out', `${Math.round(18 * k * 0.5 + 16)}px`);
      const pw = w * 0.5 + bay * 0.5, ph = h * 1.5 + 160;
      it.pool.style.width = `${pw * 1.6}px`; it.pool.style.height = `${ph}px`; it.pool.style.left = `${-pw * 0.8}px`; it.pool.style.top = `${ly - 60}px`;
      const pn = it.panel.style; pn.width = `${bay - (small ? 36 : 56)}px`; pn.left = `${-(bay - (small ? 36 : 56)) / 2}px`; pn.top = `${-room * 0.44}px`; pn.height = `${room * 0.84}px`;
    }
    const step = small ? 260 : 420;
    blanks.forEach((b) => {
      const s = b.p.style; s.width = `${step - 56}px`; s.height = `${room * 0.84}px`; s.top = `${mid - room * 0.44}px`;
      s.left = `${b.side < 0 ? -b.n * step + 28 : x + (b.n - 1) * step + 28}px`;
    });
    // one plane of wall that runs well past both ends
    const p = wallPaint.style, over = W * 2 + 800;
    p.left = `${-over}px`; p.width = `${x + over * 2}px`; p.top = `${-H * 0.3}px`; p.height = `${skirtY + H * 0.3}px`;
    wallPaint.style.setProperty('--rail', `${H * 0.3 + Math.max(top - room * 0.03, 40)}px`);
    hallFloor.style.top = `${skirtY}px`; hallFloor.style.height = `${Math.round(P * 0.62)}px`;
    G = { drag: 0, spill: hallFloor.firstChild };
    render();
  }

  // ---- where each canvas is for the current `pos` ----
  const put = (it, x, base, z, ry, dim, o = 1, rz = 0) => {
    const s = it.node.style;
    if (o <= 0.01) { s.visibility = 'hidden'; return; }
    s.visibility = '';
    s.transform = `translate3d(${(W / 2 + x - it.pw / 2).toFixed(2)}px,${(base - it.ph).toFixed(2)}px,${z.toFixed(2)}px) rotateY(${ry.toFixed(3)}deg)${rz ? ` rotateZ(${rz.toFixed(2)}deg)` : ''}`;
    s.opacity = o.toFixed(3);
    it.shade.style.opacity = dim.toFixed(3);
  };
  const widthAt = (p) => { const a = clamp(Math.floor(p), 0, N - 1), b = Math.min(a + 1, N - 1); return mix(items[a].pw, items[b].pw, clamp(p - a, 0, 1)); };
  const fade = (v, from, to) => clamp((to - v) / (to - from), 0, 1);

  const PLACE = {
    rack(it, d) {
      const t = ease(clamp(1 - Math.abs(d), 0, 1)), s = clamp(d, -1, 1);
      const room = Math.max(widthAt(clamp(pos, 0, N - 1)) * 0.5 + 18 * G.k - G.pitch, 8);
      put(it, (d * G.pitch + s * room) * (d > 0 ? 0.86 : 1), G.base - t * 4, t * 70 - Math.abs(d) * 0.6, mix(63 + wobble(it.i, 1) * 3, 13, t), mix(0.5, 0, t),
        fade(Math.abs(d * G.pitch), W * 0.62, W * 0.82), (1 - t) * wobble(it.i, 2) * 1.3);
    },
    arc(it, d) {
      const a = d * G.step;
      put(it, G.R * Math.sin(a), G.base, G.R * (1 - Math.cos(a)) + ease(clamp(1 - Math.abs(d), 0, 1)) * 90, -a / RAD, clamp(Math.abs(d) * 0.46, 0, 0.56), fade(Math.abs(a), 1.05, 1.3));
    },
    orbit(it, d) {
      const a = d * G.step, back = (1 - Math.cos(a)) / 2;
      put(it, G.R * Math.sin(a), G.base, -G.R * (1 - Math.cos(a)), a / RAD, clamp(Math.abs(d) * 0.3, 0, 0.28) + back * 0.42, 1);
      it.back.style.opacity = (1 - back * 0.55).toFixed(2);
    },
    flow(it, d) {
      const t = clamp(Math.abs(d), 0, 1), s = Math.sign(d), e = ease(t);
      const half = widthAt(clamp(pos, 0, N - 1)) / 2;
      put(it, s * (t * (half + G.side) + Math.max(0, Math.abs(d) - 1) * G.apart), G.base, mix(90, -150, e) - Math.max(0, Math.abs(d) - 1) * 14, -s * 60 * e, e * 0.5, fade(Math.abs(d), 6, 8));
    },
    drift(it, d) {
      const side = it.i % 2 ? 1 : -1;
      const lane = (i) => (i % 2 ? 1 : -1) * G.out;
      const a = clamp(Math.floor(pos), 0, N - 1), cam = mix(lane(a), lane(Math.min(a + 1, N - 1)), ease(clamp(pos - a, 0, 1))) * (small ? 0.9 : 0.55);
      const z = -d * G.deep;
      const spread = d > 0 ? 1 + (d * G.deep * 1.5) / G.P : 1 - d * 0.7;
      put(it, side * G.out * spread - cam, G.mid + it.ph / 2 + wobble(it.i, 5) * G.room * (0.14 + clamp(d, 0, 5) * 0.2), z, -side * 9, clamp(d * 0.24, 0, 0.72), z > 0 ? 1 - ease(clamp(z / 330, 0, 1)) : fade(d, 4.2, 6.2));
    },
    corridor(it, d) {
      const a = HALL.at + d * HALL.step, m = a * RAD, r = HALL.near + it.pd + 1;
      const s = it.node.style;
      if (a < -26 || a > 62) { s.visibility = 'hidden'; return; }
      s.visibility = ''; s.opacity = '1';
      s.transform = `translate3d(${(r * Math.cos(m) - it.pw / 2).toFixed(1)}px,${(G.mid - it.ph / 2).toFixed(1)}px,${(-r * Math.sin(m)).toFixed(1)}px) rotateY(${(90 + a).toFixed(3)}deg)`;
      it.shade.style.opacity = clamp(Math.abs(d) * 1.5, 0, 0.8).toFixed(3);
    },
  };

  function render() {
    if (!mode || !W) return;
    if (mode === 'wall') {
      const p = clamp(pos, 0, N - 1), a = Math.floor(p), b = Math.min(a + 1, N - 1);
      const x = mix(items[a].wx, items[b].wx, p - a) + (pos - p) * 90;
      wallTrack.style.transform = `translate3d(${(W / 2 - x).toFixed(1)}px,0,0)`;
      for (const it of items) {
        it.bay.style.visibility = Math.abs(it.wx - x) > W / 2 + it.bayW ? 'hidden' : '';
        it.bay.classList.toggle('lit', it.i === focus);
      }
      G.drag = items[focus].bayW;
      G.spill.style.transform = `translateX(${(items[focus].wx - x).toFixed(1)}px)`;
      return;
    }
    for (const it of items) PLACE[mode](it, wrap(it.i - pos));
    if (mode === 'corridor') {
      const turned = pos * HALL.step, off = ((turned % HALL.seg) + HALL.seg) % HALL.seg;
      shell.style.transform = `rotateY(${(-off).toFixed(3)}deg)`;
      for (const s of shell.children) if (s.which) {
        const at = s.a + HALL.seg / 2 - off;
        s.firstChild.style.opacity = (s.which === 'near' ? clamp(0.1 + Math.abs(at - HALL.at) / 40, 0, 0.92) : s.which === 'far' ? clamp(Math.abs(at - 52) / 80 + 0.1, 0, 0.9) : clamp(Math.abs(at - 24) / 76 + 0.2, 0, 0.94)).toFixed(3);
      }
      const settled = 1 - clamp(Math.abs(pos - focus) * 3.2, 0, 1);
      lamp.style.opacity = settled.toFixed(3); sign.style.opacity = ease(settled).toFixed(3);
    }
  }

  // ---- moving ----
  const index = (t) => (loops() ? ((Math.round(t) % N) + N) % N : clamp(Math.round(t), 0, N - 1));
  function settleOn(t, quiet) {
    const next = index(t);
    if (next === focus && !quiet) return;
    const dir = Math.sign(wrap(next - focus));
    focus = next;
    items.forEach((it) => { it.node.tabIndex = it.art.tabIndex = it.i === focus ? 0 : -1; it.node.classList.toggle('is-focus', it.i === focus); });
    loadNear();
    onFocus(focus, dir, quiet);
  }
  function tick(now) {
    const d = target - pos, dt = last && now ? Math.min((now - last) / 1000, 0.2) : 1 / 60;
    last = now || 0;
    if (still || Math.abs(d) < 0.0008) { pos = target; frame = 0; last = 0; if (loops()) { pos = target = index(target); } render(); return; }
    pos += d * (1 - Math.exp(-7.6 * dt)); // by the clock, so every screen moves at the same pace
    render();
    frame = requestAnimationFrame(tick);
  }
  const start = () => { if (still) tick(); else if (!frame) frame = requestAnimationFrame(tick); };
  const limit = (t) => (loops() ? t : clamp(t, -0.35, N - 0.65));
  function go(i, quiet) {
    let t = loops() ? pos + wrap(i - pos) : clamp(i, 0, N - 1);
    if (loops() && !Number.isInteger(t)) t = Math.round(t);
    target = t; settleOn(t, quiet); start();
  }
  const step = (n) => go(loops() ? Math.round(target) + n : focus + n);

  function setMode(m) {
    mode = m;
    cards.hidden = m === 'wall'; wall.hidden = m !== 'wall';
    cards.dataset.view = m;
    cards.classList.toggle('has-floor', !!VIEWS[m].floor); cards.classList.toggle('has-mirror', !!VIEWS[m].mirror);
    shell.hidden = lamp.hidden = m !== 'corridor'; if (m !== 'corridor') sign.hidden = true;
    shell.style.transform = '';
    cancelAnimationFrame(frame); frame = last = 0; pos = target = focus;
    layout(); loadNear();
  }

  // ---- hands ----
  let rest = 0;
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const by = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 32 : 1);
    target = limit(target + clamp(by, -160, 160) / Math.max(G.drag, 140) * 0.9);
    settleOn(target); start(); onMove();
    clearTimeout(rest); rest = setTimeout(() => go(index(target)), 150);
  }, { passive: false });

  let hold = null;
  const pieceAt = (t) => { const n = t.closest?.('.slab, .art'); return n ? items.findIndex((it) => it.node === n || it.art === n) : -1; };
  stage.addEventListener('pointerdown', (e) => {
    if (e.button || hold) return;
    hold = { id: e.pointerId, x: e.clientX, y: e.clientY, from: target, on: pieceAt(e.target), at: focus, moved: false, trail: [] };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!hold || e.pointerId !== hold.id) return;
    const dx = e.clientX - hold.x, dy = e.clientY - hold.y;
    const by = VIEWS[mode].walk && Math.abs(dy) > Math.abs(dx) ? dy : dx;
    if (!hold.moved && Math.hypot(dx, dy) < 7) return;
    if (!hold.moved) { hold.moved = true; stage.setPointerCapture(e.pointerId); stage.classList.add('dragging'); onMove(); }
    hold.trail.push([e.timeStamp, by]); if (hold.trail.length > 6) hold.trail.shift();
    target = limit(hold.from - by / G.drag);
    if (!still) { pos = target; if (!frame) render(); }
    settleOn(target);
    if (still) start();
  });
  const release = (e) => {
    if (!hold || e.pointerId !== hold.id) return;
    const h = hold; hold = null; stage.classList.remove('dragging');
    if (h.moved) {
      const [a, b] = [h.trail[0], h.trail.at(-1)];
      const speed = a && b && b[0] > a[0] && e.timeStamp - b[0] < 80 ? (b[1] - a[1]) / (b[0] - a[0]) : 0;
      go(loops() ? Math.round(target - (speed * 160) / G.drag) : index(target - (speed * 160) / G.drag));
    } else if (e.type === 'pointerup' && h.on >= 0) { if (h.on === h.at) onOpen(focus); else go(h.on); }
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('dragstart', (e) => e.preventDefault());
  new ResizeObserver(() => layout()).observe(stage);

  return {
    setMode, go, step, first: () => go(0), last: () => go(N - 1),
    get focus() { return focus; },
    set still(v) { still = v; },
    sign: (lines) => { lines.forEach((t, n) => { sign.children[n].textContent = t; }); fitSign(); },
    // the picture as it is on screen now, so that opening it can start from there
    rect: () => (mode === 'wall' ? items[focus].wFront : items[focus].front).getBoundingClientRect(),
    refocus: () => (mode === 'wall' ? items[focus].art : items[focus].node).focus({ preventScroll: true }),
    begin: (i) => { focus = -1; pos = target = i; settleOn(i, true); },
  };
}
