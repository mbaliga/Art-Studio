// A scale check, not tracked AR: the camera, or a photo of the room, with the picture laid
// over it at a size set by hand and a ruler that says how wide it really is. Offered only
// for a piece whose size has been confirmed. Nothing leaves the device.
import { $, titleOf, sheet, clamp } from './util.js';

export function setUpTryOn() {
  const box = $('tryon'), frame = $('tframe'), video = $('tvid'), plate = $('tbg'), scale = $('tscale');
  let stream = null, work = null, at = { x: 0, y: 0 }, turn = 0;
  const place = () => {
    frame.style.width = `${Math.round(Math.min(innerWidth, 1100) * scale.value / 100)}px`;
    frame.style.transform = `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`;
  };
  function stop() { stream?.getTracks().forEach((t) => t.stop()); stream = null; video.srcObject = null; box.classList.remove('cam'); }
  async function camera() {
    const mine = ++turn;
    $('taskText').textContent = 'Point the camera at the wall, or choose a photo of it.';
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
      if (mine !== turn || !box.open) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s; video.srcObject = s; await video.play(); box.classList.add('cam');
    } catch { if (mine === turn) $('taskText').textContent = 'The camera isn’t available here. A photo of the wall works just as well.'; }
  }
  sheet(box, () => { turn++; stop(); box.classList.remove('pic'); if (plate.src) URL.revokeObjectURL(plate.src); plate.removeAttribute('src'); });
  for (const b of box.querySelectorAll('[data-pick]')) b.addEventListener('click', () => $('tfile').click());
  $('tfile').addEventListener('change', () => {
    const f = $('tfile').files[0]; $('tfile').value = '';
    if (!f) return;
    turn++; stop(); plate.src = URL.createObjectURL(f); box.classList.add('pic');
  });
  scale.addEventListener('input', place);
  addEventListener('resize', () => { if (box.open) place(); });
  let hold = null;
  frame.addEventListener('pointerdown', (e) => { hold = { x: e.clientX - at.x, y: e.clientY - at.y }; frame.setPointerCapture(e.pointerId); });
  frame.addEventListener('pointermove', (e) => { if (hold) { at = { x: clamp(e.clientX - hold.x, -innerWidth / 2, innerWidth / 2), y: clamp(e.clientY - hold.y, -innerHeight / 2, innerHeight / 2) }; place(); } });
  for (const k of ['pointerup', 'pointercancel']) frame.addEventListener(k, () => { hold = null; });
  frame.addEventListener('dragstart', (e) => e.preventDefault());

  return (w) => {
    work = w; at = { x: 0, y: 0 };
    $('tart').src = w.l; $('tart').alt = titleOf(w); $('trule').textContent = `${work.w} cm`;
    place(); box.showModal(); camera();
  };
}
