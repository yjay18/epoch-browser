// Production native-panel lifecycle and trust, with memory profiles and fake views; no Electron launch.
'use strict';
const a = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs'), vm = require('node:vm'), { pathToFileURL } = require('node:url'), { EventEmitter } = require('node:events');
let serial = 0, focused;
class Contents extends EventEmitter {
  constructor(prefs) { super(); this.id = ++serial; this.prefs = prefs; this.mainFrame = { url: '' }; this.events = []; }
  isDestroyed() { return !!this.dead; } setWindowOpenHandler(fn) { this.popup = fn; } send(...p) { this.events.push(p); }
  loadFile(file, options) { this.file = file; this.query = options.query; this.mainFrame.url = pathToFileURL(file).href; return Promise.resolve(); }
  executeJavaScript(code) { return Promise.resolve(this.flush !== false); }
  close() { this.dead = true; this.emit('destroyed'); }
}
class View {
  constructor(o = {}) { this.webContents = new Contents(o.webPreferences); }
  setBackgroundColor(c) { this.color = c; } setBounds(b) { this.bounds = b; } getBounds() { return this.bounds || { width: 0 }; } setVisible(v) { this.visible = v; } getVisible() { return this.visible; }
}
require.cache[require.resolve('electron')] = { exports: { session: { fromPartition: partition => Object.assign(new EventEmitter(), { partition, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }) }, WebContentsView: View, webContents: { getFocusedWebContents: () => focused } } };
const sidebar = require('../sidebar'), settings = require('../settings-store'), docs = require('../docs'), look = require('../looks'); look.attach = () => {};
require('../media-player').refresh = () => {};
const windowOf = profile => ({ profile, win: { getContentSize: () => [1200, 800], contentView: { addChildView() {}, removeChildView() {} } }, shellView: new View(), tabs: { internalContents: () => [], wcOf: () => ({ focus() {} }), activeId: () => 1 }, phasePrefs: {} });
const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'epoch-notes-panel-'));
(async () => {
 const profiles = require('../profiles'); profiles.register({ isTest: true, root: temp, handle() {} }); await profiles.init(temp);
 const P = profiles.fallback(), W = windowOf(P), other = windowOf(P), Pi = profiles.ephemeral(P), privateW = windowOf(Pi), handlers = new Map();
 const windows = [W, other, privateW], geometry = { width: 1200, height: 800, top: 80, bottom: false, page: false };
 sidebar.register({ windows: () => windows, handle: (ch, fn, from = 'shell') => handlers.set(ch, { fn, from }), layoutWindow: w => sidebar.layout(w, geometry) });
 const call = (name, p, w = W) => handlers.get('sidebar:' + name).fn(p, { W: w, profile: w.profile });
 a.equal(sidebar.open(W, '$notes'), false); a.equal(settings.of(P).get('sidebar').notes, false);
 for (const p of [{}, { enabled: 1 }, { enabled: true, url: 'https://evil.test' }]) a.equal((await call('notes', p)).ok, false);
 a.equal((await call('notes', { enabled: true })).ok, true); a.equal((await call('notes-open', {})).ok, true);
 a.equal(W.panelId, '$notes'); a.equal(W.notesView.getBounds().width, 480); a.equal(W.notesView.getBounds().x, 52); a.equal(W.notesView.getBounds().y, 114);
 const wc = W.notesView.webContents; a.equal(wc.prefs.preload, path.resolve(__dirname, '../pages/preload-docs.js')); a.equal(wc.prefs.nodeIntegration, false); a.equal(wc.prefs.sandbox, true); a.equal(wc.prefs.contextIsolation, true);
 a.equal(path.basename(wc.file), 'notes-panel.html'); a.deepEqual(wc.popup({}), { action: 'deny' });
 let prevented = 0; wc.emit('will-navigate', { preventDefault() { prevented++; } }); wc.emit('will-redirect', { preventDefault() { prevented++; } }); a.equal(prevented, 2);
 const event = { sender: wc, senderFrame: wc.mainFrame };
 a.equal(sidebar.isNotesSender(W, event), true); a.equal(sidebar.isNotesSender(other, event), false);
 a.equal(sidebar.isNotesSender(W, { ...event, senderFrame: { url: wc.mainFrame.url } }), false);
 for (const url of ['https://evil.test/notes-panel.html', 'file:///tmp/notes-panel.html', pathToFileURL(path.resolve(__dirname, '../pages/docs.html')).href]) { const saved = wc.mainFrame.url; wc.mainFrame.url = url; a.equal(sidebar.isNotesSender(W, event), false); wc.mainFrame.url = saved; }
 a.equal(require('../internal-pages').pageOf(wc.mainFrame.url), 'pages/notes-panel.html');
 a.equal(sidebar.action(W, 'pin'), true); a.equal(sidebar.close(W, true), false);
 await call('resize', { width: 410, active: false }); a.equal(W.notesWidth, 410); a.equal(settings.of(P).get('sidebar').panels.length, 0);
 focused = wc; a.equal(sidebar.focused(W), true); sidebar.close(W); await require('../motion').settled(); a.equal(wc.isDestroyed(), false); a.equal((await call('notes-open', {})).ok, true);
 wc.flush = false; a.equal((await call('notes', { enabled: false })).ok, false); a.equal(settings.of(P).get('sidebar').notes, true);
 wc.flush = true; a.equal((await call('notes', { enabled: false })).ok, true); a.equal(W.panelId, null); a.equal(sidebar.open(W, '$notes'), false);
 a.equal((await call('notes', { enabled: true }, privateW)).ok, true); a.equal((await call('notes-open', {}, privateW)).ok, true); a.equal(privateW.notesView.webContents.prefs.session, require('../incognito').uiSession(Pi)); a.ok(!privateW.notesView.webContents.prefs.session.partition.startsWith('persist:')); a.equal(sidebar.open(privateW, '$performance'), false); a.equal(sidebar.open(privateW, 'web'), false);
 a.equal(sidebar.privateAllowed(privateW, 'sidebar:resize'), true); a.equal(sidebar.privateAllowed(privateW, 'sidebar:configure'), false); a.deepEqual(sidebar.state(privateW).panels, []);
 // Live changes reach tab editors, both native panels and chat, scoped to this profile.
 await call('notes', { enabled: true }); sidebar.open(other, '$notes'); const tab = new Contents(), chat = new Contents(); W.tabs.internalContents = kind => kind === 'docs' ? [tab] : kind === 'chat' ? [chat] : [];
 const ipc = new Map(); docs.register({ windows: () => windows, handle: (ch, fn, from) => ipc.set(ch, { fn, from }) });
 for (const [ch, h] of ipc) if (ch !== 'docs:new' && ch !== 'docs:workspace-open' && !ch.startsWith('draw:')) a.ok(h.from.includes('notes-panel'), ch); // the whiteboard page has its own channels (159)
 const meta = { W, profile: P, sender: wc }, run = (name, p) => ipc.get('docs:' + name).fn(p, meta);
 const pd = (await ipc.get('docs:create').fn({ title: 'Private panel doc', markdown: 'Memory only' }, { W: privateW, profile: Pi, sender: privateW.notesView.webContents })).doc;
 a.equal(docs.of(P).has(pd.id), false); a.equal(docs.of(Pi).get(pd.id).markdown, 'Memory only'); a.equal(fs.existsSync(Pi.dir), false);
 const d = (await run('create', { title: 'Panel doc', markdown: 'One' })).doc;
 for (const receiver of [wc, other.notesView.webContents, tab, chat]) a.ok(receiver.events.some(([ch, e]) => ch === 'docs:changed' && e.id === d.id));
 a.ok(!privateW.notesView.webContents.events.some(([ch, e]) => ch === 'docs:changed' && e.id === d.id));
 const next = (await run('create', { title: 'Next doc', markdown: '' })).doc;
 const receivers = [wc, other.notesView.webContents, tab, chat], beforeBatch = receivers.map(r => r.events.length), privateEvents = privateW.notesView.webContents.events.length;
 a.equal((await run('reorder', { kind: 'doc', parentId: null, ids: [next.id, d.id] })).ok, true);
 receivers.forEach((receiver, i) => { a.equal(receiver.events.length, beforeBatch[i] + 1); a.equal(receiver.events.at(-1)[0], 'docs:changed'); });
 a.equal(privateW.notesView.webContents.events.length, privateEvents);
 await run('lock', { id: d.id, dirty: true }); a.throws(() => docs.of(P).update(d.id, { markdown: 'AI' }, 'ai'), /owner is editing/);
 wc.emit('destroyed'); a.equal(docs.of(P).editing(d.id), false);
 // Execute the quick-settings control and pin, using the actual sidebar handlers.
 const nodes = new Map(), events = {}, make = () => ({ children: [], dataset: {}, append(...n) { this.children.push(...n); }, after(n) { nodes.set(n.id, n); }, setAttribute(k, v) { this[k] = v; } });
 for (const id of ['panelPins', 'quickBrowser', 'quickMessage', 'panelName', 'panelMore']) nodes.set(id, make());
 const epoch = { on: (ch, fn) => events[ch] = fn, sidebar: { state: async () => call('state', {}), notes: enabled => call('notes', { enabled }), notesOpen: () => call('notes-open', {}) } };
 const source = fs.readFileSync(require.resolve('../shell/notes-panel'), 'utf8'), presets = require('../pages/panel-presets');
 const ui = surface => vm.runInNewContext(source, { URLSearchParams, location: { search: surface ? '?surface=' + surface : '' }, isRail: false, isSplit: false, document: { createElement: make, getElementById: id => nodes.get(id) }, epoch, epochPanelPresets: presets });
 ui(''); const checkbox = nodes.get('quickBrowser').children[0].children[0]; a.equal(checkbox.role, 'switch'); checkbox.checked = true; await checkbox.onchange(); a.equal(settings.of(P).get('sidebar').notes, true);
 ui('sidebar'); await new Promise(setImmediate); a.match(nodes.get('notesOpen').innerHTML, /<circle/); await nodes.get('notesOpen').onclick();
 checkbox.checked = false; await checkbox.onchange(); a.equal(settings.of(P).get('sidebar').notes, false);
 for (const w of windows) sidebar.dispose(w); docs.of.drop(P.id); docs.of.drop(Pi.id); settings.of.drop?.(P.id); settings.of.drop?.(Pi.id); profiles.dropEphemeral(Pi);
 await require('./w10-notes-workspace')(true);
 console.log('w10 notes panel self-check ok · registration, exact-frame trust, geometry, quick add/remove, sync, editing lock and private memory');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(temp, { recursive: true, force: true }));
