// Synthetic pages only: no Electron, profile files or provider calls.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm'), { test } = require('node:test');
const { session } = require('../page-context'), agent = require('../agent');
const tabs = require('../tabs'), profiles = require('../profiles'), settings = require('../settings-store');
const safety = require('../safe-browsing'), ghosts = require('../ghost'), signin = require('../trusted-signin');
const image = { getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Buffer.from('masked picture') };
const readSource = '({url:location.href,title:document.title,text:location.href})';
function fixture() {
  const rows = [], pages = new Map(); let active;
  const create = ({ url }) => {
    const id = rows.length + 1, row = { id, url, title: 'Page ' + id };
    rows.push(row); active = id;
    pages.set(id, { tabId: id, url: () => row.url, title: () => row.title, ownerMoves: () => 0,
      setGate() {}, settle: async () => {}, frameUrls: () => [], capture: async () => image,
      navigate: async url => { row.url = url; return { ok: true, url }; },
      exec: async code => vm.runInNewContext(code, { URL, location: { href: row.url }, document: { title: row.title, querySelectorAll: () => [] } }) });
    return id;
  };
  const m = { create, pageFor: id => pages.get(id), activeId: () => active, currentSpace: () => 'home',
    list: () => ({ activeId: active, tabs: rows.map(t => ({ ...t })) }),
    listAll: () => ({ spaces: { home: { tabs: rows.map(t => ({ ...t })) } } }),
    activate: id => { active = id; return pages.has(id); }, has: id => pages.has(id) };
  create({ url: 'https://owner.test/' });
  return { m, rows, pages, make: extra => session({ tabs: m, enabled: () => true, onRead() {}, readSource, ...extra }) };
}
async function browserFixture(run) {
  const original = { tabs: tabs.of, window: profiles.windowOf, settings: settings.of, safe: safety.agentCheck, ghost: ghosts.of, signin: signin.check };
  const f = fixture(), browsers = [];
  try {
    tabs.of = () => f.m; profiles.windowOf = () => null; settings.of = () => ({ get: () => null });
    safety.agentCheck = async () => {}; signin.check = async () => {}; ghosts.of = () => null;
    await run(f, options => { const browser = agent.browserTools({ profile: { id: 'synthetic-bgread' }, goal: 'Research sites', startTabId: 1,
      tabState: () => ({ ownerMessage: 'Research sites', tabTainted: false }), confirm: async () => true, onStop() {}, ...options }); browsers.push(browser); return browser; });
  } finally {
    for (const b of browsers) await b.close();
    tabs.of = original.tabs; profiles.windowOf = original.window; settings.of = original.settings;
    safety.agentCheck = original.safe; ghosts.of = original.ghost; signin.check = original.signin;
  }
}
test('new_tab returns id and read number before a hung load ends; failed loads retain identity', async () => {
  await browserFixture(async (f, browser) => {
    const create = f.m.create, releases = [];
    f.m.create = input => {
      const id = create(input), pg = f.pages.get(id);
      pg.navigate = url => { f.rows.find(t => t.id === id).url = url; return url.includes('failed.test') ? Promise.resolve({ ok: false, error: 'timeout' }) : new Promise(resolve => releases.push(resolve)); };
      return id;
    };
    const s = f.make(), b = browser({ pageSession: () => s });
    let timer;
    try {
      const result = await Promise.race([b.call('new_tab', { url: 'https://hung.test/' }), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('new_tab waited for load end')), 300); })]);
      assert.equal(result.loading, true); assert.equal(result.id, 2); assert.equal(result.tab, s.tabNumber(2));
      assert.equal((await s.call({})).page.url, 'https://hung.test/');
      assert.equal((await s.view({})).url, 'https://hung.test/');
      const failed = await b.call('new_tab', { url: 'https://failed.test/' });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(failed.id, 3); assert.equal(failed.tab, s.tabNumber(3));
      assert.equal((await s.call({})).page.url, 'https://failed.test/');
      f.pages.delete(failed.id); f.rows.splice(2);
      await assert.rejects(s.call({}), /Choose a tab number/);
      await assert.rejects(s.view({}), /Choose a tab number/);
    } finally { clearTimeout(timer); for (const resolve of releases) resolve({ ok: false, error: 'timeout' }); }
  });
});
test('new_tab reuses a blank Send-time tab and returns its read number', async () => {
  await browserFixture(async (f, browser) => {
    f.rows[0].url = 'about:blank';
    const s = f.make(), b = browser({ pageSession: () => s });
    const result = await b.call('new_tab', { url: 'https://research.test/' });
    assert.equal(result.id, 1); assert.equal(result.tab, s.tabNumber(1));
    assert.equal((await s.call({})).page.url, 'https://research.test/');
  });
});
test('successive new_tab calls keep separate tabs while earlier pages have not committed', async () => {
  await browserFixture(async (f, browser) => {
    const create = f.m.create, releases = [], timers = [];
    f.m.create = input => {
      const id = create(input);
      f.pages.get(id).navigate = url => new Promise(resolve => {
        const release = () => { f.rows.find(t => t.id === id).url = url; resolve({ ok: true, url }); };
        releases.push(release); timers.push(setTimeout(release, 300));
      });
      return id;
    };
    const s = f.make(), b = browser({ pageSession: () => s });
    try {
      const first = await b.call('new_tab', { url: 'https://one.test/' });
      assert.equal(f.rows.find(t => t.id === first.id).url, 'about:blank', 'identity arrives before the first commit');
      const second = await b.call('new_tab', { url: 'https://two.test/' });
      assert.notEqual(first.id, second.id); assert.notEqual(first.tab, second.tab);
      releases.forEach(resolve => resolve()); await new Promise(resolve => setImmediate(resolve));
      assert.equal((await s.call({ tab: first.tab })).page.url, 'https://one.test/');
      assert.equal((await s.call({})).page.url, 'https://two.test/');
    } finally { timers.forEach(clearTimeout); releases.forEach(resolve => resolve()); }
  });
});
test('implicit reads follow the last opened or navigated page and never guess after it closes', async () => {
  const f = fixture(), s = f.make();
  assert.equal((await s.call({})).page.url, 'https://owner.test/');
  const first = f.m.create({ url: 'https://one.test/' }); s.registerOpened(first);
  const last = f.m.create({ url: 'https://two.test/' }); s.registerOpened(last); f.m.activate(1);
  assert.equal((await s.call({})).page.url, 'https://two.test/');
  assert.equal((await s.view({})).url, 'https://two.test/');
  await f.pages.get(first).navigate('https://one.test/next'); s.renewOpened(first);
  assert.equal((await s.call({})).page.url, 'https://one.test/next');
  f.pages.delete(first); f.rows.splice(f.rows.findIndex(t => t.id === first), 1);
  await assert.rejects(s.call({}), /Choose a tab number/); await assert.rejects(s.view({}), /Choose a tab number/);
  assert.equal((await s.call({ tab: s.tabNumber(last) })).page.url, 'https://two.test/');
});
test('a start-page ghost copy leaves all four research slots available', async () => {
  await browserFixture(async (f, browser) => {
    let seq = 0; const counts = [];
    ghosts.of = () => ({ open: ({ taskCount }) => {
      counts.push(taskCount);
      if (taskCount >= 4) throw Object.assign(Error('ghost tab limit reached (4 per task)'), { code: 'quota' });
      let at = 'about:blank'; const g = { id: ++seq, isGhost: true, url: () => at, title: () => 'Ghost', setGate() {}, close() { g.gone = true; },
        settle: async () => {}, ownerMoves: () => 0, frameUrls: () => [], capture: async () => image,
        navigate: async url => { at = url; return { ok: true, url }; },
        exec: async code => vm.runInNewContext(code, { URL, location: { href: at }, document: { title: 'Ghost', querySelectorAll: () => [] } }) };
      return g;
    } });
    let s; const b = browser({ background: true, pageSession: () => s }); s = f.make({ tabs: b.adapter(f.m) });
    const results = [];
    for (let i = 1; i <= 4; i++) results.push(await b.call('new_tab', { url: 'https://research' + i + '.test/' }));
    assert.deepEqual(counts, [0, 0, 1, 2, 3]); assert.equal(new Set(results.map(r => r.tab)).size, 4);
    assert(results.every(r => Number.isInteger(r.id) && Number.isInteger(r.tab)));
    assert.equal((await s.call({})).page.url, 'https://research4.test/');
    await assert.rejects(b.call('new_tab', { url: 'https://fifth.test/' }), /limit reached/);
    assert.equal(counts.at(-1), 4); assert.equal(f.rows[0].url, 'https://owner.test/');
  });
});
test('successful background turns finish early-returned loads before offering Keep these tabs', async () => {
  await browserFixture(async (f, browser) => {
    const opened = [], releases = [], cards = [], kept = [];
    ghosts.of = () => ({ open: () => {
      const g = { id: opened.length + 1, isGhost: true, at: 'about:blank', url: () => g.at, title: () => 'Ghost', setGate() {}, exec: async () => false,
        close() { g.gone = true; }, navigate: url => new Promise(resolve => releases.push(() => { g.at = url; resolve({ ok: true, url }); })) };
      opened.push(g); return g;
    }, takeOver: id => { kept.push(id); opened.find(g => g.id === id).gone = true; return { ok: true, tabId: id + 10 }; } });
    agent.register({ handle() {}, prompt: async req => { cards.push(req); return 'keep'; } });
    try {
      const b = browser();
      await b.call('use_background', { reason: 'compare two lists' });
      assert.equal(opened.length, 0, 'asking does not open a ghost');
      const first = await b.call('new_tab', { url: 'https://lists.test/a' });
      assert.equal(first.loading, true); releases.shift()(); await tick();
      const last = await b.call('new_tab', { url: 'https://lists.test/b' });
      assert.equal(last.loading, true); assert.equal(opened[1].url(), 'about:blank');
      const closing = b.close({ ok: true });
      try {
        await tick();
        assert.equal(opened.filter(g => !g.gone).length, 2, 'turn cleanup must not cancel or close the uncommitted page');
      } finally { releases.splice(0).forEach(release => release()); await closing; }
      assert.deepEqual(cards.map(c => [c.kind, c.text]), [['ghosts', '2 background tabs · lists.test']]);
      assert.deepEqual(kept, [1, 2]); assert.equal(f.rows.length, 1, 'no visible tab opens before Keep');
    } finally { agent.register({ handle() {} }); }
  });
});
test('twelve combined reads, at most six views, including skill reads and parallel calls', async () => {
  const f = fixture(), s = f.make();
  for (let i = 0; i < 6; i++) await s.view({});
  await assert.rejects(s.view({}), /View at most 6/);
  for (let i = 0; i < 6; i++) await s.call({});
  await assert.rejects(s.call({}), /at most 12/);
  const skill = f.make();
  for (let i = 0; i < 12; i++) await skill.readForAgent(f.pages.get(1));
  await assert.rejects(skill.call({}), /at most 12/); await assert.rejects(skill.readForAgent(f.pages.get(1)), /at most 12/);
  const parallel = f.make(), results = await Promise.allSettled(Array.from({ length: 13 }, () => parallel.call({})));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 12);
  assert.match(results.find(r => r.status === 'rejected').reason.message, /at most 12/);
  assert.match(require('node:fs').readFileSync(require.resolve('../chat-store'), 'utf8'), /maxReads: 12 - attached.length/);
});

const D = require('../page-document'), { EventEmitter } = require('node:events');
const tick = () => new Promise(resolve => setImmediate(resolve));
function contents() {
  const wc = new EventEmitter(); wc.at = 'https://research.test/'; wc.loading = true; wc.stops = 0;
  Object.assign(wc, { getURL: () => wc.at, isDestroyed: () => false, isLoading: () => wc.loading,
    stop: () => { wc.stops++; wc.loading = false; wc.emit('did-stop-loading'); } });
  D.track(wc); return wc;
}
test('initial settling and the same-origin fast path refuse owner replacements', async () => {
  for (const pending of [true, false]) {
    const f = fixture(), s = f.make(), id = f.m.create({ url: 'https://research.test/' }), pg = f.pages.get(id);
    pg.document = () => token; let token = {};
    let moves = 0, release; pg.ownerMoves = () => moves;
    if (pending) pg.settle = () => new Promise(resolve => { release = resolve; });
    s.registerOpened(id); await tick();
    token = {}; moves++; f.rows.find(t => t.id === id).url = pending ? 'https://replacement.test/' : 'https://research.test/owner';
    release?.(); pg.settle = async () => {}; await tick();
    await assert.rejects(s.call({}), /The page changed/);
    await assert.rejects(s.view({}), /The page changed/);
  }
});
test('navigation from a popup cannot be re-attested as the research document redirecting itself', async () => {
  const f = fixture(), s = f.make(), id = f.m.create({ url: 'https://research.test/' }), pg = f.pages.get(id), wc = contents();
  pg.document = () => D.track(wc).token;
  pg.ownerMoves = () => D.track(wc).outsideMoves || 0;
  s.registerOpened(id); await tick();
  const frame = {};
  wc.emit('will-frame-navigate', { isMainFrame: true, frame, initiator: frame });
  assert.equal(pg.ownerMoves(), 0, 'the task document can redirect itself');
  wc.emit('will-frame-navigate', { isMainFrame: true, frame, initiator: {} });
  f.rows.find(t => t.id === id).url = 'https://unrelated.test/';
  await assert.rejects(s.call({}), /The page changed/);
  await assert.rejects(s.view({}), /The page changed/);
});
test('ordinary owner-page settling never stops a load', async () => {
  const wc = contents(); await D.settle(wc, 10);
  assert.equal(wc.stops, 0);
});
test('only a live owned settle of the expected navigation can stop hung resources', async () => {
  for (const change of ['owner', 'navigation', 'abort', 'none']) {
    const wc = contents(), controller = new AbortController(); let owned = true;
    const waiting = D.settle(wc, 20, { signal: controller.signal, valid: () => owned });
    if (change === 'owner') owned = false;
    if (change === 'navigation') { wc.emit('did-start-navigation', { isMainFrame: true }); wc.emit('did-navigate'); }
    if (change === 'abort') controller.abort();
    const result = await Promise.allSettled([waiting]);
    assert.equal(wc.stops, change === 'none' ? 1 : 0, change);
    if (change !== 'none') assert.equal(result[0].status, 'rejected', change);
    assert.equal(wc.listenerCount('did-stop-loading'), 1, 'only the permanent tracking listener remains');
    assert.equal(wc.listenerCount('did-navigate'), 1, 'the temporary navigation pin is removed');
  }
  const wc = contents(), controller = new AbortController();
  const waiting = D.settle(wc, 8000, { signal: controller.signal, valid: () => true }); controller.abort();
  await assert.rejects(Promise.race([waiting, new Promise((_, reject) => setTimeout(() => reject(Error('abort did not end the settle')), 200))]), /stopped/);
});
test('opened-page settling passes a live ownership and generation guard to the page', async () => {
  const f = fixture(), id = f.m.create({ url: 'https://research.test/' }), pg = f.pages.get(id), wc = contents();
  let moves = 0; pg.ownerMoves = () => moves;
  pg.settle = options => D.settle(wc, 20, options);
  const s = f.make(); s.registerOpened(id); await tick(); moves++;
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(wc.stops, 0, 'an obsolete research settle leaves the owner load running');
});
test('ghost hand-back and later chat navigation renew the stable background read id', async () => {
  await browserFixture(async (f, browser) => {
    let seq = 0; const opened = [];
    ghosts.of = () => ({ open: () => {
      const g = { id: ++seq, isGhost: true, at: 'about:blank', moves: 0, url: () => g.at, title: () => 'Ghost', setGate() {}, close() { g.gone = true; },
        settle: async () => {}, ownerMoves: () => g.moves, frameUrls: () => [], capture: async () => image,
        navigate: async url => { g.at = url; return { ok: true, url }; },
        exec: async code => vm.runInNewContext(code, { URL, location: { href: g.at }, document: { title: 'Ghost', querySelectorAll: () => [] } }) };
      opened.push(g); return g;
    } });
    let s; const b = browser({ background: true, pageSession: () => s }); s = f.make({ tabs: b.adapter(f.m) });
    const first = await b.call('new_tab', { url: 'https://first.test/' }); await tick();
    const last = await b.call('new_tab', { url: 'https://last.test/' }); await tick();
    for (const g of opened) { g.moves++; g.at = 'https://returned.test/' + g.id; }
    await assert.rejects(s.call({ tab: last.tab }), /The page changed/);
    b.settle({ text: 'handed back' });
    assert.equal((await s.call({})).page.url, opened.at(-1).at, 'hand-back preserves the driven implicit target');
    assert.equal((await s.call({ tab: first.tab })).page.url, opened[1].at);
    assert.equal((await s.view({ tab: last.tab })).url, opened.at(-1).at);
    opened.at(-1).moves++; opened.at(-1).at = 'https://owner-change.test/';
    await b.call('navigate', { url: 'https://next.test/' });
    assert.equal(s.tabNumber(last.id), last.tab);
    assert.equal((await s.call({})).page.url, 'https://next.test/');
  });
});
for (const skill of [false, true]) for (const replaceDocument of [false, true]) {
  test(`extraction checks ownership: skill=${skill}, replacement=${replaceDocument}`, async () => {
    const f = fixture(), id = f.m.create({ url: 'https://research.test/article' }), pg = f.pages.get(id);
    let token = {}, moves = 0, extracts = 0;
    pg.document = () => token; pg.ownerMoves = () => moves;
    const exec = pg.exec;
    pg.exec = async code => {
      extracts++; const result = await exec(code);
      moves++; if (replaceDocument) token = {};
      f.rows.find(t => t.id === id).url = 'https://research.test/owner-private';
      return result;
    };
    const s = f.make(); s.registerOpened(id); await tick();
    await assert.rejects(skill ? s.readForAgent(pg, true) : s.call({}), /The page changed/, JSON.stringify({ skill, replaceDocument }));
    assert.equal(extracts, 1, 'the owner replacement is never extracted');
  });
}
test('a kept background handle uses its stable read id for browsing ownership checks', async () => {
  const f = fixture(), ghostId = -1000000001, id = f.m.create({ url: 'https://research.test/' }), pg = f.pages.get(id);
  const m = { ...f.m, list: () => ({ activeId: 1, tabs: [f.rows[0]] }), pageFor: n => n === ghostId ? pg : n === id ? null : f.m.pageFor(n),
    listAll: () => ({ spaces: { ghosts: { tabs: [{ ...f.rows[1], id: ghostId }] } } }) };
  let moves = 0; pg.ownerMoves = () => moves; pg.isGhost = true;
  const s = f.make({ tabs: m }); s.registerOpened(ghostId); await tick();
  pg.tabId = 20; moves++;
  await assert.rejects(s.readForAgent(pg, true), /The page changed/);
});
function viewerFixture(f) {
  const pages = [], releases = [], histories = new Map(); let active;
  const fresh = () => {
    const id = f.m.create({ url: 'about:blank' }), pg = f.pages.get(id), row = f.rows.find(t => t.id === id), history = [];
    pg.isGhost = true; pg.isViewer = true; pg.document = () => row.url;
    pg.navigate = url => new Promise(resolve => {
      const commit = () => { row.url = url; history.push(url); resolve({ ok: true, url }); };
      if (url.endsWith('/one') || url.endsWith('/four')) releases.push(commit); else commit();
    });
    histories.set(pg, history); pages.push(pg); active = pg; return pg;
  };
  return { pages, releases, histories, api: { first: () => active || fresh(), open: (url, force) => !force && active && (active.url() === 'about:blank' || active.url() === url) ? active : fresh(), driving() {}, end() {}, pages: () => pages } };
}
test('viewer new_tab and open_tab wait for their pages before the turn can finish', async () => {
  await browserFixture(async (f, browser) => {
    const v = viewerFixture(f), b = browser({ viewer: v.api });
    let returned = false;
    const opening = b.call('new_tab', { url: 'https://viewer.test/one' }).then(r => { returned = true; return r; });
    await tick(); assert.equal(returned, false, 'new_tab must wait for the viewer load');
    v.releases.shift()(); const first = await opening;
    returned = false;
    const last = b.call('open_tab', { url: 'https://viewer.test/four' }).then(r => { returned = true; return r; });
    await tick(); assert.equal(returned, false, 'the final open_tab must wait too');
    v.releases.shift()(); const second = await last;
    assert.notEqual(first.id, second.id, JSON.stringify({ first, second, pages: v.pages.map(p => p.url()) }));
    await b.close();
    assert.deepEqual(v.pages.map(p => p.url()), ['https://viewer.test/one', 'https://viewer.test/four']);
  });
});
test('viewer navigation retains the completed new_tab load in history', async () => {
  await browserFixture(async (f, browser) => {
    const v = viewerFixture(f), b = browser({ viewer: v.api });
    const opening = b.call('new_tab', { url: 'https://viewer.test/one' }); await tick();
    v.releases.shift()(); await opening;
    await b.call('navigate', { url: 'https://viewer.test/two' });
    assert.deepEqual(v.histories.get(v.pages[0]), ['https://viewer.test/one', 'https://viewer.test/two']);
  });
});
test('ending a browser turn cancels its pending research settle', async () => {
  await browserFixture(async (f, browser) => {
    let s; const b = browser({ pageSession: () => s }); s = f.make();
    const create = f.m.create, waits = [];
    f.m.create = input => {
      const id = create(input), pg = f.pages.get(id), wc = contents();
      pg.settle = options => { const wait = D.settle(wc, 8000, options); waits.push({ wait, wc }); return wait; };
      return id;
    };
    await b.call('new_tab', { url: 'https://research.test/' }); await tick();
    await b.close();
    const results = await Promise.allSettled(waits.map(({ wait }) => wait));
    assert(results.some(r => r.status === 'rejected' && /stopped/.test(r.reason.message)), 'the live settle ends on close');
    for (const { wc } of waits) assert.equal(wc.stops, 0);
  });
});
test('a blank research tab pins its first committed task navigation before stopping hung resources', async () => {
  const wc = contents(); wc.at = 'about:blank';
  const waiting = D.settle(wc, 80, { valid: () => true });
  wc.emit('did-start-navigation', { isMainFrame: true }); wc.at = 'https://research.test/'; wc.emit('did-navigate');
  await waiting; assert.equal(wc.stops, 1);
});
