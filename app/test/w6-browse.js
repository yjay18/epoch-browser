// Plain Node only: synthetic contents, injectable protocol handlers and disposable profile folders.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), { EventEmitter } = require('node:events');
const D = require('../page-document'), apps = require('../external-apps');
function contents(url = 'https://store.test/mac') {
  const wc = new EventEmitter(); wc.url = url; wc.loading = false; wc.dead = false;
  Object.assign(wc, { getURL: () => wc.url, isDestroyed: () => wc.dead, isLoading: () => wc.loading,
    commit(url = wc.url) { wc.url = url; wc.emit('did-navigate', {}, url); }, inPage(url) { wc.url = url; wc.emit('did-navigate-in-page', {}, url, true); } });
  D.track(wc); return wc;
}
async function promptOrdering() {
  const ids = {}, reads = [], events = {}, keys = {};
  const el = () => ({ append() {}, before() {}, addEventListener() {}, setAttribute() {},
    set id(id) { ids[id] = this; }, classList: { contains: () => false } });
  const document = { head: el(), body: el(), createElement: el, getElementById: el,
    addEventListener(type, cb) { keys[type] = cb; } };
  const replies = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shell/external-apps.js'), 'utf8'), {
    URLSearchParams, location: { search: '' }, window: { addEventListener() {} }, document, syncOverlay() {},
    epoch: { on: (id, cb) => { events[id] = cb; } }, epochExternalApps: {
      state: () => new Promise(resolve => reads.push(resolve)),
      reply: async (token, yes) => { replies.push([token, yes]); return { ok: true }; }
    }
  });
  const send = events['external-apps:update'], update = events['tabs:update'], chip = ids.externalAppChip;
  const offer = token => ({ token, mode: 'chip', host: 'store.test', name: 'Test ' + token });
  const release = async r => { reads.shift()({ ok: true, ...r }); await new Promise(setImmediate); };
  send(offer('a')); await release({ closed: true });
  assert(!chip.hidden, 'late startup state cannot hide the first chip');
  update(); send(offer('b')); await release({ closed: true });
  assert(!chip.hidden && chip.title.endsWith('Test b'), 'an old read cannot close a new offer');
  update(); send({ closed: true }); await release(offer('b'));
  assert(chip.hidden, 'an old read cannot resurrect a dismissal');
  send(offer('c'));
  const escape = { key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} };
  document.activeElement = el(); keys.keydown(escape);
  assert.deepEqual(replies, [], 'a chip does not take Escape away from an editor');
  document.activeElement = document.body; chip.checkVisibility = () => false; keys.keydown(escape);
  assert.deepEqual(replies, [], 'a chip hidden during an agent turn cannot take Escape');
  document.activeElement = chip; keys.keydown(escape);
  assert.deepEqual(replies, [['c', false]]);
}
async function run() {
  await promptOrdering();
  const wc = contents(), initial = D.snapshot(wc);
  for (const url of ['https://store.test/mac?ref=one', 'https://store.test/shop/mac#trade-in']) { wc.inPage(url); assert(D.current(wc, initial)); }
  assert.equal(D.track(wc).token.id, 0); wc.commit(); assert.equal(D.track(wc).token.id, 1); assert(!D.current(wc, initial), 'same URL reload is a new document');
  assert(!D.same(D.snapshot(wc), { ...D.snapshot(wc), url: 'https://other.test/' }));
  assert(!D.same({ document: { id: 1 }, url: wc.url }, D.snapshot(wc)), 'different contents cannot reuse an id');
  const pg = { url: () => wc.url, document: () => D.track(wc).token }; let reads = 0;
  assert.equal(await D.read(pg, async () => { if (++reads === 1) { wc.commit('https://store.test/second'); throw Error('context destroyed'); } return 'second page'; }), 'second page'); assert.equal(reads, 2);
  let navigating = false, interrupted = 0;
  const redirecting = { ...pg, navigating: () => navigating, settle: async () => { if (navigating) { wc.commit('https://store.test/after-redirect'); navigating = false; } } };
  assert.equal(await D.read(redirecting, async () => { if (++interrupted === 1) { navigating = true; throw Error('Execution context was destroyed'); } return wc.url; }), 'https://store.test/after-redirect'); assert.equal(interrupted, 2);
  for (const [isMainFrame, isSameDocument] of [[true, true], [false, false]]) { wc.emit('did-start-navigation', { isMainFrame, isSameDocument }); assert(!D.navigating(wc), 'History API and frame loads keep the document'); }
  wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); assert(D.navigating(wc)); wc.emit('did-stop-loading'); assert(!D.navigating(wc), 'an app link or download stops without replacing the document');
  let started = 0; const leaving = { ...pg, navigating: () => D.navigating(wc), settle: async () => { if (D.navigating(wc)) wc.commit('https://store.test/replaced'); } };
  assert.equal(await D.read(leaving, async () => { if (++started === 1) wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); return wc.url; }), 'https://store.test/replaced', 'a load that starts during a read is read once it commits'); assert.equal(started, 2);
  reads = 0; await assert.rejects(D.read(pg, async () => { reads++; wc.commit(); }), e => e.message === D.RELOADING); assert.equal(reads, 3);
  wc.loading = true; const load = D.settle(wc); setTimeout(() => { wc.commit('https://store.test/final'); wc.loading = false; wc.emit('did-stop-loading'); }, 30); await load;
  wc.loading = true; await D.settle(wc, 60); wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  await assert.rejects(D.settle(wc, 60), e => e.message === D.RELOADING, 'a document still being replaced is not read'); wc.loading = false; wc.emit('did-stop-loading');
  const { session, guardedRead, refusal } = require('../page-context');
  let extracts = 0, marked;
  wc.inPage('https://store.test/mac');
  const page = { ...pg, title: () => 'Store', frameUrls: () => [], exec: async code => { extracts++; wc.inPage('https://store.test/shop/mac?tracking=2#details'); return vm.runInNewContext(code, { URL, location: { href: wc.url }, document: { title: 'Store', querySelectorAll: () => [] } }); } };
  const tabs = { list: () => ({ activeId: 1, tabs: [{ id: 1, url: wc.url, title: 'Store' }] }), activeId: () => 1, pageFor: () => page };
  const reader = () => session({ tabs, enabled: () => true, maxReads: 5, onRead: p => { marked = p; }, readSource: '({url:location.href,title:document.title,text:"Mac trade in"})' });
  const stale = { activeId: 1, tabs: [D.stamp({ id: 1, url: wc.url, title: 'Store' }, wc)] }; wc.commit('https://other.test/');
  await assert.rejects(session({ tabs, state: stale, enabled: () => true, maxReads: 5, onRead() {}, readSource: '{}' }).call(), /The page changed/, 'another site in the asked-about tab needs a new question');
  assert(!JSON.stringify(stale).includes('document'), 'document tokens never serialize');
  wc.commit('https://store.test/mac'); const result = await reader().call(); assert.equal(extracts, 1); assert.equal(result.page.url, 'https://store.test/shop/mac'); assert.equal(marked.url, wc.url);
  const redirected = { activeId: 1, tabs: [D.stamp({ id: 1, url: wc.url, title: 'Store' }, wc)] }; wc.commit('https://store.test/second');
  assert.equal((await session({ tabs, state: redirected, enabled: () => true, maxReads: 5, onRead() {}, readSource: '({url:location.href,title:document.title,text:"Second"})' }).call()).page.text, 'Second', 'a same-site redirect after the question is read');
  const routed = { ...page, frameUrls: () => [wc.url], settle: async () => wc.inPage('https://store.test/login') }; // framesInSubtree lists the page itself
  await assert.rejects(session({ tabs: { ...tabs, pageFor: () => routed }, enabled: () => true, maxReads: 5, onRead() {}, readSource: '{}' }).call(), /^Error: Sign-in, account/, 'a route that becomes /login before extraction keeps its own refusal');
  const read = () => ({ text: 'private trap', url: wc.url });
  wc.inPage('https://store.test/login');
  const refused = vm.runInNewContext(`(${guardedRead})('https://store.test/mac',[],(${refusal}),false,read)`, { URL, location: { href: wc.url }, document: { title: 'Store' }, read }); assert(!refused.ok); assert.match(refused.message, /Sign-in/);
  for (const url of ['slack://open?team=T1', 'magnet:?xt=urn:btih:123', 'zoommtg://zoom.us/join', 'mailto:owner@example.test', 'tel:+123', 'spotify:track:123', 'vscode://file/x', 'epoch-test-app://x']) assert(apps.classify(url), url);
  for (const url of ['javascript:alert(1)', 'vbscript:x', 'data:text/plain,x', 'blob:https://a.test/x', 'file:///tmp/x', 'about:blank', 'chrome://x', 'chrome-extension://x', 'devtools://x', 'view-source:https://x', 'filesystem:x', 'epoch://settings', 'ws://x', 'wss://x', 'x-apple.systempreferences:x', 'http://x', 'https://x', 'slack://', 'slack://user:password@host', 'slack:%zz', 'slack:x\n', 'no scheme', 'slack:' + 'x'.repeat(2043)]) assert.equal(apps.classify(url), null, url.slice(0, 80));
  const symbols = require('../pages/panel-presets'); symbols.addMasks(require('../data/external-app-symbols.json')); assert(symbols.symbol('external-app').includes('<circle'));
  const base = { foreground: true, gestureAt: 1000, now: 1000 };
  assert.equal(apps.decision(base), 'sheet'); assert.equal(apps.decision({ ...base, now: 6001 }), 'chip'); assert.equal(apps.decision({ ...base, gestureAt: 0 }), 'chip');
  assert.equal(apps.decision({ ...base, remembered: true }), 'open'); assert.equal(apps.decision({ ...base, remembered: true, private: true }), 'sheet');
  for (const flag of ['agent', 'internal']) assert.equal(apps.decision({ ...base, [flag]: true, remembered: true }), 'owner');
  for (const flags of [{ foreground: false }, { launched: true }]) assert.equal(apps.decision({ ...base, ...flags }), 'ignore');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w6-')), handlers = {}, calls = [], P = { dir, incognito: false };
  const t = { id: 1, view: { webContents: wc }, gestureAt: Date.now(), gate: null }; let active = 1;
  const W = { profile: P, win: { isDestroyed: () => false, isFocused: () => false }, tabs: { activeId: () => active, wcOf: () => wc }, shellView: { webContents: { isDestroyed: () => false, send() {} } } };
  const meta = { W, profile: P };
  apps.register({ isTest: true, handle(ch, fn, from = 'shell') { handlers[ch] = { fn, from }; } });
  apps._setDeps({ name: () => 'Test app', open: async (...args) => { calls.push(args); } });
  const call = (ch, p = {}, m = meta) => handlers['external-apps:' + ch].fn(p, m);
  const reply = (open, remember = false, token = apps.state(W).token) => call('reply', { token, open, remember });
  try {
    assert.equal(handlers['external-apps:list'].from, 'settings'); assert.equal(handlers['external-apps:reply'].from, 'shell');
    wc.commit('https://store.test/mac'); assert.equal((await apps.request(W, t, 'epoch-test-app://x')).mode, 'sheet'); assert.equal(calls.length, 0);
    assert.equal((await call('reply', { token: apps.state(W).token, open: true, remember: false, url: 'slack://injected' })).error, 'bad-input');
    await reply(true, true); assert.equal(calls.length, 1); assert.deepEqual(calls[0], ['epoch-test-app://x', { activate: true }]);
    assert.equal((await apps.request(W, t, 'epoch-test-app://x')).error, 'already-offered');
    assert.equal(call('list').items.length, 1); assert(fs.existsSync(path.join(dir, 'external-apps.json')));
    apps._drop(P); assert.equal(call('list').items.length, 1, 'remembered allow reloads from its injected profile');
    wc.commit(); t.gestureAt = 0; assert((await apps.request(W, t, 'epoch-test-app://x')).ok); assert.equal(calls.length, 2, 'remembered opens once after a new document');
    const disk = require('../store'), write = disk.writePrivate;
    try {
      disk.writePrivate = () => false;
      assert.equal(call('remove', { origin: 'https://store.test', scheme: 'epoch-test-app' }).error, 'save');
      assert(call('list').items[0].pendingRemoval);
      wc.commit();
      assert.equal((await apps.request(W, t, 'epoch-test-app://x')).mode, 'chip', 'failed removal blocks automatic opens');
      await reply(false); assert.equal(calls.length, 2);
    } finally { disk.writePrivate = write; }
    await call('remove', { origin: 'https://store.test', scheme: 'epoch-test-app' }); wc.commit();
    apps._drop(P); assert.deepEqual(call('list').items, [], 'retry removed the grant from disk');
    assert.equal((await apps.request(W, t, 'epoch-test-app://x')).mode, 'chip'); assert.equal(calls.length, 2); await reply(false);
    await new Promise(r => setTimeout(r, 5)); t.gestureAt = Date.now(); await apps.request(W, t, 'epoch-test-app://x'); const token = apps.state(W).token; wc.commit(); assert.equal((await reply(true, false, token)).error, 'expired'); assert.equal(calls.length, 2);
    await apps.request(W, t, 'epoch-test-app://x'); const now = Date.now; Date.now = () => now() + apps.TTL + 1; try { assert(apps.state(W).closed); } finally { Date.now = now; }
    wc.commit(); t.gate = () => true; assert.equal((await apps.request(W, t, 'epoch-test-app://x')).message, apps.OWNER); t.gate = null;
    active = 2; assert.equal((await apps.request(W, t, 'epoch-test-app://x')).error, 'no-page'); active = 1;
    const W2 = { profile: P, win: { isDestroyed: () => false, isFocused: () => false }, tabs: { activeId: () => 2, wcOf: () => null }, shellView: { webContents: { isDestroyed: () => false, send() {} } } };
    wc.commit(); t.gestureAt = Date.now(); await apps.request(W, t, 'epoch-test-app://x');
    const winToken = apps.state(W).token;
    assert.equal(apps.state(W2).closed, true, 'second window cannot see first window offer');
    assert.equal((await call('reply', { token: winToken, open: true, remember: false }, { W: W2, profile: P })).error, 'expired');
    assert.equal(calls.length, 2);
    active = 2; assert.equal(apps.state(W).closed, true, 'switching foreground tab expires pending offer');
    assert.equal((await reply(true, false, winToken)).error, 'expired');
    assert.equal(calls.length, 2); active = 1;
    const privateDir = path.join(dir, 'private'); W.profile = { dir: privateDir, incognito: true }; const privateMeta = { W, profile: W.profile };
    wc.commit(); await apps.request(W, t, 'epoch-test-app://x'); assert(apps.state(W).private); assert.equal((await call('reply', { token: apps.state(W).token, open: true, remember: true }, privateMeta)).error, 'bad-input'); await reply(true); assert(!fs.existsSync(privateDir)); assert.deepEqual(call('list', {}, privateMeta).items, []);
    W.profile = P; wc.commit(); apps._setDeps({ name: () => '', open: async () => assert.fail('No handler may launch') });
    assert.equal((await apps.request(W, t, 'slack://x')).mode, 'notice'); assert.equal(apps.state(W).message, 'No app opens slack: links'); assert.equal((await apps.request(W, t, 'slack://x')).error, 'already-offered'); await reply(false);
    const notices = [];
    W.shellView.webContents.send = (channel, value) => { if (channel === 'ui:echo') notices.push(value.text); };
    wc.commit(); t.gestureAt = Date.now();
    apps._setDeps({ name: () => 'Test app', open: async () => { throw Error('fixture'); } });
    await apps.request(W, t, 'epoch-test-app://x');
    assert.equal((await reply(true, true)).error, 'unavailable');
    assert.match(notices.pop(), /Could not open/);
    assert.deepEqual(call('list').items, [], 'a failed open cannot install a grant');
    wc.commit();
    let attempts = 0;
    apps._setDeps({ name: () => 'Test app', open: async () => { attempts++; } });
    await apps.request(W, t, 'epoch-test-app://x');
    try {
      disk.writePrivate = () => { throw Error('fixture'); };
      assert.equal((await reply(true, true)).remembered, false);
    } finally { disk.writePrivate = write; }
    assert.match(notices.pop(), /Opened once/);
    assert.deepEqual(call('list').items, []);
    wc.commit(); t.gestureAt = 0;
    assert.equal((await apps.request(W, t, 'epoch-test-app://x')).mode, 'chip');
    assert.equal(attempts, 1); await reply(false);
    // §447: after Cancel the page cannot ask again by itself, and the next click can
    assert.equal((await apps.request(W, t, 'epoch-test-app://x')).error, 'already-offered');
    await new Promise(r => setTimeout(r, 5)); t.gestureAt = Date.now(); assert.equal((await apps.request(W, t, 'epoch-test-app://x')).mode, 'sheet'); await reply(false);
    // a second mail link on the page opens after a fresh click, never by itself
    wc.commit(); t.gestureAt = Date.now(); await apps.request(W, t, 'epoch-test-app://one'); await reply(true); assert.equal(attempts, 2);
    assert.equal((await apps.request(W, t, 'epoch-test-app://two')).error, 'already-offered');
    await new Promise(r => setTimeout(r, 5)); t.gestureAt = Date.now(); assert.equal((await apps.request(W, t, 'epoch-test-app://two')).mode, 'sheet');
    assert.equal((await apps.request(W, t, 'epoch-test-app://three')).error, 'already-offered', 'one card per click');
    await reply(true, true); assert.equal(attempts, 3); assert.equal(call('list').items.length, 1);
    // a remembered site opens its app by itself; a frame of another site in it asks
    const own = { origin: 'https://store.test' }, ad = { origin: 'https://ad.test' };
    wc.commit(); t.gestureAt = Date.now(); assert.equal((await apps.request(W, t, 'epoch-test-app://x', ad)).mode, 'sheet'); assert.equal(attempts, 3); await reply(false);
    wc.commit(); assert((await apps.request(W, t, 'epoch-test-app://x', own)).ok); assert.equal(attempts, 4);
    wc.mainFrame = { framesInSubtree: [own, ad] }; t.gestureAt = 0;
    wc.commit(); assert.equal((await apps.request(W, t, 'epoch-test-app://x')).mode, 'chip', 'window.open without a click, beside another site\'s frame'); await reply(false);
    delete wc.mainFrame; await call('remove', { origin: 'https://store.test', scheme: 'epoch-test-app' });
    const shell = {}, fakeCalls = require('../external-apps-test').install(shell); await shell.openExternal('slack://x'); shell.showItemInFolder('/synthetic'); assert.equal(fakeCalls.length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('w6-browse self-check ok · document identity, retries, current-route refusals and owner-only app consent');
}
run().catch(e => { console.error(e); process.exitCode = 1; });
