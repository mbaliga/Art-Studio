// Walks the gallery and the studio in Chrome and Firefox, on a wide and a narrow window.
//   node smoke/browsers.mjs [chrome] [firefox]
// Needs the browser and its driver (chromedriver, geckodriver); GitHub's machines have both.
// It talks to the drivers directly, so nothing is installed. The data is made up and lives in memory.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { root } from '../test/shim.mjs';

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ['chrome', 'firefox'];
const site = 'http://localhost:8791', ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, tries = 80) => { for (let i = 0; i < tries; i++) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await sleep(150); } throw new Error(`Waited in vain: ${what}`); };
const at = (dir, name) => (dir ? join(dir, name) : name);
const drivers = {
  chrome: { port: 9515, run: [at(process.env.CHROMEWEBDRIVER, 'chromedriver'), ['--port=9515']],
    want: { browserName: 'chrome', 'goog:chromeOptions': { args: ['--headless=new', '--no-sandbox'] }, 'goog:loggingPrefs': { browser: 'ALL' } } },
  firefox: { port: 4444, run: [at(process.env.GECKOWEBDRIVER, 'geckodriver'), ['--port', '4444']],
    want: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'] } } },
};

const dev = spawn(process.execPath, [join(root, 'scripts/dev.mjs'), '--demo', '--port', '8791'], { stdio: ['ignore', 'ignore', 'inherit'] });
try {
  await until('the site', async () => (await fetch(`${site}/api/gallery`)).ok);
  for (const name of wanted) await walk(name, drivers[name]);
} finally { dev.kill(); }

async function walk(name, { port, run, want }) {
  const driver = spawn(...run, { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  let session = '';
  const call = async (method, path, body) => {
    const r = await fetch(base + session + path, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const { value } = await r.json();
    if (value?.error) throw new Error(`${name}: ${value.error}: ${value.message}`);
    return value;
  };
  try {
    await until(`${name}'s driver`, async () => (await call('GET', '/status')).ready);
    session = `/session/${(await call('POST', '/session', { capabilities: { alwaysMatch: want } })).sessionId}`;
    const js = (code, ...args) => call('POST', '/execute/sync', { script: code, args });
    const open = (path) => call('POST', '/url', { url: site + path });
    const find = async (css) => (await call('POST', '/element', { using: 'css selector', value: css }))[ELEMENT];
    const click = async (css) => call('POST', `/element/${await find(css)}/click`, {});
    const type = async (css, text) => call('POST', `/element/${await find(css)}/value`, { text });
    const press = (key) => call('POST', '/actions', { actions: [{ type: 'key', id: 'keys', actions: [{ type: 'keyDown', value: key }, { type: 'keyUp', value: key }] }] });
    const RIGHT = '\uE014', ENTER = '\uE007', ESCAPE = '\uE00C';

    for (const [width, height] of [[1280, 800], [500, 860]]) {
      await call('POST', '/window/rect', { width, height });
      await open('/');
      await until('the gallery', () => js('return !!globalThis.gallery && !document.body.classList.contains("loading")'));
      assert.equal(await js('return gallery.works.length'), 17);
      for (const view of ['rack', 'arc', 'orbit', 'flow', 'drift', 'corridor', 'wall']) {
        await js('gallery.setView(arguments[0]); gallery.scene.first()', view);
        await sleep(700);
        await press(RIGHT);
        const where = `${name}, ${view}, ${width} wide`;
        await until(`the arrow key (${where})`, () => js('return gallery.scene.focus === 1'));
        await sleep(900);
        const r = await js(`const r = gallery.scene.rect();
          return { x: r.x, y: r.y, w: r.width, h: r.height, iw: innerWidth, ih: innerHeight, wide: document.documentElement.scrollWidth, title: document.getElementById('capTitle').textContent }`);
        assert.ok(r.w > 60 && r.h > 60, `${where}: the piece in front is ${Math.round(r.w)} by ${Math.round(r.h)}`);
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        assert.ok(cx > 0 && cx < r.iw && cy > 0 && cy < r.ih, `${where}: the piece in front is out of sight`);
        assert.ok(r.wide <= r.iw, `${where}: the page is wider than the window`);
        assert.equal(r.title, 'Untitled', where);
        await press(ENTER);
        await until(`the piece alone (${where})`, () => js(`const i = document.getElementById('soloImg'); return document.body.classList.contains('solo-open') && i.complete && i.naturalWidth > 0`));
        await press(ESCAPE);
        await until(`the way back (${where})`, () => js('return !document.body.classList.contains("solo-open")'));
      }
      console.log(`ok  ${name}: seven views at ${width} wide`);
    }

    // a question about a piece reaches the studio
    await js('gallery.openSolo()');
    await sleep(700);
    await click('#ask');
    await type('#askForm [name=message]', 'How large is it?');
    await type('#askForm [name=name]', `Visitor in ${name}`);
    await type('#askForm [name=phone]', '+91 00000 00000');
    await type('#askForm [name=email]', 'visitor@example.com');
    await click('#f-consent input');
    await click('#askSend');
    await until('the thank-you', () => js('return !document.getElementById("askDone").hidden'))
      .catch(async (e) => { throw new Error(`${e.message}. The form says: ${await js('return document.getElementById("askSheet").innerText')}`); });
    await open('/studio/');
    await until('the studio', () => js('return document.querySelectorAll("#nav a").length === 4'));
    for (const [page, text] of [['works', 'Untitled'], ['enquiries', `Visitor in ${name}`], ['offers', ''], ['site', '']]) {
      await js('location.hash = arguments[0]', page);
      await until(`${page} in the studio`, () => js('return !!document.querySelector(`#nav [href="#${arguments[0]}"][aria-current]`) && document.getElementById("main").innerText.length > 40 && document.getElementById("main").innerText.includes(arguments[1])', page, text));
      assert.ok(await js('return document.documentElement.scrollWidth <= innerWidth'), `${name}: ${page} is wider than the window`);
    }
    console.log(`ok  ${name}: a question sent, and read in the studio`);

    if (name === 'chrome') {
      const bad = (await call('POST', '/se/log', { type: 'browser' })).filter((l) => l.level === 'SEVERE').map((l) => l.message);
      assert.deepEqual(bad, [], 'errors in the console');
      console.log('ok  chrome: no errors in the console');
    }
  } finally {
    if (session) await call('DELETE', '').catch(() => {});
    driver.kill();
  }
}
