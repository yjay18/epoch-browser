// §121 offline: the chat's tabs move between the strip and the full chat tab's viewer, against real tab managers and fake views.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w9-viewer2-'));
let next = 0, loads = 0;
class Contents extends EventEmitter {
  constructor() { super(); this.id = ++next; this.url = ''; this.history = []; this.index = -1; this.mainFrame = {}; const c = this;
    this.navigationHistory = { canGoBack: () => c.index > 0, canGoForward: () => c.index < c.history.length - 1, getAllEntries: () => c.history.map(url => ({ url })), getEntryAtIndex: i => ({ url: c.history[i] }), getActiveIndex: () => c.index,
      restore: async h => { c.history = h.entries.map(e => e.url); c.index = h.index; c.url = c.history[c.index]; } }; }
  isDestroyed() { return !!this.destroyed; } getURL() { return this.url; } getTitle() { return 'Page ' + this.url; } isLoading() { return false; }
  isAudioMuted() { return false; } getZoomFactor() { return 1; } setWindowOpenHandler() {} focus() {} send() {} setZoomFactor() {} stop() {} setAudioMuted() {}
  loadURL(url) { loads++; this.url = url; this.history = this.history.slice(0, this.index + 1).concat(url); this.index = this.history.length - 1; return Promise.resolve(); } loadFile(file) { this.url = require('node:url').pathToFileURL(file).href; return Promise.resolve(); }
  reload() { loads++; queueMicrotask(() => this.emit('did-stop-loading')); }
  executeJavaScript(code) { assert.equal(code, 'window.EpochDocs?.leave() ?? true'); return Promise.resolve(true); }
  close() { this.destroyed = true; this.emit('destroyed'); }
}
class View {
  constructor(options) { this.webContents = new Contents(); this.webContents.session = options?.webPreferences?.session; this.visible = false; }
  setVisible(v) { this.visible = v; } getVisible() { return this.visible; } setBounds(b) { this.bounds = b; } getBounds() { return this.bounds || { x: 0, y: 81, width: 1100, height: 719 }; } setBackgroundColor() {}
}
require.cache[require.resolve('electron')] = { exports: { WebContentsView: View } };
const tabs = require('../tabs'), profiles = require('../profiles');
const tick = () => new Promise(r => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

async function ghostRegressions() {
  const src = fs.readFileSync(path.join(__dirname, '../ghost.js'), 'utf8');
  const functions = ['restore', 'surface', 'adopt', 'submerge', 'keep', 'release', 'toSpace'].map(name => {
    const start = src.indexOf('function ' + name + '('); if (start < 0) return ''; return src.slice(src.slice(start - 6, start) === 'async ' ? start - 6 : start, src.indexOf('\n/**', start));
  }).join('\n');
  const ghosts = new Map(), kept = new Map(), view = new View(), wc = view.webContents;
  await wc.loadURL('https://owner.test/');
  const made = [], A = { create: o => { made.push(o); return 10; }, viewOf: () => view, pageFor: () => ({ setGate() {} }), detach: () => view };
  const B = { create: () => assert.fail('hand-back reached the focused window'), activate: () => assert.fail('activated in the focused window') };
  let extension = false, seeded = false, restoreCalls = 0, fallbackCalls = 0, failRestore = false, resolveSeed, twinG;
  const ext = { inSession: () => extension, holdSession: () => () => {} };
  const env = { ghosts, kept, T: () => B, NOT_FOUND: { ok: false }, same: () => true, peeking: null, wire() {}, emitSoon() {},
    winOf: () => null, handleOf: g => ({ id: g.id }), seq: 10, clip: s => s, Promise, clearInterval, thumbTimer: null, area: () => ({}),
    require: name => { if (name === './contents-wait') return require('../contents-wait'); if (name === './extensions') return ext; if (name === './safe-browsing') return { watch() {} }; if (name === './page-document') return require('../page-document'); assert.fail(name); },
    open: o => {
      const ready = new Promise(r => resolveSeed = () => { seeded = true; r(); });
      twinG = { id: 40, profile: {}, manager: o.manager, twin: { ready }, wc: Object.assign(new EventEmitter(), {
        isDestroyed: () => false,
        navigationHistory: { restore: async () => { assert.ok(seeded); restoreCalls++; if (failRestore) throw Error('restore failed'); } },
        loadURL: async () => { assert.ok(seeded); fallbackCalls++; }
      }) };
      ghosts.set(twinG.id, twinG); return { id: twinG.id };
    }
  };
  const G = vm.runInNewContext('const adopting = new WeakMap();' + functions + ';({surface,adopt,submerge,keep,release,toSpace})', env);
  // Actual tab restoration + actual ghost adoption: a woken page keeps its pending refresh and readiness.
  const manager = tabs.createManager({ win: { getContentSize: () => [1000, 800], contentView: { addChildView() {}, removeChildView() {} } },
    spaces: { ids: () => ['home'], list: () => [{ id: 'home', name: 'Home' }], has: () => true, defaultId: () => 'home', sessionFor: () => ({}) },
    barHeight: 81, raiseShell() {}, onActive() {}, onSlash() {}, onChange() {} });
  manager.create();
  const history = { entries: [{ url: 'https://restore.test/back' }, { url: 'https://restore.test/' }], index: 1 };
  const pending = manager.create({ url: history.entries[1].url, history, lazy: true, activate: false }), pendingWC = manager.wcOf(pending);
  let finishRestore, finishRefresh, refreshes = 0, restorationReady = false;
  const restoreHistory = pendingWC.navigationHistory.restore;
  pendingWC.navigationHistory.restore = h => { restoreHistory(h); return new Promise(resolve => { finishRestore = resolve; }); };
  pendingWC.reload = () => { refreshes++; finishRefresh = () => pendingWC.emit('did-stop-loading'); };
  manager.activate(pending);
  const moved = G.adopt(pending, { manager });
  assert.ok(!manager.has(pending));
  assert.ok(moved.ready, 'adopted handles inherit restoration readiness');
  moved.ready.then(() => { restorationReady = true; });
  finishRestore(); await tick();
  assert.equal(refreshes, 1, 'adoption must not suppress the restored page refresh');
  assert.equal(restorationReady, false, 'adopted reads and hand-back wait for the refresh too');
  finishRefresh(); await moved.ready; assert.equal(restorationReady, true);
  assert.deepEqual(pendingWC.navigationHistory.getAllEntries(), history.entries, 'adoption retains back history');
  pendingWC.close(); manager.dispose();
  const g = { id: 1, profile: {}, manager: A, wc, view, space: 'home', listeners: [], kill() {}, hold() {} }; ghosts.set(1, g);
  assert.equal(G.surface(1, { activate: false }).tabId, 10, 'surface uses the origin manager after focus changes');
  assert.equal(made[0].view, view);
  assert.ok(G.submerge(1).ok, 'submerge detaches from the same manager');
  assert.ok(G.keep(1).ok); G.release(g); assert.ok(!wc.isDestroyed(), 'release leaves the owner page alive');
  const migration = [], M = { wcOf: () => wc, spaceOf: () => 'home', activeId: () => 10,
    listAll: () => ({ spaces: { home: { tabs: [{ id: 10 }] } } }), create: o => { migration.push(o); return 11; }, close: id => migration.push(id), move() {} };
  let disposed = false;
  assert.equal(G.toSpace({ profile: {}, manager: M, twin: { dispose: () => disposed = true } }, 10), 11);
  assert.ok(disposed && migration[0].history.entries.length === 1 && migration[1] === 10, 'twin release also stays with its origin manager');
  extension = true;
  let closed = 0;
  const origin = { wcOf: () => wc, spaceOf: () => 'home', close: () => closed++ };
  let pg = G.adopt(5, { manager: origin });
  assert.equal(G.adopt(5, { manager: origin }), null, '3: a pending extension transfer reserves its manager/tab pair');
  assert.ok(pg.ready && typeof pg.ready.then === 'function', 'adoption exposes cookie and history readiness');
  assert.equal(closed, 0, 'original remains during seeding');
  await tick(); assert.equal(restoreCalls, 0, 'history cannot request a page before cookie seeding');
  resolveSeed(); await pg.ready; assert.equal(restoreCalls, 1); assert.equal(fallbackCalls, 0); assert.equal(closed, 1);
  seeded = false; failRestore = true; pg = G.adopt(5, { manager: origin });
  await tick(); assert.equal(fallbackCalls, 0); resolveSeed(); await pg.ready;
  assert.equal(fallbackCalls, 1, 'fallback loading also waits for authentication cookies');
  seeded = false; pg = G.adopt(5, { manager: origin }); ghosts.delete(twinG.id); resolveSeed();
  await assert.rejects(pg.ready, /closed/, 'closing during seeding cancels restoration');
  assert.equal(restoreCalls, 2); assert.equal(fallbackCalls, 1); assert.equal(closed, 2, 'cancelled adoption leaves the original');
  seeded = false; pg = G.adopt(5, { manager: origin }); twinG.wc.loadURL = async () => { throw Error('offline'); }; resolveSeed();
  await assert.rejects(pg.ready, /offline/); assert.equal(closed, 2, 'failed restoration and fallback keep the original history');
  const { mock } = require('node:test');
  for (const failure of ['timeout', 'destroyed', 'render-process-gone']) {
    seeded = false; const before = restoreCalls;
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      pg = G.adopt(5, { manager: origin }); let error;
      const pending = pg.ready.catch(e => { error = e; });
      if (failure === 'timeout') mock.timers.tick(15001); else twinG.wc.emit(failure);
      await tick();
      assert.ok(error, `3: ${failure} bounds/cancels extension adoption`); await pending;
      assert.equal(closed, 2, '3: failed adoption keeps the original tab');
      resolveSeed(); await tick();
      assert.equal(restoreCalls, before, '3: late cookie seeding cannot restore or close a cancelled original');
    } finally { mock.timers.reset(); }
  }

  // Adoption readiness must retain background settling's cancellation and ownership guards.
  const start = src.indexOf('function handleOf('), documents = require('../page-document');
  const makeHandle = vm.runInNewContext(src.slice(start, src.indexOf('\n/**', start)) + ';handleOf', {
    require: name => { assert.equal(name, './page-document'); return documents; }
  });
  const adopted = { id: 99, wc: new Contents() }; let ready;
  adopted.handle = makeHandle(adopted);
  adopted.handle.ready = new Promise(resolve => { ready = resolve; });
  const controller = new AbortController(); let finished = false;
  const waiting = adopted.handle.settle({ signal: controller.signal }).finally(() => { finished = true; });
  controller.abort(); await tick(); assert.equal(finished, false, 'settle waits for adopted cookies and history');
  ready(); await assert.rejects(waiting, /stopped/, 'readiness does not discard the abort signal');
  await assert.rejects(adopted.handle.settle({ valid: () => false }), e => e.message === documents.RELOADING, 'readiness does not discard the ownership guard');
  const d = documents.track(adopted.wc); d.ownerMoves = 2; d.outsideMoves = 3;
  assert.equal(adopted.handle.ownerMoves(), 5, 'adopted handles retain both owner-move counters');
}

(async () => {
  if (process.argv[2] === 'ghost') { await ghostRegressions(); console.log('ghost readiness regression ok'); process.exit(0); }
  await profiles.init(root);
  const P = profiles.fallback(), CHAT = 'abcdefabcdefabcd';
  const win = Object.assign(new EventEmitter(), { contentView: { addChildView() {}, removeChildView() {} }, getContentSize: () => [1100, 800], isMinimized: () => false, isDestroyed: () => false });
  const sessions = { home: {}, work: {} };
  const spaces = { ids: () => ['home', 'work'], list: () => [{ id: 'home', name: 'Home' }, { id: 'work', name: 'Work' }], has: s => ['home', 'work'].includes(s), defaultId: () => 'home', sessionFor: space => sessions[space] };
  const m = tabs.createManager({ profile: P, win, spaces, barHeight: 81, raiseShell() {}, onActive() {}, onSlash() {}, onChange() {} });
  const W = { profile: P, win, tabs: m };
  const all = () => Object.values(m.listAll().spaces).flatMap(s => s.tabs), row = id => all().find(t => t.id === id);
  // Fake ghost manager: adopt takes the tab's own view out of the strip (as ghost.adopt does), surface puts it back.
  const ghosts = new Map(), saved = [];
  let gid = 0, busy = [], delayAdoption = false, seed;
  const timers = new Set();
  const timer = fn => { const t = { fn, unref() {} }; timers.add(t); return t; };
  const handle = (view, o) => {
    const g = { id: ++gid, view, wc: view.webContents, onEnd: o.onEnd, manager: o.manager || m, space: o.space };
    g.pg = { id: g.id, isGhost: true, url: () => g.wc.getURL(), title: () => g.wc.getTitle(), setGate() {}, settle: async () => {},
      restore: async (history, url) => { if (history) await g.wc.navigationHistory.restore(history); else await g.wc.loadURL(url); g.wc.emit('did-navigate'); },
      navigate: async url => { await g.wc.loadURL(url); g.wc.emit('did-navigate'); return { ok: true, url }; },
      close() { if (g.kept) return; g.closed = true; g.wc.close(); g.onEnd?.(); },
      get tabId() { return g.kept ? g.shownAs : g.viewerTabId; }, set tabId(v) { g.viewerTabId = v; } };
    ghosts.set(g.id, g); return g.pg;
  };
  const gm = {
    open: o => handle(new View(), o),
    adopt(tabId, o) {
      const manager = o.manager || m, wc = manager.wcOf(tabId), space = manager.spaceOf(tabId);
      if (!/^https?:/.test(wc?.getURL() || '')) return null;
      if ([...ghosts.values()].some(g => g.manager === manager && g.pg.originalTabId === tabId)) return null;
      if (delayAdoption) {
        const pg = handle(new View(), { ...o, space }), history = { entries: wc.navigationHistory.getAllEntries(), index: wc.navigationHistory.getActiveIndex() };
        pg.originalTabId = tabId;
        pg.ready = new Promise(resolve => seed = resolve).then(async () => { await pg.restore(history, wc.getURL()); manager.close(tabId, { quiet: true }); pg.originalTabId = null; });
        return pg;
      }
      let ready;
      const view = manager.detach(tabId, { onRestore: promise => { ready = promise; } });
      if (!view) return null;
      const pg = handle(view, { ...o, space }); pg.ready = ready; return pg;
    },
    surface(id) { const g = ghosts.get(id), tabId = g.manager.create({ url: g.wc.getURL() || undefined, space: g.space, view: g.view, activate: false }); g.shownAs = tabId; return { ok: true, tabId }; },
    keep(id) { ghosts.get(id).kept = true; return { ok: true }; }
  };
  const deps = { './ghost': { of: () => gm, contents: id => ghosts.get(id) }, './takeover': { ghostInfo: () => null, list: () => [{ tabs: busy }], stop() {}, pause() {} },
    './chat-store': { of: () => ({ getChat: async () => ({ ok: true, chat: { title: 'agent observability tools', viewerUrls: [] } }), saveViewer: (id, urls) => saved.push(urls) }) },
    './settings-store': { of: () => ({ get: () => .5, set() {} }) }, './tab-activity': require('../tab-activity'), './tab-groups': require('../tab-groups'), './tabs': tabs };
  const docs = require('../docs'), docStore = docs.create({ incognito: true });
  deps['./docs'] = { of: () => docStore, link: docs.link };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../chat-viewer.js'), 'utf8'), { module: mod, require: name => { assert.ok(deps[name], name); return deps[name]; }, URL, setTimeout: timer, clearTimeout: t => timers.delete(t), setImmediate, Promise });
  const V = mod.exports;
  const show = (source, ids) => V.showTabs(P, CHAT, W, source, V.showTargets(W, source, ids));
  assert.equal(typeof V.expand, 'function', 'the viewer can take a chat\'s tabs in');
  V.register({ handle() {}, raise() {} });

  async function regression(n) {
    const id = String(n).repeat(16), chatTab = m.create({ url: tabs.CHAT_URL, space: 'work' }), source = m.wcOf(chatTab);
    const s = V.session(P, id, W, source, n === 4 || n === 5 ? ['https://cold-a.test/', 'https://cold-b.test/'] : []);
    const history = { entries: [{ url: 'https://history.test/back' }, { url: 'https://history.test/current' }, { url: 'https://history.test/forward' }], index: 1 };
    if (n === 1) {
      const tab = m.create({ url: history.entries[1].url, history, space: 'work', activate: false }); await settle();
      delayAdoption = true; V.showTabs(P, id, W, source, [tab]); delayAdoption = false;
      let done = false; const back = V.collapse(P, W, id, source).then(ids => { done = true; return ids; });
      await settle(); assert.equal(done, false, '1: collapse waits for adoption readiness');
      assert.ok(m.has(tab), '1: original remains until transfer succeeds');
      seed(); const ids = await back;
      assert.equal(row(ids[0]).url, history.entries[1].url, '1: delayed collapse returns the page, never Home');
      assert.deepEqual(m.wcOf(ids[0]).navigationHistory.getAllEntries(), history.entries, '1: delayed collapse retains history');
      assert.ok(!m.has(tab));
    }
    if (n === 2) {
      const tab = m.create({ url: history.entries[1].url, history, space: 'work', activate: false }); await settle();
      m.activate(chatTab); assert.ok(await m.discard(tab)); assert.ok(row(tab).sleeping);
      const other = m.create({ url: 'https://history.test/other', space: 'work', activate: false });
      V.showTabs(P, id, W, source, [tab, other]);
      const cold = await V.collapse(P, W, id, source);
      assert.deepEqual(m.savedHistoryOf(cold[0]), history, '2: cold hand-back retains back and forward history');
      V.own(m, cold[0], id); m.activate(chatTab); await V.expand(P, W, id, chatTab);
      const pg = s.adapter(m).pageFor(s.state().pages.find(p => p.url === history.entries[1].url).id); await pg.ready;
      assert.deepEqual(ghosts.get(pg.id).wc.navigationHistory.getAllEntries(), history.entries, '2: waking restores the whole history');
      assert.equal(ghosts.get(pg.id).wc.navigationHistory.getActiveIndex(), 1); assert.equal(ghosts.get(pg.id).space, 'work');
    }
    if (n === 3) {
      source.setMaxListeners(0); // ten retained conversations share this fixture document
      for (let i = 0; i < 10; i++) {
        const conversation = 'a'.repeat(14) + String(i).padStart(2, '0'), ids = [];
        for (let j = 0; j < 8; j++) ids.push(m.create({ url: `https://idle${i}-${j}.test/`, space: 'work', activate: false }));
        V.showTabs(P, conversation, W, source, ids);
      }
      V.layout(W); assert.ok(timers.size >= 80, '3: hidden adopted pages receive idle timers');
      const live = [...ghosts.values()].filter(g => /^https:\/\/idle/.test(g.wc.getURL())); live[0].wc.unsaved = 'draft';
      for (const t of [...timers]) { timers.delete(t); t.fn(); } await settle();
      assert.equal(all().filter(t => /^https:\/\/idle/.test(t.url)).length, 80, '3: all hidden conversations return their idle pages');
      assert.ok(live.every(g => !g.wc.isDestroyed() && g.kept), '3: returned pages keep their live WebContents');
      assert.equal(live[0].wc.unsaved, 'draft');
      for (let i = 0; i < 10; i++) await V.closeChat(P, 'a'.repeat(14) + String(i).padStart(2, '0'));
    }
    if (n === 4) {
      m.setSpace('home'); m.close(chatTab); await settle();
      const back = all().filter(t => /cold-[ab]/.test(t.url));
      assert.equal(back.length, 2); assert.ok(back.every(t => t.space === 'work' && m.wcOf(t.id).session === sessions.work), '4: inactive chat returns cold pages to its originating space and session');
    }
    if (n === 5) {
      const back = await V.collapse(P, W, id, source);
      const lazy = back.find(tab => m.wcOf(tab).getURL() === '');
      assert.ok(lazy != null, '5: the unselected returned tab was never loaded');
      m.activate(chatTab); assert.equal(await V.expand(P, W, id, chatTab), 2, '5: expand adopts loaded and lazy returned pages');
      assert.ok(back.every(tab => !m.has(tab)), '5: no lazy tab is left behind');
      const pg = s.first(); await pg.ready;
      assert.match(pg.url(), /cold-[ab]/);
    }
    if (n === 6) {
      const { mock } = require('node:test');
      for (const stall of ['restore', 'refresh']) {
        const host = stall === 'restore' ? chatTab : m.create({ url: tabs.CHAT_URL, space: 'work' });
        const tab = m.create({ url: history.entries[1].url, history, space: 'work', lazy: true, activate: false }), wc = m.wcOf(tab), view = m.viewOf(tab);
        const later = m.create({ url: 'https://history.test/later', space: 'work', activate: false });
        wc.unsaved = 'live form';
        let finish;
        if (stall === 'restore') {
          const restore = wc.navigationHistory.restore;
          wc.navigationHistory.restore = h => { restore(h); return new Promise(resolve => { finish = resolve; }); };
        } else wc.reload = () => {};
        mock.timers.enable({ apis: ['setTimeout'] });
        try {
          m.activate(tab); await settle();
          V.showTabs(P, id, W, m.wcOf(host), [tab, later]);
          m.close(host); await settle();
          assert.ok(!m.has(host) && !m.has(tab), '1: Chat closes while transferred restoration is pending');
          mock.timers.tick(15001); await settle();
          const returned = all().find(t => m.viewOf(t.id) === view);
          assert.ok(returned, `1: ${stall} timeout returns the exact live view to the strip`);
          assert.equal(wc.unsaved, 'live form'); assert.ok(!wc.isDestroyed());
          assert.deepEqual(wc.navigationHistory.getAllEntries(), history.entries);
          assert.ok(all().some(t => t.url === 'https://history.test/later'), '1: a stalled first page never blocks subsequent hand-back');
          assert.ok(!wc.listeners('did-stop-loading').some(fn => fn.name === 'done'), '1: temporary readiness listeners are removed');
          finish?.(); await settle();
          m.activate(returned.id); assert.equal(view.getVisible(), true, '1: returned tabs can be shown');
        } finally { mock.timers.reset(); }
      }
    }
    if (n === 7) {
      const tab = m.create({ url: history.entries[1].url, history, space: 'work', activate: false }); await settle();
      V.own(m, tab, id); delayAdoption = true;
      try {
        assert.equal(await V.expand(P, W, id, chatTab), 1);
        const before = ghosts.size;
        assert.equal(await V.expand(P, W, id, chatTab), 0, '3: repeated Expand excludes the pending original');
        assert.equal(s.state().pages.length, 1, '3: repeated Expand adds no duplicate viewer page');
        assert.equal(ghosts.size, before, '3: repeated Expand creates no second twin');
        const ready = s.pages()[0].ready; seed(); await ready;
        assert.equal((await V.collapse(P, W, id, source)).length, 1, '3: hand-back creates exactly one tab');
      } finally { delayAdoption = false; }
    }
    await V.closeChat(P, id); if (m.has(chatTab)) m.close(chatTab); await settle();
    for (const t of all().filter(t => /history.test|cold-[ab]|idle[0-9]/.test(t.url))) m.close(t.id);
    m.setSpace('home');
    console.log('viewer regression ' + n + ' ok');
  }
  if (process.argv[2]) { await regression(Number(process.argv[2])); process.exit(0); }
  for (let n = 1; n <= 7; n++) await regression(n);

  // Run the Electron check with its real harness shape: bindTabs spreads the manager into a facade.
  const e2e = fs.readFileSync(path.join(__dirname, 'e2eW9Viewer2.js'), 'utf8');
  const windowCase = e2e.slice(e2e.indexOf('    // A second window'), e2e.indexOf("    check('W9 Viewer2 a web sender"));
  assert.ok(windowCase.includes('await viewer.closeChat'), 'the second-window deletion check is exercised');
  const full = m.create({ url: tabs.CHAT_URL }), made = new Set();
  let currentWindow = W;
  const mainExports = {
    windowOf: () => currentWindow,
    newWindow() {
      const win2 = Object.assign(new EventEmitter(), { ...win });
      const m2 = tabs.createManager({ profile: P, win: win2, spaces, barHeight: 81, raiseShell() {}, onActive() {}, onSlash() {}, onChange() {} });
      win2.close = () => { m2.dispose(); currentWindow = W; };
      currentWindow = { profile: P, win: win2, tabs: m2 }; tabs.setCurrent(m2);
    }
  };
  await vm.runInNewContext(`(async () => { ${windowCase} })()`, {
    tabs: { ...tabs, ...m }, P0: P, W, viewer: V, full, made, mainExports,
    url: p => 'https://window.test' + p, loaded: settle,
    check: (name, ok, info) => assert.ok(ok, name + ' :: ' + JSON.stringify(info)),
    require: name => { assert.equal(name, '../tabs'); return tabs; }
  });
  assert.equal(tabs.of(P), m, 'the original manager is current after second-window cleanup');
  for (const id of made) if (m.has(id)) m.close(id);
  m.close(full); await settle();

  // The docked chat opened four research tabs (one pinned later) and the owner has a tab of their own.
  const a = m.create({ url: 'https://agentops.test/' }), b = m.create({ url: 'https://braintrust.test/' }), c = m.create({ url: 'https://opik.test/' });
  const pinned = m.create({ url: 'https://pinned.test/' }), mine = m.create({ url: 'https://owner.test/' }), usedElsewhere = m.create({ url: 'https://used.test/' });
  for (const id of [a, b, c, pinned, usedElsewhere]) V.own(m, id, CHAT);
  const group = m.group([a, b, c], { name: 'Agent observability tools' }); m.pin(pinned, true);
  await m.wcOf(b).loadURL('https://braintrust.test/pricing'); // two history entries, no reload expected later
  const viewB = m.viewOf(b);
  busy = [usedElsewhere];
  m.activate(c); m.activate(b); await new Promise(r => setTimeout(r, 5));
  const chatTab = m.create({ url: tabs.CHAT_URL }), source = m.wcOf(chatTab);
  assert.equal(row(chatTab).internal, 'chat'); const loadsBefore = loads;

  // Expand: the chat's own tabs move into its viewer in strip order; the most recently used one is shown.
  assert.equal(await V.expand(P, W, 'ffffffffffffffff', chatTab), 0, 'another chat\'s expand moves nothing');
  assert.equal(await V.expand(P, W, CHAT, chatTab), 3);
  const session = () => V.session(P, CHAT, W, source), st = () => session().state();
  assert.deepEqual(st().pages.map(p => new URL(p.url).host), ['agentops.test', 'braintrust.test', 'opik.test'], 'research group moves in, in order');
  assert.equal(st().pages.find(p => p.id === st().active).url, 'https://braintrust.test/pricing', 'the most recently used tab is shown');
  assert.ok(![a, b, c].some(id => m.has(id)) && m.groupOf(group) === null, 'they left the strip and their group');
  assert.ok(m.has(pinned) && m.has(mine) && m.has(usedElsewhere), 'pinned, owner and busy tabs stay');
  const pageB = st().pages.find(p => p.url.includes('braintrust')), ghostB = ghosts.get(pageB.ghostId);
  assert.equal(ghostB.view, viewB, 'adopting keeps the same view');
  assert.equal(ghostB.pg.sendTabId, b, 'the adopted handle retains its original Send-time tab identity');
  assert.equal(loads, loadsBefore, 'adopting never reloads'); assert.equal(pageB.back, true, 'history kept');

  // The full chat tab closes: every page goes back to the strip as the chat's group (live views kept), nothing closed.
  m.close(chatTab); await settle();
  const back = all().filter(t => /agentops|braintrust|opik/.test(t.url));
  assert.equal(back.length, 3, 'closing the chat tab returns its pages');
  assert.equal(m.viewOf(back.find(t => t.url.includes('braintrust')).id), viewB, 'the returned tab is the same page');
  const g2 = m.groupOf(back[0].group);
  assert.ok(g2 && g2.name === 'Agent observability tools' && g2.tabs.length === 3, 'grouped as the chat\'s research again');
  assert.deepEqual(saved.at(-1), [], 'its viewer keeps no URLs once they are tabs');
  assert.ok(back.every(t => V.ownerOf(m, t.id) === CHAT), 'still the chat\'s tabs');

  // Expand again, then go back to the dock: same round trip, and the shown page comes to the front.
  const chatTab2 = m.create({ url: tabs.CHAT_URL }), source2 = m.wcOf(chatTab2);
  assert.equal(await V.expand(P, W, CHAT, chatTab2), 3, 'ownership survives the move');
  const s2 = V.session(P, CHAT, W, source2), shownUrl = s2.state().pages.find(p => p.id === s2.state().active).url;
  const returned = await V.collapse(P, W, CHAT, source2);
  assert.equal(returned.length, 3); assert.equal(row(m.activeId()).url, shownUrl, 'collapse shows the viewer\'s page');
  assert.ok(m.groupOf(row(returned[0]).group)?.tabs.length === 3);

  // show_tabs beside an Epoch split: the page beside joins first, the split dissolves into one pane with tabs.
  const beside = m.create({ url: 'https://beside.test/' }), x = m.create({ url: 'https://x.test/' }), y = m.create({ url: 'https://y.test/' });
  m.activate(chatTab2); assert.ok(m.split(chatTab2, beside).ok); assert.ok(m.splitOf(chatTab2));
  assert.throws(() => V.showTabs(P, CHAT, W, m.wcOf(mine) || source2, [x]), /full chat/, 'only a full chat tab has a viewer');
  assert.throws(() => V.showTabs(P, CHAT, W, source2, [pinned]), /pinned/);
  assert.throws(() => V.showTabs(P, CHAT, W, source2, [usedElsewhere]), /in use/);
  busy = [beside];
  assert.throws(() => show(source2, [x, y]), /in use/, 'an implicit split partner used by another task stays put');
  assert.ok(m.has(beside) && m.has(x)); busy = [];
  assert.throws(() => V.showTabs(P, CHAT, W, source2, [x, y]), /changed/, 'the move cannot silently add an unapproved split partner');
  const shown = show(source2, [x, y]);
  assert.equal(shown.ok, true); assert.equal(m.splitOf(chatTab2), null, 'the split dissolved');
  assert.deepEqual(s2.state().pages.map(p => new URL(p.url).host), ['beside.test', 'x.test', 'y.test'], 'the page beside is the first viewer tab');
  assert.equal(s2.state().pages.find(p => p.id === s2.state().active).url, 'https://y.test/'); assert.equal(m.activeId(), chatTab2);

  // Idle adopted pages return to the strip with their live state, then expand back in.
  const adopted = s2.pages()[0], adoptedContents = ghosts.get(adopted.id).wc;
  adoptedContents.unsaved = 'draft'; V.layout(W);
  const pendingTimers = [...timers]; timers.clear(); for (const t of pendingTimers) t.fn();
  assert.ok(!adoptedContents.isDestroyed(), 'idle sleep cannot destroy an adopted page');
  await settle();
  assert.ok(all().some(t => m.wcOf(t.id) === adoptedContents), 'idle adopted page returned to the strip');
  assert.equal(adoptedContents.unsaved, 'draft');
  busy = [usedElsewhere]; m.activate(chatTab2); await V.expand(P, W, CHAT, chatTab2);

  // A full viewer hands its oldest owner page back to the strip instead of closing it.
  const many = []; for (let i = 0; i < 6; i++) many.push(m.create({ url: `https://many${i}.test/`, activate: false }));
  V.showTabs(P, CHAT, W, source2, many);
  assert.equal(s2.state().pages.length, V.CAP); assert.ok(all().some(t => t.url === 'https://beside.test/'), 'evicted owner page went back to the strip');
  // Deleting the chat: pages that were tabs go back, pages the chat opened close.
  const opened = s2.open('https://chat-opened.test/', true); await opened.navigate('https://chat-opened.test/');
  const count = all().filter(t => /many|x\.test|y\.test/.test(t.url)).length;
  await V.closeChat(P, CHAT);
  assert.equal(all().filter(t => /many|x\.test|y\.test/.test(t.url)).length, count + V.CAP - 1, 'adopted pages return on delete');
  assert.ok(ghosts.get(opened.id).closed && !all().some(t => t.url.includes('chat-opened')), 'chat-opened pages close on delete');

  // More than eight owned tabs: revisiting the first keeps it selected, without changing strip order.
  const capChat = m.create({ url: tabs.CHAT_URL }), capSource = m.wcOf(capChat), capIds = [];
  for (let i = 0; i < 9; i++) { const id = m.create({ url: `https://cap${i}.test/`, activate: false }); capIds.push(id); V.own(m, id, CHAT); }
  await new Promise(r => setTimeout(r, 5)); m.activate(capIds[0]); m.activate(capChat);
  assert.equal(await V.expand(P, W, CHAT, capChat), 8);
  const capped = V.session(P, CHAT, W, capSource).state();
  assert.equal(capped.pages.find(p => p.id === capped.active).url, 'https://cap0.test/', 'the most recent tab survives the cap');
  assert.deepEqual(capped.pages.map(p => new URL(p.url).host), ['cap0.test', ...Array.from({ length: 7 }, (_, i) => `cap${i + 2}.test`)]);
  await V.closeChat(P, CHAT); for (const id of all().filter(t => /cap[0-9]/.test(t.url)).map(t => t.id)) m.close(id);

  // Docs share the strip with adopted pages but never become ghosts or hand-back tabs.
  const MIX = 'dddddddddddddddd', mix = V.session(P, MIX, W, capSource);
  const doc = docStore.add({ title: 'Research report', markdown: 'Local text' });
  mix.doc(doc.id);
  const docEntry = mix.state().pages[0], docTab = m.create({ url: tabs.normalizeInput(docs.link(doc.id)).url, activate: false });
  V.own(m, docTab, MIX);
  assert.equal(await V.expand(P, W, MIX, capChat), 0, 'Docs tabs are excluded from adoption');
  assert.throws(() => V.showTabs(P, MIX, W, capSource, [docTab]), /web pages/);
  const mixedTabs = [0, 1].map(i => m.create({ url: `https://mixed${i}.test/`, activate: false }));
  const mixedViews = mixedTabs.map(id => m.viewOf(id));
  V.showTabs(P, MIX, W, capSource, mixedTabs); mix.doc(doc.id);
  assert.equal(mix.state().pages.length, 3); assert.equal(mix.state().active, docEntry.id);
  assert.equal(mix.activeId, null); assert.equal(mix.pages().length, 2);
  assert.ok(!mix.owns(docEntry.id) && !mix.adapter(m).list().tabs.some(t => t.id === docEntry.id));
  const mixedBack = await V.collapse(P, W, MIX, capSource);
  assert.equal(mixedBack.length, 2); assert.equal(m.groupOf(row(mixedBack[0]).group).tabs.length, 2);
  assert.ok(mixedBack.every((id, i) => m.viewOf(id) === mixedViews[i]));
  assert.equal(mix.state().pages.length, 1); assert.equal(mix.state().pages[0].docId, doc.id);
  assert.equal(all().filter(t => t.internal === 'docs').length, 1, 'hand-back creates no Docs tab');
  assert.equal(await V.expand(P, W, MIX, capChat), 2, 'web pages rejoin the existing doc strip');
  m.close(capChat); await settle();
  assert.equal(all().filter(t => /mixed[01]/.test(t.url)).length, 2, 'closing a mixed host returns only its web pages');
  assert.equal(all().filter(t => t.internal === 'docs').length, 1);
  assert.ok(saved.every(urls => urls.every(url => /^https?:/.test(url))), 'Docs never enter saved viewer URLs');
  m.close(docTab); await settle();

  // Adding a Doc at capacity uses viewer2 eviction: the adopted page returns alive.
  const docCapTab = m.create({ url: tabs.CHAT_URL }), docCapSource = m.wcOf(docCapTab);
  const docCap = V.session(P, MIX, W, docCapSource);
  const docCapIds = Array.from({ length: 8 }, (_, i) => m.create({ url: `https://doccap${i}.test/`, activate: false }));
  const evictedView = m.viewOf(docCapIds[0]); V.showTabs(P, MIX, W, docCapSource, docCapIds);
  docCap.doc(doc.id); await settle();
  assert.equal(docCap.state().pages.length, V.CAP);
  assert.ok(all().some(t => m.viewOf(t.id) === evictedView) && !evictedView.webContents.isDestroyed());
  await V.closeChat(P, MIX);
  assert.equal(all().filter(t => /doccap[0-9]/.test(t.url)).length, 8, 'deleting a mixed chat returns every adopted page');

  // show_tabs consent: tabs the chat opened move without a card; the owner's tabs need an owner ask or a Yes; the dock has no viewer.
  const actions = require('../tab-actions'), takeover = require('../takeover'), realList = takeover.list;
  takeover.list = () => [{ state: 'running', tabs: [usedElsewhere] }];
  const o1 = m.create({ url: 'https://own1.test/', activate: false }), o2 = m.create({ url: 'https://own2.test/', activate: false }), c1 = m.create({ url: 'https://chat1.test/', activate: false });
  const run = async ({ ids, owns = [], tainted = false, asked = true, answer = true, show = () => ({ ok: true }), showTargets, taskId }) => {
    const cards = [], moved = [];
    const edit = actions.chatTurn(P, m, { tainted: () => tainted, ownerAsked: () => asked, confirm: async req => { cards.push(req); return typeof answer === 'function' ? answer() : answer; }, chatOwns: id => owns.includes(id), showTargets, taskId, show: show && (list => { moved.push(...list); return show(list); }) });
    const result = await edit.call('show_tabs', { ids }).catch(e => e.message);
    return { result, cards, moved };
  };
  let r = await run({ ids: [c1], owns: [c1], tainted: true, asked: false });
  assert.ok(r.result.ok && !r.cards.length && r.moved[0] === c1, 'the chat\'s own tab: no card even after page content');
  r = await run({ ids: [o1, o2], asked: true });
  assert.ok(r.result.ok && !r.cards.length, 'owner asked, nothing untrusted: no card');
  r = await run({ ids: [o1, c1], owns: [c1], tainted: true });
  assert.ok(r.cards.length === 1 && r.cards[0].detail.includes('own1.test') && r.cards[0].action === 'show_tabs' && r.result.ok, 'an owner tab after page content asks Yes, listing it');
  r = await run({ ids: [o1], asked: false, answer: false });
  assert.ok(r.cards.length === 1 && /declined/.test(r.result) && !r.moved.length, 'not asked by the owner: card; No moves nothing');
  r = await run({ ids: [o1], show: null }); assert.match(r.result, /full chat tab/, 'the dock has no viewer');
  r = await run({ ids: [pinned] }); assert.match(r.result, /pinned/);
  r = await run({ ids: [usedElsewhere] }); assert.match(r.result, /agent is using/);
  for (const state of ['paused', 'ended']) {
    takeover.list = () => [{ id: 'other', state, tabs: [usedElsewhere] }];
    r = await run({ ids: [usedElsewhere] }); assert.ok(r.result.ok, state + ' tasks do not prevent show_tabs');
  }
  takeover.list = () => [{ state: 'running', tabs: [usedElsewhere] }];
  r = await run({ ids: [1, 2, 3, 4, 5, 6, 7, 8, 9] }); assert.match(r.result, /one to eight/);
  // a tab changing while the card waits cancels the move
  const racing = actions.chatTurn(P, m, { tainted: () => true, ownerAsked: () => true, confirm: async () => { m.pin(o2, true); return true; }, show: () => assert.fail('moved after a change') });
  assert.match(await racing.call('show_tabs', { ids: [o2] }).catch(e => e.message), /changed/);

  // The full target set participates in consent, task checks and post-card site revalidation.
  const consentChat = m.create({ url: tabs.CHAT_URL }), consentSource = m.wcOf(consentChat);
  m.activate(consentChat); const splitOwner = m.create({ url: 'https://split-owner.test/', activate: false });
  assert.ok(m.split(consentChat, splitOwner).ok);
  const targets = ids => V.showTargets(W, consentSource, ids);
  r = await run({ ids: [c1], owns: [c1], tainted: true, asked: false, showTargets: targets, answer: false });
  assert.ok(r.cards.length === 1 && r.cards[0].detail.includes('split-owner.test') && /Show 2 tabs/.test(r.cards[0].question) && !r.moved.length, 'an implicit owner partner needs consent even for chat-owned requested tabs');
  takeover.list = () => [{ id: 'request', state: 'running', tabs: [splitOwner] }, { id: 'other', state: 'pausing', tabs: [] }];
  r = await run({ ids: [c1], owns: [c1], showTargets: targets, taskId: 'request' });
  assert.ok(r.result.ok && r.moved.includes(splitOwner), 'the requesting task may move its own Send-time split page');
  takeover.list = () => [{ id: 'request', state: 'running', tabs: [splitOwner] }, { id: 'other', state: 'pausing', tabs: [splitOwner] }];
  r = await run({ ids: [c1], showTargets: targets, taskId: 'request' });
  assert.match(r.result, /agent is using/, 'the exemption never covers another task');
  takeover.list = () => [];
  r = await run({ ids: [c1], owns: [c1], tainted: true, showTargets: targets, answer: () => { takeover.list = () => [{ id: 'other', state: 'pausing', tabs: [splitOwner] }]; return true; } });
  assert.match(r.result, /in use/, 'the partner becoming busy while the card waits cancels the move');
  takeover.list = () => [];
  r = await run({ ids: [o1], tainted: true, answer: async () => { await m.wcOf(o1).loadURL('https://private.test/'); m.wcOf(o1).emit('did-navigate', {}, 'https://private.test/'); return true; } });
  assert.match(r.result, /changed/, 'a Show Yes for one site cannot move a different site');
  assert.ok(!r.moved.length && m.has(o1));
  m.unsplit(consentChat);
  takeover.list = realList;
  // A closing window only closes its pages (session restore keeps their URLs).
  const chatTab3 = m.create({ url: tabs.CHAT_URL }), z = m.create({ url: 'https://z.test/', activate: false });
  m.activate(chatTab3); V.showTabs(P, CHAT, W, m.wcOf(chatTab3), [z]);
  win.isDestroyed = () => true; m.wcOf(chatTab3).close(); await settle();
  assert.ok(!all().some(t => t.url === 'https://z.test/'), 'no tabs appear while the window goes'); win.isDestroyed = () => false;

  // The model is steered off /split in the full chat.
  await assert.rejects(require('../command-sources').run(P, { command: '/split' }, { fullChat: true }), /show_tabs, not \/split/);
  const plugin = JSON.parse(fs.readFileSync(path.join(__dirname, '../plugin-starters/skill-browsing/epoch-plugin.json'), 'utf8'));
  assert.ok(JSON.stringify(plugin).includes('"show_tabs"') && require('../skill-format').APIS.includes('show_tabs'));

  // Expanding the dock opens the full chat tab on the dock's own conversation (the expand bug), a new chat on a new chat.
  const store = fs.readFileSync(path.join(__dirname, '../chat-store.js'), 'utf8');
  const slice = store.slice(store.indexOf('  const moveArgs ='), store.indexOf('  ready = new Promise'));
  assert.ok(slice.length > 100, 'expand carries the chat');
  const sends = [], activated = [], closed = [], collapsed = [], docked = [];
  const wcFake = (loading = false) => Object.assign(new EventEmitter(), { isDestroyed: () => false, isLoading: () => loading, getURL: () => loading ? '' : 'epoch://chat', send: (ch, d) => sends.push(d),
    executeJavaScript: async code => { const p = JSON.parse(code.slice('window.epochShowChat('.length, -1)); sends.push({ kind: p.chatId ? 'show' : 'show-new', ...p }); return canBind; } });
  let canLeave = true, canBind = true;
  let shownIn = null, opened2 = 0; const tabWc = { 30: wcFake(), 31: wcFake(true), 12: wcFake() };
  const fakeTabs = { openChat: () => { opened2++; return 30; }, activate: id => activated.push(id), wcOf: id => tabWc[id], idOf: () => 12, activeId: () => 12, lastWebTab: () => 5, has: () => true, close: id => closed.push(id) };
  const ctx = { openDock: async () => docked.push(1) }, Wx = { tabs: fakeTabs, dock: { webContents: wcFake() } };
  let expansions = 0;
  const fake = { viewer: { shownIn: () => shownIn, expand: async () => { expansions++; return 0; }, fullSender: (_W, s) => s === 'full', collapse: async (...a) => collapsed.push(a) } };
  const make = vm.runInNewContext(`(function(){ ${slice}; return { expand, collapse }; })`, { AbortController, MAX_TEXT: 16000, idArg: v => (typeof v === 'string' && /^[a-f0-9]{16}$/.test(v) ? v : null),
    find: id => id === CHAT, bad: message => ({ ok: false, error: 'bad-input', message }), tabsOf: () => fakeTabs, prof: P, ctx, require: name => { if (name === './contents-wait') return require('../contents-wait'); if (name === './docs') return { beforeLeave: async () => canLeave }; assert.equal(name, './chat-viewer'); return fake.viewer; } });
  const C = make();
  assert.equal((await C.expand({ chatId: CHAT }, Wx, 'dock')).ok, true);
  assert.deepEqual({ ...sends.at(-1) }, { kind: 'show', chatId: CHAT, draft: '' }, 'the full chat tab is told which chat to show');
  canBind = false; const beforeRejected = expansions;
  assert.equal((await C.expand({ chatId: CHAT }, Wx, 'dock')).ok, false);
  assert.equal(expansions, beforeRejected, 'rejected conversation binds never adopt research'); canBind = true;
  shownIn = 12; await C.expand({ chatId: CHAT, draft: 'half typed' }, Wx, 'dock');
  assert.ok(activated.includes(12) && opened2 === 2 && sends.at(-1).draft === 'half typed', 'a tab already showing it is focused');
  shownIn = null; await C.expand({ chatId: null }, Wx, 'dock'); assert.equal(sends.at(-1).kind, 'show-new', 'a brand-new chat stays new');
  fakeTabs.openChat = () => 31; const n = sends.length, beforeLoading = expansions, loadingExpand = C.expand({ chatId: CHAT }, Wx, 'dock');
  assert.equal(sends.length, n, 'a loading chat tab hears it once loaded'); assert.equal(expansions, beforeLoading);
  tabWc[31].emit('did-finish-load'); await loadingExpand; assert.equal(sends.at(-1).chatId, CHAT);
  const closingExpand = C.expand({ chatId: CHAT }, Wx, 'dock'), beforeClosed = expansions;
  tabWc[31].emit('destroyed'); assert.equal((await closingExpand).ok, false); assert.equal(expansions, beforeClosed);
  // Failed initial loads, silent renderer binds, and replaced Expand calls always settle without moving research.
  const { mock } = require('node:test');
  for (const failure of ['load-timeout', 'load-failed', 'bind-timeout', 'reload', 'crash', 'superseded']) {
    const wc = tabWc[32] = wcFake(failure.startsWith('load'));
    fakeTabs.openChat = () => 32;
    let answer;
    if (!failure.startsWith('load')) wc.executeJavaScript = () => new Promise(resolve => { answer = resolve; });
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let result;
      const pending = C.expand({ chatId: CHAT }, Wx, 'dock').then(r => { result = r; });
      await tick(); const moved = expansions;
      if (failure === 'load-failed') wc.emit('did-fail-load', {}, -105, 'DNS', '', true);
      else if (failure === 'reload') wc.emit('did-start-loading');
      else if (failure === 'crash') wc.emit('render-process-gone');
      else if (failure === 'superseded') {
        wc.executeJavaScript = async () => true;
        assert.equal((await C.expand({ chatId: CHAT }, Wx, 'dock')).ok, true);
      } else mock.timers.tick(15001);
      await tick();
      assert.equal(result?.ok, false, `2: ${failure} releases Expand`); await pending;
      assert.equal(expansions, moved + (failure === 'superseded' ? 1 : 0));
      answer?.(true); await tick();
      assert.equal(expansions, moved + (failure === 'superseded' ? 1 : 0), '2: late bind answers cannot adopt research');
      for (const event of ['did-finish-load', 'did-fail-load', 'destroyed', 'render-process-gone', 'did-start-loading']) assert.equal(wc.listenerCount(event), 0, '2: wait listeners are removed');
      wc.isLoading = () => false; wc.getURL = () => 'epoch://chat'; wc.executeJavaScript = async () => true;
      assert.equal((await C.expand({ chatId: CHAT }, Wx, 'dock')).ok, true, '2: a later Expand can retry');
    } finally { mock.timers.reset(); }
  }
  for (const bad of [{ chatId: 'x' }, { chatId: CHAT, extra: 1 }, { draft: 5 }, null]) assert.equal((await C.expand(bad, Wx, 'dock')).ok, false, JSON.stringify(bad));
  assert.equal((await C.collapse({ chatId: CHAT }, Wx, 'dock')).error, 'forbidden', 'only the full chat tab goes back to the dock');
  canLeave = false;
  assert.equal((await C.collapse({ chatId: CHAT }, Wx, 'full')).ok, false);
  assert.ok(!collapsed.length && !docked.length && !closed.length, 'failed Doc saves leave the full chat and web pages in place');
  canLeave = true;
  assert.equal((await C.collapse({ chatId: CHAT }, Wx, 'full')).ok, true);
  assert.ok(collapsed.length === 1 && docked.length === 1 && closed.includes(12) && activated.includes(5) && sends.at(-1).chatId === CHAT, 'collapse returns pages, opens the dock on the chat and closes the tab');
  // the pages' own wiring
  const page = fs.readFileSync(path.join(__dirname, '../pages/chat.js'), 'utf8');
  assert.ok(/api\.expand\(S\.chatId/.test(page) && /kind === 'show-new'/.test(page), 'the dock sends its chat; the tab shows a new chat for a new one');
  await ghostRegressions();
  console.log('w9-viewer2 self-check ok');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
