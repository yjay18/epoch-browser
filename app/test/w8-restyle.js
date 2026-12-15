// Fake renderers, translation provider and throwaway profiles; no Electron or network.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const F = require('../site-style-format'), styles = require('../site-styles'), compare = require('../site-style-compare'), consent = require('../chat-consent'), profiles = require('../profiles');
const tick = () => new Promise(r => setImmediate(r));
(async () => {
  const failures = [];
  const regression = async (name, test) => { try { await test(); } catch (e) { failures.push(name + ': ' + e.message); } };
  const mixed = F.sanitize('@import "bad";body{color:red;position:fixed;background:url(https://bad.test);font-size:20px}p::before{color:red}p{padding:12px;unknown:yes;color:var(--bad)}@supports(display:grid){p{color:red}}@media (max-width:700px){p{color:blue}}');
  assert.equal(mixed.css, 'body{color:red;font-size:20px}p{padding:12px}@media (max-width:700px){p{color:blue}}');
  assert.ok(mixed.dropped.some(d => d.selector === 'body' && d.property === 'position' && d.reason));
  assert.ok(mixed.dropped.some(d => d.property === 'background'));
  assert.equal(F.css('p{color:red;& a{color:blue}padding:12px}'), 'p{color:red;padding:12px}');
  assert.equal(F.css('p{color:red}p{color:blue}'), 'p{color:red}p{color:blue}');
  assert.equal(F.css('p, p::before{color:red}'), 'p{color:red}');
  for (const marker of ['\\72', '<', '>', '/*x*/', '\u0000', '\u007f', 'javascript:', 'expression(', 'behavior:', '-moz-binding'])
    assert.throws(() => F.css('body{color:red}' + marker), /injection marker/, marker);
  for (const property of ['position', 'z-index', 'transform', 'pointer-events', 'inset', 'top', 'left', 'right', 'bottom']) {
    const r = F.sanitize('body{color:red;' + property + ':0}');
    assert.equal(r.css, 'body{color:red}'); assert.equal(r.dropped[0].property, property);
  }
  const rule = 'main .card{background:#fff;color:#171717;padding:24px;border-radius:12px;position:relative;backdrop-filter:blur(2px);width:calc(100% - 20px)}\n@media (max-width:760px){main .card{padding:12px;font-size:18px}}\n';
  const large = rule.repeat(Math.ceil(12288 / Buffer.byteLength(rule)));
  assert.ok(Buffer.byteLength(large) >= 12288 && Buffer.byteLength(large) < 13000);
  const clean = F.sanitize(large);
  assert.equal(clean.dropped.length, 20); assert.ok(clean.css.includes('@media')); assert.ok(clean.css.includes('calc(100% - 20px)'));
  assert.equal((F.userCSS(clean.css).match(/@layer epoch-site-style/g) || []).length, 1);
  assert.ok(!/position:|backdrop-filter:/.test(clean.css));
  assert.ok(F.css('body{background:url("data:image/png;base64,aGVsbG8=")}').includes('data:image'));
  assert.throws(() => F.css('body{position:fixed}'), /No usable/);
  assert.throws(() => F.css('body{color:red}', ['p>span']), /injection marker/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w8-restyle-'));
  const disposers = [];
  let privateP;
  try {
    profiles.register({ isTest: true, userData: dir, root: dir, handle() {} }); await profiles.init(dir);
    const P = profiles.fallback(), sheets = new Map(); let next = 1, cssId = 0, active = 1, pair;
    const records = new Map();
    const makeWC = url => {
      const wc = new EventEmitter(); wc.url = url; wc.getURL = () => wc.url; wc.getTitle = () => 'Story'; wc.isDestroyed = () => !!wc.dead;
      wc.insertCSS = async css => { const id = ++cssId; sheets.set(id, { wc, css }); return id; };
      wc.removeInsertedCSS = async id => { sheets.delete(id); };
      wc.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => world === 1009 ? undefined : code.includes('safetyWatch') ? new Promise(() => {}) : true;
      return wc;
    };
    const m = {
      create(p) { const id = ++next; assert.equal(p.lazy, true); assert.equal(p.activate, false); records.set(id, { id, url: p.url, wc: makeWC(p.url) }); return id; },
      wcOf: id => records.get(id)?.wc,
      activeId: () => active, activate: id => { active = id; }, has: id => records.has(id),
      list: () => ({ tabs: [...records.values()].map(({ wc, ...r }) => r) }),
      pageFor: id => ({ safety() {}, frameUrls: () => [], exec: async () => ({ ok: true }) }),
      split(a, b, options) { pair = { left: a, right: b }; assert.equal(options.focus, 'right'); active = b; return { ok: true, ...pair }; },
      unsplit() { pair = null; }, close(id, opts) { assert.equal(opts.quiet, true); const wc = records.get(id).wc; records.delete(id); wc.dead = true; wc.emit('destroyed'); }
    };
    records.set(1, { id: 1, url: 'https://example.test/story', wc: makeWC('https://example.test/story') });
    disposers.push(styles.watch(P, 1, m.wcOf(1), () => {}, m));
    const t = () => m.list().tabs.find(t => t.id === 1), store = styles.of(P);
    for (const tainted of [false, true]) {
      const message = { id: 'reply', streaming: true }, decision = consent.turn({ chatId: 'chat', message, running: () => true, changed() {}, tainted: () => tainted });
      try {
        const tool = styles.ownerTurn(P, { m, t: t(), text: 'try again', state: { ownerMessage: 'try again', tabTainted: tainted, viewTainted: tainted }, consent: decision, read: async () => ({ page: { text: 'Translated story', structure: [{ tag: 'h1' }] } }) });
        assert.equal((await tool('context')).structure[0].tag, 'h1');
        const r = await tool('apply', { css: large }); assert.equal(r.dropped.length, 20);
        const oldId = store.state('example.test').draftId;
        await tool('apply', { css: 'body{color:blue}' });
        assert.notEqual(store.state('example.test').draftId, oldId);
        assert.equal(store.get('example.test').css, 'body{color:blue}');
        assert.equal(message.consentCards, undefined); assert.equal(sheets.size, 1);
        await assert.rejects(store.resolve('example.test', 'keep', oldId), /changed/);
        assert.equal(fs.existsSync(path.join(P.dir, 'site-styles.json')), false);
      } finally { decision.dispose(); }
    }
    const result = compare.toggle(m, t(), 'example.test'), original = result.tabId;
    assert.deepEqual(pair, { left: original, right: 1 });
    assert.equal(compare.bypassed(m, original, 'example.test'), true);
    assert.equal(compare.bypassed(m, 1, 'example.test'), false);
    assert.equal(compare.bypassed({}, original, 'example.test'), false);
    assert.equal(compare.bypassed(m, original, 'other.test'), false);
    disposers.push(styles.watch(P, original, m.wcOf(original), () => {}, m));
    m.wcOf(original).emit('did-finish-load'); await tick(); await tick();
    assert.equal([...sheets.values()].some(s => s.wc === m.wcOf(original)), false);
    await store.resolve('example.test', 'keep'); await store.draft('example.test', 'body{color:red}');
    m.wcOf(original).emit('did-finish-load'); await tick(); await tick();
    assert.equal([...sheets.values()].some(s => s.wc === m.wcOf(original)), false, 'saved styles and newer drafts both bypass reloads');
    const retired = m.wcOf(original); retired.dead = true; retired.emit('destroyed');
    assert.equal(compare.bypassed(m, original, 'example.test'), true, 'renderer replacement does not close the tab');
    records.get(original).wc = makeWC(t().url);
    disposers.push(styles.watch(P, original, m.wcOf(original), () => {}, m));
    m.wcOf(original).emit('did-finish-load'); await tick(); await tick();
    assert.equal([...sheets.values()].some(s => s.wc === m.wcOf(original)), false);
    active = original;
    const handlers = {}; styles.register({ handle: (name, fn) => { handlers[name] = fn; } });
    const meta = { profile: P, W: { tabs: m } };
    const bar = handlers['site-styles:state']({ tabId: original, url: t().url }, meta);
    assert.deepEqual(bar.target, { tabId: 1, url: t().url }); assert.equal(bar.comparing, true);
    await assert.rejects(handlers['site-styles:resolve']({ tabId: 1, url: t().url, op: 'compare', draftId: 'stale' }, meta), /Review/);
    await handlers['site-styles:resolve']({ tabId: 1, url: t().url, op: 'undo', draftId: bar.draftId }, meta);
    assert.equal(pair, null); assert.equal(records.has(original), false); assert.equal(active, 1); assert.equal(compare.bypassed(m, original, 'example.test'), false);
    for (let i = 0; i < 12; i++) { compare.toggle(m, t(), 'example.test'); compare.toggle(m, t(), 'example.test'); }
    assert.equal(m.wcOf(1).listenerCount('destroyed'), 1, 'Compare removes its owner listeners');
    const manual = compare.toggle(m, t(), 'example.test').tabId;
    m.close(manual, { quiet: true }); assert.equal(compare.active(m, 1), false); assert.equal(compare.bypassed(m, manual, 'example.test'), false);
    await store.draft('example.test', 'body{color:green}');
    const keeping = compare.toggle(m, t(), 'example.test').tabId;
    await handlers['site-styles:resolve']({ tabId: 1, url: t().url, op: 'keep', draftId: store.state('example.test').draftId }, meta);
    assert.equal(records.has(keeping), false); assert.equal(pair, null); assert.equal(store.state('example.test').saved, true);
    await regression('finding 5 Undo and Before remove the current sheet before a stalled renderer', async () => {
      await store.draft('example.test', 'body{color:blue}'); await store.resolve('example.test', 'keep');
      for (const op of ['undo', 'before']) {
        await store.draft('example.test', 'body{color:red}', store.beginReview('example.test'));
        const wc = m.wcOf(1), exec = wc.executeJavaScriptInIsolatedWorld, remove = wc.removeInsertedCSS, calls = [];
        let release;
        const stalled = new Promise(r => { release = r; }); let once = true;
        wc.removeInsertedCSS = id => { calls.push('remove'); return remove(id); };
        wc.executeJavaScriptInIsolatedWorld = (...a) => { calls.push('renderer'); if (once) { once = false; return stalled; } return exec(...a); };
        let first;
        try {
          const pending = op === 'undo' ? store.resolve('example.test', 'undo') : store.preview('example.test', true);
          await tick(); first = calls[0]; release(true); await pending;
        } finally { release(true); wc.executeJavaScriptInIsolatedWorld = exec; wc.removeInsertedCSS = remove; }
        assert.equal(first, 'remove', op + ' must retire red even when blue is enabled');
        assert.equal(store.get('example.test').css, 'body{color:blue}');
        if (op === 'before') { await store.preview('example.test', false); await store.resolve('example.test', 'undo'); }
      }
    });
    await translated(P, m, store);
    // Real owner apply path with synthetic capture/audit adapters; no Electron or page pixels.
    const R = require('../site-style-review'), realAudit = R.audit, realPictures = R.pictures;
    const base = { id: 1, visible: true, clipped: false, ratio: 21 };
    let scans = 0, reads = 0, captures = 0;
    R.audit = async (_wc, start) => { if (start) { scans = 0; return [base]; } scans++; return [{ ...base, ratio: scans === 2 ? 1 : 21 }]; };
    R.pictures = async (_wc, check) => { await check(); captures++; return [{ mime: 'image/jpeg', data: 'Zml4dHVyZQ==' }]; };
    try {
      await store.resolve('example.test', 'undo');
      const before = store.get('example.test').css, passes = [], evidence = [];
      const make = (extra = {}) => styles.ownerTurn(P, { m, t: t(), text: 'review fixture', state: { ownerMessage: 'review fixture' },
        read: async () => { reads++; return { page: {} }; }, progress: pass => passes.push(pass),
        revise: async e => { evidence.push(e); return { critique: 'Correct contrast.', done: false, css: e.pass === 1 ? 'body{color:white;background:white}' : 'body{color:black;background:white}' }; }, ...extra });
      const reviewedTurn = make();
      await reviewedTurn('apply', { css: 'body{color:blue}' });
      assert.deepEqual(passes, [1, 2, 3, null]); assert.equal(reads, 1, 'apply cannot bypass the guarded page read');
      assert.equal(captures, 4, 'one original and one current capture per pass');
      assert.equal(evidence[1].audit.ok, false); assert.equal(store.get('example.test').css, 'body{color:black;background:white}');
      assert.equal(sheets.size, 1, 'every pass retires its previous sheet');
      const draftA = store.state('example.test').draftId, rowA = store.draftRow('example.test');
      for (const stage of ['audit', 'capture']) {
        R.audit = async (_wc, start) => { if (stage === 'audit' && start) throw Error('Initial audit failed'); return [base]; };
        R.pictures = async () => { throw Error('Initial capture failed'); };
        // §162: a review that cannot run on the page no longer loses the restyle; it is applied unreviewed for Keep or Undo
        const earlier = store.get('example.test').css, css = 'body{color:' + (stage === 'audit' ? 'red' : 'green') + '}';
        const unreviewed = await make()('apply', { css });
        assert.equal(unreviewed.verified, false); assert.equal(unreviewed.passes, 0);
        assert.notEqual(store.state('example.test').draftId, draftA); assert.equal(store.get('example.test').css, css);
        await store.preview('example.test', true);
        assert.equal(store.get('example.test').css, earlier, 'Before is the look from before this turn');
        await store.preview('example.test', false);
      }
      await store.restore('example.test', rowA); // back to the reviewed draft for the checks below
      const exec = m.pageFor(1).exec;
      m.pageFor(1).exec = () => { throw Error('A redundant apply must not access a busy renderer'); };
      try { await assert.rejects(reviewedTurn('apply', { css: 'body{color:red}' }), /already been reviewed/); }
      finally { m.pageFor(1).exec = exec; }
      R.audit = async (_wc, start) => { if (start) { scans = 0; return [base]; } scans++; return [{ ...base, ratio: scans === 2 ? 1 : 21 }]; };
      R.pictures = async (_wc, check) => { await check(); captures++; return [{ mime: 'image/jpeg', data: 'Zml4dHVyZQ==' }]; };
      await store.preview('example.test', true); assert.equal(store.get('example.test').css, before);
      await store.preview('example.test', false); assert.equal(store.get('example.test').css, 'body{color:black;background:white}');
      await store.resolve('example.test', 'undo'); assert.equal(store.get('example.test').css, before);
      await assert.rejects(make({ canRead: () => false })('apply', { css: 'body{color:red}' }), /Page reading is off/);
      const rawInsert = m.wcOf(1).insertCSS;
      let failInsert = false;
      m.wcOf(1).insertCSS = async css => { assert.equal(sheets.size, 1, 'the previous sheet remains present until replacement'); if (failInsert) throw Error('Fixture insertion failure'); return rawInsert(css); };
      try {
        await assert.rejects(make({ revise: async () => { failInsert = true; return { critique: 'Revise.', done: false, css: 'body{color:red}' }; } })('apply', { css: 'body{color:blue}' }), /Could not apply/);
        assert.equal(store.get('example.test').css, 'body{color:blue}', 'a failed insertion retains the last good draft');
      } finally { m.wcOf(1).insertCSS = rawInsert; }
      await store.resolve('example.test', 'undo');
      const stop = new AbortController();
      await assert.rejects(make({ signal: stop.signal, revise: async () => { stop.abort(); return { critique: 'Done.', done: true }; } })('apply', { css: 'body{color:green}' }), /Stopped/);
      assert.equal(store.get('example.test').css, 'body{color:green}');
      await store.resolve('example.test', 'undo');
      await assert.rejects(make({ revise: async () => { await store.resolve('example.test', 'keep'); return { critique: 'Revise.', done: false, css: 'body{color:orange}' }; } })('apply', { css: 'body{color:blue}' }), /changed/);
      assert.equal(store.state('example.test').draft, false, 'a concurrent trusted Keep is never overwritten');
      await store.resolve('example.test', 'remove');
      const pageFor = m.pageFor; let armed = false;
      m.pageFor = id => { const pg = pageFor(id), exec = pg.exec; pg.exec = async (...a) => { if (armed) { armed = false; await store.resolve('example.test', 'keep'); } return exec(...a); }; return pg; };
      try {
        await assert.rejects(make({ revise: async () => { armed = true; return { critique: 'Revise.', done: false, css: 'body{color:orange}' }; } })('apply', { css: 'body{color:blue}' }), /changed/);
        assert.equal(store.state('example.test').draft, false, 'a Keep landing inside the safety guard stops the next pass');
        assert.equal(store.get('example.test').css, 'body{color:blue}');
      } finally { m.pageFor = pageFor; }
      for (const stage of ['guard1', 'guard2', 'read', 'consent']) await regression('finding 6 Keep during initial ' + stage, async () => {
        const raceP = stage === 'consent' ? profiles.ephemeral(P) : P, raceStore = styles.of(raceP);
        await raceStore.draft('example.test', 'body{color:purple}');
        const pageFor = m.pageFor; let guards = 0;
        const keep = () => raceStore.resolve('example.test', 'keep');
        m.pageFor = id => ({ ...pageFor(id), exec: async () => {
          if (++guards === (stage === 'guard1' ? 1 : stage === 'guard2' ? 2 : -1)) await keep();
          return { ok: true };
        } });
        try {
          const turn = styles.ownerTurn(raceP, { m, t: t(), text: 'race', state: { ownerMessage: 'race' },
            read: async () => { if (stage === 'read') await keep(); return { page: {} }; },
            prompt: async () => { await keep(); return 'yes'; }, revise: async () => ({ critique: 'Done.', done: true }) });
          await assert.rejects(turn('apply', { css: 'body{color:orange}' }), /changed/, 'a trusted Keep interrupts all initial awaits');
          assert.equal(raceStore.state('example.test').draft, false);
          assert.equal(raceStore.get('example.test').css, 'body{color:purple}');
        } finally { m.pageFor = pageFor; if (raceP !== P) profiles.dropEphemeral(raceP); }
      });
    } finally { R.audit = realAudit; R.pictures = realPictures; }
    await regression('finding 7 stale target refuses separately from accepted Undo', async () => {
      await store.draft('example.test', 'body{color:red}');
      const old = t().url, draftId = store.state('example.test').draftId;
      records.get(1).url = old + '#next'; m.wcOf(1).url = t().url;
      try {
        await assert.rejects(handlers['site-styles:resolve']({ tabId: 1, url: old, op: 'undo', draftId }, meta), /page changed/);
        assert.equal(store.state('example.test').draftId, draftId);
        await handlers['site-styles:resolve']({ tabId: 1, url: t().url, op: 'undo', draftId }, meta);
        assert.equal(store.state('example.test').draft, false, 'one current-target Undo succeeds');
      } finally { records.get(1).url = old; m.wcOf(1).url = old; }
    });
    privateP = profiles.ephemeral(P); let prompts = 0;
    const privateTool = styles.ownerTurn(privateP, { m, t: t(), text: 'try again', state: { ownerMessage: 'try again' }, prompt: async () => { prompts++; return 'yes'; }, read: async () => ({ page: {} }) });
    await privateTool('context'); await privateTool('context'); assert.equal(prompts, 1);
    assert.equal(fs.existsSync(path.join(privateP.dir, 'site-styles.json')), false);
  } finally { disposers.reverse().forEach(f => f()); if (privateP) profiles.dropEphemeral(privateP); fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(failures, [], 'restyle action regressions');
  console.log('w8 restyle self-check ok · no cards, partial CSS, injection refusals, 12 KB sheets, one draft, per-tab Compare and translated nodes');
})().catch(e => { console.error(e); process.exitCode = 1; });

async function translated(P, m, store) {
  const reading = require('../reading'), chat = require('../chat-store'), policy = require('../page-context');
  const wc = m.wcOf(1), originalExec = wc.executeJavaScriptInIsolatedWorld, originalOf = chat.of;
  class Element {
    constructor(tag) { this.nodeType = 1; this.tagName = tag; this.childNodes = []; this.isConnected = true; this.classList = []; this.attrs = {}; }
    append(n) { this.childNodes.push(n); n.parentElement = this; }
    closest() { return null; }
    getClientRects() { return [this.getBoundingClientRect()]; }
    getBoundingClientRect() { return { top: 0, bottom: 40, left: 0, right: 400 }; }
    getAttribute(k) { return this.attrs[k] || ''; }
    hasAttribute(k) { return k in this.attrs; }
    setAttribute(k, v) { this.attrs[k] = v; }
    get textContent() { return this.childNodes.map(n => n.nodeValue || n.textContent).join(''); }
  }
  const body = new Element('BODY'), html = new Element('HTML'), heading = new Element('H1'), node = { nodeType: 3, nodeValue: 'Bonjour le monde', isConnected: true };
  heading.id = 'title'; heading.append(node); body.append(heading); html.append(body);
  const doc = { body, documentElement: html, title: 'Journal', querySelectorAll: q => q === '*' ? [] : [heading], createTreeWalker(root) {
    const all = [], walk = n => { for (const c of n.childNodes || []) { all.push(c); walk(c); } }; walk(root);
    let i = 0; return { nextNode: () => all[i++] || null };
  } };
  let requests = 0, dissolves = 0, mutation;
  doc.createRange = () => { dissolves++; throw Error('Unrendered glyph fixture'); };
  const context = vm.createContext({ window: {}, document: doc, URL, location: { href: wc.getURL() }, NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 }, innerWidth: 800, innerHeight: 600,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', transform: 'none', writingMode: 'horizontal-tb', direction: 'ltr', opacity: '1', filter: 'none', overflow: 'visible' }),
    Highlight: class {}, matchMedia: () => ({ matches: false }),
    MutationObserver: class { constructor(cb) { mutation = cb; } observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} } });
  wc.mainFrame = { framesInSubtree: [] };
  wc.executeJavaScriptInIsolatedWorld = async (world, sources) => world === 1009 ? vm.runInContext(sources[0].code, context) : originalExec(world, sources);
  chat.of = profile => profile === P ? { requestText: async ({ text }) => {
    requests++; return JSON.stringify(JSON.parse(text).untrusted_page_data.map(r => ({ id: r.id, text: 'Hello world' })));
  } } : originalOf(profile);
  const stop = reading.watch(P, 1, wc, () => {});
  try {
    await reading.translate(P, { tabId: 1, language: 'en', start: true }, m);
    for (let i = 0; i < 20 && node.nodeValue !== 'Hello world'; i++) await tick();
    assert.equal(node.nodeValue, 'Hello world'); assert.equal(requests, 1); assert.equal(dissolves, 1, 'normal translation tries a glyph dissolve');
    const tool = styles.ownerTurn(P, { m, t: m.list().tabs.find(t => t.id === 1), text: 'cleaner', state: { ownerMessage: 'cleaner', tabTainted: true },
      read: async () => vm.runInContext(`(${policy.guardedRead})(${JSON.stringify(wc.getURL())},[],(${policy.refusal}),false,()=>({text:document.body.textContent}))`, context) });
    const outline = await tool('context'); assert.equal(outline.text, 'Hello world'); assert.equal(outline.structure[0].tag, 'h1');
    await tool('apply', { css: 'body{color:orange}h1{font-size:32px}' });
    assert.equal(node.nodeValue, 'Hello world'); assert.equal(heading.childNodes[0], node);
    const extra = { nodeType: 3, nodeValue: 'Une autre histoire', isConnected: true };
    heading.append(extra); mutation([{ target: heading, addedNodes: [extra] }]);
    for (let i = 0; i < 30 && extra.nodeValue !== 'Hello world'; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(extra.nodeValue, 'Hello world'); assert.equal(requests, 2);
    assert.equal(dissolves, 1, 'restyled translation never creates a glyph overlay for broad CSS to corrupt');
    await store.resolve('example.test', 'undo'); assert.equal(node.nodeValue, 'Hello world'); assert.equal(extra.nodeValue, 'Hello world'); assert.equal(requests, 2);
    await reading.translate(P, { tabId: 1, original: true }, m); assert.equal(node.nodeValue, 'Bonjour le monde');
  } finally { stop(); chat.of = originalOf; wc.executeJavaScriptInIsolatedWorld = originalExec; }
}
