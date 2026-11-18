// Material contracts, contrast arithmetic and screenshot orchestration; no Electron or real profile.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const MATERIALS = ['smoked', 'instrument', 'ink', 'phosphor'];
const SCOPE = ':root:is(' + MATERIALS.map(name => `[data-dot-material="${name}"]`).join(',') + ')';
const rules = css => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
// Only split selector lists at the top level, never commas inside :is(), :has() or attributes.
function selectors(list) {
  let depth = 0, start = 0; const result = [];
  for (let i = 0; i < list.length; i++) {
    if ('(['.includes(list[i])) depth++;
    if (')]'.includes(list[i])) depth--;
    if (list[i] === ',' && !depth) { result.push(list.slice(start, i).trim()); start = i + 1; }
  }
  return [...result, list.slice(start).trim()];
}
const variables = css => Object.fromEntries([...rules(css)[0].body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, key, value]) => [key, value.trim()]));
function styles() {
  const sheets = Object.fromEntries(['base', ...MATERIALS].map(name => [name, read(`shell/materials/${name}.css`)]));
  for (const [name, css] of Object.entries(sheets)) {
    assert.ok(sheets.base.includes(SCOPE + ' ::before,') && sheets.base.includes(SCOPE + ' ::after { pointer-events: none; }'), 'shared pseudo-elements ignore input');
    const scope = name === 'base' ? SCOPE : `:root[data-dot-material="${name}"]`;
    for (const { selector, body } of rules(css)) {
      for (const item of selectors(selector)) {
        assert.ok(item.startsWith(scope), 'every selector is scoped: ' + item);
        if (!/::(?:before|after)/.test(item)) assert.ok(!/(?:^|;)\s*(?:height|width|min-width|max-width|min-height|max-height|position|inset|top|left|right|bottom|padding(?:-[\w-]+)?|margin(?:-[\w-]+)?|display|gap|border(?:-(?:width|style|top|right|bottom|left|inline|block))?|flex(?:-[\w-]+)?|grid(?:-[\w-]+)?|line-height|transform|translate|scale|overflow(?:-[\w-]+)?)\s*:/.test(body), 'material cannot move or unclip content: ' + item);
        if (/::(?:before|after)/.test(item)) assert.ok(body.includes('pointer-events: none') || sheets.base.includes(SCOPE + ' ::after { pointer-events: none; }'), 'pseudo-elements ignore input: ' + item);
      }
      for (const [, value] of body.matchAll(/pointer-events\s*:\s*([^;]+);/g)) assert.equal(value.trim(), 'none', 'decoration never catches input');
      for (const [, token] of body.matchAll(/(?:^|;)\s*(--[\w-]+)\s*:/g)) assert.match(token, /^--(?:m-|r-)/, 'never redefine a theme token');
      for (const [, value] of body.matchAll(/(?:^|;)\s*(?:border(?:-color)?|box-shadow)\s*:\s*([^;]+)/g)) assert.ok(!value.includes('var(--accent)') || /0 0 8px var\(--accent\)/.test(value), 'no solid accent frame');
    }
    assert.ok(!/backdrop-filter|@keyframes|animation\s*:/.test(css), 'blur and opening/animated glow belong to later phases');
  }
  assert.ok(sheets.smoked.includes('@media (prefers-reduced-transparency: reduce)'));
  assert.match(sheets.instrument, /font-size: 11px;.*letter-spacing: \.07em;.*text-transform: uppercase/);
  assert.match(sheets.ink, /body::after[\s\S]*position-anchor: --m-ink-popover/);
  assert.ok(!/overflow\s*:/.test(sheets.ink), 'Ink shadow cannot remove scrolling');
  assert.match(sheets.phosphor, /@supports \(caret-shape: block\)/);
  assert.match(sheets.phosphor, /\.agent \.out,#aiDraft,#aiMessage/);
  materialRegressions(sheets);
  smokedMapping(sheets);
  return contrast(sheets);
}
function materialRegressions(sheets) {
  const opaque = SCOPE + ':not([data-dot-material="smoked"])';
  const inverse = opaque + ':not([data-dot-material="instrument"])';
  const entries = css => rules(css).flatMap(({ selector, body }) => selectors(selector).map(selector => ({ selector, body })));
  const base = entries(sheets.base);
  const bodyOf = selector => {
    const rule = base.find(rule => rule.selector === selector);
    assert.ok(rule, 'material rule exists: ' + selector);
    return rule.body;
  };
  for (const row of ['#commandPopover .command-entry:is(:hover,:focus-visible,[aria-selected="true"])', '#startPanel .sp-row:hover']) {
    assert.match(bodyOf(inverse + ' ' + row), /background: var\(--m-row\); color: var\(--m-row-fg\)/);
    assert.match(bodyOf(inverse + ' ' + row + ' *'), /color: var\(--m-row-fg\)/, 'inverse child labels beat ID-scoped quiet text');
    assert.match(bodyOf(inverse + ' ' + row + ' :is(button,kbd,input,select,.chip,.badge)'), /background: transparent;.*color: var\(--m-row-fg\)/);
  }
  for (const child of ['*', ':is(button,kbd,input,select,.chip,.badge)', ':is(.led,.pdot,.mark:not(.bookmark,.tab,.recall))']) {
    bodyOf(inverse + ' :is(#menu,#suggest,#tabResults,#listItems,.fill) li:is(:hover,.current,[aria-selected="true"]) ' + child + ':not(:where(.row-menu,.row-menu *))');
  }
  for (const selector of [
    ':is(.btn.lead,.primary,.dot-primary,#siteStyleKeep,#allow,#panelEditorSave,#aiAccept,#promote)',
    '#externalAppSheet button.dot-primary', '#schedulesPanel button.primary'
  ]) {
    const body = bodyOf(opaque + ' ' + selector);
    for (const declaration of ['border-color: transparent !important', 'background: var(--m-lead-bg) !important', 'color: var(--m-lead-fg) !important']) assert.ok(body.includes(declaration), 'primary paint beats media-chrome: ' + declaration);
    assert.match(bodyOf(opaque + ' ' + selector + ':hover:not(:disabled)'), /background: var\(--m-lead-hover-bg, var\(--m-lead-bg\)\) !important/);
  }
  const ink = variables(sheets.ink);
  assert.equal(ink['--m-lead-bg'], 'var(--fg)', 'Ink primary fill cannot resolve to media orange');
  assert.equal(ink['--m-lead-fg'], 'var(--bg)');
  assert.equal(ink['--m-lead-hover-bg'], 'color-mix(in srgb, var(--fg) 85%, var(--bg))');
  assert.ok(entries(sheets.ink).some(rule => rule.selector === ':root[data-dot-material="ink"] .xbadge' && /color: var\(--fg\);/.test(rule.body)), 'Ink badge text ignores extension accent');
}
function smokedMapping(sheets) {
  // Fixed §228 declaration fingerprint, before extraction. Expanding new aliases must
  // retain every old selector/declaration (including duplicate rule order and focus).
  const original = new Set(['--m-bar','--m-pop','--m-card','--m-ring','--m-shadow','--m-quiet','--m-row','--r-pop','--r-row','--r-field']);
  const aliases = variables(sheets.smoked);
  const expand = value => value.replace(/var\((--[\w-]+)\)/g, (match, key) => !original.has(key) && aliases[key] ? expand(aliases[key]) : match);
  const mapping = new Map([['root values', [JSON.stringify([...original].map(key => [key, aliases[key]]))]]]);
  for (const { selector, body } of rules(sheets.base + sheets.smoked)) {
    if (selector.includes(':not([data-dot-material="smoked"])') || selector === SCOPE + ' ::before,\n' + SCOPE + ' ::after') continue;
    const key = selector.replaceAll(SCOPE, ':root[data-dot-material="smoked"]').replace(/\s+/g, ' ');
    if (key === ':root[data-dot-material="smoked"]') continue;
    // The fallback dot expression is resolved on the input, keeping its local focus variable live.
    const declarations = expand(body.replace('var(--m-field-decoration, radial-gradient(circle, var(--m-field-dot) 1px, transparent 1.4px) left bottom 2px / 4px 3px repeat-x)', 'radial-gradient(circle, var(--m-field-dot) 1px, transparent 1.4px) left bottom 2px / 4px 3px repeat-x')).replace(/\s+/g, ' ').trim();
    mapping.set(key, [...mapping.get(key) || [], declarations]);
  }
  const hash = require('node:crypto').createHash('sha256').update(JSON.stringify([...mapping].sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
  assert.equal(hash, '9f438da6099c3e662936cb38817a020348640c0c42e181ff240b3d8b508189e0', 'Smoked selector/declaration mapping stays identical to §228');
}
function contrast(sheets) {
  const rgb = hex => { const h = hex.slice(1); return (h.length <= 4 ? [...h].map(c => c + c).join('') : h).match(/../g).slice(0, 3).map(n => parseInt(n, 16)); };
  const mix = (a, b, k) => a.map((n, i) => n * k + b[i] * (1 - k));
  const luminance = rgb => rgb.map(n => { const s = n / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }).reduce((v, s, i) => v + s * [.2126, .7152, .0722][i], 0);
  const ratio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const result = {};
  for (const material of MATERIALS) {
    const tokens = JSON.parse(read(`plugin-starters/dot-${material}/tokens.json`)), vars = variables(sheets[material]);
    const resolve = value => value.replace(/var\((--[\w-]+)\)/g, (_, key) => resolve(vars[key] || tokens[key.slice(2)]));
    // Extract actual gradient endpoints/solid fills from material variables, never duplicate their values.
    const colours = value => [...resolve(value).matchAll(/#[\da-f]{3,8}\b/gi)].map(([hex]) => rgb(hex));
    const solid = name => colours(vars['--m-' + name])[0];
    let worst = Infinity;
    const check = (label, text, surface) => { const n = ratio(text, surface); worst = Math.min(worst, n); assert.ok(n >= 4.5, `${material} ${label} contrast ${n.toFixed(2)}:1`); };
    const bg = rgb(tokens.bg), fg = rgb(tokens.fg), muted = rgb(tokens.muted), soft = rgb(tokens.soft);
    if (material === 'smoked') {
      const quiet = mix(fg, bg, .8);
      for (const page of [[255,255,255], [0,0,0]]) for (const opacity of [.96, 1]) {
        const surface = mix(bg, page, opacity);
        for (const fill of [surface, mix(fg, surface, .07), mix(fg, surface, .1)]) for (const text of [fg, soft, quiet]) check('surface/quiet/muted', text, fill);
      }
      // Popover muted labels use --m-quiet; raw --muted remains on the opaque bar/window.
      for (const fill of [bg, mix(fg, bg, .06)]) check('bar muted', muted, fill);
      check('lead', bg, rgb(tokens.accent));
    } else {
      const surfaces = ['bar','pop','card','key-bg'].flatMap(name => colours(vars['--m-' + name]));
      if (material === 'phosphor') {
        // Upper bound for the faint inner red glow (7% over the opaque panel).
        surfaces.push(mix(rgb('#ff321e'), solid('pop'), .07));
        for (const fill of [...surfaces, solid('field-bg'), solid('field-active-bg')]) check('chrome red', rgb(tokens.accent), fill);
        for (const fill of surfaces) for (const text of [fg, muted, soft]) check('neutral reply/muted', text, fill);
      } else for (const fill of [...surfaces, solid('tab-bg'), ...(material === 'instrument' ? [solid('row')] : [])]) for (const text of [fg, muted, soft, rgb(tokens.warn)]) check('label/muted/warn', text, fill);
      for (const fill of colours(vars['--m-lead-bg'])) check('lead', solid('lead-fg'), fill);
      check('inverse/selected row', solid('row-fg'), solid('row'));
      for (const fill of [solid('field-bg'), solid('field-active-bg')]) {
        check('field', solid('field-fg'), fill);
        check('field placeholder', solid('field-quiet'), fill);
        const glow = resolve(vars['--m-field-focus-shadow']).match(/inset 0 0 [\d.]+px (#[\da-f]{8})/i);
        if (glow) check('focused field glow', solid('field-fg'), mix(rgb(glow[1]), fill, parseInt(glow[1].slice(-2), 16) / 255));
      }
      // Neutral tokens also serve internal reading pages.
      for (const text of [fg, muted, soft]) check('internal page', text, bg);
    }
    result[material] = worst.toFixed(2) + ':1';
  }
  return result;
}
async function shots(fail = false) {
  const profile = { id: 'fixture' }, captures = [], patches = [], waits = [], urls = new Map();
  let active = 0, height = 81, material = 'classic', materialPolls = 0, closed = false, serverClosed = false;
  const debugger0 = { isAttached: () => false, attach() {}, sendCommand: async () => {} };
  const wc = { isDestroyed: () => false, isLoading: () => false, debugger: debugger0,
    executeJavaScript: async script => {
      if (script.includes("getElementById('blocked').click()")) height = 800;
      if (script.includes('dataset.dotMaterial')) { materialPolls++; if (materialPolls < 3) return false; return script.endsWith(JSON.stringify(material)); }
      if (script.includes("['menu','suggest','agent'")) return false;
      return true;
    }, send: (channel, data) => { if (channel === 'ui:focus' || channel === 'agent:confirm' && !data.settled) height = 800; },
    sendInputEvent: () => { height = 81; }, insertText: async () => { height = 800; } };
  const tabs = { create: ({ url }) => { urls.set(++active, url); return active; }, wcOf: id => ({ ...wc, getURL: () => urls.get(id) }), activate: id => { active = id; }, viewOf: () => ({ getBounds: () => ({ width: 1280, height: 719 }) }) };
  const owner = { profile, shellReady: Promise.resolve(), tabs, win: { setContentSize: (w, h) => assert.deepEqual([w, h], [1280, 800]), emit() {}, isDestroyed: () => false, close: () => { closed = true; } }, shellView: { webContents: wc, getBounds: () => ({ width: 1280, height }) } };
  const plugins = { data: { theme: 'dot-dark', layout: {} }, configure: patch => { patches.push(patch); if (patch.theme) material = patch.theme.slice(4); } };
  const server = { listen: (_port, host, cb) => { assert.equal(host, '127.0.0.1'); cb(); }, address: () => ({ port: 1234 }), close: cb => { serverClosed = true; cb(); } };
  const module0 = { exports: {} }, modules = { 'node:http': { createServer: () => server }, '../plugins': { of: () => plugins }, '../settings-store': { of: () => ({ get: () => ({ enabled: false }), set() {} }) }, '../main': { newWindow: (_p, init) => { init(tabs); return { ok: true }; } }, '../profiles': { windowOf: () => owner } };
  vm.runInNewContext(read('test/shotMaterials.js'), { module: module0, require: name => modules[name] });
  const run = () => module0.exports({ p: '1280-', profile, until: async (name, fn) => { waits.push(name); for (let i = 0; i < 10; i++) if (await fn()) return; throw Error('readiness failed: ' + name); }, fit: async () => {}, unfit: async () => {}, sleep: async () => {}, settle: 0,
    shoot: async (name, _extras, options) => { assert.equal(options.on, owner); captures.push(name); if (fail && captures.length === 3) throw Error('capture failed'); } });
  if (fail) await assert.rejects(run(), /capture failed/); else {
    await run(); assert.equal(captures.length, 48); assert.equal(new Set(captures).size, 48);
    for (const name of MATERIALS) for (const page of ['white','dark']) for (const [i, what] of ['bar','menu','suggest','confirm','shield','tabs'].entries()) assert.ok(captures.includes(`1280-materials-${name}-${i + 1}-${what}-${page}`));
    assert.ok(materialPolls >= 3, 'waits for asynchronous material application');
    assert.ok(waits.includes('material query focus') && waits.includes('material overlay geometry'));
  }
  assert.equal(patches.at(-1).theme, 'dot-dark'); assert.ok(closed && serverClosed, 'cleanup also runs after failed capture');
}
(async () => { const contrast = styles(); await shots(); await shots(true); console.log('materials self-check ok · scoped styling, no geometry/token changes, contrast ' + JSON.stringify(contrast) + ', 48 captures and failure cleanup'); })().catch(error => { console.error(error); process.exitCode = 1; });
