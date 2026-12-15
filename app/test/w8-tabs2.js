// Offline activity, session, filtering, research groups and settings against real tab managers and fake views.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { EventEmitter } = require('node:events'), vm = require('node:vm');
const activity = require('../tab-activity'), settings = require('../settings-store'), session = require('../session');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w8-tabs2-'));
let next = 0;
class Contents extends EventEmitter {
  constructor() { super(); this.id = ++next; this.url = ''; this.mainFrame = {}; this.navigationHistory = { canGoBack: () => false, canGoForward: () => false, getAllEntries: () => [{ url: this.url }], getActiveIndex: () => 0, restore: async h => { this.url = h.entries[h.index].url; } }; }
  isDestroyed() { return !!this.destroyed; } getURL() { return this.url; } getTitle() { return 'Research'; } isLoading() { return false; }
  isAudioMuted() { return !!this.muted; } setAudioMuted(v) { this.muted = v; } getZoomFactor() { return this.zoom || 1; } setWindowOpenHandler() {} focus() {} send() {} setZoomFactor(f) { this.zoom = f; } copy() { this.copied = true; } stop() {}
  loadURL(url) { this.url = url; return Promise.resolve(); } loadFile(file) { this.url = require('node:url').pathToFileURL(file).href; return Promise.resolve(); }
  close() { this.destroyed = true; this.emit('destroyed'); }
}
class View {
  constructor() { this.webContents = new Contents(); this.visible = false; }
  setVisible(v) { this.visible = v; } getVisible() { return this.visible; } setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; } setBackgroundColor() {}
}
require.cache[require.resolve('electron')] = { exports: { WebContentsView: View } };
const tabs = require('../tabs'), profiles = require('../profiles');
const realNow = Date.now, managers = [];
let clock = 1800000000000;
Date.now = () => clock;
function manager(profile) {
  const m = tabs.createManager({ profile, win: { getContentSize: () => [1100, 800], contentView: { addChildView() {}, removeChildView() {} } },
    spaces: { ids: () => ['home'], list: () => [{ id: 'home', name: 'Home' }], has: s => s === 'home', defaultId: () => 'home', sessionFor: () => ({}) },
    barHeight: 81, raiseShell() {}, onActive() {}, onSlash() {}, onChange() {} });
  managers.push(m); return m;
}
(async () => {
  await profiles.init(root);
  const P = profiles.fallback(), m = manager(P), row = id => m.list().tabs.find(t => t.id === id);
  const a = m.create({ url: 'https://a.test/' }); assert.equal(row(a).lastActiveAt, clock);
  clock += 120000; const b = m.create({ url: 'https://b.test/' });
  assert.equal(row(a).lastActiveAt, clock, 'leaving a tab starts inactivity when it was last on screen');
  clock += 3600000; assert.equal(activity.minutesAgo(row(a)), 60); assert.equal(activity.minutesAgo(row(b)), 0, 'front tab stays in use');
  m.activate(a); clock += 1000;
  m.wcOf(a).emit('input-event', {}, { type: 'mouseDown', isTrusted: true });
  clock += 1000; m.activate(b); assert.equal(row(a).lastActiveAt, clock);
  const idle = m.create({ url: 'https://idle.test/', activate: false, lastActiveAt: clock - 7200000 });
  m.wcOf(idle).emit('input-event', {}, { type: 'keyDown', isTrusted: false });
  assert.equal(row(idle).lastActiveAt, clock - 7200000, 'hidden or synthetic input cannot refresh inactivity');
  const saved = m.sessionSnapshot(); session.saveAll(root, saved, ['home']);
  const restored = session.loadAll(root, ['home']); assert.equal(restored.spaces.home.find(t => t.url === 'https://idle.test/').lastActiveAt, row(idle).lastActiveAt);
  const restore = manager({ id: 'restore' });
  for (const t of restored.spaces.home) restore.create({ url: t.url, lastActiveAt: t.lastActiveAt, lazy: true, activate: false });
  assert.equal(restore.list().tabs.find(t => t.url === 'https://idle.test/').lastActiveAt, row(idle).lastActiveAt);
  for (const bad of [-1, clock + 1, NaN, Infinity, '100', 1.5]) assert.deepEqual(activity.metadata({ lastActiveAt: bad }), {});
  const pin = m.create({ url: 'https://pin.test/', activate: false, lastActiveAt: 0 }); m.pin(pin, true);
  const audio = m.create({ url: 'https://audio.test/', activate: false, lastActiveAt: 0 }); m.wcOf(audio).emit('audio-state-changed', { audible: true });
  const fresh = m.create({ url: 'https://fresh.test/', activate: false });
  const typing = m.create({ url: 'https://typing.test/', activate: false, lastActiveAt: 0 });
  const isTyping = m.isOwnerTyping; m.isOwnerTyping = id => id === typing || isTyping(id);
  const edit = require('../tab-actions').chatTurn(P, m, { tainted: () => false, confirm: async req => { assert(req.detail.includes('idle.test')); return true; } });
  let list = await edit.call('list_tabs', { inactiveFor: 60 }); assert.deepEqual(list.tabs.map(t => t.id), [idle]);
  assert.equal(list.tabs[0].lastActive, 120); assert.equal(list.tabs[0].sleeping, false); assert.equal(list.tabs[0].audible, false); assert.equal(list.tabs[0].space, 'home');
  for (const bad of [{ inactiveFor: '60' }, { inactiveFor: -1 }, { inactiveFor: Infinity }, { inactiveFor: NaN }, { inactiveFor: 60, other: true }, []]) await assert.rejects(edit.call('list_tabs', bad));
  assert.equal((await edit.call('close_tabs', { ids: [idle] })).closed, 1); assert(!m.has(idle)); m.isOwnerTyping = isTyping; assert(edit.undo().ok, 'existing Undo reopens closed inactive tabs');
  const recent = m.create({ url: 'https://recent.test/', activate: false, lastActiveAt: 0 });
  const asked = [];
  const guard = require('../tab-actions').chatTurn(P, m, { tainted: () => false, confirm: async req => { asked.push(req.target); if (asked.length > 1) return false; m.activate(recent); m.activate(b); return true; } });
  await guard.call('list_tabs', { inactiveFor: 60 }); await assert.rejects(guard.call('close_tabs', { ids: [recent] }), /changed|in use/); assert(m.has(recent), 'use while approving cancels the close');
  await guard.call('list_tabs', { inactiveFor: 0 }); await assert.rejects(guard.call('close_tabs', { ids: [recent] }), /declined/);
  assert(asked.length === 2 && asked[0] !== asked[1] && m.has(recent), 'a cancelled Yes is never reused: the retry asks again under a new card key');
  for (const taint of [false, true]) { // a reorder while the card waits cancels too; the retry asks again, inactive close or not
    const moving = m.create({ url: 'https://moving.test/', activate: false, lastActiveAt: 0 }), cards = [];
    const reorder = require('../tab-actions').chatTurn(P, m, { tainted: () => taint, confirm: async req => { cards.push(req.target); if (cards.length === 1) assert(m.move(moving, 0)); return cards.length === 1; } });
    if (!taint) await reorder.call('list_tabs', { inactiveFor: 60 });
    await assert.rejects(reorder.call('close_tabs', { ids: [moving] }), /changed while asking/);
    await assert.rejects(reorder.call('close_tabs', { ids: [moving] }), /declined/);
    assert(cards.length === 2 && cards[0] !== cards[1] && m.has(moving), 'a Yes cancelled by a layout change is never reused'); m.close(moving);
  }
  const p1 = m.create({ url: 'https://pane-one.test/' }), p2 = m.create({ url: 'https://pane-two.test/', activate: false }); assert(m.split(p1, p2).ok); clock += 7200000;
  assert(m.setFullscreen(p1)); assert.equal(activity.minutesAgo(row(p2)), 0, 'the pane full screen hides was in use until then');
  assert(m.setFullscreen(null) && m.unsplit(p1));
  const p3 = m.create({ url: 'https://pane-three.test/', activate: false }); assert(m.split(p1, p2, { focus: 'left' }).ok); clock += 7200000;
  assert(m.split(p1, p3).ok); assert.equal(activity.minutesAgo(row(p2)), 0, 'the pane a new split replaces was in use until then'); assert(m.unsplit(p1)); m.activate(b);
  const declined = require('../tab-actions').chatTurn(P, m, { tainted: () => false, confirm: async () => false });
  m.restoreActivity([{ id: recent, lastActiveAt: 0 }]);
  await declined.call('list_tabs', { inactiveFor: 60 }); await assert.rejects(declined.call('close_tabs', { ids: [recent] }), /declined/); assert(m.has(recent));
  // a full chat tab whose viewer page a live task drives is busy: never listed inactive, refused before and after the card
  const takeover = require('../takeover'), chatTab = m.create({ url: 'https://chat-host.test/', activate: false, lastActiveAt: 0 });
  const viewerPage = { isGhost: true, isViewer: true, tabId: -1, hostTabId: chatTab };
  let tk = takeover.task({ profile: P, tabs: () => [viewerPage] });
  assert(takeover.list(P)[0].tabs.includes(chatTab), 'a viewer page maps to its chat tab');
  const busyEdit = require('../tab-actions').chatTurn(P, m, { tainted: () => false, confirm: async () => true });
  assert(!(await busyEdit.call('list_tabs', { inactiveFor: 60 })).tabs.some(t => t.id === chatTab), 'a busy chat tab is not offered as inactive');
  await assert.rejects(busyEdit.call('close_tabs', { ids: [chatTab] }), /agent/); tk.end();
  const late = require('../tab-actions').chatTurn(P, m, { tainted: () => false, confirm: async () => { tk = takeover.task({ profile: P, tabs: () => [viewerPage] }); return true; } });
  assert((await late.call('list_tabs', { inactiveFor: 60 })).tabs.some(t => t.id === chatTab));
  await assert.rejects(late.call('close_tabs', { ids: [chatTab] }), /in use/); assert(m.has(chatTab), 'a task started during the card keeps its chat tab'); tk.end(); m.close(chatTab);
  // a chat split beside the page a task drives: the chat half is not offered either, so closing what is listed still works
  const half = m.create({ url: 'https://chat-half.test/' }), driven = m.create({ url: 'https://driven.test/', activate: false }), spare = m.create({ url: 'https://spare.test/', activate: false, lastActiveAt: 0 });
  assert(m.split(half, driven).ok); m.activate(b);
  tk = takeover.task({ profile: P, tabs: () => [{ tabId: driven }] });
  const splitEdit = require('../tab-actions').chatTurn(P, m, { tainted: () => false, confirm: async () => true });
  const offered = (await splitEdit.call('list_tabs', { inactiveFor: 0 })).tabs.map(t => t.id);
  assert(!offered.includes(half) && !offered.includes(driven) && offered.includes(spare), 'neither half of a split a task uses is inactive');
  assert.equal((await splitEdit.call('close_tabs', { ids: [spare] })).closed, 1, 'a listed tab closes beside the busy split');
  tk.end(); m.close(half); m.close(driven);
  // Bulk closes protect an in-flight pause and its whole split, then release fully paused tabs.
  const actions = require('../tab-actions'), nav = require('../nav-extras');
  for (const op of ['close-others', 'close-right', 'group']) {
    for (const side of ['left', 'right']) {
      const q = manager(P), keep = q.create({ url: 'https://keep.test/' }), left = q.create({ url: 'https://left.test/', activate: false }), right = q.create({ url: 'https://right.test/', activate: false }), extra = q.create({ url: 'https://extra.test/', activate: false });
      tabs.setCurrent(q);
      assert(q.split(left, right, { ratio: 0.6, activate: false }).ok);
      const gid = q.group([left, right, extra], { name: 'Protected' });
      const close = () => op === 'group' ? actions.groupMenuItems(q, gid, P).find(i => i.label === 'Close group').click() : actions.act(P, q, op, { id: keep });
      tk = takeover.task({ profile: P, tabs: () => [{ tabId: side === 'left' ? left : right }] });
      try {
        await close();
        assert(q.has(left) && q.has(right) && !q.has(extra), op + ': running task protects both split panes');
        nav.reopen(P);
        assert.deepEqual(q.splitOf(left), { left, right, ratio: 0.6 }, 'reopening the rest of the group keeps its protected split');
        let settle; const inflight = tk.busy(new Promise(r => { settle = r; }));
        takeover.pause(P, { taskId: tk.id }); assert.equal(tk.state(), 'pausing');
        await close();
        assert(q.has(left) && q.has(right), op + ': pausing task protects both panes until its action settles');
        settle(); await inflight; assert.equal(tk.state(), 'paused');
        await close(); assert(!q.has(left) && !q.has(right), op + ': fully paused task releases the split');
      } finally { tk.end(); }
    }
  }
  // Chat slash commands close ordinary targets even when a pinned tab is among the other/right tabs.
  for (const command of ['/close others', '/close right']) {
    const q = manager(P), keep = q.create({ url: 'https://keep.test/' }), pin = q.create({ url: 'https://pin.test/', activate: false }), other = q.create({ url: 'https://other.test/', activate: false });
    q.pin(keep, true); q.pin(pin, true); q.activate(keep);
    const turn = actions.chatTurn(P, q, { tainted: () => false });
    assert.equal((await turn.command(command)).closed, 1, command);
    assert(q.has(keep) && q.has(pin) && !q.has(other), command + ': pins stay while ordinary targets close');
    assert(turn.undo().ok); assert(q.list().tabs.some(t => t.url === 'https://other.test/'));
  }
  // Native history failures still leave a complete batch for reopen and chat Undo.
  for (const undo of [false, true]) {
    const q = manager(P), keep = q.create({ url: 'https://keep.test/' }), left = q.create({ url: 'https://left.test/', activate: false }), right = q.create({ url: 'https://right.test/', activate: false });
    tabs.setCurrent(q);
    q.split(left, right, { ratio: 0.6, activate: false });
    const gid = q.group([left, right], { name: 'Fallback', color: '#5aa9e6', collapsed: true }); q.setMuted(left, true);
    q.wcOf(left).navigationHistory.getAllEntries = () => { throw Error('destroyed history'); };
    const before = q.listAll().spaces.home, turn = actions.chatTurn(P, q, { tainted: () => false });
    if (undo) assert.equal((await turn.call('close_group', { group: gid })).closed, 2);
    else actions.groupMenuItems(q, gid, P).find(i => i.label === 'Close group').click();
    const batch = nav.of(P).closed.at(-1).batch;
    assert.deepEqual(batch.map(t => t.id).sort((a, b) => a - b), [left, right], 'history failure never omits a closed tab');
    assert.equal(batch.find(t => t.id === left).history, undefined);
    if (undo) assert(turn.undo().ok); else nav.reopen(P);
    const restored = q.listAll().spaces.home;
    assert.deepEqual(restored.tabs.map(t => [t.url, t.group, t.muted]), before.tabs.map(t => [t.url, t.group, t.muted]), 'fallback restores order, group and mute');
    assert.deepEqual(restored.groups, before.groups);
    const pair = restored.tabs.filter(t => t.split);
    assert.equal(pair.length, 2); assert.equal(pair[0].split.with, pair[1].id); assert.equal(pair[0].split.ratio, 0.6);
    assert(q.has(keep));
  }
  let title = 'RESEARCH SOURCES'; const group = activity.researchTurn(m, () => title);
  const add = url => m.create({ url, activate: false });
  const r1 = add('https://one.test/'); group.add(r1); assert.equal(row(r1).group, undefined);
  const r2 = add('https://two.test/'); group.add(r2); const gid = row(r1).group;
  assert.equal(row(r2).group, gid); assert.equal(m.groupOf(gid).name, 'Research sources'); assert(require('../tab-groups').isColor(m.groupOf(gid).color));
  const own = m.group([r1], { name: 'Owner' }), r3 = add('https://three.test/'); title = 'FINAL RESEARCH'; group.add(r3);
  assert.equal(row(r1).group, own); assert.equal(row(r3).group, gid); assert.equal(m.groupOf(gid).name, 'Final research');
  m.ungroup([r2]); group.add(r2); const r4 = add('https://four.test/'); group.add(r4); assert.equal(row(r2).group, undefined); assert.equal(row(r4).group, gid);
  m.updateGroup(gid, { name: 'My name' }); title = 'Other title'; group.sync(); assert.equal(m.groupOf(gid).name, 'My name');
  const early = activity.researchTurn(m, () => 'Early research'), e1 = add('https://early.test/'); early.add(e1); const owner = m.group([e1], { name: 'Keep' });
  const e2 = add('https://later.test/'); early.add(e2); assert.equal(row(e1).group, owner); assert.equal(row(e2).group, undefined, 'one remaining new tab never forms a group');
  const moved = activity.researchTurn(m, () => 'Moved research'), o1 = add('https://moved.test/'); moved.add(o1); assert(m.move(o1, 0));
  const o2 = add('https://after-move.test/'); moved.add(o2); assert.equal(row(o1).group, undefined, 'a tab the owner moved stays out of the group'); assert.equal(row(o2).group, undefined);
  const untouched = activity.researchTurn(m, () => 'Safe'), n1 = add('https://split.test/'); untouched.add(n1); m.split(n1, fresh, { activate: false }); const n2 = add('https://second.test/'); untouched.add(n2); assert.equal(row(fresh).group, undefined, 'a split cannot pull in an owner tab');
  const agent = require('../agent'), sb = require('../safe-browsing'), agentCheck = sb.agentCheck;
  const bm = manager(P); tabs.setCurrent(bm); bm.create({ url: 'https://start.test/' });
  let researchTitle = 'Turn research';
  const options = { profile: P, goal: 'Open research sources', tabState: () => ({ ownerMessage: 'Open research sources', tabTainted: false }),
    onStop() {}, confirm: async () => true, researchTitle: () => researchTitle };
  sb.agentCheck = async () => {};
  try {
    const browser = agent.browserTools({ ...options, docked: true });
    const first = await browser.call('open_tab', { url: 'https://first.test/' }); assert.equal(bm.list().tabs.find(t => t.id === first.id).group, undefined);
    const second = await browser.call('open_tab', { url: 'https://second.test/' });
    assert.equal(bm.groupOf(bm.list().tabs.find(t => t.id === first.id).group).name, 'Turn research');
    assert.equal(bm.list().tabs.find(t => t.id === first.id).group, bm.list().tabs.find(t => t.id === second.id).group); researchTitle = 'Final title'; await browser.close();
    assert.equal(bm.groupOf(bm.list().tabs.find(t => t.id === first.id).group).name, 'Final title');
    assert(browser.tabEdits().undo().ok, 'final chat title keeps the opening Undo valid');
    const full = agent.browserTools(options), fullIds = [];
    for (const url of ['https://full-one.test/', 'https://full-two.test/']) fullIds.push((await full.call('open_tab', { url })).id);
    assert(bm.list().tabs.filter(t => fullIds.includes(t.id)).every(t => t.group == null), 'full chat path stays unchanged'); await full.close();
    const ghosts = [], taken = [];
    const previousGhost = agent.setGhost({ open() {
      let at = 'about:blank'; const g = { id: ghosts.length + 1, isGhost: true, url: () => at, title: () => 'Source', setGate() {}, close() {}, exec: async () => false,
        navigate: async url => { at = url; return { ok: true, url }; } }; ghosts.push(g); return g;
    }, takeOver(id) { const tabId = bm.create({ url: ghosts[id - 1].url() }); taken.push(tabId); return { ok: true, tabId }; } });
    agent.register({ handle() {}, prompt: async () => 'keep' });
    try {
      const background = agent.browserTools({ ...options, docked: true, background: true });
      await background.call('new_tab', { url: 'https://background-one.test/' }); await background.call('new_tab', { url: 'https://background-two.test/' });
      await background.close({ ok: true });
      assert(taken.length >= 2); const groups = taken.map(id => bm.list().tabs.find(t => t.id === id).group);
      assert(groups[0] != null && groups.every(g => g === groups[0]), 'Keep these tabs groups promoted background research');
    } finally { agent.setGhost(previousGhost); agent.register({ handle() {} }); }
  } finally { sb.agentCheck = agentCheck; }
  const store = settings.of(P); assert.equal(store.get('fadeSleepingTabs'), false);
  for (const value of [0, 1, 'true', null, {}, []]) assert.equal(store.set('fadeSleepingTabs', value).ok, false);
  assert(store.set('fadeSleepingTabs', true).ok); assert.equal(m.list().fadeSleepingTabs, true); assert(store.set('fadeSleepingTabs', false).ok);
  const Pi = profiles.ephemeral(P), priv = manager(Pi), before = fs.readFileSync(path.join(P.dir, 'settings.json'), 'utf8');
  const privateTab = priv.create({ url: 'https://private.test/' }); clock += 5000; priv.wcOf(privateTab).emit('input-event', {}, { type: 'mouseDown', isTrusted: true });
  assert.equal(priv.list().tabs.find(t => t.id === privateTab).lastActiveAt, clock); assert(!fs.existsSync(Pi.dir));
  assert(settings.of(Pi).set('fadeSleepingTabs', true).ok); assert.equal(store.get('fadeSleepingTabs'), false); assert.equal(fs.readFileSync(path.join(P.dir, 'settings.json'), 'utf8'), before);
  const controls = new Map(), writes = []; let escaped = false;
  const control = id => { if (!controls.has(id)) controls.set(id, { checked: false, addEventListener() {}, click() { this.checked = !this.checked; this.onchange({ target: this }); }, querySelector: () => ({ focus() { escaped = true; } }) }); return controls.get(id); };
  const settingsSource = fs.readFileSync(path.join(__dirname, '../pages/settings.js'), 'utf8');
  vm.runInNewContext('(' + settingsSource.match(/function wireBrowsing\(\) \{[\s\S]*?\n\}/)[0] + ')()', { $: control, save: (...args) => writes.push(args) });
  const fade = control('fadeSleepingTabs'), key = key => fade.onkeydown({ key, target: fade, preventDefault() {} });
  key('Enter'); assert(fade.checked); key('ArrowLeft'); assert(!fade.checked); key('ArrowRight'); assert(fade.checked);
  const count = writes.length; key('ArrowRight'); assert.equal(writes.length, count, 'an unchanged arrow does not save again'); key('Escape'); assert(escaped);
  const many = { listAll: () => ({ spaces: { home: { tabs: Array.from({ length: 500 }, (_, id) => ({ id, title: 't'.repeat(300), url: 'https://' + 'h'.repeat(200) + '.test/' })) } } }) };
  const details = activity.closeDetails(many, Array.from({ length: 500 }, (_, i) => i)); assert(details.length < 70000 && details.split('\n').length === 500, 'every approved tab fits on the existing bounded card');
  const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  assert(/if \(!list.length \|\| P.incognito/.test(main) && /W.profile.incognito\) return/.test(main), 'existing session writers exclude private windows');
  assert(!fs.readFileSync(path.join(root, 'session.json'), 'utf8').includes('private.test'));
  profiles.dropEphemeral(Pi);
  { // multi-window: per-site zoom and context menu target the tab's own window, not only the current window
    const w1 = manager(P), w2 = manager(P);
    const t1 = w1.create({ url: 'https://zoomed.test/' });
    w2.create({ url: 'https://other-win.test/' });
    tabs.setCurrent(w2);
    nav.of(P).remember('zoomed.test', 1.5);
    nav.onNavigated(t1, 'https://zoomed.test/', P);
    assert.equal(w1.wcOf(t1).getZoomFactor(), 1.5, 'per-site zoom applies in non-current windows');
    nav.contextMenuItems(t1, { editFlags: { canCopy: true } }, P).find(i => i.label === 'Copy').click();
    assert.equal(w1.wcOf(t1).copied, true, 'context menu targets the tab\'s own window');
    nav.of(P).remember('zoomed.test', 1);
  }
  console.log('w8-tabs2 self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => {
  for (const m of managers) m.dispose(); Date.now = realNow; fs.rmSync(root, { recursive: true, force: true });
});
