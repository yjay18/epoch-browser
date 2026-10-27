// Ad and tracker blocking. OWNER: ADBLOCK. Contract: ARCHITECTURE.md 14.5 and 25.8. The only module allowed to use ses.webRequest.
// Ghostery's engine with EasyList, EasyPrivacy and uBlock's lists: shipped in adblock-lists/, cached once per install in
// Shared/adblock, updated weekly while Dot is open. Until an engine is ready the bundled data/blocklist.txt domains apply.
// Never a page preload or IPC in web tabs: requests go through webRequest, hiding rules through insertCSS.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const P = require('./paths');
const { writePrivate } = require('./store');
const { siteOf } = require('./agent'); // pure
const W = require('./adblock-lists/worker');
const SL = require('./scriptlets');

/** Parse the list file: one lower-case domain per line, '#' comments and blank lines ignored. @returns {Set<string>} */
function parseList(text) {
  const set = new Set();
  for (const raw of String(text).split('\n')) {
    const d = raw.replace(/#.*/, '').trim().toLowerCase();
    if (d) set.add(d);
  }
  return set;
}

/**
 * Pure: the domain list's answer (used until the engine is ready). Should a request to reqUrl, made by a page at topUrl,
 * be blocked? False when disabled, when the top site is an exception, or when the request is first-party; true when the
 * request host or any parent domain with at least 2 labels is listed.
 * @param {string} reqUrl @param {string} topUrl
 * @param {{list: Set<string>, enabled: boolean, exceptions: string[]}} opts
 */
function shouldBlock(reqUrl, topUrl, { list, enabled, exceptions = [] } = {}) {
  if (!enabled || !list || !list.size) return false;
  let host;
  try { host = new URL(reqUrl).hostname.toLowerCase().replace(/\.$/, ''); } catch { return false; }
  const top = siteOf(topUrl);
  if (top && exceptions.includes(top)) return false;
  const req = siteOf(String(reqUrl).replace(/^ws(s?):/i, 'http$1:')); // siteOf knows only http(s)
  if (!req || req === top) return false;
  const labels = host.split('.');
  for (let i = 0; i <= labels.length - 2; i++) if (list.has(labels.slice(i).join('.'))) return true;
  return false;
}

// ---- lists ----
const UBO = 'https://ublockorigin.github.io/uAssets/filters/';
const LISTS = Object.freeze([
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt' },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt' },
  { id: 'ublock-filters', name: 'uBlock filters', url: UBO + 'filters.txt' },
  { id: 'ublock-privacy', name: 'uBlock privacy', url: UBO + 'privacy.txt' },
  { id: 'ublock-unbreak', name: 'uBlock unbreak', url: UBO + 'unbreak.txt' },
  { id: 'ublock-quick-fixes', name: 'uBlock quick fixes', url: UBO + 'quick-fixes.txt' },
]);
const DOMAINS = Object.freeze({ id: 'dot-domains', name: 'Dot tracker list' }); // data/blocklist.txt, folded in
const nameOf = id => ([...LISTS, DOMAINS].find(l => l.id === id) || { name: id }).name;

// Sign-in, single sign-on, captcha and payment flows are never blocked (rule 3): requests to AUTH_HOSTS or AUTH_SITES,
// and every request from a page on AUTH_SITES. 'host' covers its subdomains; 'host/path' only paths under it.
const AUTH_SITES = Object.freeze(['accounts.google.com', 'appleid.apple.com', 'idmsa.apple.com', 'login.microsoftonline.com',
  'login.microsoft.com', 'login.live.com', 'github.com/login', 'github.com/session', 'okta.com', 'auth0.com', 'id.atlassian.com',
  'login.yahoo.com', 'challenges.cloudflare.com', 'hcaptcha.com', 'recaptcha.net', 'google.com/recaptcha', 'checkout.stripe.com',
  'paypal.com']);
// The bot and fraud checks of sign-in and checkout pages count too (DataDome, PerimeterX, Sift, FingerprintJS, Forter,
// Riskified, ThreatMetrix, Kount): blocked, they lock the owner out or fail the payment. EasyPrivacy blocks them as
// trackers; Dot lets them through everywhere, because banks and shops run them on every page, login forms included.
const AUTH_HOSTS = Object.freeze(['apis.google.com', 'accounts.youtube.com', 'gstatic.com/recaptcha', 'appleid.cdn-apple.com',
  'aadcdn.msauth.net', 'aadcdn.msftauth.net', 'oktacdn.com', 'js.stripe.com', 'm.stripe.network', 'paypalobjects.com',
  'braintreegateway.com', 'braintree-api.com', 'adyen.com', 'klarna.com', 'klarnacdn.net',
  'datadome.co', 'captcha-delivery.com', 'perimeterx.net', 'px-cdn.net', 'px-cloud.net', 'sift.com', 'siftscience.com',
  'fpnpmcdn.net', 'fpjs.io', 'forter.com', 'riskified.com', 'online-metrix.net', 'kaptcha.com']);
const compile = l => l.map(p => { const i = p.indexOf('/'); return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i)]; });
const AUTH_TO = compile([...AUTH_SITES, ...AUTH_HOSTS]), AUTH_FROM = compile(AUTH_SITES);
function isAuth(url, pats) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^(https?|wss?):$/.test(u.protocol)) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  return pats.some(([host, p]) => (h === host || h.endsWith('.' + host)) && u.pathname.startsWith(p));
}

// ---- state: one engine per install, shared by every profile and incognito window ----
const HOUR = 3600e3, WEEK = 7 * 24 * HOUR, RETRY = 6 * HOUR;
const MAX_BYTES = 15 * 1024 * 1024, TIMEOUT_MS = 30e3, MAX_INCLUDES = 20;
const S = { engine: null, trusted: new Set(), source: 'domains', meta: null, list: new Set(), root: null, isTest: false, busy: false, retryAt: 0,
  timer: null, listUrls: null, now: () => Date.now(), shippedDir: path.join(P.APP_DIR, 'adblock-lists') };
const CANCEL = Object.freeze({ cancel: true });
const cacheDir = () => path.join(S.root, P.SHARED_DIRNAME, 'adblock');

/**
 * A list's page-wide allow rule (`@@||site^$document`, as on the industry opt-out pages): nothing on that page is blocked
 * or hidden. One engine lookup per page URL, cached until the engine changes.
 */
const allowed = { engine: null, pages: new Map() };
function pageAllowed(topUrl, engine = S.engine) {
  if (!engine || !/^https?:/i.test(topUrl)) return false;
  if (allowed.engine !== engine) { allowed.engine = engine; allowed.pages.clear(); }
  let v = allowed.pages.get(topUrl);
  if (v === undefined) {
    try { v = [...engine.matchAll(W.lib().Request.fromRawDetails({ url: topUrl, type: 'mainFrame' }))].some(f => f.isException() && f.fromDocument() && !f.fromScript()); }
    catch { v = false; } // fromScript: a plain @@ rule covers every type, $document only the page
    if (allowed.pages.size >= 200) allowed.pages.delete(allowed.pages.keys().next().value);
    allowed.pages.set(topUrl, v);
  }
  return v;
}

/**
 * What to do with one request: null lets it through, else the webRequest answer ({cancel: true}).
 * 1. never a main frame; 2. nothing when blocking is off, the page's site is an exception or a list allows the whole
 * page; 3. never sign-in, captcha, bot-check or payment flows; 4. the engine (the domain list until it is ready), with the
 * page's top URL as the source.
 */
function verdict(reqUrl, topUrl, type, cfg, list = S.list, engine = S.engine) {
  if (type === 'mainFrame' || !cfg || !cfg.enabled) return null;
  const top = siteOf(topUrl);
  if (top && cfg.exceptions.includes(top)) return null;
  if (isAuth(reqUrl, AUTH_TO) || isAuth(topUrl, AUTH_FROM)) return null;
  if (!engine) return shouldBlock(reqUrl, topUrl, { list, ...cfg }) ? CANCEL : null;
  if (pageAllowed(topUrl, engine)) return null;
  let r, req;
  try { req = W.lib().Request.fromRawDetails({ url: reqUrl, sourceUrl: topUrl, type: type || 'other' }); r = engine.match(req); }
  catch { return null; } // a request the engine cannot read is let through
  if (!r.match) return null;
  // A $redirect rule asks for uBlock's harmless stand-in script, which Dot cannot serve (the package ships none, and
  // Electron 45 fails a webRequest redirect to data:). Blocking instead breaks what uBlock meant to keep working, so a
  // stand-in rule alone lets the request through; a plain filter on the same request still blocks it.
  // $removeparam rewrites (r.rewrite) are not applied.
  if (r.filter && r.filter.isRedirect()) {
    let plain = true;
    try { plain = [...engine.matchAll(req)].some(f => !f.isException() && !f.isRedirect() && !f.isCSP()); } catch {}
    if (!plain) return null;
  }
  return CANCEL;
}

const cfgs = new Map(); // profile id -> its 'blocker' setting (read once, refreshed on change: requests are many)
const cfgOf = Pr => {
  const settings = require('./settings-store'), k = Pr ? Pr.id : '';
  if (!cfgs.has(k)) cfgs.set(k, Pr ? settings.of(Pr).get('blocker') : settings.get('blocker'));
  return cfgs.get(k);
};
/** TabState.blocking for an http(s) page of P: false when blocking is off or its site is an exception. Cheap. */
function blockingFor(Pr, url) {
  const site = siteOf(url), c = cfgOf(Pr);
  return !!c.enabled && !(site && c.exceptions.includes(site));
}

// ---- cosmetic filtering: hiding rules through insertCSS, the page's names read in isolated world 1006 ----
const COSMETIC_WORLD = 1006;
const HIDE = ' { display: none !important; }';
// constant: the page's class names, ids and hrefs (as Ghostery's own content script reads them), bounded
const COLLECT = `(() => {
  const C = new Set(), I = new Set(), H = new Set(), ok = s => typeof s === 'string' && s.length > 0 && s.length <= 200;
  for (const el of document.querySelectorAll('[id]:not(html):not(body),[class]:not(html):not(body),[href]:not(html):not(body)')) {
    const id = el.getAttribute('id'), href = el.getAttribute('href');
    if (I.size < 5000 && ok(id)) I.add(id);
    if (H.size < 1000 && ok(href)) H.add(href);
    if (el.classList) for (const c of el.classList) { if (C.size >= 5000) break; if (ok(c)) C.add(c); }
    if (I.size >= 5000 && C.size >= 5000 && H.size >= 1000) break;
  }
  return { classes: [...C], ids: [...I], hrefs: [...H] };
})()`;
const strs = (a, n) => Array.isArray(a) ? a.slice(0, n).filter(s => typeof s === 'string' && s.length > 0 && s.length <= 200) : [];
const features = f => ({ classes: strs(f && f.classes, 5000), ids: strs(f && f.ids, 5000), hrefs: strs(f && f.hrefs, 1000) });

/**
 * The selectors of an engine stylesheet whose rules are plain hiding rules. A selector holding a brace, an at-sign, a
 * comment or url( is dropped, so the CSS Dot inserts can only ever be `<selector> { display: none !important; }`.
 */
function hidingSelectors(styles) {
  const parts = String(styles || '').split(HIDE);
  parts.pop(); // after the last rule: nothing, or text that was not a hiding rule
  const out = [];
  for (const p of parts) for (const s of p.split(',\n')) {
    const t = s.trim();
    if (t && !/[{}@]|\/\*|\*\/|url\(/i.test(t)) out.push(t);
  }
  return out;
}

/**
 * The page's scriptlets (33): the `##+js(…)` rules for url's host that name one of Dot's scriptlets and no `#@#+js`
 * exception cancels, as one constant script (scriptlets.build), or '' for none. Ghostery only matches; its own assembled
 * script strings are never used.
 */
function scriptletsFor(url, engine = S.engine, trusted = S.trusted) {
  if (!engine) return '';
  try {
    const { hostname, domain } = W.lib().Request.fromRawDetails({ url });
    const { matches } = engine.matchCosmeticFilters({ url, hostname, domain, getRulesFromHostname: true, getRulesFromDOM: false, getInjectionRules: true, getExtendedRules: false });
    const calls = [];
    for (const { filter, exception } of matches) {
      if (!filter || exception || !filter.isScriptInject()) continue;
      const p = filter.parseScript();
      // a trusted scriptlet only from a rule the build saw in uBlock's lists (its id is kept with the engine)
      if (p && SL.canonical(p.name) && (!SL.trusted(p.name) || trusted.has(filter.getId()))) calls.push({ name: p.name, args: p.args });
    }
    return SL.build(hostname, calls);
  } catch { return ''; }
}

const watched = new WeakMap(); // webContents -> its disposer
/** p, or a rejection after ms (the timer never keeps the process alive). */
const within = (p, ms) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timed out')), ms);
  if (t.unref) t.unref();
  p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
});
/**
 * tabs onWebContents: hide leftover ad boxes on each http(s) page of P (top document; one stylesheet rule per selector)
 * and run its scriptlets. @returns {() => void} the disposer tabs.detach calls when the page goes back to being a ghost:
 * every listener off, the debugger detached, so a ghost working for the agent gets neither
 */
function watch(Pr, _tabId, wc) {
  if (!wc || typeof wc.on !== 'function') return () => {};
  if (watched.has(wc)) return watched.get(wc);
  const ears = [], on = (ev, fn) => { wc.on(ev, fn); ears.push([ev, fn]); };
  let doc = null, timer = null; // doc: this document's state (selectors inserted so far); a navigation starts a new one
  const insert = async (d, styles) => {
    const fresh = hidingSelectors(styles).filter(s => !d.done.has(s));
    if (!fresh.length || wc.isDestroyed() || doc !== d) return;
    for (const s of fresh) d.done.add(s);
    await wc.insertCSS(fresh.map(s => s + HIDE).join('\n'), { cssOrigin: 'user' });
  };
  const run = async () => {
    try {
      if (wc.isDestroyed() || !S.engine) return;
      const url = wc.getURL();
      if (!/^https?:/i.test(url) || !blockingFor(Pr, url) || isAuth(url, AUTH_FROM) || pageAllowed(url)) return;
      const d = doc || (doc = { done: new Set(), base: false }), eng = S.engine;
      const { hostname, domain } = W.lib().Request.fromRawDetails({ url });
      const q = { url, hostname, domain, getInjectionRules: false, getExtendedRules: false };
      if (!d.base) { d.base = true; await insert(d, eng.getCosmeticsFilters({ ...q, getBaseRules: true, getRulesFromHostname: true, getRulesFromDOM: false }).styles); }
      const f = await wc.executeJavaScriptInIsolatedWorld(COSMETIC_WORLD, [{ code: COLLECT }]);
      if (wc.isDestroyed() || doc !== d || wc.getURL() !== url) return;
      await insert(d, eng.getCosmeticsFilters({ ...q, ...features(f), getBaseRules: false, getRulesFromHostname: false, getRulesFromDOM: true }).styles);
    } catch {} // the page went away mid-way: nothing to hide
  };
  on('did-navigate', () => { doc = null; }); // main frame, new document: none of the earlier styles are in it
  on('dom-ready', run);
  // Scriptlets (33): registered with the DevTools protocol as a main-frame navigation starts (or redirects), so they run
  // in the new document's main world before its own scripts. A fresh session whenever the code changes (detaching drops
  // the old registration); both commands go out at once, in order: while a navigation is in flight Chromium holds a
  // session's messages and hands them to the new document's renderer before it commits. The same code keeps its
  // registration; no code, no session. A document whose navigation started before this tab was watched (a pop-up) gets
  // them late, at commit. Blocking off, an excepted site, a sign-in page or a $document-allowed page: none.
  let reg = null, started = false;
  const codeFor = url => S.engine && /^https?:/i.test(url) && blockingFor(Pr, url) && !isAuth(url, AUTH_FROM) && !pageAllowed(url) ? scriptletsFor(url) : '';
  const arm = url => {
    try {
      const code = codeFor(url), dbg = wc.debugger;
      if (wc.isDestroyed() || code === (reg ? reg.code : '')) return Promise.resolve(code);
      reg = null;
      if (dbg.isAttached()) dbg.detach();
      if (!code) return Promise.resolve('');
      dbg.attach('1.3');
      if (!dbg.listenerCount('detach')) dbg.on('detach', () => { reg = null; }); // DevTools or a screenshot run took it: register again
      const mine = reg = { code };
      return within(Promise.all([dbg.sendCommand('Page.enable'), dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: code })]), 5000)
        .then(() => code, () => { // a hung or gone renderer: detached, the next navigation starts clean
          if (reg === mine) { reg = null; try { if (!wc.isDestroyed() && dbg.isAttached()) dbg.detach(); } catch {} }
          return '';
        });
    } catch { reg = null; return Promise.resolve(''); }
  };
  const nav = (d, u, inPlace, isMain) => { // Electron 45: a details object; older: positional args
    const main = d && d.isMainFrame !== undefined ? d.isMainFrame : isMain, same = d && d.isSameDocument !== undefined ? d.isSameDocument : inPlace;
    if (main && !same) { started = true; arm(d && typeof d.url === 'string' ? d.url : u); }
  };
  on('did-start-navigation', nav);
  on('did-redirect-navigation', nav);
  on('did-navigate', (_e, url) => {
    if (!started) arm(url).then(code => { if (code && !wc.isDestroyed()) wc.executeJavaScript(code).catch(() => {}); });
    started = false;
  });
  on('did-stop-loading', () => { run(); clearTimeout(timer); timer = setTimeout(run, 2500); });
  const dispose = () => {
    for (const [ev, fn] of ears.splice(0)) wc.removeListener(ev, fn);
    clearTimeout(timer); doc = null; reg = null;
    watched.delete(wc);
    try { if (!wc.isDestroyed() && wc.debugger && wc.debugger.isAttached()) wc.debugger.detach(); } catch {}
  };
  on('destroyed', () => clearTimeout(timer));
  watched.set(wc, dispose);
  return dispose;
}

// ---- engine: cache, shipped lists, worker ----
const sha256 = t => crypto.createHash('sha256').update(t).digest('hex');
const domainsList = () => ({ id: DOMAINS.id, text: [...S.list].map(d => `||${d}^$third-party`).join('\n') });
function shipped() {
  const src = JSON.parse(fs.readFileSync(path.join(S.shippedDir, 'SOURCES.json'), 'utf8'));
  const lists = {};
  for (const s of src) lists[s.id] = { url: s.url, bytes: s.bytes, sha256: s.sha256 };
  return { src, fetchedAt: Math.min(...src.map(s => Date.parse(s.fetchedAt))), lists };
}

function buildInWorker(lists) {
  const { Worker } = require('node:worker_threads');
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'adblock-lists', 'worker.js'), { workerData: { lists } });
    const t = setTimeout(() => { w.terminate(); reject(new Error('build timed out')); }, 120e3);
    w.once('message', m => { clearTimeout(t); if (m && m.ok) resolve(m); else reject(new Error((m && m.error) || 'build failed')); });
    w.once('error', e => { clearTimeout(t); reject(e); });
    w.once('exit', c => { clearTimeout(t); reject(new Error(`build stopped (${c})`)); }); // a no-op once resolved
  });
}

/** Build an engine from lists in the worker, swap it in in one step, then cache it (engine.bin, then lists.json). */
async function rebuild(lists, meta, source) {
  const { bytes, rules, trusted } = await buildInWorker(lists);
  const engine = W.lib().FiltersEngine.deserialize(bytes);
  for (const id of Object.keys(rules)) meta.lists[id] = { ...meta.lists[id], rules: rules[id] };
  meta.trusted = trusted;
  Object.assign(S, { engine, trusted: new Set(trusted), meta, source });
  try {
    fs.mkdirSync(cacheDir(), { recursive: true });
    writePrivate(path.join(cacheDir(), 'engine.bin'), Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    writePrivate(path.join(cacheDir(), 'lists.json'), JSON.stringify(meta));
  } catch (e) { process.stderr.write(`filter lists not cached: ${e.code || 'error'}\n`); }
}

/** Startup (never awaited): the cached engine when it fits this build and is not older than the shipped lists, else the shipped lists. */
async function load() {
  let sh;
  try {
    sh = shipped();
    const meta = JSON.parse(await fs.promises.readFile(path.join(cacheDir(), 'lists.json'), 'utf8'));
    if (meta && meta.v === 1 && meta.engineVersion === W.engineKey() && meta.fetchedAt >= sh.fetchedAt && meta.lists) {
      const buf = await fs.promises.readFile(path.join(cacheDir(), 'engine.bin'));
      return Object.assign(S, { engine: W.lib().FiltersEngine.deserialize(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)), trusted: new Set(meta.trusted || []), meta, source: 'cache' });
    }
  } catch {} // no cache or a damaged one: the shipped lists
  try {
    await rebuild([...sh.src.map(s => ({ id: s.id, file: path.join(S.shippedDir, `${s.id}.txt`) })), domainsList()],
      { v: 1, engineVersion: W.engineKey(), fetchedAt: sh.fetchedAt, checkedAt: null, lists: sh.lists }, 'shipped');
  } catch (e) { process.stderr.write(`filter lists not loaded, using the domain list: ${(e && e.message) || 'error'}\n`); }
}

// ---- weekly update ----
const okUrl = u => u.protocol === 'https:' || (!!S.listUrls && u.protocol === 'http:' && u.hostname === '127.0.0.1'); // tests: a local server only
/** One GET: https only, no cookies, 30 s, 15 MB, the final URL still on the list's host. → {text, etag, lastModified} | {unchanged} */
async function get(url, cond) {
  const u = new URL(url);
  if (!okUrl(u)) throw new Error('not https');
  const headers = {};
  if (cond && cond.etag) headers['If-None-Match'] = cond.etag;
  if (cond && cond.lastModified) headers['If-Modified-Since'] = cond.lastModified;
  const res = await fetch(u.href, { headers, credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const fin = new URL(res.url || u.href);
  const done = () => { if (res.body) res.body.cancel().catch(() => {}); };
  if (!okUrl(fin) || fin.host !== u.host) { done(); throw new Error('redirected away'); }
  if (res.status === 304 && cond) { done(); return { unchanged: true }; }
  if (res.status !== 200) { done(); throw new Error(`HTTP ${res.status}`); }
  if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) { done(); throw new Error('too big'); }
  const chunks = [];
  let size = 0;
  if (res.body) for await (const c of res.body) { if ((size += c.length) > MAX_BYTES) throw new Error('too big'); chunks.push(c); }
  return { text: Buffer.concat(chunks).toString('utf8'), etag: res.headers.get('etag') || undefined, lastModified: res.headers.get('last-modified') || undefined };
}

function checkList(text) {
  if (text.includes('\u0000') || !/^\uFEFF?(\[Adblock|!)/.test(text)) throw new Error('not a filter list');
  let n = 0;
  for (const l of text.split('\n')) { const s = l.trim(); if (s && s[0] !== '!' && s[0] !== '[' && ++n >= 100) return; }
  throw new Error('too few filters');
}

const INCLUDE = /^!#include ([A-Za-z0-9][\w.-]*\.txt)[ \t]*\r?$/gm; // uBlock's sub-lists: a file name in the same folder
/** A list with its `!#include` sub-lists inlined, checked. etag/lastModified are kept only for a list without sub-lists. */
async function fetchList(def, prev) {
  const cond = prev && prev.url === def.url && (prev.etag || prev.lastModified) ? prev : null;
  const top = await get(def.url, cond);
  if (top.unchanged) return top;
  const names = [...new Set([...top.text.matchAll(INCLUDE)].map(m => m[1]))];
  if (names.length > MAX_INCLUDES) throw new Error('too many sub-lists');
  const subs = new Map(await Promise.all(names.map(async n => [n, (await get(new URL(n, def.url).href)).text])));
  const text = top.text.replace(INCLUDE, (_, n) => subs.get(n));
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('too big');
  checkList(text);
  return { text, ...(names.length ? {} : { etag: top.etag, lastModified: top.lastModified }) };
}

const sources = () => S.listUrls ? Object.entries(S.listUrls).map(([id, url]) => ({ id, name: nameOf(id), url })) : LISTS;

/** Fetch every list, build in the worker, swap the engine, cache it. Any failure keeps the current engine and retries in 6 h. */
async function update() {
  if (S.busy) return { ok: false, error: 'busy', message: 'filter lists are updating' };
  if (S.isTest && !S.listUrls) return { ok: false, error: 'api', message: 'filter list updates are off in test runs' };
  S.busy = true;
  try {
    const defs = sources(), prev = (S.meta && S.meta.lists) || {};
    let got = await Promise.all(defs.map(d => fetchList(d, prev[d.id])));
    const now = S.now();
    if (S.engine && got.every(g => g.unchanged)) { // nothing new: the engine stays, the week starts again
      S.meta = { ...S.meta, fetchedAt: now, checkedAt: now };
      writePrivate(path.join(cacheDir(), 'lists.json'), JSON.stringify(S.meta));
    } else {
      got = await Promise.all(got.map((g, i) => g.unchanged ? fetchList(defs[i]) : g)); // a rebuild needs every text
      const lists = {};
      defs.forEach((d, i) => { const g = got[i]; lists[d.id] = { url: d.url, ...(g.etag && { etag: g.etag }), ...(g.lastModified && { lastModified: g.lastModified }), bytes: Buffer.byteLength(g.text), sha256: sha256(g.text) }; });
      await rebuild([...defs.map((d, i) => ({ id: d.id, text: got[i].text })), domainsList()],
        { v: 1, engineVersion: W.engineKey(), fetchedAt: now, checkedAt: now, lists }, 'cache');
    }
    S.retryAt = 0;
    return { ok: true, updatedAt: now };
  } catch (e) {
    S.retryAt = S.now() + RETRY;
    process.stderr.write(`filter lists not updated: ${(e && e.message) || 'error'}\n`);
    return { ok: false, error: 'api', message: 'filter lists could not be updated' };
  } finally { S.busy = false; }
}

const scheduled = () => !!S.root && (!S.isTest || !!S.listUrls);
const nextCheck = () => scheduled() && S.meta ? Math.max((S.meta.fetchedAt || 0) + WEEK, S.retryAt) : null;
/** The hourly check: update when the lists are a week old (and not within 6 h of a failure). */
async function check() {
  if (!scheduled() || S.busy || !S.engine || S.now() < nextCheck()) return null;
  return update();
}
function schedule() {
  if (S.timer || !scheduled()) return;
  S.timer = setInterval(() => { check(); }, HOUR);
  const first = setTimeout(() => { check(); }, 2 * 60e3); // and once soon after start: Dot is often open for less than an hour
  for (const t of [S.timer, first]) if (t.unref) t.unref();
}

function status() {
  if (!S.engine || !S.meta) {
    return { ok: true, source: 'domains', updatedAt: null, nextCheck: null, rules: S.list.size, lists: [{ id: DOMAINS.id, name: DOMAINS.name, rules: S.list.size }] };
  }
  const lists = Object.keys(S.meta.lists).map(id => ({ id, name: nameOf(id), rules: S.meta.lists[id].rules || 0 }));
  return { ok: true, source: S.source, updatedAt: S.meta.fetchedAt || null, nextCheck: nextCheck(), rules: lists.reduce((n, l) => n + l.rules, 0), lists };
}

/** Session hook (webRequest.onBeforeRequest, each session bound to its profile), the engine, IPC: blocker:toggle-site, status, update. */
function register(ctx) {
  const settings = require('./settings-store'), tabs = require('./tabs'), spaces = require('./spaces');
  try { S.list = parseList(fs.readFileSync(P.BLOCKLIST_FILE, 'utf8')); }
  catch (e) { process.stderr.write(`blocklist not loaded: ${e.code || 'error'}\n`); }
  S.root = ctx.root || null; S.isTest = !!ctx.isTest;
  if (settings.onAnyChange) settings.onAnyChange((Pr, key) => { if (key === 'blocker') { cfgs.delete(Pr.id); const m = tabs.of(Pr); if (m) m.refresh(); } });

  spaces.onSession((ses, _space, Pr) => ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => {
    let top = '';
    try { top = d.webContents && !d.webContents.isDestroyed() ? d.webContents.getURL() : ''; } catch {}
    const v = verdict(d.url, top || d.referrer || '', d.resourceType, cfgOf(Pr));
    if (!v) return cb({});
    if (d.webContentsId != null) tabs.noteBlocked(d.webContentsId);
    cb(v);
  }));

  // Flip blocking for the active tab's site (an exception means nothing is blocked there), then reload it.
  ctx.handle('blocker:toggle-site', (_p, { profile } = {}) => {
    const m = profile ? tabs.of(profile) : tabs, store = profile ? settings.of(profile) : settings;
    const id = m ? m.activeId() : null, wc = id == null ? null : m.wcOf(id);
    const site = siteOf(wc ? wc.getURL() : '');
    if (!site) return { ok: false, error: 'no-page', message: 'open a web page first' };
    const cur = store.get('blocker'), excepted = cur.exceptions.includes(site);
    // with blocking off everywhere, a per-site flip would change nothing anyone can see: say so instead
    if (!cur.enabled) return { ok: false, error: 'blocking-off', message: 'blocking is off in settings' };
    const exceptions = excepted ? cur.exceptions.filter(s => s !== site) : [...cur.exceptions, site];
    const r = store.set('blocker', { ...cur, exceptions });
    if (!r.ok) return r;
    cfgs.delete(profile ? profile.id : '');
    const cfg = store.get('blocker');
    m.reload(id);
    return { ok: true, site, blocking: cfg.enabled && excepted };
  });
  ctx.handle('blocker:status', () => status(), ['shell', 'settings']);
  ctx.handle('blocker:update', () => update(), 'settings');
  if (S.root) setImmediate(() => load().then(schedule));
}

module.exports = { shouldBlock, parseList, register, blockingFor, watch, verdict, pageAllowed, hidingSelectors, isAuth, status, scriptletsFor,
  LISTS, AUTH_HOSTS, AUTH_SITES, COSMETIC_WORLD,
  // tests: list URLs on a local server (also turns the schedule on in a test run), a fake clock, the hourly check now
  _setListUrls(map) { S.listUrls = map && typeof map === 'object' ? { ...map } : null; if (!S.listUrls && S.isTest && S.timer) { clearInterval(S.timer); S.timer = null; } schedule(); },
  _setNow(fn) { S.now = typeof fn === 'function' ? fn : () => Date.now(); },
  _check: check };

// `node blocker.js --refresh-shipped`: by hand, never in a test. Fetch every list once (the update's own fetcher and
// checks) into adblock-lists/<id>.txt, each with its own header and license line, and record them in SOURCES.json.
if (require.main === module && process.argv.includes('--refresh-shipped')) {
  (async () => {
    const at = new Date().toISOString(), out = [];
    for (const d of LISTS) {
      const { text } = await fetchList(d);
      fs.writeFileSync(path.join(S.shippedDir, `${d.id}.txt`), text);
      out.push({ id: d.id, name: d.name, url: d.url, fetchedAt: at, sha256: sha256(text), bytes: Buffer.byteLength(text) });
      console.log(`${d.id} ${Buffer.byteLength(text)} bytes`);
    }
    fs.writeFileSync(path.join(S.shippedDir, 'SOURCES.json'), JSON.stringify(out, null, 2) + '\n');
  })().catch(e => { console.error(`refresh failed: ${e.message}`); process.exit(1); });
}

// `node blocker.js`: assert-based self-check (no Electron, no network: list updates come from a 127.0.0.1 server).
if (require.main === module && !process.argv.includes('--refresh-shipped')) (async () => {
  const assert = require('node:assert'), os = require('node:os'), http = require('node:http'), { EventEmitter } = require('node:events');
  const list = parseList(fs.readFileSync(P.BLOCKLIST_FILE, 'utf8'));
  const on = { list, enabled: true, exceptions: [] };
  const top = 'https://news.example.org/story';

  // the bundled list: a few hundred well-formed, lower-case domains, no duplicates
  const lines = fs.readFileSync(P.BLOCKLIST_FILE, 'utf8').split('\n').map(l => l.replace(/#.*/, '').trim()).filter(Boolean);
  assert.strictEqual(lines.length, list.size, 'duplicate domains in blocklist.txt');
  assert.ok(list.size >= 200 && list.size <= 1000, `list size ${list.size}`);
  for (const d of list) assert.ok(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d), `bad line: ${d}`);
  assert.deepStrictEqual([...parseList('# c\n\n  Ads.Example.COM  # note\nx.test\n')], ['ads.example.com', 'x.test']);

  // the domain list (until the engine is ready): listed hosts and their subdomains, from a third-party page, http(s) and ws(s)
  for (const u of ['https://www.google-analytics.com/g/collect', 'https://stats.g.doubleclick.net/x', 'http://doubleclick.net/',
    'https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'https://static.hotjar.com/c/hotjar.js', 'wss://ws.hotjar.com/api',
    'https://bat.bing.com/bat.js', 'https://snap.licdn.com/li.lms-analytics/insight.min.js', 'https://DOUBLECLICK.NET./x']) {
    assert.strictEqual(shouldBlock(u, top, on), true, u);
  }
  // never: the platforms, CDNs, logins, payments and captchas next to listed hosts (no parent-domain or label leaks)
  const NEVER = ['google.com', 'www.google.com', 'accounts.google.com', 'apis.google.com', 'gstatic.com', 'fonts.googleapis.com',
    'imasdk.googleapis.com', 'youtube.com', 'i.ytimg.com', 'facebook.com', 'connect.facebook.net', 'static.xx.fbcdn.net',
    'appleid.apple.com', 'login.microsoftonline.com', 'bing.com', 'www.bing.com', 'github.com', 'avatars.githubusercontent.com',
    'cdnjs.cloudflare.com', 'challenges.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com', 'a248.e.akamai.net', 'x.akamaized.net',
    'foo.fastly.net', 'd1.cloudfront.net', 's3.amazonaws.com', 'js.stripe.com', 'm.stripe.network', 'www.paypal.com',
    'www.paypalobjects.com', 'assets.braintreegateway.com', 'checkoutshopper-live.adyen.com', 'x.klarnacdn.net', 'dev-1.okta.com',
    'tenant.auth0.com', 'www.recaptcha.net', 'js.hcaptcha.com', 'twitter.com', 'x.com', 'abs.twimg.com', 'www.linkedin.com',
    'static.licdn.com', 'www.pinterest.com', 'www.reddit.com', 'www.redditstatic.com', 'i0.wp.com', 'wordpress.com',
    'cdn.shopify.com', 'www.amazon.com', 'm.media-amazon.com', 's.yimg.com', 'www.yahoo.com', 'www.baidu.com', 'yandex.ru',
    'mail.ru', 'www.tiktok.com', 'www.snapchat.com', 'js.hsforms.net', 'app-ab12.marketo.com', 'go.pardot.com', 'unity3d.com',
    'cdn.optimizely.com', 'tags.tiqcdn.com', 'assets.adobedtm.com', 'cdn.segment.io.example', 'news.example.org'];
  for (const h of NEVER) assert.strictEqual(shouldBlock(`https://${h}/x.js`, top, on), false, h);
  // the domain list never blocks first-party: a listed company's own site, and a tracker subdomain of the page's own site
  assert.strictEqual(shouldBlock('https://www.google-analytics.com/x', 'https://analytics.google-analytics.com/', on), false);
  assert.strictEqual(shouldBlock('https://pixel.wp.com/g.gif', 'https://wordpress.wp.com/post', on), false);
  assert.strictEqual(shouldBlock('https://pixel.wp.com/g.gif', 'https://blog.example.com/', on), true);
  // off, excepted top site, unknown top (blocked: a listed host is never first-party to nothing), junk input
  assert.strictEqual(shouldBlock('https://doubleclick.net/', top, { ...on, enabled: false }), false);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', top, { ...on, exceptions: ['example.org'] }), false);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', 'https://other.example.net/', { ...on, exceptions: ['example.org'] }), true);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', '', on), true);
  assert.strictEqual(shouldBlock('not a url', top, on), false);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', top, { list: new Set(), enabled: true }), false);
  assert.strictEqual(shouldBlock('https://doubleclick.net/', top), false);
  assert.strictEqual(shouldBlock('http://127.0.0.1:8080/x', top, on), false);

  // toggle-site with fake settings and tabs (no Electron): adds, then removes the exception, reloads each time
  const settings = require('./settings-store'), tabs = require('./tabs'), spaces = require('./spaces');
  let stored = { enabled: true, exceptions: [] }, reloads = 0, url = 'https://www.example.co.uk/a';
  Object.assign(settings, { get: () => JSON.parse(JSON.stringify(stored)), set: (k, v) => { stored = v; return { ok: true, value: v }; }, onChange: () => () => {} });
  Object.assign(tabs, { activeId: () => 1, wcOf: () => ({ getURL: () => url }), reload: () => { reloads++; return true; } });
  spaces.onSession = () => {};
  const h = {};
  register({ handle: (ch, fn) => { h[ch] = fn; } }); // no ctx.root: no engine, no schedule
  assert.deepStrictEqual(h['blocker:toggle-site']({}), { ok: true, site: 'example.co.uk', blocking: false });
  assert.deepStrictEqual(stored.exceptions, ['example.co.uk']);
  assert.deepStrictEqual(h['blocker:toggle-site']({}), { ok: true, site: 'example.co.uk', blocking: true });
  assert.deepStrictEqual(stored.exceptions, []);
  assert.strictEqual(reloads, 2);
  url = 'file:///x/road.html';
  assert.strictEqual(h['blocker:toggle-site']({}).error, 'no-page');
  url = 'https://www.example.co.uk/a'; stored = { enabled: false, exceptions: [] };
  assert.deepStrictEqual(h['blocker:toggle-site']({}), { ok: false, error: 'blocking-off', message: 'blocking is off in settings' });
  assert.deepStrictEqual(stored.exceptions, []); assert.strictEqual(reloads, 2, 'nothing flipped, nothing reloaded');
  // TabState.blocking (no profile: the deprecated module-level settings)
  stored = { enabled: true, exceptions: ['example.co.uk'] }; cfgs.clear();
  assert.deepStrictEqual([blockingFor(null, 'https://www.example.co.uk/a'), blockingFor(null, 'https://other.test/')], [false, true]);
  stored = { enabled: false, exceptions: [] }; cfgs.clear();
  assert.strictEqual(blockingFor(null, 'https://other.test/'), false);
  assert.deepStrictEqual(h['blocker:status']({}), { ok: true, source: 'domains', updatedAt: null, nextCheck: null, rules: list.size,
    lists: [{ id: 'dot-domains', name: 'Dot tracker list', rules: list.size }] }, 'no engine yet: the domain list');

  // ---- pass D1 (25.8): the engine, on the fixture lists ----
  const FIX = path.join(__dirname, 'adblock-lists', 'fixture'), CFG = { enabled: true, exceptions: [] };
  const fixLists = () => [{ id: 'easylist', file: path.join(FIX, 'easylist.txt') }, { id: 'easyprivacy', file: path.join(FIX, 'easyprivacy.txt') }, domainsList()];
  const built = W.build(fixLists()), eng = W.lib().FiltersEngine.deserialize(built.bytes);
  const v = (u, t = 'https://news.example.org/a', type = 'script', c = CFG, e = eng) => verdict(u, t, type, c, list, e);
  assert.deepStrictEqual(v('https://tracker.test/x.js'), CANCEL, 'a third-party tracker');
  assert.deepStrictEqual(v('https://pixel.test/p.gif', undefined, 'image'), CANCEL);
  assert.deepStrictEqual(v('wss://tracker.test/socket', undefined, 'webSocket'), CANCEL);
  assert.strictEqual(v('https://tracker.test/allowed.js'), null, 'an exception wins');
  assert.strictEqual(v('https://cdn.tracker.test/x.js', 'https://www.tracker.test/'), null, '$third-party: not on its own site');
  assert.deepStrictEqual(v('https://stats.g.doubleclick.net/x'), CANCEL, 'the old domain list, folded in');
  assert.strictEqual(v('https://stats.g.doubleclick.net/x', 'https://www.doubleclick.net/'), null, '... as third-party only');
  assert.strictEqual(v('https://redirect.test/noop.js'), null, 'a stand-in ($redirect) rule alone lets the request through');
  assert.deepStrictEqual(v('https://redirect-plain.test/noop.js'), CANCEL, '... a plain filter on it still blocks');
  assert.strictEqual(v('https://tracker.test/x.js', 'https://optout.test/choices'), null, 'a $document rule allows its whole page');
  assert.deepStrictEqual(v('https://tracker.test/x.js', 'https://notoptout.test/'), CANCEL);
  assert.ok(pageAllowed('https://optout.test/', eng) && !pageAllowed('https://tracker.test/', eng) && !pageAllowed('https://news.example.org/a', eng), 'only $document rules, not a plain @@ rule');
  assert.strictEqual(v('https://removeparam.test/a?utm_source=x', undefined, 'xhr'), null, '$removeparam is not applied');
  assert.strictEqual(eng.getCSPDirectives(W.lib().Request.fromRawDetails({ url: 'https://csp.test/', type: 'main_frame' })), undefined, '$csp is not applied');
  // 1. never a main frame (frames below it can be blocked); 2. off, or the page's site excepted
  assert.strictEqual(v('https://tracker.test/', undefined, 'mainFrame'), null);
  assert.deepStrictEqual(v('https://tracker.test/frame', undefined, 'subFrame'), CANCEL);
  assert.strictEqual(v('https://tracker.test/x.js', undefined, 'script', { enabled: false, exceptions: [] }), null);
  assert.strictEqual(v('https://tracker.test/x.js', undefined, 'script', { enabled: true, exceptions: ['example.org'] }), null);
  assert.strictEqual(verdict('https://tracker.test/x.js', top, 'script', null, list, eng), null);
  // 3. sign-in, captcha and payment: the old never-block hosts of those kinds, each listed here, are still never blocked
  const AUTH_SET = ['accounts.google.com', 'apis.google.com', 'appleid.apple.com', 'login.microsoftonline.com', 'challenges.cloudflare.com',
    'js.stripe.com', 'm.stripe.network', 'www.paypal.com', 'www.paypalobjects.com', 'assets.braintreegateway.com',
    'checkoutshopper-live.adyen.com', 'x.klarnacdn.net', 'dev-1.okta.com', 'tenant.auth0.com', 'www.recaptcha.net', 'js.hcaptcha.com',
    'login.live.com', 'id.atlassian.com', 'login.yahoo.com', 'idmsa.apple.com',
    'js.datadome.co', 'client.perimeterx.net', 'cdn.sift.com', 'fpnpmcdn.net', 'api.fpjs.io', 'cdn4.forter.com', 'beacon.riskified.com',
    'h.online-metrix.net', 'ssl.kaptcha.com']; // and the bot and fraud checks of sign-in and checkout pages
  const all = W.lib().FiltersEngine.deserialize(W.build([{ id: 'all', text: [...AUTH_SET, 'github.com', 'google.com', 'gstatic.com', 'tracker.test'].map(x => `||${x}^`).join('\n') }]).bytes);
  for (const x of AUTH_SET) assert.strictEqual(v(`https://${x}/x.js`, undefined, 'script', CFG, all), null, x);
  for (const u of ['https://github.com/login/x.js', 'https://github.com/session', 'https://www.google.com/recaptcha/api.js', 'https://www.gstatic.com/recaptcha/r.js'])
    assert.strictEqual(v(u, undefined, 'script', CFG, all), null, u);
  for (const u of ['https://github.com/x.js', 'https://www.google.com/x.js', 'https://www.gstatic.com/x.js'])
    assert.deepStrictEqual(v(u, undefined, 'script', CFG, all), CANCEL, `${u}: only the sign-in paths`);
  for (const p of ['https://accounts.google.com/signin', 'https://github.com/login', 'https://github.com/sessions/two-factor',
    'https://acme.okta.com/', 'https://www.paypal.com/checkout', 'https://login.microsoftonline.com/common/oauth2'])
    assert.strictEqual(v('https://tracker.test/x.js', p, 'script', CFG, all), null, `from ${p}`);
  assert.deepStrictEqual(v('https://tracker.test/x.js', 'https://github.com/explore', 'script', CFG, all), CANCEL);
  assert.strictEqual(isAuth('https://evilaccounts.google.com.example/', AUTH_TO), false);
  assert.strictEqual(isAuth('file:///accounts.google.com', AUTH_TO), false);
  assert.strictEqual(isAuth('not a url', AUTH_TO), false);

  // 4. hiding rules only: custom styles, scriptlets, HTML filtering and procedural selectors are dropped at build
  const filterLines = t => t.split('\n').map(l => l.trim()).filter(l => l && l[0] !== '!' && l[0] !== '[').length;
  assert.strictEqual(built.rules.easylist, filterLines(fs.readFileSync(path.join(FIX, 'easylist.txt'), 'utf8')) - 5, 'five unsafe filters dropped (a generic scriptlet among them)');
  assert.strictEqual(built.rules.easyprivacy, 111);
  assert.strictEqual(built.rules['dot-domains'], list.size);
  const cos = (e, host, classes, more = {}) => {
    const { hostname, domain } = W.lib().Request.fromRawDetails({ url: `https://${host}/` });
    return e.getCosmeticsFilters({ url: `https://${host}/`, hostname, domain, classes, ids: [], hrefs: [], getBaseRules: true,
      getRulesFromHostname: true, getRulesFromDOM: true, getInjectionRules: true, getExtendedRules: true, ...more });
  };
  const names = ['ad-box', 'sponsored', 'styled', 'gone', 'chromium-only', 'firefox-only', 'from-include', 'ad'];
  const fx = cos(eng, 'fixture.test', names), fxSel = hidingSelectors(fx.styles);
  assert.deepStrictEqual(fx.extended, [], 'no procedural selectors');
  assert.ok(['.ad-box', '.sponsored', '.chromium-only'].every(s => fxSel.includes(s)), fxSel.join(' '));
  assert.ok(!['.styled', '.gone', '.firefox-only', '.from-include'].some(s => fx.styles.includes(s)), fx.styles);
  assert.ok(/url\(/.test(fx.styles) && !fxSel.some(s => /url\(/.test(s)), 'a selector holding url( is never inserted');
  assert.ok(!hidingSelectors(cos(eng, 'unhide.test', names).styles).includes('.ad-box'), '#@# unhides');
  assert.ok(!hidingSelectors(cos(eng, 'news.example.org', names).styles).includes('.sponsored'), 'a site rule stays on its site');
  // 5. scriptlets (33): Dot's own, per site, never generic, trusted ones only from uBlock's lists, `#@#+js` exceptions by alias
  const sc = scriptletsFor('https://fixture.test/a', eng);
  assert.ok(sc.includes('[["set-constant",["x","1"]]]') && !sc.includes('no-setTimeout-if'), sc.slice(-200));
  assert.strictEqual(scriptletsFor('https://news.example.org/', eng), '', 'none for a site no rule names');
  const sxBuilt = W.build([
    { id: 'easylist', text: 'a.test##+js(rpnt, script, x, y)\na.test##+js(set, el, true)\na.test##+js(trusted-set, z, 1)' },
    { id: 'ublock-filters', text: 'a.test##+js(rpnt, script, u, v)\nb.test##+js(aopr, foo)\nb.test#@#+js(abort-on-property-read, foo)\nc.test##+js(nostif, ad)\nc.test#@#+js()\nexample.*##+js(set, ent, 1)\n~d.test##+js(set, neg, 1)' }]);
  const sx = W.lib().FiltersEngine.deserialize(sxBuilt.bytes), sxT = new Set(sxBuilt.trusted);
  const sA = scriptletsFor('https://a.test/', sx, sxT);
  assert.ok(sA.includes('["set-constant",["el","true"]]') && sA.includes('["replace-node-text",["script","u","v"]]') && !sA.includes('"x","y"') && !sA.includes('trusted-set'), sA.slice(-300));
  assert.strictEqual(scriptletsFor('https://b.test/', sx), '', 'an exception by the full name cancels the alias');
  assert.strictEqual(scriptletsFor('https://c.test/', sx), '', '#@#+js() turns them all off on its site');
  assert.ok(scriptletsFor('https://www.example.co.uk/', sx).includes('"ent"'), 'an entity rule');
  assert.ok(!scriptletsFor('https://e.test/', sx).includes('"neg"'), 'a negation-only (generic) rule is dropped');
  assert.strictEqual(scriptletsFor('https://a.test/', null), '');
  assert.ok(sxBuilt.trusted.length === 1 && !scriptletsFor('https://a.test/', sx, new Set()).includes('["replace-node-text"'), 'a trusted rule the build did not see in uBlock\'s lists is refused');
  assert.ok(W.engineKey().split('.').length >= 3 && /[0-9a-f]{12}$/.test(W.engineKey()), 'the cache key carries the scriptlet table');
  // the sanitizer: only `<selector> { display: none !important; }`, never a block, an at-rule, a comment or url(
  assert.deepStrictEqual(hidingSelectors('.a,\n#b { display: none !important; }\n\nx { color: red } .c,\n.d { display: none !important; }\n\n@import "https://evil.test/x.css";\n.e { display: none !important; }\n\n.f /* x */,\n[style*="url(x)"],\n.g { display: none !important; }\n\ntrailing { color: red }'),
    ['.a', '#b', '.d', '.g']);
  assert.deepStrictEqual([hidingSelectors(''), hidingSelectors(undefined), hidingSelectors('.x')], [[], [], []]);
  // the worker builds the same engine off the main thread
  const wb = await buildInWorker(fixLists());
  assert.deepStrictEqual(wb.rules, built.rules);
  assert.deepStrictEqual(verdict('https://tracker.test/x.js', top, 'script', CFG, list, W.lib().FiltersEngine.deserialize(wb.bytes)), CANCEL);
  await assert.rejects(buildInWorker([{ id: 'x', file: path.join(FIX, 'missing.txt') }]), /ENOENT/);

  // ---- cache: shipped → cached → loaded; a damaged, mismatched or older cache falls back to the shipped lists ----
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-blocker-'));
  Object.assign(S, { root: tmp, shippedDir: FIX, engine: null, meta: null, isTest: true, list });
  const bin = path.join(tmp, 'Shared', 'adblock', 'engine.bin'), lj = path.join(tmp, 'Shared', 'adblock', 'lists.json');
  const shippedAt = Date.parse('2026-10-01T00:00:00.000Z');
  await load();
  assert.strictEqual(S.source, 'shipped');
  assert.strictEqual(fs.statSync(bin).mode & 0o777, 0o600); assert.strictEqual(fs.statSync(lj).mode & 0o777, 0o600);
  const meta0 = JSON.parse(fs.readFileSync(lj, 'utf8'));
  assert.deepStrictEqual([meta0.v, meta0.engineVersion, meta0.fetchedAt, Object.keys(meta0.lists)], [1, W.engineKey(), shippedAt, ['easylist', 'easyprivacy', 'dot-domains']]);
  assert.strictEqual(meta0.lists.easylist.rules, built.rules.easylist);
  const st = status();
  assert.deepStrictEqual([st.ok, st.source, st.updatedAt, st.lists.map(l => l.name), st.rules],
    [true, 'shipped', shippedAt, ['EasyList', 'EasyPrivacy', 'Dot tracker list'], built.rules.easylist + built.rules.easyprivacy + list.size]);
  S.engine = null; S.trusted = null; await load();
  assert.strictEqual(S.source, 'cache');
  assert.ok(S.trusted instanceof Set && Array.isArray(meta0.trusted), 'the trusted rule ids come back with the cached engine');
  assert.deepStrictEqual(verdict('https://tracker.test/x.js', top, 'script', CFG), CANCEL, 'the request path uses the loaded engine');
  fs.writeFileSync(bin, 'junk'); S.engine = null; await load();
  assert.strictEqual(S.source, 'shipped', 'a damaged engine.bin');
  S.engine = null; await load(); assert.strictEqual(S.source, 'cache', 'rewritten whole');
  for (const [k, val] of [['engineVersion', '1.0'], ['fetchedAt', shippedAt - 1], ['v', 2]]) {
    fs.writeFileSync(lj, JSON.stringify({ ...meta0, [k]: val })); S.engine = null; await load();
    assert.strictEqual(S.source, 'shipped', `cache with ${k} ${val}`);
  }
  fs.writeFileSync(lj, '{"v":1,'); S.engine = null; await load(); assert.strictEqual(S.source, 'shipped', 'unparsable lists.json');

  // ---- the weekly update, with a fake clock, against a local server only ----
  const hits = [];
  let mode = 'ok';
  const srv = http.createServer((req, res) => {
    hits.push({ url: req.url, inm: req.headers['if-none-match'] || null });
    const file = { '/easylist.txt': 'easylist.txt', '/more.txt': 'more.txt', '/easyprivacy.txt': 'easyprivacy.txt' }[req.url];
    if (mode === 'fail') { res.writeHead(500); return res.end(); }
    if (req.url === '/html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html>\n' + '<p>x</p>\n'.repeat(200)); }
    if (req.url === '/few') { res.writeHead(200); return res.end('[Adblock Plus 2.0]\n||a.test^\n'); }
    if (req.url === '/away') { res.writeHead(302, { location: `http://localhost:${srv.address().port}/easylist.txt` }); return res.end(); }
    if (!file) { res.writeHead(404); return res.end(); }
    if (req.url === '/easyprivacy.txt' && req.headers['if-none-match'] === '"p1"') { res.writeHead(304); return res.end(); }
    res.writeHead(200, { etag: req.url === '/easyprivacy.txt' ? '"p1"' : '"e1"', 'content-type': 'text/plain' });
    res.end(fs.readFileSync(path.join(FIX, file)));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`, realFetch = globalThis.fetch, err = process.stderr.write;
  globalThis.fetch = (u, o) => { assert.strictEqual(new URL(u).hostname, '127.0.0.1', `a test fetched ${u}`); return realFetch(u, o); };
  try {
    let now = shippedAt + 24 * HOUR;
    module.exports._setNow(() => now);
    assert.deepStrictEqual(await h['blocker:update']({}), { ok: false, error: 'api', message: 'filter list updates are off in test runs' });
    assert.strictEqual(await check(), null, 'no schedule in a test run without list URLs');
    module.exports._setListUrls({ easylist: `${base}/easylist.txt`, easyprivacy: `${base}/easyprivacy.txt` });
    assert.ok(S.timer, 'list URLs turn the hourly check on');
    assert.strictEqual(nextCheck(), shippedAt + WEEK);
    assert.strictEqual(await check(), null); assert.strictEqual(hits.length, 0, 'a list under a week old is not fetched');
    now = shippedAt + 8 * 24 * HOUR;
    const before = S.engine;
    assert.deepStrictEqual(await check(), { ok: true, updatedAt: now });
    assert.deepStrictEqual(hits.map(x => x.url).sort(), ['/easylist.txt', '/easyprivacy.txt', '/more.txt']);
    assert.ok(S.engine !== before && S.source === 'cache' && S.meta.fetchedAt === now);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(lj, 'utf8')), S.meta, 'lists.json written');
    assert.deepStrictEqual([S.meta.lists.easylist.etag, S.meta.lists.easylist.lastModified, S.meta.lists.easyprivacy.etag], [undefined, undefined, '"p1"'], 'no validator for a list with sub-lists');
    assert.strictEqual(S.meta.lists.easyprivacy.sha256, sha256(fs.readFileSync(path.join(FIX, 'easyprivacy.txt'), 'utf8')));
    assert.ok(hidingSelectors(cos(S.engine, 'fixture.test', names).styles).includes('.from-include'), 'sub-lists are inlined');
    assert.deepStrictEqual(verdict('https://include-tracker.test/x.js', top, 'script', CFG), CANCEL);
    assert.strictEqual(nextCheck(), now + WEEK);
    // a week on: easyprivacy answers 304, easylist changed, so easyprivacy is fetched again in full for the rebuild
    hits.length = 0; now += 8 * 24 * HOUR;
    assert.strictEqual((await check()).ok, true);
    assert.deepStrictEqual(hits.filter(x => x.url === '/easyprivacy.txt').map(x => x.inm), ['"p1"', null]);
    // only unchanged lists: the engine stays, the week starts again
    module.exports._setListUrls({ easyprivacy: `${base}/easyprivacy.txt` });
    hits.length = 0; now += 8 * 24 * HOUR;
    const kept = S.engine;
    assert.deepStrictEqual(await update(), { ok: true, updatedAt: now });
    assert.ok(S.engine === kept && S.meta.fetchedAt === now && hits.length === 1 && hits[0].inm === '"p1"');
    // a failure keeps the engine and retries after 6 h, not on the next hourly check (its one stderr line is muted here)
    process.stderr.write = () => true;
    module.exports._setListUrls({ easylist: `${base}/easylist.txt`, easyprivacy: `${base}/easyprivacy.txt` });
    now += 8 * 24 * HOUR; mode = 'fail';
    assert.deepStrictEqual(await check(), { ok: false, error: 'api', message: 'filter lists could not be updated' });
    assert.ok(S.engine === kept && S.retryAt === now + RETRY);
    hits.length = 0; now += HOUR; mode = 'ok';
    assert.strictEqual(await check(), null); assert.strictEqual(hits.length, 0);
    now += 6 * HOUR;
    assert.strictEqual((await check()).ok, true); assert.ok(S.engine !== kept && S.retryAt === 0);
    // one update at a time
    const [a, b] = await Promise.all([update(), update()]);
    assert.deepStrictEqual([a.ok, b.error], [true, 'busy']);
    // a page that is not a filter list, too few filters, a redirect off the list's host: refused, engine kept
    for (const p of ['/html', '/few', '/away', '/missing']) {
      const keep = S.engine;
      module.exports._setListUrls({ easylist: base + p });
      assert.strictEqual((await update()).error, 'api', p);
      assert.strictEqual(S.engine, keep, p);
    }
    process.stderr.write = err;
    module.exports._setListUrls(null);
    assert.ok(!S.timer, 'no list URLs: the test schedule stops');
    await assert.rejects(fetchList({ id: 'x', url: 'http://example.com/list.txt' }), /not https/, 'plain http is refused without a request');
  } finally { globalThis.fetch = realFetch; process.stderr.write = err; srv.close(); }

  // ---- cosmetic filtering on a fake tab: user stylesheets of hiding rules only, once per selector per document ----
  stored = { enabled: true, exceptions: [] }; cfgs.clear();
  S.engine = eng;
  const tick = () => new Promise(r => setTimeout(r, 30));
  const fakeTab = (u, found = { classes: ['ad-box', 'x'.repeat(300), 7, 'sponsored'], ids: ['ad'], hrefs: [] }) => Object.assign(new EventEmitter(), {
    u, css: [], collected: 0, isDestroyed: () => false, getURL() { return this.u; },
    insertCSS(c, o) { this.css.push([c, o]); return Promise.resolve('key'); },
    executeJavaScriptInIsolatedWorld(world, [{ code }]) { assert.strictEqual(world, 1006); assert.strictEqual(code, COLLECT); this.collected++; return Promise.resolve(found); } });
  const wc = fakeTab('https://fixture.test/page');
  watch(null, 1, wc); watch(null, 1, wc);
  assert.strictEqual(wc.listenerCount('dom-ready'), 1, 'watched once');
  wc.emit('dom-ready'); await tick();
  const css = wc.css.map(([c]) => c).join('\n').split('\n');
  assert.ok(wc.css.length >= 1 && wc.css.every(([, o]) => o.cssOrigin === 'user'));
  assert.ok(css.every(l => /^[^{}@]+ \{ display: none !important; \}$/.test(l) && !/url\(/.test(l)), css.join('\n'));
  assert.ok(css.includes('.ad-box { display: none !important; }') && css.includes('.sponsored { display: none !important; }'));
  const n = wc.css.length;
  wc.emit('did-stop-loading'); await tick();
  assert.strictEqual(wc.css.length, n, 'nothing inserted twice in one document');
  wc.emit('did-navigate'); wc.emit('dom-ready'); await tick();
  assert.ok(wc.css.length > n, 'a new document gets the rules again');
  wc.emit('destroyed');
  for (const [u, why] of [['file:///x/road.html', 'not a web page'], ['https://accounts.google.com/x', 'a sign-in page']]) {
    const t = fakeTab(u); watch(null, 2, t); t.emit('dom-ready'); await tick();
    assert.deepStrictEqual([t.css.length, t.collected], [0, 0], why);
  }
  stored = { enabled: true, exceptions: ['fixture.test'] }; cfgs.clear();
  const ex = fakeTab('https://fixture.test/'); watch(null, 3, ex); ex.emit('dom-ready'); await tick();
  assert.strictEqual(ex.css.length, 0, 'an excepted site');
  // scriptlets on a fake tab: registered before the document starts, again only when they change, never on an excepted site
  stored = { enabled: true, exceptions: [] }; cfgs.clear();
  const fakeDbg = log => Object.assign(new EventEmitter(), { on_: false, isAttached() { return this.on_; }, attach() { this.on_ = true; log.push(['attach']); }, detach() { this.on_ = false; log.push(['detach']); },
    sendCommand: async (m, p) => { log.push([m, p]); return { identifier: String(log.length) }; } });
  const log = [], sTab = fakeTab('about:blank');
  sTab.debugger = fakeDbg(log);
  watch(null, 4, sTab);
  const go = (u, more = {}) => { sTab.emit('did-start-navigation', { url: u, isMainFrame: true, isSameDocument: false, ...more }); return tick(); };
  await go('https://news.example.org/');
  assert.ok(!log.length && !sTab.debugger.on_, 'no scriptlets: no debugger');
  await go('https://fixture.test/a');
  assert.deepStrictEqual(log, [['attach'], ['Page.enable', undefined], ['Page.addScriptToEvaluateOnNewDocument', { source: scriptletsFor('https://fixture.test/a') }]], 'attached, Page on, then registered');
  await go('https://fixture.test/b'); await go('https://elsewhere.test/', { isMainFrame: false }); await go('https://elsewhere.test/', { isSameDocument: true });
  assert.strictEqual(log.length, 3, 'the same code, a frame, an in-page move: nothing new');
  stored = { enabled: true, exceptions: ['fixture.test'] }; cfgs.clear();
  await go('https://fixture.test/a');
  assert.deepStrictEqual(log.slice(3), [['detach']], 'an excepted site: detached, so nothing is registered');
  stored = { enabled: true, exceptions: [] }; cfgs.clear();
  await go('https://accounts.google.com/x'); sTab.emit('did-redirect-navigation', { url: 'https://fixture.test/r', isMainFrame: true, isSameDocument: false }); await tick();
  assert.deepStrictEqual(log.slice(4).map(c => c[0]), ['attach', 'Page.enable', 'Page.addScriptToEvaluateOnNewDocument'], 'a sign-in page: none; a redirect re-arms');
  await go('https://unhide.test/x');
  assert.deepStrictEqual(log.slice(7).map(c => c[0]), ['detach'], 'a site without scriptlets');
  const pop = fakeTab('https://fixture.test/p'), popCdp = [];
  pop.debugger = fakeDbg(popCdp); pop.ran = []; pop.executeJavaScript = c => { pop.ran.push(c); return Promise.resolve(); };
  watch(null, 5, pop); pop.emit('did-navigate', {}, 'https://fixture.test/p'); await tick();
  assert.ok(pop.ran.length === 1 && pop.ran[0] === scriptletsFor('https://fixture.test/p') && popCdp.length === 3, 'a pop-up watched late runs them at commit');
  const bad = fakeTab('about:blank');
  bad.debugger = Object.assign(fakeDbg([]), { sendCommand: async () => { throw new Error('gone'); }, detach() { this.on_ = false; this.detached = true; } });
  watch(null, 6, bad); bad.emit('did-start-navigation', { url: 'https://fixture.test/a', isMainFrame: true, isSameDocument: false }); await tick();
  assert.ok(bad.debugger.detached && !bad.debugger.on_, 'a failed registration detaches, dropping every registration');
  // the disposer (tabs.detach, a page handed back to a ghost): every listener off, the debugger detached, watchable again
  const hb = fakeTab('about:blank'), hbLog = [];
  hb.debugger = fakeDbg(hbLog);
  const off = watch(null, 7, hb);
  assert.strictEqual(watch(null, 7, hb), off, 'watched once: the same disposer');
  hb.emit('did-start-navigation', { url: 'https://fixture.test/a', isMainFrame: true, isSameDocument: false }); await tick();
  off();
  assert.ok(['dom-ready', 'did-navigate', 'did-start-navigation', 'did-redirect-navigation', 'did-stop-loading', 'destroyed'].every(e => hb.listenerCount(e) === 0) && !hb.debugger.on_, 'disposed: no listeners, no debugger');
  const n0 = hbLog.length; hb.emit('did-start-navigation', { url: 'https://fixture.test/b', isMainFrame: true, isSameDocument: false }); await tick();
  assert.strictEqual(hbLog.length, n0, 'a ghost again: nothing registered');
  assert.notStrictEqual(watch(null, 7, hb), off, 'surfaced again: watched afresh');
  assert.deepStrictEqual(features({ classes: ['a', 'b'.repeat(201), null, {}], ids: 'x', hrefs: Array(2000).fill('h') }),
    { classes: ['a'], ids: [], hrefs: Array(1000).fill('h') }, 'page names are checked and bounded');

  // ---- the shipped lists: as recorded, and the engine they build blocks trackers and spares logins and CDNs ----
  S.shippedDir = path.join(__dirname, 'adblock-lists');
  const sh = shipped();
  assert.deepStrictEqual(sh.src.map(s => s.id), LISTS.map(l => l.id));
  for (const s of [...sh.src, ...JSON.parse(fs.readFileSync(path.join(FIX, 'SOURCES.json'), 'utf8')).map(x => ({ ...x, fix: true }))]) {
    const t = fs.readFileSync(path.join(s.fix ? FIX : S.shippedDir, `${s.id}.txt`), 'utf8');
    assert.deepStrictEqual([sha256(t), Buffer.byteLength(t)], [s.sha256, s.bytes], `${s.id}: SOURCES.json matches the file`);
    checkList(t);
    if (!s.fix) assert.ok(LISTS.find(l => l.id === s.id).url === s.url && /licen[cs]e/i.test(t.slice(0, 2000)), `${s.id}: official URL, license in the header`);
  }
  const t0 = Date.now(), real = W.build([...sh.src.map(s => ({ id: s.id, file: path.join(S.shippedDir, `${s.id}.txt`) })), domainsList()]);
  const ms = Date.now() - t0, re = W.lib().FiltersEngine.deserialize(real.bytes);
  const rv = (u, t = 'https://news.example.org/a', type = 'script') => verdict(u, t, type, CFG, list, re);
  for (const [u, t] of [['https://www.google-analytics.com/analytics.js'], ['https://securepubads.g.doubleclick.net/tag/js/gpt.js'],
    ['https://connect.facebook.net/en_US/fbevents.js'], ['https://static.hotjar.com/c/hotjar-1.js'],
    ['http://www.quantserve.com:8080/collect.js', 'http://127.0.0.1:8080/track']]) assert.ok(rv(u, t), `blocked: ${u}`);
  for (const [u, t, type] of [['https://fonts.googleapis.com/css2?family=Geist', undefined, 'stylesheet'], ['https://cdnjs.cloudflare.com/ajax/libs/x/1/x.min.js'],
    ['https://connect.facebook.net/en_US/sdk.js'], ['https://accounts.google.com/gsi/client'], ['https://www.google.com/recaptcha/api.js'],
    ['https://js.stripe.com/v3/'], ['https://challenges.cloudflare.com/turnstile/v0/api.js'], ['http://127.0.0.1:8080/local.js', 'http://127.0.0.1:8080/track'],
    ['http://www.quantserve.com:8080/collect.js?self', 'http://www.quantserve.com:8080/self'], ['https://www.youtube.com/watch?v=x', undefined, 'mainFrame']])
    assert.strictEqual(rv(u, t, type), null, `allowed: ${u}`);
  const base0 = hidingSelectors(cos(re, 'news.example.org', ['adsbygoogle', 'ad-box', 'banner-ad'], { getInjectionRules: false, getExtendedRules: false }).styles);
  assert.ok(base0.length > 50 && base0.every(s => !/[{}@]|url\(/.test(s)));
  assert.ok(Object.values(real.rules).every(x => x > 0), JSON.stringify(real.rules));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`blocker self-check ok (${list.size} domains; shipped lists: ${Object.values(real.rules).reduce((a, x) => a + x, 0)} rules, built in ${ms} ms)`);
})().catch(e => { console.error(e); process.exit(1); });
