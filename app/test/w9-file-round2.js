// Production managers/controllers with fake Electron surfaces; no Electron launch or owner files.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const tabs = require('../tabs'), local = require('../local-file-session'), sessions = require('../session');
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-file-round2-')));
const url = p => pathToFileURL(p).href, tick = () => new Promise(r => setImmediate(r));
const P = { id: 'file-round2' }, webSession = { partition: 'persist:fixture-web' }, managers = [], windows = [];
let sequence = 0, holdWebLoad = null;
class WC extends EventEmitter {
  constructor(prefs) {
    super(); this.setMaxListeners(30); // Repeated adoption plus pending restoration observes the same renderer.
    this.id = ++sequence; this.session = prefs.session; this.url = ''; this.dead = false; this.muted = false;
    this.entries = []; this.index = -1; this.loads = []; this.mainFrame = { url: '', framesInSubtree: [] };
    this.navigationHistory = {
      getAllEntries: () => this.entries, getActiveIndex: () => this.index,
      canGoBack: () => this.index > 0, canGoForward: () => this.index < this.entries.length - 1,
      goBack: () => { this.url = this.entries[--this.index].url; }, goForward: () => { this.url = this.entries[++this.index].url; },
      restore: async h => { this.entries = h.entries; this.index = h.index; this.url = h.entries[h.index].url; this.emit('did-start-navigation', { isMainFrame: true, url: this.url }); await this.restoreWait; }
    };
  }
  loadURL(u) {
    this.url = u; this.mainFrame.url = u; this.loads.push(u); this.entries = [{ url: u }]; this.index = 0;
    return /^https:/.test(u) && holdWebLoad ? holdWebLoad : Promise.resolve();
  }
  reload() { this.reloads = (this.reloads || 0) + 1; this.emit('did-start-navigation', { isMainFrame: true, url: this.url }); queueMicrotask(() => this.emit('did-stop-loading')); }
  loadFile() { return Promise.resolve(); }
  isDestroyed() { return this.dead; } getURL() { return this.url; } getTitle() { return ''; } isLoading() { return false; }
  close() { this.dead = true; this.emit('destroyed'); } focus() {} send() {} getZoomFactor() { return 1; }
  setWindowOpenHandler(fn) { this.popup = fn; } isAudioMuted() { return this.muted; } setAudioMuted(v) { this.muted = v; }
}
class View {
  constructor(o = {}) { this.prefs = o.webPreferences || {}; this.webContents = o.webContents || new WC(this.prefs); }
  setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; } setVisible(v) { this.visible = v; }
  getVisible() { return this.visible; } setBackgroundColor() {} setBorderRadius() {}
}
const electronPath = require.resolve('electron'), previous = require.cache[electronPath];
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { WebContentsView: View, session: { fromPartition(partition) {
  const ses = { partition, protocol: { handle: (_s, fn) => { ses.serve = fn; } }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, on() {} };
  for (const method of ['clearStorageData', 'clearCache', 'clearAuthCache', 'closeAllConnections']) ses[method] = async () => {};
  return ses;
} } } };
function manager() {
  const children = [], win = { getContentSize: () => [1000, 800], isDestroyed: () => false, isFocused: () => false,
    contentView: { addChildView(v) { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); children.push(v); },
      removeChildView(v) { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); } } };
  const m = tabs.createManager({ profile: P, win, spaceNames: ['home'], sessionFor: () => webSession,
    onChange() {}, onActive() {}, onSlash() {}, raiseShell() {}, barHeight: 81 });
  managers.push(m); const W = { profile: P, tabs: m, win, children, shellView: new View() }; windows.push(W); return W;
}
const A = path.join(root, 'A'), B = path.join(root, 'B'); fs.mkdirSync(A); fs.mkdirSync(B);
const own = url(path.join(A, 'index.html')), secret = url(path.join(B, 'secret.html'));
fs.writeFileSync(path.join(A, 'index.html'), 'inside'); fs.writeFileSync(path.join(B, 'secret.html'), 'outside');
async function status(ses, target) { const r = await ses.serve(new Request(target)); await r.arrayBuffer(); return r.status; }
function restore(m, body) {
  const source = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  const scope = { m, body, Set, require: name => require(path.resolve(__dirname, '..', name)) };
  vm.runInNewContext(source.slice(source.indexOf('function restore(m,'), source.indexOf('/** P\'s window is gone:')) + '\nrestore(m, body);', scope);
}
async function moving() {
  const source = manager(), dest = manager(), m = source.tabs, n = dest.tabs;
  m.create({ url: 'https://stay.test/' });
  const id = m.create({ url: own }), original = m.wcOf(id), view = m.viewOf(id), ses = original.session;
  m.navigate(id, secret); // two owner roots must survive the move
  original.entries = [{ url: own }, { url: secret }]; original.index = 1;
  m.navigate(id, 'https://boundary.test/'); await tick();
  m.back(id); await tick();
  const liveView = m.viewOf(id), live = m.wcOf(id), loads = live.loads.length;
  // Use the actual tab action, including detach/create and destination activation.
  const r = await require('../tab-actions').act(P, m, 'move-window', { id, ctx: { newWindow(_p, fill) { fill(n); return { ok: true }; } } });
  a.equal(r.ok, true);
  const moved = n.activeId();
  a.equal(n.viewOf(moved), liveView, '#1: the same view moves'); a.equal(n.wcOf(moved), live);
  a.equal(live.loads.length, loads, 'adoption never reloads or opens a file');
  a.equal(m.has(id), false); a.equal(source.children.includes(liveView), false, 'source removes its child view');
  a.equal(source.children.includes(view), false); a.equal(dest.children.includes(liveView), true);
  a.deepEqual(live.entries, [{ url: own }, { url: secret }]);
  a.equal(await status(ses, own), 200); a.equal(await status(ses, secret), 200);
  m.dispose(); a.equal(await status(ses, own), 200, 'source no longer owns cleanup');
  n.forward(moved); await tick(); a.equal(n.wcOf(moved).getURL(), 'https://boundary.test/', 'boundary history moves too');
  n.back(moved); await tick(); a.equal(n.wcOf(moved).session, ses);
  n.close(moved, { quiet: true }); a.equal(await status(ses, own), 403); a.equal(await status(ses, secret), 403);
  n.dispose(); a.equal(await status(ses, own), 403, 'no unmanaged grants after disposal');
  // Moving a refused target must not become an owner open.
  const s = manager(), d = manager(), parent = s.tabs.create({ url: own }), parentWC = s.tabs.wcOf(parent);
  parentWC.emit('input-event', {}, { type: 'mouseDown' }); parentWC.popup({ url: secret, disposition: 'foreground-tab' });
  const refused = s.tabs.activeId(), transferred = s.tabs.detach(refused, { moving: true });
  const adopted = d.tabs.create({ url: secret, view: transferred });
  a.equal(await status(d.tabs.wcOf(adopted).session, secret), 403, 'adoption does not grant the refused target');
  // A not-yet-loaded local tab also transfers its original view and controller.
  const lazy = s.tabs.create({ url: own, owner: false, fileRoots: new Set([A]), lazy: true, activate: false });
  const lazyView = s.tabs.viewOf(lazy), lazySession = s.tabs.wcOf(lazy).session;
  const movedLazy = await require('../tab-actions').act(P, s.tabs, 'move-window', { id: lazy, ctx: { newWindow(_p, fill) { fill(d.tabs); return { ok: true }; } } });
  a.equal(movedLazy.ok, true); a.equal(d.tabs.viewOf(d.tabs.activeId()), lazyView);
  a.equal(s.children.includes(lazyView), false); a.equal(d.tabs.wcOf(d.tabs.activeId()).session, lazySession);
  a.equal(await status(lazySession, own), 200);
  d.tabs.close(d.tabs.activeId(), { quiet: true }); a.equal(await status(lazySession, own), 403);
}
async function restoring() {
  const source = manager(), m = source.tabs, id = m.create({ url: own }), wc = m.wcOf(id);
  wc.emit('input-event', {}, { type: 'mouseDown' }); wc.popup({ url: secret, disposition: 'foreground-tab' });
  const refused = m.activeId(); a.equal(await status(m.wcOf(refused).session, secret), 403);
  const snapshot = m.sessionSnapshot(), saved = snapshot.spaces.home.tabs;
  sessions.saveAll(root, snapshot, ['home']);
  const restored = manager(); restore(restored.tabs, sessions.loadAll(root, ['home']));
  const rows = restored.tabs.list().tabs, denied = rows.find(t => t.url === secret), allowed = rows.find(t => t.url === own);
  restored.tabs.activate(denied.id); a.equal(await status(restored.tabs.wcOf(denied.id).session, secret), 403, '#2: restore must not grant a refused URL');
  a.deepEqual(saved.find(t => t.id === refused).fileRoots, [A], 'snapshot keeps owner provenance, not the refused target');
  a.equal(await status(restored.tabs.wcOf(denied.id).session, own), 403, 'an outside-root current URL restores with no grants');
  restored.tabs.activate(allowed.id); a.equal(await status(restored.tabs.wcOf(allowed.id).session, own), 200);
  // A session-file edit cannot forge broader provenance, including edits in additional windows.
  const file = path.join(root, 'session.json'), original = fs.readFileSync(file, 'utf8'), data = JSON.parse(original);
  data.spaces.home.tabs.find(t => t.url === secret).fileRoots = [B]; fs.writeFileSync(file, JSON.stringify(data));
  const tampered = manager(); restore(tampered.tabs, sessions.loadAll(root, ['home']));
  const tab = tampered.tabs.list().tabs.find(t => t.url === secret); tampered.tabs.activate(tab.id);
  a.equal(await status(tampered.tabs.wcOf(tab.id).session, secret), 403, 'tampered roots do not grant access');
  // Older URL-only records restore as refused pages, never as owner opens.
  fs.writeFileSync(file, JSON.stringify({ v: 2, current: 'home', spaces: { home: { tabs: [{ url: secret }] } } }));
  const legacy = manager(); restore(legacy.tabs, sessions.loadAll(root, ['home']));
  const old = legacy.tabs.list().tabs.find(t => t.url === secret); legacy.tabs.activate(old.id);
  a.equal(await status(legacy.tabs.wcOf(old.id).session, secret), 403);
}
async function swapping() {
  const child = path.join(A, 'child'), parked = path.join(A, 'parked'); fs.mkdirSync(child);
  fs.writeFileSync(path.join(child, 'secret.html'), 'inside');
  const roots = new Set([A]), serve = local.handler(roots), open = fs.promises.open;
  let swapped = false, closed = false;
  fs.promises.open = async (...args) => {
    fs.renameSync(child, parked); fs.symlinkSync(B, child); swapped = true;
    try {
      const fd = await open(...args), close = fd.close.bind(fd);
      fd.close = async () => { closed = true; return close(); }; return fd;
    } finally { fs.unlinkSync(child); fs.renameSync(parked, child); }
  };
  try {
    const response = await serve(new Request(url(path.join(child, 'secret.html'))));
    a.equal(swapped, true); a.equal(response.status, 403, '#3: temporary parent symlink must not serve the outside descriptor');
    a.equal(await response.text(), ''); a.equal(closed, true, 'rejected descriptor closes');
  } finally { fs.promises.open = open; }
  // §447: a link that stays in the folder opens the file it leads to; one that leaves it is refused.
  const ask = name => serve(new Request(url(path.join(A, name)))), alias = path.join(A, 'alias');
  fs.symlinkSync(child, alias); fs.symlinkSync(path.join(child, 'secret.html'), path.join(A, 'link.html'));
  fs.symlinkSync(B, path.join(A, 'away')); fs.symlinkSync(path.join(B, 'secret.html'), path.join(A, 'away.html'));
  for (const name of ['alias/secret.html', 'link.html']) a.equal(await (await ask(name)).text(), 'inside', name);
  for (const name of ['away/secret.html', 'away.html']) a.equal((await ask(name)).status, 403, name + ' leaves the folder');
  // A link pointed elsewhere while it opens cannot change what was checked.
  fs.promises.open = async (...args) => { fs.unlinkSync(alias); fs.symlinkSync(B, alias); return open(...args); };
  try { a.equal(await (await ask('alias/secret.html')).text(), 'inside', 'a link moved during the open still serves the checked file'); } finally { fs.promises.open = open; }
  a.equal((await ask('alias/secret.html')).status, 403, 'and is refused from then on');
  const r = await serve(new Request(url(path.join(child, 'secret.html')))); a.equal(await r.text(), 'inside');
}
async function adapter() {
  const W = manager(), m = W.tabs, id = m.create({ url: own }), original = m.wcOf(id), ses = original.session;
  const safe = require('../safe-browsing'), check = safe.agentCheck; safe.agentCheck = async () => {};
  let release, finished = false; holdWebLoad = new Promise(r => { release = r; });
  try {
    const pending = m.pageFor(id).navigate('https://example.com/').then(r => { finished = true; return r; });
    await tick();
    a.notEqual(m.wcOf(id), original, '#4: adapter replaces the local renderer');
    a.equal(m.wcOf(id).session, webSession); a.equal(finished, false, 'adapter awaits the web load');
    release(); const result = await pending; a.equal(result.ok, true); a.equal(result.url, 'https://example.com/');
    holdWebLoad = null;
    m.back(id); await tick(); a.equal(m.wcOf(id).session, ses); a.equal(m.wcOf(id).getURL(), own, 'boundary Back returns to local');
    // Closing the replacement must reject promptly even if its load promise never settles.
    holdWebLoad = new Promise(r => { release = r; });
    const closing = m.pageFor(id).navigate('https://slow.test/');
    const rejected = a.rejects(closing, /tab closed/);
    await tick(); m.close(id, { quiet: true }); await rejected;
  } finally { release(); holdWebLoad = null; safe.agentCheck = check; }
}
async function peeking() {
  const W = manager(), m = W.tabs, source = m.create({ url: own });
  const nav = require('../navigation'), blocker = require('../blocker'), safe = require('../safe-browsing');
  const watch = blocker.watch, safeWatch = safe.watch, app = new EventEmitter(); blocker.watch = () => () => {}; safe.watch = () => {};
  nav.register({ app, windowsOf: () => windows, handle() {} });
  try {
    a.equal(nav.peekLink(m, 'https://peek.test/', 'home').ok, true);
    const view = nav.state(W).peek.view;
    a.equal(view.prefs.session, webSession, '#5: Peek from a local page uses the space web session');
    const { id } = nav.promote(W); a.equal(m.viewOf(id), view); a.equal(m.wcOf(id).session, webSession);
    m.close(source, { quiet: true }); m.navigate(id, secret); await tick();
    a.notEqual(m.viewOf(id), view); a.equal(local.isSession(m.wcOf(id).session), true);
    a.equal(await status(m.wcOf(id).session, secret), 200, 'promoted tab can owner-open a file after source closes');
  } finally { nav.dispose(W); app.emit('will-quit'); blocker.watch = watch; safe.watch = safeWatch; }
}
async function restoringMoves() {
  for (const target of [own, 'https://restoring.test/']) for (const action of ['refresh', 'navigate', 'boundary', 'close', 'dispose']) {
    const s = manager(), d = manager(), m = s.tabs, n = d.tabs;
    m.create({ url: 'https://stay.test/' });
    const history = { entries: [{ url: target + '#back' }, { url: target }], index: 1 };
    const id = m.create({ url: target, history, lazy: true, activate: false, owner: false, fileRoots: new Set([A]) });
    const wc = m.wcOf(id), ses = wc.session;
    let finish, settled = false;
    wc.restoreWait = new Promise(resolve => { finish = resolve; });
    m.activate(id);
    a.equal(wc.reloads || 0, 0);
    const moved = await require('../tab-actions').act(P, m, 'move-window', { id, ctx: { newWindow(_p, fill) { fill(n); return { ok: true }; } } });
    a.equal(moved.ok, true);
    // Another adoption must carry the same pending readiness and cancellation, too.
    const first = n.activeId(); let ready;
    const view = n.detach(first, { moving: true, onRestore: promise => { ready = promise; } });
    a.ok(ready, 'moving keeps the restoring state on its new tab');
    ready.then(() => { settled = true; });
    const next = n.create({ url: target, view });
    m.dispose(); await tick();
    a.equal(settled, false, 'source disposal cannot settle transferred readiness');
    if (target === own) a.equal(await status(ses, own), 200, 'source disposal cannot revoke transferred roots');
    if (action === 'navigate') n.navigate(next, target + '#new');
    if (action === 'boundary') { n.navigate(next, target === own ? 'https://exit.test/' : own); await tick(); }
    if (action === 'close') n.close(next, { quiet: true });
    if (action === 'dispose') n.dispose();
    finish(); await ready; await tick();
    a.equal(wc.reloads || 0, action === 'refresh' ? 1 : 0, `${target}: ${action} after moving controls restore refresh`);
    if (action === 'refresh') a.deepEqual(wc.entries, history.entries, 'transferred refresh keeps history');
    n.dispose();
    if (target === own) a.equal(await status(ses, own), 403, 'destination teardown revokes transferred roots');
  }
}
async function settledHandoff() {
  for (const target of [own, 'https://settled.test/']) {
    const m = manager().tabs, n = manager().tabs;
    const history = { entries: [{ url: target }], index: 0 };
    const id = m.create({ url: target, history });
    let ready;
    const view = m.detach(id, { moving: true, onRestore: promise => { ready = promise; } });
    await ready;
    const adopted = n.create({ url: target, view }); let stale;
    const moved = n.detach(adopted, { moving: true, onRestore: promise => { stale = promise; } });
    a.equal(stale, undefined, 'a restore settled between detach/adopt cannot become a permanent restoring state');
    moved.webContents.close(); m.dispose(); n.dispose();
  }
}
async function dormantBoundaryMove() {
  const m = manager().tabs, n = manager().tabs;
  const id = m.create({ url: own }), ses = m.wcOf(id).session;
  m.navigate(id, 'https://sleep.test/'); await tick();
  m.create({ url: 'https://stay.test/' });
  a.ok(await m.discard(id), 'web side of a local boundary can sleep');
  const view = m.viewOf(id); a.equal(m.wcOf(id).getURL(), '');
  await require('../tab-actions').act(P, m, 'move-window', { id, ctx: { newWindow(_p, fill) { fill(n); return { ok: true }; } } });
  const moved = n.activeId(); a.equal(n.viewOf(moved), view, 'dormant web side carries its local boundary controller');
  m.dispose(); a.equal(await status(ses, own), 200);
  n.back(moved); await tick(); a.equal(n.wcOf(moved).session, ses, 'local boundary survives moving a dormant web renderer');
  a.equal(await status(ses, own), 200); n.dispose(); a.equal(await status(ses, own), 403);
  const k = manager().tabs, cold = k.create({ url: 'https://no-grants.test/' });
  k.navigate(cold, own, { owner: false }); await tick();
  a.equal(await status(k.wcOf(cold).session, own), 403, 'non-owner boundary loads create an empty confined partition');
  k.dispose();
}
async function reopenAndDuplicate() {
  const { tabs: m } = manager(), actions = require('../tab-actions'), nav = require('../nav-extras');
  const parent = m.create({ url: own }), wc = m.wcOf(parent);
  wc.emit('input-event', {}, { type: 'mouseDown' }); wc.popup({ url: secret, disposition: 'foreground-tab' });
  const refused = m.activeId();
  const copy = await actions.act(P, m, 'duplicate', { id: refused });
  a.equal(copy.ok, true);
  a.equal(await status(m.wcOf(copy.id).session, secret), 403, 'Duplicate cannot grant a refused target');
  a.equal(await status(m.wcOf(copy.id).session, own), 200, 'Duplicate copies existing roots into a separate partition');
  a.notEqual(m.wcOf(copy.id).session, wc.session);
  for (const id of [parent, refused]) {
    const snapshot = nav.snapshotTab(m, id);
    m.close(id, { quiet: true });
    const reopened = nav.reopenBatch(m, [snapshot]); m.activate(reopened);
    a.equal(await status(m.wcOf(reopened).session, snapshot.url), id === parent ? 200 : 403, 'bulk Undo uses saved provenance without granting the current URL');
    m.close(reopened, { quiet: true });
  }
  m.dispose();
}
async function senderGuards() {
  const W = manager(), m = W.tabs, handlers = {}, trust = require('../internal-pages');
  const docs = m.create({ url: tabs.normalizeInput('epoch://docs').url }), chat = m.create({ url: tabs.CHAT_URL });
  const dock = new View().webContents; dock.mainFrame.url = tabs.CHAT_URL + '?dock=1'; m.dockView('chat', dock);
  const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  const sandbox = { settings: require('../settings-store'), ipcMain: { handle: (ch, fn) => handlers[ch] = fn }, profiles: { ofSender: () => P, isUnlocked: () => true },
    windowsOf: () => [W], windows: new Map([[P.id, W]]), internalPages: trust, FORBIDDEN: { ok: false, error: 'forbidden' },
    sidebar: require('../sidebar'), PASSIVE: new Set(), KEY_GUARDED: new Set(), ctx: { forProfile: () => ({}) }, CODES: new Set() };
  vm.runInNewContext(main.slice(main.indexOf('function handle(channel,'), main.indexOf('// ---- prompts in the bar')), sandbox);
  // Use production channel registrations and sender scopes; only handler bodies are replaced.
  const context = { handle: (channel, _fn, from) => sandbox.handle(channel, () => ({ ok: true }), from) };
  require('../docs').register(context); require('../chat-viewer').register(context); require('../chat-store').register(context);
  W.shellView.webContents.mainFrame.url = url(path.join(__dirname, '../shell/index.html'));
  const shell = W.shellView.webContents;
  W.notesView = new View(); const notes = W.notesView.webContents; notes.mainFrame.url = url(path.join(__dirname, '../pages/notes-panel.html'));
  const otherNotes = new View().webContents; otherNotes.mainFrame.url = notes.mainFrame.url;
  const call = (channel, sender, senderFrame = sender.mainFrame) => handlers[channel]({ sender, senderFrame }, {});
  for (const [channel, senders] of [['docs:list', [m.wcOf(docs), m.wcOf(chat), dock, notes]], ['docs:open', [m.wcOf(docs), m.wcOf(chat), dock, shell, notes]], ['docs:new', [shell]], ['chat:viewer', [m.wcOf(chat), dock]], ['chat:expand', [m.wcOf(chat), dock]]]) {
    for (const sender of senders) {
      a.equal((await call(channel, sender)).ok, true, channel + ': registered internal sender');
      a.equal((await call(channel, sender, { url: sender.mainFrame.url })).error, 'forbidden', channel + ': subframe');
      const original = sender.mainFrame.url; sender.mainFrame.url = 'file:///tmp/lookalike/pages/' + (sender === m.wcOf(docs) ? 'docs.html' : 'chat.html');
      a.equal((await call(channel, sender)).error, 'forbidden', channel + ': lookalike'); sender.mainFrame.url = original;
    }
    const localId = m.create({ url: own });
    a.equal((await call(channel, m.wcOf(localId))).error, 'forbidden', channel + ': local-file sender');
    m.close(localId, { quiet: true });
  }
  a.equal((await call('docs:list', otherNotes)).error, 'forbidden', 'another panel cannot borrow this window');
  a.equal((await call('docs:new', notes)).error, 'forbidden', 'Notes panel is not a shell sender');
  m.dispose(); dock.close(); notes.close(); otherNotes.close();
}
(async () => {
  try {
    const tests = [moving, restoring, swapping, adapter, peeking, restoringMoves, reopenAndDuplicate, senderGuards, settledHandoff, dormantBoundaryMove], only = Number(process.argv.find(s => s.startsWith('--only='))?.split('=')[1]);
    for (const [i, test] of tests.entries()) if (!only || only === i + 1) { await test(); console.log(`local files round 2 #${i + 1} ok`); }
  } finally {
    for (const m of managers) m.dispose();
    if (previous) require.cache[electronPath] = previous; else delete require.cache[electronPath];
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
