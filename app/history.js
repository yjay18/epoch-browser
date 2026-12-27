// Browsing history (per profile) and the address bar's suggestions. No Electron at the top level.
// Area: tabs-navigation. Contract: ARCHITECTURE.md 14.3, 17.9 and 23. File: <profile>/history.json.
const path = require('node:path');
const store = require('./store');
const profiles = require('./profiles');

const MAX_ENTRIES = 50000;
const MAX_FILE = 64 * 1024 * 1024; // whole-file parse budget. Larger saves use the bounded v1 list reader.
const MAX_URL = 2048;
const MAX_TITLE = 300;
const SAVE_DELAY_MS = 2000;
const RETRY_MS = [1000, 4000, 16000, 60000];

// Frecency: every visit adds its weight, and the sum halves each month (one decayed number per page, no visit log).
const DAY = 86400000;
const HALF_LIFE = 30 * DAY;
const TYPED = 4, LINK = 1, BOOKMARKED = 4; // a visit typed or picked in the bar, a link click, a bookmark
const F_CAP = 1 / (1 - 2 ** (-DAY / HALF_LIFE)); // about 44: daily visits level off here, so a bare count never exceeds it
const TYPED_WINDOW = 30000; // a bar navigation's page has this long to commit
const ROWS = 8, PER_HOST = 3, KEEP = 64;
const decay = (f, ms) => f * 2 ** (-Math.max(0, ms) / HALF_LIFE);
const round = f => Math.round(f * 1000) / 1000;
const estimate = count => Math.min(count, F_CAP); // a visit count without its times (older files, imports)

// An API key typed or pasted as text (sk-ant-, sk-proj-, sk-or-v1-, gsk_, xai-, AIza…, pplx-, fw_, hf_). main.js guards
// IPC text with it, and history never keeps a URL that holds one (a key typed into the address bar became a search).
const KEYISH = /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:gsk|fw|hf)_[A-Za-z0-9]{20,}|(?:xai|pplx)-[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,})/;
const keyIn = url => { try { return KEYISH.test(decodeURIComponent(url)); } catch { return KEYISH.test(url); } };
const keyOf = (_space, url) => url;
const parse = s => { try { return new URL(s); } catch { return null; } };
const isSpaceName = s => typeof s === 'string' && s.length > 0 && s.length <= 64;
const noScheme = u => u.replace(/^https?:\/\//i, '');
const noWww = h => h.replace(/^www\./i, '');

/** http(s) URL without its #hash, at most MAX_URL chars, else null. */
function clean(url) {
  const u = typeof url === 'string' && url.length <= MAX_URL ? parse(url) : null;
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
  u.hash = '';
  return u.href.length <= MAX_URL ? u.href : null;
}
/** A real page title, or '' when it is missing or just Chromium's fallback (the URL itself). */
function realTitle(title, url) {
  const t = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '';
  return t === url || t === url.replace(/^https?:\/\//, '') || t === url.replace(/^https?:\/\//, '').replace(/\/$/, '') ? '' : t;
}
const hostOf = url => parse(url).host;

// ---- matching (pure) ----
// The in-memory index: per page or bookmark object, its lower-case haystack "url-without-scheme title [folder]".
// No space in a URL, so a one-word prefix test on the haystack is a URL prefix test.
// It also keeps the host (with port) and whether the URL is a site's home page: 50 000 URL parses take longer than a frame.
const IDX = Symbol('index'); // a symbol key: JSON.stringify and IPC cloning skip it, and it reads faster than a WeakMap
function indexOf(o) {
  let x = o[IDX];
  if (!x || x.url !== o.url || x.title !== o.title || x.folder !== o.folder) {
    const bare = noScheme(o.url).toLowerCase(), end = bare.search(/[/?#]|$/);
    const hay = bare + ' ' + String(o.title).toLowerCase() + (o.folder ? ' ' + String(o.folder).toLowerCase() : '');
    x = o[IDX] = { url: o.url, title: o.title, folder: o.folder, hay, host: bare.slice(0, end), home: bare.length === end + 1 && bare[end] === '/' };
  }
  return x;
}
const hayOf = o => indexOf(o).hay;
const WORDCH = /[\p{L}\p{N}]/u;
function wordBefore(hay, i) {
  const c = hay.charCodeAt(i-1);
  return c < 128 ? (c >= 48 && c <= 57) || ((c|32) >= 97 && (c|32) <= 122) : WORDCH.test(hay[i-1]);
}
/** The query: lower-case words; lead = the one word without scheme or www. (null for several words). */
function queryOf(text) {
  const words = String(text).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const lead = words.length === 1 ? noWww(noScheme(words[0])) || null : null;
  return { words, lead };
}
/** 3 = the host (with or without www.) or the URL starts with the text; 2 = every word starts a word; 1 = every word is in it; 0 = no match. */
function tierOf(hay, { words, lead }) {
  if (lead && (hay.startsWith(lead) || (hay.startsWith('www.') && hay.startsWith(lead, 4)))) return 3;
  let tier = 2;
  for (const w of words) {
    let i = hay.indexOf(w);
    if (i < 0) return 0;
    while (i > 0 && wordBefore(hay,i)) i = hay.indexOf(w, i + 1);
    if (i < 0) tier = 1;
  }
  return words.length ? tier : 0;
}
const byUrl = (a, b) => a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
const recent = (a, b) => b.last - a.last || byUrl(a, b);
const frecent = (a, b) => b.fr - a.fr || recent(a, b);
const better = (a, b) => b.tier - a.tier || frecent(a, b); // < 0: a ranks first
const siteOrder = (a, b) => b.score - a.score || recent(a, b);
/** Keep the best `n` of a stream, best first (no full sort of 50 000 matches). */
function keep(top, item, n, order = better) {
  if (top.length === n && order(item, top[n - 1]) >= 0) return;
  let i = top.length;
  while (i > 0 && order(item, top[i - 1]) < 0) i--;
  top.splice(i, 0, item);
  if (top.length > n) top.pop();
}
/** The text a page completes the typed word to: its URL as typed (with or without scheme or www.), case kept. */
function formFor(url, typed, hostOnly) {
  const u = parse(url), full = hostOnly ? u.protocol + '//' + u.host : url.replace(/^([^:]+:\/\/[^/?#]+)\/$/, '$1');
  for (const f of [full, noScheme(full), noWww(noScheme(full))]) if (f.toLowerCase().startsWith(typed)) return f;
  return null;
}

/**
 * One profile's history (17.2): <c.userData>/history.json, or memory only without a folder. c.clock: () => ms (tests).
 * @typedef {{url:string, title:string, last:number, count:number, space:string}} Entry  (space: last visited space id)
 */
function create(c = {}) {
  const P = c.profile || null;
  const clock = typeof c.clock === 'function' ? c.clock : Date.now; // the self-check freezes time: frecency decays by the millisecond
  const file = c.userData ? path.join(c.userData, 'history.json') : null;
  /** @type {Map<string, Entry>} url -> entry; Map order = least recent first */
  const entries = new Map();
  const lastByTab = new Map(); // tabId -> last recorded URL (no hash), for in-page visits
  const typedTabs = new Map(); // tabId -> when the bar sent it somewhere (markTyped)
  let timer = null, index = null, revision = 0, retries = 0;
  let dirty = false, writing = false, warned = false, disposed = false;
  const encode = rows => JSON.stringify({ v: 1, entries: rows });

  function warnOnce() {
    if (warned || disposed || !P || P.incognito) return;
    warned = true;
    c.notify?.({ title: 'Epoch · History', body: 'Recent visits could not be saved. Check free space and folder access.' });
  }
  function saved() {
    clearTimeout(timer); timer = null;
    revision++; dirty = writing = warned = false; retries = 0;
  }
  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const current = revision;
      writing = true;
      store.writeSoon(file, encode([...entries.values()]), ok => {
        if (disposed || current !== revision) return;
        writing = false;
        if (ok) { saved(); return; }
        // A retry always serializes the live entries. Keep the final dirty
        // state for close even if all timed attempts failed.
        if (retries || store.readJson.protected(file)) warnOnce();
        if (retries < RETRY_MS.length && !store.readJson.protected(file)) schedule(RETRY_MS[retries++]);
      });
    }, delay);
    timer.unref?.();
  }
  function save() {
    index = null;
    if (!file || disposed) return;
    revision++; dirty = true; writing = false;
    schedule(SAVE_DELAY_MS);
  }
  function commit(rows) {
    if (!file) return true;
    try {
      if (store.writePrivate(file, encode(rows)) === false) return false;
      saved();
      return true;
    } catch (e) {
      process.stderr.write(`history not saved: ${e.code || 'error'}\n`);
      return false;
    }
  }

  /** Load <dir>/history.json (bad entries dropped; an unreadable file is moved aside by store.readJson). */
  function load() {
    entries.clear();
    if (!file) return;
    const data = require('./data-format').readList(file,'entries',MAX_ENTRIES,MAX_FILE);
    if (!require('./data-format').readable(file,data)) return;
    const list = data && data.v === 1 && Array.isArray(data.entries) ? data.entries : [];
    const good = [];
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const url = clean(e.url);
      if (!url || url !== e.url || !isSpaceName(e.space) || typeof e.title !== 'string'
        || !Number.isFinite(e.last) || e.last < 0 || !Number.isInteger(e.count) || e.count < 1) continue;
      const f = Number.isFinite(e.f) && e.f >= 0 ? Math.min(e.f, 1e6) : estimate(e.count); // files before frecency: from the count
      good.push({ url, title: e.title.slice(0, MAX_TITLE) || hostOf(url), last: e.last, count: e.count, space: e.space, f });
    }
    good.sort((a, b) => a.last - b.last);
    for (const e of require('./space-merge').mergeHistory(good).slice(-MAX_ENTRIES)) { entries.set(keyOf(e.space, e.url), e); hayOf(e); }
  }

  /** The bar is about to navigate this tab (nav:go): its next page counts as typed. */
  function markTyped(tabId) { typedTabs.set(tabId, clock()); }

  /** A main-frame visit (tabs.js onVisit). Only http(s) URLs are kept; an in-page visit counts only when the URL (no hash) changed. */
  function add({ tabId, space, url, title: t, inPage } = {}) {
    const at = inPage ? undefined : typedTabs.get(tabId);
    if (!inPage) typedTabs.delete(tabId);
    const u = clean(url);
    if (!u || !isSpaceName(space) || keyIn(u)) { lastByTab.delete(tabId); return; }
    if (inPage && lastByTab.get(tabId) === u) return;
    lastByTab.set(tabId, u);
    const k = keyOf(space, u), e = entries.get(k) || { url: u, title: '', last: 0, count: 0, space, f: 0 };
    const now = clock();
    entries.delete(k); // re-insert: the Map stays ordered least recent first
    e.f = round(decay(e.f, now - e.last) + (at !== undefined && now - at < TYPED_WINDOW ? TYPED : LINK));
    e.count++;
    e.space = space; // metadata only: lookups and clearing cover the profile
    e.last = now;
    e.title = realTitle(t, u) || e.title || hostOf(u);
    entries.set(k, e);
    if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
    save();
  }

  /**
   * Import visits from another browser: their own last-visit time and count (as link visits). A page already in Epoch's
   * history keeps the larger count, the later time and the larger frecency (importing twice changes nothing).
   * @returns {{added:number, merged:number, skipped:number}}
   */
  function importMany(list, space, { reportChanges = false } = {}) {
    const added = [], merged = []; let skipped = 0;
    if (!isSpaceName(space)) return { added: 0, merged: 0, skipped: Array.isArray(list) ? list.length : 0 };
    for (const h of Array.isArray(list) ? list : []) {
      const u = clean(h && h.url);
      if (!u || keyIn(u)) { skipped++; continue; }
      const last = Number.isFinite(h.last) && h.last > 0 ? Math.min(h.last, clock()) : clock();
      const count = Number.isInteger(h.count) && h.count > 0 ? Math.min(h.count, 1e6) : 1;
      const k = keyOf(space, u), e = entries.get(k);
      if (e) {
        const at = Math.max(e.last, last);
        const f = round(Math.max(decay(e.f, at - e.last), decay(estimate(count), at - last)));
        const title = e.title || realTitle(h.title, u) || hostOf(u), visits = Math.max(e.count, count);
        if (reportChanges && e.f === f && e.count === visits && e.last === at && e.title === title) { skipped++; continue; }
        e.f = f; e.count = visits; e.last = at; e.title = title; merged.push(k);
      } else { entries.set(k, { url: u, title: realTitle(h.title, u) || hostOf(u), last, count, space, f: round(estimate(count)) }); added.push(k); }
    }
    // keep the Map least recent first, at most MAX_ENTRIES
    const all = [...entries.values()].sort((a, b) => a.last - b.last).slice(-MAX_ENTRIES);
    entries.clear();
    for (const e of all) entries.set(keyOf(e.space, e.url), e);
    if (added.length || merged.length) save();
    const kept = keys => keys.filter(k => entries.has(k)).length, a = kept(added), m = kept(merged); // §457: a page the limit drops at once was not imported
    return { added: a, merged: m, skipped: skipped + added.length - a + merged.length - m };
  }

  /** A title for a visit already recorded (tabs.js onTitle). */
  function title({ space, url, title: t } = {}) {
    const u = clean(url), e = u && entries.get(keyOf(space, u)), real = e && realTitle(t, u);
    if (real && real !== e.title) { e.title = real; save(); }
  }

  /** The title kept for url in space ('' when none): a restored tab shows it before it loads (27.4). */
  function titleOf(space, url) { const u = clean(url), e = u && entries.get(keyOf(space, u)); return e ? e.title : ''; }

  /** Frecency now: the decayed visits, plus a bookmark's weight. */
  const frOf = (e, now, marked) => decay(e.f, now - e.last) + (marked ? BOOKMARKED : 0);

  // §363. Reuse a dense sequence of search strings and host membership across
  // keystrokes. Scores still use the current time. No cached queries, results,
  // bookmark titles or other spaces' choices. Writes invalidate this index.
  function barIndex() {
    if (index) return index;
    const rows = [];
    for (const e of entries.values()) {
      const x = indexOf(e);
      x.position = rows.length;
      rows.push({e,hay:x.hay,site:null});
    }
    return index = { rows, sites:null };
  }

  /**
   * One pass over the profile's pages and this space's bookmarks: the best KEEP matches (tier, then frecency) and the inline completion.
   * marks: the space's bookmarks [{url, title, at, folder?}]. @returns {{top: object[], complete: object|null}}
   */
  function rank(text, { space, marks = [], limit = KEEP } = {}) {
    const q = queryOf(text), now = clock(), top = [], other = new Map();
    const {rows} = barIndex();
    const matched = marks.length ? new Array(rows.length) : null;
    for (const b of marks) if (b && typeof b.url === 'string') {
      // Imported copies may have different names and folders. Keep the best match before deduplicating.
      const e = entries.get(b.url), i = e?.[IDX].position;
      const old = e ? matched[i] : other.get(b.url);
      if (old && tierOf(hayOf(b), q) < tierOf(hayOf(old), q)) continue;
      if (e) matched[i] = b; else other.set(b.url,b);
    }
    const typed = q.lead ? q.words[0] : null, hostOnly = typed !== null && !/[/?#]/.test(noScheme(typed));
    const hosts = new Map(); // completing a host: host -> {score, best, root, form}
    let page = null;         // completing a URL: the best page whose URL starts with the text
    const consider = (o, tier, fr, last, kind, title) => {
      const cutoff = top.length===limit && top[limit-1];
      if (tier!==3 && cutoff && (tier<cutoff.tier || (tier===cutoff.tier && fr<cutoff.fr))) return;
      const item = { url: o.url, title, kind, tier, fr, last, o };
      keep(top, item, limit);
      if (tier !== 3 || typed === null) return;
      if (!hostOnly) {
        const form = (!page || frecent(item, page) < 0) && formFor(o.url, typed, false);
        if (form) page = { ...item, form };
        return;
      }
      const { host, home } = indexOf(o), h = hosts.get(host) || { score: 0, last: 0, url: host, best: null, root: null, form: undefined };
      if (h.form === undefined) h.form = formFor(o.url, typed, true);
      if (!h.form) return hosts.set(host, h);
      h.score += fr; h.last = Math.max(h.last, last);
      if (!h.best || frecent(item, h.best) < 0) h.best = item;
      if (home) h.root = item;
      hosts.set(host, h);
    };
    for (let i=0; i<rows.length; i++) {
      const row = rows[i], b = matched?.[i], tier = tierOf(row.hay,q);
      if (tier) consider(row.e,tier,frOf(row.e,now,b),row.e.last,b?'bookmark':'history',b?b.title:row.e.title);
      else if (b) {
        const saved = tierOf(hayOf(b),q), visited = space!==undefined;
        if (saved) consider(b,saved,visited?frOf(row.e,now,true):BOOKMARKED,visited?row.e.last:Number(b.at)||0,'bookmark',b.title);
      }
    }
    for (const b of other.values()) {
      const tier = tierOf(hayOf(b),q);
      if (tier) consider(b,tier,BOOKMARKED,Number(b.at)||0,'bookmark',b.title);
    }
    let complete = null;
    if (page) complete = { kind: 'url', title: page.title, url: page.url, complete: true, inline: page.form };
    else {
      let site = null;
      for (const h of hosts.values()) if (h.form && (!site || siteOrder(h, site) < 0)) site = h;
      if (site) {
        const u = parse(site.best.url);
        complete = { kind: 'url', title: site.root ? site.root.title : u.host, url: u.origin + '/', complete: true, inline: site.form };
      }
    }
    return { top, complete };
  }

  /** @returns {{url:string,title:string,last:number,count:number}[]} empty text: most recent first; else best match first */
  function search(text, { space, limit = 50 } = {}) {
    const q = typeof text === 'string' ? text.trim() : '';
    const n = Math.max(1, Math.min(200, Number.isInteger(limit) ? limit : 50));
    const mine = q ? [] : [...entries.values()];
    const hits = q ? rank(q, { space, limit: n }).top.map(h => h.o) : mine.sort(recent).slice(0, n);
    return hits.map(({ url, title: t, last, count }) => ({ url, title: t, last, count }));
  }

  // Only for the explicit History panel. Reuse the bar's comparison without making its per-key
  // top-K insertion sort or URL completion work scale with the requested page number.
  function page(text, offset, limit) {
    const q = queryOf(text), hits = [], now = clock();
    for (const e of entries.values()) {
      if (!q.words.length) { hits.push(e); continue; }
      const tier = tierOf(hayOf(e), q);
      if (tier) hits.push({ url:e.url, title:e.title, last:e.last, count:e.count, tier, fr:frOf(e, now, false) });
    }
    hits.sort(q.words.length ? better : recent);
    const total = hits.length, start = Math.min(offset, Math.floor(Math.max(0, total - 1) / limit) * limit);
    const items = hits.slice(start, start + limit).map(({ url, title, last, count }) => ({ url, title, last, count }));
    return { items, total, offset: start };
  }

  /** The empty bar's quick picks: the profile's most frecent sites, each as its home page when visited, else its best page. */
  function topSites({ space, marks = [] } = {}) {
    const now = clock(), idx = barIndex();
    if (!idx.sites) {
      const hosts = new Map();
      for (const row of idx.rows) {
        const {host,home} = row.e[IDX];
        let h = hosts.get(host);
        if (!h) {
          h = {score:0, last:0, url:host, best:null, bestFr:0, root:null};
          hosts.set(host,h);
        }
        h.last = Math.max(h.last,row.e.last);
        if (home) h.root = row.e;
        row.site = h;
      }
      idx.sites = [...hosts.values()];
    }
    const marked = new Uint8Array(idx.rows.length);
    for (const b of marks) {
      const e = b && entries.get(b.url);
      if (e) marked[e[IDX].position] = 1;
    }
    for (const h of idx.sites) { h.score=0; h.best=null; }
    for (let i=0; i<idx.rows.length; i++) {
      const {e,site:h} = idx.rows[i], fr = frOf(e,now,marked[i]);
      h.score += fr;
      if (!h.best || fr>h.bestFr || (fr===h.bestFr && recent(e,h.best)<0)) { h.best=e; h.bestFr=fr; }
    }
    const top = [];
    for (const h of idx.sites) keep(top,h,ROWS,siteOrder);
    return top.map(h => { const e = h.root || h.best; return { kind:'history', title:e.title, url:e.url }; });
  }

  /**
   * The bar's list, at most 8 rows, no URL twice: the inline completion (complete, inline) when the text starts a visited
   * host or URL; the typed address or a search; open tabs (never the active one) as Switch to tab; then bookmarks and
   * history by match tier and frecency, at most 3 rows per site while others wait. Empty text: topSites. '/' or > 200: [].
   * @returns {{kind:'url'|'search'|'tab'|'bookmark'|'history', title:string, url:string, tabId?:number, complete?:true, inline?:string}[]}
   */
  function suggest(text, { space, tabs: open = [], active = null, marks = [] } = {}) {
    const s = typeof text === 'string' ? text.trim() : '';
    if (!s) return space === undefined ? [] : topSites({ space, marks });
    if (s.startsWith('/') || s.length > 200) return [];
    const tabs = tabsOf(P) || require('./tabs'), out = [], seen = new Set(), perHost = new Map();
    const push = item => {
      if (out.length >= ROWS || seen.has(item.url)) return;
      seen.add(item.url); out.push(item);
      const h = parse(item.url)?.host; if (h) perHost.set(h, (perHost.get(h) || 0) + 1);
    };
    const { top, complete } = rank(s, { space, marks });
    if (complete) push(complete); // only ever for one word
    const n = tabs.normalizeInput(s);
    if (n.ok) {
      // the engine template is private to tabs.js: a search for s is the probe's search URL with s swapped in
      const probe = 'dot search probe', searchUrl = tabs.normalizeInput(probe).url.replace(encodeURIComponent(probe), () => encodeURIComponent(s));
      const { HOME_LABEL } = require('./tabs');
      if (n.home) push({ kind: 'url', title: HOME_LABEL, url: HOME_LABEL });
      else if (n.internal) { const label = /^(epoch|dot):\/\//i.test(s) ? s.toLowerCase().replace(/^dot:/, 'epoch:') : 'epoch://' + n.internal; push({ kind: 'url', title: label, url: label }); }
      else if (n.url === searchUrl) push({ kind: 'search', title: `Search “${s}”`, url: n.url });
      else push({ kind: 'url', title: n.url, url: n.url });
    }
    const q = queryOf(s), now = clock();
    const frUrl = url => { const e = entries.get(keyOf(space, clean(url) || '')); return e ? frOf(e, now) : 0; };
    open.filter(t => t && t.id !== active && typeof t.url === 'string')
      .map(t => ({ t, url: t.url, tier: tierOf(noScheme(t.url).toLowerCase() + ' ' + String(t.title).toLowerCase(), q), fr: frUrl(t.url), last: 0 }))
      .filter(x => x.tier).sort(better).slice(0, 3)
      .forEach(({ t }) => push({ kind: 'tab', title: String(t.title), url: String(t.url), tabId: t.id }));
    const rest = [];
    for (const h of top) {
      const host = parse(h.url).host;
      if ((perHost.get(host) || 0) < PER_HOST) push({ kind: h.kind, title: h.title, url: h.url }); else rest.push(h);
    }
    for (const h of rest) push({ kind: h.kind, title: h.title, url: h.url }); // room left: the same sites' other pages
    return out;
  }

  /** Forget one URL (hash ignored) in the profile. Written at once. */
  function remove(url, space) {
    const u = clean(url), key = u && keyOf(space, u);
    if (!u || !entries.has(key)) return !file || !store.readJson.protected(file);
    const entry = entries.get(key);
    if (!commit([...entries.values()].filter(e => e !== entry))) return false;
    entries.delete(key); index = null;
    return true;
  }

  /** Clear the profile, including callers with the legacy spaces filter. Written at once. */
  function clear({ spaces } = {}) {
    if (!commit([])) return false;
    entries.clear();
    lastByTab.clear();
    index = null;
    return true;
  }

  /** Synchronous write of pending changes (main calls it on window close). */
  function flush() {
    if (!dirty) return true;
    const ok = writing ? store.flushSoon(file) : commit([...entries.values()]);
    if (!ok) warnOnce();
    return ok;
  }

  load();
  const inst = { profile: P, add, markTyped, importMany, title, titleOf, search, page, suggest, topSites, remove, clear, flush,
    mergeSpaces() { if (!commit([...entries.values()])) throw Error('Could not save history'); },
    dispose() { flush(); disposed = true; clearTimeout(timer); live.delete(inst); }, _entries: entries };
  live.add(inst);
  return inst;
}

const live = new Set();
const of = profiles.scoped(create, { incognito: 'base' }); // incognito reads the parent's history; main never records it
/** Every profile's pending history to disk (main, on quit). */
function flushAll() { for (const inst of live) { try { inst.flush(); } catch (e) { process.stderr.write(`history not saved: ${e.code || e.message}\n`); } } }
/** The tab manager of P's window (the shim: the module itself); null when P has no window. */
const tabsOf = P => { const t = require('./tabs'); return P && typeof t.of === 'function' ? t.of(P) : t; };

// ---- deprecated (pass 4.5): the fallback profile's history; plain-Node callers without a profile get one loose
// instance (memory only, or the folder init(dir) named). No new call site uses these.
let loose = null;
const legacy = () => { const P = profiles.fallback(); return P ? of(P) : (loose || (loose = create({}))); };
function init(dir) { if (profiles.fallback()) return void legacy(); if (loose) loose.dispose(); loose = create({ userData: dir }); } // deprecated (pass 4.5)
const add = v => legacy().add(v);                    // deprecated (pass 4.5)
const importMany = (l, s) => legacy().importMany(l, s); // deprecated (pass 4.5)
const title = v => legacy().title(v);                // deprecated (pass 4.5)
const search = (t, o) => legacy().search(t, o);      // deprecated (pass 4.5)
const suggest = (t, o) => legacy().suggest(t, o);    // deprecated (pass 4.5)
const remove = (u, s) => legacy().remove(u, s);      // deprecated (pass 4.5)
const clear = o => legacy().clear(o);                // deprecated (pass 4.5)
const flush = () => legacy().flush();                // deprecated (pass 4.5)

const BAD = { ok: false, error: 'bad-input' };
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : null);
const spaceOf = P => { const m = tabsOf(P); return m ? m.currentSpace() : null; };

/** IPC (shell): history:search, history:delete, omni:suggest. All history is for the sender's profile; open-tab suggestions stay in its current space. */
function register(ctx) {
  ctx.handle('history:search', ({ text: t = '', limit, offset }, { profile, W } = {}) => {
    const q = text(t, MAX_URL);
    if (q == null || (limit !== undefined && !(Number.isInteger(limit) && limit > 0))) return BAD;
    const space = W ? W.tabs.currentSpace() : spaceOf(profile);
    if (offset !== undefined) {
      if (!Number.isInteger(offset) || offset < 0 || offset > MAX_ENTRIES) return BAD;
      if (space == null) return { ok: true, items: [], total: 0, offset: 0 };
      return { ok: true, ...of(profile).page(q, offset, Math.min(limit || 50, 200)) };
    }
    return { ok: true, items: space == null ? [] : of(profile).search(q, { space, limit: Math.min(limit || 50, 200) }) };
  });
  ctx.handle('history:delete', ({ url }, { profile } = {}) => {
    const u = text(url, MAX_URL);
    if (!u) return BAD;
    const space = spaceOf(profile);
    if (space == null || of(profile).remove(u, space) === false)
      return { ok:false, error:'write', message:'Could not remove this visit · check saved data and try again' };
    ctx.historyChanged?.(profile, false);
    try { require('./highlights').of(profile).removeUrl(u); }
    catch { return { ok:false, error:'partial', message:'Visit removed · could not remove highlights' }; }
    return { ok: true };
  });
  ctx.handle('omni:suggest', ({ text: t }, { profile } = {}) => {
    const q = text(t, MAX_URL);
    if (q == null) return BAD;
    const m = tabsOf(profile);
    if (!m) return { ok: true, items: [] };
    const l = m.list();
    const hit = !KEYISH.test(q) && require('./site-keywords').resolve(q, require('./settings-store').of(profile).get('siteKeywords'));
    if (hit) return { ok: true, siteSearch: true, items: [{ kind: 'search', title: hit.title, url: hit.url }] };
    const items = of(profile).suggest(q, { space: l.space, tabs: l.tabs, active: l.activeId, marks: require('./bookmarks').of(profile).list(l.space) });
    if (!profile?.incognito && q.length <= 200 && !q.startsWith('/')) {
      const archived = require('./archived-tabs').of(profile).search(q, 3).map(e => ({ kind: 'archived', title: e.title, url: e.url, archiveId: e.id, space: e.space }));
      if (archived.length) return { ok: true, items: [...items.slice(0, 8 - archived.length), ...archived] };
    }
    return { ok: true, items };
  });
}

module.exports = { of, create, flushAll, KEYISH, register,
  init, add, importMany, title, search, suggest, remove, clear, flush }; // the last nine: deprecated (pass 4.5)

// `node history.js`: assert-based self-check in a temp dir (no Electron).
if (require.main === module) {
  const assert = require('node:assert');
  const fs = require('node:fs'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-history-'));
  const PA = { id: 'a', dir }, PB = { id: 'b', dir: path.join(dir, 'B') };
  fs.mkdirSync(PB.dir);
  let H = null; // profile A's instance; init re-reads its file
  const NOW = Date.UTC(2026, 9, 1, 12);
  const init = d => { if (H) H.dispose(); H = create({ profile: PA, userData: d, clock: () => NOW }); };
  const add = v => H.add(v), title = v => H.title(v), search = (t, o) => H.search(t, o), suggest = (t, o) => H.suggest(t, o),
    remove = (u, s) => H.remove(u, s), clear = o => H.clear(o), flush = () => H.flush(), importMany = (l, s) => H.importMany(l, s);
  try {
    const f = path.join(dir, 'history.json');
    init(dir);
    // only http(s), hash stripped, counted per profile + URL
    add({ tabId: 1, space: 'home', url: 'https://www.example.com/a#x', title: '  Example \n  A ', inPage: false });
    add({ tabId: 1, space: 'home', url: 'https://www.example.com/a#y', title: 'Example A', inPage: true }); // same URL: no count
    add({ tabId: 1, space: 'home', url: 'file:///etc/passwd', title: 'x' });
    add({ tabId: 2, space: 'home', url: 'javascript:alert(1)' });
    for (const k of ['gsk_' + 'a'.repeat(24), 'xai-' + 'b'.repeat(24), 'AIza' + 'c'.repeat(35), 'pplx-' + 'd'.repeat(24), 'hf_' + 'e'.repeat(24), 'sk-ant-' + 'f'.repeat(24)]) {
      assert.ok(KEYISH.test(k), k);
      add({ tabId: 2, space: 'home', url: 'https://duckduckgo.com/?q=' + encodeURIComponent(k) }); // a key typed as a search is never kept
    }
    assert.ok(!KEYISH.test('me@example.com') && !KEYISH.test('sk-short') && !KEYISH.test('the hf_ prefix'));
    add({ tabId: 2, space: 'home', url: 'https://x.com/' + 'a'.repeat(MAX_URL) });
    add({ tabId: 1, space: 'home', url: 'https://www.example.com/a', title: 'https://www.example.com/a' }); // fallback title: keeps the real one
    assert.deepStrictEqual(search('', { space: 'home' }).map(e => [e.url, e.title, e.count]), [['https://www.example.com/a', 'Example A', 2]]);
    add({ tabId: 3, space: 'home', url: 'https://docs.example.org/guide', title: '' }); // empty title -> host
    assert.strictEqual(search('docs', { space: 'home' })[0].title, 'docs.example.org');
    title({ tabId: 3, space: 'home', url: 'https://docs.example.org/guide#top', title: 'The Guide' });
    assert.strictEqual(search('docs', { space: 'home' })[0].title, 'The Guide');
    add({ tabId: 4, space: 'work', url: 'https://example.com/work', title: 'Work page' });
    // prefix (scheme and www. ignored) ranks above substring; spaces share history
    for (let i = 0; i < 3; i++) add({ tabId: 5, space: 'home', url: 'https://news.site/example', title: 'news' });
    assert.deepStrictEqual(search('exa', { space: 'home' }).map(e => e.url), ['https://www.example.com/a', 'https://example.com/work', 'https://news.site/example', 'https://docs.example.org/guide']);
    assert.deepStrictEqual(search('GUIDE', { space: 'home' }).map(e => e.url), ['https://docs.example.org/guide']);
    assert.equal(search('work', { space: 'home' })[0].url, 'https://example.com/work');
    assert.strictEqual(search('', { space: 'home', limit: 1 }).length, 1);
    assert.strictEqual(search('').length, 4); // no space = every space
    // suggest: url or search first, then open tabs, then history; '/' and long text -> []
    const tabsMod = require('./tabs');
    const sg = suggest('exa', { space: 'home', tabs: [{ id: 9, title: 'Exam notes', url: 'https://notes.app/1' }] });
    assert.deepStrictEqual(sg.map(x => x.kind), ['url', 'search', 'tab', 'history', 'history', 'history', 'history']);
    assert.deepStrictEqual(sg[0], { kind: 'url', title: 'www.example.com', url: 'https://www.example.com/', complete: true, inline: 'example.com' }); // a visited host completes
    assert.strictEqual(sg[1].url, tabsMod.SEARCH_URL + 'exa'); assert.strictEqual(sg[1].title, 'Search “exa”'); assert.strictEqual(sg[2].tabId, 9);
    assert.strictEqual(suggest('docs.exa', { space: 'home' })[0].url, 'https://docs.example.org/');
    assert.strictEqual(suggest('wor', { space: 'home' })[0].kind, 'search', 'matching still needs a title or URL prefix');
    assert.strictEqual(suggest('kumquat', { space: 'home' })[0].kind, 'search');
    assert.equal(suggest('example.com/work', { space: 'home' })[0].url, 'https://example.com/work');
    assert.strictEqual(suggest('www.example.com/a', { space: 'home' }).length, 1); // the url item and the history entry are the same URL
    assert.strictEqual(suggest('epoch://home', {})[0].url, 'epoch://home');
    assert.strictEqual(suggest('epoch://settings', {})[0].url, 'epoch://settings');
    assert.strictEqual(suggest('epoch://downloads', {})[0].url, 'epoch://downloads');
    assert.strictEqual(suggest('dot://tasks', {})[0].url, 'epoch://tasks');
    assert.strictEqual(suggest('EPOCH://TASKS', {})[0].url, 'epoch://tasks');
    assert.strictEqual(suggest('epoch://docs/0123456789abcdef', {})[0].url, 'epoch://docs/0123456789abcdef');
    assert.ok(tabsMod.setSearchTemplate('https://kagi.com/search?q=%s'));
    assert.strictEqual(suggest('$& x', {})[0].url, 'https://kagi.com/search?q=' + encodeURIComponent('$& x'));
    assert.ok(tabsMod.setSearchTemplate(tabsMod.SEARCH_URL + '%s'));
    assert.deepStrictEqual(suggest('javascript:alert(1)', {}), []);
    for (const t of ['/time dusk', 'x'.repeat(201)]) assert.deepStrictEqual(suggest(t, { space: 'home' }), [], t);
    assert.deepStrictEqual(suggest('   ', {}), [], 'no space, no quick picks');
    assert.ok(suggest('e', { space: 'home', tabs: Array.from({ length: 9 }, (_, i) => ({ id: i + 1, title: 'e' + i, url: 'https://e.com/' + i })) }).length <= 8);
    // persistence: debounced write, flush writes now, mode 0600, bad entries dropped on load
    flush();
    assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    raw.entries.push({ url: 'javascript:x', title: '', last: 1, count: 1, space: 'home' }, { url: 'https://ok.com/', title: 3, last: 1, count: 1, space: 'home' }, null);
    fs.writeFileSync(f, JSON.stringify(raw));
    init(dir);
    assert.strictEqual(search('').length, 4);
    // remove and clear write at once
    remove('https://docs.example.org/guide#anything', 'home');
    assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).entries.length, 3);
    clear({ spaces: ['work'] });
    assert.deepStrictEqual(search('', { space: 'work' }), []);
    assert.strictEqual(search('', { space: 'home' }).length, 0);
    clear();
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { v: 1, entries: [] });
    // the cap drops the least recent
    for (let i = 0; i < MAX_ENTRIES + 5; i++) add({ tabId: 1, space: 'home', url: 'https://cap.test/' + i });
    assert.strictEqual(search('', { limit: 200 }).length, 200);
    assert.strictEqual(H._entries.size, MAX_ENTRIES); assert.ok(!H._entries.has(keyOf('home', 'https://cap.test/4')) && H._entries.has(keyOf('home', 'https://cap.test/5')));
    assert.deepStrictEqual(importMany([{ url: 'https://ancient.test/', last: 1, count: 3 }, { url: 'https://fresh.test/', count: 1 }], 'home'), { added: 1, merged: 0, skipped: 1 }, 'a page older than all that is kept was not imported (§457)');
    clear();
    // import: the other browser's own times and counts; a second import of the same pages changes nothing
    add({ tabId: 1, space: 'home', url: 'https://known.test/' });
    const old = NOW - 30 * 86400000;
    const imp = [{ url: 'https://imported.test/a', title: 'A', last: old, count: 7 }, { url: 'https://known.test/', title: 'K', last: old, count: 3 }, { url: 'ftp://x' }];
    assert.deepStrictEqual(importMany(imp, 'home'), { added: 1, merged: 1, skipped: 1 });
    let got = Object.fromEntries(search('', { space: 'home' }).map(e => [e.url, e]));
    assert.deepStrictEqual([got['https://imported.test/a'].last, got['https://imported.test/a'].count], [old, 7], 'not today, not 1');
    assert.ok(got['https://known.test/'].last > old && got['https://known.test/'].count === 3, 'the larger count and the later time');
    assert.deepStrictEqual(importMany(imp, 'home'), { added: 0, merged: 2, skipped: 1 });
    got = Object.fromEntries(search('', { space: 'home' }).map(e => [e.url, e]));
    assert.deepStrictEqual([got['https://imported.test/a'].count, got['https://known.test/'].count], [7, 3], 'importing twice doubles nothing');
    clear();
    // frecency, matching, completion, grouping, tabs, bookmarks, quick picks (pass 5e; a memory-only instance)
    {
      // a frozen clock: every visit of the block happens at the same instant, so each frecency below is exact (with the wall
      // clock, visits a millisecond apart decay differently and near-equal sites swapped places now and then)
      let T = Date.UTC(2026, 9, 1, 12);
      const R = create({ clock: () => T }), sp = { space: 'home' }, at = (r, i = 0) => r[i] && r[i].url, urls = r => r.map(x => x.url);
      const visit = (url, n = 1, typed = false) => { for (let i = 0; i < n; i++) { if (typed) R.markTyped(7); R.add({ tabId: 7, space: 'home', url, title: '' }); } };
      visit('https://alpha.test/page', 3); visit('https://beta.test/page', 1); visit('https://gamma.test/page', 1, true);
      R.importMany([{ url: 'https://delta.test/page', title: 'Delta', count: 10, last: T - 120 * DAY }], 'home');
      const pages = () => urls(R.suggest('page', sp).filter(x => x.kind !== 'search'));
      assert.deepStrictEqual(pages(), ['https://gamma.test/page', 'https://alpha.test/page', 'https://beta.test/page', 'https://delta.test/page'],
        'typed beats clicked, more visits beat fewer, 10 visits four months ago fade below 1 today');
      assert.ok(R._entries.get(keyOf('home', 'https://delta.test/page')).f === 10, 'an import counts its visits, capped');
      // host prefix (with or without www. and scheme) completes in the bar; then word starts; then substrings
      visit('https://www.github.test/x', 2);
      assert.deepStrictEqual(R.suggest('alp', sp)[0], { kind: 'url', title: 'alpha.test', url: 'https://alpha.test/', complete: true, inline: 'alpha.test' });
      assert.strictEqual(R.suggest('git', sp)[0].inline, 'github.test');
      assert.strictEqual(R.suggest('WWW.Git', sp)[0].inline, 'www.github.test');
      assert.strictEqual(R.suggest('https://www.gi', sp)[0].inline, 'https://www.github.test');
      assert.deepStrictEqual([R.suggest('alpha.test/pa', sp)[0].url, R.suggest('alpha.test/pa', sp)[0].inline], ['https://alpha.test/page', 'alpha.test/page'], 'a typed path completes to the page');
      assert.ok(!R.suggest('alp page', sp).some(x => x.complete), 'never with spaces');
      assert.ok(!R.suggest('page', sp).some(x => x.complete), 'a word inside the URL never completes');
      assert.deepStrictEqual(urls(R.suggest('alpha page', sp).filter(x => x.kind === 'history')), ['https://alpha.test/page'], 'every word must match');
      assert.deepStrictEqual(R.suggest('alpha zzz', sp).filter(x => x.kind === 'history'), []);
      visit('https://pagemaker.test/', 1); visit('https://x.test/mypage', 9);
      assert.deepStrictEqual(pages()[0], 'https://pagemaker.test/', 'a host prefix ranks first');
      assert.strictEqual(pages().at(-1), 'https://x.test/mypage', 'a substring ranks after word starts, however often visited');
      // bookmarks: boosted, titled, and found when never visited; open tabs: Switch to tab, never the active one
      const marks = [{ url: 'https://beta.test/page', title: 'Beta saved', at: 1 }, { url: 'https://zeta.test/page', title: 'Zeta', at: 2 }];
      const bm = R.suggest('page', { ...sp, marks }).filter(x => x.kind === 'bookmark');
      assert.deepStrictEqual(bm.map(x => [x.url, x.title]), [['https://beta.test/page', 'Beta saved'], ['https://zeta.test/page', 'Zeta']]);
      const saved = [{ ...marks[1], folder: 'Coimbra papers' }, { ...marks[1], folder: 'Other', title: 'Copy' }];
      const findSaved = q => R.suggest(q, { ...sp, marks: saved }).filter(x => x.kind === 'bookmark').map(x => x.title);
      assert.deepStrictEqual(findSaved('coimbra zeta'), ['Zeta']);
      assert.deepStrictEqual(findSaved('OTHER'), ['Copy']);
      saved[0].folder = 'Botany';
      assert.deepStrictEqual(findSaved('coimbra'), []);
      assert.deepStrictEqual(findSaved('botany'), ['Zeta']);
      assert.strictEqual(urls(R.suggest('page', { ...sp, marks }).filter(x => x.kind !== 'search'))[1], 'https://beta.test/page', 'a bookmark outranks typed and clicked pages');
      const open = [{ id: 1, url: 'https://alpha.test/page', title: 'Alpha' }, { id: 2, url: 'https://beta.test/page', title: 'Beta' }];
      const withTabs = R.suggest('page', { ...sp, tabs: open, active: 1 });
      assert.deepStrictEqual(withTabs.filter(x => x.kind === 'tab').map(x => x.tabId), [2]);
      assert.ok(withTabs.some(x => x.kind === 'history' && x.url === 'https://alpha.test/page'), 'the active tab stays a plain row');
      // grouping: at most 3 rows per site while other sites wait
      const G = create({ clock: () => T }), gv = (url, n) => { for (let i = 0; i < n; i++) G.add({ tabId: 1, space: 'home', url }); };
      for (let i = 1; i <= 6; i++) gv('https://many.test/a' + i, 3);
      gv('https://few.test/a', 1);
      const g = urls(G.suggest('a', sp).filter(x => x.kind === 'history'));
      assert.strictEqual(g.length, 7); assert.strictEqual(g[3], 'https://few.test/a', 'the fourth row goes to another site'); assert.ok(g.slice(4).every(u => u.startsWith('https://many.test/')), 'then the rest');
      // quick picks for the empty bar: the most frecent sites, their home page when visited, one row per site. A day later:
      // alpha's page (3) and gamma's typed visit (4) have faded a little, so alpha's site (3 + today's 1) passes gamma only as a site
      T += DAY; visit('https://alpha.test/', 1);
      const tops = R.suggest('', sp);
      assert.deepStrictEqual(tops.slice(0, 2).map(x => x.url), ['https://x.test/mypage', 'https://alpha.test/'], 'by site, the home page when known');
      assert.ok(tops.length <= 8 && new Set(tops.map(x => new URL(x.url).host)).size === tops.length && tops.every(x => x.kind === 'history'));
      assert.deepStrictEqual(R.suggest('', { space: 'work' }), tops, 'quick picks cover the profile');
      // Exact ties ignore insertion order; recency wins before URL, including the representative page and completion.
      const ties = create({ clock: () => T });
      for (const reverse of [false, true]) {
        ties.clear();
        const rows = ['https://tiez.test/', 'https://tieb.test/', 'https://tiea.test/'].map(url => ({ url, count: 1, last: T }));
        rows[0].last -= 30 * DAY; rows[0].count = 2; // exactly the same frecency, an older visit
        ties.importMany(reverse ? rows.reverse() : rows, 'home');
        assert.deepStrictEqual(urls(ties.suggest('', sp)), ['https://tiea.test/', 'https://tieb.test/', 'https://tiez.test/']);
        assert.strictEqual(ties.suggest('tie', sp)[0].url, 'https://tiea.test/', 'host completion breaks ties too');
        ties.clear();
        const pages = ['https://tie.test/page-z', 'https://tie.test/page-a'].map(url => ({ url, count: 1, last: T }));
        ties.importMany(reverse ? pages.reverse() : pages, 'home');
        assert.strictEqual(ties.suggest('', sp)[0].url, 'https://tie.test/page-a', 'the site representative breaks ties');
        assert.strictEqual(ties.suggest('tie.test/pa', sp)[0].url, 'https://tie.test/page-a', 'path completion breaks ties');
        assert.deepStrictEqual(urls(ties.search('page', sp)), ['https://tie.test/page-a', 'https://tie.test/page-z']);
      }
      ties.dispose();
      // §363. A warm index shares visits across spaces, never bookmark
      // membership. Adding, retitling, importing or deleting updates both views.
      const quick = create({ clock: () => T }), a = 'https://a.test/p', b = 'https://b.test/p';
      const home = { space: 'home', marks: [{ url: b, title: 'Saved copy', folder: 'Wildflowers' }] };
      const work = { space: 'work', marks: [] };
      quick.add({ tabId: 1, space: 'home', url: a, title: 'Nightfall' });
      assert.deepStrictEqual(urls(quick.topSites(home)), [a]);
      quick.importMany([{ url: b, last: T, count: 1, title: 'Daybreak' }], 'work');
      for (let i = 0; i < 2; i++) {
        assert.deepStrictEqual(urls(quick.topSites(home)), [b, a]);
        assert.deepStrictEqual(urls(quick.topSites(work)), [a, b]);
        assert.deepStrictEqual(urls(quick.suggest('wildflowers', home).filter(x => x.kind === 'bookmark')), [b]);
        assert.ok(!quick.suggest('wildflowers', work).some(x => x.url === b));
      }
      quick.title({ space: 'work', url: b, title: 'Sunrise' });
      assert.deepStrictEqual(urls(quick.search('daybreak', work)), []);
      assert.deepStrictEqual(urls(quick.search('sunrise', work)), [b]);
      assert.strictEqual(quick.topSites(home)[0].title, 'Sunrise');
      quick.remove(b, 'home');
      assert.deepStrictEqual(urls(quick.search('sunrise', work)), []);
      assert.deepStrictEqual(urls(quick.topSites(home)), [a]);
      quick.clear();
      assert.deepStrictEqual(quick.topSites(work), []);
      quick.add({ tabId: 2, space: 'work', url: b, title: 'Evening' });
      assert.deepStrictEqual(urls(quick.search('evening', work)), [b]);
      assert.deepStrictEqual(urls(quick.topSites(work)), [b]);
      quick.dispose();
      // a file from before frecency: f comes from the count
      const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-history-old-'));
      fs.writeFileSync(path.join(legacyDir, 'history.json'), JSON.stringify({ v: 1, entries: [{ url: 'https://old.test/', title: 'Old', last: T, count: 500, space: 'home' }, { url: 'https://new.test/', title: 'New', last: T, count: 2, space: 'home', f: 1.5 }] }));
      const L = create({ userData: legacyDir, clock: () => T });
      assert.deepStrictEqual([...L._entries.values()].map(e => e.f), [F_CAP, 1.5]);
      L.dispose(); fs.rmSync(legacyDir, { recursive: true, force: true });
      // Work scales with the history size, regardless of CPU scheduling or the Mac's current speed.
      for (const { query, small, large, budget } of require('./test/history-scale')(module.exports)) {
        assert.ok(large <= budget, `${JSON.stringify(query)} used ${large} µs CPU over 50 000 pages (2500: ${small}, budget: ${budget})`);
        assert.ok(large <= 32000, `${JSON.stringify(query)} used ${large} µs CPU over 50 000 pages; a keystroke must stay near one 16 ms frame`); // CPU time, so a busy Mac does not flake it
      }
      for (const x of [R, G]) x.dispose();
    }
    // a corrupt file is moved aside and history starts empty
    fs.writeFileSync(f, '{nope');
    init(dir);
    assert.ok(fs.existsSync(f + '.bad')); assert.deepStrictEqual(search(''), []);
    // IPC payload rules (fake ctx): each handler reads the sender's profile only
    const h = {};
    Object.assign(tabsMod, { of: () => tabsMod, currentSpace: () => 'home', list: () => ({ space: 'home', tabs: [] }) });
    require('./bookmarks').of = () => ({ list: () => [] });
    register({ userData: dir, handle: (ch, fn) => { h[ch] = fn; } });
    H.dispose(); H = of(PA);
    const A = { profile: PA }, B = { profile: PB };
    add({ tabId: 1, space: 'home', url: 'https://ipc.test/', title: 'IPC' });
    assert.deepStrictEqual(h['history:search']({ text: 'ipc' }, A).items.map(i => i.url), ['https://ipc.test/']);
    for (const p of [{ text: 3 }, { limit: 0 }, { limit: 1.5 }, { limit: '5' }, { offset:-1 }, { offset:50001 }, { offset:'1' }, { offset:0.5 }]) assert.deepStrictEqual(h['history:search'](p, A), BAD, JSON.stringify(p));
    assert.deepStrictEqual(h['omni:suggest']({ text: 'ipc' }, A).items.map(i => i.kind), ['url', 'search']); // the completion is that history row
    assert.deepStrictEqual(h['omni:suggest']({}, A), BAD);
    { // §373. A failed deletion must not disappear in memory then return after a restart.
      const rename = fs.renameSync;
      H.flush();
      const before = fs.readFileSync(f, 'utf8');
      try {
        fs.renameSync = () => { throw Object.assign(Error('simulated failure'), {code:'ENOSPC'}); };
        assert.equal(h['history:delete']({ url:'https://ipc.test/' }, A).error, 'write');
        assert.equal(H.clear(), false);
        assert.equal(search('ipc').length, 1);
        assert.equal(fs.readFileSync(f, 'utf8'), before);
        assert.equal(fs.existsSync(f + '.tmp'), false);
      } finally { fs.renameSync = rename; }
    }
    { // Step the history timers deterministically, without real delays.
      const before = { write: store.writeSoon, timer: global.setTimeout, clear: global.clearTimeout };
      const jobs = new Map(), writes = [];
      const step = delay => {
        const [handle, job] = jobs.entries().next().value;
        jobs.delete(handle);
        assert.equal(job.delay, delay);
        job.fire();
      };
      const temp = path.join(dir,'retry'); fs.mkdirSync(temp);
      const warnings = [], test = create({ profile:{ id:'save-check', dir:temp }, userData:temp, notify:n => warnings.push(n) });
      const visit = i => test.add({ tabId:4, space:'home', url:'https://history-only.test/' + i });
      try {
        global.setTimeout = (fire, delay) => { const t = { unref() {} }; jobs.set(t, {fire,delay}); return t; };
        global.clearTimeout = t => jobs.delete(t);
        store.writeSoon = (file, data, settled) => writes.push({file, data, settled});
        visit(1); step(SAVE_DELAY_MS); writes[0].settled(false);
        assert.equal(warnings.length, 0, 'transient failure retries quietly');
        step(RETRY_MS[0]); writes[1].settled(false);
        assert.equal(warnings.length, 1);
        assert.ok(!JSON.stringify(warnings).includes('history-only'));
        step(RETRY_MS[1]); visit(2); writes[2].settled(false);
        step(SAVE_DELAY_MS);
        assert.equal(JSON.parse(writes[3].data).entries.length, 2, 'retry uses the latest visits');
        writes[3].settled(false);
        assert.equal(test.flush(), true);
        assert.equal(JSON.parse(fs.readFileSync(writes[3].file)).entries.length, 2);
        assert.equal(warnings.length, 1, 'one notice per failure');
        visit(3); step(SAVE_DELAY_MS);
        assert.ok(test.clear()); writes[4].settled(false);
        assert.equal(jobs.size, 0, 'late failure cannot revive an earlier retry after clear');
        assert.equal(JSON.parse(fs.readFileSync(writes[3].file)).entries.length, 0);
      } finally {
        test.dispose(); global.setTimeout = before.timer; global.clearTimeout = before.clear; store.writeSoon = before.write;
      }
    }
    // two profiles: B has its own file; A's visits never show in B, B's delete never touches A
    assert.deepStrictEqual(h['history:search']({ text: 'ipc' }, B).items, []);
    assert.deepStrictEqual(h['omni:suggest']({ text: 'ipc' }, B).items.map(i => i.kind), ['search'], 'no completion from A\'s history');
    of(PB).add({ tabId: 9, space: 'home', url: 'https://only-b.test/', title: 'B' });
    of(PB).flush();
    H.flush();
    assert.ok(fs.existsSync(path.join(PB.dir, 'history.json')) && !(fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('only-b')), 'B writes its own folder');
    assert.deepStrictEqual(search('only-b'), []);
    assert.deepStrictEqual(h['history:delete']({ url: 'https://ipc.test/' }, B), { ok: true });
    assert.strictEqual(search('ipc').length, 1, 'B cannot delete A\'s history');
    of.drop(PB.id); // dropped: written, then a fresh read
    assert.strictEqual(of(PB).search('only-b').length, 1);
    assert.deepStrictEqual(h['history:delete']({ url: '' }, A), BAD);
    assert.deepStrictEqual(h['history:delete']({ url: 'https://ipc.test/' }, A), { ok: true });
    assert.deepStrictEqual(search(''), []);
    // The full library is reachable in bounded pieces, with the same ranking as existing search.
    const visits = Array.from({ length: 401 }, (_, n) => ({
      url: 'https://paging.test/item/' + n, title: 'Shoreline ' + n, last: Date.now() - n * 60000, count: (n % 17) + 1
    }));
    H.importMany(visits, 'other');
    const page = offset => h['history:search']({ text:'shoreline', limit:50, offset }, A);
    assert.deepStrictEqual(page(0).items, search('shoreline'));
    assert.deepStrictEqual(h['history:search']({ offset:0, limit:2000 }, A).items, search('', { limit:200 }));
    assert.strictEqual(h['history:search']({ text:'shoreline', offset:0 }, B).total, 0);
    const allPages = Array.from({ length:9 }, (_, i) => page(i * 50)).flatMap(p => p.items.map(x => x.url));
    assert.deepStrictEqual(new Set(allPages), new Set(visits.map(v => v.url)));
    assert.strictEqual(page(400).items.length, 1);
    assert.deepStrictEqual(h['history:delete']({ url:page(400).items[0].url }, A), { ok:true });
    assert.strictEqual(page(400).total, 400);
    assert.strictEqual(page(400).offset, 350);
    assert.strictEqual(page(400).items.length, 50);
    flushAll();
    console.log('history self-check ok');
  } finally { if (H) H.dispose(); of.drop(PB.id); fs.rmSync(dir, { recursive: true, force: true }); }
}
