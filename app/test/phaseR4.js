// Phase R4 uses temporary profiles, a mock cipher, fake text ranges and fake timers. No Electron or network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const profiles = require('../profiles'), settings = require('../settings-store'), spaces = require('../spaces');
const commands = require('../command-menu'), voice = require('../pages/chat-voice'), dictation = require('../dictation');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-r4-'));
const tick = () => new Promise(r => setImmediate(r));
async function voices() {
  let text = '', timer, time, listening = 0, sent = 0, speech = [], states = [], complete;
  const v = voice.create({ input: () => text, listen: async () => { listening++; return true; }, stopListening() {},
    send: async () => { sent++; text = ''; return 'A local reply'; }, speak: t => { speech.push(t); return new Promise(r => { complete = r; }); },
    cancelSpeech() {}, state: (on, phase) => states.push([on, phase]), later: (fn, ms) => { timer = fn; time = ms; return fn; }, cancel: () => { timer = null; } });
  v.start(); await tick(); assert.equal(listening, 1); v.changed(); assert.equal(timer, null, 'empty input never sends');
  text = 'Tell me about this'; v.changed(); assert.equal(time, 1500);
  const first = timer; text += ' page'; v.changed(); await first(); assert.equal(sent, 0, 'a stale quiet timer cannot send');
  const work = timer(); await tick(); assert.equal(sent, 1); assert.deepEqual(speech, ['A local reply']);
  complete(true); await work; assert.equal(listening, 2, 'listen again only after speech finishes');
  text = 'Still composing'; v.changed(true); assert.equal(timer, null);
  v.changed(); const late = timer; v.stop(); await late(); assert.equal(sent, 1); assert.equal(v.active(), false);
  assert.deepEqual(states.at(-1), [false, '']);
  const unavailable = voice.create({ input: () => '', listen: async () => false, stopListening() {}, send() { throw Error('no send'); }, speak() {}, cancelSpeech() {}, state() {} });
  unavailable.start(); await tick(); assert.equal(unavailable.active(), false);
  assert.equal(dictation.capability().supported, false);
  assert.equal((await dictation.start({ focus() { throw Error('must not focus'); } })).error, 'unsupported');
}
function animation(reduced = false, unsafe = false) {
  const hosts = [], raf = [], timers = [], highlights = new Map(); let swaps = 0;
  const elem = (tag, parent) => ({ nodeType: 1, tagName: tag.toUpperCase(), id: '', parentElement: parent, isConnected: true,
    style: { setProperty() {} }, dataset: {}, getAttribute: () => null, hasAttribute: () => false, setAttribute() {}, closest: () => unsafe ? {} : null,
    getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 10, left: 10, right: 110, bottom: 30, width: 100, height: 20 }),
    attachShadow: () => ({ append() {} }), remove() { hosts.splice(hosts.indexOf(this), 1); }, append(h) { hosts.push(h); } });
  const html = elem('html'), body = elem('body', html), p = elem('p', body); html.lang = 'fr';
  let value = 'Bonjour'; const node = { nodeType: 3, parentElement: p, isConnected: true, get nodeValue() { return value; }, set nodeValue(v) { swaps++; value = v; }, get length() { return value.length; } };
  const ink = new Uint8ClampedArray(124 * 44 * 4); ink[3] = 255;
  const context = vm.createContext({ window: {}, document: { body, documentElement: html, adoptedStyleSheets: [], querySelectorAll: () => [],
    createTreeWalker: () => { let n = 0; return { nextNode: () => [p, node][n++] || null }; },
    createRange: () => ({ selectNodeContents() {}, setStart() {}, setEnd() {}, getBoundingClientRect: p.getBoundingClientRect, getClientRects: p.getClientRects }),
    createElement: tag => tag === 'canvas' ? { width: 0, height: 0, getContext: () => ({ measureText: () => ({ actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }), fillText() {}, getImageData: () => ({ data: ink }), clearRect() {}, beginPath() {}, arc() {}, fill() {} }) } : elem(tag) },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 }, innerHeight: 600, innerWidth: 800, scrollX: 0, scrollY: 0,
    matchMedia: () => ({ matches: reduced }), getComputedStyle: () => ({ visibility: 'visible', display: 'block', transform: 'none', writingMode: 'horizontal-tb', direction: 'ltr', opacity: '1', filter: 'none', overflow: 'visible', font: '14px sans-serif', color: '#fff' }),
    MutationObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
    Highlight: Set, CSS: { highlights }, CSSStyleSheet: class { replaceSync() {} }, performance: { now: () => 0 },
    requestAnimationFrame: fn => raf.push(fn), setTimeout: fn => timers.push(fn) });
  const run = (op, arg = {}) => vm.runInContext(`(${require('../reading-page').readingPage})(${JSON.stringify(op)},${JSON.stringify(arg)})`, context);
  run('start'); const batch = run('batch');
  if (unsafe) { assert.equal(batch.length, 0, 'editable and excluded regions never enter a batch'); return; }
  run('apply', [{ id: batch[0].id, text: 'Hello' }]); assert.equal(value, 'Hello'); assert.equal(swaps, 1);
  if (reduced) assert.equal(hosts.length, 0, 'reduced motion is instant');
  else { assert.equal(hosts.length, 1, 'safe node gets a temporary overlay'); assert.equal(highlights.get('epoch-translate').size, 1); for (const fn of raf.splice(0)) fn(250); assert.equal(value, 'Hello'); for (const fn of timers.splice(0)) fn(); assert.equal(hosts.length, 0); assert.equal(highlights.get('epoch-translate').size, 0); }
  run('stop'); assert.equal(value, 'Bonjour', 'same-node original restoration uses the same swap');
  for (const fn of timers.splice(0)) fn(); assert.equal(hosts.length, 0);
}
(async () => {
  try {
    await voices(); animation(); animation(true); animation(false, true);
    assert.equal(require('../dashboards').DEFAULTS.model, 'chat');
    assert.equal(require('../dashboards').prefs({}).model, 'chat');
    assert.equal(require('../dashboards').prefs({model:'anthropic:claude-sonnet-5-5'}).model, 'anthropic:claude-sonnet-5-5');
    assert.ok(commands.groups(require('../command-list')).flatMap(g => g.rows).length === require('../command-list').length);
    assert.equal(commands.category({ c: '/space delete' }), 'Spaces');
    const catalog = [{c:'/new',d:'New',source:'epoch'}, {c:'/new',d:'Plugin',source:'plugin:x'}, {c:'/close',d:'Close',source:'epoch'}];
    assert.deepEqual(commands.groups(catalog, '', [{c:'/new',source:'plugin:x'}])[0], {name:'Recent', rows:[catalog[1]]});
    assert.equal(commands.groups(catalog, 'Close', [{c:'/new',source:'epoch'}])[0].name, 'Tabs');
    assert.equal(commands.groups([{c:'/new',d:'New',source:'dot'}], 'New', [])[0].name, 'Tabs');
    assert.equal(commands.shortcut('/reload', 'darwin'), '⌘R');
    assert.equal(commands.shortcut('/sidebar', 'linux'), 'Ctrl+Shift+S');
    assert.equal(commands.shortcut('/settings', 'darwin'), '');
    assert.equal(commands.groups([{ c: '/custom', d: 'One', source: 'plugin:x' }], 'custom')[0].name, 'Plugins');
    assert.equal(commands.groups(require('../command-list'), 'translate')[0].rows[0].c, '/translate');
    const builtIns = require('../command-list'), menu = commands.groups(builtIns);
    assert.ok(!menu.some(g => g.name === 'Other'), 'every built-in has a home in the catalog');
    const search = q => commands.groups(builtIns, q).flatMap(g => g.rows.map(r => r.c));
    for (const [q, target] of [['agent task','/do'],['music','/visualize'],['lyrics','/visualize'],['reopen tab','/reopen'],['private window','/incognito'],['/tabs','/tabs'],['liquid metal','/visualize liquid-metal']]) {
      assert.equal(search(q)[0], target, 'find ' + q);
    }
    assert.ok(search('steer').includes('/ghosts'));
    for (const q of ['past sessions','recover windows','interrupted']) assert.equal(search(q)[0], '/resume');
    assert.equal(search('empty-fixture-871').length, 0);
    const other = { c: '/tabs', d: 'External', source: 'plugin:x' }, available = [other, ...builtIns];
    assert.equal(commands.quick([other]).length, 0);
    assert.ok(commands.quick(available).every(b => b.row !== other), 'no other source can replace a destination');
    assert.equal(commands.first(available)[0].c, '/tabs');
    assert.deepEqual(new Set(commands.first(available)), new Set(available));
    assert.ok(commands.quick(builtIns.filter(row => !row.ai)).every(b => !b.row.ai));
    const shown = (q, active) => commands.catalog(builtIns, q, [], active).flatMap(g => g.rows.map(r => r.c));
    assert.deepEqual(shown('', false).filter(c => c.startsWith('/visualize')), ['/visualize','/visualize mic','/visualize pip']);
    assert.equal(shown('glyph rain',false).length, 3);
    assert.ok(!shown('agent',false).includes('/pause') && shown('agent',true).includes('/pause'));
    const source = require('../command-sources'), handlers = {}, calls = [];
    source.add({ id: 'r4-source', label: 'Fixture', showInBar: () => false, setShowInBar() {}, commands: async () => [
      { c: '/fixture', d: 'Local fixture' }, { c: '/fixture argument', d: 'Argument', arg: 'value' }, { c: '/space delete', d: 'Shadow' }
    ], run: (P, text) => { calls.push([P.id, text]); return { ok: true }; } });
    source.register({ handle: (ch, fn, from) => { handlers[ch] = { fn, from }; } });
    const metadata = { profile: { id: 'fixture' } };
    assert.equal(handlers['commands:owner-run'].from, 'shell');
    assert.equal((await handlers['commands:owner-run'].fn({ source: 'r4-source', command: '/fixture' }, metadata)).ok, true);
    assert.equal((await handlers['commands:owner-run'].fn({ source: 'r4-source', command: '/fixture argument' }, metadata)).ok, false);
    assert.equal((await handlers['commands:owner-run'].fn({ source: 'r4-source', command: '/space    delete' }, metadata)).ok, false);
    assert.equal((await handlers['commands:owner-run'].fn({ source: 'r4-source', command: '/fixture sk-' + 'a'.repeat(40) }, metadata)).ok, false);
    assert.deepEqual(calls, [['fixture', '/fixture']]); source.remove('r4-source');
    await profiles.init(dir); const P = profiles.lastUsed(), S = settings.of(P);
    assert.equal(S.get('ai').model, 'claude-haiku-5-5'); assert.equal(S.get('translation').model, 'claude-haiku-5-5');
    S.set('ai.mode', 'paid');
    const chat = require('../chat-store'), safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from(s), decryptStringAsync: async b => ({ result: b.toString() }) };
    chat._setDeps({ settings, agent: {}, safe: () => safe, keys: { ready: Promise.resolve(), get: slot => slot === 'anthropic' ? 'fake-key-only' : null } });
    const C = chat.of(P); await C.ready;
    assert.equal((await C.models()).pick.model, 'claude-haiku-5-5');
    assert.equal(C.setModel('anthropic', 'claude-sonnet-5-5').ok, true); await C.queue;
    assert.equal(S.get('ai').model, 'claude-sonnet-5-5'); assert.equal(S.get('translation').model, 'claude-haiku-5-5');
    S.set('chat.retention', 'never'); await C.queue; await C.load(); assert.equal((await C.models()).pick.model, 'claude-sonnet-5-5', 'history retention never loses a model choice');
    const r = await profiles.create({ name: 'Old profile' }), B = profiles.get(r.id);
    fs.writeFileSync(path.join(B.dir, 'settings.json'), JSON.stringify({ v: 1, ai: { provider: 'anthropic', model: 'claude-sonnet-5-5', mode: 'paid' } }));
    fs.writeFileSync(path.join(B.dir, 'chats.bin'), JSON.stringify({ v: 1, chats: [], pick: { provider: 'anthropic', model: 'claude-haiku-5-5' } }));
    assert.equal(settings.of(B).get('ai').defaultsVersion, 0); settings.of(B).set('ai.mode', 'paid');
    assert.equal(settings.of(B).get('ai').defaultsVersion, 0, 'mode alone does not suppress migration');
    const BC = chat.of(B); await BC.ready; assert.equal(settings.of(B).get('ai').model, 'claude-haiku-5-5', 'legacy encrypted current pick migrates once');
    settings.of(B).set('ai.model', 'claude-sonnet-5-5'); await BC.load(); assert.equal((await BC.models()).pick.model, 'claude-sonnet-5-5', 'old chat file cannot reset a later choice');
    const legacy = await profiles.create({ name: 'Legacy chat only' }), L = profiles.get(legacy.id);
    fs.writeFileSync(path.join(L.dir, 'chats.bin'), JSON.stringify({ v: 1, chats: [], pick: { provider: 'anthropic', model: 'claude-sonnet-5-5' } }));
    await chat.of(L).ready; assert.equal(settings.of(L).get('ai').model, 'claude-sonnet-5-5', 'a profile with only the old chat file retains Sonnet');
    assert.equal(S.set('translation', { model: '<script>' }).ok, false);
    const sp = spaces.of(P), id = sp.create('Research'), target = sp.defaultId();
    const tabs = require('../tabs'), nav = require('../nav-extras'), history = require('../history'), marks = require('../bookmarks');
    history.of(P).add({ url: 'https://example.test/', title: 'Research', space: id });
    marks.of(P).add({ url: 'https://example.test/', title: 'Research', space: id });
    const originals = { managers: tabs.allManagers, snapshot: nav.snapshotTab, reopen: nav.reopenBatch }; let seq = 10, saved = 0;
    function manager() { const data = { [id]: [{ id: ++seq, url: 'https://example.test/', space: id, at: 0 }], [target]: [] }; let current = id;
      return { profile: P, data, currentSpace: () => current, setSpace: s => { current = s; }, isOwnerTyping: () => false, refresh() {},
        close: tid => { for (const rows of Object.values(data)) { const i = rows.findIndex(t => t.id === tid); if (i >= 0) rows.splice(i, 1); } },
        listAll: () => ({ spaces: Object.fromEntries(Object.entries(data).map(([s, rows]) => [s, { tabs: rows }])) }) }; }
    const a = manager(), b = manager(), foreign = { profile: B };
    tabs.allManagers = () => [a, b, foreign];
    nav.snapshotTab = (m, tid) => Object.values(m.data).flat().find(t => t.id === tid);
    nav.reopenBatch = (m, batch, out) => { for (const t of batch) { const copy = { ...t, id: ++seq }; m.data[t.space].push(copy); out.set(t.id, copy.id); } };
    try {
      const ctx = { saveSessions: () => saved++ }; let asked;
      assert.equal((await spaces.removeSpace(P, id, { prompt: req => { asked = req; return 'cancel'; } }, ctx)).cancelled, true);
      assert.match(asked.text, /Research.*2 tabs/); assert.equal(sp.has(id), true);
      const stale = await spaces.removeSpace(P, id, { prompt: () => { a.data[id].push({ id: ++seq, url: 'https://later.test/', space: id, at: 1 }); return 'close'; } }, ctx);
      assert.equal(stale.error, 'busy'); assert.equal(sp.has(id), true);
      a.mayLeavePages = () => true; a.leavePages = async ids => { assert.deepEqual(ids, a.data[id].map(t => t.id)); return false; }; // §457: a half-filled form there, and the owner stays
      assert.equal((await spaces.removeSpace(P, id, { prompt: () => 'close' }, ctx)).cancelled, true); assert.equal(sp.has(id), true);
      const objects = new Set([a, b]), order = []; // the first window's page is used again while the second one's is asked
      for (const m of [a, b]) { m.mayLeavePages = () => objects.has(m); m.leavePages = async () => { order.push(m === a ? 'a' : 'b'); objects.delete(m); if (order.length === 2) objects.add(a); return true; }; }
      const done = await spaces.removeSpace(P, id, { prompt: () => 'move:' + target }, ctx); assert.deepEqual(order, ['a', 'b', 'a']);
      assert.equal(done.ok, true); assert.equal(done.tabs, 3); assert.equal(sp.has(id), false); assert.equal(saved, 1);
      assert.equal(a.data[target].length + b.data[target].length, 3); assert.equal(a.data[id].length + b.data[id].length, 0);
      const registry = JSON.parse(fs.readFileSync(path.join(dir, 'profiles.json')));
      assert.ok(!registry.trash.includes('Partitions/' + spaces.partitionFor(P, id).slice(8)), 'space deletion preserves shared sign-ins');
      assert.equal(require('../history').of(P)._entries.size, 1, 'space deletion preserves profile history');
      assert.ok(registry.trash.includes(`Profiles/${P.id}/Deleted-space-${id}`));
      const archive = JSON.parse(fs.readFileSync(path.join(P.dir, 'Deleted-space-' + id, 'space.json')));
      assert.equal(archive.bookmarks.length, 1); assert.equal(archive.history.length, 1); assert.equal(marks.of(P).list(id).length, 0);
      assert.equal((await spaces.removeSpace(P, target, { prompt() { throw Error('must not ask'); } }, ctx)).error, 'bad-input');
      const close = sp.create('Close me'); a.data[close] = [{ id: ++seq, space: close, url: 'https://close.test/', at: 0 }]; b.data[close] = [];
      assert.equal((await spaces.removeSpace(P, close, { prompt: () => 'close' }, ctx)).ok, true); assert.equal(a.data[close].length, 0);
      const failed = sp.create('Keep on failure'); a.data[failed] = [{ id: ++seq, space: failed, url: 'https://keep.test/', at: 0 }]; b.data[failed] = [];
      const originalRemove = sp.remove, targetCount = a.data[target].length;
      sp.remove = () => { throw new Error('disk write failed'); };
      try { await assert.rejects(spaces.removeSpace(P, failed, { prompt: () => 'move:' + target }, ctx), /disk write failed/); }
      finally { sp.remove = originalRemove; }
      assert.equal(sp.has(failed), true); assert.equal(a.data[failed].length, 1); assert.equal(a.data[target].length, targetCount);
      assert.ok(!JSON.parse(fs.readFileSync(path.join(dir, 'profiles.json'))).trash.includes('Partitions/' + spaces.partitionFor(P, failed).slice(8)), 'rollback never queues a live partition');
      sp.remove(failed); a.data[failed] = [];
      assert.equal(sp.has(target), true); assert.equal(spaces.of(B).has('home'), true);
      assert.equal((await spaces.removeSpace({ ...P, incognito: true }, target, {}, ctx)).error, 'incognito');
    } finally { tabs.allManagers = originals.managers; nav.snapshotTab = originals.snapshot; nav.reopenBatch = originals.reopen; }
    console.log('phase R4 self-check ok · model migration, retention, voice lifecycle, dissolve, catalog and space deletion');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
