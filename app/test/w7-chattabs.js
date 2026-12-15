'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm');
const { session } = require('../page-context'), { chatTurn, CHAT_TOOLS } = require('../tab-actions');
const D = require('../page-document');
const tick = () => new Promise(resolve => setImmediate(resolve));
const image = { getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Buffer.from('masked picture') };
function fixture(options = {}, ownerSignal = false) { // ownerSignal: pages report owner clicks, keys and bar navigations, as tabs.js does
  let active = 1, next = 3, taints = 0, captures = 0;
  const rows = [{ id: 1, url: 'epoch://dashboard/personal', title: 'Personal', internal: 'dashboard', space: 'home' },
    { id: 2, url: 'https://existing.test/', title: 'Existing', space: 'home' }];
  const pages = new Map();
  const add = (id, url) => {
    const t = rows.find(t => t.id === id); t.token = {}; t.url = url;
    const pg = { tabId: id, document: () => t.token, url: () => t.url, title: () => t.title,
      navigating: () => !!t.loading, settle: async () => { if (t.wait) await t.wait; if (t.loading) throw Error(D.RELOADING); },
      setGate: () => {}, navigate: async url => { t.url = url; t.token = {}; return { ok: true, url }; },
      frameUrls: () => t.frames || [], capture: async () => { captures++; return image; },
      ...(ownerSignal ? { ownerMoves: () => t.moves || 0 } : {}),
      exec: async code => vm.runInNewContext(code, { URL, location: { href: t.url }, document: { title: t.title,
        querySelectorAll: () => t.password || t.payment ? [{ tagName: 'INPUT', type: t.password ? 'password' : 'text', autocomplete: t.payment ? 'cc-number' : '',
          ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility: 'visible', display: 'block' }) } }, getClientRects: () => [1], getAttribute: () => '' }] : [] } }) };
    pages.set(id, pg); return pg;
  };
  add(2, rows[1].url);
  const m = { list: () => ({ activeId: active, tabs: rows.filter(t => t.space === m.currentSpace()).map(t => ({ ...t })) }), activeId: () => active,
    listAll: () => ({ spaces: Object.fromEntries(['home', 'work'].map(space => [space, { tabs: rows.filter(t => t.space === space).map(t => ({ ...t })), groups: [] }])) }),
    pageFor: id => pages.get(id), has: id => rows.some(t => t.id === id), spaceOf: id => rows.find(t => t.id === id)?.space,
    currentSpace: () => rows.find(t => t.id === active).space, groupOf: () => null,
    isOwnerTyping: id => !!rows.find(t => t.id === id)?.typing, normalizeInput: url => ({ ok: /^https?:/.test(url), url }),
    activate: id => { if (!m.has(id)) return false; active = id; return true; },
    create: ({ url }) => { const id = next++; rows.push({ id, url, title: 'Research', space: 'work' }); add(id, url); return id; } };
  const pagesSession = session({ tabs: m, enabled: () => true, readSource: '({url:location.href,title:document.title,text:"Release on Friday"})',
    maxReads: 5, onRead: () => taints++, ...options });
  const edits = chatTurn({ id: 'test' }, m, { tainted: () => true, confirm: async () => { throw Error('unexpected confirmation'); },
    ownerAsked: () => true, onOpened: pagesSession.registerOpened, tabNumber: pagesSession.tabNumber });
  return { m, rows, pagesSession, edits, get taints() { return taints; }, get captures() { return captures; },
    open: url => { const id = m.create({ url }); return { id, tab: pagesSession.registerOpened(id) }; } };
}
(async () => {
  assert.ok(CHAT_TOOLS.includes('switch_tab'));
  const protectedTour=fixture();protectedTour.rows[1].tour=true;
  protectedTour.m.splitOf=()=>null;
  protectedTour.m.groupOf=id=>id===7?{id:7,tabs:[2],space:'home'}:null;
  const edits=chatTurn({id:'test'},protectedTour.m,{tainted:()=>false,show:()=>{throw Error('must not move the example');}});
  assert(!(await edits.call('list_tabs')).tabs.some(t=>t.id===2),'the example never reaches agent inventory');
  for(const [name,input] of [['switch_tab',{id:2}],['close_tabs',{ids:[2]}],['group_tabs',{ids:[2]}],['ungroup_tabs',{ids:[2]}],['show_tabs',{ids:[2]}],['close_group',{group:7}]])
    await assert.rejects(edits.call(name,input),/list_tabs/,'agent refuses '+name+' on the example');
  assert.equal(protectedTour.m.activeId(),1);assert(protectedTour.m.has(2));
  const undoTour=fixture();undoTour.rows[1].tour=true;undoTour.rows[1].space='work';undoTour.m.activate(2);
  undoTour.m.close=id=>{assert.notEqual(id,2);undoTour.rows.splice(undoTour.rows.findIndex(t=>t.id===id),1);return true;};
  undoTour.m.move=id=>assert.notEqual(id,2,'Undo cannot move the tour tab');
  const activate=undoTour.m.activate;undoTour.m.activate=id=>{assert.notEqual(id,2,'Undo cannot activate the tour tab');return activate(id);};
  const undoEdit=chatTurn({id:'test'},undoTour.m,{tainted:()=>false});
  await undoEdit.call('open_tab',{url:'https://new.test/'});assert.equal(undoEdit.undo().ok,true);
  const f = fixture(), { id, tab } = f.open('https://research.test/article');
  assert.equal(tab, 2); assert.equal(f.pagesSession.registerOpened(id), tab, 'registration is idempotent');
  assert.equal((await f.pagesSession.call({ tab })).page.text, 'Release on Friday', 'new tab needs no owner name');
  assert.equal((await f.pagesSession.view({ tab })).images[0].mime, 'image/jpeg');
  assert.equal(f.taints, 2); assert.equal(f.captures, 1);
  await assert.rejects(f.pagesSession.call({ tab: 1 }), /Tab reading needs approval/, 'unnamed existing tabs need consent');
  const listing = await f.edits.call('list_tabs');
  assert.equal(listing.tabs.find(t => t.id === 1).start, true); assert.equal(listing.tabs.find(t => t.id === 1).active, true);
  assert.equal(listing.tabs.find(t => t.id === id).n, tab);
  await f.edits.call('switch_tab', { id }); assert.equal(f.m.currentSpace(), 'work');
  const moved = await f.edits.call('list_tabs');
  assert.equal(moved.tabs.find(t => t.id === 1).start, true); assert.equal(moved.tabs.find(t => t.id === id).active, true);
  assert.equal((await f.pagesSession.call({ tab })).page.text, 'Release on Friday', 'read numbers survive space switches');
  await f.edits.call('switch_tab', { id: 1 }); assert.equal(f.m.activeId(), 1); assert.equal(f.m.currentSpace(), 'home');
  assert.equal(f.edits.summary(), '', 'switching creates no confirm or Keep/Undo card');
  const otherWindow = fixture(); otherWindow.rows.push({ id: 10000, url: 'https://foreign.test/', space: 'home' });
  assert.equal(otherWindow.m.has(10000), true);
  for (const input of [{ id: 999 }, { id: 10000 }, { id: '1' }, { id: 1, profile: 'other' }, null, []])
    await assert.rejects(f.edits.call('switch_tab', input), /this window/, 'foreign/unknown/malformed ids are refused');
  f.rows.find(t => t.id === id).typing = true;
  await assert.rejects(f.edits.call('switch_tab', { id }), /typing/);
  f.rows[0].typing = true; await assert.rejects(f.edits.call('switch_tab', { id: 2 }), /typing/, 'do not move away from typing either');
  delete f.rows[0].typing;
  const foreign = fixture(); foreign.m.profile = { id: 'other-profile' };
  const tabs = require('../tabs'), managerOf = tabs.managerOf; tabs.managerOf = () => foreign.m;
  try { await assert.rejects(foreign.edits.call('switch_tab', { id: 1 }), /no window/); }
  finally { tabs.managerOf = managerOf; }
  for (const url of ['https://research.test/login', 'https://aib.ie/', 'https://research.test/checkout']) {
    const a = fixture(), o = a.open(url); await assert.rejects(a.pagesSession.call({ tab: o.tab }), /Sign-in, account|Bank and payment/);
    await assert.rejects(a.pagesSession.view({ tab: o.tab }), /Pictures of account|Bank and payment/); assert.equal(a.captures, 0);
  }
  for (const flag of ['password', 'payment', 'incognito', 'internal', 'tour']) {
    const a = fixture(), o = a.open('https://research.test/'); const row = a.rows.find(t => t.id === o.id);
    row[flag] = true;
    await assert.rejects(a.pagesSession.call({ tab: o.tab }), /password field|payment field|embedded|Incognito|cannot be read/);
    await assert.rejects(a.pagesSession.view({ tab: o.tab }), /password field|payment field|embedded|Incognito|cannot be read/); assert.equal(a.captures, 0);
  }
  const slow = fixture(), o = slow.open('https://research.test/start'), row = slow.rows.find(t => t.id === o.id);
  row.loading = true; row.wait = new Promise(resolve => setTimeout(() => { row.token = {}; row.url = 'https://final.test/article'; row.loading = false; resolve(); }, 20));
  assert.equal((await slow.pagesSession.call({ tab: o.tab })).page.url, 'https://final.test/article', 'initial cross-site redirect settles before reading');
  row.token = {}; row.url = 'https://final.test/article-details';
  assert.equal((await slow.pagesSession.call({ tab: o.tab })).page.url, row.url, 'same-site document changes retain the existing policy');
  row.token = {}; row.url = 'https://owner.test/';
  await assert.rejects(slow.pagesSession.call({ tab: o.tab }), /page changed/);
  await assert.rejects(slow.pagesSession.view({ tab: o.tab }), /page changed/);
  const later = fixture(), l = later.open('https://research.test/'); await tick();
  const lr = later.rows.find(t => t.id === l.id); lr.token = {}; lr.url = 'https://owner.test/';
  await assert.rejects(later.pagesSession.call({ tab: l.tab }), /page changed/, 'owner navigation before the first read is refused');
  const overlap = fixture(), overlapPage = overlap.m.pageFor(2), waits = [];
  const attested = require('../w7-chattabs').openedPages(overlap.m, []);
  attested.register(2); await tick();
  overlapPage.settle = () => new Promise(resolve => waits.push(resolve));
  attested.renew(2); await tick();
  attested.renew(2); await tick();
  assert.equal(waits.length, 2);
  waits[1](); await tick();
  assert.equal(await attested.check(2), true, 'the newer settle attests the original site');
  await overlapPage.navigate('https://elsewhere.test/');
  waits[0](); await tick();
  await assert.rejects(attested.check(2), /page changed/, 'the older settle cannot re-attest a cross-site page');
  // A page the chat opened that redirects itself to another site after settling (apex to www by script or meta refresh)
  // is the chat's own on the site it settles on; once the owner has clicked, typed or used the bar in it, another site is refused.
  const moving = fixture({}, true), mo = moving.open('https://apex.test/'), mr = moving.rows.find(t => t.id === mo.id); await tick();
  mr.token = {}; mr.url = 'https://www.apex.test/';
  assert.equal((await moving.pagesSession.call({ tab: mo.tab })).page.url, 'https://www.apex.test/', 'its own later redirect stays readable');
  assert.equal((await moving.pagesSession.view({ tab: mo.tab })).images[0].mime, 'image/jpeg', 'and viewable');
  mr.moves = 1; mr.token = {}; mr.url = 'https://owner.test/';
  await assert.rejects(moving.pagesSession.call({ tab: mo.tab }), /page changed/, 'the owner moved it to another site: a new question');
  await assert.rejects(moving.pagesSession.view({ tab: mo.tab }), /page changed/);
  const stuck = fixture(), stuckOpen = stuck.open('https://research.test/'), stuckRow = stuck.rows.find(t => t.id === stuckOpen.id); stuckRow.loading = true;
  await assert.rejects(stuck.pagesSession.call({ tab: stuckOpen.tab }), /still loading/); stuckRow.loading = false;
  assert.equal((await stuck.pagesSession.call({ tab: stuckOpen.tab })).page.text, 'Release on Friday', 'loading failure is retryable');
  const capped = fixture(), cap = capped.open('https://research.test/');
  for (let i = 0; i < 5; i++) await capped.pagesSession.call({ tab: cap.tab });
  await assert.rejects(capped.pagesSession.view({ tab: cap.tab }), /at most five/);
  const off = fixture({ enabled: () => false }), offOpen = off.open('https://research.test/');
  await assert.rejects(off.pagesSession.call({ tab: offOpen.tab }), /reading is off/);
  const privateTurn = fixture({ incognito: true }), privateOpen = privateTurn.open('https://research.test/');
  await assert.rejects(privateTurn.pagesSession.call({ tab: privateOpen.tab }), /Incognito/);
  const opened = fixture(), owned = chatTurn({ id: 'test' }, opened.m, { tainted: () => false, onOpened: opened.pagesSession.registerOpened });
  const result = await owned.call('open_tab', { url: 'https://research.test/' });
  assert.equal(result.tab, 2); assert.equal((await opened.pagesSession.call({ tab: result.tab })).page.text, 'Release on Friday');
  const agent = require('../agent'), profiles = require('../profiles'), settings = require('../settings-store'), safety = require('../safe-browsing'), ghosts = require('../ghost'), signin = require('../trusted-signin');
  const original = { tabs: tabs.of, window: profiles.windowOf, settings: settings.of, safe: safety.agentCheck, ghost: ghosts.of, signin: signin.check };
  const browserFixture = fixture();
  let browser;
  try {
    tabs.of = () => browserFixture.m; profiles.windowOf = () => null; settings.of = () => ({ get: () => null });
    safety.agentCheck = async () => {}; ghosts.of = () => null; signin.check = async () => {};
    browser = agent.browserTools({ profile: { id: 'test' }, goal: 'Find the release in a new tab', tabState: () => ({ ownerMessage: 'Find the release in a new tab', tabTainted: false }),
      readPage: async (pg, opened) => (await browserFixture.pagesSession.readForAgent(pg, opened)).page,
      pageSession: () => browserFixture.pagesSession, startTabId: 1, confirm: async () => { throw Error('unexpected card'); }, onStop() {} });
    const fresh = await browser.call('new_tab', { url: 'https://release.test/' });
    assert.equal((await browserFixture.pagesSession.call({ tab: fresh.tab })).page.text, 'Release on Friday', 'browsing-created tabs register too');
    const list = await browser.call('list_tabs', {});
    assert.equal(list.tabs.find(t => t.id === 1).start, true, 'lazy tab tools retain Send-time start after browsing moved the front tab');
    assert.equal(list.tabs.find(t => t.id === fresh.id).active, true);
    await browser.call('switch_tab', { id: 1 });
    const research = await browser.call('open_tab', { url: 'https://other-research.test/' });
    assert.equal((await browserFixture.pagesSession.view({ tab: research.tab })).images[0].mime, 'image/jpeg', 'owner open_tab registers through browserTools');
    assert.equal((await browser.call('read_page', {})).url, 'https://other-research.test/', 'the skill reads the last open_tab page too');
    await browserFixture.m.pageFor(research.id).navigate('https://owner-moved.test/');
    await assert.rejects(browser.call('read_page', {}), /page changed/, 'a skill read also refuses an owner-moved research tab');
  } finally {
    await browser?.close(); tabs.of = original.tabs; profiles.windowOf = original.window; settings.of = original.settings;
    safety.agentCheck = original.safe; ghosts.of = original.ghost; signin.check = original.signin;
  }
  // Background (ghost) pages the docked chat opens get read numbers of their own: an earlier one is read by number, never an owner tab.
  const bgFixture = fixture(), image2 = image;
  let bgSession, bg, seq = 0;
  try {
    tabs.of = () => bgFixture.m; profiles.windowOf = () => null; settings.of = () => ({ get: () => null });
    safety.agentCheck = async () => {}; signin.check = async () => {};
    ghosts.of = () => ({ open: () => {
      const g = { id: ++seq, isGhost: true, at: 'about:blank', token: {}, url: () => g.at, title: () => 'Background ' + g.id, document: () => g.token,
        navigating: () => false, settle: async () => {}, setGate() {}, ownerMoves: () => 0, frameUrls: () => [], capture: async () => image2, close() { g.gone = true; },
        navigate: async url => { g.at = url; g.token = {}; return { ok: true, url }; },
        exec: async code => vm.runInNewContext(code, { URL, location: { href: g.at }, document: { title: g.title(), querySelectorAll: () => [] } }) };
      return g;
    } });
    bg = agent.browserTools({ profile: { id: 'test' }, goal: 'Research two sites', background: true, tabState: () => ({ ownerMessage: 'Research two sites', tabTainted: false }),
      pageSession: () => bgSession, startTabId: 1, confirm: async () => { throw Error('unexpected card'); }, onStop() {} });
    bgSession = session({ tabs: bg.adapter(bgFixture.m), enabled: () => true, readSource: '({url:location.href,title:document.title,text:"Background page"})', maxReads: 5, onRead: () => {} });
    const first = await bg.call('new_tab', { url: 'https://first.test/' }), second = await bg.call('new_tab', { url: 'https://second.test/' });
    assert.ok(first.background && second.background && first.tab !== second.tab && first.tab > 1, 'each background page gets its own read number');
    assert.equal((await bgSession.call({ tab: first.tab })).page.url, 'https://first.test/', 'an earlier background page is read by its number');
    assert.equal((await bgSession.call({ tabs: [first.tab, second.tab] })).pages[1].page.url, 'https://second.test/');
    assert.equal((await bgSession.view({ tab: second.tab })).images[0].mime, 'image/jpeg');
  } finally {
    await bg?.close(); tabs.of = original.tabs; profiles.windowOf = original.window; settings.of = original.settings;
    safety.agentCheck = original.safe; ghosts.of = original.ghost; signin.check = original.signin;
  }
  const step = require('../chat-steps'); assert.equal(step.label(step.fromCall('switch_tab', { id: 1 })), 'Switched tab');
  const skills = require('../skills').session(null, { dispatch: async (name, input) => f.edits.call(name, input) });
  await skills.call('use_skill', { name: 'browsing' });
  assert.equal((await skills.call('skill_call', { skill: 'browsing', action: 'switch_tab', input: { id: 1 } })).ok, true);
  await assert.rejects(skills.call('skill_call', { skill: 'browsing', action: 'switch_tab', input: { id: 1, extra: true } }), /unknown|unexpected|input|field/);
  console.log('w7-chattabs self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });

// A tab the chat navigates itself stays readable; the owner's own navigation still counts as a change.
(async () => {
  const f = fixture(), s = f.pagesSession, pg = f.m.pageFor(2);
  f.m.activate(2);
  s.renewOpened(2); await tick(); await tick();
  await pg.navigate('https://existing.test/next'); s.renewOpened(2); await tick(); await tick();
  assert.equal((await s.call({ tab: s.tabNumber(2) })).page.text, 'Release on Friday', 'chat navigation stays readable');
  await pg.navigate('https://elsewhere.test/'); // the owner moves the tab to another site
  await assert.rejects(s.call({ tab: s.tabNumber(2) }), /page changed/i);
  console.log('w7-chattabs renew self-check ok');
})().catch(e => { console.error(e); process.exit(1); });
