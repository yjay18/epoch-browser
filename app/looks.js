// Applies only validated tokens and decorative, surface-prefixed skin rules to trusted app views.
'use strict';
const plugins = require('./plugins');
const states = new WeakMap(); let ctx;
const ROOTS = { bar: '.bar', tabs: '#tabs', search: '.term, #suggest', chat: '[data-epoch-surface="chat"]', ghosts: '[data-epoch-surface="ghosts"]', settings: '[data-epoch-surface="settings"]', cards: '.agent, .pcard, #profileMenu, #startPanel, #menu, #suggest, .ghost, .card, dialog' };
function cssFor(look, surface) {
  const declarations = Object.entries(look.tokens).filter(([k]) => !['bar-height', 'color-scheme', 'material'].includes(k)).map(([k, v]) => `--${k}:${v}!important`).join(';');
  const accentImage = look.accentImage;
  let materialColours = '';
  if (look.colors && look.tokens.material && look.tokens.material !== 'classic') {
    // Native Ink keeps its white field; owner ink/paper and key labels use the guarded colour pair.
    if (look.tokens.material === 'ink') materialColours += ';--m-field-bg:var(--bg)!important';
    if (look.colors.main) materialColours += `;--m-lead-bg:var(--accent)!important;--m-lead-hover-bg:var(--accent)!important;--m-lead-fg:${require('./colour').nudge('#000000', [look.tokens.accent])}!important`;
  }
  let out = `:root{${declarations}${materialColours};color-scheme:${look.tokens['color-scheme'] || 'dark'}!important}\n`;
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
  if (typeof accentImage === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(accentImage)) out += `[data-epoch-surface] :is(.eyebrow,.dash-header h1,#h-looks){background-image:linear-gradient(90deg,transparent,transparent),url("${accentImage}");background-size:cover;background-clip:text;-webkit-text-fill-color:transparent}`;
  return out;
}
async function apply(wc, P, surface) {
  if (!wc || wc.isDestroyed()) return;
  let state = states.get(wc); if (!state) { state = { seq: 0 }; states.set(wc, state); }
  const seq = ++state.seq;
  try { // building the look (tokens, accent art, CSS) can throw too; the window must still get the next one
    const e = require('electron'), look = plugins.look(P, new Date(), e.nativeTheme.shouldUseDarkColors);
    look.accentImage = require('./art').accent(P, look.theme);
    const css = cssFor(look, surface) + '\n:root[data-epoch-ai="off"] :is([data-epoch-ai-only],#chat,#agent,#agentBar,#voicePill,#aiCard,#aiPopover,#modeToggle,.mode-toggle,#mic,#dictate,#ghosts,#takeOver,#aiMode,#mode,#voice,#voiceCommand,#translationOffer,#translationBar,#readingLanguage,#schedulesOpen,#quickLanguage,#quickTranslate,#quickTeach,#quickChat,#quickModel,#changeChat,#emptyChat,#makeArt,#aiTools,.lab-toggle,.ai-pick-menu,#schedulesPanel){display:none!important}\n:root[data-epoch-ai="off"] .widget-grid {grid-auto-flow:row dense!important}\n:root[data-epoch-ai="off"] .widget-card {grid-row:auto!important}\n:root[data-epoch-ai="off"] #s-ai-body > :not(#aiFeaturesRow){display:none!important}\n:root[data-epoch-ai="off"] :is(#s-media,#s-chat,#s-memory,#s-skills,#s-routines,#s-ghost,#s-agents,#s-spending,#s-usage,#s-lab){display:none!important}\n';
    debug(surface, seq, 'start ' + look.theme);
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    if (seq !== state.seq || wc.isDestroyed()) { debug(surface, seq, 'superseded'); if (!wc.isDestroyed()) await wc.removeInsertedCSS(key); return; }
    const previous = state.key; state.key = key;
    if (previous) await wc.removeInsertedCSS(previous).catch(() => {});
    if (seq !== state.seq || wc.isDestroyed()) return debug(surface, seq, 'superseded after removal');
    const ai = JSON.stringify(require('./settings-store').aiOn() ? 'on' : 'off'); // §234: write only a change; flag observers call main
    await wc.executeJavaScript(`if (document.documentElement.dataset.epochAi !== ${ai}) document.documentElement.dataset.epochAi=${ai}; document.documentElement.dataset.epochTheme=${JSON.stringify(look.theme)}; document.documentElement.dataset.epochMaterial=${JSON.stringify(look.tokens.material || 'classic')}; document.documentElement.dataset.epochScheme=${JSON.stringify(look.tokens['color-scheme'] || 'dark')}; document.body.dataset.epochSurface=${JSON.stringify(surface)}; true`);
    if (['shell', 'settings'].includes(surface)) wc.send('looks:update', look);
    debug(surface, seq, 'done ' + look.theme);
  } catch (x) { debug(surface, seq, 'failed ' + x.stack); } // a reload or closed view gets the current look on its next did-finish-load
}
function debug(surface, seq, what) { if (typeof process !== 'undefined' && process.env.EPOCH_LOOK_DEBUG && surface === 'shell') process.stderr.write(`looks apply ${seq} ${what}\n`); }
function attach(wc, P, surface) { wc.on('did-finish-load', () => { const state=states.get(wc); if(state){state.seq++;state.key=null;} apply(wc, P, surface); }); }
function refresh(P) {
  const Pi = require('./incognito').childOf(P); if (Pi) refresh(Pi); // pass D1: B's look reaches its incognito window too
  for (const mod of ['./owner-fill', './site-apps']) safely(mod, () => { for (const wc of require(mod).lookContents(P)) apply(wc, P, 'shell'); });
  // Every window of the profile, not only the focused one: a second window would otherwise keep the old look until it reloads.
  const Ws = ctx?.windowsOf?.(P) || [require('./profiles').windowOf(P)].filter(Boolean);
  if (!Ws.length) return home(P);
  for (const W of Ws) {
    apply(W.shellView.webContents, P, 'shell');
    if (W.tabRail) apply(W.tabRail.webContents, P, 'shell');
    for (const v of [W.sidebarView, W.panelBar, W.panelDivider, W.readAloudView, W.schedulesView, W.navigationView]) if (v) apply(v.webContents, P, 'shell');
    if (W.notesView) apply(W.notesView.webContents, P, 'docs');
    for (const surface of ['settings', 'chat', 'ghosts', 'import', 'dashboard', 'lab', 'focus', 'captions', 'notes', 'docs', 'draw', 'art', 'image-edit', 'downloads',
      'resume', 'recall', 'reading-list', 'tasks']) for (const wc of W.tabs.internalContents(surface)) apply(wc, P, surface);
    if (ctx?.layout) ctx.layout(W);
  }
  if (!ctx?.layout) ctx?.forProfile(P).applyLookLayout?.();
  home(P);
  require('./dashboards').syncBackground(P);
}
// One broken target (a closed popup, a Home mid-navigation) must never stop the rest of the window from changing look.
function safely(what, fn) { try { fn(); } catch (e) { if (typeof process !== "undefined" && process.env.EPOCH_LOOK_DEBUG) process.stderr.write(`looks refresh ${what} failed: ${e.stack}\n`); } }
function home(P) { safely('home', () => { const H = require('./home-themes'); for (const wc of H.lookContents(P)) apply(wc, P, 'start'); H.sync(P); }); }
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
  const customInk = cssFor({ ...look, tokens: { ...look.tokens, material: 'ink', accent: '#3b5bdb' }, colors: { main: '#3b5bdb' } }, 'shell');
  a.ok(customInk.includes('--m-field-bg:var(--bg)!important') && customInk.includes('--m-lead-fg:'));
  a.equal(cssFor({ ...look, colors: { main: '#3b5bdb' } }, 'settings'), settings, 'Classic material paint stays unchanged');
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
      a.equal(stamps.length, 1); a.ok(stamps[0].includes('dataset.epochTheme="ink"; document.documentElement.dataset.epochMaterial="ink"'));
      a.deepEqual(updates, [{ channel: 'looks:update', theme: 'ink' }]);
      wc.removeInsertedCSS = async () => { destroyed = true; };
      await apply(wc, 'phosphor', 'shell'); a.equal(stamps.length, 1); a.equal(updates.length, 1);
    } finally {
      plugins.look = savedLook; art.accent = savedAccent;
      if (previous) require.cache[electronId] = previous; else delete require.cache[electronId];
    }
    // Execute production refresh with isolated registries, including a site app with no browser window.
    let homeThrows = false;
    const fs = require('node:fs'), vm = require('node:vm'), seen = [], attached = [], painted = [], synced = [];
    const P = { id: 'owner' }, I = { id: 'private' }, B = { id: 'other' };
    const content = name => ({ isDestroyed: () => false, insertCSS: async css => { painted.push({ name, css }); return name; }, removeInsertedCSS: async () => {},
      executeJavaScript: async () => {}, send: () => seen.push(name), on: (event, cb) => attached.push({ name, event, cb }) });
    const shell = content('shell'), nav = content('navigation'), fill = content('fill'), site = content('site'), privateFill = content('private-fill');
    const homes = [content('persistent-home'), content('hidden-home'), content('retained-home')], privateHome = content('private-home');
    const tools = new Map(['resume','recall','reading-list','tasks'].map(name => [name, content(name)]));
    let currentTheme = 'dot-smoked', currentTokens = { material: 'smoked' };
    const module0 = { exports: {} }, require0 = name => ({
      './settings-store': require('./settings-store'), './colour': require('./colour'), './plugins': { look: () => ({ theme: currentTheme, tokens: currentTokens, skins: [] }) },
      electron: { nativeTheme: { shouldUseDarkColors: true } }, './art': { accent: () => null },
      './incognito': { childOf: p => p === P ? I : null },
      './profiles': { windowOf: p => p === P ? { shellView: { webContents: shell }, navigationView: { webContents: nav }, tabs: { internalContents: name => tools.has(name) ? [tools.get(name)] : [] } } : null },
      './owner-fill': { lookContents: p => p === P ? [fill] : p === I ? [privateFill] : [] },
      './site-apps': { lookContents: p => p === P || p === B ? [site] : [] },
      './home-themes': { lookContents: p => p === P ? homes : p === I ? [privateHome] : [], sync: p => { if (homeThrows) throw Error('hidden Home without an origin'); synced.push(p.id); } }, './dashboards': { syncBackground() {} }
    })[name];
    vm.runInNewContext(fs.readFileSync(__filename, 'utf8'), { require: require0, module: module0, console });
    const isolated = module0.exports;
    isolated.refresh(P);
    await new Promise(setImmediate);
    a.deepEqual(synced, ['private', 'owner'], 'Home host sync reaches private descendants without a window');
    a.deepEqual(seen.sort(), ['fill', 'navigation', 'private-fill', 'shell', 'site']);
    a.deepEqual(painted.filter(p => p.name.includes('home')).map(p => p.name).sort(), ['hidden-home', 'persistent-home', 'private-home', 'retained-home']);
    a.ok(painted.filter(p => p.name.includes('home')).every(p => p.css.includes('color-scheme:dark!important')));
    for (const theme of ['dot-ink', 'dot-light']) {
      currentTheme = theme; currentTokens = { fg: '#222', 'color-scheme': 'light' }; painted.length = 0;
      isolated.refresh(P); await new Promise(setImmediate);
      const refreshed = painted.filter(p => p.name.includes('home'));
      for (const name of tools.keys()) a.ok(painted.some(p => p.name === name && p.css.includes('color-scheme:light!important')), name + ' follows ' + theme);
      a.equal(refreshed.length, 4);
      a.ok(refreshed.every(p => p.css.includes('--fg:#222!important') && p.css.includes('color-scheme:light!important')), 'live Home tokens follow ' + theme);
    }
    homeThrows = true; seen.length = 0; isolated.refresh(P); await new Promise(setImmediate); homeThrows = false;
    a.ok(seen.includes('shell'), 'a failing Home sync never stops the chrome from changing look');
    seen.length = 0; isolated.refresh(B);
    await new Promise(setImmediate);
    a.deepEqual(seen, ['site'], 'standalone site-app chrome refreshes without a browser window');
    isolated.attach(nav, P, 'shell'); attached[0].cb();
    await new Promise(setImmediate);
    a.equal(seen.at(-1), 'navigation', 'attached preview gets the material on load too');
    // Exercise the real variant builder, Home registry/payload and renderer host together, without Electron.
    const path = require('node:path'), tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'epoch-look-mode-'));
    const profile = { id: 'mode-home', name: 'Fixture', dir: path.join(tmp, 'profile'), locked: false }; fs.mkdirSync(profile.dir);
    try {
      plugins.init(tmp); const store = plugins.of(profile);
      const document = { hidden: true, documentElement: { dataset: {} }, body: { dataset: {}, prepend() {} },
        createElement: () => ({ setAttribute() {} }), getElementById: () => null, querySelector: () => null, addEventListener() {} };
      const runtime = { document, window: { EpochThemeRegistry: require('./theme-registry') }, matchMedia: () => ({ matches: false, addEventListener() {} }),
        addEventListener() {}, setInterval: () => 0, cancelAnimationFrame() {} };
      vm.createContext(runtime); vm.runInContext(fs.readFileSync(path.join(__dirname, 'pages/themes/host.js'), 'utf8'), runtime);
      const hm = { exports: {} }, lm = { exports: {} }, homeState = require('./home-themes').create();
      const electron = { nativeTheme: { shouldUseDarkColors: true } };
      const shared = name => ({ './plugins': plugins, electron, './art': { accent: () => null }, './incognito': { childOf: () => null },
        './profiles': { scoped: () => () => homeState, windowOf: () => null }, './owner-fill': { lookContents: () => [] }, './site-apps': { lookContents: () => [] },
        './scene-info': { weather: () => null, country: () => '', hour12: () => false }, './looks': lm.exports, './home-themes': hm.exports })[name] || require(name);
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'home-themes.js'), 'utf8'), { module: hm, require: shared });
      vm.runInNewContext(fs.readFileSync(__filename, 'utf8'), { module: lm, require: shared });
      const wc = new (require('node:events').EventEmitter)();
      Object.assign(wc, { isDestroyed: () => false, getURL: () => require('node:url').pathToFileURL(path.join(__dirname, 'pages/start.html')).href,
        insertCSS: async () => 'look', removeInsertedCSS: async () => {}, executeJavaScript: async script => vm.runInContext(script, runtime) });
      hm.exports.attach(profile, { isDestroyed: () => false, isVisible: () => false }, { webContents: wc, getVisible: () => false }, 'home', 'launch', { valid: false });
      const settings = require('./settings-store');
      settings.shared.set('aiFeatures', { enabled: false });
      try {
        wc.emit('did-finish-load'); await new Promise(setImmediate);
        a.equal(document.documentElement.dataset.epochAi, 'off', 'the installed Home receives AI off on load');
        for (const enabled of [true, false, true]) {
          settings.shared.set('aiFeatures', { enabled }); lm.exports.refresh(profile); await new Promise(setImmediate);
          a.equal(document.documentElement.dataset.epochAi, enabled ? 'on' : 'off', 'loaded Home receives live AI changes');
        }
      } finally { settings.shared.set('aiFeatures', { enabled: true }); }
      for (const mode of ['light', 'dark', 'light']) {
        store.configure({ theme: 'dot-smoked', mode }); lm.exports.refresh(profile); await new Promise(setImmediate);
        a.equal(document.documentElement.dataset.dottedLook, mode, 'a mode change flips the existing Home host');
        a.equal(document.documentElement.dataset.epochScheme, mode, 'the scheme stamp follows the final variant');
      }
      store.configure({ colors: { 'dot-smoked': { main: '#2f6fed', second: '#3b5bdb' } } }); lm.exports.refresh(profile); await new Promise(setImmediate);
      a.equal(document.documentElement.dataset.dottedLook, 'light', 'colour refresh retains the selected Home mode');
    } finally { plugins.of.drop(profile.id); plugins.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); }
    console.log('looks self-check ok');
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
