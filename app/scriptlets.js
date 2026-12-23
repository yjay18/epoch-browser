// Epoch's scriptlets: the table of names, aliases and trust for `##+js(name, args…)` filters, and their self-check.
// Area: privacy-blocking. Contract: ARCHITECTURE.md 33. The functions themselves run in pages and live in preload-page.js
// (`scriptlets` part of inPage); they were written clean-room from uBlock's wiki "Resources Library" page (provenance in
// 33.4), never from uBlock's, AdGuard's or Brave's code. Main sends a frame only names from this table and strings.
'use strict';

const LIB = Object.freeze({
  'set-constant': { aliases: ['set'] },
  'abort-on-property-read': { aliases: ['aopr'] },
  'abort-on-property-write': { aliases: ['aopw'] },
  'abort-current-script': { aliases: ['acs', 'abort-current-inline-script', 'acis'] },
  'abort-on-stack-trace': { aliases: ['aost'] },
  'no-window-open-if': { aliases: ['nowoif', 'prevent-window-open', 'window.open-defuser'] },
  'no-setTimeout-if': { aliases: ['nostif', 'setTimeout-defuser', 'prevent-setTimeout'] },
  'no-setInterval-if': { aliases: ['nosiif', 'setInterval-defuser', 'prevent-setInterval'] },
  'no-requestAnimationFrame-if': { aliases: ['norafif', 'prevent-requestAnimationFrame'] },
  'adjust-setTimeout': { aliases: ['nano-setTimeout-booster', 'nano-stb'] },
  'adjust-setInterval': { aliases: ['nano-setInterval-booster', 'nano-sib'] },
  'addEventListener-defuser': { aliases: ['aeld', 'prevent-addEventListener'] },
  'remove-node-text': { aliases: ['rmnt'] },
  'replace-node-text': { aliases: ['rpnt', 'trusted-replace-node-text', 'trusted-rpnt'], trusted: true },
  'no-fetch-if': { aliases: ['prevent-fetch'] },
  'no-xhr-if': { aliases: ['prevent-xhr'] },
  'noeval-if': { aliases: ['prevent-eval-if'] },
  'noeval': { aliases: [] },
  'json-prune': { aliases: [] },
  'json-prune-fetch-response': { aliases: [] },
  'json-prune-xhr-response': { aliases: [] },
  'remove-attr': { aliases: ['ra'] },
  'remove-class': { aliases: ['rc'] },
  'set-attr': { aliases: [] },
  'href-sanitizer': { aliases: [] },
  'remove-cookie': { aliases: ['cookie-remover'] },
  'set-cookie': { aliases: [] },
  'set-local-storage-item': { aliases: [] },
  'set-session-storage-item': { aliases: [] },
  'nowebrtc': { aliases: [] },
  'prevent-innerHTML': { aliases: [] },
  'refresh-defuser': { aliases: ['prevent-refresh'] },
  'disable-newtab-links': { aliases: [] },
  'media-ad-skip': { aliases: [] }, // Epoch's own (167): main adds it for YouTube hosts
});
const NAMES = new Map();
for (const [n, s] of Object.entries(LIB)) for (const a of [n, ...s.aliases]) NAMES.set(a, n);

/** The canonical name for a filter's scriptlet name or alias ('set', 'set.js', 'set-constant'), else undefined. */
const canonical = name => NAMES.get(String(name || '').trim().replace(/\.js$/, ''));
/** May a list with this id use the scriptlet? Trusted ones only from the uBlock lists (as uBlock trusts only its own). */
const allowed = (name, listId) => { const c = canonical(name); return !!c && (!LIB[c].trusted || /^ublock-/.test(String(listId))); };
/** Is it a trusted scriptlet (a code-execution primitive only uBlock's own lists may use)? */
const trusted = name => { const c = canonical(name); return !!c && !!LIB[c].trusted; };

/**
 * Ghostery's Resources, by name only: lets the engine match `#@#+js(…)` exceptions written with an alias. The bodies stay
 * empty: Epoch never runs Ghostery's assembled script strings (its arguments are pasted into a template literal unescaped).
 */
const resources = () => Object.entries(LIB).map(([n, s]) => ({ name: n + '.js', aliases: s.aliases.map(a => a + '.js'), body: '', dependencies: [] }));

/** A frame's calls as main sends them: canonical names, string arguments, no duplicates. @param {{name, args: string[]}[]} list */
function calls(list) {
  const seen = new Set(), out = [];
  for (const c of list || []) {
    const n = canonical(c && c.name), args = Array.isArray(c && c.args) ? c.args.map(a => String(a)) : [];
    const key = JSON.stringify([n, args]);
    if (n && !seen.has(key)) { seen.add(key); out.push([n, args]); }
  }
  return out;
}

module.exports = { LIB, canonical, allowed, trusted, resources, calls };

// `node scriptlets.js`: one check per scriptlet in a fake page (node:vm), plus coverage of the shipped lists.
if (require.main === module) (async () => {
  const assert = require('node:assert'), vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

  /** A minimal page: window (the context's global), document with cookies, currentScript and events, storage, timers. */
  function page(host = 'site.test', extra = {}) {
    const timers = [], jar = new Map(), evs = {};
    class Store { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
    const mkStore = () => new Proxy(new Store(), { ownKeys: t => [...t.m.keys()], getOwnPropertyDescriptor: (t, k) => t.m.has(k) ? { enumerable: true, configurable: true, value: t.m.get(k) } : undefined });
    const listeners = new Map();
    class ET { addEventListener(t, f) { (listeners.get(this) || listeners.set(this, []).get(this)).push([t, f]); } dispatchEvent(e) { for (const [t, f] of listeners.get(this) || []) if (t === e.type) f.call(this, e); if (this && typeof this['on' + e.type] === 'function') this['on' + e.type](e); return true; } }
    class Doc extends ET { get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join('; '); } set cookie(c) {
      const [kv, ...attrs] = c.split(';'), i = kv.indexOf('='), k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
      evs.cookies = (evs.cookies || []).concat(c);
      if (attrs.some(a => /max-age=0/i.test(a))) jar.delete(k); else jar.set(k, v); } }
    const document = new Doc();
    Object.assign(document, { readyState: 'loading', currentScript: null });
    class PageResponse extends Response {} // the page's own: wrapping its json() never touches Node's
    const g = vm.createContext({ console, URL, atob, Response: PageResponse, Blob, Event, DOMException });
    vm.runInContext('this.window = this; this.top = this;', g);
    const Node = function Node() {};
    Object.defineProperty(Node.prototype, 'textContent', { configurable: true, get() { return this._t || ''; }, set(v) { this._t = String(v); } });
    Object.assign(g, { document, Document: Doc, EventTarget: ET, Node, location: { hostname: host, href: `https://${host}/page`, reload() { evs.reloads = (evs.reloads || 0) + 1; } },
      localStorage: mkStore(), sessionStorage: mkStore(), evs, timers,
      setTimeout: (f, ms) => { timers.push({ f, ms, kind: 'timeout' }); return timers.length; }, setInterval: (f, ms) => { timers.push({ f, ms, kind: 'interval' }); return timers.length; },
      requestAnimationFrame: f => { timers.push({ f, kind: 'raf' }); return timers.length; }, stop: () => { evs.stopped = true; },
      eval: s => `ran:${s}`, open: (...a) => { evs.opened = a; return 'win'; }, fetch: async () => new PageResponse('{"ads":1,"keep":2}', { status: 200 }), ...extra });
    // a small DOM: elements, querySelectorAll from a registry (g.dom[selector]), MutationObservers the test feeds (g.mos)
    class Element extends Node {
      constructor(name, attrs = {}, text = '') { super(); this.nodeName = name.toUpperCase(); this.a = { ...attrs }; this._t = text;
        this.classList = { remove: c => { this.a.class = (this.a.class || '').split(' ').filter(x => x && x !== c).join(' '); } }; }
      getAttribute(k) { return k in this.a ? this.a[k] : null; } setAttribute(k, v) { this.a[k] = String(v); } removeAttribute(k) { delete this.a[k]; }
      hasAttribute(k) { return k in this.a; } get href() { return new URL(this.a.href, g.location.href).href; }
      closest(sel) { return sel === 'a[target]' && this.nodeName === 'A' && 'target' in this.a ? this : null; }
      matches(sel) { return (g.dom[sel] || []).includes(this); }
    }
    const mos = [];
    class MutationObserver { constructor(cb) { this.cb = cb; this.on = false; mos.push(this); } observe() { this.on = true; } disconnect() { this.on = false; } }
    document.querySelectorAll = sel => g.dom[sel] || [];
    Object.assign(g, { Element, MutationObserver, mos, dom: {}, CSS: { escape: x => x }, feed: n => { for (const m of mos) if (m.on) m.cb([{ target: document, addedNodes: [n] }]); } });
    Object.setPrototypeOf(g, ET.prototype); // window is an EventTarget
    return g;
  }
  /** Run calls through the real build output in a page; returns the page. */
  // the page side exactly as the preload runs it: inPage's source, called with the frame's calls as cloned data
  const { inPage } = require('./preload-page');
  const inject = (g, host, list) => vm.runInContext(`(${inPage})(${JSON.stringify({ ghost: false, chromeFull: null, scriptlets: { host, calls: list } })})`, g);
  const run = (list, g = page(), host = 'site.test') => { const l = calls(list); assert.ok(l.length, 'known calls'); inject(g, host, l); return g; };
  const ev = (g, s) => vm.runInContext(s, g);
  const throwsRef = (g, s) => { try { ev(g, s); return false; } catch (e) { return e && e.name === 'ReferenceError' && /^epoch/.test(e.message); } };

  let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

  // the part: only on the host main chose them for; arguments travel as data (a backtick or quote never becomes code)
  { const g = page('other.test'); inject(g, 'site.test', calls([{ name: 'set', args: ['a', 'true'] }])); ok(ev(g, 'typeof a') === 'undefined', 'another host: nothing runs'); }
  { const g = page(); inject(g, 'site.test', [['nope', ['a']], ['set-constant', 'not-a-list'], ['set-constant', ['b', 'true']]]); ok(ev(g, 'typeof a') === 'undefined' && ev(g, 'b') === true, 'an unknown name or bad data is skipped, the rest run'); }
  { const g = page(); Object.defineProperty(g.Document.prototype, 'body', { configurable: true, get: () => null }); run([{ name: 'set', args: ['document.body.x', 'true'] }], g);
    ok(!Object.getOwnPropertyDescriptor(g.document, 'body'), 'a chain never shadows a built-in getter that is still null'); }
  { const g = run([{ name: 'set', args: ['x`);globalThis.pwn=1;(`', 'true'] }, { name: 'set', args: ['y"]);pwn=1;//', 'true'] }]); ok(ev(g, 'typeof pwn') === 'undefined', 'arguments are data'); }
  assert.deepStrictEqual(calls([{ name: 'nope', args: [] }, { name: 'set.js', args: ['a', 1] }, { name: 'set-constant', args: ['a', '1'] }]), [['set-constant', ['a', '1']]], 'only known names, strings, no duplicates');
  const part = fs.readFileSync(path.join(__dirname, 'preload-page.js'), 'utf8');
  for (const name of Object.keys(LIB)) assert.ok(part.includes(`'${name}': `), `preload-page.js runs ${name}`);
  assert.strictEqual(canonical('set.js'), 'set-constant'); assert.strictEqual(canonical('nostif'), 'no-setTimeout-if'); assert.strictEqual(canonical('trusted-set'), undefined);
  assert.ok(allowed('rpnt', 'ublock-filters') && !allowed('rpnt', 'easylist') && allowed('set', 'easylist') && !allowed('x', 'ublock-filters'));

  // set-constant: values, chains (also before they exist), kinds, as, runAt
  { const g = page(); ev(g, 'window.num = 5; window.fn = function(){}; window.cfg = {}; window.fnum = 3');
    run([['set', 'flag', 'false'], ['set', 'num', '0'], ['set', 'fn', 'noopFunc'], ['set', 'cfg.ads.on', 'true'], ['set', 'later.deep', "''"], ['set', 'num2', '-1'],
      ['set', 'tf', 'trueFunc'], ['set', 'arr', '[]'], ['set', 'obj', '{}'], ['set', 'nul', 'null'], ['set', 'fnum', 'noopFunc'], ['set', 'bad', 'alert(1)'],
      ['set', 'asf', 'true', 'as', 'function'], ['set', 'late', 'true', 'runAt', 'interactive']].map(([a, ...r]) => ({ name: a, args: r })), g);
    ev(g, 'flag = true; cfg.ads = {}; later = { deep: "x" }');
    ok(ev(g, `flag === false && num === 0 && fn() === undefined && cfg.ads.on === true && later.deep === '' && num2 === -1 && tf() === true
      && Array.isArray(arr) && typeof obj === 'object' && nul === null && fnum === 3 && typeof bad === 'undefined' && asf() === true && typeof late === 'undefined'`), 'set-constant');
    g.document.dispatchEvent({ type: 'DOMContentLoaded' }); ok(ev(g, 'late === true'), 'set-constant runAt'); }

  // 452: a name the page has not used stays out of its loops (Imgur's loop over an object met adsEnabled and drew nothing);
  // one the page writes is listed as its own would be, and a name that was there keeps its setting
  { const g = page(); ev(g, `window.list = o => { const r = []; for (const k in o) { o[k]; r.push(k); } return r.join(); }; window.cfg = { on: 1 }; Object.defineProperty(cfg, 'quiet', { configurable: true, value: 1 })`);
    run([['set', 'Object.prototype.adsEnabled', 'false'], ['set', 'Object.prototype.ads.off', 'true'], ['aopr', 'Object.prototype.loadAds'], ['aost', 'Object.prototype.stage', '/./'],
      ['aopw', 'cfg.pop'], ['set', 'cfg.on', '2'], ['set', 'cfg.quiet', '2'], ['set', 'cfg.later.deep', 'true'], ['set', 'cfg.flag', 'false']].map(([a, ...r]) => ({ name: a, args: r })), g);
    ok(ev(g, `({}).adsEnabled === false && list({ a: 1 }) === 'a' && list([7]) === '0' && Object.keys(Object.prototype).length === 0`), 'a name set on every object stays out of loops');
    ok(ev(g, `list(cfg) === 'on' && cfg.on === 2 && cfg.quiet === 2`), 'a name set on one object too; one that was there keeps its setting');
    ev(g, `cfg.later = {}; cfg.flag = true; ({}).adsEnabled = true; ({}).ads = {}`); ok(throwsRef(g, 'cfg.pop = 1'), 'aopw still throws');
    ok(ev(g, `list(cfg) === 'on,later,flag' && cfg.later.deep === true && cfg.flag === false && list({ a: 1 }) === 'a'`), 'a name the page writes is listed (e2eScriptlets has the same for window)');
    ok(ev(g, `Object.freeze(cfg); cfg.later = { b: 1 }; cfg.later.deep === true`), 'a write to an object frozen since does not throw'); }

  // abort-on-property-read / -write
  { const g = run([{ name: 'aopr', args: ['adb.check'] }, { name: 'aopw', args: ['popunder'] }]);
    ev(g, 'window.adb = {}'); ok(throwsRef(g, 'adb.check') && ev(g, 'typeof adb') === 'object', 'aopr: reading the chain throws');
    ok(throwsRef(g, 'popunder = 1') && ev(g, 'typeof popunder') === 'undefined', 'aopw: writing throws'); }

  // abort-current-script: only an inline script whose text matches
  { const g = run([{ name: 'acs', args: ['document.title2', 'adblock'] }]);
    const scr = (text, src) => ({ nodeName: 'SCRIPT', _t: text, getAttribute: k => k === 'src' ? src || null : null, __proto__: g.Node.prototype });
    ev(g, 'document.title2 = "t"');
    g.document.currentScript = scr('if (adblock) {}'); ok(throwsRef(g, 'document.title2'), 'acs: a matching inline script');
    g.document.currentScript = scr('render()'); ok(ev(g, 'document.title2') === 't', 'acs: another script reads it');
    g.document.currentScript = scr('', 'https://cdn.test/adblock.js'); ok(ev(g, 'document.title2') === 't', 'acs: never an external file');
    g.document.currentScript = scr('', 'data:text/javascript,adblock()'); ok(throwsRef(g, 'document.title2'), 'acs: a data: script is inline'); }

  // abort-on-stack-trace
  { const g = run([{ name: 'aost', args: ['Math.random', 'evalmachine'] }, { name: 'aost', args: ['Math.max', 'nothing-here'] }, { name: 'aost', args: ['Math.min', '!nothing-here'] }]);
    ok(throwsRef(g, 'Math.random') && ev(g, 'typeof Math.max') === 'function', 'aost: the stack decides');
    ok(throwsRef(g, 'Math.min'), 'aost: "!" inverts'); }

  // the timers: no-setTimeout-if, no-setInterval-if, no-requestAnimationFrame-if, adjust-setTimeout, adjust-setInterval
  { const g = run([['nostif', 'adblock'], ['nostif', '', '3000-'], ['nosiif', '!keep', '500'], ['norafif', 'ad'], ['nano-stb', 'countdown', '1000', '0.02']].map(([a, ...r]) => ({ name: a, args: r })));
    ev(g, `setTimeout(function adblock(){}, 10); setTimeout(function fine(){}, 10); setTimeout(function x(){}, 5000); setInterval(function drop(){}, 500); setInterval(function keep(){}, 500);
      setInterval(function drop(){}, 600); requestAnimationFrame(function ad(){}); setTimeout(function countdown(){}, 1000);`);
    const t = g.timers.map(x => [x.kind, String(x.f).replace(/\s+/g, ''), x.ms]);
    ok(t[0][1] === 'function(){}' && t[1][1] === 'functionfine(){}', 'nostif: a matching callback');
    ok(t[2][1] === 'function(){}', 'nostif: a delay range');
    ok(t[3][1] === 'function(){}' && t[4][1] === 'functionkeep(){}' && t[5][1] === 'functiondrop(){}', 'nosiif: "!" and an exact delay');
    ok(t[6][1] === 'function(){}', 'norafif');
    ok(t[7][2] === 20, 'nano-stb: 1000 ms x 0.02'); }
  { const g = run([{ name: 'nano-sib', args: [] }]); ev(g, 'setInterval(function(){}, 1000); setInterval(function(){}, 999)'); ok(g.timers[0].ms === 50 && g.timers[1].ms === 999, 'adjust-setInterval defaults');
    const h = run([{ name: 'nano-sib', args: ['', '*', '100'] }]); ev(h, 'setInterval(function(){}, 7)'); ok(h.timers[0].ms === 350, 'adjust-setInterval: * and a boost kept within 50x'); }

  // no-window-open-if
  { const g = run([{ name: 'nowoif', args: ['/ads|pop/'] }]); ok(ev(g, `open('https://pop.test/') === null && open('https://news.test/') === 'win'`), 'nowoif');
    const h = run([{ name: 'nowoif', args: [] }]); ok(ev(h, `open('https://any.test/') === null`), 'nowoif: no arguments prevents every pop-up'); }

  // addEventListener-defuser
  { const g = run([{ name: 'aeld', args: ['load', 'adblock'] }, { name: 'aeld', args: ['/^scroll$/', ''] }]);
    ev(g, `window.hits = []; addEventListener('load', function adblock(){ hits.push('a'); }); addEventListener('load', function ok(){ hits.push('b'); });
      addEventListener('scroll', () => hits.push('c')); dispatchEvent({ type: 'load' }); dispatchEvent({ type: 'scroll' });`);
    ok(ev(g, `hits.join() === 'b'`), 'aeld'); }

  // no-fetch-if
  { const g = run([{ name: 'no-fetch-if', args: ['googlesyndication method:GET', 'emptyObj', '{"type":"cors"}'] }]);
    ok(await ev(g, `fetch('https://pagead2.googlesyndication.com/x').then(r => r.text().then(t => t + '|' + r.type + '|' + r.url))`) === '{}|cors|https://pagead2.googlesyndication.com/x', 'no-fetch-if: a stand-in response');
    ok(await ev(g, `fetch('https://pagead2.googlesyndication.com/x', { method: 'POST' }).then(r => r.text())`) === '{"ads":1,"keep":2}', 'no-fetch-if: every condition must hold'); }

  // no-xhr-if
  { const g = page(); class XHR extends g.EventTarget { open(m, u) { this.u = u; } send() { this.sent = true; } get responseType() { return ''; } }
    Object.assign(g, { XMLHttpRequest: XHR, ProgressEvent: Event }); run([{ name: 'no-xhr-if', args: ['doubleclick', 'true'] }], g);
    ev(g, `window.x = new XMLHttpRequest(); x.onload = () => { window.loaded = x.status + ':' + x.responseText.length; }; x.open('GET', 'https://ad.doubleclick.net/a'); x.send();
      window.y = new XMLHttpRequest(); y.open('GET', 'https://ok.test/'); y.send();`);
    g.timers.at(-1).f(); ok(ev(g, `!x.sent && y.sent && loaded === '200:10' && x.readyState === 4`), 'no-xhr-if'); }

  // noeval-if, noeval
  { const g = run([{ name: 'noeval-if', args: ['/chp_?ad/'] }]); ok(ev(g, `eval('chp_ad()') === undefined && eval('1') === 'ran:1'`), 'noeval-if');
    const h = run([{ name: 'noeval', args: [] }]); ok(ev(h, `eval('1') === undefined`), 'noeval'); }

  // json-prune, json-prune-fetch-response
  { const g = run([{ name: 'json-prune', args: ['playerAds data.[].ad items.[-].sponsor', 'playerAds'] }]);
    ok(ev(g, `JSON.stringify(JSON.parse('{"playerAds":1,"keep":1,"data":[{"ad":1,"v":1}],"items":[{"sponsor":1},{"v":2}]}'))`) === '{"keep":1,"data":[{"v":1}],"items":[{"v":2}]}', 'json-prune: paths, [] and [-]');
    ok(ev(g, `JSON.stringify(JSON.parse('{"other":1,"data":[{"ad":1}]}'))`) === '{"other":1,"data":[{"ad":1}]}', 'json-prune: only when the needed paths are there');
    const h = run([{ name: 'json-prune-fetch-response', args: ['ads', '', 'propsToMatch', '/api/'] }]);
    ok(await ev(h, `fetch('https://site.test/api/feed').then(r => r.json()).then(j => JSON.stringify(j))`) === '{"keep":2}'
      && await ev(h, `fetch('https://site.test/other').then(r => r.text())`) === '{"ads":1,"keep":2}', 'json-prune-fetch-response'); }

  // json-prune-xhr-response
  { const proto = { open(m, u) { this.u = u; }, send() {} };
    for (const [k, get] of [['readyState', () => 4], ['responseType', () => ''], ['response', function () { return this._r; }], ['responseText', function () { return this._r; }]]) Object.defineProperty(proto, k, { configurable: true, get });
    function XHR() { this._r = '{"ads":[1],"v":1}'; } XHR.prototype = proto;
    const g = run([{ name: 'json-prune-xhr-response', args: ['ads', '', 'propsToMatch', 'feed'] }], page('site.test', { XMLHttpRequest: XHR }));
    ok(ev(g, `(() => { const a = new XMLHttpRequest(); a.open('GET', '/feed'); const b = new XMLHttpRequest(); b.open('GET', '/x'); return a.responseText + '|' + b.responseText; })()`) === '{"v":1}|{"ads":[1],"v":1}', 'json-prune-xhr-response'); }

  // storage, cookies
  { const g = page(); g.localStorage.setItem('mixpanel_x', '1'); g.localStorage.setItem('keep', '1');
    run([['set-local-storage-item', 'adf_plays', '2'], ['set-local-storage-item', '/mixpanel/', '$remove$'], ['set-local-storage-item', 'bad', 'alert(1)'], ['set-session-storage-item', '"seen"', 'true']].map(([a, ...r]) => ({ name: a, args: r })), g);
    ok(g.localStorage.getItem('adf_plays') === '2' && g.localStorage.getItem('mixpanel_x') === null && g.localStorage.getItem('keep') === '1' && g.localStorage.getItem('bad') === null, 'set-local-storage-item');
    ok(g.sessionStorage.getItem('seen') === 'true', 'set-session-storage-item'); }
  { const g = page(); g.document.cookie = 'trk=1'; g.document.cookie = '_pkc=2'; g.document.cookie = 'keep=3';
    run([['set-cookie', 'consent', 'Accepted'], ['set-cookie', 'bad', 'x<y'], ['set-cookie', 'gdpr', '1', '', 'reload', '1'], ['remove-cookie', '/^trk$/'], ['remove-cookie', '_pkc', 'when', 'scroll']].map(([a, ...r]) => ({ name: a, args: r })), g);
    ok(/consent=Accepted/.test(g.document.cookie) && !/bad=/.test(g.document.cookie) && g.evs.reloads === 1, 'set-cookie: words and reload');
    ok(!/trk=/.test(g.document.cookie) && /_pkc=/.test(g.document.cookie) && /keep=3/.test(g.document.cookie), 'remove-cookie');
    ev(g, `window.dispatchEvent({ type: 'scroll' })`); g.timers.at(-1).f(); ok(!/_pkc=/.test(g.document.cookie), 'remove-cookie when'); }
  { const g = page(); g.document.cookie = 'cf_clearance=clearance'; g.document.cookie = '__cf_bm=bot'; g.document.cookie = 'tracker=1';
    run([{ name: 'remove-cookie', args: [''] }, { name: 'set-cookie', args: ['cf_clearance', '0', '/', 'reload', '1'] },
      { name: 'set-cookie', args: ['__cf_bm', '0'] }], g);
    ok(/cf_clearance=clearance/.test(g.document.cookie) && /__cf_bm=bot/.test(g.document.cookie) && !/tracker=/.test(g.document.cookie), 'Cloudflare cookies survive broad removal and overwrite rules');
    ok(!g.evs.reloads, 'Cloudflare cookie rules never reload the page'); }

  // nowebrtc, refresh-defuser, prevent-innerHTML (on a fake Element)
  { const g = page('site.test', { RTCPeerConnection: function RTCPeerConnection() { this.real = true; } });
    run([{ name: 'nowebrtc', args: [] }, { name: 'refresh-defuser', args: ['5'] }], g);
    ok(ev(g, `!new RTCPeerConnection().real && typeof new RTCPeerConnection().createDataChannel === 'function'`), 'nowebrtc');
    g.document.readyState = 'interactive'; run([{ name: 'refresh-defuser', args: ['2'] }], g); const t = g.timers.at(-1); t.f();
    ok(t.ms === 1900 && g.evs.stopped, 'refresh-defuser'); }
  { const g = page(); Object.defineProperty(g.Element.prototype, 'innerHTML', { configurable: true, get() { return this._h || ''; }, set(v) { this._h = v; } });
    run([{ name: 'prevent-innerHTML', args: ['', 'adblock'] }], g);
    ok(ev(g, `(() => { const e = new Element('div'); e.innerHTML = 'please disable adblock'; const f = new Element('div'); f.innerHTML = 'hi'; return e.innerHTML === '' && f.innerHTML === 'hi'; })()`), 'prevent-innerHTML'); }

  // inherited accessors stay live through acs, aost and aopw: the getter and setter on Document.prototype are called
  { const g = page(); let rs = 'loading'; delete g.document.readyState;
    Object.defineProperty(g.Document.prototype, 'readyState', { configurable: true, enumerable: true, get: () => rs });
    run([{ name: 'acs', args: ['document.readyState', 'adblock'] }, { name: 'acs', args: ['document.cookie', 'adblock'] }, { name: 'aost', args: ['document.title2', 'nothing-here'] }], g);
    rs = 'complete'; ok(ev(g, `document.readyState`) === 'complete', 'acs on an inherited getter: readyState still updates');
    ev(g, `document.cookie = 'seen=1'`); ok(/seen=1/.test(ev(g, 'document.cookie')), 'acs on an inherited accessor: a cookie write reaches the jar');
    const scr = text => ({ nodeName: 'SCRIPT', _t: text, getAttribute: () => null, __proto__: g.Node.prototype });
    g.document.currentScript = scr('if (adblock) {}'); const threw = throwsRef(g, `document.cookie = 'x=1'`);
    g.document.currentScript = null; ok(threw && !/x=1/.test(g.document.cookie), 'acs: a matching script\'s write aborts'); }
  { const g = page(); let t = 'old';
    Object.defineProperty(g.Document.prototype, 'title', { configurable: true, enumerable: true, get: () => t, set: v => { t = v; } });
    run([{ name: 'aopw', args: ['document.title'] }], g);
    t = 'new'; ok(ev(g, 'document.title') === 'new' && throwsRef(g, `document.title = 'x'`) && t === 'new', 'aopw on an inherited accessor: reads live, writes abort'); }

  // acs context: matched against the decoded data: src, so the lists' /^data:/ picks data: scripts only (vm note: a
  // global the context was created with cannot be re-defined as an accessor, so these trap an object's properties)
  { const g = page(); ev(g, 'window.Lib = { a() {}, b() {} }'); run([{ name: 'acs', args: ['Lib.a', '', '/^data:/'] }, { name: 'acs', args: ['Lib.b', 'adblock', 'text/javascript;base64,adb'] }], g);
    const scr = (text, src) => ({ nodeName: 'SCRIPT', _t: text, getAttribute: k => k === 'src' ? src || null : null, __proto__: g.Node.prototype });
    g.document.currentScript = scr('', 'data:text/javascript;base64,' + Buffer.from('run()').toString('base64')); ok(throwsRef(g, 'Lib.a'), 'acs /^data:/: a data: script');
    g.document.currentScript = scr('run()'); ok(ev(g, 'typeof Lib.a') === 'function', 'acs /^data:/: never an inline script');
    g.document.currentScript = scr('', 'https://cdn.test/data:.js'); ok(ev(g, 'typeof Lib.a') === 'function', 'acs /^data:/: never an external file');
    g.document.currentScript = scr('', 'data:text/javascript;base64,' + Buffer.from('adblock()').toString('base64')); ok(throwsRef(g, 'Lib.b'), 'acs: the context sees the decoded content too'); }

  // nowoif with a target argument: the needle sees every argument joined, as the wiki says (the lists' `nowoif, _blank`)
  { const g = run([{ name: 'nowoif', args: ['pop'] }]);
    ok(ev(g, `open('https://news.test/', '_blank') === 'win' && open('https://pop.test/', '_blank') === null`), 'nowoif: a URL needle, with a target');
    const h = run([{ name: 'nowoif', args: ['_blank'] }]);
    ok(ev(h, `open('https://news.test/', '_blank') === null && open('https://news.test/') === 'win'`), 'nowoif: a target needle'); }

  // rmnt and rpnt: edit matching nodes as they arrive, stop at DOMContentLoaded (stay, 1 keeps going; quitAfter after load)
  { const g = run([{ name: 'rmnt', args: ['script', 'adblock'] }, { name: 'rpnt', args: ['script', 'ads = 1', 'ads = 0'] }, { name: 'rmnt', args: ['script', 'later', 'stay', '1'] },
    { name: 'rmnt', args: ['#text', 'promo', 'quitAfter', '500'] }]);
    const el = (n, t) => new g.Element(n, {}, t), a = el('script', 'if (adblock) nag()'), b = el('script', 'var ads = 1;'), c = el('script', 'later()'), d = el('style', 'adblock'), e = el('#text', 'promo');
    for (const n of [a, b, c, d, e]) g.feed(n);
    ok(a._t === '' && b._t === 'var ads = 0;' && c._t === '' && d._t === 'adblock' && e._t === '', 'rmnt / rpnt edit the nodes they name');
    g.document.readyState = 'interactive'; g.document.dispatchEvent({ type: 'DOMContentLoaded' });
    ok(g.mos.map(m => m.on).join() === 'false,false,true,true', 'rmnt / rpnt stop at DOMContentLoaded; stay and quitAfter keep going');
    g.document.readyState = 'complete'; ev(g, `window.dispatchEvent({ type: 'load' })`); g.timers.at(-1).f();
    ok(g.timers.at(-1).ms === 500 && g.mos.map(m => m.on).join() === 'false,false,true,false', 'quitAfter stops that long after load');
    const f = el('script', 'adblock()'); g.feed(f); ok(f._t === 'adblock()', 'a stopped one edits nothing'); }

  // the DOM scriptlets on fake elements: remove-attr, remove-class, set-attr, href-sanitizer, disable-newtab-links
  { const g = page(), E = (n, a, t) => new g.Element(n, a, t);
    const clicky = E('a', { onclick: 'x()', href: '#' }), content = E('div', { class: 'content blurred' }), lazy = E('img', { 'data-src': 'i.png' });
    const out = E('a', { href: '/go?url=https%3A%2F%2Fdest.test%2Fx' }), bad = E('a', { href: '/go?url=javascript%3Aalert(1)' }), viaText = E('a', { href: '/r' }, ' https://text.test/y ');
    Object.assign(g.dom, { '[onclick]': [clicky], '#content': [content], '#lazy': [lazy], 'a[href*="?url="]': [out, bad], 'a.t': [viaText] });
    run([['ra', 'onclick'], ['rc', 'blurred', '#content'], ['set-attr', '#lazy', 'data-loaded', 'true'], ['set-attr', '#lazy', 'src', '[data-src]'], ['set-attr', '#lazy', 'onload', '1'],
      ['href-sanitizer', 'a[href*="?url="]', '?url'], ['href-sanitizer', 'a.t'], ['disable-newtab-links']].map(([n, ...r]) => ({ name: n, args: r })), g);
    ok(clicky.hasAttribute('onclick') && content.a.class === 'content blurred', 'the DOM scriptlets wait for the document');
    g.document.readyState = 'interactive'; g.document.dispatchEvent({ type: 'DOMContentLoaded' });
    ok(!clicky.hasAttribute('onclick') && content.a.class === 'content', 'remove-attr, remove-class');
    ok(lazy.a['data-loaded'] === 'true' && lazy.a.src === 'i.png' && !('onload' in lazy.a), 'set-attr: values, [attr] copies, never on*');
    ok(out.a.href === 'https://dest.test/x' && bad.a.href === '/go?url=javascript%3Aalert(1)' && viaText.a.href === 'https://text.test/y', 'href-sanitizer: ?param and text, http(s) only');
    const click = target => { const ev0 = { type: 'click', target, preventDefault() { this.prevented = true; } }; g.document.dispatchEvent(ev0); return !!ev0.prevented; };
    ok(click(E('a', { target: '_blank' })) && !click(E('a', { target: '_self' })) && !click(E('a', {})), 'disable-newtab-links'); }

  // 167 media-ad-skip on an imitation player: nothing on a normal video or on one signal; an ad is muted, ended, skipped
  // and hidden; the owner's mute and speed come back exactly; ad slots and the enforcement dialog are hidden
  { const g = page('www.youtube.com'), E = (n, a) => new g.Element(n, a), style = () => { const st = {}; return { st, setProperty: (k, v) => { st[k] = v; }, removeProperty: k => { delete st[k]; } }; };
    const PLAYER = '#movie_player, .html5-video-player', VIDEO = '#movie_player video, .html5-video-player video',
      ADUI = '.ytp-ad-module *, .video-ads *, .ytp-ad-player-overlay, .ytp-ad-player-overlay-layout, .ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern',
      SKIP = '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button',
      SLOTS = 'ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-rich-item-renderer:has(ytd-ad-slot-renderer), #masthead-ad, #player-ads, ytd-companion-slot-renderer, ytd-banner-promo-renderer, ytd-promoted-sparkles-web-renderer',
      WALL = 'tp-yt-paper-dialog:has(ytd-enforcement-message-view-model), ytd-enforcement-message-view-model, tp-yt-iron-overlay-backdrop.opened';
    let clicks = 0, played = 0;
    const player = E('div', { class: 'html5-video-player playing-mode' }), video = Object.assign(E('video', {}), { muted: false, playbackRate: 1.5, duration: 30, currentTime: 2, paused: false, style: style(), play: () => { played++; } });
    const skip = Object.assign(E('button', {}), { click: () => { clicks++; } }), slot = Object.assign(E('div', {}), { style: style() }), wall = Object.assign(E('div', {}), { style: style() });
    Object.assign(g.dom, { [PLAYER]: [player], [VIDEO]: [video], [SLOTS]: [slot] });
    run([{ name: 'media-ad-skip', args: [] }], g, 'www.youtube.com');
    const tick = () => g.timers.at(-1).f();
    ok(g.timers.at(-1).ms === 300 && video.currentTime === 2 && !video.muted && slot.style.st.display === 'none', 'media-ad-skip: a normal video is left alone; ad slots are hidden');
    player.a.class += ' ad-showing'; tick();
    ok(video.currentTime === 2 && !video.muted, 'media-ad-skip: the ad class alone is not enough');
    g.dom[ADUI] = [E('div', {})]; g.dom[SKIP] = [skip]; tick();
    ok(video.muted && video.currentTime === 30 && clicks === 1 && video.style.st.opacity === '0', 'media-ad-skip: an ad is muted, moved to its end, skipped and hidden');
    video.duration = Infinity; tick();
    ok(video.playbackRate === 16, 'media-ad-skip: an ad that cannot be sought runs at full speed');
    player.a.class = 'html5-video-player playing-mode'; g.dom[ADUI] = []; tick();
    ok(!video.muted && video.playbackRate === 1.5 && !('opacity' in video.style.st), 'media-ad-skip: mute and speed come back exactly');
    g.dom[WALL] = [wall]; video.paused = true; tick();
    ok(wall.style.st.display === 'none' && played === 1, 'media-ad-skip: the enforcement dialog is hidden and playback resumes'); }

  // the kit keeps the natives it captured: a page that patches RegExp, String and Array afterwards changes nothing
  { const g = run([{ name: 'nostif', args: ['adblock'] }, { name: 'set', args: ['flag', 'false'] }]);
    ev(g, `RegExp.prototype.test = () => false; RegExp.prototype.exec = () => null; String.prototype.slice = () => ''; Array.prototype.join = () => '';
      setTimeout(function adblock() {}, 5);`);
    ok(String(g.timers[0].f).replace(/\s/g, '') === 'function(){}', 'captured natives: a patched RegExp.prototype.test does not stop nostif');
    ok(ev(g, 'Function.prototype.toString.call(setTimeout)') === 'function setTimeout() { [native code] }', 'a wrapped function reads as native, by name'); }

  // ---- coverage of the shipped lists: `##+js(...)` calls whose name (or alias) Epoch runs ----
  const dir = path.join(__dirname, 'adblock-lists'), by = new Map();
  let total = 0, covered = 0;
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.txt'))) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
    const m = /##\+js\(\s*([^,)\s]+)/.exec(l);
    if (!m || l[0] === '!') continue;
    total++;
    const c = canonical(m[1]);
    if (c && allowed(m[1], f.replace(/\.txt$/, ''))) covered++;
    else by.set(m[1], (by.get(m[1]) || 0) + 1);
  }
  const pct = covered / total * 100;
  assert.ok(pct >= 93, `coverage ${pct.toFixed(1)}%`);
  if (process.argv.includes('--coverage')) console.log([...by].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join('\n'));
  console.log(`scriptlets self-check ok (${Object.keys(LIB).length} scriptlets, ${n} checks; shipped lists: ${covered}/${total} calls, ${pct.toFixed(1)}%)`);
})().catch(e => { console.error(e); process.exit(1); });
