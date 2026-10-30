// 70: plain Node, disposable directories and fake encryption only. Never Electron, Keychain, network or a real profile.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dot-w3-'));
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
    // age and size eviction, oldest first
    now += 100 * DAY; assert.equal((await r.search('lighthouse')).filter(h => h.kind === 'page').length, 0, 'three months by default');
    assert.equal((await r.status()).count, 0, 'old pages are deleted, not only hidden');
    const small = make({ maxBytes: 1200 });
    const ids = []; for (let i = 0; i < 6; i++) { now += 1000; ids.push(await small.add({ url: 'https://s.test/' + i, title: 'Page ' + i, text: 'harbour '.repeat(40) })); }
    const kept = (await small.search('harbour', { limit: 50 })).map(h => h.id);
    assert.ok(kept.length < 6 && kept.includes(ids[5]) && !kept.includes(ids[0]), 'over the size cap the oldest go first');
    assert.ok((await small.status()).bytes <= 1200);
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
  const sensitive = require('../autofill').isSensitiveField;
  const run = (doc, op, max = 50) => vm.runInNewContext(`(${X.fieldOp})(${JSON.stringify(op)},${max},(${sensitive}))`, { window: doc.window, document: doc, getComputedStyle: () => ({ webkitTextSecurity: 'none' }), getSelection: () => ({ rangeCount: 0 }) });
  const input = (o = {}) => ({ tagName: 'INPUT', type: 'text', isConnected: true, value: 'hello wrld', selectionStart: 0, selectionEnd: 0, getAttribute: k => o[k] ?? null, labels: [], name: '', id: '', placeholder: '', focus() { this.focused = true; }, select() { this.all = true; }, setSelectionRange(a, b) { this.range = [a, b]; }, ...o });
  const doc = el => ({ activeElement: el, window: {} });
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
    URL, URLSearchParams, isFinite, JSON, Array,
    fetch: async u => { fetched.push(u); return { ok: true, text: async () => 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi' }; }
  });
  const cap = ctx => vm.runInNewContext(`(${X.captionSource})(1000)`, ctx);
  r = await cap(page({ tracks: [{ kind: 'captions', src: 'https://video.test/en.vtt', srclang: 'en' }] }));
  assert.ok(r.ok && r.duration === 60 && fetched.pop() === 'https://video.test/en.vtt');
  const yt = '"videoId":"abc123","captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc123&lang=fr","languageCode":"fr","name":{"runs":[{"text":"Fr [x]"}]}},{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc123&lang=en","languageCode":"en"}]';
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
  // only the shell may ask; and each command is the owner's (never in the model's command index)
  const commands = require('../command-list');
  for (const c of ['/recall', '/rewrite', '/ask space', '/summarise video']) assert.equal(commands.find(x => x.c === c)?.secret, true, c);
  assert.equal(commands.find(x => x.c === '/rewrite').shortcut, 'CmdOrCtrl+J');
  for (const f of ['rewrite', 'space', 'video']) assert.ok(fs.readFileSync(path.join(__dirname, '../usage.js'), 'utf8').includes(`'${f}'`), f + ' spend is recorded');
  console.log('write-ai self-check ok');
}

module.exports = { recall, write };
if (require.main === module) (async () => { await recall(); await write(); })().catch(e => { console.error(e); process.exitCode = 1; });
