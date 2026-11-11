// Pure controller, audit and capture-boundary regressions; no Electron, network or owner data.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm');
const R = require('../site-style-review');
async function loop(reviews, options = {}) {
  const controller = new AbortController(), applied = [], progress = [], charges = [];
  let css = 'original', scans = 0;
  const result = await R.run({ css: 'first', signal: controller.signal,
    progress: n => progress.push(n),
    apply: async value => { if (value === 'invalid') throw Error('Invalid CSS'); applied.push(value); css = value; return value; },
    inspect: async () => ({ audit: { ok: options.badAt !== ++scans }, original: ['original'], current: [css] }),
    revise: async evidence => { charges.push(0.02); if (options.cancel) controller.abort(); const next = reviews.shift(); if (next instanceof Error) throw next; return next; },
    restore: async good => { css = good || 'original'; }
  }).then(result => ({ result }), error => ({ error }));
  return { ...result, applied, progress, charges, css };
}
(async () => {
  const done = { done: true, critique: 'All rubric items pass.' }, revised = { done: false, critique: 'Improve spacing.', css: 'second' };
  let r = await loop([done, done]);
  assert.deepEqual(r.applied, ['first', 'first'], 'done on pass 1 cannot skip pass 2');
  assert.equal(r.result.passes, 2); assert.equal(r.charges.reduce((a, b) => a + b), .04, 'both review calls are billable');
  assert.equal(r.result.verified, true);
  { // no pass ever audits clean: the loop reports it unverified and offers no good sheet; site-styles keeps the applied draft for Keep or Undo
    let offered = 'unset';
    const none = await R.run({ css: 'first', apply: async value => value, inspect: async () => ({ audit: { ok: false } }),
      revise: async () => ({ done: false, critique: 'Still poor.', css: 'first' }), restore: async good => { offered = good; } });
    assert.equal(none.passes, 3); assert.equal(none.verified, false); assert.equal(offered, undefined);
  }
  r = await loop([revised, { ...revised, css: 'third' }]);
  assert.deepEqual(r.applied, ['first', 'second', 'third']); assert.equal(r.result.passes, 3); assert.equal(r.charges.length, 2);
  r = await loop([done, done], { badAt: 2 });
  assert.equal(r.result.passes, 3, 'audit failure overrides a premature done');
  r = await loop([revised, done], { cancel: true });
  assert.equal(r.error.code, 'stopped'); assert.deepEqual(r.applied, ['first']); assert.equal(r.css, 'first');
  r = await loop([revised, Error('Provider failed')], { badAt: 2 });
  assert.match(r.error.message, /Provider failed/); assert.equal(r.css, 'first', 'failed review restores the last audited good sheet');
  r = await loop([{ ...revised, css: 'invalid' }]); assert.equal(r.css, 'first');
  r = await loop([Error('Provider failed')], { badAt: 1 }); assert.equal(r.css, 'original');
  r = await loop([revised, { ...revised, css: 'third' }], { badAt: 3 }); assert.equal(r.css, 'second', 'a broken final pass rolls back');
  const stop = new AbortController(); let reviewing, restored;
  const entered = new Promise(r => { reviewing = r; });
  const pending = R.run({ css: 'first', signal: stop.signal, apply: async css => css, inspect: async () => ({ audit: { ok: true } }),
    revise: () => { reviewing(); return new Promise(() => {}); }, restore: async good => { restored = good; } });
  await entered; const stoppedAt = Date.now(); stop.abort(); await assert.rejects(pending, { code: 'stopped' });
  assert.ok(Date.now() - stoppedAt < 2000, 'Stop settles within two seconds');
  assert.equal(restored, 'first', 'Stop does not wait for an unresponsive model');
  assert.deepEqual(R.parse('```json\n{"critique":"All pass","done":true}\n```'), { critique: 'All pass', done: true });
  assert.throws(() => R.parse('{"done":"yes"}'));
  assert.equal(R.contrast([0, 0, 0, 1], [255, 255, 255]), 21);
  assert.equal(R.contrast([255, 255, 255, 1], [255, 255, 255]), 1);
  assert.ok(R.contrast([0, 0, 0, .5], [255, 255, 255]) < 4.5);
  const failures = [];
  const regression = async (name, test) => { try { await test(); } catch (error) { failures.push(name + ': ' + error.message); } };
  const original = [{ id: 1, visible: true, ratio: 21, clipped: false }];
  assert.equal(R.score([{ ...original[0], ratio: 7 }], original).ok, true, 'AA contrast may use a different palette');
  assert.equal(R.score([{ ...original[0], ratio: 2 }], original).ok, false);
  for (const change of [{ visible: false }, { clipped: true }]) assert.equal(R.score([{ ...original[0], ...change }], original).ok, false);
  assert.equal(R.score([{ ...original[0], clipped: true }], [{ ...original[0], clipped: true }]).ok, true, 'existing clipping is distinguished');
  await regression('B4 missing baseline content', () => {
    assert.equal(R.score([], original).ok, false, 'removed visible text invalidates the review');
    assert.equal(R.score([{ id: 2, visible: true, ratio: 21 }], original).ok, false, 'new text cannot stand in for a lost sample');
    assert.equal(R.score([], [{ ...original[0], visible: false }]).ok, false);
    assert.equal(R.score([{ id: 1, detached: true }], original).ok, false, 'detached placeholders cannot prove baseline coverage');
  });
  // Execute the production probe in a tiny DOM, including transparent and translucent ancestor backgrounds.
  const body = { parentElement: null, style: { backgroundColor: 'rgb(255,255,255)' } };
  const text = { parentElement: body, isConnected: true, tagName: 'P', getAttribute: () => null, childNodes: [{ nodeType: 3, textContent: 'Fixture text' }], style: {}, closest: () => null, getBoundingClientRect: () => ({ width: 100, height: 20, left: 0, right: 100 }), clientWidth: 100, scrollWidth: 100 };
  const field = { closest: () => true };
  let elements = [text, field], hideMatches = [];
  const protectedNode = selector => ({ matches: selectors => selectors.split(',').includes(selector), querySelector: () => null });
  text.matches = () => false; text.querySelector = () => null;
  class OffscreenCanvas {
    getContext(_kind, options) {
      assert.equal(options.colorSpace, 'srgb');
      return {
        set fillStyle(value) { if (value.startsWith('#') || value === 'oklch(1 0 0)') this.value = value; },
        get fillStyle() { return this.value; },
        clearRect() {}, fillRect() {}, getImageData() { return { data: [255, 255, 255, 255] }; }
      };
    }
  }
  const context = vm.createContext({ OffscreenCanvas, globalThis: {}, innerWidth: 800, NodeFilter: { SHOW_TEXT: 4 }, document: { body, querySelectorAll: () => hideMatches, createTreeWalker() { const nodes = elements.filter(el => el.isConnected !== false).map(el => ({ parentElement: el, textContent: 'Fixture text' })); let i = 0; return { nextNode() { this.currentNode = nodes[i++]; return !!this.currentNode; } }; } },
    getComputedStyle: el => ({ opacity: '1', display: 'block', visibility: 'visible', overflowX: 'visible', overflowY: 'visible', color: 'rgb(0,0,0)', backgroundColor: 'rgba(0,0,0,0)', ...el.style }) });
  const probe = (start, hide = []) => JSON.parse(JSON.stringify(vm.runInContext(`(${R.probe})(${start}, (${R.contrast}), ${JSON.stringify(hide)})`, context)));
  const baseline = probe(true); assert.equal(baseline.length, 1); assert.equal(baseline[0].ratio, 21);
  text.style.color = 'rgb(255,255,255)'; assert.equal(R.score(probe(false), baseline).ok, false);
  text.style.color = 'rgb(0,0,0)'; body.style.opacity = '0'; assert.equal(R.score(probe(false), baseline).findings[0].issue, 'became invisible');
  body.style.opacity = '1'; text.style.overflowX = 'hidden'; text.scrollWidth = 140; assert.equal(R.score(probe(false), baseline).ok, false);
  text.style.overflowX = 'visible'; text.scrollWidth = 100;
  await regression('B2 CSS Color 4', () => {
    text.style.color = 'rgb(255,255,255)'; text.style.backgroundColor = 'oklch(1 0 0)';
    assert.equal(probe(false)[0].ratio, 1, 'OKLCH white must be converted to sRGB white');
    assert.equal(R.score(probe(false), baseline).ok, false);
    text.style.backgroundColor = 'unsupported(255 255 255)';
    assert.equal(probe(false)[0].ratio, 0, 'unknown formats fail closed rather than borrowing their numeric components');
  });
  await regression('B3 ancestor group opacity', () => {
    const container = { parentElement: body, style: { opacity: '.5', backgroundColor: 'rgb(0,0,0)' } };
    text.parentElement = container; text.style.backgroundColor = 'rgba(0,0,0,0)'; text.style.color = 'rgb(255,255,255)';
    const row = probe(false)[0];
    assert.ok(Math.abs(row.ratio - 3.97665) < .001, 'half-opacity black group over white is below AA: ' + row.ratio);
    assert.equal(R.score([row], baseline).ok, false);
    container.style.opacity = '1'; text.style.opacity = '.5';
    assert.ok(probe(false)[0].ratio > 5, 'child opacity is applied before the opaque parent background');
    text.parentElement = body; text.style.opacity = '1';
  });
  text.style = {};
  await regression('finding 1 revealed hide content keeps baseline', () => {
    text.closest = selector => selector === '.ad' ? text : null;
    const before = probe(true, ['.ad']);
    assert.equal(before.length, 1, 'hide candidates retain their original measurements');
    text.style.display = 'none';
    assert.equal(probe(false, ['.ad'])[0].exempt, true);
    text.style.display = 'block'; text.style.color = 'rgb(255,255,255)';
    assert.equal(R.score(probe(false, ['.ad']), before).ok, false, 'revealed white-on-white text fails');
    text.style = {}; text.closest = () => null;
  });
  await regression('finding 2 newly matching hide content is exempt', () => {
    text.style = {}; text.closest = () => null;
    const readable = { ...text, style: {}, closest: () => null }; elements = [text, readable, field];
    try {
      const before = probe(true, ['.ad']);
      text.closest = selector => selector === '.ad' ? text : null; text.style.display = 'none';
      const rows = probe(false, ['.ad']);
      assert.equal(rows[0].exempt, true, 'retained baseline elements use the current hide exemption');
      assert.equal(R.score(rows, before).ok, true, 'the readable remainder and deliberately hidden paragraph pass');
    } finally { elements = [text, field]; text.style = {}; text.closest = () => null; }
  });
  await regression('finding 3 replacement beyond sample budget is inconclusive', () => {
    const before = probe(true);
    text.isConnected = false;
    const filler = () => ({ ...text, isConnected: true, style: {} });
    elements = [...Array.from({ length: 120 }, filler), { ...filler(), style: { color: 'rgb(255,255,255)' } }];
    const rows = probe(false);
    assert.ok(rows.some(r => r.detached));
    assert.equal(R.score(rows, before).ok, false, '120 readable fillers cannot replace lost baseline coverage');
    text.isConnected = true; elements = [text, field];
  });
  await regression('round 3 yes-cards DOM and stylesheet rewrites retain judged coverage', async () => {
    const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'e2eW7YesCards.js'), 'utf8');
    const pageStyle = { textContent: source.match(/<style>(.*?)<\/style>/s)[1] };
    const element = (tagName, textContent = '', parentElement = null) => ({
      tagName, textContent, parentElement, children: [], isConnected: true, style: {},
      get childNodes() { return [{ nodeType: 3, textContent: this.textContent }, ...this.children]; },
      getAttribute: () => null, closest: () => null,
      getBoundingClientRect: () => ({ width: 100, height: 20, left: 0, right: 100 }),
      clientWidth: 100, scrollWidth: 100
    });
    const body = element('BODY'), main = element('MAIN', '', body), button = element('BUTTON', 'Send', body);
    body.children = [main, button]; main.children = [element('H1', 'Changing story', main)];
    Object.defineProperty(main, 'innerHTML', { set(html) {
      for (const child of this.children) child.isConnected = false;
      this.children = [element('H1', html.match(/^<h1>(.*?)<\/h1>$/)[1], this)];
    } });
    let rewrite, applied = false;
    const document = {
      body, querySelector: selector => selector === 'main' ? main : pageStyle,
      createTreeWalker() {
        const texts = [];
        const visit = el => { if (el.textContent) texts.push({ parentElement: el, textContent: el.textContent }); for (const child of el.children) visit(child); };
        visit(body); let index = 0;
        return { nextNode() { this.currentNode = texts[index++]; return !!this.currentNode; } };
      }
    };
    const realm = vm.createContext({ document, window: {}, innerWidth: 800, NodeFilter: { SHOW_TEXT: 4 },
      setInterval(fn, ms) { assert.equal(ms, 150); rewrite = fn; },
      getComputedStyle: el => ({ opacity: '1', display: 'block', visibility: 'visible', overflowX: 'visible', overflowY: 'visible',
        color: el === body ? 'rgb(20,20,20)' : el.tagName === 'H1' ? applied ? 'rgb(220,130,80)' : 'rgb(30,30,30)' : 'rgb(20,20,20)',
        backgroundColor: el === body ? applied ? 'rgb(16,32,48)' : 'rgb(240,240,240)' : el === button ? 'rgb(239,239,239)' : 'rgba(0,0,0,0)', ...el.style }) });
    vm.runInContext(source.match(/<script>(.*?)<\/script>/s)[1], realm);
    const sample = start => JSON.parse(JSON.stringify(vm.runInContext(`(${R.probe})(${start}, (${R.contrast}))`, realm)));
    const before = sample(true); assert.equal(before.length, 2);
    const result = await R.run({ css: 'draft', apply: async css => { applied = true; return css; },
      inspect: async () => {
        pageStyle.textContent = 'page changed its stylesheet'; rewrite();
        assert.ok(pageStyle.textContent.includes('!important'), 'execute the actual fixture stylesheet rewrite');
        const rows = sample(false);
        assert.deepEqual(rows.map(row => row.id), before.map(row => row.id), 'replacement heading keeps its baseline slot');
        assert.equal(R.score(rows, before).ok, true, 'a readable re-render is judged rather than lost');
        return { audit: R.score(rows, before) };
      }, revise: async () => done, restore: async () => { applied = false; }
    });
    assert.equal(result.passes, 2); assert.equal(applied, true, 'readable rewrites retain the draft');
    assert.equal(realm.window.rewrites, 2);

    // Fill the ordinary sample before the real replacement: it must still be measured.
    main.children[0].isConnected = false;
    main.children = [...Array.from({ length: 120 }, (_, i) => element('H1', 'Readable filler ' + i, main)), element('H1', 'Changing story 3', main)];
    main.children.at(-1).style.color = 'rgb(16,32,48)';
    const rows = sample(false), audit = R.score(rows, before);
    assert.ok(rows.length <= 120, 'replacement prioritisation preserves the sample bound');
    assert.equal(rows.find(row => row.id === before[0].id).ratio, 1, 'judge the unreadable replacement beyond the fillers');
    assert.equal(audit.ok, false, 'readable fillers cannot manufacture coverage');
    assert.ok(audit.findings.some(f => f.issue === 'text contrast below 4.5:1'));
    assert.ok(rows.every(row => !row.detached), 'failure comes from judging the replacement, not dropping it');
  });
  await regression('finding 4 protected hide scope and empty audits fail closed', () => {
    for (const selector of ['html', 'body', 'main', '[role="main"]', '*', '.navigation', 'button', 'a[href]', '[tabindex]']) {
      hideMatches = selector === 'body' || selector === '*' ? [body] : selector === '.navigation'
        ? [{ matches: () => false, querySelector: selectors => selectors.split(',').includes('button') ? protectedNode('button') : null }]
        : [protectedNode(selector)];
      assert.throws(() => probe(true, [selector]), /hide|landmark|control/i, selector);
    }
    hideMatches = [text]; text.style = {}; text.closest = selector => selector === '.ad' ? text : null;
    const before = probe(true, ['.ad']); text.style.display = 'none';
    assert.equal(R.score(probe(false, ['.ad']), before).ok, false, 'an entirely exempt audit is inconclusive');
    assert.equal(R.score([]).ok, false, 'zero sampled text cannot pass');
    hideMatches = []; text.style = {}; text.closest = () => null;
  });
  await regression('finding 7 hidden Undo driver cannot conceal dropped clicks', async () => {
    const fs = require('node:fs'), path = require('node:path');
    const source = fs.readFileSync(path.join(__dirname, 'e2eW8Restyle.js'), 'utf8');
    const segment = source.slice(source.indexOf('    await page("history.pushState'), source.indexOf('    await reading.translate(P0, { tabId: web, original: true }'));
    for (const dropped of [true, false]) {
      let draft = true, clicks = 0, outcome, ready = false;
      await vm.runInNewContext('(async () => {' + segment + '})()', {
        base: 'http://fixture.test', host: 'fixture.test', web: 1,
        styles: { state: () => ({ draft }) },
        page: async () => true,
        S: async code => { if (code.includes('.click()')) { clicks++; if (!dropped || clicks > 1) draft = false; return true; } assert.match(code, /dataset\.url/, 'readiness is the bar target, not just sheet presence'); ready = true; return true; },
        until: async predicate => { for (let i = 0; i < 3; i++) if (await predicate()) return true; return false; },
        check: (_name, ok) => { outcome = ok; }, setTimeout: fn => { fn(); }
      });
      assert.equal(clicks, 1, 'poll only the state after one accepted owner action');
      assert.equal(ready, true, 'wait for the bar target before clicking');
      assert.equal(outcome, !dropped, 'dropping the sole Undo must fail the hidden expectation');
    }
  });
  const capture = require('../page-capture'), realCapture = capture.capture, wc = new (require('node:events').EventEmitter)();
  wc.getURL = () => 'https://fixture.test/story'; wc.isDestroyed = () => false;
  const scripts = []; wc.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => { assert.equal(world, 1001); scripts.push(code); return code.startsWith('({x:') ? { x: 0, y: 20, height: 600, long: true } : true; };
  let shots = 0;
  const image = { getSize: () => ({ width: 800 }), resize: () => image, toJPEG: () => Buffer.from('masked synthetic image') };
  capture.capture = async target => { assert.equal(target, wc); shots++; return image; };
  await regression('B1 forged frame enumeration', async () => {
    const main = {}, child = { detached: false, executeJavaScript: async code => {
      return vm.runInNewContext(code, { document: { querySelectorAll: () => [] }, innerWidth: 800, innerHeight: 600 });
    } };
    main.framesInSubtree = [main, child];
    assert.equal(await capture.framesSensitive({ mainFrame: main }), true, 'a main-world empty result cannot attest that embedded fields are safe');
    main.framesInSubtree = [main]; assert.equal(await capture.framesSensitive({ mainFrame: main }), false);
  });
  try {
    const pictures = await R.pictures(wc, async () => {});
    assert.equal(shots, 2); assert.equal(pictures.length, 2);
    assert.ok(scripts.some(s => s.includes('top:620')));
    await regression('A hidden capture paint', () => {
      const scroll = scripts.find(s => s.includes('top:620'));
      const result = vm.runInNewContext(scroll, { scrollTo() {}, requestAnimationFrame() {} });
      assert.equal(result, true, 'capture must proceed when hidden animation frames never fire');
    });
    assert.ok(scripts.at(-1).includes('top:20'), 'the owner scroll position is restored');
    shots = 0;
    capture.capture = async () => { if (++shots === 2) throw Error('Fields moved'); return image; };
    await assert.rejects(R.pictures(wc, async () => {}), /Fields moved/);
    assert.ok(scripts.at(-1).includes('top:20'), 'a refused scrolled capture still restores scroll');
    const before = shots;
    await assert.rejects(R.pictures(wc, async () => { throw Error('Page reading is off'); }), /reading is off/);
    assert.equal(shots, before, 'no raw fallback after a permission refusal');
  } finally { capture.capture = realCapture; }
  assert.deepEqual(failures, [], 'review regressions');
  console.log('w11 restyle self-check ok · bounded passes, Stop, rollback, review charges and computed audit');
})().catch(e => { console.error(e); process.exitCode = 1; });
