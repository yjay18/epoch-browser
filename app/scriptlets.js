// Dot's own scriptlets: the small page patches that `##+js(name, args…)` filters ask for (defuse an anti-adblock timer,
// pin a variable, drop an ad script's text). OWNER: ADBLOCK. Contract: ARCHITECTURE.md 33.
// Written clean-room from behaviour docs only (uBlock's wiki "Resources Library" page; provenance in 33.4), never from
// uBlock's, AdGuard's or Brave's code. Each scriptlet is one self-contained function that main sends to the page as source
// text, with the filter's arguments as JSON data (never code). They run in the page's main world, top document only, on
// the host they were built for, through one shared kit of helpers and natives captured before any scriptlet wraps them.
// Nothing here may throw into the page: every scriptlet runs inside its own try.
'use strict';

/* eslint-disable no-undef */ // the functions below run in a page (window, document, …), never in Node
// ---- the kit: built once per page, before any scriptlet ----
// Every helper, and every scriptlet's code that runs when the page calls a wrapped function, uses natives captured here
// (methods uncurried: U.test(re, s) is RegExp.prototype.test as it was), so a page that patches a prototype later cannot
// steer or break them.
function kit() {
  const W = window, D = document, O = Object, Rf = Reflect, apply = Rf.apply, FP = Function.prototype;
  const uncurry = f => apply(FP.bind, FP.call, [f]);
  const SP = String.prototype, AP = Array.prototype, RP = RegExp.prototype, odef = Object.defineProperty, oown = uncurry(Object.prototype.hasOwnProperty);
  // RegExp methods look up exec (and String.replace looks up Symbol.replace) on the regex at call time: pin the natives
  // on each regex the kit uses, so a page's RegExp.prototype.exec cannot reach it
  const nExec = RP.exec, nRep = RP[Symbol.replace], nTest = uncurry(RP.test), nExecU = uncurry(RP.exec), nReplace = uncurry(SP.replace);
  const pin = re => { if (re && typeof re === 'object' && !oown(re, 'exec')) { odef(re, 'exec', { value: nExec }); odef(re, Symbol.replace, { value: nRep }); } return re; };
  const U = {
    test: (re, s) => nTest(pin(re), s), exec: (re, s) => nExecU(pin(re), s), replace: (s, p, r) => nReplace(s, pin(p), r), split: uncurry(SP.split),
    slice: uncurry(SP.slice), indexOf: uncurry(SP.indexOf), includes: uncurry(SP.includes), startsWith: uncurry(SP.startsWith),
    trim: uncurry(SP.trim), lower: uncurry(SP.toLowerCase), upper: uncurry(SP.toUpperCase), join: uncurry(AP.join), map: uncurry(AP.map),
    filter: uncurry(AP.filter), some: uncurry(AP.some), every: uncurry(AP.every), push: uncurry(AP.push), splice: uncurry(AP.splice),
    aslice: uncurry(AP.slice), isArray: Array.isArray, toStr: uncurry(FP.toString), str: String, num: Number,
    atob: window.atob, decodeURIComponent, encodeURIComponent,
  };
  const def = O.defineProperty, desc = O.getOwnPropertyDescriptor, keys = O.keys, proto = O.getPrototypeOf;
  const hasOwn = uncurry(O.prototype.hasOwnProperty);
  const Re = W.RegExp, Px = W.Proxy, parse = JSON.parse, stringify = JSON.stringify, rand = Math.random, Rget = Rf.get;
  const setT = W.setTimeout, on = W.EventTarget && W.EventTarget.prototype.addEventListener;
  const textGet = W.Node && desc(W.Node.prototype, 'textContent');
  const cookieD = W.Document && desc(W.Document.prototype, 'cookie');
  const Resp = W.Response, MO = W.MutationObserver, Err = W.Error, RefErr = W.ReferenceError;
  const magic = 'dot' + U.slice(rand().toString(36), 2, 10);
  const K = {
    W, D, U, apply, def, desc, keys, hasOwn, parse, stringify, Resp, magic,
    setTimeout: (fn, ms) => apply(setT, W, [fn, ms]),
    on: (t, type, fn, o) => { try { apply(on, t, [type, fn, o]); } catch (e) {} },
    // '/body/flags' is a regex; anything else matches as plain text. A bad regex never matches.
    re(s) {
      s = U.str(s == null ? '' : s);
      const m = U.exec(/^\/(.+)\/([dgimsuvy]*)$/, s);
      try { return m ? new Re(m[1], m[2]) : new Re(U.replace(s, /[.*+?^${}()|[\]\\]/g, '\\$&')); } catch (e) { return /(?!)/; }
    },
    test(re, s) { re.lastIndex = 0; return U.test(re, s); },
    // a needle as a predicate: '' matches everything, a leading '!' inverts
    match(s) {
      s = U.str(s == null ? '' : s);
      if (s === '') return () => true;
      const not = s[0] === '!', re = K.re(not ? U.slice(s, 1) : s);
      return x => K.test(re, U.str(x)) !== not;
    },
    text(x) {
      try {
        if (typeof x === 'function') return U.toStr(x);
        if (x && typeof x === 'object' && typeof x.handleEvent === 'function') return U.toStr(x.handleEvent);
        return U.str(x);
      } catch (e) { return ''; }
    },
    nodeText: n => { try { return textGet ? apply(textGet.get, n, []) : n.textContent; } catch (e) { return ''; } },
    setNodeText: (n, v) => { try { if (textGet) apply(textGet.set, n, [v]); else n.textContent = v; } catch (e) {} },
    abort() { throw new RefErr(magic); },
    // replace owner[prop] (a function) by a Proxy around it: Function.prototype.toString then reads
    // "function () { [native code] }" (native, but without the name)
    wrap(owner, prop, applyFn) {
      try {
        const d = desc(owner, prop), f = d ? d.value : owner[prop];
        if (typeof f !== 'function' || (d && !d.writable && !d.configurable)) return false;
        const p = new Px(f, { apply: applyFn });
        if (d) def(owner, prop, { ...d, value: p }); else owner[prop] = p;
        return true;
      } catch (e) { return false; }
    },
    // the descriptor of prop on owner or the nearest prototype that has it
    find(o, prop) { for (; o; o = proto(o)) { const d = desc(o, prop); if (d) return d; } return undefined; },
    // an own accessor on owner that runs onGet / onSet first, then behaves as the property did: an own value is kept
    // here, an own or inherited getter or setter (document.readyState, document.cookie, on* handlers) is called with this
    trap(owner, prop, onGet, onSet) {
      const own = desc(owner, prop);
      if (own && !own.configurable) return;
      const up = proto(owner), inh = own ? undefined : K.find(up, prop);
      let v = own && 'value' in own ? own.value : undefined, kept = !!own && 'value' in own;
      def(owner, prop, { configurable: true, enumerable: (own || inh || { enumerable: true }).enumerable,
        get() {
          if (onGet) onGet();
          if (own && own.get) return apply(own.get, this, []);
          if (kept) return v;
          return up ? Rget(up, prop, this) : undefined;
        },
        set(x) {
          if (onSet) onSet(x);
          if (own && own.set) { apply(own.set, this, [x]); return; }
          if (own && own.get) return; // a getter alone: the write goes nowhere, as before
          if (!kept && inh && inh.set) { apply(inh.set, this, [x]); return; }
          if (!kept && inh && inh.get) return;
          v = x; kept = true;
        } });
    },
    // run leaf(owner, prop) on the object a dotted chain ends at; a missing link is waited for through a setter
    chain(path, leaf, owner = W) {
      if (!path) return;
      const i = U.indexOf(path, '.');
      if (i < 0) { leaf(owner, path); return; }
      const head = U.slice(path, 0, i), rest = U.slice(path, i + 1);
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
    // the value a chain's last property holds now, without running an own getter
    valueOf(owner, prop) {
      const d = desc(owner, prop);
      if (d) return 'value' in d ? d.value : undefined;
      try { return owner[prop]; } catch (e) { return undefined; }
    },
    // the page's stack at this point, with the document's own inline code named inlineScript
    stack() {
      let s = '';
      try { s = U.str(new Err().stack || ''); } catch (e) {}
      const page = U.split(U.str(W.location.href), '#')[0], out = [], lines = U.split(s, '\n');
      for (let i = 1; i < lines.length; i++) U.push(out, U.join(U.split(U.trim(lines[i]), page + ':'), 'inlineScript:'));
      return U.join(out, '\n');
    },
    // name, value pairs after the fixed arguments, as an object
    opts(list) { const o = {}; for (let i = 0; i + 1 < list.length; i += 2) o[U.str(list[i])] = U.str(list[i + 1]); return o; },
    // runAt: '' / loading / 1 now, interactive / end / 2 at DOMContentLoaded, complete / idle / 3 at load
    when(at, fn) {
      const a = U.str(at || '');
      if (U.test(/^(interactive|end|2)$/, a) && D.readyState === 'loading') return K.on(D, 'DOMContentLoaded', fn, { once: true });
      if (U.test(/^(complete|idle|3)$/, a) && D.readyState !== 'complete') return K.on(W, 'load', fn, { once: true });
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
      const t = ' ' + U.trim(U.str(toks || '')) + ' ', safe = () => { try { run(); } catch (e) {} };
      if (U.includes(t, ' asap ')) safe();
      K.when(U.includes(t, ' complete ') ? 'complete' : 'interactive', safe);
      if (!U.includes(t, ' stay ')) return;
      let queued = false;
      K.observe(() => { if (!queued) { queued = true; K.setTimeout(() => { queued = false; safe(); }, 0); } }, attrs);
    },
    all(sel) { try { return D.querySelectorAll(sel); } catch (e) { return []; } },
    unquote: s => U.replace(U.str(s == null ? '' : s), /^"(.*)"$/, '$1'),
    abs(u) { try { return new W.URL(U.str(u), W.location.href).href; } catch (e) { return U.str(u); } },
    // fetch(input, init) as the plain properties a condition can name
    fetchProps(input, init) {
      const p = { url: '', method: 'GET' };
      if (input && typeof input === 'object' && 'url' in input) {
        const ks = ['url', 'method', 'mode', 'credentials', 'cache', 'redirect', 'referrer', 'referrerPolicy', 'integrity', 'keepalive'];
        for (let i = 0; i < ks.length; i++) p[ks[i]] = input[ks[i]];
      } else p.url = K.abs(input);
      if (init && typeof init === 'object') { const ks = keys(init); for (let i = 0; i < ks.length; i++) p[ks[i]] = init[ks[i]]; }
      p.method = U.upper(U.str(p.method || 'GET'));
      return p;
    },
    // space-separated conditions, all must hold: name:value against that property, anything else against the URL
    conds(spec) {
      const tests = [], parts = U.filter(U.split(U.str(spec || ''), /\s+/), Boolean);
      for (let j = 0; j < parts.length; j++) {
        const part = parts[j], i = U.indexOf(part, ':'), name = i > 0 ? U.slice(part, 0, i) : '';
        if (U.test(/^(url|method|mode|credentials|cache|redirect|referrer|referrerPolicy|integrity|keepalive|body|headers|priority)$/, name)) {
          const m = K.match(U.slice(part, i + 1));
          U.push(tests, p => m(p[name] === undefined ? '' : typeof p[name] === 'object' ? K.text(p[name]) : U.str(p[name])));
        } else { const m = K.match(part); U.push(tests, p => m(p.url)); }
      }
      return p => { for (let i = 0; i < tests.length; i++) if (!tests[i](p)) return false; return true; };
    },
    rand(n) { let s = ''; while (s.length < n) s += U.slice(rand().toString(36), 2); return U.slice(s, 0, n); },
    // a stand-in response body: true (10 random characters), emptyObj, emptyArr, emptyStr, length:min[-max]
    body(d) {
      d = U.str(d || '');
      if (d === 'true') return K.rand(10);
      if (d === 'emptyObj') return '{}';
      if (d === 'emptyArr') return '[]';
      const m = U.exec(/^length:(\d+)(?:-(\d+))?$/, d);
      if (m) { const lo = Math.min(+m[1], 500000), hi = Math.min(m[2] ? +m[2] : lo, 500000); return K.rand(lo + Math.floor(rand() * Math.max(0, hi - lo + 1))); }
      return ''; // emptyStr, war:… (no resources in Dot) and anything else
    },
    // the keys a path step walks: [] and [-] an array's indexes, * and {-} an object's own keys
    stepKeys(o, k) {
      if (k === '[]' || k === '[-]') { const out = []; if (U.isArray(o)) for (let i = 0; i < o.length; i++) U.push(out, i); return out; }
      return keys(o);
    },
    // json paths: a.b.c, [] each array item, * each own property, [-] / {-} drop the item / property the rest of the path is in
    has(o, parts, at = 0) {
      if (at >= parts.length) return true;
      if (!o || typeof o !== 'object') return false;
      const k = parts[at];
      if (k === '[]' || k === '*' || k === '[-]' || k === '{-}') { const ks = K.stepKeys(o, k); for (let i = 0; i < ks.length; i++) if (K.has(o[ks[i]], parts, at + 1)) return true; return false; }
      return hasOwn(o, k) && K.has(o[k], parts, at + 1);
    },
    prune(o, parts, at = 0) {
      if (!o || typeof o !== 'object' || at >= parts.length) return;
      const k = parts[at], last = at === parts.length - 1;
      if (k === '[-]') { if (U.isArray(o)) for (let i = o.length - 1; i >= 0; i--) if (K.has(o[i], parts, at + 1)) U.splice(o, i, 1); return; }
      if (k === '{-}') { const ks = keys(o); for (let i = 0; i < ks.length; i++) if (K.has(o[ks[i]], parts, at + 1)) delete o[ks[i]]; return; }
      if (k === '[]' || k === '*') { const ks = K.stepKeys(o, k); for (let i = 0; i < ks.length; i++) { if (last) delete o[ks[i]]; else K.prune(o[ks[i]], parts, at + 1); } return; }
      if (last) { if (hasOwn(o, k)) delete o[k]; return; }
      K.prune(o[k], parts, at + 1);
    },
    // json-prune's three arguments as one function that prunes an object in place (and returns it). need: paths that must
    // all be there; a /regex/ there only picks what uBlock logs, so it does not gate. stack: must match the call stack.
    pruner(prune, need, stackNeedle) {
      const words = s => U.map(U.filter(U.split(U.str(s || ''), /\s+/), Boolean), p => U.split(p, '.'));
      const paths = words(prune), req = U.test(/^\/.*\/[a-z]*$/, U.str(need || '')) ? [] : words(need);
      const st = stackNeedle ? K.match(stackNeedle) : null;
      return o => {
        try {
          if (!paths.length || !o || typeof o !== 'object') return o;
          for (let i = 0; i < req.length; i++) if (!K.has(o, req[i])) return o;
          if (st && !st(K.stack())) return o;
          for (let i = 0; i < paths.length; i++) K.prune(o, paths[i]);
        } catch (e) {}
        return o;
      };
    },
    getCookie() { try { return cookieD ? apply(cookieD.get, D, []) : D.cookie; } catch (e) { return ''; } },
    setCookie(c) { try { if (cookieD) apply(cookieD.set, D, [c]); else D.cookie = c; } catch (e) {} },
    cookieOf(name) {
      const parts = U.split(K.getCookie(), ';');
      for (let j = 0; j < parts.length; j++) {
        const part = parts[j], i = U.indexOf(part, '='), k = U.trim(i < 0 ? part : U.slice(part, 0, i));
        if (k === name) return i < 0 ? '' : U.trim(U.slice(part, i + 1));
      }
      return null;
    },
    // the words set-cookie accepts (any case), and set-*-storage-item's as well
    cookieWords: U.split('accept reject accepted rejected notaccepted allow disallow deny allowed denied approved disapproved checked unchecked dismiss dismissed enable disable enabled disabled essential nonessential forbidden forever hide hidden necessary required ok on off true t false f yes y no n all none functional granted done decline declined closed next mandatory disagree agree', ' '),
    smallInt: (s, lo) => U.test(/^-?\d+$/, s) && +s >= lo && +s <= 32767,
    // set-*-storage-item: one key (or every key a /regex/ matches, for $remove$)
    storage(kind, key, value) {
      let st;
      try { st = W[kind]; } catch (e) { return; }
      if (!st) return;
      key = K.unquote(key);
      if (!key) return;
      const v = U.str(value == null ? '' : value);
      if (v === '$remove$') {
        if (U.test(/^\/.+\/[a-z]*$/, key)) { const re = K.re(key), ks = keys(st); for (let i = 0; i < ks.length; i++) if (K.test(re, ks[i])) st.removeItem(ks[i]); }
        else st.removeItem(key);
        return;
      }
      let out = null;
      if (v === '' || v === "''" || v === '""' || v === 'emptyStr') out = '';
      else if (v === '{}' || v === 'emptyObj') out = '{}';
      else if (v === '[]' || v === 'emptyArr') out = '[]';
      else if (K.smallInt(v, -32767) || v === 'undefined' || v === 'null' || U.includes(K.cookieWords, U.lower(v))) out = v;
      if (out === null) return;
      try { st.setItem(key, out); } catch (e) {} // a full storage: left as it is
    },
    // the timer defusers: needle against the callback's source, delay exact, a-b, a-, -b (either may start with '!')
    timerIf(name, needle, delay) {
      needle = U.str(needle == null ? '' : needle); delay = U.str(delay == null ? '' : delay);
      if (needle === '' && delay === '') return; // no arguments: uBlock only logs
      const m = K.match(needle);
      let dm = () => true;
      if (delay !== '') {
        const not = delay[0] === '!', d = not ? U.slice(delay, 1) : delay, r = U.exec(/^(\d*)-(\d*)$/, d);
        const lo = r ? (r[1] === '' ? -Infinity : +r[1]) : +d, hi = r ? (r[2] === '' ? Infinity : +r[2]) : +d;
        dm = x => { const n = U.num(x) || 0; return (n >= lo && n <= hi) !== not; };
      }
      K.wrap(W, name, (t, self, a) => {
        if (m(K.text(a[0])) && dm(a[1])) { a = U.aslice(a); a[0] = function () {}; }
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
        if (m(K.text(a[0])) && (want === null || (U.num(a[1]) || 0) === want)) { a = U.aslice(a); a[1] = (U.num(a[1]) || 0) * b; }
        return apply(t, self, a);
      });
    },
    // remove-node-text / replace-node-text: nodes named name (script, #text, …) whose text matches, as they are added.
    // They stop when the document is interactive (DOMContentLoaded), as the wiki says; stay, 1 keeps them; quitAfter, ms
    // stops them that long after load.
    nodeEdit(name, needle, edit, toks) {
      if (!name || !needle) return;
      const want = U.lower(U.str(name)), re = K.re(needle), o = K.opts(toks);
      const inc = o.includes || o.condition ? K.match(o.includes || o.condition) : null, exc = o.excludes ? K.match(o.excludes) : null;
      let left = parseInt(o.sedCount, 10) || 0, stop = () => {};
      const handle = n => {
        if (!n || U.lower(U.str(n.nodeName)) !== want) return;
        const s = K.nodeText(n);
        if (!K.test(re, s) || (inc && !inc(s)) || (exc && exc(s))) return;
        const next = edit(s, re);
        if (next === s) return;
        K.setNodeText(n, next);
        if (left && --left === 0) stop();
      };
      if (want[0] !== '#') { const ns = K.all(want); for (let i = 0; i < ns.length; i++) handle(ns[i]); }
      stop = K.observe(recs => {
        for (let i = 0; i < recs.length; i++) {
          const r = recs[i], added = r.addedNodes || [];
          handle(r.target);
          for (let j = 0; j < added.length; j++) { const n = added[j]; handle(n); if (n.nodeType === 3) handle(n.parentNode); }
        }
      });
      if (o.stay === '1') return;
      const q = parseInt(o.quitAfter, 10);
      if (q > 0) K.when('complete', () => K.setTimeout(stop, q));
      else K.when('interactive', () => stop());
    },
  };
  K.on(W, 'error', e => { if (e && typeof e.message === 'string' && U.includes(e.message, magic)) e.preventDefault(); }, true);
  return K;
}

// ---- the scriptlets: (K, ...the filter's arguments as strings) ----

function setConstant(K, path, raw, ...rest) {
  const U = K.U, r = U.str(raw == null ? '' : raw);
  const T = { undefined: [undefined], false: [false], true: [true], null: [null], '': [''], "''": [''], '""': [''], emptyStr: [''],
    '[]': [[]], emptyArr: [[]], '{}': [{}], emptyObj: [{}],
    noopFunc: [function () {}], trueFunc: [function () { return true; }], falseFunc: [function () { return false; }],
    throwFunc: [function () { throw new Error(K.magic); }] };
  let v;
  if (K.hasOwn(T, r)) v = T[r][0];
  else if (K.smallInt(r, -32767)) v = +r;
  else return; // anything else is not a value set-constant takes
  const o = rest.length % 2 ? { runAt: rest[0], ...K.opts(U.aslice(rest, 1)) } : K.opts(rest);
  const as = U.lower(U.replace(U.str(o.as || ''), /^as/i, ''));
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

// reading throws; writes are ignored (the wiki's words)
function abortOnPropertyRead(K, path) {
  K.chain(path, (owner, prop) => {
    const d = K.desc(owner, prop);
    if (d && !d.configurable) return;
    K.def(owner, prop, { configurable: true, enumerable: d ? d.enumerable : true, get: () => K.abort(), set: () => {} });
  });
}

// writing throws; reading still gives the live value (an inherited getter is called, not snapshotted)
function abortOnPropertyWrite(K, path) {
  K.chain(path, (owner, prop) => K.trap(owner, prop, null, () => K.abort()));
}

// context: matched against the decoded value of a data: src ("data:…" plus its decoded content), so /^data:/ picks
// data: scripts; needle against the script's content (a data: script's decoded content)
function abortCurrentScript(K, path, needle, context) {
  const U = K.U, m = K.match(needle), ctx = context ? K.match(context) : null, D = K.D;
  const check = () => {
    const s = D.currentScript;
    if (!s || U.lower(U.str(s.nodeName)) !== 'script') return;
    let text;
    const src = s.getAttribute('src');
    if (src) {
      if (!U.test(/^data:/i, src)) return; // an external file is not the current inline script
      const i = U.indexOf(src, ','), head = U.slice(src, 0, i + 1);
      try { text = U.test(/;base64,$/i, head) ? U.atob(U.slice(src, i + 1)) : U.decodeURIComponent(U.slice(src, i + 1)); } catch (e) { return; }
      if (ctx && !ctx(head + text)) return;
    } else {
      if (ctx) return;
      text = K.nodeText(s);
    }
    if (m(text)) K.abort();
  };
  K.chain(path, (owner, prop) => K.trap(owner, prop, check, check));
}

function abortOnStackTrace(K, path, needle) {
  if (!needle) return; // without a needle uBlock only logs
  const m = K.match(needle), check = () => { if (m(K.stack())) K.abort(); };
  K.chain(path, (owner, prop) => K.trap(owner, prop, check, check));
}

// needle against all of window.open's arguments joined by spaces (the wiki: "all the arguments are joined as a single
// space-separated string"), so `nowoif, _blank` matches the target
function noWindowOpenIf(K, needle, delay, decoy) {
  if (needle === 'debug') return; // uBlock's debug mode prevents nothing
  const U = K.U, m = K.match(needle), D = K.D;
  K.wrap(K.W, 'open', (t, self, a) => {
    const words = [];
    for (let i = 0; i < a.length; i++) U.push(words, K.text(a[i]));
    if (!m(U.join(words, ' '))) return K.apply(t, self, a);
    const s = parseFloat(delay);
    if (!(s > 0)) return null;
    // a decoy for a page that checks its pop-up opened: a hidden frame (an object with obj), whose window is returned and
    // goes away after delay seconds; blank loads about:blank instead of the URL
    const url = decoy === 'blank' ? 'about:blank' : K.abs(a[0] || 'about:blank');
    if (!U.test(/^(https?:|about:blank$)/, url)) return null;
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
  const U = K.U;
  type = U.str(type == null ? '' : type); needle = U.str(needle == null ? '' : needle);
  if (type === '' && needle === '') return; // no arguments: uBlock only logs
  const mt = K.match(type), mh = K.match(needle), o = K.opts(toks), els = o.elements, W = K.W, D = K.D;
  const matches = W.Element && W.Element.prototype.matches;
  const mine = self => {
    if (!els) return true;
    if (els === 'window') return self === W;
    if (els === 'document') return self === D;
    try { return !!self && !!matches && K.apply(matches, self, [els]); } catch (e) { return false; }
  };
  K.when(o.runAt, () => K.wrap(W.EventTarget.prototype, 'addEventListener', (t, self, a) => {
    if (mine(self) && mt(U.str(a[0])) && mh(K.text(a[1]))) return undefined;
    return K.apply(t, self, a);
  }));
}

function removeNodeText(K, name, needle, ...toks) { K.nodeEdit(name, needle, () => '', toks); }

// trusted: a code-execution primitive (it rewrites inline scripts), so only the uBlock lists may use it (worker.js and
// blocker.scriptletsFor keep it from any other list)
function replaceNodeText(K, name, pattern, replacement, ...toks) {
  const U = K.U, by = U.str(replacement == null ? '' : replacement);
  K.nodeEdit(name, pattern, (s, re) => { re.lastIndex = 0; return U.replace(s, re, by); }, toks);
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
  const U = K.U, test = K.conds(conds), W = K.W, X = W.XMLHttpRequest;
  if (!X) return;
  const hit = new WeakMap(), Ev = W.Event, PEv = W.ProgressEvent || W.Event, dispatch = W.EventTarget.prototype.dispatchEvent;
  K.wrap(X.prototype, 'open', (t, self, a) => {
    try { const p = { method: U.upper(U.str(a[0] || 'GET')), url: K.abs(a[1]) }; if (test(p)) hit.set(self, p); else hit.delete(self); } catch (e) {}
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
    const ks = K.keys(v);
    for (let i = 0; i < ks.length; i++) K.def(self, ks[i], { configurable: true, value: v[ks[i]] });
    K.setTimeout(() => {
      const evs = ['readystatechange', 'load', 'loadend'];
      for (let i = 0; i < evs.length; i++) try { K.apply(dispatch, self, [i ? new PEv(evs[i]) : new Ev(evs[i])]); } catch (e) {}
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
  const fix = K.pruner(prune, need, stack), R = K.W.Response, then = Promise.prototype.then;
  K.wrap(JSON, 'parse', (t, self, a) => fix(K.apply(t, self, a)));
  if (R) K.wrap(R.prototype, 'json', (t, self, a) => K.apply(then, K.apply(t, self, a), [fix]));
}

function jsonPruneFetchResponse(K, prune, need, ...toks) {
  if (!prune) return;
  const o = K.opts(toks), test = o.propsToMatch ? K.conds(o.propsToMatch) : () => true;
  const fix = K.pruner(prune, need, o.stackToMatch), then = Promise.prototype.then, R = K.W.Response.prototype;
  const clone = R.clone, text = R.text;
  K.wrap(K.W, 'fetch', (t, self, a) => {
    const out = K.apply(t, self, a);
    let p;
    try { p = K.fetchProps(a[0], a[1]); } catch (e) { return out; }
    if (!test(p)) return out;
    return K.apply(then, out, [res => K.apply(then, K.apply(text, K.apply(clone, res, []), []), [txt => {
      let j;
      try { j = K.parse(txt); } catch (e) { return res; }
      if (!j || typeof j !== 'object') return res;
      const r = new K.Resp(K.stringify(fix(j)), { status: res.status, statusText: res.statusText, headers: res.headers });
      try { K.def(r, 'url', { value: res.url }); K.def(r, 'type', { value: res.type }); K.def(r, 'redirected', { value: res.redirected }); } catch (e) {}
      return r;
    }, () => res])]);
  });
}

function jsonPruneXhrResponse(K, prune, need, ...toks) {
  if (!prune) return;
  const U = K.U, X = K.W.XMLHttpRequest;
  if (!X) return;
  const o = K.opts(toks), test = o.propsToMatch ? K.conds(o.propsToMatch) : () => true;
  const fix = K.pruner(prune, need, o.stackToMatch), P = X.prototype;
  const rs = K.desc(P, 'response'), rt = K.desc(P, 'responseText'), ready = K.desc(P, 'readyState'), rtype = K.desc(P, 'responseType');
  if (!rs || !rt || !ready) return;
  const done = new WeakMap();
  const read = self => {
    if (K.apply(ready.get, self, []) !== 4) return null;
    let c = done.get(self);
    if (c) return c;
    const type = rtype ? K.apply(rtype.get, self, []) : self.responseType, raw = K.apply(rs.get, self, []);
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
      if (test({ method: U.upper(U.str(a[0] || 'GET')), url: K.abs(a[1]) })) {
        K.def(self, 'response', { configurable: true, get() { const c = read(self); return c ? c.response : K.apply(rs.get, self, []); } });
        K.def(self, 'responseText', { configurable: true, get() { const c = read(self); return c ? c.responseText : K.apply(rt.get, self, []); } });
      }
    } catch (e) {}
    return K.apply(t, self, a);
  });
}

function removeAttr(K, attrs, selector, toks) {
  const U = K.U, names = U.filter(U.map(U.split(U.str(attrs || ''), '|'), s => U.trim(s)), Boolean);
  if (!names.length) return;
  const sel = selector || U.join(U.map(names, n => `[${CSS.escape(n)}]`), ',');
  K.dom(() => { const els = K.all(sel); for (let i = 0; i < els.length; i++) for (let j = 0; j < names.length; j++) els[i].removeAttribute(names[j]); }, toks, names);
}

function removeClass(K, classes, selector, toks) {
  const U = K.U, names = U.filter(U.map(U.split(U.str(classes || ''), '|'), s => U.trim(s)), Boolean);
  if (!names.length) return;
  const sel = selector || U.join(U.map(names, n => `.${CSS.escape(n)}`), ',');
  K.dom(() => { const els = K.all(sel); for (let i = 0; i < els.length; i++) for (let j = 0; j < names.length; j++) els[i].classList.remove(names[j]); }, toks, ['class']);
}

function setAttr(K, selector, attr, value) {
  const U = K.U, v = U.str(value == null ? '' : value);
  attr = U.str(attr || '');
  // never an event handler (that would be code) and only the documented values
  if (!selector || !attr || U.test(/^on/i, attr) || !U.test(/^[A-Za-z_:][-\w:.]*$/, attr)) return;
  const copy = U.exec(/^\[([-\w:.]+)\]$/, v);
  if (!copy && !(v === '' || v === 'true' || v === 'false' || K.smallInt(v, 0))) return;
  K.dom(() => {
    const els = K.all(selector);
    for (let i = 0; i < els.length; i++) {
      const el = els[i], next = copy ? el.getAttribute(copy[1]) : v;
      if (next !== null && el.getAttribute(attr) !== next) el.setAttribute(attr, next);
    }
  }, 'stay', [attr]);
}

function hrefSanitizer(K, selector, source) {
  if (!selector) return;
  const U = K.U, src = U.str(source || '');
  const pick = a => {
    if (src === '' || src === 'text') return U.trim(K.nodeText(a));
    const at = U.exec(/^\[([-\w:.]+)\]$/, src);
    if (at) return a.getAttribute(at[1]);
    if (src[0] === '?') {
      let u = a.href;
      const qs = U.split(U.slice(src, 1), '?');
      for (let i = 0; i < qs.length; i++) { try { u = new K.W.URL(u).searchParams.get(qs[i]); } catch (e) { return null; } if (!u) return null; }
      return u;
    }
    return null;
  };
  K.dom(() => {
    const els = K.all(selector);
    for (let i = 0; i < els.length; i++) {
      const a = els[i];
      if (U.lower(U.str(a.nodeName)) !== 'a' || !a.hasAttribute('href')) continue;
      const v = pick(a);
      let ok = false;
      try { ok = !!v && U.test(/^https?:$/, new K.W.URL(v).protocol); } catch (e) {}
      if (ok && a.getAttribute('href') !== v) a.setAttribute('href', v);
    }
  }, 'stay', ['href']);
}

function removeCookie(K, needle, ...toks) {
  const U = K.U, m = K.match(needle), o = K.opts(toks), host = K.W.location.hostname;
  const doms = ['', host, '.' + host];
  if (U.startsWith(host, 'www.')) U.push(doms, U.slice(host, 4), U.slice(host, 3));
  const kill = () => {
    const parts = U.split(K.getCookie(), ';');
    for (let j = 0; j < parts.length; j++) {
      const part = parts[j], i = U.indexOf(part, '='), name = U.trim(i < 0 ? part : U.slice(part, 0, i));
      if (!name || !m(name)) continue;
      for (let d = 0; d < doms.length; d++) { K.setCookie(`${name}=; Max-Age=0; path=/${doms[d] ? '; domain=' + doms[d] : ''}`); K.setCookie(`${name}=; Max-Age=0${doms[d] ? '; domain=' + doms[d] : ''}`); }
    }
  };
  K.on(K.W, 'beforeunload', kill);
  if (!o.when) { kill(); return; }
  const evs = U.filter(U.split(o.when, /\s+/), Boolean);
  for (let i = 0; i < evs.length; i++) K.on(K.W, evs[i], () => K.setTimeout(kill, 500), { passive: true, capture: true });
}

function setCookie(K, name, value, path, ...toks) {
  const U = K.U, v = U.str(value == null ? '' : value);
  name = K.unquote(name);
  if (!name || U.test(/[;=\s]/, name)) return;
  if (!(K.smallInt(v, -32767) || U.includes(K.cookieWords, U.lower(v)))) return;
  const o = K.opts(toks), before = K.cookieOf(encodeURIComponent(name));
  if (before !== null && o.dontOverwrite === '1') return;
  let c = `${encodeURIComponent(name)}=${encodeURIComponent(v)}`;
  if (path !== 'none') c += `; path=${path || '/'}`;
  if (U.test(/^__(Secure|Host)-/, name)) c += '; Secure';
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
  const names = ['RTCPeerConnection', 'webkitRTCPeerConnection'];
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    if (!(n in W)) continue;
    try { const d = K.desc(W, n); K.def(W, n, { configurable: true, writable: d ? !!d.writable : true, enumerable: d ? d.enumerable : false, value: Fake }); } catch (e) {}
  }
}

function preventInnerHTML(K, selector, needle) {
  const E = K.W.Element, d = E && K.desc(E.prototype, 'innerHTML');
  if (!d || !d.set) return;
  const m = K.match(needle), matches = E.prototype.matches;
  K.def(E.prototype, 'innerHTML', { ...d, set: new Proxy(d.set, { apply(t, self, a) {
    try { if ((!selector || K.apply(matches, self, [selector])) && m(K.U.str(a[0]))) return undefined; } catch (e) {}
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
  const closest = K.W.Element && K.W.Element.prototype.closest;
  K.on(K.D, 'click', e => {
    let a = null;
    try { a = e.target && closest ? K.apply(closest, e.target, ['a[target]']) : null; } catch (err) {}
    if (a && !K.U.test(/^_(self|top|parent)$/i, a.getAttribute('target') || '')) e.preventDefault();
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
/** Is it a trusted scriptlet (a code-execution primitive only uBlock's own lists may use)? */
const trusted = name => { const c = canonical(name); return !!c && !!LIB[c].trusted; };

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

module.exports = { LIB, canonical, allowed, trusted, resources, build, kit };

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
    const g = vm.createContext({ console, URL, atob, Response: PageResponse, Blob, Event });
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

  // the kit keeps the natives it captured: a page that patches RegExp, String and Array afterwards changes nothing
  { const g = run([{ name: 'nostif', args: ['adblock'] }, { name: 'set', args: ['flag', 'false'] }]);
    ev(g, `RegExp.prototype.test = () => false; RegExp.prototype.exec = () => null; String.prototype.slice = () => ''; Array.prototype.join = () => '';
      setTimeout(function adblock() {}, 5);`);
    ok(String(g.timers[0].f).replace(/\s/g, '') === 'function(){}', 'captured natives: a patched RegExp.prototype.test does not stop nostif');
    ok(/\[native code\]/.test(ev(g, 'Function.prototype.toString.call(setTimeout)')), 'a wrapped function reads as native code'); }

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
