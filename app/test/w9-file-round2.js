// Production managers/controllers with fake Electron surfaces; no Electron launch or owner files.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const tabs = require('../tabs'), local = require('../local-file-session'), sessions = require('../session');
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dot-file-round2-')));
const url = p => pathToFileURL(p).href, tick = () => new Promise(r => setImmediate(r));
const P = { id: 'file-round2' }, webSession = { partition: 'persist:fixture-web' }, managers = [], windows = [];
let sequence = 0, holdWebLoad = null;
class WC extends EventEmitter {
  constructor(prefs) {
    super(); this.id = ++sequence; this.session = prefs.session; this.url = ''; this.dead = false; this.muted = false;
    this.entries = []; this.index = -1; this.loads = []; this.mainFrame = { url: '', framesInSubtree: [] };
    this.navigationHistory = {
      getAllEntries: () => this.entries, getActiveIndex: () => this.index,
      canGoBack: () => this.index > 0, canGoForward: () => this.index < this.entries.length - 1,
      goBack: () => { this.url = this.entries[--this.index].url; }, goForward: () => { this.url = this.entries[++this.index].url; },
      restore: async h => { this.entries = h.entries; this.index = h.index; this.url = h.entries[h.index].url; }
    };
  }
  loadURL(u) {
    this.url = u; this.mainFrame.url = u; this.loads.push(u); this.entries = [{ url: u }]; this.index = 0;
    return /^https:/.test(u) && holdWebLoad ? holdWebLoad : Promise.resolve();
  }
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
  // Even an in-root symlink component is refused, including the final component.
  fs.symlinkSync(child, path.join(A, 'alias'));
  for (const target of [path.join(A, 'alias/secret.html'), path.join(A, 'link.html')]) {
    if (target.endsWith('link.html')) fs.symlinkSync(path.join(child, 'secret.html'), target);
    a.equal((await serve(new Request(url(target)))).status, 403, 'all symlink components refused');
  }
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
  } finally { nav.dispose(W); app.emit('before-quit'); blocker.watch = watch; safe.watch = safeWatch; }
}
(async () => {
  try {
    const tests = [moving, restoring, swapping, adapter, peeking], only = Number(process.argv.find(s => s.startsWith('--only='))?.split('=')[1]);
    for (const [i, test] of tests.entries()) if (!only || only === i + 1) { await test(); console.log(`local files round 2 #${i + 1} ok`); }
  } finally {
    for (const m of managers) m.dispose();
    if (previous) require.cache[electronPath] = previous; else delete require.cache[electronPath];
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
