// Applies only validated tokens and decorative, surface-prefixed skin rules to trusted app views.
'use strict';
const plugins = require('./plugins');
const states = new WeakMap(); let ctx;
const ROOTS = { bar: '.bar', tabs: '#tabs', search: '.term, #suggest', chat: '[data-dot-surface="chat"]', ghosts: '[data-dot-surface="ghosts"]', settings: '[data-dot-surface="settings"]', cards: '.agent, .pcard, #profileMenu, #startPanel, #menu, #suggest, .ghost, .card, dialog' };
function cssFor(look, surface) {
  const declarations = Object.entries(look.tokens).filter(([k]) => !['bar-height', 'color-scheme'].includes(k)).map(([k, v]) => `--${k}:${v}!important`).join(';');
  const accentImage = look.accentImage;
  let out = `:root{${declarations};color-scheme:${look.tokens['color-scheme'] || 'dark'}!important}\n`;
  // The radius token shapes surfaces; switches, radio dots and icon buttons retain their functional silhouettes.
  out += `.field:not(.switch),.btn,.tab,.term,.card,.agent,#input{border-radius:var(--radius,8px)!important}\n`;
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
    await wc.executeJavaScript(`document.documentElement.dataset.dotTheme=${JSON.stringify(look.theme)}; document.body.dataset.dotSurface=${JSON.stringify(surface)}; true`);
    if (['shell', 'settings'].includes(surface)) wc.send('looks:update', look);
  } catch {} // a reload or closed view gets the current look on its next did-finish-load
}
function attach(wc, P, surface) { wc.on('did-finish-load', () => { const state=states.get(wc); if(state){state.seq++;state.key=null;} apply(wc, P, surface); }); }
function refresh(P) {
  const Pi = require('./incognito').childOf(P); if (Pi) refresh(Pi); // pass D1: B's look reaches its incognito window too
  const W = require('./profiles').windowOf(P); if (!W) return;
  apply(W.shellView.webContents, P, 'shell');
  if (W.tabRail) apply(W.tabRail.webContents, P, 'shell');
  for (const v of [W.sidebarView, W.panelBar, W.panelDivider, W.readAloudView, W.schedulesView]) if (v) apply(v.webContents, P, 'shell');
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
if (require.main === module) { const a = require('node:assert/strict'); const css = cssFor({ tokens: { bg: '#fff' }, skins: [{ surface: 'tabs', rules: [{ selectors: ['.tab'], declarations: 'color:#eee' }] }, { surface: 'chat', rules: [{ selectors: ['.msg'], declarations: 'color:#eee' }] }] }, 'shell'); a.match(css, /#tabs \.tab\{/); a.ok(!css.includes('.msg')); a.match(css, /--bg:#fff/); console.log('looks self-check ok'); }
