import { $, el, titleOf, detailsOf, rupees, send, sheet, memory } from './util.js';

const MAX = 6;

// Reference pictures are made smaller here, which also leaves out where they were taken.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = el('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((done, no) => c.toBlob((b) => (b ? done(b) : no(new Error('blob'))), 'image/jpeg', 0.86));
  } finally { URL.revokeObjectURL(url); }
}

const errors = (form, map) => {
  const show = (field, message) => { const box = $(map[field]); if (!box) return false; box.classList.toggle('bad', !!message); const i = box.querySelector('i'); i.textContent = message || ''; const input = box.querySelector('input, textarea'); if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); return true; };
  form.addEventListener('input', (e) => { if (map[e.target.name]) show(e.target.name, ''); });
  return { show, clear: () => Object.keys(map).forEach((f) => show(f, '')), focus: () => form.querySelector('.bad input, .bad textarea, .consent [aria-invalid]')?.focus() };
};

function off(box, button, connected, label) {
  box.hidden = connected;
  box.textContent = 'This form isn’t connected yet. Nothing you type here is sent or kept.';
  button.disabled = !connected;
  button.textContent = connected ? label : 'Not connected yet';
}

export function setUpAsk({ settings, connected }) {
  const box = $('askSheet'), form = $('askForm'), name = settings.artist || 'the studio';
  let work = null, pics = [], slot = null, slots = null, busy = false;
  const say = errors(form, { message: 'f-message', name: 'f-name', phone: 'f-phone', email: 'f-email', consent: 'f-consent' });
  sheet(box, () => { if (!$('askDone').hidden) reset(); });
  off($('askOff'), $('askSend'), connected, 'Send');
  $('how').hidden = !settings.bookings;

  function reset() {
    form.reset(); form.hidden = false; $('askDone').hidden = true; slot = null; $('slots').hidden = true;
    pics.forEach((p) => URL.revokeObjectURL(p.url)); pics = []; draw(); say.clear(); $('askErr').textContent = $('slotErr').textContent = $('codeSays').textContent = '';
  }

  // ---- pictures ----
  function draw() {
    $('picsList').replaceChildren(...pics.map((p, i) => el('button', { type: 'button', 'aria-label': `Remove picture ${i + 1}`, onclick: () => { URL.revokeObjectURL(p.url); pics.splice(i, 1); draw(); } }, el('img', { src: p.url, alt: '' }))));
    $('picsCount').textContent = pics.length ? `${pics.length} of ${MAX}` : `up to ${MAX}`;
    $('picsAdd').disabled = pics.length >= MAX;
  }
  async function take(files) {
    $('picsErr').textContent = '';
    for (const f of files) {
      if (pics.length >= MAX) { $('picsErr').textContent = `Up to ${MAX} pictures can be added.`; break; }
      try { const blob = await shrink(f); pics.push({ blob, url: URL.createObjectURL(blob) }); } catch { $('picsErr').textContent = `${f.name} couldn’t be read as a picture.`; }
      draw();
    }
  }
  $('picsAdd').addEventListener('click', () => $('picsInput').click());
  $('picsInput').addEventListener('change', () => { const f = [...$('picsInput').files]; $('picsInput').value = ''; take(f); });
  box.addEventListener('dragover', (e) => e.preventDefault());
  box.addEventListener('drop', (e) => { e.preventDefault(); take([...e.dataTransfer.files]); });

  // ---- a time to talk ----
  const press = (group, b) => [...group.children].forEach((x) => x.setAttribute('aria-pressed', x === b));
  async function loadSlots() {
    $('days').replaceChildren(); $('times').replaceChildren(); $('zone').textContent = 'Looking up free times'; slot = null;
    const res = await send('api/slots');
    if (!res.ok || !res.data.slots) { $('zone').textContent = res.data.message || 'Free times can’t be shown just now.'; return; }
    slots = res.data;
    if (!slots.slots.length) { $('zone').textContent = 'No free times just now. Please choose a call back.'; return; }
    const day = new Intl.DateTimeFormat('en-IN', { timeZone: slots.tz, weekday: 'short', day: 'numeric', month: 'short' });
    const time = new Intl.DateTimeFormat('en-IN', { timeZone: slots.tz, hour: 'numeric', minute: '2-digit' });
    const zone = new Intl.DateTimeFormat('en-IN', { timeZone: slots.tz, timeZoneName: 'long' }).formatToParts().find((p) => p.type === 'timeZoneName').value;
    const by = Map.groupBy ? Map.groupBy(slots.slots, (s) => day.format(new Date(s))) : slots.slots.reduce((m, s) => { const k = day.format(new Date(s)); return m.set(k, [...(m.get(k) || []), s]); }, new Map());
    const pick = (key, b) => {
      press($('days'), b); slot = null;
      $('times').replaceChildren(...by.get(key).map((s) => el('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => { slot = s; $('slotErr').textContent = ''; press($('times'), e.currentTarget); } }, time.format(new Date(s)))));
    };
    $('days').append(...[...by.keys()].map((k) => el('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => pick(k, e.currentTarget) }, k)));
    pick([...by.keys()][0], $('days').firstChild);
    $('zone').textContent = `${zone}, ${slots.minutes} minutes`;
  }
  for (const r of form.elements.reply) r.addEventListener('change', () => { $('slots').hidden = r.value !== 'slot'; $('slotErr').textContent = ''; if (r.value === 'slot') loadSlots(); });

  // ---- offer code ----
  $('codeTry').addEventListener('click', async () => {
    const code = form.elements.code.value.trim();
    if (!code || !work) return;
    const res = await send('api/code', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ work: work.id, code }) });
    $('codeSays').textContent = res.ok ? `${res.data.label}${res.data.price === null ? '' : `, which makes it ${rupees(res.data.price)}`}. It goes along with your message.` : res.data.message || 'That could not be checked just now.';
  });

  // ---- sending ----
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!connected || busy) return;
    const v = (n) => form.elements[n].value.trim();
    say.clear(); $('askErr').textContent = $('slotErr').textContent = '';
    const wrong = {
      message: v('message').length < 10 && 'A sentence or two is enough.', name: !v('name') && 'Please add your name.',
      phone: v('phone').replace(/\D/g, '').length < 7 && 'Please add a number to call.', email: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('email')) && 'Check the e-mail address.',
      consent: !form.elements.consent.checked && 'Please tick this so the studio can answer.',
    };
    Object.entries(wrong).forEach(([k, m]) => { if (m) say.show(k, m); });
    const wantsSlot = settings.bookings && form.elements.reply.value === 'slot';
    if (wantsSlot && !slot) $('slotErr').textContent = 'Please pick a time.';
    if (Object.values(wrong).some(Boolean)) return say.focus();
    if (wantsSlot && !slot) return undefined;

    const data = new FormData();
    for (const n of ['message', 'name', 'phone', 'email', 'website']) data.set(n, v(n));
    data.set('consent', 'yes'); data.set('reply', wantsSlot ? 'slot' : 'call');
    if (wantsSlot) data.set('slot', slot);
    if (work) { data.set('work', work.id); if (v('code')) data.set('code', v('code')); }
    pics.forEach((p, i) => data.append('images', p.blob, `${i + 1}.jpg`));
    busy = true; $('askSend').disabled = true; $('askSend').textContent = 'Sending';
    const res = await send('api/enquiries', { method: 'POST', body: data });
    busy = false; $('askSend').disabled = false; $('askSend').textContent = 'Send';
    if (res.ok) {
      form.hidden = true; $('askDone').hidden = false;
      $('askDoneLine').textContent = res.data.slot
        ? `${name[0].toUpperCase()}${name.slice(1)} will call you on ${new Intl.DateTimeFormat('en-IN', { timeZone: slots.tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(res.data.slot))}.`
        : 'Your message is with the studio, who will call you back.';
      $('askDone').querySelector('button').focus();
      return undefined;
    }
    const { field, message } = res.data;
    if (field === 'slot') { await loadSlots(); $('slotErr').textContent = message; } else if (field === 'code') { $('offer').open = true; $('codeSays').textContent = message; } else if (!(field && say.show(field, message))) $('askErr').textContent = message || 'That didn’t go through. Please try again.';
    return say.focus();
  });

  return (w) => {
    if (work?.id !== w?.id) { form.elements.code.value = ''; $('codeSays').textContent = ''; }
    work = w;
    $('askThumb').hidden = !w; if (w) $('askThumb').src = w.s;
    $('askTitle').textContent = w ? titleOf(w) : 'Commission a piece';
    $('askLede').textContent = w ? detailsOf(w) || 'Ask about its size, price or anything else.' : settings.note || `Tell ${name} what you have in mind.`;
    $('askQuestion').textContent = w ? 'What would you like to know?' : 'What would you like made? Subject, size, where it will hang';
    $('offer').hidden = !w || !connected || w.status === 'sold';
    box.showModal(); box.scrollTop = 0;
    if (matchMedia('(pointer: fine)').matches) form.elements.message.focus();
  };
}

export function setUpTell({ settings, connected }) {
  const box = $('tellSheet'), form = $('tellForm'), say = errors(form, { email: 't-email', consent: 't-consent' });
  let work = null, busy = false;
  off($('tellOff'), $('tellSend'), connected, 'Leave my address');
  sheet(box, () => { form.hidden = false; $('tellDone').hidden = true; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!connected || busy) return;
    const email = form.elements.email.value.trim();
    say.clear(); $('tellErr').textContent = '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) say.show('email', 'Check the e-mail address.');
    if (!form.elements.consent.checked) say.show('consent', 'Please tick this so the studio can write to you.');
    if (form.querySelector('.bad')) { say.focus(); return; }
    busy = true; $('tellSend').disabled = true;
    const res = await send('api/watch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ work: work.id, email, consent: true, website: form.elements.website.value }) });
    busy = false; $('tellSend').disabled = false;
    if (!res.ok) { if (!(res.data.field && say.show(res.data.field, res.data.message))) $('tellErr').textContent = res.data.message || 'That didn’t go through. Please try again.'; return; }
    memory.set('told', { ...memory.get('told', {}), [work.id]: res.data.token });
    form.hidden = true; $('tellDone').hidden = false; $('tellDone').querySelector('button').focus();
  });
  return async (w) => {
    work = w;
    const token = memory.get('told', {})[w.id];
    $('tellThumb').src = w.s;
    $('tellLede').textContent = `If the price changes or it is about to go, ${settings.artist || 'the studio'} can write to you. This is done by hand, not by a mailing list.`;
    if (connected && token) {
      // this browser already left an address for this piece: pressing again takes it back
      form.hidden = true; $('tellDone').hidden = false;
      const undo = el('button', { type: 'button', class: 'quiet', onclick: async () => {
        const res = await send('api/watch', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
        if (res.ok) { const all = memory.get('told', {}); delete all[w.id]; memory.set('told', all); box.close(); }
      } }, 'Take my address off again');
      $('tellDone').querySelector('.quiet')?.remove(); $('tellDone').append(undo);
    } else $('tellDone').querySelector('.quiet')?.remove();
    box.showModal();
  };
}
