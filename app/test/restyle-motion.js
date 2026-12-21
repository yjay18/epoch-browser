// Synthetic page in an isolated VM, memory-only styles and identical masked captures. No Electron.
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const F = require('../site-style-format'), styles = require('../site-styles'), capture = require('../page-capture');
const first = '#orb{animation-duration:4s;animation-timing-function:ease-in-out}';
const revised = '#orb{animation-duration:6s;animation-timing-function:steps(6, end)}';
function grammar() {
  const values = {
    'animation-duration': '1.25s, 200ms', 'animation-delay': '-.3s, 0s',
    'animation-timing-function': 'cubic-bezier(.42, 0, .58, 1), steps(8, jump-end)',
    'animation-iteration-count': 'infinite, 2.5', 'animation-direction': 'alternate-reverse, normal',
    'animation-play-state': 'paused, running', 'animation-fill-mode': 'both, forwards',
    'transition-duration': '240ms', 'transition-delay': '-60ms',
    'transition-timing-function': 'linear(0, .3 40%, 1), ease-in-out'
  };
  const css = '@media (prefers-reduced-motion: no-preference){#orb{' +
    Object.entries(values).map(([k, v]) => k + ':' + v).join(';') + '}}';
  assert.deepEqual(F.sanitize(css), { css, dropped: [], hidden: [] });
  assert.equal((F.userCSS(css).match(/!important/g) || []).length, 10);
  assert.equal(F.css(revised), revised);
  assert.equal(F.css('#orb{transition-timing-function:CUBIC-BEZIER(0,0,1,1)!important}'),
    '#orb{transition-timing-function:CUBIC-BEZIER(0,0,1,1)!important}');
}
function exclusions() {
  const widget = require('../widget-design-css');
  assert.deepEqual(widget.sanitize('.orb{animation-duration:4s;transition-delay:1s;color:navy}'),
    { css: '.orb{color:navy}', dropped: ['animation-duration', 'transition-delay'] }, 'only site styles gain motion controls');
  for (const decl of ['animation:pulse 1s', 'animation-name:pulse', 'animation-timeline:auto', 'animation-range:normal',
    'transition:all 2s', 'transition-property:all', 'transform:scale(2)',
    'translate:1px', 'rotate:1deg', 'scale:2', 'position:fixed', 'z-index:3', 'pointer-events:none',
    'inset:0', 'top:0', 'left:0', 'right:0', 'bottom:0', 'inset-block:0', 'inset-inline:0',
    'animation-timing-function:var(--curve)', 'transition-delay:url(https://fixture.test/a)',
    'animation-timing-function:spring(1)', 'transition-timing-function:steps(attr(data-n))',
    'filter:linear(0,1)', 'color:cubic-bezier(0,0,1,1)', 'animation-delay:steps(2)']) {
    const mixed = F.sanitize('#orb{color:navy;' + decl + '}');
    assert.equal(mixed.css, '#orb{color:navy}', decl);
    assert.equal(mixed.dropped[0].property, decl.split(':')[0]);
    assert.throws(() => F.css('#orb{' + decl + '}'), { code: 'refused' });
  }
  for (const rule of ['@keyframes pulse{from{opacity:.3}to{opacity:1}}', '@-webkit-keyframes pulse{to{color:blue}}',
    '@media (min-width:1px){@keyframes pulse{to{color:blue}}}', '#orb::before{color:red}'])
    assert.equal(F.css(rule + 'p{color:navy}'), 'p{color:navy}');
  assert.throws(() => F.css('p{transition-behavior:allow-discrete}'), /injection marker/);
  assert.throws(() => F.css('p{animation-duration:1s/*comment*/}'), /injection marker/);
  assert.throws(() => F.css('p{animation-duration:1s}' + ' '.repeat(F.MAX)), /64 KB/);
}
const url = 'http://127.0.0.1:31001/motion', host = new URL(url).host;
const P = { id: 'synthetic-motion', dir: require('../paths').EPHEMERAL_ROOT };
function fixture(document, extra = {}) {
  const wc = Object.assign(new EventEmitter(), { getURL: () => url, getTitle: () => 'Motion', isDestroyed: () => false });
  const world = vm.createContext({ URL, location: { href: url }, document, ...extra });
  const pg = { exec: async code => vm.runInContext(code, world) };
  const m = { activeId: () => 1, wcOf: () => wc, pageFor: () => pg };
  const text = '/restyle slow down the orb';
  const turn = options => styles.ownerTurn(P, { m, t: { id: 1, url }, text, state: { ownerMessage: text },
    read: async () => ({ page: { url, text: 'Fixture', structure: [{ tag: 'main' }] } }), ...options });
  return { wc, m, world, turn };
}
async function context() {
  let animations = [], scans = 0, fields = [];
  const matches = new Map();
  const document = { title: 'Motion', getAnimations() { scans++; return animations; },
    querySelectorAll: s => s === '*' ? fields : matches.get(s) || [] };
  class CSSAnimation {
    constructor(target, name, playState = 'running') {
      this.playState = playState; this.animationName = name;
      this.effect = { target, getTiming: () => ({ easing: 'linear' }) };
    }
  }
  const element = (id, name) => ({ id, localName: 'span', classList: [], isConnected: true, getRootNode: () => document,
    closest: () => null, style: { animationName: name, animationDuration: '2s', animationTimingFunction: 'ease' } });
  const orb = element('orb', 'glow, spin, drift'), flare = element('strange:id', 'flare');
  const twin = element('unsafe,body', 'float'), other = element('', 'float');
  flare.classList = ['special:case', 'spark']; twin.classList = ['duplicate'];
  twin.previousElementSibling = other;
  matches.set('#orb', [orb]); matches.set('.spark', [flare]); matches.set('.duplicate', [other, twin]);
  matches.set('span:nth-child(2)', [twin]);
  orb.style.animationDuration = '1s, 450ms';
  orb.style.animationTimingFunction = 'cubic-bezier(0.1, 0, 0.9, 1), steps(4, end)';
  const pseudo = new CSSAnimation(orb, 'glow'); pseudo.effect.pseudoElement = '::before';
  animations = [pseudo, new CSSAnimation(orb, 'glow', 'paused'), new CSSAnimation(orb, 'spin'), new CSSAnimation(orb, 'drift'),
    new CSSAnimation(flare, 'flare'), new CSSAnimation(twin, 'float'), new CSSAnimation(orb, 'glow', 'finished'),
    new CSSAnimation(null, 'lost'), { playState: 'running', effect: { target: orb }, id: 'scripted' }];
  const { turn, wc } = fixture(document, { CSSAnimation, getComputedStyle: e => e.style });
  await assert.rejects(turn({ canRead: () => false })('context'), /reading is off/);
  await assert.rejects(turn({ read: async () => { throw Error('Read refused'); } })('context'), /Read refused/);
  assert.equal(scans, 0);
  const out = await turn()('context');
  assert.equal(out.host, host); assert.equal(out.structure[0].tag, 'main');
  assert.deepEqual(structuredClone(out.animations), [
    { selector: '#orb', name: 'spin', duration: '450ms', easing: 'steps(4, end)' },
    { selector: '#orb', name: 'drift', duration: '1s', easing: 'cubic-bezier(0.1, 0, 0.9, 1)' },
    { selector: '.spark', name: 'flare', duration: '2s', easing: 'ease' },
    { selector: 'span:nth-child(2)', name: 'float', duration: '2s', easing: 'ease' }
  ]);
  for (const { selector } of out.animations) assert.equal(F.css(selector + '{animation-duration:1s}'), selector + '{animation-duration:1s}');
  animations = Array.from({ length: 300 }, (_, i) => {
    const el = element('item' + i, 'pulse'); matches.set('#' + el.id, [el]); return new CSSAnimation(el, 'pulse');
  });
  const bounded = await turn()('context');
  assert.equal(bounded.animations.length, 20);
  assert.ok(JSON.stringify(await turn({ readBudget: 1800 })('context')).length <= 1800);
  const field = element('edit', 'pulse'), shadow = element('nested', 'pulse'), redacted = element('card-' + '7'.repeat(14), 'pulse');
  field.closest = () => field; shadow.getRootNode = () => ({});
  const unsupported = element('box-moz-binding', 'pulse');
  animations = [field, shadow, redacted, unsupported].map(el => {
    matches.set('#' + el.id, [el]);
    return new CSSAnimation(el, 'pulse');
  });
  assert.equal((await turn()('context')).animations.length, 0, 'skip private, unreachable or unusable selectors');
  const oversized = element('large', 'z'.repeat(5000)); matches.set('#large', [oversized]);
  animations = [new CSSAnimation(oversized, oversized.style.animationName)];
  assert.equal((await turn()('context')).animations.length, 0);
  const count = scans;
  fields = [{ tagName: 'INPUT', type: 'password', ownerDocument: { defaultView: { getComputedStyle: () => ({}) } },
    getAttribute: () => '', getClientRects: () => [] }];
  await assert.rejects(turn()('context'), /unavailable/);
  fields = [];
  await assert.rejects(turn({ read: async () => { wc.emit('did-navigate'); return { page: {} }; } })('context'), /changed/);
  let enabled = true;
  await assert.rejects(turn({ canRead: () => enabled, read: async () => { enabled = false; return { page: {} }; } })('context'), /reading is off/);
  assert.equal(scans, count);
  delete document.getAnimations;
  assert.equal((await turn()('context')).animations.length, 0);
}
async function frozen() {
  const sheets = new Map(), shots = [], body = { parentElement: null };
  let key = 0, frames = 0;
  const label = { tagName: 'P', isConnected: true, closest: () => null, parentElement: body, getAttribute: () => null,
    getBoundingClientRect: () => ({ left: 0, right: 80, width: 80, height: 20 }) };
  const doc = { title: 'Motion', body, documentElement: { scrollHeight: 2000 }, querySelectorAll: () => [],
    createTreeWalker() { const node = { parentElement: label, textContent: 'Motion' }; return { nextNode() {
      if (this.currentNode) return null; return this.currentNode = node;
    } }; } };
  const { turn, wc, world, m } = fixture(doc, {
    innerWidth: 800, innerHeight: 500, NodeFilter: { SHOW_TEXT: 4 }, scrollX: 0, scrollY: 10,
    requestAnimationFrame() { frames++; }, scrollTo({ top }) { world.scrollY = top; },
    getComputedStyle: () => ({ display: 'block', opacity: '1', visibility: 'visible', color: 'rgb(0,0,0)', backgroundColor: 'rgb(255,255,255)' })
  });
  wc.executeJavaScriptInIsolatedWorld = async (id, [{ code }]) => {
    assert.equal(id, 1001);
    if (code.includes('safetyWatch')) return new Promise(() => {});
    return vm.runInContext(code, world);
  };
  wc.insertCSS = async css => { sheets.set(++key, css); return key; };
  wc.removeInsertedCSS = async id => sheets.delete(id);
  const old = capture.capture, image = { resize: () => image, getSize: () => ({ width: 800 }), toJPEG: () => Buffer.from('same still') };
  capture.capture = async () => { shots.push(world.scrollY); return image; };
  const dispose = styles.watch(P, 1, wc, () => {}, m), store = styles.of(P);
  try {
    for (const passes of [2, 3]) {
      const progress = [], reviews = []; shots.length = 0;
      const tool = turn({ progress: n => progress.push(n), revise: async evidence => {
        assert.deepEqual(evidence.current, evidence.original);
        assert.equal(evidence.audit.ok, true);
        reviews.push(evidence.css);
        return passes === 2 ? { critique: 'Timing fits the request.', done: true }
          : { critique: 'Slow the existing motion.', done: false, css: revised };
      } });
      const result = await tool('apply', { css: first, hide: [] });
      assert.equal(result.passes, passes); assert.equal(result.verified, true);
      assert.deepEqual(progress, passes === 2 ? [1, 2, null] : [1, 2, 3, null]);
      assert.deepEqual(reviews, [first, passes === 2 ? first : revised]);
      assert.deepEqual(shots, Array(passes + 1).fill([10, 510]).flat());
      assert.equal(world.scrollY, 10); assert.equal(frames, 0);
      assert.deepEqual([...sheets.values()], [F.userCSS(passes === 2 ? first : revised)]);
      await store.resolve(host, 'undo', store.state(host).draftId);
      assert.equal(sheets.size, 0);
    }
  } finally { dispose(); capture.capture = old; }
}
(async () => {
  const failures = [];
  for (const check of [grammar, exclusions, context, frozen]) {
    let timer;
    try {
      await Promise.race([check(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Stalled')), 3000); })]);
      console.log(check.name, 'ok');
    } catch (e) { failures.push(e); console.error(check.name, e); }
    finally { clearTimeout(timer); }
  }
  styles.of.drop(P.id);
  if (failures.length) process.exitCode = 1;
  else console.log('Restyle motion self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
