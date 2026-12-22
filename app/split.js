// Split view: two tabs side by side in one window; the bar acts on the focused side. IPC and the tab context menu.
// Area: tabs-navigation. Contract: ARCHITECTURE.md 25.5. The pane geometry, focus and the splitter view live in
// tabs.js (its split parts); session.js keeps splits across relaunches. Electron is required inside functions only.
'use strict';
const unsplittable = t => require('./tabs').unsplittable(t); // §223: Home and the pages the shell paints

const MAX_MENU_TABS = 20, MAX_TITLE = 60, MAX_REF = 200;
const BAD = { ok: false, error: 'bad-input' };
const NO_TAB = { ok: false, error: 'no-tab', message: 'no such tab here' };
const NO_SPLIT = { ok: false, error: 'not-found', message: 'this tab is not in a split' };

let tabsOf = P => require('./tabs').of(P); // the self-check swaps in a fake manager
let popup = null;   // (template, win) => void; tests record the menu instead of showing a real one
let lastMenu = null;

const cut = s => (s.length > MAX_TITLE ? s.slice(0, MAX_TITLE - 1) + '…' : s);

/**
 * The tab's context menu: Split with… ▸ the space's other tabs (≤ 20, by title), Swap sides and Leave split when it is in a
 * split, then Close tab. Every click acts on that tab and does nothing once it (or the picked tab) is gone.
 */
function menuItems(m, id) {
  const live = fn => () => { if (m.has(id)) fn(); };
  if (m.list().tabs.find(t => t.id === id)?.homeItem) return [{ label: 'Reload', click: live(() => m.reload(id)) }];
  return [...splitItems(m, id), { type: 'separator' }, { label: 'Close tab', click: live(() => m.close(id)) }];
}
/** The split rows alone (the tab pass, 27.7: tab-actions builds the whole tab menu around them). */
function splitItems(m, id) {
  if (unsplittable(m.list().tabs.find(t => t.id === id))) return [];
  const s = m.splitOf(id), partner = s ? (s.left === id ? s.right : s.left) : null;
  const live = fn => () => { if (m.has(id)) fn(); };
  const others = m.list().tabs.filter(t => !unsplittable(t) && t.id !== id && t.id !== partner).slice(0, MAX_MENU_TABS)
    .map(t => ({ label: cut(String(t.title || t.url || 'Tab')), click: live(() => { if (m.has(t.id)) m.split(id, t.id); }) }));
  return [
    { label: 'Split with…', submenu: others, enabled: others.length > 0 },
    ...(s ? [{ label: 'Swap sides', click: live(() => m.swapSplit(id)) }, { label: 'Leave split', click: live(() => m.unsplit(id)) }] : [])
  ];
}
// the tab pass (27.7): the whole tab menu comes from tab-actions, with the split rows inside; pass D1's menu when that fails
let composeMenu = (m, id, P, W) => require('./tab-actions').menuItems(m, id, P, { split: splitItems(m, id), W });

/** IPC (shell; split:ratio and split:drag come from the splitter view, which main counts as a shell sender). */
function register(ctx) {
  if (ctx.isTest && !popup) popup = t => { lastMenu = t; }; // never a real menu in a test
  const withTabs = fn => (p, meta) => { const m = tabsOf(meta.profile); return m ? fn(m, p, meta) : NO_TAB; };
  const focused = m => { const a = m.activeId(); return a != null && m.splitOf(a) ? a : null; };

  // Split regular tabs only; Home is never a candidate or a fallback.
  ctx.handle('split:new', withTabs((m, p) => {
    const a = m.activeId();
    if (a == null) return NO_TAB;
    if (unsplittable(m.list().tabs.find(t => t.id === a))) return BAD;
    const s = m.splitOf(a), partner = s ? (s.left === a ? s.right : s.left) : null;
    let b = null;
    if (p.with !== undefined) {
      if (!Number.isInteger(p.with) || !m.has(p.with)) return NO_TAB;
      if (p.with === a) return { ok: false, error: 'bad-input', message: 'pick another tab' };
      b = p.with;
    } else if (p.ref !== undefined) {
      if (typeof p.ref !== 'string' || !p.ref.trim() || p.ref.length > MAX_REF) return BAD;
      b = m.resolveRef(p.ref.trim());
      if (b == null || b === a) return { ok: false, error: 'not-found', message: 'no other tab matches that' };
    } else b = m.recentTab([a, partner, ...m.list().tabs.filter(unsplittable).map(t => t.id)]);
    if (b == null) return { ok: false, error: 'not-found', message: 'no other tab to split with' };
    if (unsplittable(m.list().tabs.find(t => t.id === b))) return BAD;
    const r = m.split(a, b, {});
    return r.ok ? { ok: true, left: r.left, right: r.right } : r;
  }));

  ctx.handle('split:close', withTabs((m, p) => {
    if (p.id !== undefined && !Number.isInteger(p.id)) return BAD;
    const id = p.id !== undefined ? p.id : m.activeId();
    if (id == null || !m.has(id)) return NO_TAB;
    return m.unsplit(id) ? { ok: true } : NO_SPLIT;
  }));

  ctx.handle('split:swap', withTabs(m => { const a = focused(m); return a != null && m.swapSplit(a) ? { ok: true } : NO_SPLIT; }));

  ctx.handle('split:ratio', withTabs((m, p) => {
    if (typeof p.ratio !== 'number' || !Number.isFinite(p.ratio)) return BAD;
    const a = focused(m);
    return a != null && m.setSplitRatio(a, p.ratio) != null ? { ok: true } : NO_SPLIT;
  }));

  ctx.handle('split:drag', withTabs((m, p) => {
    if (typeof p.active !== 'boolean') return BAD;
    return m.splitDrag(p.active) ? { ok: true } : NO_SPLIT;
  }));

  // a native menu over the window, at the mouse (tab titles are page text: native menu labels only, never markup)
  ctx.handle('tabs:menu', withTabs((m, p, meta) => {
    if (!Number.isInteger(p.id) || !m.list().tabs.some(t => t.id === p.id)) return NO_TAB;
    if (p.audio === true) {
      const { W } = meta, wc = W?.tabs.wcOf(p.id);
      const web = () => wc && W.tabs.wcOf(p.id) === wc && /^https?:/.test(wc.getURL());
      if (!web()) return NO_TAB;
      const template = [
        { label: wc.isAudioMuted() ? 'Unmute' : 'Mute', click: () => { if (web()) W.tabs.setMuted(p.id, !wc.isAudioMuted()); } },
        { label: 'Visualize', click: () => { if (web()) require('./visualizer').open(W, { tabId: p.id }); } },
        ...(meta.sender === W.shellView.webContents || meta.sender === W.tabRail?.webContents ? [{
          label: 'Picture in picture', click: () => { if (web()) require('./visualizer').open(W, { tabId: p.id, pip: true }); }
        }] : [])
      ];
      if (popup) popup(template, W.win);
      else require('electron').Menu.buildFromTemplate(template).popup({ window: W.win });
      return { ok: true };
    }
    // §190: several picked tabs (the right-clicked one among them) get the selection menu
    const many = Array.isArray(p.ids) && p.ids.length >= 2 && p.ids.length <= 100 && p.ids.every(Number.isInteger) && p.ids.includes(p.id) ? p.ids : null;
    const show = () => {
      if (!m.list().tabs.some(t => t.id === p.id)) return NO_TAB;
      let template = null;
      try { template = many ? require('./tab-actions').selectionItems(m, many, meta.profile) : composeMenu(m, p.id, meta.profile, meta.W); } catch (e) { process.stderr.write(`tab menu: ${e.message}\n`); }
      if (!Array.isArray(template) || !template.length) template = menuItems(m, p.id);
      const win = meta.ctx && meta.ctx.win ? meta.ctx.win() : null;
      if (popup) popup(template, win);
      else require('electron').Menu.buildFromTemplate(template).popup(win ? { window: win } : {});
      return { ok: true };
    };
    // a page still loading answers only once it is done: the menu does not wait for it
    return meta.W?.tabs && !many ? Promise.race([require('./site-captions').probe(meta.W.tabs.wcOf(p.id)), new Promise(r => setTimeout(r, 150))]).then(show) : show();
  }));
}

/** Tests: fn(template, win) instead of the real menu (null: back to the real one; under ctx.isTest the default records). */
function _setPopup(fn) { popup = typeof fn === 'function' ? fn : null; }

module.exports = { register, menuItems, splitItems, _setPopup, _lastMenu: () => lastMenu };

// node split.js : every handler against a fake manager (no Electron).
if (require.main === module) {
  const assert = require('node:assert/strict');
  // a fake TabManager: tabs in strip order, one optional pair, calls recorded
  const fake = () => {
    const f = { ids: [1, 2, 3], active: 1, pair: null, calls: [], made: 0 };
    const rec = (name, ...a) => f.calls.push([name, ...a]);
    Object.assign(f, {
      activeId: () => f.active, has: id => f.ids.includes(id), spaceOf: id => (f.ids.includes(id) ? 'home' : null),
      list: () => ({ tabs: f.ids.map(id => ({ id, title: id === 3 ? 'x'.repeat(80) : 'Tab ' + id, url: 'https://t' + id + '.example/', ...(id === f.home ? { homeItem: true } : {}), ...(id === f.painted ? { internal: 'tasks' } : {}) })) }),
      splitOf: id => (f.pair && (f.pair.left === id || f.pair.right === id) ? { ...f.pair } : null),
      resolveRef: r => (r === '2' || r === 'two' ? 2 : null), recentTab: ex => { rec('recentTab', ex); return f.ids.find(id => !ex.includes(id)) ?? null; },
      create: o => { rec('create', o); const id = 10 + ++f.made; f.ids.push(id); return id; },
      split: (a, b, o) => { rec('split', a, b, o); f.pair = { left: a, right: b, ratio: 0.5 }; return { ok: true, left: a, right: b }; },
      unsplit: id => { rec('unsplit', id); const ok = !!f.splitOf(id); f.pair = null; return ok; },
      swapSplit: id => { rec('swapSplit', id); return !!f.splitOf(id); },
      setSplitRatio: (id, r) => { rec('ratio', id, r); return f.splitOf(id) ? Math.min(0.8, Math.max(0.2, r)) : null; },
      splitDrag: on => { rec('drag', on); return !on || !!f.pair; },
      close: id => { rec('close', id); f.ids = f.ids.filter(x => x !== id); return true; }
    });
    return f;
  };
  let M = fake();
  const P = { id: 'aaaaaaaa' }, h = {};
  tabsOf = Q => (Q === P ? M : null);
  composeMenu = (m, id) => menuItems(m, id); // the split rows are checked here; tab-actions checks the whole menu
  register({ isTest: true, handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepEqual(Object.keys(h).sort(), ['split:close', 'split:drag', 'split:new', 'split:ratio', 'split:swap', 'tabs:menu']);
  const win = { name: 'the window' };
  const call = (ch, p = {}, Q = P) => h[ch](p, { profile: Q, ctx: { win: () => win } });
  const last = name => M.calls.filter(c => c[0] === name).at(-1);

  // no window for the profile, bad payloads
  assert.equal(call('split:new', {}, { id: 'other' }).error, 'no-tab');
  for (const p of [{ with: '2' }, { with: 9 }]) assert.equal(call('split:new', p).error, 'no-tab', JSON.stringify(p));
  assert.equal(call('split:new', { with: 1 }).error, 'bad-input');
  for (const p of [{ ref: 2 }, { ref: '  ' }, { ref: 'x'.repeat(201) }]) assert.equal(call('split:new', p).error, 'bad-input', JSON.stringify(p));
  assert.equal(call('split:new', { ref: 'nothing' }).error, 'not-found');
  assert.equal(M.calls.length, 0, 'nothing happened');
  // With, ref and the most recent regular tab; no implicit Home split fallback.
  assert.deepEqual(call('split:new', { with: 3 }), { ok: true, left: 1, right: 3 }); assert.deepEqual(last('split'), ['split', 1, 3, {}]);
  assert.deepEqual(call('split:new', { ref: ' two ' }), { ok: true, left: 1, right: 2 });
  M.pair = { left: 1, right: 2, ratio: 0.5 };
  assert.deepEqual(call('split:new'), { ok: true, left: 1, right: 3 }, 're-pairs with a tab other than the current partner');
  assert.deepEqual(last('recentTab'), ['recentTab', [1, 2]]);
  M = fake(); M.ids = [1];
  assert.equal(call('split:new').error, 'not-found');
  assert(!last('create') && !last('split'), 'no tab is created when no regular partner exists');
  M.ids.push(0); M.home = 0;
  assert.equal(call('split:new').error, 'not-found');
  assert.equal(call('split:new', { with: 0 }).error, 'bad-input');
  assert.equal(splitItems(M, 1)[0].submenu.length, 0, 'Home is hidden from split choices');
  M.active = 0; assert.equal(call('split:new').error, 'bad-input');
  assert.deepEqual(menuItems(M, 0).map(i => i.label), ['Reload']);
  M.active = null; assert.equal(call('split:new').error, 'no-tab');
  M.ids.push(9); M.painted = 9; M.active = 1; // §223: a page the shell paints (Task manager) is refused like Home
  assert.equal(call('split:new', { with: 9 }).error, 'bad-input'); assert.ok(!splitItems(M, 1)[0].submenu.some(i => /Tab 9/.test(i.label)));
  M.active = 9; assert.equal(call('split:new').error, 'bad-input'); assert.deepEqual(splitItems(M, 9), []);

  // close (default: the focused side), swap, ratio, drag
  M = fake();
  assert.equal(call('split:close').error, 'not-found'); assert.equal(call('split:close', { id: 'x' }).error, 'bad-input');
  assert.equal(call('split:close', { id: 99 }).error, 'no-tab');
  M.pair = { left: 1, right: 2, ratio: 0.5 };
  assert.deepEqual(call('split:close'), { ok: true }); assert.deepEqual(last('unsplit'), ['unsplit', 1]);
  M.pair = { left: 1, right: 2, ratio: 0.5 };
  assert.deepEqual(call('split:close', { id: 2 }), { ok: true }); assert.deepEqual(last('unsplit'), ['unsplit', 2]);
  assert.equal(call('split:swap').error, 'not-found');
  M.pair = { left: 1, right: 2, ratio: 0.5 };
  assert.deepEqual(call('split:swap'), { ok: true }); assert.deepEqual(last('swapSplit'), ['swapSplit', 1]);
  for (const r of ['0.4', NaN, Infinity, null, undefined]) assert.equal(call('split:ratio', { ratio: r }).error, 'bad-input', String(r));
  assert.deepEqual(call('split:ratio', { ratio: 0.33 }), { ok: true }); assert.deepEqual(last('ratio'), ['ratio', 1, 0.33]);
  for (const a of ['true', 1, undefined]) assert.equal(call('split:drag', { active: a }).error, 'bad-input', String(a));
  assert.deepEqual([call('split:drag', { active: true }), call('split:drag', { active: false })], [{ ok: true }, { ok: true }]);
  M.pair = null;
  assert.equal(call('split:ratio', { ratio: 0.5 }).error, 'not-found'); assert.equal(call('split:drag', { active: true }).error, 'not-found');
  assert.deepEqual(call('split:drag', { active: false }), { ok: true }, 'ending a drag always works');

  // the tab menu: recorded (never a real menu in a test), Split with… lists the other tabs, clicks act on that tab
  for (const p of [{}, { id: '1' }, { id: 99 }]) assert.equal(call('tabs:menu', p).error, 'no-tab', JSON.stringify(p));
  let shown = null; _setPopup((t, w) => { shown = [t, w]; });
  assert.deepEqual(call('tabs:menu', { id: 1 }), { ok: true });
  assert.equal(shown[1], win, 'over the profile\'s own window');
  let t = shown[0];
  assert.deepEqual(t.map(i => i.label || i.type), ['Split with…', 'separator', 'Close tab'], 'no swap or leave outside a split');
  assert.deepEqual(t[0].submenu.map(i => i.label), ['Tab 2', 'x'.repeat(59) + '…']);
  assert.equal(t[0].submenu[1].label.length, 60);
  t[0].submenu[0].click(); assert.deepEqual(last('split'), ['split', 1, 2, undefined]);
  M.pair = { left: 1, right: 2, ratio: 0.5 };
  call('tabs:menu', { id: 2 }); t = shown[0];
  assert.deepEqual(t.map(i => i.label || i.type), ['Split with…', 'Swap sides', 'Leave split', 'separator', 'Close tab']);
  assert.deepEqual(t[0].submenu.map(i => i.label), [cut('x'.repeat(80))], 'the partner is not offered again');
  t[1].click(); t[2].click(); assert.deepEqual([last('swapSplit'), last('unsplit')], [['swapSplit', 2], ['unsplit', 2]]);
  t[4].click(); assert.deepEqual(last('close'), ['close', 2]);
  const n = M.calls.length; t[4].click(); t[1].click(); assert.equal(M.calls.length, n, 'a closed tab\'s menu does nothing');
  M.ids = Array.from({ length: 30 }, (_, i) => i + 1);
  call('tabs:menu', { id: 1 }); assert.equal(shown[0][0].submenu.length, 20, 'at most 20 tabs');
  M.ids = [1]; call('tabs:menu', { id: 1 }); assert.equal(shown[0][0].enabled, false, 'nothing to split with');
  _setPopup(null); popup = t2 => { lastMenu = t2; };
  call('tabs:menu', { id: 1 }); assert.equal(module.exports._lastMenu()[0].label, 'Split with…', 'the test default records the menu');
  // a page that never answers (it is still loading) does not hold the menu
  const captions = require('./site-captions'), probe = captions.probe; captions.probe = () => new Promise(() => {}); lastMenu = null;
  h['tabs:menu']({ id: 1 }, { profile: P, W: { tabs: { wcOf: () => ({}) } }, ctx: { win: () => win } }).then(r => {
    captions.probe = probe; assert.deepEqual(r, { ok: true }); assert.equal(lastMenu[0].label, 'Split with…');
    console.log('split self-check ok');
  }).catch(e => { console.error(e); process.exitCode = 1; });
}
