// Material contracts, contrast arithmetic and screenshot orchestration; no Electron or real profile.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
function styles() {
  const base = read('shell/materials/base.css'), smoked = read('shell/materials/smoked.css');
  for (const [css, scope] of [[base, ':root:is([data-dot-material="smoked"],[data-dot-material="instrument"],[data-dot-material="ink"],[data-dot-material="phosphor"])'], [smoked, ':root[data-dot-material="smoked"]']]) {
    for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      assert.ok(selectors.trim().startsWith(scope), 'every material rule is scoped: ' + selectors);
      for (const [, token] of body.matchAll(/(--[\w-]+)\s*:/g)) assert.match(token, /^--(?:m-|r-)/, 'never redefine a theme token');
      if (!selectors.includes('::')) assert.ok(!/(?:^|;)\s*(?:height|width|min-width|max-width|min-height|max-height|position|inset|top|left|right|bottom|padding(?:-[\w-]+)?|margin(?:-[\w-]+)?|display|gap|font(?:-[\w-]+)?|line-height|letter-spacing|--bar-h)\s*:/.test(body), 'material styling cannot move content');
      assert.ok(!/(?:border(?:-color)?|box-shadow)\s*:[^;]*(?:inset[^;]*)?var\(--accent\)/.test(body) || /0 0 8px var\(--accent\)/.test(body), 'no solid accent frame');
      if (selectors.includes('::') && body.includes("content: ''")) assert.ok(body.includes('pointer-events: none'), 'decorative pseudo-elements ignore input');
    }
  }
  assert.ok(smoked.includes('@media (prefers-reduced-transparency: reduce)'));
  assert.ok(!/backdrop-filter|@keyframes|animation\s*:/.test(smoked), 'blur and opening motion belong to later phases');
  const tokens = JSON.parse(read('plugin-starters/dot-smoked/tokens.json'));
  const rgb = hex => hex.slice(1).match(/../g).map(n => parseInt(n, 16));
  const mix = (a, b, k) => a.map((n, i) => n * k + b[i] * (1 - k));
  const luminance = rgb => rgb.map(n => { const s = n / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }).reduce((v, s, i) => v + s * [.2126, .7152, .0722][i], 0);
  const ratio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const bg = rgb(tokens.bg), fg = rgb(tokens.fg), quiet = mix(fg, bg, .8);
  // Read opacity from production CSS, including reduced transparency's solid fills.
  const opacity = name => Number(smoked.match(new RegExp('--m-' + name + ': color-mix\\(in srgb, var\\(--bg\\) (\\d+)%'))[1]) / 100;
  let worst = Infinity;
  for (const page of [[255,255,255], [0,0,0]]) for (const alpha of [opacity('pop'), opacity('card'), 1]) {
    const surface = mix(bg, page, alpha);
    for (const fill of [surface, mix(fg, surface, .07), mix(fg, surface, .1)]) for (const text of [fg, rgb(tokens.soft), quiet]) {
      const contrast = ratio(text, fill); worst = Math.min(worst, contrast); assert.ok(contrast >= 4.5, 'material text contrast ' + contrast);
    }
  }
  assert.ok(ratio(bg, rgb(tokens.accent)) >= 4.5, 'lead button text');
  return worst;
}
async function shots(fail = false) {
  const profile = { id: 'fixture' }, captures = [], patches = [], waits = [], urls = new Map();
  let active = 0, height = 81, material = 'classic', materialPolls = 0, closed = false, serverClosed = false;
  const debugger0 = { isAttached: () => false, attach() {}, sendCommand: async () => {} };
  const wc = { isDestroyed: () => false, isLoading: () => false, debugger: debugger0,
    executeJavaScript: async script => {
      if (script.includes("getElementById('blocked').click()")) height = 800;
      if (script.includes('dataset.dotMaterial')) { materialPolls++; if (materialPolls < 3) return false; return material === 'smoked'; }
      if (script.includes("['menu','suggest','agent'")) return false;
      return true;
    }, send: (channel, data) => { if (channel === 'ui:focus' || channel === 'agent:confirm' && !data.settled) height = 800; },
    sendInputEvent: () => { height = 81; }, insertText: async () => { height = 800; } };
  const tabs = { create: ({ url }) => { urls.set(++active, url); return active; }, wcOf: id => ({ ...wc, getURL: () => urls.get(id) }), activate: id => { active = id; }, viewOf: () => ({ getBounds: () => ({ width: 1280, height: 719 }) }) };
  const owner = { profile, shellReady: Promise.resolve(), tabs, win: { setContentSize: (w, h) => assert.deepEqual([w, h], [1280, 800]), emit() {}, isDestroyed: () => false, close: () => { closed = true; } }, shellView: { webContents: wc, getBounds: () => ({ width: 1280, height }) } };
  const plugins = { data: { theme: 'dot-dark', layout: {} }, configure: patch => { patches.push(patch); if (patch.theme) material = patch.theme === 'dot-smoked' ? 'smoked' : 'classic'; } };
  const server = { listen: (_port, host, cb) => { assert.equal(host, '127.0.0.1'); cb(); }, address: () => ({ port: 1234 }), close: cb => { serverClosed = true; cb(); } };
  const module0 = { exports: {} }, modules = { 'node:http': { createServer: () => server }, '../plugins': { of: () => plugins }, '../settings-store': { of: () => ({ get: () => ({ enabled: false }), set() {} }) }, '../main': { newWindow: (_p, init) => { init(tabs); return { ok: true }; } }, '../profiles': { windowOf: () => owner } };
  vm.runInNewContext(read('test/shotMaterials.js'), { module: module0, require: name => modules[name] });
  const run = () => module0.exports({ p: '1280-', profile, until: async (name, fn) => { waits.push(name); for (let i = 0; i < 10; i++) if (await fn()) return; throw Error('readiness failed: ' + name); }, fit: async () => {}, unfit: async () => {}, sleep: async () => {}, settle: 0,
    shoot: async (name, _extras, options) => { assert.equal(options.on, owner); captures.push(name); if (fail && captures.length === 3) throw Error('capture failed'); } });
  if (fail) await assert.rejects(run(), /capture failed/); else {
    await run(); assert.equal(captures.length, 12); assert.equal(new Set(captures).size, 12);
    for (const page of ['white','dark']) for (const [i, what] of ['bar','menu','suggest','confirm','shield','tabs'].entries()) assert.ok(captures.includes(`1280-materials-smoked-${i + 1}-${what}-${page}`));
    assert.ok(materialPolls >= 3, 'waits for asynchronous material application');
    assert.ok(waits.includes('material query focus') && waits.includes('material overlay geometry'));
  }
  assert.equal(patches.at(-1).theme, 'dot-dark'); assert.ok(closed && serverClosed, 'cleanup also runs after failed capture');
}
(async () => { const contrast = styles(); await shots(); await shots(true); console.log('materials self-check ok · scoped styling, no geometry/token changes, contrast ' + contrast.toFixed(2) + ':1, 12 captures and failure cleanup'); })().catch(error => { console.error(error); process.exitCode = 1; });
