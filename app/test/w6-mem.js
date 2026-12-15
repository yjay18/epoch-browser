// Offline process accounting, fake-clock sleeping and real surface lifetimes with fake Electron views.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events'), memory = require('../w6-memory');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w6-mem-')), contents = new Set(); let serial = 0;
class Contents extends EventEmitter {
  constructor(prefs = {}) { super(); this.id = ++serial; this.session = prefs.session; this.url = ''; this.title = 'Local page'; this.mainFrame = { framesInSubtree: [] }; contents.add(this); this.navigationHistory = { getAllEntries: () => [{ url: this.url }], getActiveIndex: () => 0, canGoBack: () => false, canGoForward: () => false }; }
  isDestroyed() { return !contents.has(this); } getURL() { return this.url; } getTitle() { return this.title; } getOSProcessId() { return this.id + 100; }
  isLoading() { return false; } isAudioMuted() { return true; } setAudioMuted() {} getZoomFactor() { return this.zoom || 1; } setZoomFactor(n) { this.zoom = n; } setZoomMode() {}
  setWindowOpenHandler() {} send() {} focus() {} stop() {}
  loadURL(url) { this.url = url; return Promise.resolve(); } loadFile(file) { this.url = require('node:url').pathToFileURL(file).href; return Promise.resolve(); }
  async executeJavaScriptInIsolatedWorld(world) { if (world === 1009) return { text: 'One short sentence.', title: 'Local reading' }; return false; }
  close(options) { if (this.veto && options?.waitForBeforeUnload) return; if (contents.delete(this)) this.emit('destroyed'); }
}
class View {
  constructor(options = {}) { this.webContents = new Contents(options.webPreferences); this.visible = false; this.bounds = { x: 0, y: 81, width: 1100, height: 700 }; }
  setBorderRadius() {} setVisible(v) { this.visible = v; } getVisible() { return this.visible; } setBackgroundColor() {} setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; }
}
const electron = { WebContentsView: View, webContents: { getAllWebContents: () => [...contents], getFocusedWebContents: () => null }, safeStorage: undefined, ipcMain: { handle() {} }, session: { fromPartition: () => new EventEmitter() } };
require.cache[require.resolve('electron')] = { exports: electron };
const profiles = require('../profiles'), settings = require('../settings-store'), tabs = require('../tabs'), sidebar = require('../sidebar'), motion = require('../motion');
function uiChecks() {
  let doc;
  class Element {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attrs = {}; this.scrollTop = 0; }
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
    after(n) { const p = this.parent; n.parent = p; p.children.splice(p.children.indexOf(this) + 1, 0, n); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    setAttribute(k, v) { this.attrs[k] = v; } focus() { doc.activeElement = this; }
    querySelectorAll(selector) { return this.children.flatMap(c => [...(c.tagName === 'BUTTON' && (!selector.includes(':disabled') || !c.disabled) ? [c] : []), ...c.querySelectorAll(selector)]); }
    set textContent(t) { this.text = t; } get textContent() { return this.text || this.children.map(c => c.textContent).join(''); }
    set innerHTML(_v) { throw Error('process titles must be text'); }
  }
  doc = { head: new Element('head'), body: new Element('body'), createElement: t => new Element(t), getElementById(id) { const find = e => e.id === id ? e : e.children.map(find).find(Boolean); return find(doc.body); } };
  const page = new Element('main'), cmd = new Element('input'), usage = new Element('p'); cmd.id = 'cmd'; usage.id = 'ramUsage'; doc.body.append(cmd, usage, page);
  const window = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shell/w6-memory-ui.js'), 'utf8'), { window, document: doc });
  const items = [{ id: 'a', title: 'Bar', group: 'Epoch', kind: 'Epoch', memory: 78, cpu: 1 }, { id: 'b', title: '<script>page</script>', group: 'Tabs', kind: 'Tabs', memory: 100, cpu: 2, canEnd: true, action: 'Close tab' }, { id: 'c', title: 'Side panel: Mail', group: 'Panels', kind: 'Panels', memory: 50, cpu: 0, canEnd: true, action: 'Sleep' }];
  let ended, sort;
  const options = { sort: 'memory', ascending: false, sortBy: key => { sort = key; }, end: id => { ended = id; } };
  window.EpochMemoryUI.tasks(page, items, options);
  assert.equal(doc.getElementById('taskTotal').textContent, '228 MB total'); assert(page.textContent.includes('<script>page</script>'));
  const groups = page.children[1].children.slice(1).map(b => b.children[0].textContent); assert.deepEqual(groups, ['Tabs · 100 MB', 'Epoch · 78 MB', 'Panels · 50 MB']);
  const buttons = page.querySelectorAll('button'), end = buttons.find(b => b.dataset.task === 'b'); end.onclick(); assert.equal(ended, 'b');
  buttons[0].onclick(); assert.equal(sort, 'title'); buttons[0].focus(); let prevented = false;
  page.onkeydown({ key: 'ArrowDown', preventDefault() { prevented = true; } }); assert(prevented); assert.equal(doc.activeElement, buttons[1]);
  page.onkeydown({ key: 'Escape', preventDefault() {} }); assert.equal(doc.activeElement, cmd);
  window.EpochMemoryUI.breakdown({ Tabs: 270, Epoch: 410, Panels: 250, Extensions: 90 }); assert.equal(doc.getElementById('memoryBreakdown').textContent, 'Tabs 270 MB · Epoch 410 MB · Panels 250 MB · Extensions 90 MB');
}
async function main() {
  uiChecks();
  const page = { body: { classList: { contains: () => false } }, querySelector: () => null, querySelectorAll: () => [], getElementById: id => id === 'input' ? { value: '' } : { hidden: true } };
  const busySurface = vm.runInNewContext('(' + memory.surfaceBusy + ')', { document: page });
  assert.equal(busySurface('dashboard'), false, 'saved note/checkbox values do not pin a dashboard'); assert.equal(busySurface('chat'), false, 'saved chat switches do not pin the dock');
  page.body.classList.contains = () => true; assert(busySurface('dashboard'), 'layout drafts stay awake'); page.body.classList.contains = () => false;
  page.querySelectorAll = () => [{ value: 'Unsent checklist item' }]; assert(busySurface('dashboard')); page.querySelectorAll = () => [];
  page.getElementById = id => id === 'input' ? { value: 'Unsent message' } : { hidden: true }; assert(busySurface('chat'));
  page.getElementById = id => id === 'input' ? { value: '' } : { hidden: false }; assert(busySurface('chat'), 'an image selection stays attached');
  let now = 0; const clock = memory.createClock(() => now);
  for (const [kind, delay] of Object.entries(memory.DELAYS)) { assert(!clock.due(kind, false, delay)); now += delay - 1; assert(!clock.due(kind, false, delay)); now++; assert(clock.due(kind, false, delay)); assert(!clock.due(kind, true, delay)); assert(!clock.due(kind, false, delay)); }
  clock.forget('panel'); assert(!clock.due('panel', false, 1)); clock.retain(new Set()); now++; assert(!clock.due('panel', false, 1));
  assert(memory.safe({ id: 1 }));
  for (const flag of ['visible', 'pinned', 'split', 'audible', 'mediaPlaying', 'video', 'pip', 'recording', 'ownerTyping', 'gated', 'lazy', 'sleeping', 'loading']) assert(!memory.safe({ id: 1, [flag]: true }), flag);
  assert(!memory.safe({ id: 1 }, new Set([1])));
  const wc = new Contents(), wc2 = new Contents(); wc2.getOSProcessId = () => wc.getOSProcessId();
  wc.mainFrame.framesInSubtree = [{ osProcessId: 999 }];
  const rows = [{ id: 'bar', wc, title: 'Bar', group: 'Epoch' }, { id: 'panel', wc: wc2, title: 'Side panel: Mail', group: 'Panels', action: 'Sleep', end() { throw Error('shared process cannot sleep'); } }];
  const metrics = [{ pid: 1, type: 'Browser' }, { pid: 2, type: 'GPU' }, { pid: 3, type: 'Utility', serviceName: 'network.mojom.NetworkService' }, { pid: wc.getOSProcessId(), type: 'Tab' }, { pid: 999, type: 'Tab' }].map((m, i) => ({ ...m, memory: { workingSetSize: (i + 1) * 1024 }, cpu: { percentCPUUsage: i } }));
  const measured = memory.processes(metrics, rows), sum = memory.summarize(measured);
  assert.deepEqual(measured.slice(0, 3).map(r => r.title), ['Epoch', 'Graphics', 'Network']); assert(measured.every(r => !r.canEnd));
  assert.equal(measured[3].shared, true); assert.equal(measured[4].title, 'Bar · frame'); assert.equal(sum.total, 15); assert.equal(Object.values(sum.breakdown).reduce((a, b) => a + b), 15);
  assert(!JSON.stringify(measured).includes('webContents')); wc.close(); wc2.close();
  profiles.register({ isTest: true, userData: root, root, handle() {} }); await profiles.init(root);
  const P = profiles.fallback(), store = settings.of(P), cfg = { enabled: true, panels: [{ id: 'mail', name: 'Mail', url: 'http://127.0.0.1/mail', showUnread: false }] };
  assert(store.set('sidebar', cfg).ok); assert(!store.get('sidebar').panels[0].keepRunning);
  assert(!store.set('sidebar', { ...cfg, panels: [{ ...cfg.panels[0], keepRunning: 'yes' }] }).ok);
  const look = require('../looks'), attach = look.attach; look.attach = () => {};
  const sp = { ids: () => ['home'], list: () => [{ id: 'home', name: 'Home' }], has: s => s === 'home', defaultId: () => 'home', sessionFor: () => ({}) };
  const spaces = require('../spaces'), originalSession = sidebar.sessionFor, prepare = spaces.prepare; spaces.prepare = () => {};
  const win = Object.assign(new EventEmitter(), { id: 7, isDestroyed: () => false, isFocused: () => false, getContentSize: () => [1280, 820], contentView: { addChildView() {}, removeChildView() {} } });
  const W = { profile: P, win, memory, phasePrefs: {}, viewPrefs: {}, shellView: new View(), barH: 81, live: new Set(), agentTabs: new Set() };
  let hooks = 0;
  W.tabs = tabs.createManager({ profile: P, win, spaces: sp, barHeight: 81, viewPrefs: {}, raiseShell() {}, onChange() {}, onActive() {}, onSlash() {}, onWebContents() { hooks++; return () => hooks--; } });
  const tab = W.tabs.create({ url: 'http://127.0.0.1/page' }), source = W.tabs.wcOf(tab); W.tabs.viewOf(tab).setVisible(true);
  assert.equal(memory.owners(P, [], [W.tabs], []).find(r => r.id === 'tab:' + tab).action, 'Close tab');
  assert.equal(memory.owners({ id: 'foreign' }, [], [W.tabs], []).find(r => r.id === 'tab:' + tab).action, null);
  const context = { isTest: true, root, app: new EventEmitter(), windows: () => [W], windowsOf: () => [W], handle() {}, layoutWindow: () => sidebar.layout(W, { width: 1280, height: 820, top: 81 }) };
  context.app.getAppMetrics = () => [{ pid: 1, type: 'Browser', memory: { workingSetSize: 10240 }, cpu: { percentCPUUsage: 0 } }, ...[...contents].map(wc => ({ pid: wc.getOSProcessId(), type: 'Tab', memory: { workingSetSize: 1024 }, cpu: { percentCPUUsage: .1 } }))];
  memory.register(context); memory._setDelays({ panel: 0, home: 0, dashboard: 0, chat: 0 }); sidebar.register(context);
  assert.throws(() => memory._setDelays({ panel: -1 })); assert.throws(() => memory._setDelays({ forged: 1 }));
  const checkbox = memory.backgroundItem(W, store.get('sidebar').panels[0]); assert.equal(checkbox.type, 'checkbox'); assert.equal(checkbox.label, 'Keep running in background'); checkbox.click({ checked: true }); assert(store.get('sidebar').panels[0].keepRunning); store.set('sidebar', cfg);
  sidebar.open(W, 'mail'); context.layoutWindow(); const panel = W.panels.get('mail'); panel.webContents.url += '/latest';
  const extension = new Contents({ session: { extensions: { getExtension: () => ({ name: 'Fixture extension' }) } } }); extension.url = 'chrome-extension://' + 'a'.repeat(32) + '/background.html';
  const otherP = { id: 'other-profile' }, otherSes = { extensions: { getExtension: () => ({ name: 'Secret extension' }) } };
  const otherPage = new Contents({ session: otherSes }); otherPage.url = 'https://secret.test/'; otherPage.title = 'Secret bank account'; profiles.tag(otherPage, otherP);
  const otherExt = new Contents({ session: otherSes }); otherExt.url = 'chrome-extension://' + 'b'.repeat(32) + '/bg.html';
  require('../extensions')._sessions().set(otherSes, { P: otherP });
  const inventory = memory.snapshot(P);
  for (const title of ['Epoch', 'Bar', 'Side panel: Mail', 'Tab: Local page', 'Extension: Fixture extension']) assert(inventory.items.some(r => r.title === title && r.memory > 0), title);
  assert(!inventory.items.some(r => r.title.includes('Secret bank account')), 'other profile page title is redacted');
  assert(!inventory.items.some(r => r.title.includes('Secret extension')), 'other profile extension name is redacted');
  assert(inventory.items.some(r => r.title === 'Tab: Other profile'), 'other profile page shows generic label');
  assert(inventory.items.some(r => r.title === 'Extension: Other profile'), 'other profile extension shows generic label');
  assert.equal(inventory.total, inventory.items.reduce((n, r) => n + r.memory, 0));
  require('../extensions')._sessions().delete(otherSes); otherPage.close(); otherExt.close(); extension.close();
  sidebar.close(W); await motion.settled(); await Promise.resolve(); memory.track(W);
  memory._setDelays({ panel: 0 }, { id: 'another-test-profile' }); await memory.tick(); assert(W.panels.has('mail'), 'a test delay never shortens another profile grace period');
  memory._setDelays({ panel: 0, home: 0, dashboard: 0, chat: 0 }, P); await memory.tick();
  assert(!W.panels.has('mail')); assert.equal(W.panelURLs.get('mail'), 'http://127.0.0.1/mail/latest');
  sidebar.open(W, 'mail'); context.layoutWindow(); assert.equal(W.panels.get('mail').webContents.url, W.panelURLs.get('mail')); sidebar.close(W);
  for (const exception of [{ keepRunning: true }, { showUnread: true }]) {
    store.set('sidebar', { ...cfg, panels: [{ ...cfg.panels[0], ...exception }] }); await memory.tick(); assert(W.panels.has('mail'), JSON.stringify(exception));
  }
  store.set('sidebar', cfg); const retained = W.panels.get('mail').webContents; memory.watch(retained);
  retained.emit('before-input-event', {}, { type: 'keyDown', key: 'a' }); await memory.tick(); assert(W.panels.has('mail'), 'typing protects a panel');
  retained.emit('did-start-navigation', {}, retained.url, false, true); retained.isCurrentlyAudible = () => true; await memory.tick(); assert(W.panels.has('mail'), 'audible panel stays');
  retained.isCurrentlyAudible = () => false; retained.isBeingCaptured = () => true; await memory.tick(); assert(W.panels.has('mail'), 'recording panel stays'); retained.isBeingCaptured = () => false;
  const download = new EventEmitter(); retained.session.emit('will-download', {}, download, retained); await memory.tick(); assert(W.panels.has('mail'), 'downloading panel stays'); download.emit('done');
  await memory.tick(); assert(!W.panels.has('mail'));
  const home = W.tabs.create({ activate: false, homeDefault: false }); await memory.tick(); assert(!W.tabs.resourceTabs().find(t => t.id === home).sleeping, 'persistent Home stays awake while hidden');
  W.tabs.activate(home); assert(!W.tabs.resourceTabs().find(t => t.id === home).sleeping); assert.equal(hooks, W.tabs.resourceTabs().length, 'Home activation retains one set of view hooks'); W.tabs.activate(tab);
  const dashboard = W.tabs.openInternal('dashboard'); W.tabs.activate(tab); memory.refresh(P, 1); await memory.tick(); assert(!W.tabs.resourceTabs().find(t => t.id === dashboard).sleeping, 'a widget refresh protects dashboards'); memory.refresh(P, -1); await memory.tick(); assert(W.tabs.resourceTabs().find(t => t.id === dashboard).sleeping); W.tabs.close(dashboard);
  const caption = require('../captions'), media = require('../media-ai'), capabilities = media.capabilities; media.capabilities = () => ({ stt: true }); caption.register(context);
  const reader = require('../read-aloud'); reader.register(context);
  const selection = require('../page-selection'), capture = require('../page-capture'), originalCapture = capture.capture; capture.capture = async () => ({ toDataURL: () => 'data:image/png;base64,AA==' }); selection.register(context);
  const image = require('../image-actions'); image.register(context);
  const navigation = require('../navigation'); navigation.register(context);
  const fillSource = fs.readFileSync(path.join(__dirname, '../owner-fill.js'), 'utf8'), fillStart = fillSource.indexOf('function popupOf('), fillEnd = fillSource.indexOf('async function probe(', fillStart);
  const fill = { require: name => name.startsWith('./') ? require('../' + name.slice(2)) : require(name), path, __dirname: path.join(__dirname, '..'), popups: new Map(), seqs: new Map(), place: () => source === W.tabs.wcOf(tab) && { x: 0, y: 0, width: 200, height: 60 }, Date, setTimeout };
  vm.runInNewContext(fillSource.slice(fillStart, fillEnd) + ';this.show=show;this.close=close;', fill);
  // Run main's real lazy dock/ghost functions without booting Electron or opening a window.
  const mainSource = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8'), begin = mainSource.indexOf('function setGhosts('), end = mainSource.indexOf('// ---- full screen', begin);
  let privAi = false; const uiSes = { id: 'priv-ui' };
  const sandbox = { W, require, path, __dirname: path.join(__dirname, '..'), WebContentsView: View, OFFSCREEN: {}, alive: () => true, incognito: { aiOn: () => privAi, uiSession: () => uiSes }, settings: { aiOn: () => true }, profiles, looks: look, tabs, ghost: { panelClosed() {}, paint() {} }, motion, layout() {}, endPageFs() {}, ownerFill: { close() {} }, send() {}, raiseShell() {}, setImmediate, process };
  sandbox.require = name => name.startsWith('./') ? require('../' + name.slice(2)) : require(name);
  sandbox.sendTo = (w, to, ch, state) => {
    assert.equal(to, 'ghosts'); assert.equal(ch, 'ghosts:view'); assert.equal(w.ghostsOpen, state.open);
    w.ghostView?.webContents.send(ch, state);
  };
  vm.runInNewContext(mainSource.slice(begin, end) + ';this.setGhosts=setGhosts;this.setDock=setDock;', sandbox);
  {
    let restored = 0;
    const owner = { ...W, ghostsOpen:false, tabs:{ ...W.tabs, activeId:()=>1, wcOf:()=>({focus:()=>restored++}) } };
    sandbox.setGhosts(owner,false);
    assert.equal(restored,0,'turning AI off with no Ghost viewer must leave the active input alone');
    for (const modal of ['welcomeModal','feedbackModal','overlayOpen']) {
      owner.ghostsOpen=true; owner[modal]=true;
      sandbox.setGhosts(owner,false);
      owner[modal]=false;
      assert.equal(restored,0,'closing under a prompt leaves its focus intact');
    }
    owner.ghostsOpen=true; sandbox.setGhosts(owner,false);
    assert.equal(restored,1,'closing the open viewer returns focus to the page');
  }
  const Wi = { profile: { id: 'incognito-dock', incognito: true }, win, tabs: W.tabs, dock: null, dockOpen: false };
  assert.equal(sandbox.setDock(Wi, true), false, 'private window with AI off refuses chat dock');
  assert.equal(Wi.dock, null, 'private window with AI off never creates dock view');
  privAi = true;
  assert.equal(sandbox.setDock(Wi, true), true, 'private window with AI on opens chat dock');
  assert.equal(Wi.dock.webContents.session, uiSes, 'private chat dock uses memory-only uiSession');
  assert.match(mainSource, /ch === 'incognito:update' && !d\.ai[\s\S]{0,120}setDock\(w, false\)/, 'turning private AI off closes chat dock');
  Wi.dock.webContents.close(); Wi.dock = null; privAi = true;
  const chat = require('../chat-store').of(P), busy = chat.busy, takeover = require('../takeover'), list = takeover.list, realtime = require('../voice-realtime'), active = realtime.active;
  sandbox.setDock(W, true); sandbox.setDock(W, false); chat.busy = () => true; await memory.tick(); assert(W.dock, 'streaming reply protects chat'); chat.busy = busy;
  takeover.list = () => [{ state: 'running', tabs: [] }]; await memory.tick(); assert(W.dock, 'an agent protects chat'); takeover.list = list;
  realtime.active = () => true; await memory.tick(); assert(W.dock, 'voice protects chat'); realtime.active = active; await memory.tick(); assert(!W.dock);
  memory._setDelays({ chat: 40 }, P); sandbox.setGhosts(W, true); sandbox.setGhosts(W, false); await memory.tick(); assert(W.ghostView, 'a closed ghost view stays for reopening');
  await new Promise(resolve => setTimeout(resolve, 60)); await memory.tick(); assert(!W.ghostView, 'a hidden ghost view is freed once its grace period ends'); memory._setDelays({ panel: 0, home: 0, dashboard: 0, chat: 0 }, P);
  const start = contents.size, windowListeners = win.eventNames().reduce((n, e) => n + win.listenerCount(e), 0), sourceListeners = source.eventNames().reduce((n, e) => n + source.listenerCount(e), 0);
  for (let i = 0; i < 20; i++) {
    sandbox.setGhosts(W, true); sandbox.setGhosts(W, false); await motion.settled(); await Promise.resolve();
    sandbox.setDock(W, true); sandbox.setDock(W, false); await memory.tick();
    assert((await caption.begin(W, 'captions')).ok); const state = caption.states.get(W); state.menu = true; caption.layout(W); state.menu = false; caption.layout(W); assert.equal(state.menuView, null); await caption.stop(W, 'Stopped', false);
    assert((await caption.begin(W, 'sheet')).ok); await caption.stop(W, 'Stopped', false);
    assert((await reader.start(W)).ok); reader.dispose(W);
    const pick = selection.begin({ profile: P, W }); await new Promise(resolve => setImmediate(resolve)); assert(selection.pending.has(W)); selection.closeWindow(W); await pick;
    image.start(W, tab); image.close(W);
    assert(navigation.peekLink(W.tabs, 'http://127.0.0.1/preview').ok); navigation.close(W); await motion.settled(); await Promise.resolve();
    await fill.show({ win, P, tabs: W.tabs, tabId: tab, wc: source, items: [{ title: 'Address', sub: 'Local fixture' }], rect: {} }); fill.close(win); assert.equal(fill.popups.size, 0);
    sidebar.open(W, '$performance'); context.layoutWindow(); sidebar.close(W); await motion.settled(); await Promise.resolve();
    assert.equal(contents.size, start, 'overlay cycle ' + i + ' releases every WebContents');
  }
  assert.equal(win.eventNames().reduce((n, e) => n + win.listenerCount(e), 0), windowListeners, 'window listeners return to baseline');
  assert.equal(source.eventNames().reduce((n, e) => n + source.listenerCount(e), 0), sourceListeners, 'source listeners return to baseline');
  const plugins = require('../plugins'), of = plugins.of, partition = electron.session.fromPartition; let unhandled = 0;
  plugins.of = () => ({ state: () => ({}), current: () => ({ manifest: { provides: ['background'], capabilities: [], settings: {} } }) });
  electron.session.fromPartition = () => Object.assign(new EventEmitter(), { protocol: { handle() {}, unhandle() { unhandled++; } }, webRequest: { onBeforeRequest() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {} });
  for (let i = 0; i < 20; i++) { const rec = require('../plugin-host').make(P, 'fixture', 'background'); rec.view.webContents.close(); rec.close(); assert.equal(contents.size, start); }
  assert.equal(unhandled, 20, 'external Home destruction unregisters every plugin protocol handler'); plugins.of = of; electron.session.fromPartition = partition;
  media.capabilities = capabilities; capture.capture = originalCapture; look.attach = attach; spaces.prepare = prepare; sidebar.sessionFor = originalSession;
  context.app.emit('before-quit'); memory._setDelays(null); sidebar.dispose(W); W.tabs.dispose(); W.shellView.webContents.close();
  console.log('w6 memory self-check ok · every process, unique totals, fake-clock grace periods, exceptions and 20 surface lifecycle cycles');
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { for (const wc of contents) wc.close(); fs.rmSync(root, { recursive: true, force: true }); });
