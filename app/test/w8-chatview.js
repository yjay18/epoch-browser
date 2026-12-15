// No Electron, profiles, network or credentials: exercise the actual manager with in-memory views and timers.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), { EventEmitter } = require('node:events');
const viewer = require('../chat-viewer');
for (const name of ['new_tab', 'open_tab', 'navigate', 'search', 'click', 'type']) {
  assert.equal(viewer.route(true, name), 'viewer'); assert.equal(viewer.route(false, name), 'tabs');
}
for (const name of ['list_tabs', 'switch_tab', 'read_page', 'group_tabs', 'close_tabs', 'ungroup_tabs', 'close_group']) assert.equal(viewer.route(true, name), 'tabs');
assert.deepEqual(viewer.eviction([{ id: 1 }, { id: 2 }, { id: 3 }], 1), { id: 2 });
assert.deepEqual(viewer.urlsOnly([{ url: 'https://a.test/', title: 'Private title', view: {} }, 'file:///private', 'javascript:alert(1)', 'https://', null].filter(Boolean)), ['https://a.test/']);
assert.deepEqual(viewer.urlsOnly(['https://a.test/'], true), []);
const bounds = { x: 100, y: 81, width: 900, height: 700 };
assert.deepEqual(viewer.paneRect({ x: 200, y: 20, width: 200, height: 100 }, bounds, 1.5), { x: 300, y: 30, width: 300, height: 150 });
assert.equal(viewer.paneRect({ x: 400, y: 0, width: 400, height: 100 }, bounds, 1.5), null);
assert.equal(viewer.rectInside({ x: 400, y: 70, width: 500, height: 630 }, bounds), true);
for (const rect of [null, [], {}, { x: -1, y: 0, width: 50, height: 50 }, { x: 400, y: 70, width: 501, height: 630 }, { x: 0, y: 700, width: 1, height: 1 }, { x: 1.5, y: 0, width: 2, height: 2 }, { x: 0, y: 0, width: 0, height: 1 }, { x: 0, y: 0, width: Infinity, height: 1 }]) assert.equal(viewer.rectInside(rect, bounds), false);
(async () => {
  const P = {}, privateP = { incognito: true }, channels = {}, sent = [], saved = [], settings = new Map(), timers = new Set(), ghosts = new Map(), live = [], paused = [];
  let ghostId = 0, active = 7, minimized = false;
  const source = new EventEmitter(); source.isDestroyed = () => false; source.send = (ch, d) => sent.push([ch, d]);
  const dock = new EventEmitter(); dock.isDestroyed = () => false;
  const children = new Set(), win = new EventEmitter(); win.contentView = { addChildView: v => children.add(v), removeChildView: v => children.delete(v) }; win.isMinimized = () => minimized;
  const source2 = new EventEmitter(); source2.isDestroyed = () => false; source2.send = () => {};
  const W = { profile: P, win, tabs: { idOf: wc => wc === source ? 7 : wc === source2 ? 8 : null, list: () => ({ activeId: active, tabs: [{ id: 7, internal: 'chat' }, { id: 8, internal: 'chat' }, { id: 9, url: 'https://owner.test/' }] }), activeId: () => active,
    viewOf: () => ({ getBounds: () => bounds }), fullscreenId: () => null, spaceOf: () => 'home', activate: id => active = id } };
  const store = { getChat: async id => ({ ok: true, chat: { viewerUrls: [] } }), saveViewer: (id, urls) => saved.push({ id, urls }) };
  const gm = { open(options) {
    assert.equal(options.embedded, true); assert.equal(options.isolated, false);
    const wc = new EventEmitter(); let url = '', history = [];
    wc.getURL = () => url; wc.getTitle = () => url ? 'Fixture' : ''; wc.navigationHistory = { canGoBack: () => history.length > 1, canGoForward: () => false, goBack() { url = history[0]; wc.emit('did-navigate'); } };
    const view = { setVisible: v => view.visible = v, setBounds: b => view.bounds = b };
    const pg = { id: ++ghostId, isGhost: true, url: () => url, title: () => wc.getTitle(), setGate() {}, navigate: async u => { url = u; history.push(u); wc.emit('did-navigate'); return { ok: true, url }; }, close() { pg.closed = true; options.onEnd(); }, settle: async () => {}, document: () => url };
    ghosts.set(pg.id, { pg, view, wc, history }); live.push(pg); return pg;
  }, surface(id) { const g = ghosts.get(id); g.promoted = true; return { ok: true, tabId: 20 }; }, keep(id) { ghosts.get(id).pg.tabId = 20; return { ok: true }; } };
  const deps = { './ghost': { of: () => gm, contents: id => ghosts.get(id) }, './chat-store': { of: () => store }, './settings-store': { of: () => ({ get: k => settings.get(k), set: (k, v) => settings.set(k, v) }) }, './takeover': { ghostInfo: () => null, pause: (_p, value) => paused.push(value) } };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../chat-viewer.js'), 'utf8'), { module: mod, require: name => { assert.ok(deps[name], name); return deps[name]; }, URL, setTimeout: (fn, ms) => { const t = { fn, ms, unref() {} }; timers.add(t); return t; }, clearTimeout: t => timers.delete(t), Promise });
  const V = mod.exports;
  V.register({ handle: (ch, fn, from) => { channels[ch] = fn; assert.equal(from, 'chat'); }, forProfile: () => ({ raiseShell() {} }) });
  deps['./docs'] = { of: () => ({ get: () => ({ title: 'Fixture note' }), drawings: { get: () => ({}) }, drawingDoc: () => null }), link: id => 'epoch://docs/' + id };
  for (const method of ['open', 'first', 'doc', 'board']) {
    const id = 'pruned-' + method, waiting = V.session(P, id, W, source);
    for (let i = 0; i < 20; i++) V.session(P, 'switch-' + i, W, source);
    assert.equal(source.listenerCount('destroyed'), 1, 'empty records and their listeners are still pruned');
    assert.doesNotThrow(() => waiting[method]('https://fixture.test/'), method + ' reacquires a pruned turn');
    await V.closeChat(P, id);
    for (const action of ['open', 'first', 'doc', 'board']) assert.throws(() => waiting[action]('fixture'), /The chat is closed/, action + ' refuses a closed chat');
    V.closeWindow(W);
  }
  for (const close of ['chat', 'window']) {
    const id = 'closed-pruned-' + close, waiting = V.session(P, id, W, source);
    V.session(P, 'another-chat', W, source);
    if (close === 'chat') await V.closeChat(P, id); else V.closeWindow(W);
    for (const action of ['open', 'first', 'doc', 'board']) assert.throws(() => waiting[action]('fixture'), /The chat is closed/, 'pruning cannot reopen a closed ' + close);
    V.closeWindow(W);
  }
  const call = p => channels['chat:viewer'](p, { profile: P, W, sender: source });
  const currentList = W.tabs.list;
  W.tabs.listAll = () => ({ spaces: { home: currentList(), research: { tabs: [{ id: 12, url: 'https://research.test/' }] } } });
  W.tabs.list = () => W.tabs.listAll().spaces.research;
  assert.equal((await call({ chatId: 'aaaaaaaaaaaaaaaa', action: 'bind' })).ok, true, 'Chat can bind while its space is in the background');
  assert.equal((await call({ chatId: null, action: 'bind' })).ok, true, 'deletion cleanup can unbind after switching to the research space');
  assert.equal((await channels['chat:viewer']({ chatId: null, action: 'bind' }, { profile: P, W, sender: dock })).error, 'forbidden', 'a dock does not become a full tab');
  W.tabs.list = currentList;
  delete W.tabs.listAll;
  assert.equal(V.session(P, 'aaaaaaaaaaaaaaaa', W, dock), null, 'dock never gets a viewer');
  W.tabs.splitOf = id => [7, 9].includes(id) ? { left: 7, right: 9 } : null; W.tabs.pageFor = id => id === 9 ? {} : null;
  assert.equal(V.turn(P, 'aaaaaaaaaaaaaaaa', W, source), null, 'a chat tab split beside a web page drives that page, not a viewer');
  assert.equal(V.beside(W, source), true); assert.equal(V.beside(W, dock), false, 'only a full chat tab drives the page beside it');
  assert.ok(V.turn(P, 'dddddddddddddddd', W, source, [], false), 'split only after Send: the viewer decided at Send still opens');
  await V.closeChat(P, 'dddddddddddddddd');
  const bound = await call({ chatId: 'cccccccccccccccc', action: 'bind' });
  assert.ok(bound.ok && Array.isArray(bound.pages), 'a conversation opened in a split still binds its viewer');
  const kept = V.session(P, 'cccccccccccccccc', W, source), keptPg = kept.open('https://kept.test/'); await keptPg.navigate('https://kept.test/');
  await call({ chatId: 'cccccccccccccccc', action: 'layout', open: true, rect: { x: 450, y: 80, width: 450, height: 620 } });
  assert.ok(children.has(ghosts.get(keptPg.id).view)); const mark = sent.length;
  assert.equal(V.turn(P, 'cccccccccccccccc', W, source), null);
  assert.ok(!children.has(ghosts.get(keptPg.id).view) && sent.slice(mark).some(([ch, d]) => ch === 'chat:viewer-update' && d.open === false && d.pages.every(p => !p.driving)),
    'a split-targeted turn hides the viewer kept from an earlier turn and tells the page');
  W.tabs.splitOf = id => [7, 8].includes(id) ? { left: 7, right: 8 } : null;
  assert.ok(V.turn(P, 'cccccccccccccccc', W, source), 'beside another Epoch page the viewer still opens');
  await V.closeChat(P, 'cccccccccccccccc'); delete W.tabs.splitOf; delete W.tabs.pageFor;
  assert.equal(V.turn(P, 'eeeeeeeeeeeeeeee', W, source, [], true), null, 'unsplit after Send: still the page beside it, no viewer');
  const session = V.session(P, 'aaaaaaaaaaaaaaaa', W, source);
  const first = session.open('https://a.test/'); await first.navigate('https://a.test/');
  assert.equal(first.hostTabId, 7, 'a viewer page names its chat tab so a task on it keeps that tab busy');
  const rect = { x: 450, y: 80, width: 450, height: 620 };
  assert.equal((await call({ chatId: 'aaaaaaaaaaaaaaaa', action: 'layout', open: true, rect })).ok, true);
  const g = ghosts.get(first.id); assert.ok(children.has(g.view)); assert.equal(g.view.bounds.x, bounds.x + rect.x); assert.equal(g.view.bounds.y, bounds.y + rect.y);
  assert.equal((await call({ chatId: 'aaaaaaaaaaaaaaaa', action: 'layout', open: true, rect: { ...rect, width: 451 } })).error, 'bad-input');
  active = 9; V.layout(W); assert.ok(!children.has(g.view), 'switch detaches'); active = 7; V.layout(W); assert.ok(children.has(g.view), 'return attaches');
  minimized = true; V.layout(W); assert.ok(!children.has(g.view)); minimized = false; win.emit('restore'); assert.ok(children.has(g.view));
  const twin = V.session(P, 'aaaaaaaaaaaaaaaa', W, source2); V.layout(W);
  assert.ok(!first.closed && children.has(g.view), 'the same chat in a second full chat tab keeps the first tab\'s live pages');
  assert.ok(session.open('https://a.test/still', true) && twin.state().pages.length === 0, 'the first tab\'s running turn keeps opening pages; the second tab has its own');
  assert.ok(session.state().pages.length === 2); await call({ chatId: 'aaaaaaaaaaaaaaaa', action: 'select', id: first.tabId });
  g.wc.emit('input-event', {}, { type: 'mouseDown' }); assert.equal(paused.length, 1);
  g.wc.emit('input-event', {}, { type: 'keyDown', isTrusted: false }); assert.equal(paused.length, 1);
  for (let n = 0; n < 8; n++) { const pg = session.open('https://a.test/' + n, true); await pg.navigate('https://a.test/' + n); }
  assert.equal(session.state().pages.filter(p => p.driving).length, 1, 'only the driven page pulses');
  assert.equal(session.state().pages.length, 8); assert.equal(first.closed, true, 'oldest inactive is evicted');
  const rows = session.state().pages; const oldest = rows[0].id;
  await call({ chatId: 'aaaaaaaaaaaaaaaa', action: 'select', id: oldest });
  const secondOldest = rows[1].id;
  await session.open('https://new.test/', true).navigate('https://new.test/');
  assert.ok(session.state().pages.some(p => p.id === oldest), 'active oldest survives'); assert.ok(!session.state().pages.some(p => p.id === secondOldest), 'oldest inactive closes first');
  assert.ok(saved.every(s => Array.isArray(s.urls) && s.urls.every(u => typeof u === 'string')), 'only URLs are saved');
  const last = session.pages().at(-1), lastGhost = ghosts.get(last.id);
  assert.ok(session.adapter(W.tabs).pageFor(last.tabId) === last && session.read().includes(last), 'a page read through the adapter joins the turn\'s task pages');
  await last.navigate('https://history.test/second');
  const promoted = await call({ chatId: 'aaaaaaaaaaaaaaaa', action: 'promote', id: last.tabId });
  assert.equal(promoted.tabId, 20); assert.equal(lastGhost.promoted, true); assert.equal(lastGhost.history.length, 2, 'same view keeps history');
  session.end(); active = 9; V.layout(W);
  const hidden = session.pages().slice(); for (const t of [...timers]) if (t.ms === V.SLEEP_MS) { timers.delete(t); t.fn(); }
  assert.ok(hidden.every(pg => pg.closed), 'hidden idle pages sleep');
  const callsBeforeRestore = live.length;
  await V.closeChat(P, 'aaaaaaaaaaaaaaaa');
  const restored = V.session(P, 'aaaaaaaaaaaaaaaa', W, source, ['https://restore.test/']);
  assert.equal(live.length, callsBeforeRestore, 'restoring URLs creates no views');
  assert.equal(restored.state().pages[0].url, 'https://restore.test/');
  assert.equal((await channels['chat:viewer']({ chatId: 'aaaaaaaaaaaaaaaa', action: 'select', id: restored.activeId }, { profile: P, W, sender: dock })).error, 'forbidden');
  const privateWindow = { ...W, profile: privateP }, saveCount = saved.length;
  const privateSession = V.session(privateP, 'bbbbbbbbbbbbbbbb', privateWindow, source); await privateSession.open('').navigate('https://private.test/');
  assert.ok(saved.slice(saveCount).every(s => s.urls.length === 0), 'private URLs never reach persistence');
  V.closeWindow(W); V.closeWindow(privateWindow);
  // Read the retained viewer through page-context's real consent, provenance and document guards.
  let at = 'https://research.test/article', token = {};
  const ownRow = { id: 9, url: 'https://owner.test/', title: 'Owner page' }, viewerRow = () => ({ id: -1, url: at, title: 'Research' });
  const readPage = { tabId: -1, url: () => at, title: () => 'Research', document: () => token, navigating: () => false, settle: async () => {},
    exec: async code => vm.runInNewContext(code, { URL, location: { href: at }, document: { title: 'Research', querySelectorAll: () => [] } }) };
  const ownerToken = {}, ownerPage = { ...readPage, tabId: 9, url: () => ownRow.url, title: () => ownRow.title, document: () => ownerToken };
  const readTabs = { list: () => ({ activeId: 7, tabs: [ownRow] }), listAll: () => ({ spaces: { home: { tabs: [ownRow, viewerRow()] } } }), pageFor: id => id === -1 ? readPage : id === 9 ? ownerPage : null };
  const readSession = () => require('../page-context').session({ tabs: readTabs, state: readTabs.list(), enabled: () => true, incognito: false, currentId: -1,
    openedCurrent: () => -1, chatOpened: id => id === -1, chatPages: () => [viewerRow()], onRead() {}, readSource: '({url:location.href,title:document.title,text:"Viewer evidence"})' });
  const reading = readSession(); assert.equal((await reading.call({})).page.text, 'Viewer evidence');
  await assert.rejects(reading.call({ tab: 1 }), /Tab reading needs approval/, 'existing owner pages retain consent');
  at = 'https://another.test/'; token = {};
  await assert.rejects(reading.call({}), /page changed/, 'owner navigation cannot renew the turn provenance');
  assert.equal((await readSession().call({})).page.text, 'Viewer evidence', 'retained pages can be read on the next turn');
  const beforeFirstRead = readSession(), beforeFirstView = readSession(), chatMoved = readSession(), agentRead = readSession();
  at = 'https://third.test/'; token = {};
  await assert.rejects(beforeFirstRead.call({}), /page changed/, 'navigation between Send and the first read needs a new question');
  await assert.rejects(beforeFirstView.view({}), /page changed/, 'view_page keeps the Send provenance too');
  chatMoved.renewOpened(-1); assert.equal((await chatMoved.call({})).page.text, 'Viewer evidence', 'a page the chat moved itself stays readable');
  await assert.rejects(agentRead.readForAgent(readPage, true), /page changed/, 'the browsing read_page keeps the Send provenance too');
  assert.equal((await chatMoved.readForAgent(readPage, true)).page.text, 'Viewer evidence', 'the browsing read_page reads a page the chat moved');
  // The page beside a chat in a split (a tab, not a viewer page) keeps its Send-time site for the browsing read too.
  let besideAt = 'https://beside.test/a';
  const besideRow = { id: 4, url: besideAt, title: 'Beside' }, besideDoc = {};
  const besidePage = { tabId: 4, url: () => besideAt, title: () => 'Beside', document: () => besideDoc, navigating: () => false, settle: async () => {},
    exec: async code => vm.runInNewContext(code, { URL, location: { href: besideAt }, document: { title: 'Beside', querySelectorAll: () => [] } }) };
  const besideTabs = { list: () => ({ activeId: 7, tabs: [{ id: 7, internal: 'chat', url: 'epoch://chat' }, besideRow] }), pageFor: id => id === 4 ? besidePage : null };
  const besideSession = () => require('../page-context').session({ tabs: besideTabs, state: besideTabs.list(), enabled: () => true, incognito: false, currentId: 4,
    onRead() {}, readSource: '({url:location.href,title:document.title,text:"Beside evidence"})' });
  const besideSent = besideSession(), besideMoved = besideSession();
  assert.ok((await besideSent.readForAgent(besidePage)).page, 'the page beside the chat at Send is read without a question');
  besideAt = 'https://elsewhere.test/';
  await assert.rejects(besideSent.readForAgent(besidePage), /page changed/, 'the page beside the chat moved itself to another site after Send: no read');
  besideMoved.renewOpened(4); assert.ok((await besideMoved.readForAgent(besidePage)).page, 'after the task moved it (or a hand-back) it reads again');
  besideAt = 'https://redirected.test/';
  await assert.rejects(besideMoved.readForAgent(besidePage), /page changed/, 'a redirect after the move (a sign-in that settled, then moved on) needs a new question');
  besideMoved.renewOpened(4); assert.ok((await besideMoved.readForAgent(besidePage)).page, 'the next move renews it on its new site');
  at = 'https://fourth.test/'; token = {};
  await assert.rejects(chatMoved.readForAgent(readPage, true), /page changed/, 'a moved viewer page is read only on the site it settled on');

  // Adoption changes the handle id, not the site's identity in the Send snapshot.
  besideAt = 'https://beside.test/a'; besidePage.tabId = 4;
  let adoptedNow = false;
  const adoptedRows = () => adoptedNow ? [{ id: -4, url: besideAt, title: 'Adopted' }] : [];
  const adoptedTabs = { list: () => ({ activeId: 7, tabs: adoptedNow ? adoptedRows() : [besideRow] }),
    listAll: () => ({ spaces: { home: { tabs: adoptedNow ? adoptedRows() : [besideRow] } } }),
    pageFor: id => id === (adoptedNow ? -4 : 4) ? besidePage : null };
  const adoptionSession = () => require('../page-context').session({ tabs: adoptedTabs, state: adoptedTabs.list(), enabled: () => true, incognito: false,
    currentId: adoptedNow ? -4 : 4, openedCurrent: () => adoptedNow ? -4 : undefined, chatOpened: id => adoptedNow && id === -4, chatPages: adoptedRows,
    onRead() {}, readSource: '({url:location.href,title:document.title,text:"Adopted evidence"})' });
  const adoptedRead = adoptionSession(), adoptedAgent = adoptionSession(), adoptedView = adoptionSession();
  adoptedNow = true; besidePage.tabId = -4; besidePage.sendTabId = 4; besideAt = 'https://private.test/';
  await assert.rejects(adoptedRead.call({}), /page changed/, 'read_page cannot bless a changed site by adopting it');
  adoptedAgent.registerOpened(-4); // registration also happens when the browser starts on an adopted viewer page
  await assert.rejects(adoptedAgent.readForAgent(besidePage, true), /page changed/, 'registration cannot bless the adopted page on a different Send-time site');
  await assert.rejects(adoptedView.view({}), /page changed/, 'view_page retains Send provenance after adoption');
  assert.equal((await adoptionSession().call({})).page.text, 'Adopted evidence', 'a fresh Send snapshots the viewer id on its current site');
  adoptedAgent.renewOpened(-4);
  assert.equal((await adoptedAgent.readForAgent(besidePage, true)).page.text, 'Adopted evidence', 'an explicit task navigation can renew the adopted page');

  const ghostSource = fs.readFileSync(path.join(__dirname, '../ghost.js'), 'utf8');
  let migration, migratedHistory, twinClosed = false;
  const history = { entries: [{ url: 'https://a.test/', title: 'A' }, { url: 'https://b.test/', title: 'B' }], index: 1 };
  const twinWC = { isDestroyed: () => false, getURL: () => history.entries[1].url, navigationHistory: { getAllEntries: () => history.entries, getActiveIndex: () => history.index } };
  const migrate = vm.runInNewContext(ghostSource.slice(ghostSource.indexOf('function toSpace('), ghostSource.indexOf('/**\n * Take over:')) + ';toSpace', { T: () => ({ wcOf: () => twinWC, spaceOf: () => 'home', activeId: () => 5,
    listAll: () => ({ spaces: { home: { tabs: [{ id: 5 }] } } }), create: options => { migratedHistory = options.history; return 21; }, close: id => migration = id, move() {} }) });
  assert.equal(migrate({ profile: P, twin: { dispose: () => twinClosed = true } }, 5), 21);
  assert.equal(migration, 5); assert.equal(JSON.stringify(migratedHistory), JSON.stringify(history)); assert.equal(twinClosed, true, 'extension-twin promotion retains history in the normal session');
  const agent = fs.readFileSync(path.join(__dirname, '../agent.js'), 'utf8');
  let realOpened = 0, viewerOpened = 0, ownerCalls = 0, ended = false;
  const pg = id => ({ tabId: id, url: () => 'https://fixture.test/', setGate(fn) { this.gate = fn; }, navigate: async url => ({ ok: true, url }) });
  const real = { activeId: () => 9, currentSpace: () => 'home', pageFor: () => pg(9), list: () => ({ tabs: [] }) };
  const ownerTools = ['list_tabs', 'open_tab', 'switch_tab', 'group_tabs', 'close_tabs'];
  const browserFactory = vm.runInNewContext(agent.slice(agent.indexOf('function browserTools('), agent.indexOf('const lastUserBlocks')) + ';browserTools', {
    AbortController, AbortSignal, USE_TAB: /use this tab/, BACKGROUND: /background/, ISOLATED: /isolated/,
    profileOr: p => p, frontId: () => 9, guardFor: () => fn => fn(), navigationGate: () => () => true, ghostApi: () => null,
    frontTabs: () => ({ opened: [], first: () => pg(9), open: () => { realOpened++; return pg(10); } }),
    require: name => {
      if (name === './settings-store') return { of: () => ({ get: () => ({ enabled: true }) }) };
      if (name === './tabs') return { of: () => real };
      if (name === './tab-actions') return { CHAT_TOOLS: ownerTools, chatTurn: () => ({ call: async name => { ownerCalls++; return { ok: true, name }; } }) };
      throw Error(name);
    },
    DECLINED: 'declined', tabAlive: () => true,
    runTool: async (name, input, { env }) => { if (name === 'new_tab') env.page = env.open(input.url); return env.page.navigate(input.url); }
  });
  const viewerOpenedPages = [], renewed = [], viewerApi = { first: () => Object.assign(pg(-1), { isGhost: true }), open: () => { viewerOpened++; const p = Object.assign(pg(-1 - viewerOpened), { isGhost: true }); viewerOpenedPages.push(p); return p; }, pages: () => [], read: () => [readOnly, goneRead], driving() {}, end: () => ended = true };
  const readOnly = Object.assign(pg(-9), { isGhost: true }), goneRead = Object.assign(pg(-8), { isGhost: true, gone: true });
  const runtime = browserFactory({ profile: P, goal: 'browse', viewer: viewerApi, tabState: () => ({ ownerMessage: 'browse' }), pageSession: () => ({ registerOpened() {}, renewOpened: id => renewed.push(id) }) });
  await runtime.call('new_tab', { url: 'https://fixture.test/' }); await runtime.call('navigate', { url: 'https://fixture.test/next' }); await runtime.call('open_tab', { url: 'https://fixture.test/other' });
  await runtime.call('new_tab', { url: 'https://fixture.test/third' });
  assert.equal(viewerOpened, 3); assert.equal(realOpened, 0, 'full chat never creates a strip tab');
  assert.ok(viewerOpenedPages.every(p => runtime.tabs().includes(p)), 'the task keeps every viewer page it opened, so the owner pausing or promoting any of them reaches it');
  for (const p of runtime.tabs()) p.setGate(null); renewed.length = 0; runtime.settle({ text: '' });
  assert.deepEqual(renewed, [...viewerOpenedPages.slice(0, -1).map(p => p.tabId), -9, viewerOpenedPages.at(-1).tabId], 'hand-back renews every surviving page, with the driven page last');
  assert.ok(viewerOpenedPages.every(p => p.gate), 'hand-back restores the navigation gate on every viewer page the turn opened');
  for (const name of ['list_tabs', 'switch_tab', 'group_tabs', 'close_tabs']) await runtime.call(name, {});
  assert.equal(ownerCalls, 4, 'owner-tab tools keep the real tab manager'); await runtime.close(); assert.equal(ended, true);
  const dockRuntime = browserFactory({ profile: P, goal: 'browse' }); await dockRuntime.call('new_tab', { url: 'https://fixture.test/' }); assert.equal(realOpened, 1, 'dock uses the real tab path');
  console.log('w8-chatview self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
