// Offline reference matrices, temporary launcher/profile data, fake windows and owner-only media/Handoff checks.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const qr = require('../qr'), apps = require('../site-apps'), settings = require('../settings-store'), profiles = require('../profiles'), phone = require('../phone'), media = require('../media-player'), sidebar = require('../sidebar');
// SHA256 of full matrices from python-qrcode 8.2, forced byte mode/M, no quiet border. Fixture only, no test dependency.
for (const v of require('./qr-vectors.json')) assert.equal(crypto.createHash('sha256').update(qr.encode(v.text, v).cells.flat().map(Number).join('')).digest('hex'), v.sha256, `version ${v.version}, mask ${v.mask}`);
assert.equal(qr.encode('a'.repeat(412)).version, 15); assert.throws(() => qr.encode('a'.repeat(413))); assert.throws(() => qr.encode('🙂'.repeat(104)));
for (const text of ['https://a.test/', 'https://a.test/é', 'a'.repeat(200)]) {
  const chosen = qr.encode(text), cost = qr.penalty(chosen.cells);
  for (let mask = 0; mask < 8; mask++) assert.ok(cost <= qr.penalty(qr.encode(text, { version: chosen.version, mask }).cells));
}
for (const [text, n] of [['(3) WhatsApp', 3], [' (101) Mail', 101], ['(999999) X', 999], ['(0) Mail', 0], ['(3x) Mail', 0], ['Mail (3)', 0], ['(3)', 0], [null, 0], ['<script>(9)</script>', 0]]) assert.equal(sidebar.unreadCount(text), n);
assert.equal(apps.fromArgv(['epoch', '--site-app=' + 'a'.repeat(32)]), 'a'.repeat(32)); assert.equal(apps.fromArgv([null, '--site-app=../x']), null); assert.equal(apps.fromArgv(null), null);
for (const id of ['../x', 'a/../b', 'A'.repeat(32), 'a'.repeat(31), '', null]) { assert.equal(apps.validId(id), false); assert.throws(() => apps.partition({ id: 'default' }, id)); }
for (const name of ['..', '../X', 'A/B', 'A:B', 'A\\B', ' A', '\nX', '']) assert.equal(apps.validName(name), false);
for (const url of ['file:///tmp/a', 'javascript:alert(1)', 'https://u:p@x.test', 'https://x.test/\n', 'https://x.test/ a']) assert.equal(apps.webUrl(url), null);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-wave2-')), channels = {}, sessions = new Map(), activity = [];
// 68: the page preload's Media Session hook runs only the page's own four handlers and answers only true/false
{
  const vm = require('node:vm'), { inPage } = require('../preload-page');
  const g = vm.createContext({ DOMException }); vm.runInContext(`class MediaSession { setActionHandler(action, handler) { if (!['play','pause','nexttrack','previoustrack','seekto'].includes(action)) throw new TypeError('bad action'); } } var navigator = { mediaSession: new MediaSession() }; var calls = [];`, g);
  let ask; g.listen = cb => { ask = cb; };
  vm.runInContext(`(${inPage})({ ghost: false, chromeFull: null, scriptlets: null, media: listen })`, g);
  vm.runInContext(`navigator.mediaSession.setActionHandler('nexttrack', d => calls.push(d.action)); navigator.mediaSession.setActionHandler('seekto', () => calls.push('seek'));`, g);
  assert.equal(ask('has:nexttrack'), true); assert.equal(ask('has:previoustrack'), false); assert.equal(ask('run:seekto'), false);
  assert.equal(ask('run:nexttrack'), true); assert.deepEqual([...vm.runInContext('calls', g)], ['nexttrack']);
  vm.runInContext(`navigator.mediaSession.setActionHandler('nexttrack', null)`, g); assert.equal(ask('has:nexttrack'), false);
  assert.throws(() => vm.runInContext(`navigator.mediaSession.setActionHandler('bogus', () => {})`, g), /bad action/);
  assert.match(vm.runInContext('MediaSession.prototype.setActionHandler.toString()', g), /\[native code\]/);
}
let seq = 0, normalUrls = [];
class Contents extends EventEmitter {
  constructor(prefs) { super(); this.id = ++seq; this.prefs = prefs; this.ops = []; this.mainFrame = { send: (channel, n, op) => { assert.equal(channel, 'epoch:media'); this.ops.push(op); queueMicrotask(() => { channels['epoch:media-done']({ sender: this, senderFrame: {} }, n, true); channels['epoch:media-done']({ sender: this, senderFrame: this.mainFrame }, n, op === 'state' ? { metadata: this.hasSession, playing: false, paused: false } : this.hasSession); }); } }; this.url = ''; this.title = 'Media fixture'; this.keys = []; this.paused = false; this.hasSession = false; this.navigationHistory = { canGoBack: () => false }; }
  isDestroyed() { return !!this.dead; } getURL() { return this.url; } getTitle() { return this.title; } setWindowOpenHandler(fn) { this.popup = fn; } send(channel, value) { this.last = { channel, value }; }
  async loadFile(file) { this.url = require('node:url').pathToFileURL(file).href; this.mainFrame.url = this.url; this.emit('did-finish-load'); } async loadURL(url) { this.url = url; this.mainFrame.url = url; } close() { this.dead = true; this.emit('destroyed'); } reload() { this.reloaded = true; }
  isCurrentlyAudible() { return this.tracks?.some(t => !t.paused) || false; }
  async executeJavaScriptInIsolatedWorld(world, scripts) {
    assert.equal(world, media.WORLD); this.script = scripts[0].code;
    assert.ok(!/querySelector.*input|password|fetch\(/.test(this.script));
    if (!this.playerWorld) {
      // Run the real probe and transport in one page world. A second,
      // idle track ahead of it in DOM order must never be started.
      const track = (name, paused) => ({ tagName:'AUDIO', readyState:4, duration:90, volume:1,
        paused, currentTime:paused ? 0 : 12, currentSrc:'https://media.test/' + name,
        getBoundingClientRect:()=>({}), pause(){ this.paused = true; }, async play(){ this.paused = false; } });
      this.tracks = [track('intro', true), track('song', false)];
      this.playerWorld = vm.createContext({ navigator:{}, getComputedStyle:()=>({}),
        document:{querySelectorAll: selector => { assert.equal(selector, 'audio,video'); return this.tracks; }} });
    }
    return vm.runInContext(this.script, this.playerWorld);
  }
  sendInputEvent(key) { this.keys.push(key); } }
class View { constructor({ webPreferences }) { this.webContents = new Contents(webPreferences); } setBounds(b) { this.bounds = b; } }
class Window extends EventEmitter { constructor(opts) { super(); assert.equal(opts.show, false); this.contentView = { addChildView() {} }; } getContentSize() { return [1000, 760]; } isDestroyed() { return !!this.dead; } isFocused() { return false; } close() { this.dead = true; this.emit('closed'); } destroy() { this.close(); } focus() { throw Error('Tests must never focus'); } setTitle(t) { this.title = t; } }
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=', 'base64');
const electron = { BaseWindow: Window, WebContentsView: View, ipcMain: { handle: (name, fn) => { channels[name] = fn; }, on: (name, fn) => { channels[name] = fn; } }, nativeImage: { createFromDataURL: () => ({ isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }), toPNG: () => png }) }, session: { fromPartition: id => { if (!sessions.has(id)) sessions.set(id, { clearStorageData: async () => {}, clearCache: async () => {}, closeAllConnections: async () => {} }); return sessions.get(id); } } };
const Module = require('node:module'), original = Module._load;
Module._load = function(id, ...rest) { return id === 'electron' ? electron : original.call(this, id, ...rest); };
const P = { id: 'default', dir: path.join(tmp, 'Profiles', 'default') }, B = { id: 'abcd1234', dir: path.join(tmp, 'Profiles', 'abcd1234') };
const pc = P => ({ profile: P, userData: P.dir, dir: P.dir, isTest: true });
const ctx = { root: tmp, isTest: true, siteAppsDir: path.join(tmp, 'Launchers'), forProfile: pc, handle: (name, fn) => { channels[name] = fn; }, phoneActivity: { setUserActivity: (...args) => activity.push(args), invalidateCurrentActivity: () => activity.push(null) }, openBrowser: () => ({ tabs: { create: ({ url }) => normalUrls.push(url) } }), layoutWindow() {} };
const oldWatch = require('../safe-browsing').watch, oldBlock = require('../blocker').watch, oldLook = require('../looks').attach, oldPrepare = require('../spaces').prepare;
(async () => {
  try {
    fs.mkdirSync(P.dir, { recursive: true }); fs.mkdirSync(B.dir, { recursive: true }); profiles.register(ctx); await profiles.init(tmp); settings.setRoot?.(tmp);
    require('../safe-browsing').watch = () => {}; require('../blocker').watch = () => {}; require('../looks').attach = () => {}; require('../spaces').prepare = () => {};
    apps.register(ctx); phone.register(ctx); media.register(ctx);
    const actual = profiles.get('default'); actual.dir = P.dir;
    const wc = new Contents({}), other = new Contents({}); wc.url = 'https://a.test/';
    let active = 1;
    const state = () => ({ id: 1, title: 'Fixture', url: wc.url, visible: active === 1, wc });
    const W = { profile: actual, win: new Window({ show: false }), shellView: new View({ webPreferences: {} }), tabs: { activeId: () => active, list: () => ({ tabs: [state()] }), listAll: () => ({ spaces: { home: { tabs: [state()] } } }), wcOf: () => wc, resourceTabs: () => [state()], setSpace() {}, spaceOf: () => 'home', activate: id => { active = id; } } };
    assert.equal(apps.edit(W, { tabId: 1, url: wc.url }).ok, true);
    const result = await apps.install(W, { name: 'Fixture', icon: { kind: 'glyph', value: 'globe' }, png: 'data:image/png;base64,' + png.toString('base64') }); assert.equal(result.ok, true);
    const a = settings.of(actual).get('siteApps')[0], dest = apps.bundlePath(actual, a), info = require('plist').parse(fs.readFileSync(path.join(dest, 'Contents/Info.plist'), 'utf8'));
    assert.equal(info.CFBundleName, 'Fixture'); assert.equal(info.CFBundleIdentifier, `com.yuuv.epochbrowser.site.default.${a.id}`); assert.ok(fs.readFileSync(path.join(dest, 'Contents/MacOS/launch'), 'utf8').includes('open -n -b com.yuuv.epochbrowser --args')); assert.notEqual(apps.partition(actual, a.id), apps.partition(B, a.id)); assert.ok(fs.readFileSync(path.join(dest, 'Contents/MacOS/launch'), 'utf8').includes('--site-app=' + a.id)); assert.equal(fs.statSync(path.join(dest, 'Contents/MacOS/launch')).mode & 0o777, 0o755);
    apps.register({ ...ctx, siteAppsDir: undefined }); assert.ok(apps.bundlePath(actual, a).startsWith(path.join(tmp, 'Applications', 'Epoch Apps') + path.sep)); apps.register(ctx);
    assert.equal(settings.of(B).get('siteApps').length, 0); assert.equal(settings.create(pc(actual)).get('siteApps')[0].id, a.id);
    const record = apps.live.get('default:' + a.id); assert.ok(record); assert.ok(!record.view.webContents.prefs.nodeIntegration); assert.equal(record.chrome.webContents.prefs.preload.endsWith('preload-site-app.js'), true);
    const firstWebPage = require('../first-web-page'); let released = false;
    firstWebPage.ready.then(() => { released = true; });
    record.chrome.webContents.emit('did-start-navigation', { url: 'https://chrome-fixture.test/', isMainFrame: true });
    record.view.webContents.emit('did-start-navigation', { url: a.url, isMainFrame: false });
    record.view.webContents.emit('did-start-navigation', { url: a.url, isMainFrame: true, isSameDocument: true });
    record.view.webContents.emit('did-start-navigation', { url: 'file:///fixture/app.html', isMainFrame: true });
    await Promise.resolve(); assert.equal(firstWebPage.seen, false); assert.equal(released, false);
    record.view.webContents.emit('did-start-navigation', { url: a.url, isMainFrame: true });
    await Promise.resolve();
    assert.equal(firstWebPage.seen, true, 'a site-app page releases quiet launch without a browser tab');
    assert.equal(released, true, 'site-app navigation resolves the shared promise');
    assert.deepEqual(apps.lookContents(actual), [record.chrome.webContents]);
    assert.deepEqual(apps.lookContents(B), [], 'site-app look targets stay inside the owning profile');
    const e = { sender: wc, senderFrame: wc.mainFrame }; assert.equal(channels['site-app:action'](e, null).ok, false); assert.equal(channels['site-app:action'](e, { op: 'reload' }).ok, false);
    assert.equal(channels['site-app:action']({ sender: record.chrome.webContents, senderFrame: record.chrome.webContents.mainFrame }, { op: 'reload' }).ok, true);
    let prevented = false; record.view.webContents.emit('will-navigate', { preventDefault() { prevented = true; } }, 'https://elsewhere.test/'); assert.equal(prevented, true); assert.deepEqual(normalUrls, ['https://elsewhere.test/']);
    const host = new URL(a.url).hostname; prevented = false;
    record.view.webContents.emit('will-navigate', { preventDefault() { prevented = true; } }, `https://accounts.${host}/login`); assert.equal(prevented, false, 'same registrable site stays in the app');
    record.view.webContents.emit('will-navigate', { isMainFrame: false, preventDefault() { prevented = true; } }, 'https://ads.example/'); assert.equal(prevented, false, 'frames never open browser tabs'); assert.equal(normalUrls.length, 1);
    prevented=false;record.view.webContents.emit('will-redirect',{isMainFrame:true,preventDefault(){prevented=true;}},'https://signin.example/');assert.equal(prevented,false,'server sign-in redirects stay in the app outside focus');assert.equal(normalUrls.length,1);
    await apps.manage(W, { id: a.id, op: 'rename', name: 'fixture' }); assert.equal(settings.of(actual).get('siteApps')[0].name, 'fixture', 'case-only rename');
    await apps.manage(W, { id: a.id, op: 'rename', name: 'Renamed' }); assert.equal(fs.existsSync(dest), false); assert.equal(settings.of(actual).get('siteApps')[0].name, 'Renamed');
    assert.equal((await apps.manage(W, { id: a.id, op: 'uninstall' })).ok, false); assert.equal((await apps.manage({ profile: { incognito: true } }, { id: a.id, op: 'open' })).ok, false);
    assert.equal((await apps.manage(W, { id: a.id, op: 'uninstall', confirmed: true })).ok, true); assert.equal(settings.of(actual).get('siteApps').length, 0); assert.equal(fs.existsSync(apps.bundlePath(actual, { ...a, name: 'Renamed' })), false);
    const part = path.join(tmp, 'Partitions', apps.partition(actual, a.id).slice(8)); fs.mkdirSync(part, { recursive: true }); fs.writeFileSync(path.join(part, 'fixture'), 'old session'); apps.clean(actual); assert.equal(fs.existsSync(part), false);
    phone.update(W, true); assert.deepEqual(activity.at(-1), ['NSUserActivityTypeBrowsingWeb', {}, wc.url]); assert.equal(phone.send(W, { tabId: 1, url: wc.url }).ok, true); assert.equal(phone.send(W, { tabId: 1, url: 'https://stale.test/' }).ok, false);
    const tourWindow={...W,tabs:{...W.tabs,list:()=>({tabs:W.tabs.list().tabs.map(t=>({...t,tour:true}))})}};
    phone.update(tourWindow,true);assert.equal(activity.at(-1),null,'tour activation invalidates Handoff');
    assert.equal(phone.state(),'');assert.equal(phone.send(tourWindow,{tabId:1,url:wc.url}).ok,false,'tour has no QR or Handoff export');
    const warnWc = new Contents({}); warnWc.url = 'file:///pages/dangerous.html?host=evil.test';
    const warnWindow = { ...W, tabs: { ...W.tabs, list: () => ({ tabs: [{ ...state(), url: 'https://evil.test/' }] }), wcOf: () => warnWc } };
    phone.update(warnWindow, true); assert.equal(activity.at(-1), null, 'Safe Browsing warning never publishes blocked URL to Handoff'); assert.equal(phone.state(), ''); warnWc.close();
    phone.update({ ...W, profile: { incognito: true } }, true); assert.equal(activity.at(-1), null); wc.url = 'file:///tmp/test'; phone.update(W, true); assert.equal(activity.at(-1), null); wc.url = 'https://a.test/';
    media.watch(W, wc, { tabId: 1 }); media.watch(W, other, { panelId: 'mail' }); wc.emit('media-started-playing'); await require('../media-state').reconcile(wc); assert.equal(await media.state(W), null, 'active views are excluded'); active = 2;
    let player = await media.state(W); assert.equal(player.tabId, 1); assert.equal(player.next, false);
    W.sidebarView = new View({ webPreferences: {} });
    const shellMessage = W.shellView.webContents.last; await media.refresh(W);
    assert.equal(W.sidebarView.webContents.last.channel, 'media:update');
    assert.equal(W.sidebarView.webContents.last.value.player.tabId, 1, 'sidebar receives background media');
    assert.equal(W.shellView.webContents.last, shellMessage, 'address bar receives no player updates');
    assert.equal((await media.action(W, { tabId: 2, op: 'toggle' })).ok, false);
    assert.equal((await media.action(W, { tabId: 1, op: 'next' })).ok, false); wc.hasSession = true;
    assert.equal((await media.action(W, { tabId: 1, op: 'next' })).ok, true, 'the page main frame runs its own handler'); assert.deepEqual(wc.keys, [], 'no global/native media keys or focus changes');
    assert.equal(wc.ops.filter(op => op.startsWith('run:')).at(-1), 'run:nexttrack'); assert.ok(wc.ops.every(op => /^(state|(has|run):(nexttrack|previoustrack|play|pause))$/.test(op)), 'only action names reach the page');
    player = await media.state(W); assert.equal(player.next, true); assert.equal(player.previous, true);
    assert.ok((await media.action(W, { tabId: 1, op: 'toggle' })).ok); assert.equal((await media.state(W)).paused, true);
    assert.deepEqual(wc.tracks.map(t => t.paused), [true, true]);
    assert.ok((await media.action(W, { tabId: 1, op: 'toggle' })).ok); assert.equal((await media.state(W)).paused, false);
    assert.deepEqual(wc.tracks.map(t => t.paused), [true, false]);
    await media.action(W, { tabId: 1, op: 'go' }); assert.equal(active, 1);
    other.url = 'https://mail.test/'; other.emit('media-started-playing'); await require('../media-state').reconcile(other); assert.equal((await media.state(W)).panelId, 'mail'); W.panelId = 'mail'; W.panelShowing = true; assert.equal(await media.state(W), null);
    media.dispose(W); wc.close(); other.close();
    const s = settings.of(actual); assert.equal(s.set('sidebar', { enabled: true, panels: [{ id: 'mail', name: 'Mail', url: 'https://mail.test/', showUnread: false }] }).ok, true); assert.equal(settings.create(pc(actual)).get('sidebar').panels[0].showUnread, false); assert.equal(s.set('sidebar', { enabled: true, panels: [{ id: 'mail', name: 'Mail', url: 'https://mail.test/', showUnread: 'yes' }] }).ok, false);
    const source = fs.readFileSync(path.join(__dirname, '../shell/index.html'), 'utf8');
    assert.ok(!source.includes('id="mediaChip"'), 'address bar has no background-media chip');
    for (const file of ['wave2-apps.js']) for (const [, id] of fs.readFileSync(path.join(__dirname, '../shell', file), 'utf8').matchAll(/\$\('(#[-a-zA-Z0-9]+)'\)/g)) assert.ok(source.includes(`id="${id.slice(1)}"`));
    console.log('wave 2 self-check ok · 120 QR vectors, temporary launchers, profiles, stale/private refusals, Handoff, unread counts and isolated media controls');
  } finally {
    require('../safe-browsing').watch = oldWatch; require('../blocker').watch = oldBlock; require('../looks').attach = oldLook; require('../spaces').prepare = oldPrepare;
    Module._load = original; fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
