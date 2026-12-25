// Two pages that open on their own, with nothing behind them:
//   dist-preview/gallery.html  the gallery as it will first open; its forms say they aren't connected
//   dist-preview/gallery-all-views.html  the same with all seven views, for choosing which to offer
//   dist-preview/portal.html   the studio on made-up data, marked as demo data
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import worker from '../worker/index.js';
import { VIEWS } from '../worker/settings.js';
import { sql } from './build-seed.mjs';
import { fillDemo } from './demo-data.mjs';
import { makeEnv, signer, accessCerts, root } from '../test/shim.mjs';

const read = (p) => readFileSync(join(root, 'public', p), 'utf8');
const data = (p, type) => `data:${type};base64,${readFileSync(join(root, 'public', p)).toString('base64')}`;
const inScript = (s) => s.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
const styles = (p, fonts) => read(p).replace(new RegExp(`url\\(${fonts.replaceAll('.', '\\.')}([\\w-]+\\.woff2)\\)`, 'g'), (_, f) => `url(${data(`fonts/${f}`, 'font/woff2')})`);

// our own modules only: named exports, one import per line
function bundle(dir, files) {
  return files.map((f) => {
    const names = [];
    const body = read(`${dir}/${f}`)
      .replace(/^import \{([^}]+)\} from '\.\/([\w-]+\.js)';$/gm, (_, list, from) => `const {${list}} = M['${from}'];`)
      .replace(/^export (async function|function|const) ([\w$]+)/gm, (_, kind, name) => { names.push(name); return `${kind} ${name}`; });
    if (/^(import|export) /m.test(body)) throw new Error(`${f}: an import or export this script does not know`);
    return `M['${f}'] = (() => {\n${body}\nreturn { ${names.join(', ')} };\n})();`;
  }).join('\n');
}
function page(html, css, script) {
  return html.replace(/<link rel="(?:preload|modulepreload|icon)"[^>]*>\n/g, '').replace(/<link rel="stylesheet"[^>]*>/, () => `<style>\n${css}</style>`)
    .replace(/<script type="module"[^>]*><\/script>/, '').replace('</body>', () => `<script>\n(() => {\nconst M = {};\n${inScript(script)}\n})();\n</script>\n</body>`);
}
mkdirSync(join(root, 'dist-preview'), { recursive: true });
const write = (name, text) => { writeFileSync(join(root, 'dist-preview', name), text); console.log(`dist-preview/${name}  ${(text.length / 1048576).toFixed(1)} MB`); };

// ---- gallery ----
const snapshot = JSON.parse(read('snapshot.json'));
const large = snapshot.works.map((w) => data(w.l, 'image/webp'));
const gallery = (views) => page(read('index.html').replace(/ <a href="privacy\.html"[^>]*>[^<]*<\/a>/g, ''), styles('gallery.css', 'fonts/'),
  `const I = ${JSON.stringify(large)};\nconst S = ${JSON.stringify({ ...snapshot, settings: { ...snapshot.settings, views } })};\nS.works.forEach((w, i) => { w.l = w.s = I[i]; });\nglobalThis.PREVIEW = S;\n${bundle('app', ['util.js', 'scene.js', 'enquiry.js', 'tryon.js', 'sound.js', 'main.js'])}`);
write('gallery.html', gallery(snapshot.settings.views));
write('gallery-all-views.html', gallery(VIEWS)); // to choose from; the live site offers three at most

// ---- studio: what the real Worker answers for the demo data, plus just enough to press buttons ----
const key = await signer(), env = makeEnv();
accessCerts(() => [key.jwk]);
env.DB.raw.exec(sql); fillDemo(env.DB);
const token = await key.token('owner@example.com'), answers = {};
for (const p of ['/me', '/works', '/settings', '/enquiries', '/interest', '/coupons', '/people', '/log']) {
  answers[p] = await (await worker.fetch(new Request(`https://demo.example/api/studio${p}`, { headers: { 'cf-access-jwt-assertion': token } }), env)).json();
}
const small = Object.fromEntries(answers['/works'].works.map((w) => [w.id, data(w.img_s, 'image/webp')]));
const mock = (A, P) => {
  globalThis.PREVIEW_PICTURE = (w) => P[w.id];
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const lists = { works: 'works', enquiries: 'enquiries', interest: 'interest', coupons: 'coupons', people: 'people' };
  globalThis.PREVIEW_API = async (method, path, body) => {
    if (method === 'GET') return copy(A[path]);
    const [, kind, id, more] = path.split('/'), list = A[`/${kind}`]?.[lists[kind]], item = list?.find((x) => x.id === id);
    if (kind === 'settings') { Object.assign(A['/settings'].settings, copy(body)); return copy(A['/settings']); }
    if (path === '/works/order') { list.sort((a, b) => body.ids.indexOf(a.id) - body.ids.indexOf(b.id)); return {}; }
    if (more === 'suggestion') { item.suggested = null; return { work: copy(item) }; }
    if (more === 'redeem') { item.redeemed = 'now'; return {}; }
    if (item && method === 'PATCH') { Object.assign(item, copy(body)); return { work: copy(item) }; }
    if (item && method === 'DELETE') { list.splice(list.indexOf(item), 1); return {}; }
    throw Object.assign(new Error('This demo can’t add anything new.'), { demo: true });
  };
};
write('portal.html', page(read('studio/index.html'), styles('studio/studio.css', '../fonts/'),
  `(${mock.toString()})(${JSON.stringify(answers)}, ${JSON.stringify(small)});\n${bundle('studio', ['studio.js'])}`));
process.exit(0);
