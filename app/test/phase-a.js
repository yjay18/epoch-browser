// Phase A self-checks: temporary profiles, fake views and fake process priorities only. Never starts Electron.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const profiles = require('../profiles'), settings = require('../settings-store'), tabs = require('../tabs');
const permissions = require('../permissions'), privacy = require('../privacy'), shield = require('../site-shield');
const sidebar = require('../sidebar'), limiter = require('../limiter');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-phase-a-'));
let sequence = 1000, all = [], hooks = 0, nativeSheets = 0;
class Contents extends EventEmitter {
  constructor(prefs = {}) {
    super(); this.id = ++sequence; this.prefs = prefs; this.session = prefs.session; this.url = ''; this.title = ''; this.dead = false; this.background = false; this.fps = 60; this.pid = this.id; this.mainFrame = {};
    this.entries = []; this.index = -1;
    this.navigationHistory = { canGoBack: () => this.index > 0, canGoForward: () => this.index + 1 < this.entries.length,
      getAllEntries: () => this.entries, getActiveIndex: () => this.index,
      restore: async h => { this.entries = h.entries; this.index = h.index; this.url = h.entries[h.index].url; } };
    all.push(this);
  }
  getURL() { return this.url; } getTitle() { return this.title; } isDestroyed() { return this.dead; } isLoading() { return false; }
  getZoomFactor() { return this.zoom || 1; } setZoomFactor(f) { this.zoom = f; } setZoomMode(m) { this.zoomMode = m; } setWindowOpenHandler(fn) { this.popup = fn; } setAudioMuted() {} isAudioMuted() { return false; }
  getOSProcessId() { return this.pid; } getBackgroundThrottling() { return this.background; } setBackgroundThrottling(v) { this.background = v; }
  isOffscreen() { return true; } getFrameRate() { return this.fps; } setFrameRate(v) { this.fps = v; }
  focus() {} send() {} stop() {} reload() { this.reloaded = true; }
  async loadURL(url) { this.url = url; this.entries.push({ url, title: this.title }); this.index = this.entries.length - 1; }
  async loadFile() {}
  async executeJavaScriptInIsolatedWorld() { return { playing: !!this.realMedia, paused: false }; }
  close(opts) {
    if (opts?.waitForBeforeUnload && this.hang) return;
    if (opts?.waitForBeforeUnload && this.dirty) { this.emit('will-prevent-unload', { preventDefault() { throw new Error('must not override veto'); } }); return; }
    this.dead = true; this.emit('destroyed');
  }
}
class View {
  constructor(o = {}) { this.webContents = new Contents(o.webPreferences); this.visible = false; this.bounds = {}; }
  setVisible(v) { this.visible = v; } getVisible() { return this.visible; } setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; } setBackgroundColor() {}
}
const sessions = new Map();
let shownMenu;
const electron = { Menu: { buildFromTemplate: template => ({ popup() { shownMenu = template; } }) }, WebContentsView: View, session: { fromPartition: name => {
  if (!sessions.has(name)) sessions.set(name, { partition: name }); return sessions.get(name);
} }, dialog: { showMessageBoxSync: () => { nativeSheets++; throw new Error('unexpected native dialog'); } }, webContents: { getAllWebContents: () => all.filter(w => !w.dead) } };
require.cache[require.resolve('electron')] = { exports: electron };
function windowRecord(P) {
  const win = { getContentSize: () => [1280, 800], contentView: { addChildView() {}, removeChildView() {} } };
  const m = tabs.createManager({ profile: P, win, barHeight: 81, viewPrefs: {}, spaces: { ids: () => ['home'], list: () => [{ id: 'home', name: 'Home' }], has: s => s === 'home', defaultId: () => 'home', sessionFor: () => ({}) }, raiseShell() {}, onChange() {}, onActive() {}, onSlash() {}, onWebContents: () => { hooks++; return () => hooks--; } });
  return { profile: P, win, tabs: m, shellView: new View(), phasePrefs: {} };
}
(async () => {
  try {
    profiles.register({ isTest: true, userData: dir, root: dir, handle() {} }); await profiles.init(dir);
    const A = profiles.fallback(), B = { id: 'other', dir: path.join(dir, 'other') }; fs.mkdirSync(B.dir);
    const sa = settings.of(A), sb = settings.of(B);
    assert.deepEqual(sa.get('limiter'), { ramGB: 0, sleepMinutes: 0, cpu: false }); assert.equal(sa.get('sidebar').enabled, false);
    for (const [key, value] of [['limiter', { ramGB: -1, sleepMinutes: 0, cpu: false }], ['limiter', { ramGB: 2, sleepMinutes: -1, cpu: true }], ['teaching', { recording: 1 }], ['backgroundAgent', { enabled: 'true' }],
      ...['file:///private/tmp/x', 'javascript:alert(1)', 'https://user:pass@example.test'].map(url => ['sidebar', { enabled: true, width: 400, panels: [{ id: 'a', name: 'A', url }] }])]) assert.equal(sa.set(key, value).ok, false);
    const panelDefaults = [{ id: 'wa', name: 'WhatsApp', url: 'https://web.whatsapp.com/' }, { id: 'ms', name: 'Messenger', url: 'https://www.messenger.com/' }, { id: 'custom', name: 'Custom', url: 'https://custom.test/' }];
    assert.equal(sa.set('sidebar', { enabled: true, panels: panelDefaults }).ok, true);
    assert.deepEqual(sa.get('sidebar').panels.map(p => [p.width, p.zoom]), [[760, .8], [760, .8], [760, 1]]);
    for (const patch of [{ width: 359 }, { width: Infinity }, { zoom: 0 }, { zoom: '80' }]) assert.equal(sa.set('sidebar', { enabled: true, panels: [{ ...panelDefaults[0], ...patch }] }).ok, false);
    assert.equal(sa.set('sidebar', { enabled: true, panels: [{ ...panelDefaults[0], width: 760, zoom: .67 }, panelDefaults[1]] }).ok, true);
    assert.deepEqual(settings.create({ userData: A.dir }).get('sidebar').panels.map(p => [p.width, p.zoom]), [[760, .67], [760, .8]]);
    assert.equal(sa.set('limiter', { ramGB: Math.ceil(os.totalmem() / 1024 ** 3) + 1, cpu: false }).ok, false);
    assert.equal(sa.set('limiter', { ramGB: 0, cpu: 4 }).ok, false);
    assert.equal(sa.set('teaching', { recording: true }).ok, true); assert.equal(sb.get('teaching').recording, false);
    assert.equal(settings.create({ userData: A.dir }).get('teaching').recording, true);
    sa.set('sidebar', { enabled: false, panels: [] });
    const Pi = profiles.ephemeral(A); settings.of(Pi).set('teaching', { recording: true });
    assert.equal(settings.of(Pi).get('sidebar').enabled, false); assert.equal(fs.existsSync(Pi.dir), false, 'incognito settings never reach disk'); profiles.dropEphemeral(Pi);
    const pa = permissions.of(A), pb = permissions.of(B);
    assert.equal(permissions.setForSite(A, null, 'https://meet.test', 'camera', 'allow').ok, true);
    assert.equal(pa.origins.get('https://meet.test').camera, 'allow'); assert.equal(pb.origins.size, 0);
    assert.equal(permissions.setForSite(A, null, 'https://meet.test', 'display-capture', 'allow').ok, false);
    assert.equal(permissions.setForSite(A, null, 'http://meet.test', 'camera', 'allow').ok, false);
    permissions.setForSite(A, null, 'https://meet.test', 'camera', 'ask'); assert.equal(pa.origins.has('https://meet.test'), false);
    {
      const site = 'https://revoke-fail.test', disk = require('../store'), write = disk.writePrivate;
      assert.equal(permissions.setForSite(A, null, site, 'camera', 'allow').ok, true);
      try {
        disk.writePrivate = () => false;
        assert.deepEqual(permissions.setForSite(A, null, site, 'microphone', 'allow'), { ok: false, error: 'save', message: 'Couldn’t save. No new access granted.' });
        assert.equal(pa.origins.get(site).microphone, undefined);
        const revoked = permissions.setForSite(A, null, site, 'camera', 'ask');
        assert.equal(revoked.ok, false); assert.equal(revoked.error, 'save'); assert.equal(revoked.pending, true);
        assert.equal(pa.origins.has(site), false, 'revocation applies immediately in memory');
        assert.equal(pa.pending.has(site), true);
        assert.equal(permissions.create({ userData: A.dir }).origins.get(site).camera, 'allow', 'restart before retry still sees prior disk grant');
        assert.equal(permissions.retry(A, site).error, 'save');
      } finally { disk.writePrivate = write; }
      assert.equal(permissions.retry(A, site).ok, true);
      assert.equal(pa.pending.has(site), false);
      assert.equal(permissions.create({ userData: A.dir }).origins.has(site), false, 'restart after retry persists revocation');
    }
    const calls = []; await privacy.clearSite({ clearData: async p => calls.push(p) }, 'https://meet.test');
    assert.deepEqual(calls[0].origins, ['https://meet.test']); assert.ok(calls[0].dataTypes.includes('cookies') && calls[0].dataTypes.includes('indexedDB'));
    const wcUsage = { session: { cookies: { get: async () => [{ name: 'secret', value: 'never returned' }] } }, debugger: { isAttached: () => true } };
    assert.deepEqual(await privacy.siteData(wcUsage, 'https://meet.test'), { cookies: 1, bytes: null });
    let attached = false, detached = false; wcUsage.debugger = { isAttached: () => attached, attach: () => { attached = true; }, detach: () => { detached = true; attached = false; }, sendCommand: async () => ({ usage: 1024 }) };
    const usage = await privacy.siteData(wcUsage, 'https://meet.test'); assert.equal(usage.bytes, 1044); assert.equal(detached, true); assert.ok(!JSON.stringify(usage).includes('secret'));
    wcUsage.debugger = { isAttached: () => false, attach() { throw new Error('busy'); }, detach() { throw new Error('must not detach a foreign debugger'); } };
    assert.equal((await privacy.siteData(wcUsage, 'https://meet.test')).bytes, null);
    assert.deepEqual(shield.ruleFor({ neverOpen: ['test'], alwaysAsk: ['a.test'] }, 'a.test'), { value: 'never', inherited: ['test'], inheritedValue: 'never' });
    const WA = windowRecord(A), m = WA.tabs;
    const one = m.create({ url: 'https://one.test/' }), two = m.create({ url: 'https://two.test/' });
    m.wcOf(one).title = 'One'; await m.wcOf(one).loadURL('https://one.test/next');
    const first = m.wcOf(one), originalHooks = hooks;
    assert.equal(await m.discard(two), false, 'active');
    m.pin(one, true); assert.equal(await m.discard(one), false, 'pinned'); m.pin(one, false);
    for (const name of ['video', 'pip']) { m.setMeta(one, { [name]: true }); assert.equal(await m.discard(one), false, name); m.setMeta(one, { [name]: false }); }
    first.realMedia = true; first.emit('media-started-playing'); first.emit('media-started-playing'); first.emit('media-paused'); assert.equal(await m.discard(one), false, 'another muted or PiP-disabled player is still running'); first.realMedia = false; first.emit('media-paused');
    first.dirty = true; assert.equal(await m.discard(one), false, 'real beforeunload veto'); assert.equal(nativeSheets, 0); assert.equal(first.dead, false); first.dirty = false;
    assert.equal(await m.discard(one, () => false), false, 'late agent reservation');
    assert.equal(await m.discard(one), true); assert.equal(first.dead, true); assert.equal(hooks, originalHooks);
    const dormant = m.list().tabs.find(t => t.id === one); assert.equal(dormant.sleeping, true); assert.equal(dormant.title, 'One'); assert.equal(dormant.url, 'https://one.test/next');
    assert.equal(m.savedHistoryOf(one).entries.length, 2); m.activate(one); await Promise.resolve();
    assert.equal(m.wcOf(one).url, 'https://one.test/next'); assert.equal(m.wcOf(one).navigationHistory.canGoBack(), true); assert.ok(!m.list().tabs.find(t => t.id === one).sleeping);
    const handlers = {}; shield.register({ handle: (ch, fn) => { handlers[ch] = fn; } });
    const target = { tabId: one, url: m.wcOf(one).url };
    const savedData = privacy.siteData; let releaseData; privacy.siteData = () => new Promise(resolve => { releaseData = resolve; });
    const reading = handlers['site:get'](target, { profile: A }); m.activate(two); releaseData({ cookies: 0, bytes: 0 });
    assert.equal((await reading).ok, false, 'site read is checked again after async data'); privacy.siteData = savedData; m.activate(one);
    privacy.siteData=async()=>({cookies:0,bytes:0});
    const siteRead=await handlers['site:get'](target,{profile:A});privacy.siteData=savedData; assert.deepEqual(siteRead.usedPermissions, []); assert.equal(Object.keys(siteRead.permissions).length,7);
    assert.ok(shield.target(A, target)); assert.equal(shield.target(B, target), null); assert.equal(shield.target(A, { ...target, url: 'https://other.test' }), null);
    assert.equal((await handlers['site:set']({ ...target, op: 'clear' }, { profile: A })).ok, false, 'confirmation mandatory');
    // A site command belongs to the window that opened the sheet, even if an
    // unrelated tab manager has an active tab with a matching number and URL.
    {
      const wrong = { tabs:{ list:()=>({ tabs:[] }), activeId:()=>one } };
      assert.equal((await handlers['site:set']({ ...target, op:'agent', value:'never' }, { profile:A, W:wrong })).ok, false);
      let level = 1, reloads = 0;
      const original = { getURL:()=>target.url, getZoomFactor:()=>level, setZoomFactor:f=>{ level=f; } };
      let page = original;
      const W = { tabs:{ list:()=>({tabs:[{id:one,url:target.url}]}), activeId:()=>one, wcOf:()=>page, refresh(){}, reload(){ reloads++; } } };
      const edit = patch=>handlers['site:set']({...target,...patch},{ profile:A, W });
      assert.ok((await edit({op:'zoom',value:'in'})).ok && level > 1, 'zoom follows the sending window');
      await edit({op:'zoom',value:'reset'});
      const clear = privacy.clearSite;
      try {
        privacy.clearSite = async()=>{ page={...original}; };
        assert.ok((await edit({op:'clear',confirmed:true})).ok);
        assert.equal(reloads,0,'a replacement page at the same address is not reloaded after clearing');
      } finally { privacy.clearSite = clear; }
    }
    // §357: a one-page retry belongs only to the requesting tab, revokes on failure and never touches disk.
    {
      const b = require('../blocker'), wc = m.wcOf(one), url = target.url, release = b.watch(A,one,wc);
      const action = patch => handlers['site:set']({...target,...patch},{profile:A});
      const start = () => wc.emit('did-start-navigation',{url,isMainFrame:true,isSameDocument:false});
      const before = sa.all();
      assert.equal(b.reloadOnce(B, wc, url, true, start),false,'wrong profile');
      assert.equal(b.reloadOnce(A, wc, url, true, ()=>false),false,'refused reload');
      start(); assert.equal(b.pausedFor(A,wc,url),false);
      for (const reason of ['did-fail-load','did-redirect-navigation','render-process-gone','did-start-navigation']) {
        assert.equal((await action({op:'retry'})).ok,true);
        assert.equal(b.pausedFor(A,wc,url),false,'an armed retry does not affect the current page');
        start();
        assert.equal(b.blockingFor(A,url,wc),false);
        assert.equal(b.blockingFor(A,url),true);
        assert.equal(b.blockingFor(B,url,wc),true);
        assert.equal(b.blockingFor(A,'https://different.test/',wc),true);
        wc.emit('did-start-navigation',{url,isMainFrame:false,isSameDocument:false});
        wc.emit('did-start-navigation',{url,isMainFrame:true,isSameDocument:true});
        assert.equal(b.pausedFor(A,wc,url),true);
        wc.emit(reason,{url,isMainFrame:true,isSameDocument:false},{reason:'clean-exit'});
        assert.equal(b.pausedFor(A,wc,url),false,reason);
      }
      assert.equal(b.reloadOnce(A,wc,url,true,()=>{start();return true;}),true);
      release(); assert.equal(b.pausedFor(A,wc,url),false,'detached page');
      assert.deepEqual(sa.all(),before);
      // The destructive reset needs the exact review and never undoes unrelated changes.
      const sw=require('../site-switches'), review=()=>sw.reviewReset(A,wc,url);
      const edit = sa.get('siteSwitches');
      edit.sites['one.test'] = {js:false, mobile:true, hidden:[{sel:'#notice',label:'Notice'}]};
      assert.ok(sa.set('siteSwitches',edit).ok);
      const original=sw.of(A,url), reset={op:'broken',revision:review().revision};
      assert.ok(review().changes.includes('Show 1 hidden element'));
      assert.equal((await action(reset)).ok,false);
      assert.equal((await action({op:'broken',confirmed:true})).ok,false);
      assert.ok(sw.set(A,url,'dark',true).ok);
      assert.equal((await action({...reset,confirmed:true})).ok,false,'stale review');
      assert.ok(sw.set(A,url,'dark',false).ok);
      const seen = [];
      const stop=sa.onChange(()=>seen.push([sw.of(A,url).hidden.length,sa.get('blocker').exceptions.includes('one.test'),sa.get('cookieBanners').off.includes('one.test')]));
      assert.equal((await action({...reset,confirmed:true})).ok,true);
      stop();
      assert.ok(seen.length && seen.every(([n,b,c])=>n===0&&b&&c),'all observers see one completed update');
      assert.ok(review().undo && !sw.reviewReset(B,wc,url).undo && !sw.reviewReset(A,m.wcOf(two),url).undo);
      const undo={op:'undo-reset',revision:review().revision};
      assert.ok(sw.set(A,'https://two.test','dark',true).ok);
      assert.equal((await action(undo)).ok,true);
      assert.equal((await action(undo)).ok,false);
      assert.deepEqual(sw.of(A,url),original);
      assert.equal(sw.of(A,'https://two.test').dark,true);
      assert.equal(sb.get('blocker').exceptions.length,0);
      for (const key of ['blocker','cookieBanners','fingerprint']) assert.deepEqual(sa.get(key),before[key]);
      assert.ok(sa.set('siteSwitches',before.siteSwitches).ok);
      // No default reset if any of the four writes would overflow a preference limit.
      assert.ok(sw.set(A,url,'autoplay',false).ok);
      assert.ok(sa.set('blocker.exceptions',Array.from({length:500},(_,i)=>'site'+i+'.test')).ok);
      const full = sa.all();
      assert.equal((await action({op:'broken',confirmed:true,revision:review().revision})).ok,false);
      assert.deepEqual(sa.all(),full);
      assert.ok(sa.set('blocker',before.blocker).ok && sa.set('siteSwitches',before.siteSwitches).ok);
    }
    assert.equal((await handlers['site:set']({ ...target, op: 'agent', value: 'never' }, { profile: A })).ok, true);
    assert.deepEqual(sa.get('agentSites').neverOpen, ['one.test']); assert.deepEqual(sb.get('agentSites').neverOpen, []);
    sa.set('agentSites', { neverOpen: ['test'], alwaysAsk: [] });
    assert.equal((await handlers['site:set']({ ...target, op: 'agent', value: 'default' }, { profile: A })).error, 'refused');
    sa.set('agentSites', { neverOpen: [], alwaysAsk: ['test'] });
    assert.equal((await handlers['site:set']({ ...target, op: 'agent', value: 'never' }, { profile: A })).ok, true, 'a child may strengthen the parent rule');
    m.activate(two); assert.equal((await handlers['site:set']({ ...target, op: 'permission', permission: 'camera', value: 'allow' }, { profile: A })).ok, false, 'stale target');
    assert.deepEqual(limiter.totals([{ memory: { workingSetSize: 2048 }, cpu: { percentCPUUsage: 2 } }, { memory: { workingSetSize: 1024 }, cpu: { percentCPUUsage: 3 } }]), { ramMB: 3, cpu: 5 });
    const safe = { id: 1 };
    assert.equal(limiter.eligible(safe, new Set()), true);
    for (const flag of ['visible', 'pinned', 'split', 'audible', 'mediaPlaying', 'video', 'pip', 'ownerTyping', 'gated', 'lazy', 'sleeping', 'isHome', 'internal', 'loading']) assert.equal(limiter.eligible({ ...safe, [flag]: true }, new Set()), false, flag);
    assert.equal(limiter.eligible(safe, new Set([1])), false);
    // Shared profile sessions and no incognito persistence. No tab or page adapter is created for a panel.
    const spaces = require('../spaces'), originalPrepare = spaces.prepare;
    spaces.prepare = (ses, id, P) => { ses.prepared = { id, P }; };
    const panelSession = sidebar.sessionFor(A, 'inbox');
    assert.equal(panelSession, sidebar.sessionFor(A, 'inbox')); assert.notEqual(panelSession, sidebar.sessionFor(B, 'inbox'));
    assert.equal(panelSession, spaces.of(A).sessionFor('home')); assert.equal(panelSession.partition, 'persist:space-home');
    assert.throws(() => sidebar.sessionFor({ ...A, incognito: true }, 'inbox'), /incognito/);
    spaces.prepare = originalPrepare;
    sa.set('sidebar', { enabled: true, width: 400, panels: [{ id: 'inbox', name: 'Inbox', url: 'https://inbox.test/' }] });
    const sbHooks = {}; sidebar.register({ root: dir, handle: (ch, fn) => { sbHooks[ch] = fn; }, layoutWindow() {} });
    const look = require('../looks'), savedAttach = look.attach; look.attach = () => {};
    assert.equal(sidebar.open(WA, 'inbox'), true);
    const panel = WA.panels.get('inbox');
    assert.equal(tabs.managerOf(panel.webContents), null); assert.equal(m.pageFor(panel.webContents.id), null);
    assert.equal(panel.webContents.prefs.sandbox, true); assert.equal(panel.webContents.prefs.nodeIntegration, false);
    assert.deepEqual(panel.webContents.popup({ url: 'https://popup.test' }), { action: 'deny' });
    const placed = sidebar.layout(WA, { width: 1280, height: 800, top: 81, bottom: false, page: false, rail: 184, right: 0 });
    assert.deepEqual(placed, { strip: 52, panel: 766 }); assert.equal(panel.getBounds().x, 52); assert.equal(panel.getBounds().width, 760);
    assert.equal(WA.panelDivider.getBounds().x, 812);
    assert.equal(sidebar.clampWidth(100, 1280), 360); assert.equal(sidebar.clampWidth(1200, 1280), 1088);
    assert.equal(sidebar.clampWidth(400, 500, 200), 200, 'small windows keep the overlay in bounds');
    assert.equal(sbHooks['sidebar:resize']({ width: NaN }, { W: WA, profile: A }).ok, false);
    assert.equal(sbHooks['sidebar:resize']({ width: 500, active: true }, { W: WA, profile: A }).ok, true);
    assert.equal(sa.get('sidebar').panels[0].width, 760, 'live resizing does not write on every frame');
    sidebar.layout(WA, { width: 1280, height: 800, top: 81, bottom: false, page: false, rail: 184, right: 0 });
    assert.equal(panel.getBounds().width, 500); assert.equal(WA.panelDivider.getBounds().width, 1228);
    sbHooks['sidebar:resize']({ active: false }, { W: WA, profile: A });
    assert.equal(sa.get('sidebar').panels[0].width, 500); assert.equal(sb.get('sidebar').width, 760);
    sbHooks['sidebar:resize']({ width: 0, active: false }, { W: WA, profile: A });
    assert.equal(sa.get('sidebar').panels[0].width, 760, 'double-click resets');
    sidebar.layout(WA, { width: 1280, height: 800, top: 81, bottom: false, page: false, rail: 184, right: 0 });
    assert.equal(sidebar.action(WA, 'pin'), true); assert.equal(sidebar.close(WA, true), false);
    assert.equal(sidebar.state(WA).pinned, true);
    assert.equal(sidebar.action(WA, 'pin'), true); assert.equal(sidebar.close(WA, true), true);
    sidebar.open(WA, 'inbox'); assert.equal(sidebar.state(WA).pinned, false);
    assert.equal(panel.webContents.zoomMode, 'isolated', 'a panel zoom never follows a same-site tab in the shared session');
    assert.equal(sidebar.action(WA, 'out'), true); assert.equal(panel.webContents.getZoomFactor(), .9);
    assert.equal(sa.get('sidebar').panels[0].zoom, .9);
    assert.equal(settings.create({ userData: A.dir }).get('sidebar').panels[0].zoom, .9);
    assert.equal(sb.get('sidebar').panels.length, 0);
    let intercepted = 0;
    sidebar.input(WA, panel.webContents, { preventDefault() { intercepted++; } }, { type: 'keyDown', key: '-', meta: true });
    assert.equal(intercepted, 1); assert.equal(panel.webContents.getZoomFactor(), .8);
    sidebar.input(WA, m.wcOf(one), { preventDefault() { intercepted++; } }, { type: 'keyDown', key: '+', control: true });
    assert.equal(intercepted, 1, 'page zoom never changes the panel');
    assert.ok(sa.set('shortcuts', { '/zoom out': 'CmdOrCtrl+Alt+O' }).ok);
    sidebar.input(WA, panel.webContents, { preventDefault() { intercepted++; } }, { type: 'keyDown', key: '-', meta: true });
    assert.equal(intercepted, 1, 'a rebound panel shortcut releases its original key');
    sidebar.input(WA, panel.webContents, { preventDefault() { intercepted++; } }, { type: 'keyDown', key: 'ø', code: 'KeyO', meta: true, alt: true });
    assert.equal(intercepted, 2, 'panel keyboard handlers use the profile binding too');
    assert.ok(sa.set('shortcuts', {}).ok); sidebar.action(WA, 'in');
    assert.equal(sidebar.action(WA, 'reload'), true); assert.equal(panel.webContents.reloaded, true);
    assert.equal(sidebar.action(WA, 'invalid'), false);
    assert.equal(sbHooks['sidebar:action']({ op: 'pin' }, { W: { ...WA, profile: { ...A, incognito: true } } }).ok, false);
    sidebar.open(WA, sidebar.PERFORMANCE); assert.equal(sidebar.ownerPanel(WA), null);
    sidebar.layout(WA, { width: 1280, height: 800, top: 81 });
    assert.equal(WA.performanceView.getVisible(), true); assert.equal(panel.getVisible(), false);
    sidebar.open(WA, 'inbox'); sidebar.layout(WA, { width: 1280, height: 800, top: 81 });
    // Execute the actual guarded source in a fake isolated world. No field values are ever read.
    const safety = require('../safe-browsing'), oldAssert = safety.assertPage, oldCheck = safety.agentCheck;
    safety.assertPage = () => {}; safety.agentCheck = async () => {};
    try {
      const vm = require('node:vm'), visible = { type: 'password', tagName: 'INPUT', getClientRects: () => [1], ownerDocument: { defaultView: { getComputedStyle: () => ({}) } }, getAttribute: () => '', labels: [] };
      let inputs = [], readCount = 0;
      panel.webContents.mainFrame.framesInSubtree = [];
      panel.webContents.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
        assert.equal(world, 1001); readCount++;
        return vm.runInNewContext(scripts[0].code, { URL, location: { href: panel.webContents.url }, document: { title: panel.webContents.title, querySelectorAll: () => inputs } });
      };
      const expected = sidebar.ownerPanel(WA), options = { readSource: '({url:location.href,title:document.title,text:"visible inbox"})' };
      assert.equal((await sidebar.readOwnerPanel(WA, expected, options)).text, 'visible inbox');
      inputs = [visible]; await assert.rejects(sidebar.readOwnerPanel(WA, expected, options), /password field/); inputs = [];
      visible.type = 'text'; visible.autocomplete = 'cc-number'; inputs = [visible];
      await assert.rejects(sidebar.readOwnerPanel(WA, expected, options), /payment field/); inputs = [];
      panel.webContents.title = 'Sign in'; await assert.rejects(sidebar.readOwnerPanel(WA, expected, options), /Sign-in/); panel.webContents.title = 'Inbox';
      panel.webContents.mainFrame.framesInSubtree = [{ url: 'https://accounts.google.com/' }];
      assert.equal((await sidebar.readOwnerPanel(WA, expected, options)).text, 'visible inbox', 'text reads skip embedded sign-in frames'); panel.webContents.mainFrame.framesInSubtree = [];
      const before = readCount; WA.panelId = null;
      await assert.rejects(sidebar.readOwnerPanel(WA, expected, options), /changed/); assert.equal(readCount, before);
      WA.panelId = 'inbox'; assert.equal(sidebar.ownerPanel({ ...WA, profile: { ...A, incognito: true } }), null);
      const execute = panel.webContents.executeJavaScriptInIsolatedWorld;
      panel.webContents.executeJavaScriptInIsolatedWorld = async (...args) => { const r = await execute(...args); WA.panelId = null; return r; };
      await assert.rejects(sidebar.readOwnerPanel(WA, expected, options), /changed/); WA.panelId = 'inbox';
    } finally { safety.assertPage = oldAssert; safety.agentCheck = oldCheck; }
    sidebar.open(WA, 'inbox'); assert.equal(WA.panelId, null); sidebar.open(WA, 'inbox'); assert.equal(WA.panels.get('inbox'), panel);
    assert.equal(sidebar.layout(WA, { width: 1280, height: 800, top: 81, bottom: true, page: true, rail: 184, right: 0 }).panel, 0);
    assert.equal(panel.getVisible(), false);
    sa.set('sidebar', { enabled: true, width: 400, panels: [] }); sidebar.sync(WA); assert.equal(panel.webContents.dead, true);
    sidebar.dispose(WA); look.attach = savedAttach;
    fs.mkdirSync(path.join(dir, 'Partitions', `panel-${A.id}-removed`), { recursive: true });
    fs.mkdirSync(path.join(dir, 'Partitions', 'panel-other-removed'), { recursive: true });
    // Custom icons use exactly the preset store/session path and remain isolated per profile.
    const beforeIcons = sa.get('sidebar'), targetTab = m.create({ url: 'https://icons.test/' });
    const favicon = 'data:image/png;base64,iVBORw0KGgo=';
    const symbol = { kind: 'glyph', value: 'star' };
    assert.equal(sidebar.edit(WA, { tabId: targetTab, url: 'https://stale.test/' }).ok, false);
    assert.equal(sidebar.edit({ ...WA, profile: { ...A, incognito: true } }, { tabId: targetTab, url: 'https://icons.test/' }).ok, false);
    assert.equal(sidebar.edit(WA, { tabId: targetTab, url: 'https://icons.test/' }).ok, true);
    const panelId = WA.panelEdit.panel.id;
    assert.equal(sidebar.saveEdit(WA, { name: 'My site', icon: { kind: 'favicon', value: 'javascript:bad' } }).ok, false);
    assert.ok(m.has(targetTab), 'invalid edits leave the original tab in place');
    assert.equal(sidebar.saveEdit(WA, { name: 'My site', icon: symbol, color: '#FF6A2B' }).ok, true);
    assert.equal(m.has(targetTab), false, 'the tab becomes a panel only after Save succeeds');
    assert.equal(sidebar.action(WA, 'menu'), true); assert.deepEqual(shownMenu.filter(i => i.label).map(i => i.label), ['Zoom out', '100% · Reset zoom', 'Zoom in', 'Reload panel', 'Keep running in background']);
    const overflow = shownMenu; const initialZoom = sa.get('sidebar').panels[0].zoom;
    WA.panelId = '$performance'; overflow[0].click(); assert.equal(sa.get('sidebar').panels[0].zoom, initialZoom, 'stale overflow cannot affect another panel'); WA.panelId = panelId;
    assert.equal(sbHooks['sidebar:menu']({ id: panelId }, { W: WA, profile: A }).ok, true);
    assert.equal(shownMenu[0].label, 'Edit panel…'); shownMenu[0].click(); assert.equal(WA.panelEdit.panel.id, panelId);
    assert.equal(sa.get('sidebar').panels[0].color, '#ff6a2b'); assert.equal(sb.get('sidebar').panels.length, 0);
    assert.deepEqual(settings.create({ userData: A.dir }).get('sidebar').panels[0].icon, symbol);
    assert.equal(sidebar.edit(WA, { id: panelId }).ok, true);
    assert.equal(sidebar.saveEdit(WA, { name: 'My site', icon: { kind: 'emoji', value: '👩🏽‍💻' } }).ok, true);
    assert.equal(sa.get('sidebar').panels[0].color, undefined, 'clearing colour restores original colours');
    for (const patch of [{ color: ['#ffffff'] }, { color: 'red' }, { icon: { kind: 'glyph', value: 'missing' } }, { icon: { kind: 'emoji', value: 'two words' } }, { favicon: 'https://bad.test/icon' }, { url: 'https://u:p@bad.test/' }]) assert.equal(sa.set('sidebar', { enabled: true, panels: [{ ...sa.get('sidebar').panels[0], ...patch }] }).ok, false);
    assert.equal(sa.set('sidebar', { enabled: true, panels: [{ ...sa.get('sidebar').panels[0], favicon, icon: { kind: 'favicon', value: favicon } }] }).ok, true);
    assert.equal(sidebar.edit(WA, { id: panelId }).ok, true);
    assert.equal(WA.panelEdit.panel.favicon, favicon);
    const beforeFull = sa.get('sidebar');
    const huge = 'data:image/png;base64,' + 'a'.repeat(20000);
    assert.equal(sa.set('sidebar', { enabled: true, panels: Array.from({ length: 20 }, (_, i) => ({ id: 'large' + i, name: 'Large', url: 'https://icons.test/', favicon: huge, icon: { kind: 'favicon', value: huge } })) }).ok, false, 'new image bytes cannot produce a settings file that fails its read bound');
    assert.deepEqual(sa.get('sidebar'), beforeFull);
    sidebar.dispose(WA); sa.set('sidebar', beforeIcons);
    const forgotten = sidebar.forget(A);
    assert.ok(forgotten.partitions.includes(`Partitions/panel-${A.id}-removed`));
    assert.ok(!forgotten.partitions.includes('Partitions/panel-other-removed'));
    assert.ok(!forgotten.sessions.includes(panelSession), 'spaces owns the one shared session');
    // Priority changes never hit the real process table.
    const oldGet = os.getPriority, oldSet = os.setPriority; const priorities = [];
    os.getPriority = () => 0; os.setPriority = (pid, value) => priorities.push([pid, value]);
    const app = new EventEmitter(); app.getAppMetrics = () => [];
    const limiterHooks = {}; limiter.register({ app, handle(ch, fn) { limiterHooks[ch] = fn; } });
    assert.equal((await limiterHooks['limiter:action']({ id: 99999, op: 'close' }, { profile: A })).ok, false);
    assert.equal((await limiterHooks['limiter:action']({ id: m.activeId(), op: 'sleep' }, { profile: A })).ok, false, 'active tab cannot sleep');
    assert.equal((await limiterHooks['limiter:action']({ id: one, op: 'close' }, { profile: B })).ok, false, 'other profile cannot close this tab');
    const actionTab = m.create({ url: 'https://sleep-action.test/', activate: false });
    assert.equal((await limiterHooks['limiter:action']({ id: actionTab, op: 'sleep' }, { profile: A })).ok, true);
    assert.equal(m.resourceTabs().find(t => t.id === actionTab).sleeping, true);
    assert.equal((await limiterHooks['limiter:action']({ id: actionTab, op: 'close' }, { profile: A })).ok, true); assert.equal(m.has(actionTab), false);
    sa.set('limiter', { ramGB: 0, sleepMinutes: 0, cpu: true }); limiter.throttle();
    assert.equal(m.wcOf(one).fps, 5); assert.equal(m.wcOf(one).background, true);
    sa.set('limiter', { ramGB: 0, sleepMinutes: 0, cpu: 1 }); assert.equal(m.wcOf(one).fps, 15);
    sa.set('limiter', { ramGB: 0, sleepMinutes: 0, cpu: 3 }); assert.equal(m.wcOf(one).fps, 1);
    m.activate(one); limiter.throttle(); assert.equal(m.wcOf(one).fps, 60); assert.equal(m.wcOf(one).background, false);
    assert.deepEqual(priorities, [], '§211: process priorities are never changed (macOS would not let a tab back up)');
    sa.set('limiter', { ramGB: 0, sleepMinutes: 0, cpu: false });
    // The budget stops after the first resampled total falls under it; LRU goes first.
    m.wcOf(one).pid = m.wcOf(one).id;
    const oldNow = Date.now; let now = oldNow(); Date.now = () => now;
    now += 1000; const oldest = m.create({ url: 'https://oldest.test/', activate: false });
    now += 1000; const newer = m.create({ url: 'https://newer.test/', activate: false });
    let ram = 3072; app.getAppMetrics = () => [{ memory: { workingSetSize: ram * 1024 } }];
    m.wcOf(oldest).once('destroyed', () => { ram = 1024; });
    sa.set('limiter', { ramGB: 2, sleepMinutes: 0, cpu: false });
    // Keep the existing second tab pinned so it cannot precede our fixture candidates.
    m.pin(two, true); await limiter.tick();
    assert.equal(m.resourceTabs().find(t => t.id === oldest).sleeping, true); assert.equal(m.resourceTabs().find(t => t.id === newer).sleeping, undefined);
    sa.set('limiter', { ramGB: 0, sleepMinutes: 5, cpu: false }); now += 6 * 60000; await limiter.tick();
    assert.equal(m.resourceTabs().find(t => t.id === newer).sleeping, true, 'idle sleep without memory pressure');
    Date.now = oldNow;
    app.emit('before-quit');
    os.getPriority = oldGet; os.setPriority = oldSet;
    m.dispose();
    const ending = windowRecord(A).tabs, pendingId = ending.create({ url: 'https://pending.test/' }); ending.create({ url: 'https://front.test/' });
    ending.wcOf(pendingId).hang = true; const pendingDiscard = ending.discard(pendingId), beforeDispose = sequence;
    ending.dispose(); assert.equal(await pendingDiscard, false); assert.equal(sequence, beforeDispose, 'closing a window never recreates a discarded view');
    console.log('phase A self-check ok · site trust, profile isolation, history-preserving sleep, unload veto and CPU restoration');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
