// Ad and tracker blocking. Area: privacy-blocking. Contract: ARCHITECTURE.md 14.5 and 25.8. The sole session request hook; Safe Browsing runs before ad filtering.
// Ghostery's engine with EasyList, EasyPrivacy and uBlock's lists: shipped in adblock-lists/, cached once per install in
// Shared/adblock, updated daily while Epoch is open. Until an engine is ready the bundled data/blocklist.txt domains apply.
// Requests go through webRequest and hiding rules through insertCSS; scriptlets (33) reach pages only through the shared
// page preload (preload-page.js), whose one sync IPC, dot:scriptlets, this module answers from main's own facts.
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
const ANNOYANCE_LISTS = new Set(["easylist-social", "easylist-chat", "easylist-newsletters", "easylist-notifications"]);
const LISTS = Object.freeze([
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt' },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt' },
  { id: 'ublock-filters', name: 'uBlock filters', url: UBO + 'filters.txt' },
  { id: 'ublock-privacy', name: 'uBlock privacy', url: UBO + 'privacy.txt' },
  { id: 'ublock-unbreak', name: 'uBlock unbreak', url: UBO + 'unbreak.txt' },
  { id: 'ublock-quick-fixes', name: 'uBlock quick fixes', url: UBO + 'quick-fixes.txt' },
  { id: 'easylist-social', name: 'EasyList – Social Widgets', url: 'https://ublockorigin.github.io/uAssets/thirdparties/easylist-social.txt' },
  { id: 'easylist-chat', name: 'EasyList – Chat Widgets', url: 'https://ublockorigin.github.io/uAssets/thirdparties/easylist-chat.txt' },
  { id: 'easylist-newsletters', name: 'EasyList – Newsletter Notices', url: 'https://ublockorigin.github.io/uAssets/thirdparties/easylist-newsletters.txt' },
  { id: 'easylist-notifications', name: 'EasyList – Notifications', url: 'https://ublockorigin.github.io/uAssets/thirdparties/easylist-notifications.txt' },
  { id: 'ublock-badware', name: 'uBlock badware risks', url: UBO + 'badware.txt' },
  { id: 'peter-lowe', name: "Peter Lowe's list", url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext' },
]);
const DOMAINS = Object.freeze({ id: 'epoch-domains', name: 'Epoch tracker list' }); // data/blocklist.txt, folded in
const nameOf = id => ([...LISTS, DOMAINS].find(l => l.id === id) || { name: id === 'dot-domains' ? DOMAINS.name : id }).name;

// Sign-in, single sign-on, captcha and payment flows are never blocked (rule 3): requests to AUTH_HOSTS or AUTH_SITES,
// and every request from a page on AUTH_SITES. 'host' covers its subdomains; 'host/path' only paths under it.
const AUTH_SITES = Object.freeze(['accounts.google.com', 'appleid.apple.com', 'idmsa.apple.com', 'login.microsoftonline.com',
  'login.microsoft.com', 'login.live.com', 'github.com/login', 'github.com/session', 'okta.com', 'auth0.com', 'id.atlassian.com',
  'login.yahoo.com', 'challenges.cloudflare.com', 'hcaptcha.com', 'recaptcha.net', 'google.com/recaptcha', 'checkout.stripe.com',
  'paypal.com']);
// The bot and fraud checks of sign-in and checkout pages count too (DataDome, PerimeterX, Sift, FingerprintJS, Forter,
// Riskified, ThreatMetrix, Kount): blocked, they lock the owner out or fail the payment. EasyPrivacy blocks them as
// trackers; Epoch lets them through everywhere, because banks and shops run them on every page, login forms included.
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
const HOUR = 3600e3, DAY = 24 * HOUR, RETRY = 6 * HOUR; // 167: lists refresh daily; sites such as YouTube change weekly
const MAX_BYTES = 15 * 1024 * 1024, TIMEOUT_MS = 30e3, MAX_INCLUDES = 20;
const S = { engine: null, annoyanceEngine: null, badwareEngine: null, trusted: new Set(), source: 'domains', meta: null, list: new Set(), root: null, isTest: false, busy: false, retryAt: 0,
  timer: null, firstTimer: null, listUrls: null, now: () => Date.now(), shippedDir: path.join(P.APP_DIR, 'adblock-lists') };
const CANCEL = Object.freeze({ cancel: true });
const cacheDir = () => path.join(S.root, P.SHARED_DIRNAME, 'adblock');

/**
 * A list's page-wide allow rule (`@@||site^$document`, as on the industry opt-out pages): nothing on that page is blocked
 * or hidden. One engine lookup per page URL, cached until the engine changes.
 */
const allowed = new WeakMap();
function pageAllowed(topUrl, engine = S.engine) {
  if (!engine || !/^https?:/i.test(topUrl)) return false;
  let pages = allowed.get(engine);
  if (!pages) allowed.set(engine, pages = new Map());
  let v = pages.get(topUrl);
  if (v === undefined) {
    try { v = [...engine.matchAll(W.lib().Request.fromRawDetails({ url: topUrl, type: 'mainFrame' }))].some(f => f.isException() && f.fromDocument() && !f.fromScript()); }
    catch { v = false; } // fromScript: a plain @@ rule covers every type, $document only the page
    if (pages.size >= 200) pages.delete(pages.keys().next().value);
    pages.set(topUrl, v);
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
  if (require('./cloudflare').challengeURL(reqUrl) || require('./cloudflare').challengeURL(topUrl)) return null;
  if (type === 'mainFrame' || /^file:/i.test(topUrl) || !cfg || !cfg.enabled) return null;
  const top = siteOf(topUrl);
  if (top && cfg.exceptions.includes(top)) return null;
  if (isAuth(reqUrl, AUTH_TO) || isAuth(topUrl, AUTH_FROM)) return null;
  if (!engine) return shouldBlock(reqUrl, topUrl, { list, ...cfg }) ? CANCEL : null;
  if (pageAllowed(topUrl, engine)) return null;
  let r, req;
  try { req = W.lib().Request.fromRawDetails({ url: reqUrl, sourceUrl: topUrl, type: type || 'other' }); r = engine.match(req); }
  catch { return null; } // a request the engine cannot read is let through
  if (!r.match) return null;
  // A $redirect rule asks for uBlock's harmless stand-in script, which Epoch cannot serve (the package ships none, and
  // Electron 45 fails a webRequest redirect to data:). Blocking instead breaks what uBlock meant to keep working, so a
  // stand-in rule alone lets the request through; a plain filter on the same request still blocks it.
  // $removeparam rewrites apply to page loads only (cleanUrl, §188).
  if (r.filter && r.filter.isRedirect()) {
    let plain = true;
    try { plain = [...engine.matchAll(req)].some(f => !f.isException() && !f.isRedirect() && !f.isCSP()); } catch {}
    if (!plain) return null;
  }
  return CANCEL;
}

/**
 * Top-level navigation match against `ublock-badware` blocking network rules. Exceptions (`@@`) in `ublock-badware`
 * or any other list in the full engine win; sign-in, disabled blocking, excepted sites and one-page retries are left
 * alone. A challenge path is not: any site can have one (§457). @returns {{host: string, list: string}|null}
 */
function badwareHit(url, Pr, wc, opts = {}) {
  const badwareEngine = opts.badwareEngine !== undefined ? opts.badwareEngine : S.badwareEngine;
  const engine = opts.engine !== undefined ? opts.engine : S.engine;
  if (!badwareEngine || !/^https?:\/\//i.test(String(url || ''))) return null;
  if (isAuth(url, AUTH_TO)) return null;
  let cfg = opts.cfg;
  if (cfg === undefined) { try { cfg = cfgOf(Pr); } catch { return null; } }
  if (!cfg || !cfg.enabled) return null;
  const site = siteOf(url);
  if ((site && Array.isArray(cfg.exceptions) && cfg.exceptions.includes(site)) || pausedFor(Pr, wc, url)) return null;
  if (engine && pageAllowed(url, engine)) return null;
  let req, r;
  try {
    req = W.lib().Request.fromRawDetails({ url, sourceUrl: url, type: 'mainFrame' });
    r = badwareEngine.match(req);
  } catch { return null; }
  if (!r.match || r.exception) return null;
  if (r.filter && (r.filter.isRedirect() || r.filter.isCSP())) {
    let plain = false;
    try { plain = [...badwareEngine.matchAll(req)].some(f => !f.isException() && !f.isRedirect() && !f.isCSP()); } catch {}
    if (!plain) return null;
  }
  if (engine) {
    try {
      const full = engine.match(req);
      if (!full.match || full.exception) return null;
    } catch {}
  }
  let host = require('./safe-browsing').canonical(url)?.host;
  if (!host) { try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { return null; } }
  return { host, list: nameOf('ublock-badware') };
}

/**
 * §188: a page load's address without the tracking parameters the lists' $removeparam rules name (gclid, fbclid, …), or
 * null. Same exceptions as blocking: off, a site turned off in the shield, sign-in and challenge flows.
 * shortcut: page loads only (the address the owner sees and shares); subresource requests keep their parameters.
 */
function cleanUrl(url, cfg, engine = S.engine) {
  if (!engine || !cfg || !cfg.enabled || !/^https?:\/\/[^?#]*\?/i.test(url)) return null;
  const site = siteOf(url);
  if ((site && cfg.exceptions.includes(site)) || isAuth(url, AUTH_TO) || require('./cloudflare').challengeURL(url)) return null;
  // The engine's own rewrite applies only the first generic rule it finds, so the rules are applied here: every matching
  // `$removeparam=name` removes that name unless an exception keeps it (or keeps them all).
  // shortcut: plain names only; regex (/…/) and inverted (~) rules are skipped (9 in the shipped lists)
  try {
    let rules = removeparams.get(engine);
    if (!rules) removeparams.set(engine, rules = engine.removeparams.getFilters());
    const req = W.lib().Request.fromRawDetails({ url, sourceUrl: url, type: 'mainFrame' }), u = new URL(url);
    const hits = rules.filter(f => u.searchParams.size && f.match(req)), keep = new Set(hits.filter(f => f.isException()).map(f => f.removeparam));
    if (keep.has('')) return null;
    let changed = false;
    for (const f of hits) {
      const k = f.removeparam;
      if (f.isException() || keep.has(k) || !k || /^[~/]/.test(k) || !u.searchParams.has(k)) continue;
      u.searchParams.delete(k); changed = true;
    }
    return changed ? u.href : null;
  } catch { return null; }
}
const removeparams = new WeakMap(); // engine -> its $removeparam filters

/**
 * §429: while AI is off, a search page load goes to the engine's AI-free page, or null. Google: its Web view (udm=14) for
 * the All tab and for AI Mode (udm=50); Bing: its own "-ai" switch, and Copilot search back to results; DuckDuckGo and
 * Brave Search: their noai hosts. Other tabs (images, news) are left alone, and no result is ever rewritten again.
 */
function noAiSearch(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase(), q = u.searchParams.get('q');
  if (/^(?:www\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/.test(host)) {
    if (u.pathname !== '/search') return null;
    const udm = u.searchParams.get('udm');
    if (udm !== '50' && (udm !== null || u.searchParams.has('tbm') || !q)) return null;
    u.searchParams.set('udm', '14');
    return u.href;
  }
  if (!q) return null;
  if (/^(?:www\.)?bing\.com$/.test(host)) {
    if (u.pathname === '/copilotsearch') return 'https://www.bing.com/search?' + new URLSearchParams({ q: q + ' -ai' });
    if (u.pathname !== '/search' || q.split(/\s+/).some(w => w.toLowerCase() === '-ai')) return null;
    u.searchParams.set('q', q + ' -ai');
    return u.href;
  }
  if (/^(?:www\.)?duckduckgo\.com$/.test(host)) u.hostname = 'noai.duckduckgo.com';
  else if (host === 'search.brave.com') u.hostname = 'noai.search.brave.com';
  else return null;
  return u.href;
}

const siteSwitches = new Map(); // profile id -> cached per-site switches
const cfgs = new Map(); // profile id -> its 'blocker' setting (read once, refreshed on change: requests are many)
const cfgOf = Pr => {
  const settings = require('./settings-store'), k = Pr ? Pr.id : '';
  if (!cfgs.has(k)) cfgs.set(k, Pr ? settings.of(Pr).get('blocker') : settings.get('blocker'));
  return cfgs.get(k);
};
/** TabState.blocking for an http(s) page of P: false when blocking is off or its site is an exception. Cheap. */
function blockingFor(Pr, url, wc) {
  const site = siteOf(url), c = cfgOf(Pr);
  return !!c.enabled && !(site && c.exceptions.includes(site)) && !pausedFor(Pr, wc, url);
}

function annoyanceFor(Pr, url, cfg = cfgOf(Pr)) {
  if (!S.annoyanceEngine || !cfg.enabled || !cfg.annoyances || !/^https?:/i.test(url)) return null;
  const site = siteOf(url);
  if (site && cfg.exceptions.includes(site)) return null;
  if (Pr && !siteSwitches.has(Pr.id)) siteSwitches.set(Pr.id, require('./settings-store').of(Pr).get('siteSwitches').sites);
  if (Pr && siteSwitches.get(Pr.id)[site]?.annoyances === false) return null;
  return S.annoyanceEngine;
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
 * comment or url( is dropped, so the CSS Epoch inserts can only ever be `<selector> { display: none !important; }`.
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
 * The page's scriptlets (33): the `##+js(…)` rules for url's host that name one of Epoch's scriptlets and no `#@#+js`
 * exception cancels, as one constant script (scriptlets.build), or '' for none. Ghostery only matches; its own assembled
 * script strings are never used.
 */
const YT_HOSTS = new Set(['www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com']);
function scriptletsFor(url, engine = S.engine, trusted = S.trusted) {
  if (!engine) return null;
  try {
    const { hostname, domain } = W.lib().Request.fromRawDetails({ url });
    const { matches } = engine.matchCosmeticFilters({ url, hostname, domain, getRulesFromHostname: true, getRulesFromDOM: false, getInjectionRules: true, getExtendedRules: false });
    const list = [];
    for (const { filter, exception } of matches) {
      if (!filter || exception || !filter.isScriptInject()) continue;
      const p = filter.parseScript();
      // a trusted scriptlet only from a rule the build saw in uBlock's lists (its id is kept with the engine)
      if (p && SL.canonical(p.name) && (!SL.trusted(p.name) || trusted.has(filter.getId()))) list.push({ name: p.name, args: p.args });
    }
    // 167: YouTube's player gets Epoch's own ad skipper as well, so stale lists do not mean ads play
    if (engine !== S.annoyanceEngine && YT_HOSTS.has(hostname)) list.push({ name: 'media-ad-skip', args: [] });
    const calls = SL.calls(list);
    return calls.length ? { host: hostname, calls } : null;
  } catch { return null; }
}

// a frame's answer by host, filled when a navigation starts so the preload's sync IPC is a lookup; reset with the engine
const byHost = new WeakMap();
function cachedFor(url, engine = S.engine) {
  let host;
  try { host = new URL(url).hostname; } catch { return null; }
  let hosts = byHost.get(engine);
  if (!hosts) byHost.set(engine, hosts = new Map());
  if (!hosts.has(host)) {
    if (hosts.size >= 500) hosts.delete(hosts.keys().next().value);
    hosts.set(host, scriptletsFor(url, engine, engine === S.engine ? S.trusted : new Set()));
  }
  return hosts.get(host);
}

const watched = new WeakMap(); // tab webContents -> {Pr, dispose}; a ghost working for the agent is never in it

// §357: only the requested reload, on the same watched page. No session or site exception.
// The next document, even at the same address, always starts with the normal rules.
function pausedFor(Pr, wc, url) {
  const entry = wc && watched.get(wc), retry = entry?.retry;
  if (!retry || entry.Pr !== Pr || retry.armed || wc.isDestroyed() || !/^https?:/.test(url)) return false;
  try { return new URL(url).origin === retry.origin; } catch { return false; }
}
function endRetry(entry) {
  if (entry?.retry) { clearTimeout(entry.retry.timer); delete entry.retry; }
}
function reloadOnce(Pr, wc, url, pause, reload) {
  const entry = watched.get(wc);
  if (!entry || entry.Pr !== Pr || wc.isDestroyed() || wc.getURL() !== url || !/^https?:\/\//.test(url) ||
      wc.isLoading() || (pause ? entry.retry || !blockingFor(Pr, url) : !pausedFor(Pr, wc, url))) return false;
  if (!pause) endRetry(entry);
  else {
    const retry = entry.retry = { armed:true, url, origin:new URL(url).origin };
    // A cancelled beforeunload or a reload that never starts must not arm a future visit.
    retry.timer = setTimeout(() => { if (entry.retry === retry) endRetry(entry); }, 2000);
    retry.timer.unref();
  }
  try { if (reload() !== false) return true; } catch {}
  endRetry(entry);
  return false;
}

/**
 * The preload's `dot:scriptlets` (33), synchronous, once per frame that loads a document. Only main's own facts count:
 * the sending frame's URL and its top frame's, the tab it belongs to and that tab's profile; nothing the renderer sends.
 * None for a ghost (never watched, or handed back: tabs.detach disposes it), blocking off or the site switched off (the
 * top page's site, per profile, so incognito follows its own), sign-in, captcha and payment pages and hosts, a page a
 * list allows whole, and anything not http(s) (Epoch's and extensions' pages). Every frame gets its own host's scriptlets,
 * as uBlock does (an embedded player on a listed host gets them inside any page).
 * @returns {{host: string, calls: Array<[string, string[]]>}|null}
 */
function scriptletsForFrame(wc, frame) {
  try {
    const w = wc && watched.get(wc);
    if (!w || !frame || !S.engine || wc.isDestroyed() || require('./ghost').ownerOf(wc)) return null;
    if (require('./cloudflare').forFrame(wc, frame)) return null;
    const url = String(frame.url || ''), top = String((frame.top || frame).url || '');
    if (!/^https?:/i.test(url) || !/^https?:/i.test(top)) return null;
    if (!blockingFor(w.Pr, top, wc) || isAuth(top, AUTH_FROM) || isAuth(url, AUTH_TO) || pageAllowed(top)) return null;
    const base = cachedFor(url), engine = annoyanceFor(w.Pr, top);
    const extra = engine && !pageAllowed(top, engine) && cachedFor(url, engine);
    if (!base || !extra) return base || extra || null;
    return { host: base.host, calls: SL.calls([...base.calls, ...extra.calls].map(([name, args]) => ({ name, args }))) };
  } catch { return null; }
}

/**
 * tabs onWebContents: hide leftover ad boxes on each http(s) page of P (top document; one stylesheet rule per selector),
 * and mark it as a tab whose frames get scriptlets. @returns {() => void} the disposer tabs.detach calls when the page
 * goes back to being a ghost: every listener off and no more scriptlets, so a ghost working for the agent gets neither
 */
function watch(Pr, _tabId, wc) {
  if (!wc || typeof wc.on !== 'function') return () => {};
  if (watched.has(wc)) return watched.get(wc).dispose;
  const entry = { Pr };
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
      if (!/^https?:/i.test(url) || require('./cloudflare').forFrame(wc, wc.mainFrame) || !blockingFor(Pr, url, wc) || isAuth(url, AUTH_FROM) || pageAllowed(url)) return;
      const d = doc || (doc = { done: new Set(), base: new WeakSet() });
      const extra = annoyanceFor(Pr, url);
      const engines = extra && !pageAllowed(url, extra) ? [S.engine, extra] : [S.engine];
      const { hostname, domain } = W.lib().Request.fromRawDetails({ url });
      const q = { url, hostname, domain, getInjectionRules: false, getExtendedRules: false };
      for (const eng of engines) if (!d.base.has(eng)) {
        d.base.add(eng);
        await insert(d, eng.getCosmeticsFilters({ ...q, getBaseRules: true, getRulesFromHostname: true, getRulesFromDOM: false }).styles);
      }
      const f = await wc.executeJavaScriptInIsolatedWorld(COSMETIC_WORLD, [{ code: COLLECT }]);
      if (wc.isDestroyed() || doc !== d || wc.getURL() !== url) return;
      const dom = { ...q, ...features(f), getBaseRules: false, getRulesFromHostname: false, getRulesFromDOM: true };
      for (const eng of engines) await insert(d, eng.getCosmeticsFilters(dom).styles);
    } catch {} // the page went away mid-way: nothing to hide
  };
  on('did-navigate', () => { doc = null; }); // main frame, new document: none of the earlier styles are in it
  on('dom-ready', run);
  // scriptlets (33): the new page's answer is worked out as its navigation starts, so its frames' sync IPC is a lookup
  const nav = (d, u, inPlace, isMain) => { // Electron 45: a details object; older: positional args
    const main = d && d.isMainFrame !== undefined ? d.isMainFrame : isMain, same = d && d.isSameDocument !== undefined ? d.isSameDocument : inPlace;
    const url = d && typeof d.url === 'string' ? d.url : u;
    if (main && !same && entry.retry) {
      if (entry.retry.armed && url === entry.retry.url) {
        clearTimeout(entry.retry.timer);
        entry.retry.armed = false;
      } else endRetry(entry); // includes redirects
    }
    if (main && !same && S.engine && /^https?:/i.test(url || '')) {
      cachedFor(url);
      const extra = annoyanceFor(Pr, url);
      if (extra) cachedFor(url, extra);
    }
  };
  on('did-start-navigation', nav);
  on('did-redirect-navigation', nav);
  on('will-prevent-unload', () => { if (entry.retry?.armed) endRetry(entry); });
  on('did-fail-load', (e, _code, _reason, _url, main) => { if (e?.isMainFrame ?? main) endRetry(entry); });
  on('render-process-gone', () => endRetry(entry));
  on('did-stop-loading', () => { run(); clearTimeout(timer); timer = setTimeout(run, 2500); });
  const dispose = () => {
    for (const [ev, fn] of ears.splice(0)) wc.removeListener(ev, fn);
    clearTimeout(timer); doc = null; endRetry(entry);
    watched.delete(wc);
  };
  on('destroyed', () => { clearTimeout(timer); endRetry(entry); });
  entry.dispose = dispose;
  watched.set(wc, entry);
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

function buildInWorker(lists, annoyances) {
  const { Worker } = require('node:worker_threads');
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'adblock-lists', 'worker.js'), { workerData: { lists, annoyances } });
    const t = setTimeout(() => { w.terminate(); reject(new Error('build timed out')); }, 120e3);
    w.once('message', m => { clearTimeout(t); if (m && m.ok) resolve(m); else reject(new Error((m && m.error) || 'build failed')); });
    w.once('error', e => { clearTimeout(t); reject(e); });
    w.once('exit', c => { clearTimeout(t); reject(new Error(`build stopped (${c})`)); }); // a no-op once resolved
  });
}

/** Build an engine from lists in the worker, swap it in in one step, then cache it (engine.bin, then lists.json). */
async function rebuild(lists, meta, source) {
  const { bytes, rules, trusted, extra, badware } = await buildInWorker(
    lists.filter(l => !ANNOYANCE_LISTS.has(l.id)), lists.filter(l => ANNOYANCE_LISTS.has(l.id)));
  const annoyanceEngine = extra ? W.lib().FiltersEngine.deserialize(extra.bytes) : null;
  const badwareEngine = badware ? W.lib().FiltersEngine.deserialize(badware.bytes) : null;
  Object.assign(rules, extra?.rules);
  meta.annoyanceHash = extra ? sha256(extra.bytes) : null;
  meta.badwareHash = badware ? sha256(badware.bytes) : null;
  const engine = W.lib().FiltersEngine.deserialize(bytes);
  for (const id of Object.keys(rules)) meta.lists[id] = { ...meta.lists[id], rules: rules[id] };
  meta.trusted = trusted;
  meta.engineHash = sha256(bytes);
  Object.assign(S, { engine, annoyanceEngine, badwareEngine, trusted: new Set(trusted), meta, source });
  try {
    fs.mkdirSync(cacheDir(), { recursive: true });
    writePrivate(path.join(cacheDir(), 'engine.bin'), Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    if (extra) writePrivate(path.join(cacheDir(), 'annoyances.bin'), Buffer.from(extra.bytes));
    if (badware) writePrivate(path.join(cacheDir(), 'badware.bin'), Buffer.from(badware.bytes.buffer, badware.bytes.byteOffset, badware.bytes.byteLength));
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
      if (sha256(buf) !== meta.engineHash) throw new Error('filter cache mismatch');
      let annoyanceEngine = null;
      if (Object.keys(meta.lists).some(id => ANNOYANCE_LISTS.has(id))) {
        const extra = await fs.promises.readFile(path.join(cacheDir(), 'annoyances.bin'));
        if (sha256(extra) !== meta.annoyanceHash) throw new Error('annoyance cache mismatch');
        annoyanceEngine = W.lib().FiltersEngine.deserialize(extra);
      }
      let badwareEngine = null;
      if (Object.hasOwn(meta.lists, 'ublock-badware')) {
        const bw = await fs.promises.readFile(path.join(cacheDir(), 'badware.bin'));
        if (sha256(bw) !== meta.badwareHash) throw new Error('badware cache mismatch');
        badwareEngine = W.lib().FiltersEngine.deserialize(new Uint8Array(bw.buffer, bw.byteOffset, bw.byteLength));
      }
      return Object.assign(S, { annoyanceEngine, badwareEngine, engine: W.lib().FiltersEngine.deserialize(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)), trusted: new Set(meta.trusted || []), meta, source: 'cache' });
    }
  } catch {} // no cache or a damaged one: the shipped lists
  try {
    await rebuild([...sh.src.map(s => ({ id: s.id, file: path.join(S.shippedDir, `${s.id}.txt`) })), domainsList()],
      { v: 1, engineVersion: W.engineKey(), fetchedAt: sh.fetchedAt, checkedAt: null, lists: sh.lists }, 'shipped');
  } catch (e) { process.stderr.write(`filter lists not loaded, using the domain list: ${(e && e.message) || 'error'}\n`); }
}

// ---- daily update ----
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
    if (S.engine && got.every(g => g.unchanged)) { // nothing new: the engine stays, the day starts again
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

function blockingEnabled() {
  try {
    const settings = require('./settings-store'), list = require('./profiles').list();
    if (list.length) return list.some(P => !P.incognito && settings.of(P).get('blocker')?.enabled !== false);
    return settings.get('blocker')?.enabled !== false;
  } catch { return true; }
}
const scheduled = () => !!S.root && (!S.isTest || !!S.listUrls) && blockingEnabled();
const nextCheck = () => scheduled() && S.meta ? Math.max((S.meta.fetchedAt || 0) + DAY, S.retryAt) : null;
/** The hourly check: update when the lists are a day old (and not within 6 h of a failure). */
async function check() {
  if (!scheduled() || S.busy || !S.engine || S.now() < nextCheck()) return null;
  return update();
}
function unschedule() {
  if (S.timer) { clearInterval(S.timer); S.timer = null; }
  if (S.firstTimer) { clearTimeout(S.firstTimer); S.firstTimer = null; }
}
function schedule() {
  if (!scheduled()) { unschedule(); return; }
  if (S.timer || !S.isTest && !require('./first-web-page').seen) return;
  S.timer = setInterval(() => { check(); }, HOUR);
  S.firstTimer = setTimeout(() => { S.firstTimer = null; check(); }, 2 * 60e3); // soon after the first web page: many sessions last less than an hour
  for (const t of [S.timer, S.firstTimer]) if (t.unref) t.unref();
}

function status() {
  if (!S.engine || !S.meta) {
    return { ok: true, source: 'domains', updatedAt: null, nextCheck: null, rules: S.list.size, lists: [{ id: DOMAINS.id, name: DOMAINS.name, rules: S.list.size }] };
  }
  const lists = Object.keys(S.meta.lists).map(id => ({ id, name: nameOf(id), rules: S.meta.lists[id].rules || 0 }));
  return { ok: true, source: S.source, updatedAt: S.meta.fetchedAt || null, nextCheck: nextCheck(), rules: lists.reduce((n, l) => n + l.rules, 0), lists };
}

const attached = new WeakSet();
function attachSession(ses, Pr) {
  if (attached.has(ses)) return;
  attached.add(ses);
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => {
    const ads = () => {
      let top = '';
      try { top = d.webContents && !d.webContents.isDestroyed() ? d.webContents.getURL() : ''; } catch {}
      top ||= d.referrer || '';
      if (d.resourceType !== 'mainFrame' && pausedFor(Pr, d.webContents, top)) return cb({});
      const cfg = cfgOf(Pr);
      const requestVerdict = engine => verdict(d.url, top, d.resourceType, cfg, S.list, engine);
      let v = null;
      if (!require('./cloudflare').forRequest(d)) {
        v = requestVerdict(S.engine);
        if (!v && d.resourceType !== 'mainFrame' && !pageAllowed(top)) {
          const extra = annoyanceFor(Pr, top, cfg);
          if (extra) v = requestVerdict(extra);
        }
      }
      if (v && d.webContentsId != null) require('./tabs').noteBlocked(d.webContentsId);
      cb(v || {});
    };
    const upgrade = require('./https-only').beforeRequest(Pr, d); // 69: HTTPS-only first; the https:// load comes back through here
    if (upgrade) return cb(upgrade);
    const noAi = d.resourceType === 'mainFrame' && !require('./settings-store').aiOn() ? noAiSearch(d.url) : null; // §429, whatever blocking says
    if (noAi) return cb({ redirectURL: noAi });
    const clean = d.resourceType === 'mainFrame' && !require('./cloudflare').forRequest(d) ? cleanUrl(d.url, cfgOf(Pr)) : null; // §188
    if (clean) return cb({ redirectURL: clean });
    require('./safe-browsing').beforeRequest(Pr, ses, d).then(v => v ? cb(v) : ads(), () => ads());
  });
}

/** Session hook (webRequest.onBeforeRequest, each session bound to its profile), the engine, IPC: blocker:toggle-site, status, update. */
function register(ctx) {
  const settings = require('./settings-store'), tabs = require('./tabs'), spaces = require('./spaces');
  try { S.list = parseList(fs.readFileSync(P.BLOCKLIST_FILE, 'utf8')); }
  catch (e) { process.stderr.write(`blocklist not loaded: ${e.code || 'error'}\n`); }
  S.root = ctx.root || null; S.isTest = !!ctx.isTest;
  if (settings.onAnyChange) settings.onAnyChange((Pr, key) => {
    if (key === 'siteSwitches') siteSwitches.delete(Pr.id);
    if (key === 'blocker') {
      cfgs.delete(Pr.id);
      if (S.engine) schedule();
      if (ctx.windowsOf) { for (const w of ctx.windowsOf(Pr)) w.tabs?.refresh(); }
      else tabs.of(Pr)?.refresh();
    }
  });

  spaces.onSession((ses, _space, Pr) => attachSession(ses, Pr));

  // Flip blocking for the active tab's site (an exception means nothing is blocked there), then reload it.
  ctx.handle('blocker:toggle-site', (_p, { profile } = {}) => {
    const m = profile ? tabs.of(profile) : tabs, store = profile ? settings.of(profile) : settings;
    const id = m ? m.activeId() : null, wc = id == null ? null : m.wcOf(id);
    const site = siteOf(wc ? wc.getURL() : '');
    if (!site) return { ok: false, error: 'no-page', message: 'open a web page first' };
    const cur = store.get('blocker'), excepted = cur.exceptions.includes(site);
    // with blocking off everywhere, a per-site flip would change nothing anyone can see: say so instead
    if (!cur.enabled) return { ok: false, error: 'blocking-off', message: 'blocking is off in settings' };
    if (!excepted && pausedFor(profile,wc,wc.getURL())) {
      return reloadOnce(profile,wc,wc.getURL(),false,()=>m.reload(id))
        ? { ok:true, site, blocking:true } : { ok:false, error:'refused', message:'Wait for the page to load' };
    }
    const exceptions = excepted ? cur.exceptions.filter(s => s !== site) : [...cur.exceptions, site];
    const r = store.set('blocker', { ...cur, exceptions });
    if (!r.ok) return r;
    cfgs.delete(profile ? profile.id : '');
    const cfg = store.get('blocker');
    m.reload(id);
    return { ok: true, site, blocking: cfg.enabled && excepted };
  });
  ctx.handle('blocker:status', () => status(), ['shell', 'settings']);
  // the page preload's one sync IPC (33): every return path answers, or the frame would wait
  const { ipcMain } = require('electron');
  if (ipcMain && typeof ipcMain.on === 'function') ipcMain.on('epoch:scriptlets', e => { e.returnValue = scriptletsForFrame(e.sender, e.senderFrame); });
  ctx.handle('blocker:update', () => update(), 'settings');
  if (S.root) setImmediate(() => load().then(() => S.isTest ? schedule() : require('./first-web-page').ready.then(schedule)));
}

module.exports = { cleanUrl, noAiSearch, attachSession, shouldBlock, parseList, register, blockingFor, pausedFor, reloadOnce, watch, verdict, badwareHit, pageAllowed, hidingSelectors, isAuth, status, scriptletsFor, scriptletsForFrame,
  LISTS, AUTH_HOSTS, AUTH_SITES, COSMETIC_WORLD,
  // tests: list URLs on a local server (also turns the schedule on in a test run), a fake clock, the hourly check now
  _setListUrls(map) { S.listUrls = map && typeof map === 'object' ? { ...map } : null; if (!S.listUrls && S.isTest) unschedule(); schedule(); },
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
    lists: [{ id: 'epoch-domains', name: 'Epoch tracker list', rules: list.size }] }, 'no engine yet: the domain list');

  // §429: while AI is off, search page loads go to the engines' AI-free pages (blocking is off here, which changes nothing)
  const NOAI = [['https://www.google.com/search?q=cats', 'https://www.google.com/search?q=cats&udm=14'],
    ['https://www.google.co.uk/search?q=cats&hl=en', 'https://www.google.co.uk/search?q=cats&hl=en&udm=14'],
    ['https://google.ie/search?q=cats', 'https://google.ie/search?q=cats&udm=14'],
    ['https://www.google.com/search?q=cats&udm=50', 'https://www.google.com/search?q=cats&udm=14'],
    ['https://www.google.com/search?udm=50', 'https://www.google.com/search?udm=14'],
    ['https://duckduckgo.com/?q=cats&ia=web', 'https://noai.duckduckgo.com/?q=cats&ia=web'],
    ['https://search.brave.com/search?q=cats&source=web', 'https://noai.search.brave.com/search?q=cats&source=web'],
    ['https://www.bing.com/search?q=cats&form=QBLH', 'https://www.bing.com/search?q=cats+-ai&form=QBLH'],
    ['https://www.bing.com/copilotsearch?q=cats', 'https://www.bing.com/search?q=cats+-ai']];
  for (const [from, to] of NOAI) { assert.strictEqual(noAiSearch(from), to, from); assert.strictEqual(noAiSearch(to), null, `${to} stays`); }
  for (const u of ['https://www.google.com/search?q=cats&udm=2', 'https://www.google.com/search?q=cats&tbm=nws', 'https://www.google.com/search',
    'https://www.google.com/maps?q=cats', 'https://notgoogle.com/search?q=cats', 'https://google.evil.com/search?q=cats', 'https://duckduckgo.com/',
    'https://www.bing.com/search?q=cats+-AI', 'https://www.bing.com/images/search?q=cats', 'ftp://www.google.com/search?q=cats', 'not a url'])
    assert.strictEqual(noAiSearch(u), null, u);
  {
    let hook; attachSession({ webRequest: { onBeforeRequest: (_f, fn) => { hook = fn; } } }, null);
    const sb = require('./safe-browsing'), was = { aiOn: settings.aiOn, sb: sb.beforeRequest };
    const run = (url, resourceType = 'mainFrame') => new Promise(r => hook({ url, resourceType }, r));
    settings.aiOn = () => false; sb.beforeRequest = () => Promise.resolve(null);
    assert.deepStrictEqual(await run('https://duckduckgo.com/?q=cats'), { redirectURL: 'https://noai.duckduckgo.com/?q=cats' });
    assert.deepStrictEqual(await run('https://duckduckgo.com/?q=cats', 'xhr'), {}, 'page loads only');
    settings.aiOn = () => true;
    assert.deepStrictEqual(await run('https://duckduckgo.com/?q=cats'), {}, 'AI on: untouched');
    settings.aiOn = was.aiOn; sb.beforeRequest = was.sb;
  }

  // ---- pass D1 (25.8): the engine, on the fixture lists ----
  const FIX = path.join(__dirname, 'adblock-lists', 'fixture'), CFG = { enabled: true, exceptions: [] };
  const fixLists = () => [{ id: 'easylist', file: path.join(FIX, 'easylist.txt') }, { id: 'easyprivacy', file: path.join(FIX, 'easyprivacy.txt') }, domainsList()];
  const built = W.build(fixLists()), eng = W.lib().FiltersEngine.deserialize(built.bytes);
  const v = (u, t = 'https://news.example.org/a', type = 'script', c = CFG, e = eng) => verdict(u, t, type, c, list, e);
  { // §450: a rule whose last option is itself a regex; read whole, its `|de|` blocked every address with "de" in it
    const rule = String.raw`/^https:\/\/[0-9a-z]{6,12}\.(?:com|de|in)(?:\/[a-z]{2,10}){1,3}(?:\?id=\d+)?$/$script,xhr,3p,match-case,from=~edu|~gov,to=com|de|in,ipaddress=/^64\.120\.116\.15[34]$/`;
    const text = [rule, '||ads.example^', String.raw`/^https:\/\/spot\.test\/\d+$/$script`, String.raw`/^https:\/\/end\.test\/\d+$/`].join('\n');
    const r = W.build([{ id: 'ublock-filters', text }]), e = W.lib().FiltersEngine.deserialize(r.bytes);
    assert.strictEqual(r.rules['ublock-filters'], 3, 'that rule alone is dropped');
    for (const [u, t] of [['https://duckduckgo.com/dist/index.js', 'https://duckduckgo.com/'], ['https://x.clients6.google.com/$rpc/x/ListModels', 'https://aistudio.google.com/']])
      assert.strictEqual(v(u, t, 'xhr', CFG, e), null, u);
    for (const u of ['https://ads.example/x.js', 'https://spot.test/42', 'https://end.test/42']) assert.deepStrictEqual(v(u, undefined, 'script', CFG, e), CANCEL, u);
    assert.throws(() => W.build([{ id: 'easylist', text: '/de|xyz/' }]), /ordinary addresses/, 'the next such rule: the lists are refused');
  }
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
  assert.strictEqual(v('https://removeparam.test/a?utm_source=x', undefined, 'xhr'), null, '$removeparam never blocks');
  // §188: page loads lose the parameters the lists name, nothing else, and not where blocking is off
  assert.strictEqual(cleanUrl('https://removeparam.test/a?utm_source=x&id=7', CFG, eng), 'https://removeparam.test/a?id=7');
  assert.strictEqual(cleanUrl('https://removeparam.test/a?utm_source=x', CFG, eng), 'https://removeparam.test/a');
  assert.strictEqual(cleanUrl('https://removeparam.test/a?id=7', CFG, eng), null, 'nothing to strip');
  assert.strictEqual(cleanUrl('https://removeparam.test/a?utm_source=x', { enabled: true, exceptions: ['removeparam.test'] }, eng), null, 'a site turned off');
  assert.strictEqual(cleanUrl('https://removeparam.test/a?utm_source=x', { enabled: false, exceptions: [] }, eng), null);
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
  assert.strictEqual(built.rules['epoch-domains'], list.size);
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
  // 5. scriptlets (33): Epoch's own, per site, never generic, trusted ones only from uBlock's lists, `#@#+js` exceptions by alias
  const tr = new Set();
  assert.deepStrictEqual(scriptletsFor('https://fixture.test/a', eng, tr), { host: 'fixture.test', calls: [['set-constant', ['x', '1']]] }, 'per site; the generic nostif is gone');
  assert.strictEqual(scriptletsFor('https://news.example.org/', eng, tr), null, 'none for a site no rule names');
  assert.deepStrictEqual(scriptletsFor('https://www.youtube.com/watch?v=x', eng, tr), { host: 'www.youtube.com', calls: [['media-ad-skip', []]] }, "YouTube gets Epoch's own ad skipper whatever the lists hold (167)");
  assert.strictEqual(scriptletsFor('https://youtube.com.evil.test/', eng, tr), null);
  const sxBuilt = W.build([
    { id: 'easylist', text: 'a.test##+js(rpnt, script, x, y)\na.test##+js(set, el, true)\na.test##+js(trusted-set, z, 1)' },
    { id: 'ublock-filters', text: 'a.test##+js(rpnt, script, u, v)\nb.test##+js(aopr, foo)\nb.test#@#+js(abort-on-property-read, foo)\nc.test##+js(nostif, ad)\nc.test#@#+js()\nexample.*##+js(set, ent, 1)\n~d.test##+js(set, neg, 1)' }]);
  const sx = W.lib().FiltersEngine.deserialize(sxBuilt.bytes), sxT = new Set(sxBuilt.trusted);
  const has = (r, name, args) => !!r && r.calls.some(([n, a]) => n === name && (!args || JSON.stringify(a) === JSON.stringify(args)));
  const sA = scriptletsFor('https://a.test/', sx, sxT);
  assert.ok(has(sA, 'set-constant', ['el', 'true']) && has(sA, 'replace-node-text', ['script', 'u', 'v']) && !has(sA, 'replace-node-text', ['script', 'x', 'y']) && sA.calls.length === 2, JSON.stringify(sA));
  assert.strictEqual(scriptletsFor('https://b.test/', sx, sxT), null, 'an exception by the full name cancels the alias');
  assert.strictEqual(scriptletsFor('https://c.test/', sx, sxT), null, '#@#+js() turns them all off on its site');
  assert.ok(has(scriptletsFor('https://www.example.co.uk/', sx, sxT), 'set-constant', ['ent', '1']), 'an entity rule');
  assert.strictEqual(scriptletsFor('https://e.test/', sx, sxT), null, 'a negation-only (generic) rule is dropped');
  assert.strictEqual(scriptletsFor('https://a.test/', null), null);
  assert.ok(sxBuilt.trusted.length === 1 && !has(scriptletsFor('https://a.test/', sx, new Set()), 'replace-node-text'), 'a trusted rule the build did not see in uBlock\'s lists is refused');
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-blocker-'));
  Object.assign(S, { root: tmp, shippedDir: FIX, engine: null, meta: null, isTest: true, list });
  const bin = path.join(tmp, 'Shared', 'adblock', 'engine.bin'), lj = path.join(tmp, 'Shared', 'adblock', 'lists.json');
  const shippedAt = Date.parse('2026-10-01T00:00:00.000Z');
  await load();
  assert.strictEqual(S.source, 'shipped');
  assert.strictEqual(fs.statSync(bin).mode & 0o777, 0o600); assert.strictEqual(fs.statSync(lj).mode & 0o777, 0o600);
  const meta0 = JSON.parse(fs.readFileSync(lj, 'utf8'));
  assert.deepStrictEqual([meta0.v, meta0.engineVersion, meta0.fetchedAt, Object.keys(meta0.lists)], [1, W.engineKey(), shippedAt, ['easylist', 'easyprivacy', 'epoch-domains']]);
  assert.strictEqual(meta0.lists.easylist.rules, built.rules.easylist);
  const st = status();
  assert.deepStrictEqual([st.ok, st.source, st.updatedAt, st.lists.map(l => l.name), st.rules],
    [true, 'shipped', shippedAt, ['EasyList', 'EasyPrivacy', 'Epoch tracker list'], built.rules.easylist + built.rules.easyprivacy + list.size]);
  assert.strictEqual(nameOf('dot-domains'), 'Epoch tracker list');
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

  // ---- the daily update, with a fake clock, against a local server only ----
  const hits = [];
  let mode = 'ok';
  const srv = http.createServer((req, res) => {
    hits.push({ url: req.url, inm: req.headers['if-none-match'] || null });
    const file = { '/easylist.txt': 'easylist.txt', '/more.txt': 'more.txt', '/easyprivacy.txt': 'easyprivacy.txt' }[req.url];
    if (mode === 'fail') { res.writeHead(500); return res.end(); }
    if (req.url === '/html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html>\n' + '<p>x</p>\n'.repeat(200)); }
    if (req.url === '/few') { res.writeHead(200); return res.end('[Adblock Plus 2.0]\n||a.test^\n'); }
    if (req.url === '/broad') { res.writeHead(200); return res.end('[Adblock Plus 2.0]\n' + '||a.test^\n'.repeat(100) + '/de|xyz/\n'); }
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
    stored = { enabled: true, exceptions: [] }; cfgs.clear();
    let now = shippedAt + 12 * HOUR;
    module.exports._setNow(() => now);
    assert.deepStrictEqual(await h['blocker:update']({}), { ok: false, error: 'api', message: 'filter list updates are off in test runs' });
    assert.strictEqual(await check(), null, 'no schedule in a test run without list URLs');
    module.exports._setListUrls({ easylist: `${base}/easylist.txt`, easyprivacy: `${base}/easyprivacy.txt` });
    assert.ok(S.timer, 'list URLs turn the hourly check on');
    assert.strictEqual(nextCheck(), shippedAt + DAY);
    assert.strictEqual(await check(), null); assert.strictEqual(hits.length, 0, 'a list under a day old is not fetched');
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
    assert.strictEqual(nextCheck(), now + DAY);
    module.exports._setListUrls({ easylist: `${base}/easylist.txt`, 'easylist-chat': `${base}/easyprivacy.txt` });
    assert.strictEqual((await update()).ok, true, 'daily refresh accepts an annoyance component from the fixture server');
    assert.ok(S.annoyanceEngine && S.meta.lists['easylist-chat'].rules > 0);
    S.annoyanceEngine = null;
    await load();
    assert.ok(S.source === 'cache' && S.annoyanceEngine, 'cached annoyance rules reload with the base rules');
    module.exports._setListUrls({ easylist: `${base}/easylist.txt`, easyprivacy: `${base}/easyprivacy.txt` });
    assert.strictEqual((await update()).ok, true);
    // a week on: easyprivacy answers 304, easylist changed, so easyprivacy is fetched again in full for the rebuild
    hits.length = 0; now += 8 * 24 * HOUR;
    assert.strictEqual((await check()).ok, true);
    assert.deepStrictEqual(hits.filter(x => x.url === '/easyprivacy.txt').map(x => x.inm), ['"p1"', null]);
    // only unchanged lists: the engine stays, the day starts again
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
    // a page that is not a filter list, too few filters, a redirect off the list's host, a rule that blocks ordinary
    // addresses (450): refused, engine kept
    for (const p of ['/html', '/few', '/away', '/missing', '/broad']) {
      const keep = S.engine;
      module.exports._setListUrls({ easylist: base + p });
      assert.strictEqual((await update()).error, 'api', p);
      assert.strictEqual(S.engine, keep, p);
    }
    process.stderr.write = err;
    stored = { enabled: false, exceptions: [] }; cfgs.clear();
    schedule();
    assert.ok(!S.timer && !S.firstTimer && nextCheck() === null, 'blocking off stops scheduled timers');
    hits.length = 0; now += 8 * 24 * HOUR;
    assert.strictEqual(await check(), null, 'blocking off skips scheduled check');
    assert.strictEqual(hits.length, 0);
    stored = { enabled: true, exceptions: [] }; cfgs.clear();
    module.exports._setListUrls(null);
    assert.ok(!S.timer && !S.firstTimer, 'no list URLs: the test schedule stops');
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
  // scriptlets for a frame (the preload's sync IPC): only for a watched tab, from main's own facts, per frame host
  stored = { enabled: true, exceptions: [] }; cfgs.clear();
  const sTab = Object.assign(fakeTab('https://fixture.test/a'), { id: 41 }), stranger = Object.assign(fakeTab('https://fixture.test/a'), { id: 42 });
  const frame = (url, top) => ({ url, top: top ? { url: top } : null });
  const want = { host: 'fixture.test', calls: [['set-constant', ['x', '1']]] };
  assert.strictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/a')), null, 'not a watched tab (a ghost): none');
  watch(null, 4, sTab);
  sTab.emit('did-start-navigation', { url: 'https://fixture.test/a', isMainFrame: true, isSameDocument: false });
  assert.ok(byHost.get(S.engine)?.has('fixture.test'), 'the answer is ready as the navigation starts');
  // §268: navigation also warms the annoyance engine cache when annoyances apply, and skips it when off
  const annEng = W.lib().FiltersEngine.deserialize(W.build([{ id: 'easylist-newsletters', text: 'warm.test##+js(set-cookie, seen, 1)' }]).bytes);
  S.annoyanceEngine = annEng;
  stored = { enabled: true, annoyances: false, exceptions: [] }; cfgs.clear();
  sTab.emit('did-start-navigation', { url: 'https://warm.test/a', isMainFrame: true, isSameDocument: false });
  assert.ok(!byHost.get(annEng)?.has('warm.test'), 'annoyances off does not warm the clutter cache');
  stored = { enabled: true, annoyances: true, exceptions: [] }; cfgs.clear();
  sTab.emit('did-start-navigation', { url: 'https://warm.test/a', isMainFrame: true, isSameDocument: false });
  assert.ok(byHost.get(annEng)?.has('warm.test'), 'annoyances on warms the clutter cache at navigation start');
  S.annoyanceEngine = null;
  stored = { enabled: true, exceptions: [] }; cfgs.clear();
  assert.deepStrictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/a')), want, 'the top document');
  assert.deepStrictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/player', 'https://news.example.org/')), want, 'a frame on a listed host, inside any page');
  assert.strictEqual(scriptletsForFrame(sTab, frame('https://news.example.org/', 'https://fixture.test/a')), null, 'a frame gets its own host\'s, not the page\'s');
  assert.strictEqual(scriptletsForFrame(stranger, frame('https://fixture.test/a')), null, 'another webContents (never watched): none');
  for (const [u, top, why] of [['https://fixture.test/a', 'https://accounts.google.com/x', 'a sign-in page'], ['https://challenges.cloudflare.com/x', 'https://fixture.test/', 'a captcha frame'],
    ['https://fixture.test/x', 'https://optout.test/', 'a page a list allows whole'], ['epoch://settings', null, 'Epoch\'s page'], ['chrome-extension://abc/x.html', 'https://fixture.test/', 'an extension frame'],
    ['https://fixture.test/x', 'file:///x', 'under a file page']])
    assert.strictEqual(scriptletsForFrame(sTab, frame(u, top)), null, why);
  assert.strictEqual(scriptletsForFrame(sTab, null), null, 'no frame (gone)');
  stored = { enabled: true, exceptions: ['example.org'] }; cfgs.clear();
  assert.strictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/player', 'https://news.example.org/')), null, 'the page\'s site switched off: its frames too');
  stored = { enabled: false, exceptions: [] }; cfgs.clear();
  assert.strictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/a')), null, 'blocking off');
  stored = { enabled: true, exceptions: [] }; cfgs.clear();
  const realOwner = require('./ghost').ownerOf; require('./ghost').ownerOf = wc => (wc === sTab ? { owner: 'agent' } : null);
  assert.strictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/a')), null, 'a ghost working for the agent: none');
  require('./ghost').ownerOf = realOwner;
  // the disposer (tabs.detach, a page handed back to a ghost): every listener off, no more scriptlets, watchable again
  const off = watch(null, 4, sTab);
  assert.strictEqual(watch(null, 4, sTab), off, 'watched once: the same disposer');
  off();
  assert.ok(['dom-ready', 'did-navigate', 'did-start-navigation', 'did-redirect-navigation', 'did-stop-loading', 'destroyed'].every(e => sTab.listenerCount(e) === 0), 'disposed: no listeners');
  assert.strictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/a')), null, 'handed back: none');
  assert.notStrictEqual(watch(null, 4, sTab), off, 'surfaced again: watched afresh');
  assert.deepStrictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/a')), want);
  S.engine = W.lib().FiltersEngine.deserialize(built.bytes);
  assert.deepStrictEqual(scriptletsForFrame(sTab, frame('https://fixture.test/a')), want, 'a new engine empties the cache and answers again');
  assert.ok(byHost.get(S.engine)?.size === 1);
  S.engine = eng;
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
    if (!s.fix) assert.ok(LISTS.find(l => l.id === s.id).url === s.url && (s.id === 'peter-lowe' || /licen[cs]e/i.test(t.slice(0, 2000))), `${s.id}: official URL, license in the header`);
  }
  const t0 = Date.now(), real = W.build([...sh.src.map(s => ({ id: s.id, file: path.join(S.shippedDir, `${s.id}.txt`) })), domainsList()]);
  const ms = Date.now() - t0, re = W.lib().FiltersEngine.deserialize(real.bytes);
  const rv = (u, t = 'https://news.example.org/a', type = 'script') => verdict(u, t, type, CFG, list, re);
  assert.strictEqual(cleanUrl('https://shop.example/item?id=4&gclid=abc&fbclid=def', CFG, re), 'https://shop.example/item?id=4', '§188: the shipped lists strip gclid and fbclid');
  assert.strictEqual(cleanUrl('https://www.reddit.com/r/x?ref=a&ref_source=b&id=1', CFG, re), 'https://www.reddit.com/r/x?id=1', '§188: several rules for one site all apply');
  for (const [u, t] of [['https://www.google-analytics.com/analytics.js'], ['https://securepubads.g.doubleclick.net/tag/js/gpt.js'],
    ['https://connect.facebook.net/en_US/fbevents.js'], ['https://static.hotjar.com/c/hotjar-1.js'],
    ['http://www.quantserve.com:8080/collect.js', 'http://127.0.0.1:8080/track']]) assert.ok(rv(u, t), `blocked: ${u}`);
  for (const [u, t, type] of [['https://fonts.googleapis.com/css2?family=Geist', undefined, 'stylesheet'], ['https://cdnjs.cloudflare.com/ajax/libs/x/1/x.min.js'],
    ['https://connect.facebook.net/en_US/sdk.js'], ['https://accounts.google.com/gsi/client'], ['https://www.google.com/recaptcha/api.js'],
    ['https://js.stripe.com/v3/'], ['https://challenges.cloudflare.com/turnstile/v0/api.js'], ['http://127.0.0.1:8080/local.js', 'http://127.0.0.1:8080/track'],
    ['http://www.sitescout.com:8080/collect.js?self', 'http://www.sitescout.com:8080/self'], ['https://www.youtube.com/watch?v=x', undefined, 'mainFrame']])
    assert.strictEqual(rv(u, t, type), null, `allowed: ${u}`);
  assert.ok(rv('http://www.quantserve.com:8080/collect.js?self', 'http://www.quantserve.com:8080/self'), "Peter Lowe's list also blocks quantserve.com");
  assert.ok(rv('https://flow.1passwordservices.com/api/v1/event', 'https://my.1password.com/', 'xhr'), 'shipped telemetry rule still blocks 1Password events');
  // Password-manager crypto/storage and sync endpoints must survive the shipped engine, including generic rules.
  for (const host of ['my.1password.com', 'cache.agilebits.com', 'files.1passwordusercontent.com', 'sync.b5local.com']) {
    const top = 'https://my.1password.com/';
    for (const [scheme, path, type] of [['https', '/worker.js', 'script'], ['https', '/crypto.wasm', 'other'],
      ['https', '/api/v1/vaults', 'xhr'], ['wss', '/sync', 'webSocket']]) {
      assert.equal(rv(`${scheme}://${host}${path}`, top, type), null, `password-manager request: ${host}${path}`);
    }
    assert.equal(scriptletsFor('https://' + host + '/', re, new Set(real.trusted)), null, `password-manager scriptlets: ${host}`);
  }
  const base0 = hidingSelectors(cos(re, 'news.example.org', ['adsbygoogle', 'ad-box', 'banner-ad'], { getInjectionRules: false, getExtendedRules: false }).styles);
  assert.ok(base0.length > 50 && base0.every(s => !/[{}@]|url\(/.test(s)));
  assert.ok(Object.values(real.rules).every(x => x > 0), JSON.stringify(real.rules));

  // ---- Part 1: uBlock badware top-level hits, exceptions, worker cache & Peter Lowe ----
  {
    const bwFile = path.join(S.shippedDir, 'ublock-badware.txt');
    const bwOnly = W.lib().FiltersEngine.deserialize(W.build([{ id: 'ublock-badware', file: bwFile }]).bytes);
    assert.deepStrictEqual(badwareHit('https://vlc.de/', null, null, { badwareEngine: bwOnly, engine: re, cfg: CFG }),
      { host: 'vlc.de', list: 'uBlock badware risks' });
    assert.deepStrictEqual(badwareHit('https://flexytalk.net/', null, null, { badwareEngine: bwOnly, engine: re, cfg: CFG }),
      { host: 'flexytalk.net', list: 'uBlock badware risks' });
    assert.strictEqual(badwareHit('https://www.google.com/', null, null, { badwareEngine: bwOnly, engine: re, cfg: CFG }), null);
    assert.strictEqual(badwareHit('https://example.com/', null, null, { badwareEngine: bwOnly, engine: re, cfg: CFG }), null);
    assert.strictEqual(badwareHit('https://vlc.de/', null, null, { badwareEngine: bwOnly, engine: re, cfg: { enabled: false, exceptions: [] } }), null);
    assert.strictEqual(badwareHit('https://vlc.de/', null, null, { badwareEngine: bwOnly, engine: re, cfg: { enabled: true, exceptions: ['vlc.de'] } }), null);

    const bwRules = '[Adblock Plus 2.0]\n||risk.test^$doc\n||plainrisk.test^\n@@||risk.test/safe$doc\n||subonly.test/evil.js$script\n||redir.test^$doc,redirect=noop.js\n';
    const crossRules = '[Adblock Plus 2.0]\n@@||plainrisk.test/unbroken$doc\n';
    const synthBw = W.lib().FiltersEngine.deserialize(W.build([{ id: 'ublock-badware', text: bwRules }]).bytes);
    const synthFull = W.lib().FiltersEngine.deserialize(W.build([{ id: 'ublock-badware', text: bwRules }, { id: 'ublock-unbreak', text: crossRules }]).bytes);
    assert.deepStrictEqual(badwareHit('https://risk.test/x', null, null, { badwareEngine: synthBw, engine: synthFull, cfg: CFG }), { host: 'risk.test', list: 'uBlock badware risks' });
    assert.ok(badwareHit('https://risk.test/cdn-cgi/challenge-platform/x', null, null, { badwareEngine: synthBw, engine: synthFull, cfg: CFG }), '§457: a path of its own choice clears no site');
    assert.strictEqual(badwareHit('https://risk.test/safe', null, null, { badwareEngine: synthBw, engine: synthFull, cfg: CFG }), null, 'exception inside ublock-badware wins');
    assert.strictEqual(badwareHit('https://plainrisk.test/unbroken', null, null, { badwareEngine: synthBw, engine: synthFull, cfg: CFG }), null, 'cross-list @@ exception wins');
    assert.strictEqual(badwareHit('https://subonly.test/evil.js', null, null, { badwareEngine: synthBw, engine: synthFull, cfg: CFG }), null, '$script rule does not warn on mainFrame');
    assert.deepStrictEqual(verdict('https://subonly.test/evil.js', top, 'script', CFG, list, synthFull), CANCEL, '$script rule still blocks subresources');
    assert.strictEqual(badwareHit('https://redir.test/', null, null, { badwareEngine: synthBw, engine: synthFull, cfg: CFG }), null, '$redirect-only rule does not warn');

    // Cache persistence for badware.bin
    const bwTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-bw-cache-'));
    const bwFix = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-bw-ship-'));
    try {
      const filler = Array.from({ length: 105 }, (_, i) => `||bw-${i}.test^$doc`).join('\n');
      const bwTxt = `[Adblock Plus 2.0]\n||bad-shipped.test^$doc\n${filler}\n`;
      const plTxt = `[Adblock Plus 2.0]\n||pl-shipped.test^\n${filler.replace(/\$doc/g, '')}\n`;
      fs.writeFileSync(path.join(bwFix, 'ublock-badware.txt'), bwTxt);
      fs.writeFileSync(path.join(bwFix, 'peter-lowe.txt'), plTxt);
      fs.writeFileSync(path.join(bwFix, 'SOURCES.json'), JSON.stringify([
        { id: 'ublock-badware', name: 'uBlock badware risks', url: 'https://ublockorigin.github.io/uAssets/filters/badware.txt', fetchedAt: '2026-10-01T00:00:00.000Z', sha256: sha256(bwTxt), bytes: Buffer.byteLength(bwTxt) },
        { id: 'peter-lowe', name: "Peter Lowe's list", url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext', fetchedAt: '2026-10-01T00:00:00.000Z', sha256: sha256(plTxt), bytes: Buffer.byteLength(plTxt) }
      ]));
      const prevRoot = S.root, prevShip = S.shippedDir, prevEng = S.engine, prevBw = S.badwareEngine, prevMeta = S.meta;
      Object.assign(S, { root: bwTmp, shippedDir: bwFix, engine: null, badwareEngine: null, meta: null });
      await load();
      assert.strictEqual(S.source, 'shipped');
      assert.ok(S.badwareEngine && fs.existsSync(path.join(bwTmp, 'Shared', 'adblock', 'badware.bin')));
      assert.deepStrictEqual(badwareHit('https://bad-shipped.test/', null, null, { cfg: CFG }), { host: 'bad-shipped.test', list: 'uBlock badware risks' });
      assert.deepStrictEqual(verdict('https://pl-shipped.test/ad.js', top, 'script', CFG), CANCEL);
      S.engine = null; S.badwareEngine = null; await load();
      assert.strictEqual(S.source, 'cache');
      assert.ok(S.badwareEngine && badwareHit('https://bad-shipped.test/', null, null, { cfg: CFG }));
      fs.writeFileSync(path.join(bwTmp, 'Shared', 'adblock', 'badware.bin'), 'corrupt');
      S.engine = null; S.badwareEngine = null; await load();
      assert.strictEqual(S.source, 'shipped', 'damaged badware.bin rebuilds from shipped');
      Object.assign(S, { root: prevRoot, shippedDir: prevShip, engine: prevEng, badwareEngine: prevBw, meta: prevMeta });
    } finally {
      fs.rmSync(bwTmp, { recursive: true, force: true });
      fs.rmSync(bwFix, { recursive: true, force: true });
    }
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`blocker self-check ok (${list.size} domains; shipped lists: ${Object.values(real.rules).reduce((a, x) => a + x, 0)} rules, built in ${ms} ms)`);
})().catch(e => { console.error(e); process.exit(1); });
