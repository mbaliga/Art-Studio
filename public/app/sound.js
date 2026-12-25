// Made in the browser as it plays: a quiet drone, a bell now and then, and a soft wooden
// knock as you move from piece to piece. Off until someone presses the record.
const SCALE = [146.83, 174.61, 196, 220, 261.63, 293.66, 349.23, 392, 440, 523.25, 587.33];

export function setUpSound(button) {
  let ac = null, bus, out, on = false, timer = 0, note = 4;
  if (!(globalThis.AudioContext || globalThis.webkitAudioContext)) { button.hidden = true; return { tick() {} }; }

  function room(seconds, decay) {
    const buffer = ac.createBuffer(2, ac.sampleRate * seconds, ac.sampleRate);
    for (let c = 0; c < 2; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** decay; }
    return Object.assign(ac.createConvolver(), { buffer });
  }
  const gain = (v) => { const g = ac.createGain(); g.gain.value = v; return g; };
  const tone = (type, f) => { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; return o; };
  function begin() {
    ac = new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    out = gain(0.0001); bus = gain(1);
    const low = ac.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 1400;
    const wet = gain(0.6), dry = gain(0.4), hall = room(4.2, 2.6);
    bus.connect(low); low.connect(dry); dry.connect(out); low.connect(hall); hall.connect(wet); wet.connect(out); out.connect(ac.destination);
    for (const [f, level] of [[73.42, 0.05], [110, 0.035], [146.83, 0.022]]) {
      const o = tone('sine', f), g = gain(level), slow = tone('sine', 0.025 + Math.random() * 0.05), depth = gain(level * 0.7);
      slow.connect(depth); depth.connect(g.gain); o.connect(g); g.connect(bus); o.start(); slow.start();
    }
    const next = () => { timer = setTimeout(() => { if (on && ac.state === 'running') ring(SCALE[Math.floor(Math.random() * SCALE.length)], 0.15, 1.2, 7); next(); }, 3400 + Math.random() * 5200); };
    clearTimeout(timer); next();
  }
  function ring(f, level, rise, length, type = 'sine') {
    const t = ac.currentTime, o = tone(type, f), g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(level, t + rise); g.gain.exponentialRampToValueAtTime(0.0004, t + length);
    o.connect(g); g.connect(bus); o.start(t); o.stop(t + length + 0.1);
  }
  function set(v) {
    if (v && !ac) begin();
    on = v; button.setAttribute('aria-pressed', v);
    const t = ac.currentTime;
    if (v) ac.resume();
    out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(Math.max(out.gain.value, 0.0001), t);
    out.gain.exponentialRampToValueAtTime(v ? 0.13 : 0.0001, t + (v ? 2 : 1.2));
    if (!v) setTimeout(() => { if (!on) ac.suspend(); }, 1400);
  }
  button.addEventListener('click', () => set(!on));
  document.addEventListener('visibilitychange', () => { if (ac && on) document.hidden ? ac.suspend() : ac.resume(); });
  return {
    tick(dir) {
      if (!on || !ac || ac.state !== 'running') return;
      note = Math.max(0, Math.min(SCALE.length - 1, note + (dir || 1)));
      if (note === 0 || note === SCALE.length - 1) note = 5;
      ring(SCALE[note], 0.5, 0.004, 0.22, 'triangle');
    },
  };
}
