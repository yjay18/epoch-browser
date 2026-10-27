// Dot's own scriptlets: the small page patches that `##+js(name, args…)` filters ask for (defuse an anti-adblock timer,
// pin a variable, drop an ad script's text). OWNER: ADBLOCK. Contract: ARCHITECTURE.md 33.
// Written clean-room from behaviour docs only (uBlock's wiki "Resources Library" page; provenance in 33.4), never from
// uBlock's, AdGuard's or Brave's code. Each scriptlet is one self-contained function that main sends to the page as source
// text, with the filter's arguments as JSON data (never code). They run in the page's main world, top document only, on
// the host they were built for, through one shared kit of helpers and natives captured before any scriptlet wraps them.
// Nothing here may throw into the page: every scriptlet runs inside its own try.
'use strict';

/* eslint-disable no-undef */ // the functions below run in a page (window, document, …), never in Node
// ---- the kit: built once per page, before any scriptlet; every helper uses the natives captured here ----
function kit() {
  const W = window, D = document, O = Object, Rf = Reflect, apply = Rf.apply;
  const def = O.defineProperty, desc = O.getOwnPropertyDescriptor, keys = O.keys, hasOwn = (o, k) => O.prototype.hasOwnProperty.call(o, k);
  const Re = W.RegExp, Px = W.Proxy, parse = JSON.parse, stringify = JSON.stringify, toStr = Function.prototype.toString;
  const setT = W.setTimeout, on = W.EventTarget && W.EventTarget.prototype.addEventListener;
  const textGet = W.Node && desc(W.Node.prototype, 'textContent');
  const cookieD = W.Document && desc(W.Document.prototype, 'cookie');
  const Resp = W.Response, MO = W.MutationObserver, Err = W.Error, RefErr = W.ReferenceError;
  const magic = 'dot' + Math.random().toString(36).slice(2, 10);
  const K = {
    W, D, apply, def, desc, keys, hasOwn, parse, stringify, Resp, magic,
    setTimeout: (fn, ms) => apply(setT, W, [fn, ms]),
    on: (t, type, fn, o) => { try { apply(on, t, [type, fn, o]); } catch (e) {} },
    // '/body/flags' is a regex; anything else matches as plain text. A bad regex never matches.
    re(s) {
      s = String(s == null ? '' : s);
      const m = /^\/(.+)\/([dgimsuvy]*)$/.exec(s);
      try { return m ? new Re(m[1], m[2]) : new Re(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); } catch (e) { return /(?!)/; }
    },
    test(re, s) { re.lastIndex = 0; return re.test(s); },
    // a needle as a predicate: '' matches everything, a leading '!' inverts
    match(s) {
      s = String(s == null ? '' : s);
      if (s === '') return () => true;
      const not = s[0] === '!', re = K.re(not ? s.slice(1) : s);
      return x => K.test(re, String(x)) !== not;
    },
    text(x) {
      try {
        if (typeof x === 'function') return apply(toStr, x, []);
        if (x && typeof x === 'object' && typeof x.handleEvent === 'function') return apply(toStr, x.handleEvent, []);
        return String(x);
      } catch (e) { return ''; }
    },
    nodeText: n => { try { return textGet ? apply(textGet.get, n, []) : n.textContent; } catch (e) { return ''; } },
    setNodeText: (n, v) => { try { if (textGet) apply(textGet.set, n, [v]); else n.textContent = v; } catch (e) {} },
    abort() { throw new RefErr(magic); },
    // replace owner[prop] (a function) by a Proxy that keeps its name and native-looking source
    wrap(owner, prop, applyFn) {
      try {
        const d = desc(owner, prop), f = d ? d.value : owner[prop];
        if (typeof f !== 'function' || (d && !d.writable && !d.configurable)) return false;
        const p = new Px(f, { apply: applyFn });
        if (d) def(owner, prop, { ...d, value: p }); else owner[prop] = p;
        return true;
      } catch (e) { return false; }
    },
    // run leaf(owner, prop) on the object a dotted chain ends at; a missing link is waited for through a setter
    chain(path, leaf, owner = W) {
      if (!path) return;
      const i = path.indexOf('.');
      if (i < 0) { leaf(owner, path); return; }
      const head = path.slice(0, i), rest = path.slice(i + 1);
      let cur;
      try { cur = owner[head]; } catch (e) { return; }
      if ((typeof cur === 'object' && cur !== null) || typeof cur === 'function') { K.chain(rest, leaf, cur); return; }
      if (cur !== undefined && cur !== null) return; // a primitive: the chain can never go on
      const d = desc(owner, head);
      if (d ? !d.configurable || !('value' in d) : head in owner) return; // never shadow a getter or a built-in (document.body)
      let v = cur;
      try {
        def(owner, head, { configurable: true, enumerable: true, get: () => v,
          set: x => { v = x; if ((typeof x === 'object' && x !== null) || typeof x === 'function') K.chain(rest, leaf, x); } });
      } catch (e) {}
    },
    // the value a chain's last property holds now, without running a getter
    valueOf(owner, prop) {
      const d = desc(owner, prop);
      if (d) return 'value' in d ? d.value : undefined;
      try { return owner[prop]; } catch (e) { return undefined; }
    },
    // the page's stack at this point, with the document's own inline code named inlineScript
    stack() {
      let s = '';
      try { s = String(new Err().stack || ''); } catch (e) {}
      const page = String(W.location.href).split('#')[0];
      return s.split('\n').slice(1).map(l => l.trim().split(page + ':').join('inlineScript:')).join('\n');
    },
    // name, value pairs after the fixed arguments, as an object
    opts(list) { const o = {}; for (let i = 0; i + 1 < list.length; i += 2) o[String(list[i])] = String(list[i + 1]); return o; },
    // runAt: '' / loading / 1 now, interactive / end / 2 at DOMContentLoaded, complete / idle / 3 at load
    when(at, fn) {
      const a = String(at || '');
      if (/^(interactive|end|2)$/.test(a) && D.readyState === 'loading') return K.on(D, 'DOMContentLoaded', fn, { once: true });
      if (/^(complete|idle|3)$/.test(a) && D.readyState !== 'complete') return K.on(W, 'load', fn, { once: true });
      fn();
    },
    // watch the document for added nodes (and attributes when names are given); returns stop()
    observe(fn, attrs) {
      if (!MO) return () => {};
      const ob = new MO(fn);
      ob.observe(D, attrs ? { childList: true, subtree: true, attributes: true, attributeFilter: attrs } : { childList: true, subtree: true });
      return () => ob.disconnect();
    },
    // run(): once at its time (asap: now too; complete: at load; else when the document is interactive), again on changes with stay
    dom(run, toks, attrs) {
      const t = ' ' + String(toks || '').trim() + ' ', safe = () => { try { run(); } catch (e) {} };
      if (t.includes(' asap ')) safe();
      K.when(t.includes(' complete ') ? 'complete' : 'interactive', safe);
      if (!t.includes(' stay ')) return;
      let queued = false;
      K.observe(() => { if (!queued) { queued = true; K.setTimeout(() => { queued = false; safe(); }, 0); } }, attrs);
    },
    all(sel) { try { return D.querySelectorAll(sel); } catch (e) { return []; } },
    unquote: s => String(s == null ? '' : s).replace(/^"(.*)"$/, '$1'),
    abs(u) { try { return new W.URL(String(u), W.location.href).href; } catch (e) { return String(u); } },
    // fetch(input, init) as the plain properties a condition can name
    fetchProps(input, init) {
      const p = { url: '', method: 'GET' };
      if (input && typeof input === 'object' && 'url' in input) {
        for (const k of ['url', 'method', 'mode', 'credentials', 'cache', 'redirect', 'referrer', 'referrerPolicy', 'integrity', 'keepalive']) p[k] = input[k];
      } else p.url = K.abs(input);
      if (init && typeof init === 'object') for (const k of keys(init)) p[k] = init[k];
      p.method = String(p.method || 'GET').toUpperCase();
      return p;
    },
    // space-separated conditions, all must hold: name:value against that property, anything else against the URL
    conds(spec) {
      const tests = [];
      for (const part of String(spec || '').split(/\s+/).filter(Boolean)) {
        const i = part.indexOf(':'), name = i > 0 ? part.slice(0, i) : '';
        if (/^(url|method|mode|credentials|cache|redirect|referrer|referrerPolicy|integrity|keepalive|body|headers|priority)$/.test(name)) {
          const m = K.match(part.slice(i + 1));
          tests.push(p => m(p[name] === undefined ? '' : typeof p[name] === 'object' ? K.text(p[name]) : String(p[name])));
        } else { const m = K.match(part); tests.push(p => m(p.url)); }
      }
      return p => tests.every(t => t(p));
    },
    rand(n) { let s = ''; while (s.length < n) s += Math.random().toString(36).slice(2); return s.slice(0, n); },
    // a stand-in response body: true (10 random characters), emptyObj, emptyArr, emptyStr, length:min[-max]
    body(d) {
      d = String(d || '');
      if (d === 'true') return K.rand(10);
      if (d === 'emptyObj') return '{}';
      if (d === 'emptyArr') return '[]';
      const m = /^length:(\d+)(?:-(\d+))?$/.exec(d);
      if (m) { const lo = Math.min(+m[1], 500000), hi = Math.min(m[2] ? +m[2] : lo, 500000); return K.rand(lo + Math.floor(Math.random() * Math.max(0, hi - lo + 1))); }
      return ''; // emptyStr, war:… (no resources in Dot) and anything else
    },
    // json paths: a.b.c, [] each array item, * each own property, [-] / {-} drop the item / property the rest of the path is in
    has(o, parts) {
      if (!parts.length) return true;
      if (!o || typeof o !== 'object') return false;
      const [k, ...rest] = parts;
      if (k === '[]' || k === '*' || k === '[-]' || k === '{-}') return (k === '[]' || k === '[-]' ? (Array.isArray(o) ? [...o.keys()] : []) : keys(o)).some(x => K.has(o[x], rest));
      return hasOwn(o, k) && K.has(o[k], rest);
    },
    prune(o, parts) {
      if (!o || typeof o !== 'object' || !parts.length) return;
      const [k, ...rest] = parts;
      if (k === '[-]') { if (Array.isArray(o)) for (let i = o.length - 1; i >= 0; i--) if (K.has(o[i], rest)) o.splice(i, 1); return; }
      if (k === '{-}') { for (const x of keys(o)) if (K.has(o[x], rest)) delete o[x]; return; }
      if (k === '[]' || k === '*') { for (const x of k === '[]' ? (Array.isArray(o) ? [...o.keys()] : []) : keys(o)) { if (rest.length) K.prune(o[x], rest); else delete o[x]; } return; }
      if (!rest.length) { if (hasOwn(o, k)) delete o[k]; return; }
      K.prune(o[k], rest);
    },
    // json-prune's three arguments as one function that prunes an object in place (and returns it)
    pruner(prune, need, stackNeedle) {
      const paths = String(prune || '').split(/\s+/).filter(Boolean).map(p => p.split('.'));
      const req = /^\/.*\/[a-z]*$/.test(need || '') ? [] : String(need || '').split(/\s+/).filter(Boolean).map(p => p.split('.'));
      const st = stackNeedle ? K.match(stackNeedle) : null;
      return o => {
        try {
          if (paths.length && o && typeof o === 'object' && req.every(r => K.has(o, r)) && (!st || st(K.stack()))) for (const p of paths) K.prune(o, p);
        } catch (e) {}
        return o;
      };
    },
    getCookie() { try { return cookieD ? apply(cookieD.get, D, []) : D.cookie; } catch (e) { return ''; } },
    setCookie(c) { try { if (cookieD) apply(cookieD.set, D, [c]); else D.cookie = c; } catch (e) {} },
    cookieOf(name) {
      for (const part of K.getCookie().split(';')) {
        const i = part.indexOf('='), k = (i < 0 ? part : part.slice(0, i)).trim();
        if (k === name) return i < 0 ? '' : part.slice(i + 1).trim();
      }
      return null;
    },
    // the words set-cookie accepts (any case), and set-*-storage-item's as well
    cookieWords: 'accept reject accepted rejected notaccepted allow disallow deny allowed denied approved disapproved checked unchecked dismiss dismissed enable disable enabled disabled essential nonessential forbidden forever hide hidden necessary required ok on off true t false f yes y no n all none functional granted done decline declined closed next mandatory disagree agree'.split(' '),
    smallInt: (s, lo) => /^-?\d+$/.test(s) && +s >= lo && +s <= 32767,
    // set-*-storage-item: one key (or every key a /regex/ matches, for $remove$)
    storage(kind, key, value) {
      let st;
      try { st = W[kind]; } catch (e) { return; }
      if (!st) return;
      key = K.unquote(key);
      if (!key) return;
      const v = String(value == null ? '' : value);
      if (v === '$remove$') {
        if (/^\/.+\/[a-z]*$/.test(key)) { const re = K.re(key); for (const k of keys(st)) if (K.test(re, k)) st.removeItem(k); }
        else st.removeItem(key);
        return;
      }
      let out = null;
      if (v === '' || v === "''" || v === '""' || v === 'emptyStr') out = '';
      else if (v === '{}' || v === 'emptyObj') out = '{}';
      else if (v === '[]' || v === 'emptyArr') out = '[]';
      else if (K.smallInt(v, -32767) || v === 'undefined' || v === 'null' || K.cookieWords.includes(v.toLowerCase())) out = v;
      if (out === null) return;
      try { st.setItem(key, out); } catch (e) {} // a full storage: left as it is
    },
    // the timer defusers: needle against the callback's source, delay exact, a-b, a-, -b (either may start with '!')
    timerIf(name, needle, delay) {
      needle = String(needle == null ? '' : needle); delay = String(delay == null ? '' : delay);
      if (needle === '' && delay === '') return; // no arguments: uBlock only logs
      const m = K.match(needle);
      let dm = () => true;
      if (delay !== '') {
        const not = delay[0] === '!', d = not ? delay.slice(1) : delay, r = /^(\d*)-(\d*)$/.exec(d);
        const lo = r ? (r[1] === '' ? -Infinity : +r[1]) : +d, hi = r ? (r[2] === '' ? Infinity : +r[2]) : +d;
        dm = x => { const n = Number(x) || 0; return (n >= lo && n <= hi) !== not; };
      }
      K.wrap(W, name, (t, self, a) => {
        if (m(K.text(a[0])) && dm(a[1])) { a = [...a]; a[0] = function () {}; }
        return apply(t, self, a);
      });
    },
    // adjust-*: matching delays (default 1000, * any) times boost (default 0.05, kept within 1/50…50)
    adjust(name, needle, delay, boost) {
      const m = K.match(needle), want = delay === '*' ? null : (delay ? parseInt(delay, 10) : 1000);
      let b = parseFloat(boost);
      if (!isFinite(b)) b = 0.05;
      b = Math.min(50, Math.max(0.02, b));
      K.wrap(W, name, (t, self, a) => {
        if (m(K.text(a[0])) && (want === null || (Number(a[1]) || 0) === want)) { a = [...a]; a[1] = (Number(a[1]) || 0) * b; }
        return apply(t, self, a);
      });
    },
    // remove-node-text / replace-node-text: nodes named name (script, #text, …) whose text matches, as they are added
    nodeEdit(name, needle, edit, toks) {
      if (!name || !needle) return;
      const want = String(name).toLowerCase(), re = K.re(needle), o = K.opts(toks);
      const inc = o.includes || o.condition ? K.match(o.includes || o.condition) : null, exc = o.excludes ? K.match(o.excludes) : null;
      let left = parseInt(o.sedCount, 10) || 0, stop = () => {};
      const handle = n => {
        if (!n || String(n.nodeName).toLowerCase() !== want) return;
        const s = K.nodeText(n);
        if (!K.test(re, s) || (inc && !inc(s)) || (exc && exc(s))) return;
        const next = edit(s, re);
        if (next === s) return;
        K.setNodeText(n, next);
        if (left && --left === 0) stop();
      };
      if (want[0] !== '#') for (const n of K.all(want)) handle(n);
      stop = K.observe(recs => {
        for (const r of recs) {
          handle(r.target);
          for (const n of r.addedNodes) { handle(n); if (n.nodeType === 3) handle(n.parentNode); }
        }
      });
      if (o.stay === '1') return;
      const q = parseInt(o.quitAfter, 10);
      if (q > 0) K.when('complete', () => K.setTimeout(stop, q));
      else K.when('interactive', () => stop());
    },
  };
  K.on(W, 'error', e => { if (e && typeof e.message === 'string' && e.message.includes(magic)) e.preventDefault(); }, true);
  return K;
}

// ---- the scriptlets: (K, ...the filter's arguments as strings) ----

function setConstant(K, path, raw, ...rest) {
  const r = String(raw == null ? '' : raw);
  const T = { undefined: [undefined], false: [false], true: [true], null: [null], '': [''], "''": [''], '""': [''], emptyStr: [''],
    '[]': [[]], emptyArr: [[]], '{}': [{}], emptyObj: [{}],
    noopFunc: [function () {}], trueFunc: [function () { return true; }], falseFunc: [function () { return false; }],
    throwFunc: [function () { throw new Error(K.magic); }] };
  let v;
  if (Object.prototype.hasOwnProperty.call(T, r)) v = T[r][0];
  else if (K.smallInt(r, -32767)) v = +r;
  else return; // anything else is not a value set-constant takes
  const o = rest.length % 2 ? { runAt: rest[0], ...K.opts(rest.slice(1)) } : K.opts(rest);
  const as = String(o.as || '').replace(/^as/i, '').toLowerCase();
  if (as === 'function') { const x = v; v = function () { return x; }; }
  else if (as === 'callback') { const x = v; v = function () { return function () { return x; }; }; }
  else if (as === 'resolved') v = Promise.resolve(v);
  else if (as === 'rejected') { v = Promise.reject(v); v.catch(() => {}); }
  K.when(o.runAt, () => K.chain(path, (owner, prop) => {
    const d = K.desc(owner, prop);
    if (d && !d.configurable) return;
    const cur = K.valueOf(owner, prop);
    // only a value of the same kind replaces a defined one (a number never becomes a function)
    if (cur !== undefined && cur !== null && v !== undefined && v !== null && typeof cur !== typeof v) return;
    K.def(owner, prop, { configurable: true, enumerable: d ? d.enumerable : true, get: () => v, set: () => {} });
  }));
}

function abortOnPropertyRead(K, path) {
  K.chain(path, (owner, prop) => {
    const d = K.desc(owner, prop);
    if (d && !d.configurable) return;
    K.def(owner, prop, { configurable: true, get: () => K.abort(), set: () => {} });
  });
}

function abortOnPropertyWrite(K, path) {
  K.chain(path, (owner, prop) => {
    const d = K.desc(owner, prop);
    if (d && !d.configurable) return;
    let v = K.valueOf(owner, prop);
    K.def(owner, prop, { configurable: true, get: () => v, set: () => K.abort() });
  });
}

function abortCurrentScript(K, path, needle, context) {
  const m = K.match(needle), ctx = context ? K.match(context) : null, D = K.D;
  const check = () => {
    const s = D.currentScript;
    if (!s || String(s.nodeName).toLowerCase() !== 'script') return;
    let text;
    const src = s.getAttribute('src');
    if (src) {
      if (!/^data:/i.test(src)) return; // an external file is not the current inline script
      try { const i = src.indexOf(','); text = /;base64,/i.test(src.slice(0, i + 1)) ? atob(src.slice(i + 1)) : decodeURIComponent(src.slice(i + 1)); } catch (e) { return; }
      if (ctx && !ctx(text)) return;
    } else {
      if (ctx) return;
      text = K.nodeText(s);
    }
    if (m(text)) K.abort();
  };
  K.chain(path, (owner, prop) => {
    const d = K.desc(owner, prop);
    if (d && !d.configurable) return;
    let v = K.valueOf(owner, prop);
    const g = d && d.get, st = d && d.set;
    K.def(owner, prop, { configurable: true, enumerable: d ? d.enumerable : true,
      get() { check(); return g ? K.apply(g, this, []) : v; },
      set(x) { check(); if (st) K.apply(st, this, [x]); else v = x; } });
  });
}

function abortOnStackTrace(K, path, needle) {
  if (!needle) return; // without a needle uBlock only logs
  const m = K.match(needle);
  const check = () => { if (m(K.stack())) K.abort(); };
  K.chain(path, (owner, prop) => {
    const d = K.desc(owner, prop);
    if (d && !d.configurable) return;
    let v = K.valueOf(owner, prop);
    const g = d && d.get, st = d && d.set;
    K.def(owner, prop, { configurable: true, enumerable: d ? d.enumerable : true,
      get() { check(); return g ? K.apply(g, this, []) : v; },
      set(x) { check(); if (st) K.apply(st, this, [x]); else v = x; } });
  });
}

function noWindowOpenIf(K, needle, delay, decoy) {
  if (needle === 'debug') return; // uBlock's debug mode prevents nothing
  const m = K.match(needle), D = K.D;
  K.wrap(K.W, 'open', (t, self, a) => {
    if (!m([...a].map(x => K.text(x)).join(' '))) return K.apply(t, self, a);
    const s = parseFloat(delay);
    if (!(s > 0)) return null;
    // a decoy for a page that checks its pop-up opened: a hidden frame, gone after delay seconds
    const url = decoy === 'blank' ? 'about:blank' : K.abs(a[0] || 'about:blank');
    if (!/^(https?:|about:blank$)/.test(url)) return null;
    const el = D.createElement(decoy === 'obj' ? 'object' : 'iframe');
    if (decoy === 'obj') el.data = url; else el.src = url;
    el.style.cssText = 'display:block!important;position:absolute!important;left:-4096px!important;top:-4096px!important;width:1px!important;height:1px!important';
    (D.body || D.documentElement).appendChild(el);
    K.setTimeout(() => el.remove(), s * 1000);
    return el.contentWindow || null;
  });
}

function noSetTimeoutIf(K, needle, delay) { K.timerIf('setTimeout', needle, delay); }
function noSetIntervalIf(K, needle, delay) { K.timerIf('setInterval', needle, delay); }
function noRequestAnimationFrameIf(K, needle) { K.timerIf('requestAnimationFrame', needle, ''); }
function adjustSetTimeout(K, needle, delay, boost) { K.adjust('setTimeout', needle, delay, boost); }
function adjustSetInterval(K, needle, delay, boost) { K.adjust('setInterval', needle, delay, boost); }

function addEventListenerDefuser(K, type, needle, ...toks) {
  type = String(type == null ? '' : type); needle = String(needle == null ? '' : needle);
  if (type === '' && needle === '') return; // no arguments: uBlock only logs
  const mt = K.match(type), mh = K.match(needle), o = K.opts(toks), els = o.elements, W = K.W, D = K.D;
  const mine = self => {
    if (!els) return true;
    if (els === 'window') return self === W;
    if (els === 'document') return self === D;
    try { return !!self && typeof self.matches === 'function' && self.matches(els); } catch (e) { return false; }
  };
  K.when(o.runAt, () => K.wrap(W.EventTarget.prototype, 'addEventListener', (t, self, a) => {
    if (mine(self) && mt(String(a[0])) && mh(K.text(a[1]))) return undefined;
    return K.apply(t, self, a);
  }));
}

function removeNodeText(K, name, needle, ...toks) { K.nodeEdit(name, needle, () => '', toks); }

// trusted: only the uBlock lists may use it (the worker keeps it from no other list)
function replaceNodeText(K, name, pattern, replacement, ...toks) {
  const by = String(replacement == null ? '' : replacement);
  K.nodeEdit(name, pattern, (s, re) => { re.lastIndex = 0; return s.replace(re, by); }, toks);
}

function noFetchIf(K, conds, directive, extra) {
  if (!conds) return; // no arguments: uBlock only logs
  const test = K.conds(conds), W = K.W;
  let x = {};
  try { const j = K.parse(extra || '{}'); if (j && typeof j === 'object') x = j; } catch (e) {}
  K.wrap(W, 'fetch', (t, self, a) => {
    let p;
    try { p = K.fetchProps(a[0], a[1]); } catch (e) { return K.apply(t, self, a); }
    if (!test(p)) return K.apply(t, self, a);
    const r = new K.Resp(K.body(directive), { status: 200, statusText: typeof x.statusText === 'string' ? x.statusText : 'OK' });
    try {
      K.def(r, 'url', { value: p.url });
      if (typeof x.type === 'string') K.def(r, 'type', { value: x.type });
      if (typeof x.ok === 'boolean') K.def(r, 'ok', { value: x.ok });
    } catch (e) {}
    return Promise.resolve(r);
  });
}

function noXhrIf(K, conds, directive) {
  if (!conds) return;
  const test = K.conds(conds), W = K.W, X = W.XMLHttpRequest;
  if (!X) return;
  const hit = new WeakMap();
  K.wrap(X.prototype, 'open', (t, self, a) => {
    try { const p = { method: String(a[0] || 'GET').toUpperCase(), url: K.abs(a[1]) }; if (test(p)) hit.set(self, p); else hit.delete(self); } catch (e) {}
    return K.apply(t, self, a);
  });
  K.wrap(X.prototype, 'send', (t, self, a) => {
    const p = hit.get(self);
    if (!p) return K.apply(t, self, a);
    const body = K.body(directive), type = self.responseType;
    let response = body;
    if (type === 'json') { try { response = K.parse(body); } catch (e) { response = null; } }
    else if (type === 'arraybuffer') response = new ArrayBuffer(0);
    else if (type === 'blob') response = new W.Blob([body]);
    else if (type === 'document') response = null;
    const v = { readyState: 4, status: 200, statusText: 'OK', response, responseURL: p.url };
    if (type === '' || type === 'text') v.responseText = body;
    for (const k of K.keys(v)) K.def(self, k, { configurable: true, value: v[k] });
    K.setTimeout(() => {
      for (const ev of ['readystatechange', 'load', 'loadend']) try { self.dispatchEvent(ev === 'readystatechange' ? new W.Event(ev) : new W.ProgressEvent(ev)); } catch (e) {}
    }, 1);
    return undefined;
  });
}

function noevalIf(K, needle) {
  if (!needle) return;
  const m = K.match(needle);
  K.wrap(K.W, 'eval', (t, self, a) => (m(K.text(a[0])) ? undefined : K.apply(t, self, a)));
}

function noeval(K) { K.wrap(K.W, 'eval', () => undefined); }

function jsonPrune(K, prune, need, stack) {
  if (!prune) return; // no arguments: uBlock only logs
  const fix = K.pruner(prune, need, stack), R = K.W.Response;
  K.wrap(JSON, 'parse', (t, self, a) => fix(K.apply(t, self, a)));
  if (R) K.wrap(R.prototype, 'json', (t, self, a) => K.apply(t, self, a).then(fix));
}

function jsonPruneFetchResponse(K, prune, need, ...toks) {
  if (!prune) return;
  const o = K.opts(toks), test = o.propsToMatch ? K.conds(o.propsToMatch) : () => true;
  const fix = K.pruner(prune, need, o.stackToMatch);
  K.wrap(K.W, 'fetch', (t, self, a) => {
    const out = K.apply(t, self, a);
    let p;
    try { p = K.fetchProps(a[0], a[1]); } catch (e) { return out; }
    if (!test(p)) return out;
    return out.then(res => res.clone().text().then(txt => {
      let j;
      try { j = K.parse(txt); } catch (e) { return res; }
      if (!j || typeof j !== 'object') return res;
      const r = new K.Resp(K.stringify(fix(j)), { status: res.status, statusText: res.statusText, headers: res.headers });
      try { K.def(r, 'url', { value: res.url }); K.def(r, 'type', { value: res.type }); K.def(r, 'redirected', { value: res.redirected }); } catch (e) {}
      return r;
    }).catch(() => res));
  });
}

function jsonPruneXhrResponse(K, prune, need, ...toks) {
  if (!prune) return;
  const X = K.W.XMLHttpRequest;
  if (!X) return;
  const o = K.opts(toks), test = o.propsToMatch ? K.conds(o.propsToMatch) : () => true;
  const fix = K.pruner(prune, need, o.stackToMatch), P = X.prototype;
  const rs = K.desc(P, 'response'), rt = K.desc(P, 'responseText'), ready = K.desc(P, 'readyState');
  if (!rs || !rt || !ready) return;
  const done = new WeakMap();
  const read = self => {
    if (K.apply(ready.get, self, []) !== 4) return null;
    let c = done.get(self);
    if (c) return c;
    const type = self.responseType, raw = K.apply(rs.get, self, []);
    c = { response: raw, responseText: type === '' || type === 'text' ? K.apply(rt.get, self, []) : undefined };
    try {
      if (type === 'json' && raw && typeof raw === 'object') fix(raw);
      else if (type === '' || type === 'text') { const j = K.parse(c.responseText); if (j && typeof j === 'object') c.response = c.responseText = K.stringify(fix(j)); }
    } catch (e) {}
    done.set(self, c);
    return c;
  };
  K.wrap(P, 'open', (t, self, a) => {
    try {
      if (test({ method: String(a[0] || 'GET').toUpperCase(), url: K.abs(a[1]) })) {
        K.def(self, 'response', { configurable: true, get() { const c = read(self); return c ? c.response : K.apply(rs.get, self, []); } });
        K.def(self, 'responseText', { configurable: true, get() { const c = read(self); return c ? c.responseText : K.apply(rt.get, self, []); } });
      }
    } catch (e) {}
    return K.apply(t, self, a);
  });
}

function removeAttr(K, attrs, selector, toks) {
  const names = String(attrs || '').split('|').map(s => s.trim()).filter(Boolean);
  if (!names.length) return;
  const sel = selector || names.map(n => `[${CSS.escape(n)}]`).join(',');
  K.dom(() => { for (const el of K.all(sel)) for (const n of names) el.removeAttribute(n); }, toks, names);
}

function removeClass(K, classes, selector, toks) {
  const names = String(classes || '').split('|').map(s => s.trim()).filter(Boolean);
  if (!names.length) return;
  const sel = selector || names.map(n => `.${CSS.escape(n)}`).join(',');
  K.dom(() => { for (const el of K.all(sel)) el.classList.remove(...names); }, toks, ['class']);
}

function setAttr(K, selector, attr, value) {
  const v = String(value == null ? '' : value);
  attr = String(attr || '');
  // never an event handler (that would be code) and only the documented values
  if (!selector || !attr || /^on/i.test(attr) || !/^[A-Za-z_:][-\w:.]*$/.test(attr)) return;
  const copy = /^\[([-\w:.]+)\]$/.exec(v);
  if (!copy && !(v === '' || v === 'true' || v === 'false' || K.smallInt(v, 0))) return;
  K.dom(() => {
    for (const el of K.all(selector)) {
      const next = copy ? el.getAttribute(copy[1]) : v;
      if (next !== null && el.getAttribute(attr) !== next) el.setAttribute(attr, next);
    }
  }, 'stay', [attr]);
}

function hrefSanitizer(K, selector, source) {
  if (!selector) return;
  const src = String(source || '');
  const pick = a => {
    if (src === '' || src === 'text') return a.textContent.trim();
    const at = /^\[([-\w:.]+)\]$/.exec(src);
    if (at) return a.getAttribute(at[1]);
    if (src[0] === '?') { let u = a.href; for (const q of src.slice(1).split('?')) { try { u = new K.W.URL(u).searchParams.get(q); } catch (e) { return null; } if (!u) return null; } return u; }
    return null;
  };
  K.dom(() => {
    for (const a of K.all(selector)) {
      if (String(a.nodeName).toLowerCase() !== 'a' || !a.hasAttribute('href')) continue;
      const v = pick(a);
      let ok = false;
      try { ok = !!v && /^https?:$/.test(new K.W.URL(v).protocol); } catch (e) {}
      if (ok && a.getAttribute('href') !== v) a.setAttribute('href', v);
    }
  }, 'stay', ['href']);
}

function removeCookie(K, needle, ...toks) {
  const m = K.match(needle), o = K.opts(toks), host = K.W.location.hostname;
  const doms = ['', host, '.' + host];
  if (host.startsWith('www.')) doms.push(host.slice(4), host.slice(3));
  const kill = () => {
    for (const part of K.getCookie().split(';')) {
      const i = part.indexOf('='), name = (i < 0 ? part : part.slice(0, i)).trim();
      if (!name || !m(name)) continue;
      for (const d of doms) for (const p of ['; path=/', '']) K.setCookie(`${name}=; Max-Age=0${p}${d ? '; domain=' + d : ''}`);
    }
  };
  K.on(K.W, 'beforeunload', kill);
  if (!o.when) { kill(); return; }
  for (const ev of o.when.split(/\s+/).filter(Boolean)) K.on(K.W, ev, () => K.setTimeout(kill, 500), { passive: true, capture: true });
}

function setCookie(K, name, value, path, ...toks) {
  name = K.unquote(name);
  const v = String(value == null ? '' : value);
  if (!name || /[;=\s]/.test(name)) return;
  if (!(K.smallInt(v, -32767) || K.cookieWords.includes(v.toLowerCase()))) return;
  const o = K.opts(toks), before = K.cookieOf(encodeURIComponent(name));
  if (before !== null && o.dontOverwrite === '1') return;
  let c = `${encodeURIComponent(name)}=${encodeURIComponent(v)}`;
  if (path !== 'none') c += `; path=${path || '/'}`;
  if (/^__(Secure|Host)-/.test(name)) c += '; Secure';
  K.setCookie(c);
  // reload only when the cookie is new and really took, so a refused cookie cannot loop
  if (o.reload === '1' && before !== encodeURIComponent(v) && K.cookieOf(encodeURIComponent(name)) === encodeURIComponent(v)) K.W.location.reload();
}

function setLocalStorageItem(K, key, value) { K.storage('localStorage', key, value); }
function setSessionStorageItem(K, key, value) { K.storage('sessionStorage', key, value); }

function nowebrtc(K) {
  const W = K.W;
  const Fake = function RTCPeerConnection() {};
  const none = () => {}, later = () => Promise.resolve();
  Fake.prototype = { close: none, createDataChannel: () => ({ close: none, send: none, addEventListener: none, removeEventListener: none }),
    createOffer: later, createAnswer: later, setLocalDescription: later, setRemoteDescription: later, addIceCandidate: later,
    getStats: later, addEventListener: none, removeEventListener: none, dispatchEvent: () => false, addTrack: none, getSenders: () => [] };
  for (const n of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    if (!(n in W)) continue;
    try { const d = K.desc(W, n); K.def(W, n, { configurable: true, writable: d ? !!d.writable : true, enumerable: d ? d.enumerable : false, value: Fake }); } catch (e) {}
  }
}

function preventInnerHTML(K, selector, needle) {
  const E = K.W.Element, d = E && K.desc(E.prototype, 'innerHTML');
  if (!d || !d.set) return;
  const m = K.match(needle);
  K.def(E.prototype, 'innerHTML', { ...d, set: new Proxy(d.set, { apply(t, self, a) {
    try { if ((!selector || self.matches(selector)) && m(String(a[0]))) return undefined; } catch (e) {}
    return K.apply(t, self, a);
  } }) });
}

function refreshDefuser(K, seconds) {
  K.when('interactive', () => {
    let s = parseFloat(seconds);
    if (!(s >= 0)) { const meta = K.D.querySelector('meta[http-equiv="refresh" i]'); s = meta ? parseFloat(meta.getAttribute('content')) : NaN; }
    if (s >= 0) K.setTimeout(() => K.W.stop(), Math.max(0, s * 1000 - 100)); // just before the refresh fires
  });
}

function disableNewtabLinks(K) {
  K.on(K.D, 'click', e => {
    const a = e.target && e.target.closest ? e.target.closest('a[target]') : null;
    if (a && !/^_(self|top|parent)$/i.test(a.getAttribute('target'))) e.preventDefault();
  }, true);
}

// ---- the library: canonical name -> {fn, aliases, trusted}. Aliases as the lists write them (no '.js') ----
const LIB = Object.freeze({
  'set-constant': { fn: setConstant, aliases: ['set'] },
  'abort-on-property-read': { fn: abortOnPropertyRead, aliases: ['aopr'] },
  'abort-on-property-write': { fn: abortOnPropertyWrite, aliases: ['aopw'] },
  'abort-current-script': { fn: abortCurrentScript, aliases: ['acs', 'abort-current-inline-script', 'acis'] },
  'abort-on-stack-trace': { fn: abortOnStackTrace, aliases: ['aost'] },
  'no-window-open-if': { fn: noWindowOpenIf, aliases: ['nowoif', 'prevent-window-open', 'window.open-defuser'] },
  'no-setTimeout-if': { fn: noSetTimeoutIf, aliases: ['nostif', 'setTimeout-defuser', 'prevent-setTimeout'] },
  'no-setInterval-if': { fn: noSetIntervalIf, aliases: ['nosiif', 'setInterval-defuser', 'prevent-setInterval'] },
  'no-requestAnimationFrame-if': { fn: noRequestAnimationFrameIf, aliases: ['norafif', 'prevent-requestAnimationFrame'] },
  'adjust-setTimeout': { fn: adjustSetTimeout, aliases: ['nano-setTimeout-booster', 'nano-stb'] },
  'adjust-setInterval': { fn: adjustSetInterval, aliases: ['nano-setInterval-booster', 'nano-sib'] },
  'addEventListener-defuser': { fn: addEventListenerDefuser, aliases: ['aeld', 'prevent-addEventListener'] },
  'remove-node-text': { fn: removeNodeText, aliases: ['rmnt'] },
  'replace-node-text': { fn: replaceNodeText, aliases: ['rpnt', 'trusted-replace-node-text', 'trusted-rpnt'], trusted: true },
  'no-fetch-if': { fn: noFetchIf, aliases: ['prevent-fetch'] },
  'no-xhr-if': { fn: noXhrIf, aliases: ['prevent-xhr'] },
  'noeval-if': { fn: noevalIf, aliases: ['prevent-eval-if'] },
  'noeval': { fn: noeval, aliases: [] },
  'json-prune': { fn: jsonPrune, aliases: [] },
  'json-prune-fetch-response': { fn: jsonPruneFetchResponse, aliases: [] },
  'json-prune-xhr-response': { fn: jsonPruneXhrResponse, aliases: [] },
  'remove-attr': { fn: removeAttr, aliases: ['ra'] },
  'remove-class': { fn: removeClass, aliases: ['rc'] },
  'set-attr': { fn: setAttr, aliases: [] },
  'href-sanitizer': { fn: hrefSanitizer, aliases: [] },
  'remove-cookie': { fn: removeCookie, aliases: ['cookie-remover'] },
  'set-cookie': { fn: setCookie, aliases: [] },
  'set-local-storage-item': { fn: setLocalStorageItem, aliases: [] },
  'set-session-storage-item': { fn: setSessionStorageItem, aliases: [] },
  'nowebrtc': { fn: nowebrtc, aliases: [] },
  'prevent-innerHTML': { fn: preventInnerHTML, aliases: [] },
  'refresh-defuser': { fn: refreshDefuser, aliases: ['prevent-refresh'] },
  'disable-newtab-links': { fn: disableNewtabLinks, aliases: [] },
});
const NAMES = new Map();
for (const [n, s] of Object.entries(LIB)) for (const a of [n, ...s.aliases]) NAMES.set(a, n);

/** The canonical name for a filter's scriptlet name or alias ('set', 'set.js', 'set-constant'), else undefined. */
const canonical = name => NAMES.get(String(name || '').trim().replace(/\.js$/, ''));
/** May a list with this id use the scriptlet? Trusted ones only from the uBlock lists (as uBlock trusts only its own). */
const allowed = (name, listId) => { const c = canonical(name); return !!c && (!LIB[c].trusted || /^ublock-/.test(String(listId))); };

/**
 * Ghostery's Resources, by name only: lets the engine match `#@#+js(…)` exceptions written with an alias. The bodies stay
 * empty: Dot never runs Ghostery's assembled script strings (its arguments are pasted into a template literal unescaped).
 */
const resources = () => Object.entries(LIB).map(([n, s]) => ({ name: n + '.js', aliases: s.aliases.map(a => a + '.js'), body: '', dependencies: [] }));

/**
 * One constant script for a page: the kit, the scriptlets it names and their calls as JSON data. It runs only in the top
 * document of `host` (the CDP registration can outlive a navigation by a moment). @param {{name, args: string[]}[]} calls
 */
function build(host, calls) {
  const seen = new Set(), list = [];
  for (const c of calls) {
    const n = canonical(c && c.name), args = Array.isArray(c && c.args) ? c.args.map(a => String(a)) : [];
    const key = JSON.stringify([n, args]);
    if (n && !seen.has(key)) { seen.add(key); list.push([n, args]); }
  }
  if (!list.length) return '';
  const used = [...new Set(list.map(([n]) => n))];
  return `(() => { try { if (window !== window.top || location.hostname !== ${JSON.stringify(String(host))}) return; } catch (e) { return; }
let K; try { K = (${kit})(); } catch (e) { return; }
const S = { ${used.map(n => `${JSON.stringify(n)}: ${LIB[n].fn}`).join(',\n')} };
for (const [n, a] of ${JSON.stringify(list)}) { try { S[n](K, ...a); } catch (e) {} }
})();`;
}

module.exports = { LIB, canonical, allowed, resources, build, kit };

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
    class ET { addEventListener(t, f) { (listeners.get(this) || listeners.set(this, []).get(this)).push([t, f]); } dispatchEvent(e) { for (const [t, f] of listeners.get(this) || []) if (t === e.type) f.call(this, e); return true; } }
    class Doc extends ET { get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join('; '); } set cookie(c) {
      const [kv, ...attrs] = c.split(';'), i = kv.indexOf('='), k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
      evs.cookies = (evs.cookies || []).concat(c);
      if (attrs.some(a => /max-age=0/i.test(a))) jar.delete(k); else jar.set(k, v); } }
    const document = new Doc();
    Object.assign(document, { readyState: 'loading', currentScript: null });
    class PageResponse extends Response {} // the page's own: wrapping its json() never touches Node's
    const g = vm.createContext({ console, URL, atob, Response: PageResponse, Blob, Event });
    vm.runInContext('this.window = this; this.top = this;', g);
    const Node = function Node() {};
    Object.defineProperty(Node.prototype, 'textContent', { configurable: true, get() { return this._t || ''; }, set(v) { this._t = String(v); } });
    Object.assign(g, { document, Document: Doc, EventTarget: ET, Node, location: { hostname: host, href: `https://${host}/page`, reload() { evs.reloads = (evs.reloads || 0) + 1; } },
      localStorage: mkStore(), sessionStorage: mkStore(), evs, timers,
      setTimeout: (f, ms) => { timers.push({ f, ms, kind: 'timeout' }); return timers.length; }, setInterval: (f, ms) => { timers.push({ f, ms, kind: 'interval' }); return timers.length; },
      requestAnimationFrame: f => { timers.push({ f, kind: 'raf' }); return timers.length; }, stop: () => { evs.stopped = true; },
      eval: s => `ran:${s}`, open: (...a) => { evs.opened = a; return 'win'; }, fetch: async () => new PageResponse('{"ads":1,"keep":2}', { status: 200 }), ...extra });
    Object.setPrototypeOf(g, ET.prototype); // window is an EventTarget
    return g;
  }
  /** Run calls through the real build output in a page; returns the page. */
  const run = (calls, g = page(), host = 'site.test') => { const code = build(host, calls); assert.ok(code, 'built'); vm.runInContext(code, g); return g; };
  const ev = (g, s) => vm.runInContext(s, g);
  const throwsRef = (g, s) => { try { ev(g, s); return false; } catch (e) { return e && e.name === 'ReferenceError' && /^dot/.test(e.message); } };

  let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

  // the wrapper: top document of its host only; arguments travel as data (a backtick or quote never becomes code)
  { const g = page('other.test'); vm.runInContext(build('site.test', [{ name: 'set', args: ['a', 'true'] }]), g); ok(ev(g, 'typeof a') === 'undefined', 'another host: nothing runs'); }
  { const g = page(); g.top = {}; run([{ name: 'set', args: ['a', 'true'] }], g); ok(ev(g, 'typeof a') === 'undefined', 'a frame: nothing runs'); }
  { const g = page(); Object.defineProperty(g.Document.prototype, 'body', { configurable: true, get: () => null }); run([{ name: 'set', args: ['document.body.x', 'true'] }], g);
    ok(!Object.getOwnPropertyDescriptor(g.document, 'body'), 'a chain never shadows a built-in getter that is still null'); }
  { const g = run([{ name: 'set', args: ['x`);globalThis.pwn=1;(`', 'true'] }, { name: 'set', args: ['y"]);pwn=1;//', 'true'] }]); ok(ev(g, 'typeof pwn') === 'undefined', 'arguments are data'); }
  assert.strictEqual(build('a.test', [{ name: 'nope', args: [] }]), '', 'only known scriptlets');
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
  { class XHR { constructor() { this.l = {}; } open(m, u) { this.u = u; } send() { this.sent = true; } get responseType() { return ''; } dispatchEvent(e) { if (this['on' + e.type]) this['on' + e.type](e); } }
    const g = run([{ name: 'no-xhr-if', args: ['doubleclick', 'true'] }], page('site.test', { XMLHttpRequest: XHR, ProgressEvent: Event }));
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

  // nowebrtc, refresh-defuser, prevent-innerHTML (on a fake Element)
  { const g = page('site.test', { RTCPeerConnection: function RTCPeerConnection() { this.real = true; } });
    run([{ name: 'nowebrtc', args: [] }, { name: 'refresh-defuser', args: ['5'] }], g);
    ok(ev(g, `!new RTCPeerConnection().real && typeof new RTCPeerConnection().createDataChannel === 'function'`), 'nowebrtc');
    g.document.readyState = 'interactive'; run([{ name: 'refresh-defuser', args: ['2'] }], g); const t = g.timers.at(-1); t.f();
    ok(t.ms === 1900 && g.evs.stopped, 'refresh-defuser'); }
  { function Element() {} Object.defineProperty(Element.prototype, 'innerHTML', { configurable: true, get() { return this._h || ''; }, set(v) { this._h = v; } }); Element.prototype.matches = function (s) { return s === '.ad'; };
    const g = run([{ name: 'prevent-innerHTML', args: ['', 'adblock'] }], page('site.test', { Element }));
    ok(ev(g, `(() => { const e = new Element(); e.innerHTML = 'please disable adblock'; const f = new Element(); f.innerHTML = 'hi'; return e.innerHTML === '' && f.innerHTML === 'hi'; })()`), 'prevent-innerHTML'); }

  // DOM scriptlets in a fake page only check they install without throwing; the real DOM checks are in test/e2eScriptlets.js
  for (const [name, ...args] of [['rmnt', 'script', 'adblock'], ['rpnt', 'script', 'a', 'b'], ['ra', 'onclick'], ['rc', 'blur'], ['set-attr', '.x', 'data-a', '1'], ['href-sanitizer', 'a[href*="?url="]', '?url'], ['disable-newtab-links']]) {
    const g = page(); let threw = false;
    try { run([{ name, args }], g); } catch { threw = true; }
    ok(!threw, `${name} installs quietly without a DOM`);
  }

  // ---- coverage of the shipped lists: `##+js(...)` calls whose name (or alias) Dot runs ----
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
