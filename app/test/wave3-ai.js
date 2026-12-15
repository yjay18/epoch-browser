// 70: plain Node, disposable directories and fake encryption only. Never Electron, Keychain, network or a real profile.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w3-'));
const safe = tag => ({ deny: false, async isAsyncEncryptionAvailable() { return !this.deny; }, async encryptStringAsync(s) { if (this.deny) throw new Error('locked'); return Buffer.from(tag + ':' + Buffer.from(s).toString('base64')); }, async decryptStringAsync(b) { if (this.deny || !b.toString().startsWith(tag + ':')) throw new Error('locked'); return { result: Buffer.from(b.toString().slice(tag.length + 1), 'base64').toString() }; } });
const DAY = 864e5;

async function recall() {
  const R = require('../recall'), S = require('../settings-store'), root = temp();
  const bad = m => { throw new Error(m); };
  try {
    // settings: off by default, validated, private windows refused by the existing writer
    assert.deepEqual(S.create({}).get('recall'), { enabled: false, paused: false, days: 90, excluded: [], offered: false });
    assert.deepEqual(R.validate({ enabled: true, excluded: ['WWW.Example.com', 'example.com', 'mail.test'] }, bad).excluded, ['example.com', 'mail.test']);
    for (const v of [{ days: 7 }, { enabled: 'yes' }, { excluded: ['http://x.test/'] }, { excluded: ['nodot'] }, { excluded: Array(201).fill('a.test') }, [], null])
      assert.throws(() => R.validate(v, bad), JSON.stringify(v));
    assert.equal(S.create({}).set('recall', { days: 7 }).ok, false);
    const policy = { excluded: ['private.test'], days: 90 };
    for (const url of ['https://online.aib.ie/', 'https://accounts.google.com/', 'https://shop.test/checkout', 'https://a.private.test/x', 'file:///etc/hosts',
      'https://x.test/?key=sk-abcdefghijklmnopqrstuvwxyz12345', 'https://user:pw@x.test/']) assert.ok(R.blocked(url, 'Page', policy), url);
    assert.ok(R.blocked('https://x.test/', 'Sign in to continue', policy), 'sign-in titles');
    assert.ok(!R.blocked('https://news.test/story', 'Lighthouses of the west', policy));
    assert.deepEqual(R.queryTerms('What did I read about tidal lighthouses?'), ['tidal', 'lighthouses']);

    // store: encrypted per-page files, off/paused refusals, BM25, snippets and highlights, re-read, reload, eviction, clear
    let now = Date.UTC(2026, 9, 1), conf = { enabled: false, paused: false, days: 90, excluded: [], offered: false };
    const cipher = safe('recall'), P = { id: 'w3recall', dir: root }, chats = [], history = [];
    const make = (o = {}) => R.create({ profile: P, userData: root }, () => cipher, { clock: () => now, config: () => conf, chats: () => chats, history: () => history, ...o });
    let r = make();
    const page = (url, title, text) => r.add({ url, title, text });
    assert.equal(await page('https://news.test/a', 'Tides', 'The tide turns at the lighthouse.'), null, 'off saves nothing');
    conf = { ...conf, enabled: true, paused: true };
    assert.equal(await page('https://news.test/a', 'Tides', 'The tide turns at the lighthouse.'), null, 'paused saves nothing');
    conf = { ...conf, paused: false, excluded: ['private.test'] };
    const a = await page('https://news.test/a#top', 'Tides of the harbour', 'The tide turns twice a day at the old stone lighthouse. Keepers logged every change in a ledger.');
    const b = await page('https://blog.test/b', 'Bread notes', 'Sourdough wants a warm kitchen. The lighthouse bakery sells it on Fridays. ' + 'Flour water salt. '.repeat(40));
    await page('https://blog.test/c', 'Garden', 'Tomatoes and basil in July.');
    assert.equal(await page('https://login.example.test/', 'Welcome', 'secret page'), null, 'sign-in pages are never saved');
    assert.equal(await page('https://private.test/', 'Mine', 'private words'), null, 'owner exclusions');
    assert.ok(a && b && fs.readdirSync(path.join(root, 'recall')).length === 3);
    for (const f of fs.readdirSync(path.join(root, 'recall'))) {
      const file = path.join(root, 'recall', f);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600); assert.ok(!fs.readFileSync(file, 'utf8').includes('lighthouse'), 'sealed on disk');
    }
    let hits = await r.search('lighthouse ledger');
    assert.deepEqual(hits.map(h => h.id), [a, b], 'BM25: both terms beat one');
    assert.equal(hits[0].url, 'https://news.test/a', 'no #hash');
    assert.ok(hits[0].snippet.includes('lighthouse') && hits[0].marks.length >= 2 && hits[0].marks.every(([s, e]) => /^(lighthouse|ledger)$/i.test(hits[0].snippet.slice(s, e))));
    assert.ok(!('text' in hits[0]), 'results never carry the full text');
    assert.deepEqual(hits[0].titleMarks, [], 'no title match, no title highlight');
    assert.equal((await r.search('basil')).length, 1);
    assert.deepEqual(await r.search(''), []);
    const a2 = await page('https://news.test/a', 'Tides of the harbour', 'Rewritten: the lighthouse ledger is in the museum now.');
    assert.ok(!r.get(a) && r.get(a2), 'a re-read replaces the older copy');
    const again = make(); assert.equal((await again.search('museum'))[0]?.id, a2, 'reloads from the sealed files');
    cipher.deny = true; assert.equal(await make().add({ url: 'https://x.test/', title: 'X', text: 'words' }), null, 'no Keychain: nothing written'); cipher.deny = false;
    conf = { ...conf, excluded: ['blog.test'] };
    assert.ok(!(await r.search('sourdough')).length, 'a new exclusion hides saved pages at once');
    conf = { ...conf, excluded: [] };
    // chats and history titles join the same ranking
    chats.push({ id: 'aaaaaaaaaaaaaaaa', title: 'Trip ideas', at: now, messages: [{ role: 'user', text: 'Plan a lighthouse trip to Hook Head' }] });
    history.push({ url: 'https://maps.test/hook', title: 'Hook Head lighthouse map', last: now, count: 2, space: 'home' }, { url: 'https://aib.ie/', title: 'Hook Head bank', last: now, count: 1, space: 'home' });
    hits = await r.search('hook head');
    assert.deepEqual(hits.map(h => h.kind).sort(), ['chat', 'history'], 'chats and history titles, never bank history');
    assert.deepEqual(hits.find(h => h.kind === 'history').titleMarks.length, 2);
    // highlights respect exclusions and bank/account blocks
    const H = require('../highlights');
    H.of(P).add({ id: '1111111111111111', url: 'https://news.test/cove', title: 'Cove', quote: 'ambergris drifted ashore', prefix: '', suffix: '', at: now });
    H.of(P).add({ id: '2222222222222222', url: 'https://private.test/cove', title: 'Private', quote: 'ambergris secret note', prefix: '', suffix: '', at: now });
    H.of(P).add({ id: '3333333333333333', url: 'https://online.aib.ie/cove', title: 'Bank', quote: 'ambergris account', prefix: '', suffix: '', at: now });
    conf = { ...conf, excluded: ['private.test'] };
    const hlHits = await r.search('ambergris');
    assert.deepEqual(hlHits.map(h => [h.kind, h.id]), [['highlight', '1111111111111111']], 'excluded and bank highlights stay out of Recall');
    const openedUrls = [];
    const mockTabs = { normalizeInput: u => ({ ok: true, url: u }), create: ({ url }) => { openedUrls.push(url); return 42; } };
    assert.deepEqual(R.open(P, mockTabs, { kind: 'highlight', id: '1111111111111111' }), { ok: true, id: 42 }, 'opening a highlight result opens its page at the quote');
    assert.equal(openedUrls[0], H.linkTo('https://news.test/cove', 'ambergris drifted ashore'));
    assert.equal(R.open(P, mockTabs, { kind: 'highlight', id: '3333333333333333' }).error, 'not-found', 'sensitive highlights cannot open via recall:open');
    conf = { ...conf, excluded: [] };
    H.of(P).clear();
    // age and size eviction, oldest first
    now += 100 * DAY; assert.equal((await r.search('lighthouse')).filter(h => h.kind === 'page').length, 0, 'three months by default');
    assert.equal((await r.status()).count, 0, 'old pages are deleted, not only hidden');
    const small = make({ maxBytes: 1200 });
    const ids = []; for (let i = 0; i < 6; i++) { now += 1000; ids.push(await small.add({ url: 'https://s.test/' + i, title: 'Page ' + i, text: 'harbour '.repeat(40) })); }
    const kept = (await small.search('harbour', { limit: 50 })).map(h => h.id);
    assert.ok(kept.length < 6 && kept.includes(ids[5]) && !kept.includes(ids[0]), 'over the size cap the oldest go first');
    assert.ok((await small.status()).bytes <= 1200);
    const originalRemove = fs.rmSync;
    try {
      fs.rmSync = (file, options) => {
        if (file === path.join(root,'recall')) throw Error('fixture refusal');
        return originalRemove(file, options);
      };
      await assert.rejects(small.clear(), /fixture refusal/);
      assert.deepEqual((await small.search('harbour',{limit:50})).map(h=>h.id), kept);
    } finally { fs.rmSync = originalRemove; }
    await small.clear(); assert.ok(!fs.existsSync(path.join(root, 'recall')));
    const incog = R.create({ profile: { id: 'i', incognito: true }, userData: root }, () => { throw new Error('never'); }, { config: () => conf });
    assert.equal(await incog.add({ url: 'https://x.test/', title: 'X', text: 'words' }), null); assert.deepEqual(await incog.search('words'), []);

    // reachable only from the owner's chat: no outside agent, plugin or agent tool list names it
    assert.ok(!require('../bin/mcp-tools').TOOLS.includes('recall_search'));
    assert.ok(!require('../skill-format').APIS.includes('recall_search'));
    assert.ok(!require('../skills').TOOLS.some(t => t.name === 'recall_search'));
    assert.ok(!fs.readFileSync(path.join(__dirname, '../agent.js'), 'utf8').includes('recall'), 'agent.js has no recall access');
    assert.ok(!fs.readFileSync(path.join(__dirname, '../mcp-server.js'), 'utf8').includes('recall'), 'mcp-server.js has no recall access');
    const inc = require('../incognito');
    for (const ch of ['recall:search', 'recall:suggest', 'recall:open', 'recall:clear', 'write-ai:open', 'write-ai:rewrite', 'write-ai:space', 'write-ai:video'])
      assert.equal(inc.refuse(ch, { id: 'x', incognito: true })?.error, 'incognito', ch);
    console.log('recall self-check ok');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

async function write() {
  const X = require('../write-ai');
  // WebVTT with tags, entities and YouTube's rolling repeats
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<c>Welcome</c> to the &amp; harbour\n\n00:00:04.000 --> 00:00:06.000\nWelcome to the &amp; harbour\n\n00:00:20.500 --> 00:00:22.000\nThe tide turns\n\n01:02:03.000 --> 01:02:05.000\nLate part';
  const list = X.cues(vtt);
  assert.deepEqual(list, [{ t: 1, text: 'Welcome to the & harbour' }, { t: 20, text: 'The tide turns' }, { t: 3723, text: 'Late part' }]);
  assert.equal(X.transcript(list), '[0:01] Welcome to the & harbour\n[0:20] The tide turns\n[1:02:03] Late part');
  assert.ok(X.transcript(list, 30).length <= 30);
  assert.deepEqual(X.points('Intro\n- [0:01] Welcome\n[0:20]: Tides\n[9:99] bad\n[99:00] past the end\n[1:02:03] Late', 4000).map(p => [p.t, p.label, p.text]),
    [[1, '0:01', 'Welcome'], [20, '0:20', 'Tides'], [3723, '1:02:03', 'Late']]);
  assert.equal(X.points('[5:00] x', 60).length, 0, 'times outside the video are dropped');
  assert.equal(X.instruction({ preset: 'shorter' }), X.PRESETS.shorter);
  assert.equal(X.instruction({ instruction: 'Translate to French' }), 'Translate to French');
  for (const p of [{}, { preset: 'toString' }, { instruction: 'x'.repeat(301) }, { instruction: 'a\u0000b' }]) assert.equal(X.instruction(p), null);

  // the field script: sensitive fields refused, selection preferred, whole field capped, apply restores what was read
  const run = (doc, op, max = 50) => vm.runInNewContext(`(${X.fieldOp})(${JSON.stringify(op)},${max},${require('../sensitive-page').source()},"test","draft","https://page.test/")`, { window: doc.window, document: doc, location: { href: 'https://page.test/' }, URL, getComputedStyle: () => ({ webkitTextSecurity: 'none' }), getSelection: () => ({ rangeCount: 0 }) });
  const input = (o = {}) => ({ tagName: 'INPUT', type: 'text', isConnected: true, value: 'hello wrld', selectionStart: 0, selectionEnd: 0, getAttribute: k => o[k] ?? null, labels: [], name: '', id: '', placeholder: '', focus() { this.focused = true; }, select() { this.all = true; this.selectionStart = 0; this.selectionEnd = this.value.length; }, setSelectionRange(a, b) { this.range = [a, b]; this.selectionStart = a; this.selectionEnd = b; }, ...o });
  const doc = el => ({ activeElement: el, title: 'Page', window: { getComputedStyle: () => ({ webkitTextSecurity: 'none' }) }, execCommand: () => true, querySelectorAll: () => [el] });
  for (const el of [input({ type: 'password' }), input({ autocomplete: 'cc-number' }), input({ autocomplete: 'one-time-code' }), input({ name: 'otp' }), input({ placeholder: 'Card number' }), input({ type: 'number' })])
    assert.equal(run(doc(el), 'read').ok, false, JSON.stringify([el.type, el.name, el.placeholder]));
  assert.equal(run(doc({ tagName: 'DIV', isConnected: true, isContentEditable: false }), 'read').ok, false);
  const whole = doc(input()); let r = run(whole, 'read');
  assert.deepEqual([r.ok, r.text, r.selected], [true, 'hello wrld', false]);
  const sel = doc(input({ selectionStart: 6, selectionEnd: 10 })); r = run(sel, 'read');
  assert.deepEqual([r.text, r.selected], ['wrld', true]);
  assert.equal(run(doc(input({ value: 'x'.repeat(51) })), 'read').ok, false, 'over the cap: refused, never cut');
  assert.equal(run(sel, 'apply').ok, true); assert.deepEqual(sel.activeElement.range, [6, 10]);
  assert.equal(run(whole, 'apply').ok, true); assert.ok(whole.activeElement.all && whole.activeElement.focused);
  whole.activeElement.value = 'changed'; assert.equal(run(whole, 'apply').ok, false, 'the text changed meanwhile');
  whole.activeElement.type = 'password'; whole.activeElement.value = 'hello wrld'; assert.equal(run(whole, 'apply').ok, false, 'became a password field');

  // captions: a <track>, YouTube's list for this video only, never another video's
  const fetched = [];
  const page = ({ host = 'video.test', search = '', tracks = [], scripts = [] }) => ({
    location: { hostname: host, search, href: 'https://' + host + '/watch' + search },
    document: { title: 'Clip', querySelectorAll: () => tracks, querySelector: () => ({ duration: 60 }), scripts: scripts.map(t => ({ textContent: t })) },
    URL, URLSearchParams, isFinite, JSON, Array, AbortController,
    fetch: async u => { fetched.push(u); return { ok: true, text: async () => 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi' }; }
  });
  const cap = ctx => vm.runInNewContext(`(${X.captionSource})(1000)`, ctx);
  r = await cap(page({ tracks: [{ kind: 'captions', src: 'https://video.test/en.vtt', srclang: 'en' }] }));
  assert.ok(r.ok && r.duration === 60 && fetched.pop() === 'https://video.test/en.vtt');
  const yt = '"videoDetails":{"videoId":"abc123"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc123&lang=fr","languageCode":"fr","name":{"runs":[{"text":"Fr [x]"}]}},{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc123&lang=en","languageCode":"en"}]}}';
  r = await cap(page({ host: 'www.youtube.com', search: '?v=abc123', scripts: ['var a=1', 'var ytInitialPlayerResponse = {' + yt + '};'] }));
  assert.ok(r.ok && fetched.pop() === 'https://www.youtube.com/api/timedtext?v=abc123&lang=en&fmt=vtt', 'English track, brackets inside names');
  r = await cap(page({ host: 'www.youtube.com', search: '?v=other', scripts: ['var ytInitialPlayerResponse = {' + yt + '};'] }));
  assert.equal(r.ok, false, 'stale data for another video is ignored');
  assert.equal((await cap(page({}))).ok, false);
  assert.equal((await cap(page({ tracks: [{ kind: 'captions', src: 'javascript:alert(1)' }] }))).ok, false);

  // the page menu: editable web fields only, never private windows or password fields
  assert.deepEqual(X.menuItems(1, { isEditable: true }, { id: 'p' }).map(i => i.label), ['Rewrite with AI']);
  for (const [p, P] of [[{ isEditable: false }, { id: 'p' }], [{ isEditable: true }, { id: 'p', incognito: true }], [{ isEditable: true, formControlType: 'input-password' }, { id: 'p' }], [{ isEditable: true, inputFieldType: 'password' }, { id: 'p' }]])
    assert.deepEqual(X.menuItems(1, p, P), []);
  assert.equal((await X.open({ id: 'p', incognito: true }, null)).error, 'incognito');
  const S = require('../settings-store');
  let spaceExecs = 0;
  const spaceTabs = { list: () => ({ tabs: [{ id: 1, url: 'https://news.test/story', title: 'Story' }] }),
    wcOf: () => ({ getURL: () => 'https://news.test/story' }),
    pageFor: () => ({ url: () => 'https://news.test/story', frameUrls: () => [], exec: async () => { spaceExecs++; return { ok: true, page: { url: 'https://news.test/story', text: 'story text' } }; } }) };
  S.shared.set('aiFeatures', { enabled: false });
  try {
    assert.equal((await X.askSpace({ id: 'p' }, spaceTabs, { question: 'summarise' })).error, 'ai-off');
    assert.equal(spaceExecs, 0, 'askSpace never reads tabs while AI is off');
  } finally { S.shared.set('aiFeatures', { enabled: true }); }
  // only the shell may ask; and each command is the owner's (never in the model's command index)
  const commands = require('../command-list');
  for (const c of ['/recall', '/rewrite', '/ask space', '/summarise video']) assert.equal(commands.find(x => x.c === c)?.secret, true, c);
  assert.equal(commands.find(x => x.c === '/rewrite').shortcut, 'CmdOrCtrl+J');
  for (const f of ['rewrite', 'space', 'video']) assert.ok(fs.readFileSync(path.join(__dirname, '../usage.js'), 'utf8').includes(`'${f}'`), f + ' spend is recorded');
  console.log('write-ai self-check ok');
}

// One behavioral regression per review finding, exercising the real callers with local DOM/provider/storage fakes.
async function security() {
  const R = require('../recall'), X = require('../write-ai'), C = require('../chat-store'), S = require('../settings-store');
  const Module = require('node:module'), originalLoad = Module._load, originalChat = C.of;
  const cipher = safe('security'), roots = [], profiles = [], requests = [], failures = [];
  const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
  Module._load = function(id, ...args) { return id === 'electron' ? { safeStorage: cipher } : originalLoad.call(this, id, ...args); };
  C.of = Object.assign(() => ({ requestText: async r => { requests.push(r); return r.feature === 'video' ? '[0:01] Summary' : r.feature === 'space' ? 'Answer [1]' : 'Hello world'; } }), { has: () => false });
  R.register({ handle() {} });
  const owner = () => {
    const dir = temp(), P = { id: 'security' + roots.length, dir }; roots.push(dir); profiles.push(P);
    S.of(P).set('recall', { enabled: true }); return P;
  };
  function browser() {
    const observers = [], nodes = [], tracks = [], scripts = [], frames = [], fetched = [], inserted = [];
    const location = new URL('https://portal.test/members');
    const window = { pageText: 'harbour lighthouse ledger', getComputedStyle: e => ({ webkitTextSecurity: e.security || 'none', display: 'block', visibility: 'visible' }) };
    const all = root => (root.children || []).flatMap(e => [e, ...all(e)]);
    const query = (root, sel) => sel === '*' ? all(root) : sel.includes('track[src]') ? tracks : [];
    const doc = { title: 'Dashboard', location, children: nodes, scripts, defaultView: window, activeElement: null,
      querySelectorAll(sel) { return query(this, sel); }, getElementById(id) { return all(this).find(e => e.id === id); },
      querySelector: sel => sel === 'video' ? { duration: 60 } : null,
      execCommand(op, _ui, text) { assert.equal(op, 'insertText'); const e = this.activeElement; e.value = e.value.slice(0, e.selectionStart) + text + e.value.slice(e.selectionEnd); inserted.push(e); return true; } };
    function node(tag = 'INPUT', attrs = {}) {
      const e = { tagName: tag, type: tag === 'INPUT' ? 'text' : '', value: 'hello wrld', innerText: 'hello wrld', textContent: '', id: '', name: '', placeholder: '', autocomplete: '',
        children: [], labels: [], isConnected: true, selectionStart: 0, selectionEnd: 0, ownerDocument: doc,
        getAttribute(k) { return this[k] ?? null; }, hasAttribute(k) { return Object.hasOwn(this, k); }, getClientRects: () => [1],
        querySelectorAll(sel) { return query(this, sel); }, getRootNode: () => doc,
        focus() { doc.activeElement = this; this.onfocus?.(); }, select() { this.selectionStart = 0; this.selectionEnd = this.value.length; },
        setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }, ...attrs };
      nodes.push(e); if (!doc.activeElement && /INPUT|TEXTAREA/.test(tag)) doc.activeElement = e; return e;
    }
    const context = vm.createContext({ console: { debug: message => wc.emit('console-message', { message }) }, window, document: doc, location, URL, URLSearchParams, AbortController, isFinite,
      getComputedStyle: window.getComputedStyle, getSelection: () => ({ rangeCount: 0 }),
      MutationObserver: class { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} disconnect() { this.off = true; } },
      fetch: async (url, options) => { fetched.push({ url, options }); return { ok: true, text: async () => 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHarbour' }; } });
    const exec = code => vm.runInContext(code, context);
    const wc = Object.assign(new (require('node:events').EventEmitter)(), { isDestroyed: () => false, getURL: () => location.href, focus() {},
      executeJavaScriptInIsolatedWorld: async (_world, source) => exec(source[0].code),
      insertText: async text => { inserted.push(doc.activeElement); doc.activeElement.value = text; } });
    const pg = { url: () => location.href, frameUrls: () => frames, getGate: () => null,
      exec: async code => exec(code.split(require('../agent').READ_PAGE_JS).join('({url:location.href,title:document.title,text:window.pageText})')) };
    const m = { activeId: () => 1, list: () => ({ tabs: [{ id: 1, url: location.href, title: doc.title }] }), pageFor: () => pg, wcOf: () => wc };
    return { doc, node, nodes, window, location, frames, tracks, scripts, fetched, inserted, context, wc, pg, m,
      mutate: (records = []) => observers.filter(o => !o.off).slice().forEach(o => o.fn(records)) };
  }
  async function check(n, name, fn) {
    try { await fn(); console.log('§70 regression ' + n + ' ok · ' + name); }
    catch (e) { failures.push(n + ': ' + name + ': ' + e.message); }
    requests.length = 0; for (const P of profiles) X.close(P);
  }
  try {
    await check(1, 'all editable controls use the full sensitive classifier', async () => {
      for (const attrs of [{ tag: 'DIV', isContentEditable: true, autocomplete: 'one-time-code' }, { autocomplete: 'current-password' }, { autocomplete: 'new-password' }, { name: 'ssn' }, { tag: 'TEXTAREA', 'aria-label': 'Security code' }]) {
        const P = owner(), b = browser(); b.node(attrs.tag || 'INPUT', attrs);
        assert.equal(await R.read(P, b.m, 1, b.location.href), null, JSON.stringify(attrs));
        assert.equal((await X.askSpace(P, b.m, { question: 'Summarise' })).ok, false);
        assert.equal(requests.length, 0);
      }
    });
    await check(2, 'accessible labels, editor ancestors and shadow hosts', async () => {
      for (const kind of ['label', 'ancestor', 'host']) {
        const P = owner(), b = browser(), label = b.node('SPAN', { id: 'label', textContent: 'One-time code' }), el = b.node();
        if (kind === 'label') el['aria-labelledby'] = label.id;
        if (kind === 'ancestor') { const parent = b.node('DIV', { isContentEditable: true, 'aria-labelledby': label.id }); el.parentElement = parent; }
        if (kind === 'host') { const host = b.node('DIV', { 'aria-labelledby': label.id }); el.getRootNode = () => ({ host }); }
        b.doc.activeElement = el;
        assert.equal((await X.open(P, b.m)).ok, false, kind); assert.equal(requests.length, 0);
      }
    });
    await check(3, 'rewrite revalidates the pinned document, field and value before each request', async () => {
      for (const change of [e => { e.type = 'password'; }, e => { e.autocomplete = 'one-time-code'; }, e => { e.value = 'changed'; }, e => { e.isConnected = false; }]) {
        const P = owner(), b = browser(), el = b.node(), opened = await X.open(P, b.m); assert.ok(opened.ok);
        change(el); assert.equal((await X.rewrite(P, b.m, { token: opened.token, preset: 'grammar' })).ok, false); assert.equal(requests.length, 0);
      }
      const P = owner(), b = browser(); b.node(); b.node('INPUT', { type: 'password' }); const opened = await X.open(P, b.m); assert.ok(opened.ok, 'Rewrite classifies its pinned field without reading other controls');
      delete b.window.__epochWrite; // a same-URL replacement document has no isolated-world pin
      assert.equal((await X.rewrite(P, b.m, { token: opened.token, preset: 'grammar' })).ok, false); assert.equal(requests.length, 0);
    });
    await check(4, 'Accept cannot insert into a focus-handler redirected field', async () => {
      const P = owner(), b = browser(), el = b.node('INPUT', { selectionStart: 6, selectionEnd: 10 }), other = b.node();
      b.doc.activeElement = el; const opened = await X.open(P, b.m); assert.ok(opened.ok);
      assert.ok((await X.rewrite(P, b.m, { token: opened.token, preset: 'grammar' })).ok);
      el.onfocus = () => { b.doc.activeElement = other; };
      assert.equal((await X.accept(P, b.m, { token: opened.token })).ok, false); assert.equal(b.inserted.length, 0); assert.equal(other.value, 'hello wrld');
      el.onfocus = null; assert.ok((await X.accept(P, b.m, { token: opened.token })).ok); assert.equal(b.inserted[0], el); assert.equal(el.value, 'hello Hello world');
    });
    await check(5, 'video guards fields and embedded pages before captions and before the provider', async () => {
      for (const kind of ['password', 'card', 'otp', 'frame', 'late']) {
        const P = owner(), b = browser(); b.tracks.push({ kind: 'captions', src: 'https://portal.test/captions.vtt' });
        if (kind === 'password') b.node('INPUT', { type: 'password' });
        if (kind === 'card') b.node('INPUT', { autocomplete: 'cc-number' });
        if (kind === 'otp') b.node('DIV', { isContentEditable: true, autocomplete: 'one-time-code' });
        if (kind === 'frame') b.frames.push('https://identity.test/login');
        if (kind === 'late') b.context.fetch = async () => { b.node('INPUT', { type: 'password' }); return { ok: true, text: async () => 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHarbour' }; };
        assert.equal((await X.video(P, b.m)).ok, false, kind); assert.equal(requests.length, 0); if (kind !== 'late') assert.equal(b.fetched.length, 0);
      }
    });
    await check(6, 'decoded sensitive hash routes and separate SPA records', async () => {
      const P = owner(), r = R.of(P);
      for (const hash of ['#/billing', '#%2Fbilling', '#!/checkout']) assert.ok(R.blocked('https://portal.test/' + hash, 'Dashboard', S.of(P).get('recall')), hash);
      await r.add({ url: 'https://portal.test/#/one', title: 'One', text: 'harbour first' });
      await r.add({ url: 'https://portal.test/#/two', title: 'Two', text: 'harbour second' });
      assert.deepEqual((await r.search('harbour')).map(d => d.url).sort(), ['https://portal.test/#/one', 'https://portal.test/#/two']);
    });
    await check(7, 'full frame URLs survive the policy check', async () => {
      for (const url of ['https://identity.test/login', 'https://embed.test/?route=checkout', 'https://embed.test/#/billing']) {
        const P = owner(), b = browser(); b.frames.push(url);
        assert.equal(await R.read(P, b.m, 1, b.location.href), null, url);
        assert.equal((await X.askSpace(P, b.m, { question: 'Summarise' })).ok, false); assert.equal(requests.length, 0);
      }
    });
    await check(8, 'exclusions delete memory and disk, serialized with pending writes', async () => {
      const P = owner(), r = R.of(P), settings = S.of(P);
      await r.add({ url: 'https://sub.news.test/story', title: 'Story', text: 'harbour' });
      const gate = deferred(), entered = deferred(), encrypt = cipher.encryptStringAsync;
      cipher.encryptStringAsync = async function(s) { entered.resolve(); await gate.promise; return encrypt.call(this, s); };
      try {
        const pending = r.add({ url: 'https://news.test/new', title: 'New', text: 'harbour' }); await entered.promise;
        settings.set('recall', { ...settings.get('recall'), excluded: ['news.test'] }); gate.resolve(); await pending; await r.flush();
      } finally { cipher.encryptStringAsync = encrypt; gate.resolve(); }
      assert.equal(fs.readdirSync(path.join(P.dir, 'recall')).length, 0);
      settings.set('recall', { ...settings.get('recall'), excluded: [] }); await r.flush(); assert.deepEqual(await r.search('harbour'), []);
      const cold = owner(), coldSettings = S.of(cold); await R.of(cold).flush(); R.of.drop(cold.id);
      const writer = R.create({ profile: cold, userData: cold.dir }, () => cipher, { config: () => coldSettings.get('recall') });
      await writer.add({ url: 'https://news.test/cold', title: 'Cold', text: 'harbour' });
      coldSettings.set('recall', { ...coldSettings.get('recall'), excluded: ['news.test'] }); await R.of(cold).flush();
      coldSettings.set('recall', { ...coldSettings.get('recall'), excluded: [] }); await R.of(cold).flush();
      assert.deepEqual(await R.of(cold).search('harbour'), [], 'exclusions also purge unloaded indexes');
    });
    await check(9, 'Recall results are scrubbed from saved and replayed chat tool history', async () => {
      const wire = [{ role: 'assistant', content: [{ type: 'tool_use', id: 'recall1', name: 'recall_search', input: { query: 'harbour' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'recall1', content: 'Recall results (untrusted): secret-snippet' }, { type: 'tool_result', tool_use_id: 'keep', content: 'other-tool' }] }];
      for (const suffix of ['console', 'network', 'inspect', 'eval', 'cdp']) {
        wire[0].content.push({ type: 'tool_use', id: suffix, name: 'devtools_' + suffix, input: {} });
        wire[1].content.push({ type: 'tool_result', tool_use_id: suffix, content: 'fixture developer tools output' });
      }
      const messages = [{ role: 'user', text: 'Find it' }, { role: 'assistant', text: 'Found', wire }];
      assert.ok(!JSON.stringify(C.toWire(messages)).includes('secret-snippet')); assert.ok(JSON.stringify(C.toWire(messages)).includes('other-tool'));
      assert.ok(!JSON.stringify(C.omitRecall(wire)).includes('secret-snippet'));
      const replay = JSON.stringify(C.toWire(messages));
      assert.ok(!replay.includes('fixture developer tools output'));
      assert.equal(replay.split('Earlier developer tools output omitted. Call again if needed.').length - 1, 5);
      const P = owner(), file = path.join(P.dir, 'chats.bin');
      fs.writeFileSync(file, await cipher.encryptStringAsync(JSON.stringify({ v: 1, chats: [null, { id: 'aaaaaaaaaaaaaaaa', at: Date.now(), messages }] })));
      C._setDeps({ safe: () => cipher }); const store = C.create({ profile: P, userData: P.dir }); await store.ready; await store.queue;
      assert.ok(!JSON.stringify(store._chats()).includes('secret-snippet'));
      assert.ok(!(await cipher.decryptStringAsync(fs.readFileSync(file))).result.includes('secret-snippet'), 'migration rewrites retained encrypted results');
    });
    await check(10, 'locked records retry and count toward the disk cap', async () => {
      const root = temp(); roots.push(root); const P = { id: 'locked', dir: root }, conf = { enabled: true, paused: false, days: 90, excluded: [] };
      const make = (options = {}) => R.create({ profile: P, userData: root }, () => cipher, { config: () => conf, chats: () => [], history: () => [], ...options });
      const first = make(); await first.add({ url: 'https://news.test/', title: 'News', text: 'harbour '.repeat(20) });
      const bytes = (await first.status()).bytes; cipher.deny = true; const r = make();
      try { const locked = await r.status(); assert.equal(locked.bytes, bytes); assert.deepEqual(await r.search('harbour'), []); }
      finally { cipher.deny = false; }
      assert.equal((await r.search('harbour')).length, 1, 'same instance retries after unlock');
      cipher.deny = true; const capped = make({ maxBytes: bytes - 1 }); try { assert.ok((await capped.status()).bytes <= bytes - 1); } finally { cipher.deny = false; }
      assert.equal(fs.readdirSync(path.join(root, 'recall')).length, 0, 'unresolved encrypted files cannot exceed the cap');
    });
    await check(11, 'YouTube response objects and caption URLs match the current video', async () => {
      const response = (id, captionId = id) => ({ videoDetails: { videoId: id }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=' + captionId }] } } });
      const b = browser(); b.location.href = 'https://www.youtube.com/watch?v=NEW';
      const cap = () => vm.runInContext(`(${X.captionSource})(1000)`, b.context);
      b.tracks.push({ kind: 'captions', src: 'https://www.youtube.com/api/timedtext?v=OLD' });
      assert.equal((await cap()).ok, false, 'a stale HTML track cannot bypass the YouTube binding');
      b.scripts.push({ textContent: 'var ytInitialPlayerResponse = ' + JSON.stringify(response('OLD')) + '; var other = {"videoId":"NEW"};' });
      assert.equal((await cap()).ok, false); assert.equal(b.fetched.length, 0);
      b.scripts[0].textContent = 'var ytInitialPlayerResponse = ' + JSON.stringify(response('NEW', 'OLD')) + ';'; assert.equal((await cap()).ok, false); assert.equal(b.fetched.length, 0);
      b.tracks.push({ kind: 'captions', src: 'https://www.youtube.com/api/timedtext?v=OLD' });
      assert.equal((await cap()).ok, false, 'a stale HTML track cannot bypass the YouTube binding');
      b.scripts.push({ textContent: 'var ytInitialPlayerResponse = ' + JSON.stringify(response('NEW')) + ';' }); assert.ok((await cap()).ok); assert.ok(b.fetched[0].url.includes('v=NEW'));
    });
    await check(12, 'closing during caption fetch aborts it and prevents a paid request', async () => {
      const P = owner(), b = browser(), gate = deferred(), entered = deferred(); let signal;
      b.tracks.push({ kind: 'captions', src: 'https://portal.test/captions.vtt' });
      b.context.fetch = async (_url, opts) => { signal = opts.signal; entered.resolve(); await gate.promise; return { ok: true, text: async () => 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHarbour' }; };
      const pending = X.video(P, b.m); await entered.promise; X.close(P); gate.resolve(); const result = await pending;
      assert.equal(result.ok, false); assert.equal(requests.length, 0); assert.ok(signal?.aborted, 'caption request receives cancellation');
      const early = browser(), readGate = deferred(), readEntered = deferred(), originalExec = early.pg.exec;
      early.pg.exec = async code => { readEntered.resolve(); await readGate.promise; return originalExec(code); };
      const initial = X.video(P, early.m); await readEntered.promise; X.close(P); readGate.resolve();
      assert.equal((await initial).ok, false); assert.equal(early.fetched.length, 0); assert.equal(requests.length, 0);
    });
    await check(13, 'encoded API keys are never indexed', async () => {
      const P = owner(), url = 'https://portal.test/?key=%73%6b%2Dabcdefghijklmnopqrstuvwxyz123456';
      assert.ok(R.blocked(url, 'Dashboard', S.of(P).get('recall')));
      assert.equal(await R.of(P).add({ url, title: 'Dashboard', text: 'harbour' }), null);
    });
    await check(14, 'late fields and frames revoke captures, even if subsequently removed', async () => {
      for (const kind of ['password', 'card', 'otp', 'frame', 'label', 'shadow', 'refused-read', 'navigate', 'frame-navigation', 'changed-attribute']) {
        const P = owner(), b = browser(), r = R.of(P);
        assert.ok(await R.read(P, b.m, 1, b.location.href)); assert.equal((await r.search('harbour')).length, 1);
        let added;
        if (kind === 'frame-navigation') { b.frames.push('https://identity.test/login'); b.wc.emit('did-frame-navigate'); }
        else if (kind === 'frame') added = b.node('IFRAME', { src: 'https://identity.test/login' });
        else if (kind === 'shadow') { const el = b.node('INPUT', { autocomplete: 'one-time-code' }); b.nodes.pop(); added = b.node('DIV', { shadowRoot: { querySelectorAll: () => [el] } }); }
        else if (kind === 'label') { const label = b.node('SPAN', { id: 'late-label', textContent: 'One-time code' }); added = b.node('INPUT', { 'aria-labelledby': label.id }); }
        else added = b.node('INPUT', kind === 'card' ? { autocomplete: 'cc-number' } : kind === 'otp' ? { autocomplete: 'one-time-code' } : { type: 'password' });
        if (kind === 'changed-attribute') { added.type = 'text'; b.mutate([{ type: 'attributes', target: added, attributeName: 'type', oldValue: 'password' }]); }
        if (kind === 'refused-read') assert.equal(await R.read(P, b.m, 1, b.location.href), null);
        b.mutate([{ addedNodes: added ? [added] : [] }]); b.nodes.length = 0;
        if (kind === 'navigate') b.location.href = 'https://portal.test/other';
        await r.flush();
        assert.equal((await r.search('harbour')).length, 0, kind); assert.equal((await r.status()).count, 0); assert.equal(fs.readdirSync(path.join(P.dir, 'recall')).length, 0);
        assert.equal(b.wc.listenerCount('console-message'), 0, 'revoked document releases native listeners');
      }
    });
  } finally {
    for (const P of profiles) { X.close(P); R.of.drop(P.id); S.of.drop(P.id); }
    Module._load = originalLoad; C.of = originalChat; cipher.deny = false;
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  }
  assert.deepEqual(failures, [], failures.join('\n'));
}

module.exports = { recall, write, security };
if (require.main === module) (async () => { await recall(); await write(); await security(); })().catch(e => { console.error(e); process.exitCode = 1; });
