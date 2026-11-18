// Applies only validated tokens and decorative, surface-prefixed skin rules to trusted app views.
'use strict';
const plugins = require('./plugins');
const states = new WeakMap(); let ctx;
const ROOTS = { bar: '.bar', tabs: '#tabs', search: '.term, #suggest', chat: '[data-dot-surface="chat"]', ghosts: '[data-dot-surface="ghosts"]', settings: '[data-dot-surface="settings"]', cards: '.agent, .pcard, #profileMenu, #startPanel, #menu, #suggest, .ghost, .card, dialog' };
function cssFor(look, surface) {
  const declarations = Object.entries(look.tokens).filter(([k]) => !['bar-height', 'color-scheme', 'material'].includes(k)).map(([k, v]) => `--${k}:${v}!important`).join(';');
  const accentImage = look.accentImage;
  let out = `:root{${declarations};color-scheme:${look.tokens['color-scheme'] || 'dark'}!important}\n`;
  // User-origin important radii would prevent core materials from shaping their surfaces.
  if (surface !== 'shell' || !look.tokens.material || look.tokens.material === 'classic') out += `.field:not(.switch),.btn,.tab,.term,.card,.agent,#input{border-radius:var(--radius,8px)!important}\n`;
  out += `button,input,select,textarea{transition-duration:var(--motion,150ms)}\n`;
  if (look.tokens['font-weight']) out += `body,body *{font-weight:var(--font-weight)!important}\n`;
  if (surface === 'shell') out += `.row1{padding-right:var(--spacing,12px)}.row2{padding-inline:var(--spacing,12px)}\n`;
  for (const skin of look.skins) {
    if (surface === 'shell' ? !['bar', 'tabs', 'search', 'cards'].includes(skin.surface) : ![surface, 'cards'].includes(skin.surface)) continue;
    const roots = ROOTS[skin.surface].split(',').map(x => x.trim());
    for (const r of skin.rules) {
      const selectors = roots.flatMap(root => r.selectors.map(sel => sel === root || sel.startsWith(root + ' ') || sel.startsWith(root + '[') ? sel : root + ' ' + sel));
      out += selectors.join(',') + '{' + r.declarations.split(';').map(d => d + '!important').join(';') + '}\n';
    }
  }
  if (typeof accentImage === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(accentImage)) out += `[data-dot-surface] :is(.eyebrow,.dash-header h1,#h-looks){background-image:linear-gradient(90deg,transparent,transparent),url("${accentImage}");background-size:cover;background-clip:text;-webkit-text-fill-color:transparent}`;
  return out;
}
async function apply(wc, P, surface) {
  if (!wc || wc.isDestroyed()) return;
  const e = require('electron'), look = plugins.look(P, new Date(), e.nativeTheme.shouldUseDarkColors);
  look.accentImage = require('./art').accent(P, look.theme);
  const css = cssFor(look, surface);
  let state = states.get(wc); if (!state) { state = { seq: 0 }; states.set(wc, state); }
  const seq = ++state.seq;
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    if (seq !== state.seq || wc.isDestroyed()) { if (!wc.isDestroyed()) await wc.removeInsertedCSS(key); return; }
    const previous = state.key; state.key = key;
    if (previous) await wc.removeInsertedCSS(previous).catch(() => {});
    if (seq !== state.seq || wc.isDestroyed()) return;
    await wc.executeJavaScript(`document.documentElement.dataset.dotTheme=${JSON.stringify(look.theme)}; document.documentElement.dataset.dotMaterial=${JSON.stringify(look.tokens.material || 'classic')}; document.body.dataset.dotSurface=${JSON.stringify(surface)}; true`);
    if (['shell', 'settings'].includes(surface)) wc.send('looks:update', look);
  } catch {} // a reload or closed view gets the current look on its next did-finish-load
}
function attach(wc, P, surface) { wc.on('did-finish-load', () => { const state=states.get(wc); if(state){state.seq++;state.key=null;} apply(wc, P, surface); }); }
function refresh(P) {
  const Pi = require('./incognito').childOf(P); if (Pi) refresh(Pi); // pass D1: B's look reaches its incognito window too
  for (const mod of ['./owner-fill', './site-apps']) for (const wc of require(mod).lookContents(P)) apply(wc, P, 'shell');
  const W = require('./profiles').windowOf(P); if (!W) return;
  apply(W.shellView.webContents, P, 'shell');
  if (W.tabRail) apply(W.tabRail.webContents, P, 'shell');
  for (const v of [W.sidebarView, W.panelBar, W.panelDivider, W.readAloudView, W.schedulesView, W.navigationView]) if (v) apply(v.webContents, P, 'shell');
  if (W.notesView) apply(W.notesView.webContents, P, 'docs');
  for (const surface of ['settings', 'chat', 'ghosts', 'import', 'dashboard', 'lab', 'focus', 'captions', 'notes', 'docs', 'draw', 'art', 'image-edit', 'downloads']) for (const wc of W.tabs.internalContents(surface)) apply(wc, P, surface);
  ctx?.forProfile(P).applyLookLayout?.();
  require('./home-themes').sync(P);
  require('./dashboards').syncBackground(P);
}
function register(c) {
  ctx = c; plugins.onChange((P, kind) => { if (kind === 'code') require('./dashboards').closeBackground(P); refresh(P); if (['code', 'settings', 'look'].includes(kind)) { const m = require('./tabs').of(P); m?.refreshBackgrounds?.(); } });
  const update = () => { for (const P of c.profiles.list()) if (c.profiles.windowOf(P)) refresh(P); };
  require('electron').nativeTheme.on('updated', update);
  const timer = setInterval(update, 30000); timer.unref();
}
module.exports = { ROOTS, cssFor, apply, attach, refresh, register };
if (require.main === module) {
  const a = require('node:assert/strict');
  const look = { tokens: { bg: '#fff' }, skins: [{ surface: 'tabs', rules: [{ selectors: ['.tab'], declarations: 'color:#eee' }] }, { surface: 'chat', rules: [{ selectors: ['.msg'], declarations: 'color:#eee' }] }] };
  const css = cssFor(look, 'shell');
  a.equal(css, ':root{--bg:#fff!important;color-scheme:dark!important}\n' +
    '.field:not(.switch),.btn,.tab,.term,.card,.agent,#input{border-radius:var(--radius,8px)!important}\n' +
    'button,input,select,textarea{transition-duration:var(--motion,150ms)}\n' +
    '.row1{padding-right:var(--spacing,12px)}.row2{padding-inline:var(--spacing,12px)}\n' +
    '#tabs .tab{color:#eee!important}\n');
  const smoked = cssFor({ ...look, tokens: { ...look.tokens, material: 'smoked' } }, 'shell');
  a.ok(!smoked.includes('--material')); a.ok(!smoked.includes('border-radius:var(--radius,8px)!important'));
  const classic = cssFor({ ...look, tokens: { ...look.tokens, material: 'classic' } }, 'shell');
  a.equal(classic, css); a.ok(!classic.includes('--material'));
  const settings = ':root{--bg:#fff!important;color-scheme:dark!important}\n' +
    '.field:not(.switch),.btn,.tab,.term,.card,.agent,#input{border-radius:var(--radius,8px)!important}\n' +
    'button,input,select,textarea{transition-duration:var(--motion,150ms)}\n';
  a.equal(cssFor(look, 'settings'), settings);
  for (const material of ['classic', 'smoked']) a.equal(cssFor({ ...look, tokens: { ...look.tokens, material } }, 'settings'), settings);
  (async () => {
    const electronId = require.resolve('electron'), previous = require.cache[electronId], art = require('./art');
    const savedLook = plugins.look, savedAccent = art.accent;
    require.cache[electronId] = { exports: { nativeTheme: { shouldUseDarkColors: false } } };
    plugins.look = P => ({ ...look, theme: P, tokens: { material: P } }); art.accent = () => null;
    try {
      let release, started, key = 0, destroyed = false;
      const waiting = new Promise(resolve => { started = resolve; }), stamps = [], updates = [];
      const wc = { isDestroyed: () => destroyed, insertCSS: async () => String(++key),
        removeInsertedCSS: id => id === '1' ? new Promise(resolve => { release = resolve; started(); }) : Promise.resolve(),
        executeJavaScript: async script => { stamps.push(script); }, send: (channel, value) => updates.push({ channel, theme: value.theme }) };
      await apply(wc, 'classic', 'shell'); stamps.length = updates.length = 0;
      const stale = apply(wc, 'smoked', 'shell'); await waiting;
      await apply(wc, 'ink', 'shell'); release(); await stale;
      a.equal(stamps.length, 1); a.ok(stamps[0].includes('dataset.dotTheme="ink"; document.documentElement.dataset.dotMaterial="ink"'));
      a.deepEqual(updates, [{ channel: 'looks:update', theme: 'ink' }]);
      wc.removeInsertedCSS = async () => { destroyed = true; };
      await apply(wc, 'phosphor', 'shell'); a.equal(stamps.length, 1); a.equal(updates.length, 1);
    } finally {
      plugins.look = savedLook; art.accent = savedAccent;
      if (previous) require.cache[electronId] = previous; else delete require.cache[electronId];
    }
    // Execute production refresh with isolated registries, including a site app with no browser window.
    const fs = require('node:fs'), vm = require('node:vm'), seen = [], attached = [];
    const P = { id: 'owner' }, I = { id: 'private' }, B = { id: 'other' };
    const content = name => ({ isDestroyed: () => false, insertCSS: async () => name, removeInsertedCSS: async () => {},
      executeJavaScript: async () => {}, send: () => seen.push(name), on: (event, cb) => attached.push({ name, event, cb }) });
    const shell = content('shell'), nav = content('navigation'), fill = content('fill'), site = content('site'), privateFill = content('private-fill');
    const module0 = { exports: {} }, require0 = name => ({
      './plugins': { look: () => ({ theme: 'dot-smoked', tokens: { material: 'smoked' }, skins: [] }) },
      electron: { nativeTheme: { shouldUseDarkColors: true } }, './art': { accent: () => null },
      './incognito': { childOf: p => p === P ? I : null },
      './profiles': { windowOf: p => p === P ? { shellView: { webContents: shell }, navigationView: { webContents: nav }, tabs: { internalContents: () => [] } } : null },
      './owner-fill': { lookContents: p => p === P ? [fill] : p === I ? [privateFill] : [] },
      './site-apps': { lookContents: p => p === P || p === B ? [site] : [] },
      './home-themes': { sync() {} }, './dashboards': { syncBackground() {} }
    })[name];
    vm.runInNewContext(fs.readFileSync(__filename, 'utf8'), { require: require0, module: module0, console });
    const isolated = module0.exports;
    isolated.refresh(P);
    await new Promise(setImmediate);
    a.deepEqual(seen.sort(), ['fill', 'navigation', 'private-fill', 'shell', 'site']);
    seen.length = 0; isolated.refresh(B);
    await new Promise(setImmediate);
    a.deepEqual(seen, ['site'], 'standalone site-app chrome refreshes without a browser window');
    isolated.attach(nav, P, 'shell'); attached[0].cb();
    await new Promise(setImmediate);
    a.equal(seen.at(-1), 'navigation', 'attached preview gets the material on load too');
    console.log('looks self-check ok');
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
