// Node checks use only temporary stores and fake Electron objects; no transport or OS actions.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const keywords = require('../site-keywords'), shortcuts = require('../shortcuts'), reading = require('../reading-list'), settings = require('../settings-store'), tasks = require('../task-manager');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-wave2-'));
(async () => {
  try {
    const table = keywords.validate(keywords.BUILTINS);
    assert.deepEqual(table.map(r => r.keyword), ['yt', 'gh', 'w', 'maps', 'amz', 'r', 'npm', 'mdn']);
    for (const [text, title, url] of [
      ['yt cats', 'Search YouTube for cats', 'https://www.youtube.com/results?search_query=cats'],
      ['gh dot', 'Search GitHub for dot', 'https://github.com/search?q=dot'],
      ['w bridges', 'Search Wikipedia for bridges', 'https://en.wikipedia.org/w/index.php?search=bridges'],
      ['cats !yt', 'Search YouTube for cats', 'https://www.youtube.com/results?search_query=cats'],
      ['cats !yt and dogs', 'Search YouTube for cats and dogs', 'https://www.youtube.com/results?search_query=cats%20and%20dogs']
    ]) assert.deepEqual(keywords.resolve(text, table), { url, title, query: text.includes('dogs') ? 'cats and dogs' : text.includes('bridges') ? 'bridges' : text.includes('dot') ? 'dot' : 'cats' });
    assert.ok(keywords.resolve('YT café & tea/$&', table).url.endsWith('caf%C3%A9%20%26%20tea%2F%24%26'));
    for (const text of ['/yt cats', '/new !yt', 'cats!yt', 'cats !unknown', 'yt', '!yt', 'https://example.test/?q=cats !yt']) assert.equal(keywords.resolve(text, table), null);
    for (const row of [{ keyword: '/new', template: 'https://x.test/%s' }, { keyword: '!yt', template: 'https://x.test/%s' }, { keyword: 'yt', template: 'http://x.test/%s' }, { keyword: 'yt', template: 'https://u:p@x.test/%s' }, { keyword: 'yt', template: 'https://x.test/%s/%s' }, { keyword: 'yt', template: 'https://x.test/no' }, { keyword: 'yt', template: 'https://x.test/%s\n' }]) {
      // Trailing whitespace is normalised, embedded controls are refused.
      if (row.template.endsWith('\n')) row.template = 'https://x.test/\n%s';
      assert.throws(() => keywords.validate([row]));
    }
    assert.throws(() => keywords.validate([{ keyword: 'host', template: 'https://%s.example.test/' }]));
    assert.throws(() => keywords.validate([table[0], table[0]])); assert.throws(() => keywords.validate(Array(65).fill(table[0])));
    assert.deepEqual(shortcuts.validate({}), {});
    assert.equal(shortcuts.normalize('shift+cmd+k'), 'CmdOrCtrl+Shift+K');
    const saved = shortcuts.validate({ '/new': 'CmdOrCtrl+Alt+N' });
    assert.equal(shortcuts.effective('/new', saved), 'CmdOrCtrl+Alt+N');
    assert.equal(shortcuts.label('/new', saved, 'darwin'), '⌘⌥N');
    assert.throws(() => shortcuts.validate({ '/new': 'CmdOrCtrl+R' }), /Already used/);
    assert.throws(() => shortcuts.validate({ '/new': 'CmdOrCtrl+Shift+=' }), /Already used/);
    assert.throws(() => shortcuts.validate({ '/new': 'CmdOrCtrl+Q' }), /Already used/);
    assert.throws(() => shortcuts.validate({ '/new': 'CmdOrCtrl+=' }), /Already used/);
    for (const value of ['N', 'Shift+N', 'CmdOrCtrl+CmdOrCtrl+N', 'CmdOrCtrl+Escape', 'CmdOrCtrl+N\n', 'invalid+K']) assert.throws(() => shortcuts.normalize(value));
    assert.throws(() => shortcuts.validate({ '/not-a-command': 'CmdOrCtrl+N' }));
    assert.equal(shortcuts.match({ key: 'n', code: 'KeyN', metaKey: true, altKey: true }, saved, 'darwin'), '/new');
    assert.equal(shortcuts.fromEvent({ key: '¥', code: 'KeyY', metaKey: true, altKey: true }, 'darwin'), 'CmdOrCtrl+Alt+Y');
    assert.equal(shortcuts.fromEvent({ key: 'ArrowLeft', metaKey: true }, 'darwin'), 'CmdOrCtrl+Left');
    assert.equal(shortcuts.match({ key: 't', metaKey: true }, saved, 'darwin'), null);
    assert.equal(shortcuts.match({ key: '/', code: 'Slash', metaKey: true }, {}, 'darwin'), '/shortcuts');
    assert.equal(shortcuts.match({ key: '+', code: 'Equal', metaKey: true, shiftKey: true }, {}, 'darwin'), '/zoom in');
    const A = { id: 'a', dir: path.join(dir, 'A') }, B = { id: 'b', dir: path.join(dir, 'B') };
    fs.mkdirSync(A.dir); fs.mkdirSync(B.dir);
    const sa = settings.create({ profile: A, userData: A.dir }), sb = settings.create({ profile: B, userData: B.dir });
    const custom = [{ keyword: 'docs', template: 'https://docs.test/%s' }];
    assert.ok(sa.set('siteKeywords', custom).ok); assert.ok(sa.set('shortcuts', saved).ok);
    assert.ok(!sa.set('siteKeywords', [{ keyword: 'x', template: 'javascript:%s' }]).ok);
    assert.ok(!sa.set('shortcuts', { '/new': 'CmdOrCtrl+R' }).ok);
    const reload = settings.create({ profile: A, userData: A.dir });
    assert.deepEqual(reload.get('siteKeywords'), custom); assert.deepEqual(reload.get('shortcuts'), saved);
    assert.deepEqual(sb.get('siteKeywords'), table); assert.deepEqual(sb.get('shortcuts'), {});
    const store = reading.create({ profile: A, dir: A.dir }), other = reading.create({ profile: B, dir: B.dir });
    const article = { url: 'https://reading.test/story', title: '<script>title</script>', text: 'Calm reading.\n\n'.repeat(100) };
    const r = store.add(article); assert.ok(r.ok); assert.equal(other.list().length, 0); assert.ok(!('text' in store.list()[0]));
    assert.ok(store.update(r.id, { scroll: 420, read: true }).ok);
    const loaded = reading.create({ profile: A, dir: A.dir });
    assert.deepEqual(loaded.get(r.id), { ...article, id: r.id, at: store.get(r.id).at, scroll: 420, read: true });
    assert.equal(store.add(article).id, r.id); assert.equal(store.get(r.id).scroll, 420);
    assert.ok(store.update(r.id, { read: false }).ok);
    for (const patch of [[], 7, true, { scroll: -1 }, { scroll: Infinity }, { read: 1 }, { text: 'replacement' }, { scroll: 1e8 }]) assert.ok(!store.update(r.id, patch).ok);
    assert.ok(!store.remove('1').ok); assert.ok(store.remove(r.id).ok); assert.equal(store.list().length, 0);
    for (const url of ['file:///tmp/x', 'javascript:alert(1)', 'https://user:pass@example.test/']) assert.throws(() => store.add({ ...article, url }));
    assert.throws(() => store.add({ ...article, text: 'あ'.repeat(reading.ITEM_BYTES) }), /large/);
    const full = reading.create();
    for (let i = 0; i < reading.MAX_ITEMS; i++) assert.ok(full.add({ ...article, url: 'https://reading.test/' + i }).ok);
    assert.equal(full.add({ ...article, url: 'https://reading.test/overflow' }).error, 'full');
    const total = reading.create(); let inserted = 0;
    while (total.add({ ...article, url: 'https://reading.test/total-' + inserted, text: 'a'.repeat(250000) }).ok) inserted++;
    assert.ok(inserted > 1 && inserted < reading.MAX_ITEMS); assert.equal(total.list().length, inserted);
    const Pi = { id: 'private', incognito: true, dir: A.dir };
    const before = fs.readFileSync(path.join(A.dir, 'reading-list.json'), 'utf8'), privateStore = reading.create({ profile: Pi, dir: A.dir });
    assert.deepEqual(privateStore.list(), []); assert.equal(privateStore.add(article).error, 'incognito');
    assert.equal(privateStore.update(1, { read: true }).ok, false); privateStore.remove(1);
    assert.equal(fs.readFileSync(path.join(A.dir, 'reading-list.json'), 'utf8'), before);
    assert.equal(await require('../reading').snapshot(Pi, {}, {}), null);
    for (const ch of ['reading-list:save', 'reading-list:get', 'reading-list:list', 'reading-list:remove', 'reading-list:update']) assert.equal(require('../incognito').refuse(ch, Pi).error, 'incognito');
    for (const command of ['/reading save', '/reading list', '/tasks', '/shortcuts', '/zoom in']) await assert.rejects(require('../command-sources').run(A, { command }), /owner-only/);
    // Production snapshot path: stale documents/targets never persist; the reading guard runs in world 1009.
    let current = article.url, code;
    const wc = { getURL: () => current, isDestroyed: () => false, mainFrame: { framesInSubtree: [] }, executeJavaScriptInIsolatedWorld: async (world, scripts) => { assert.equal(world, 1009); code = scripts[0].code; return { ok: true, page: { title: article.title, text: article.text } }; } };
    const manager = { activeId: () => 1, list: () => ({ tabs: [{ id: 1, url: article.url }] }), wcOf: () => wc };
    assert.equal((await require('../reading').snapshot(A, { tabId: 1, url: article.url }, manager)).text, article.text);
    assert.ok(code.includes('guardedRead') && code.includes('snapshot'));
    assert.equal(await require('../reading').snapshot(A, { tabId: 2 }, manager), null);
    current = 'https://reading.test/changed'; assert.equal((await require('../reading').snapshot(A, { tabId: 1 }, manager)).url, current, 'same-document routes return the current address');
    current = 'https://other.test/changed'; assert.equal(await require('../reading').snapshot(A, { tabId: 1 }, manager), null, 'a different origin cannot attest the selected document');
    // Use the runtime's own article data: no image URLs or card-like text enter the saved copy.
    const context = vm.createContext({ window: { __dotReading: { snapshot: () => ({ title: 'Runtime', text: 'Body' }) } } });
    assert.equal(vm.runInContext(`(${require('../reading-page').readingPage})('snapshot')`, context).text, 'Body');
    // Shared metrics repeat process totals, including other profiles' share; no fake per-tab CPU figures.
    const fakeWC = (id, pid, ses, url = '') => ({ id, isDestroyed: () => false, getOSProcessId: () => pid, getProcessId: () => pid + 100, session: ses, getURL: () => url, getTitle: () => 'Panel' });
    const w1 = fakeWC(1, 10), w2 = fakeWC(2, 10), foreign = fakeWC(3, 20);
    let closed = null;
    const m = { profile: A, resourceTabs: () => [{ id: 1, title: 'One', wc: w1 }, { id: 2, title: 'Two', wc: w2 }], close: id => (closed = id, true) }, mb = { profile: B, resourceTabs: () => [{ id: 3, title: 'Private title', wc: foreign }] };
    const rows = tasks.inventory(A, { windows: [], managers: [m, mb], contents: [w1, w2, foreign], ghosts: [], extensions: [] });
    assert.equal(rows.length, 2); assert.ok(rows[0].end()); assert.equal(closed, 1);
    const measured = tasks.measurements(rows, [{ pid: 10, memory: { workingSetSize: 102400 }, cpu: { percentCPUUsage: 17 } }], [w1, w2, foreign]);
    assert.ok(measured.every(r => r.memory === 100 && r.cpu === 17 && r.shared)); assert.ok(measured.every(r => !r.wc && !r.end));
    const extId = 'a'.repeat(32); let unloaded;
    const ses = { extensions: { getExtension: id => id === extId ? { name: 'Fixture extension' } : null, removeExtension: id => { unloaded = id; } }, serviceWorkers: { getAllRunning: () => ({ 3: { scriptUrl: 'chrome-extension://' + extId + '/worker.js', renderProcessId: 999 } }) } };
    const extState = { P: A, space: 'home', loaded: new Set([extId]) };
    const workers = tasks.inventory(A, { windows: [], managers: [], contents: [], ghosts: [], extensions: [[ses, extState]] });
    assert.equal(workers.length, 1); assert.equal(tasks.measurements(workers, [], [])[0].memory, null); workers[0].end(); assert.equal(unloaded, extId); assert.equal(extState.loaded.size, 0);
    const handlers = {}; const fakeContext = { handle: (ch, fn, from = 'shell') => { handlers[ch] = { fn, from }; }, windows: () => [], app: {} };
    reading.register(fakeContext); tasks.register(fakeContext);
    assert.ok(Object.values(handlers).every(x => x.from === 'shell'));
    assert.equal(handlers['tasks:end'].fn({ id: process.pid }, { profile: A, W: { tabs: { list: () => ({ tabs: [] }) } } }).error, 'bad-input');
    await require('./wave2-ui')();
    for (const inst of [sa, sb, reload]) inst.dispose();
    { const big = reading.fit({ url: 'https://x.test/', title: 't'.repeat(900), text: '日本語\n'.repeat(90000) }); reading.clean(big); assert.ok(big.text.length > 40000 && big.title.length === 500, 'long articles are shortened to the cap, not refused'); }
    // shortcuts follow the typed letter (the menu's rule), and Shift+symbol combos the menu can never fire are refused
    assert.equal(shortcuts.fromEvent({ key: 'z', code: 'KeyW', metaKey: true }, 'darwin'), 'CmdOrCtrl+Z', 'AZERTY: the Z key is Z');
    assert.equal(shortcuts.fromEvent({ key: 'å', code: 'KeyA', metaKey: true, altKey: true }, 'darwin'), 'CmdOrCtrl+Alt+A');
    assert.throws(() => shortcuts.validate({ '/new': 'CmdOrCtrl+R' }, 'darwin'), /Already used by Reload this page/, 'the clash names the other command');
    for (const v of ['CmdOrCtrl+Shift+/', 'CmdOrCtrl+Shift+1']) assert.throws(() => shortcuts.normalize(v), /another key/);
    console.log('Wave 2 self-check ok · keywords, shortcut conflicts, isolated stores, caps, capture guards and process ownership');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
