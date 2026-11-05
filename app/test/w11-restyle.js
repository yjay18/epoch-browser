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
  await entered; stop.abort(); await assert.rejects(pending, { code: 'stopped' });
  assert.equal(restored, 'first', 'Stop does not wait for an unresponsive model');
  assert.deepEqual(R.parse('```json\n{"critique":"All pass","done":true}\n```'), { critique: 'All pass', done: true });
  assert.throws(() => R.parse('{"done":"yes"}'));
  assert.equal(R.contrast([0, 0, 0, 1], [255, 255, 255]), 21);
  assert.equal(R.contrast([255, 255, 255, 1], [255, 255, 255]), 1);
  assert.ok(R.contrast([0, 0, 0, .5], [255, 255, 255]) < 4.5);
  const original = [{ id: 1, visible: true, ratio: 21, clipped: false }];
  assert.equal(R.score([{ ...original[0], ratio: 7 }], original).ok, true, 'AA contrast may use a different palette');
  assert.equal(R.score([{ ...original[0], ratio: 2 }], original).ok, false);
  for (const change of [{ visible: false }, { clipped: true }]) assert.equal(R.score([{ ...original[0], ...change }], original).ok, false);
  assert.equal(R.score([{ ...original[0], clipped: true }], [{ ...original[0], clipped: true }]).ok, true, 'existing clipping is distinguished');
  // Execute the production probe in a tiny DOM, including transparent and translucent ancestor backgrounds.
  const body = { parentElement: null, style: { backgroundColor: 'rgb(255,255,255)' } };
  const text = { parentElement: body, isConnected: true, style: {}, closest: () => null, getBoundingClientRect: () => ({ width: 100, height: 20, left: 0, right: 100 }), clientWidth: 100, scrollWidth: 100 };
  const field = { closest: () => true };
  const context = vm.createContext({ globalThis: {}, innerWidth: 800, NodeFilter: { SHOW_TEXT: 4 }, document: { body, createTreeWalker() { const nodes = [{ parentElement: text, textContent: 'Fixture text' }, { parentElement: field, textContent: 'Never read' }]; let i = 0; return { nextNode() { this.currentNode = nodes[i++]; return !!this.currentNode; } }; } },
    getComputedStyle: el => ({ opacity: '1', display: 'block', visibility: 'visible', overflowX: 'visible', overflowY: 'visible', color: 'rgb(0,0,0)', backgroundColor: 'rgba(0,0,0,0)', ...el.style }) });
  const probe = start => JSON.parse(JSON.stringify(vm.runInContext(`(${R.probe})(${start}, (${R.contrast}))`, context)));
  const baseline = probe(true); assert.equal(baseline.length, 1); assert.equal(baseline[0].ratio, 21);
  text.style.color = 'rgb(255,255,255)'; assert.equal(R.score(probe(false), baseline).ok, false);
  text.style.color = 'rgb(0,0,0)'; body.style.opacity = '0'; assert.equal(R.score(probe(false), baseline).findings[0].issue, 'became invisible');
  body.style.opacity = '1'; text.style.overflowX = 'hidden'; text.scrollWidth = 140; assert.equal(R.score(probe(false), baseline).ok, false);
  const capture = require('../page-capture'), realCapture = capture.capture, wc = new (require('node:events').EventEmitter)();
  wc.getURL = () => 'https://fixture.test/story'; wc.isDestroyed = () => false;
  const scripts = []; wc.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => { assert.equal(world, 1001); scripts.push(code); return code.startsWith('({x:') ? { x: 0, y: 20, height: 600, long: true } : true; };
  let shots = 0;
  const image = { getSize: () => ({ width: 800 }), resize: () => image, toJPEG: () => Buffer.from('masked synthetic image') };
  capture.capture = async target => { assert.equal(target, wc); shots++; return image; };
  try {
    const pictures = await R.pictures(wc, async () => {});
    assert.equal(shots, 2); assert.equal(pictures.length, 2);
    assert.ok(scripts.some(s => s.includes('top:620'))); assert.ok(scripts.at(-1).includes('top:20'), 'the owner scroll position is restored');
    shots = 0;
    capture.capture = async () => { if (++shots === 2) throw Error('Fields moved'); return image; };
    await assert.rejects(R.pictures(wc, async () => {}), /Fields moved/);
    assert.ok(scripts.at(-1).includes('top:20'), 'a refused scrolled capture still restores scroll');
    const before = shots;
    await assert.rejects(R.pictures(wc, async () => { throw Error('Page reading is off'); }), /reading is off/);
    assert.equal(shots, before, 'no raw fallback after a permission refusal');
  } finally { capture.capture = realCapture; }
  console.log('w11 restyle self-check ok · bounded passes, Stop, rollback, review charges and computed audit');
})().catch(e => { console.error(e); process.exitCode = 1; });
