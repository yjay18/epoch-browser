// Tab managers (one per window, pass 4.5) + spaces + URL rules + home bridge + error pages + agent page adapter. Main process.
// OWNER: PROFILES-CORE builder (pass 4.5; pre-wired by earlier architects). Contract: ARCHITECTURE.md 14, 16 and 17.3.1.
// Electron is required lazily (in create) so `node tabs.js` runs the URL self-check without Electron.
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const P = require('./paths');

const PROJECT_DIR = P.SITE_DIR; // road.html and cars/ (Resources/site when packaged)
const HOME_FILE = P.HOME_FILE;
const HOME_URL = pathToFileURL(HOME_FILE).href + '?embed=1';
const HOME_LABEL = 'dot://home';
const SETTINGS_URL = pathToFileURL(P.SETTINGS_FILE).href;
const SETTINGS_LABEL = 'dot://settings';
const ERROR_URL = pathToFileURL(P.ERROR_FILE).href;
// Internal pages (local files, each with a minimal preload). Pass 4 (ARCHITECTURE.md 16) adds chat, import, ghosts.
// Keep 'settings' exactly as pass 3 had it; the others are additive.
const INTERNAL = {
  lab: {label:'dot://lab',url:pathToFileURL(P.LAB_FILE).href,file:P.LAB_FILE,preload:P.PRELOAD_LAB,title:'Lab'},
  dashboard: { label: 'dot://dashboard', url: pathToFileURL(P.DASHBOARD_FILE).href, file: P.DASHBOARD_FILE, preload: P.PRELOAD_DASHBOARD, title: 'Dashboard' },
  settings: { label: SETTINGS_LABEL, url: SETTINGS_URL, file: P.SETTINGS_FILE, preload: P.PRELOAD_INTERNAL, title: 'Settings' },
  chat: { label: 'dot://chat', url: pathToFileURL(P.CHAT_FILE).href, file: P.CHAT_FILE, preload: P.PRELOAD_CHAT, title: 'Chat' },
  import: { label: 'dot://import', url: pathToFileURL(P.IMPORT_FILE).href, file: P.IMPORT_FILE, preload: P.PRELOAD_INTERNAL, title: 'Import' },
  ghosts: { label: 'dot://ghosts', url: pathToFileURL(P.GHOSTS_FILE).href, file: P.GHOSTS_FILE, preload: P.PRELOAD_GHOST, title: 'Ghost tabs' }
};
const CHAT_URL = INTERNAL.chat.url, CHAT_LABEL = INTERNAL.chat.label;
const IMPORT_URL = INTERNAL.import.url, IMPORT_LABEL = INTERNAL.import.label;
const GHOSTS_URL = INTERNAL.ghosts.url, GHOSTS_LABEL = INTERNAL.ghosts.label;
const SEARCH_URL = 'https://duckduckgo.com/?q=';
const LOAD_WAIT_MS = 5000;   // home tab load wait
const AGENT_WAIT_MS = 15000; // agent navigate / exec wait
const MAX_INPUT = 2048;
const ERROR_KINDS = new Set(['offline', 'dns', 'cert', 'crash', 'failed']);
const GESTURE_MS = 5000; // a page may open one tab within this long after a click or key press in it (like Chrome's user activation)
const GESTURES = new Set(['mouseDown', 'mouseUp', 'rawKeyDown', 'keyDown', 'touchEnd']);
const ICON_PX = 32;
const ICON_MAX_BYTES = 256 * 1024;
const ICON_WORLD = 1002; // isolated world for drawing favicons (the agent uses 1001)

/**
 * @typedef {{ id:number, title:string, url:string, loading:boolean, canGoBack:boolean, canGoForward:boolean,
 *             isHome:boolean, favicon?:string, space:string, blocked:number, zoom:number,
 *             internal?:'settings'|'chat'|'import'|'ghosts', error?:'offline'|'dns'|'cert'|'crash'|'failed' }} TabState
 * @typedef {{ mode:'home'|'enter'|'dash'|'exit', dashboard:string|null, time:'day'|'dusk'|'night',
 *             commands:{c:string,d:string}[] }} HomeState
 * @typedef {{ ok:true, url:string, home:boolean, internal?:'settings' } | { ok:false, error:'bad-input'|'command'|'blocked-url' }} Normalized
 */

const fail = error => ({ ok: false, error });
const parse = s => { try { return new URL(s); } catch { return null; } };
const codeErr = (code, message) => Object.assign(new Error(message), { code });
const fileOf = u => { try { return u && u.protocol === 'file:' ? fileURLToPath(u) : null; } catch { return null; } };

/** file: URL whose path lies inside dir (after the URL parser has resolved any ../ and %2e%2e). */
function inside(dir, u) {
  const f = fileOf(u); // fileURLToPath throws on remote hosts and encoded slashes
  if (!f) return false;
  const rel = path.relative(dir, f);
  return rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}
const insideProject = u => inside(PROJECT_DIR, u) || inside(P.PAGES_DIR, u);

function isHomeUrl(url) { const u = parse(url); return fileOf(u) === HOME_FILE || fileOf(u) === path.join(P.PAGES_DIR, 'start.html') || !!u && u.protocol === 'dot-plugin:' && u.pathname === '/__dot_home__.html'; }
/** Internal-page key for a file: URL, else null. @returns {'settings'|'chat'|'import'|'ghosts'|null} */
function internalOf(url) { const f = fileOf(parse(url)); if (!f) return null; for (const k in INTERNAL) if (INTERNAL[k].file === f) return k; return null; }
/** Internal-page key for a `dot://…` label (case-insensitive), else null. */
function internalByLabel(s) { const t = String(s).trim().toLowerCase(); for (const k in INTERNAL) if (INTERNAL[k].label === t) return k; return null; }
function isSettingsUrl(url) { return internalOf(url) === 'settings'; }
function isInternalUrl(url) { return internalOf(url) !== null; }

/** Chromium net error code -> error page kind. */
function errorKind(code) {
  if (code === -106 || code === -21) return 'offline';     // INTERNET_DISCONNECTED, NETWORK_CHANGED
  if (code === -105 || code === -137) return 'dns';        // NAME_NOT_RESOLVED, NAME_RESOLUTION_FAILED
  if (code <= -200 && code > -300) return 'cert';          // ERR_CERT_*: never bypassed
  return 'failed';
}
/** pages/error.html?kind=…&code=…&url=… (contract 14.4). */
function errorPageUrl({ kind, code, url }) {
  return ERROR_URL + '?' + new URLSearchParams({ kind: ERROR_KINDS.has(kind) ? kind : 'failed', code: String(Number(code) || 0), url: String(url).slice(0, MAX_INPUT) });
}
/** @returns {{kind:string, code:number, url:string}|null} for an error page URL, else null */
function errorOf(url) {
  const u = parse(url);
  if (fileOf(u) !== P.ERROR_FILE) return null;
  const kind = u.searchParams.get('kind'), failed = u.searchParams.get('url') || '';
  return { kind: ERROR_KINDS.has(kind) ? kind : 'failed', code: Number(u.searchParams.get('code')) || 0, url: failed.slice(0, MAX_INPUT) };
}

// Rule 8 target: always https and exactly one %s. Each window's TabManager searches with its own profile's engine
// (m.setSearchTemplate); this module default is for callers without a window (and deprecated main code).
let searchTemplate = SEARCH_URL + '%s';
/** @returns {boolean} an https URL template with exactly one %s */
function validTemplate(t) {
  if (typeof t !== 'string' || t.length > 512 || t.split('%s').length !== 2) return false;
  const u = parse(t.replace('%s', 'x'));
  return !!u && u.protocol === 'https:';
}
/** The module default. @returns {boolean} false (and unchanged) when t is not an https URL with exactly one %s */
function setSearchTemplate(t) {
  if (!validTemplate(t)) return false;
  searchTemplate = t;
  return true;
}

/**
 * Address-bar text -> URL. Rules (in order) are in ARCHITECTURE.md "URL rules" (+ 14.4). template: the search engine
 * for rule 8 (a valid one, else the module default). @returns {Normalized}
 */
function normalizeInput(input, template) {
  const engine = validTemplate(template) ? template : searchTemplate;
  if (typeof input !== 'string') return fail('bad-input');
  const s = input.trim();
  if (s.length > MAX_INPUT) return fail('bad-input');
  if (['', HOME_LABEL, 'about:home'].includes(s.toLowerCase())) return { ok: true, url: HOME_URL, home: true }; // 1
  { const ik = internalByLabel(s); if (ik) return { ok: true, url: INTERNAL[ik].url, home: false, internal: ik }; } // 1b: dot://settings|chat|import|ghosts
  if (s.startsWith('/')) return fail('command');                                                            // 2
  if (/^https?:\/\//i.test(s)) { const u = parse(s); return u ? { ok: true, url: u.href, home: false } : fail('bad-input'); } // 3
  if (/^file:\/\//i.test(s)) {                                                                               // 4
    const u = parse(s);
    if (!u) return fail('bad-input');
    if (!insideProject(u)) return fail('blocked-url');
    if (!isHomeUrl(u.href)) return { ok: true, url: u.href, home: false };
    u.searchParams.set('embed', '1'); // the shell provides the top bar
    return { ok: true, url: u.href, home: true };
  }
  const tail = '(:\\d{1,5})?([/?#]\\S*)?$';
  const host = new RegExp('^(localhost|\\d{1,3}(\\.\\d{1,3}){3})' + tail, 'i').test(s) ? 'http://'          // 5
    : new RegExp('^[^\\s/:?#.@]+(\\.[^\\s/:?#.@]+)*\\.[a-z]{2,}' + tail, 'i').test(s) ? 'https://' : null;    // 6
  if (host) { const u = parse(host + s); return u ? { ok: true, url: u.href, home: false } : fail('bad-input'); }
  // 7: a scheme directly followed by text ("javascript:x", "chrome://", "mailto:a"); "note: buy milk" still searches
  if (/^[a-z][a-z0-9+.-]*:(?!\s|$)/i.test(s)) return fail('blocked-url');
  return { ok: true, url: engine.replace('%s', () => encodeURIComponent(s)), home: false };                 // 8 (fn: no $& patterns)
}

/** Navigation guard for will-navigate / will-redirect / window.open: http, https, or file inside the project or pages/. */
function isAllowedUrl(url) {
  const u = parse(url);
  if (!u) return false;
  if (u.protocol === 'http:' || u.protocol === 'https:') return true;
  return u.protocol === 'file:' && insideProject(u);
}

// ---- pure helpers shared by every window ----

function hostOf(url) { const u = parse(url); return (u && (u.host || u.pathname.split('/').pop())) || url; }

/**
 * Favicon as a PNG data URL, or undefined. The bytes come through the tab's own session (its cookies, the blocker), the
 * tab's own sandboxed renderer decodes them (any format) into 32x32 pixels, and main builds a PNG from those raw pixels.
 * So the shell never fetches a URL a page picked and never decodes bytes a page supplied (its CSP: 'self' and data: only).
 */
async function iconOf(wc, url) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 10000);
  let bytes;
  try {
    const res = await (url.startsWith('data:') ? fetch(url, { signal: ctrl.signal }) : wc.session.fetch(url, { signal: ctrl.signal }));
    if (!res.ok || !res.body) return undefined;
    const chunks = [], reader = res.body.getReader();
    for (let n = 0; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((n += value.length) > ICON_MAX_BYTES) { ctrl.abort(); return undefined; }
      chunks.push(value);
    }
    bytes = Buffer.concat(chunks);
  } finally { clearTimeout(timer); }
  if (!bytes.length || wc.isDestroyed()) return undefined;
  const px = await wc.executeJavaScriptInIsolatedWorld(ICON_WORLD, [{ code: `(async b64 => {
    const blob = new Blob([Uint8Array.from(atob(b64), ch => ch.charCodeAt(0))]);
    let img;
    try { img = await createImageBitmap(blob); }
    catch { img = new Image(); img.src = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' })); await img.decode(); URL.revokeObjectURL(img.src); }
    const x = new OffscreenCanvas(${ICON_PX}, ${ICON_PX}).getContext('2d');
    x.drawImage(img, 0, 0, ${ICON_PX}, ${ICON_PX});
    return Array.from(x.getImageData(0, 0, ${ICON_PX}, ${ICON_PX}).data); })(${JSON.stringify(bytes.toString('base64'))})` }]);
  const n = ICON_PX * ICON_PX * 4;
  if (!Array.isArray(px) || px.length !== n) return undefined;
  const buf = Buffer.alloc(n); // canvas RGBA -> premultiplied BGRA for nativeImage
  for (let i = 0; i < n; i += 4) {
    const a = (px[i + 3] & 255) / 255;
    buf[i] = (px[i + 2] & 255) * a; buf[i + 1] = (px[i + 1] & 255) * a; buf[i + 2] = (px[i] & 255) * a; buf[i + 3] = px[i + 3] & 255;
  }
  const img = require('electron').nativeImage.createFromBitmap(buf, { width: ICON_PX, height: ICON_PX });
  return img.isEmpty() ? undefined : img.toDataURL();
}

// ---- tabs: one TabManager per window (pass 4.5, 17.3.1) --------------------------------------------

/**
 * createManager(opts) options. viewPrefs: extra webPreferences for test modes (offscreen); the security ones always win.
 * spaces: spaces.of(P) (the profile's own, live list). Pass 3/4 callers may pass spaceNames + sessionFor instead.
 * @type {{ win:any, barHeight:number, viewPrefs?:object, profile?:object, spaces?:object, spaceNames?:string[],
 *          sessionFor?:(space:string)=>any, onChange:(s:object)=>void, onActive:(id:number)=>void, raiseShell:()=>void,
 *          onSlash:()=>void, onHomeReady?:(tabId:number)=>void,
 *          onVisit?:(v:{tabId:number,space:string,url:string,title:string,inPage:boolean})=>void,
 *          onTitle?:(v:{tabId:number,space:string,url:string,title:string})=>void,
 *          onNavigated?:(tabId:number,url:string)=>void, onContextMenu?:(tabId:number,params:object)=>void,
 *          onClosed?:(c:{url:string,space:string})=>void,
 *          onInput?:(tabId:number,input:{type:string,modifiers?:string[]})=>void,
 *          onWebContents?:(tabId:number,wc:object)=>void, onDeactivate?:(tabId:number)=>void,
 *          blockingOf?:(url:string)=>boolean, onSplit?:(state:object|null)=>void,
 *          onFullscreen?:(tabId:number,on:boolean)=>void, onFullscreenEnd?:(tabId:number)=>void }} ManagerOptions
 * Pass D1 (ARCHITECTURE.md 25.2): onWebContents runs whenever a tab's WebContents is wired (pip, blocker); onDeactivate
 * when a tab stops being visible, before its view hides (pip); blockingOf fills TabState.blocking; onSplit sends split:update.
 * Full screen (pass FS, ARCHITECTURE.md 27): onFullscreen hears a page enter or leave full screen (enter/leave-html-full-screen);
 * onFullscreenEnd asks main to end it before a tab switch, a close or a renderer swap takes that page off the screen.
 */
const META_KEYS = ['video', 'pip']; // pass D1: the event-driven TabState fields m.setMeta may set (booleans)
/** Extra webPreferences for web tabs and pop-ups (print.js: the PDF viewer). The security ones are applied after it. */
const tabPrefs = () => { try { return require('./print').TAB_PREFS || {}; } catch { return {}; } };
/** pass FS: a page's full screen never resizes the window by itself; main lays the window out (and fakes macOS full screen in tests). */
const PAGE_FS = Object.freeze({ disableHtmlFullscreenWindowResize: true });
const managers = new Set(); // every open window's TabManager, in creation order
let nextId = 1;             // tab ids stay unique across all windows

/** pass 3's fixed list as a spaces.of(P)-shaped object (labels = ids). */
function fixedSpaces(names, sessionFor) {
  const ids = [...names];
  return { ids: () => [...ids], list: () => ids.map(id => ({ id, name: id })), has: id => ids.includes(id),
    resolve: n => { const t = typeof n === 'string' ? n.trim().toLowerCase() : ''; return ids.includes(t) ? t : null; },
    defaultId: () => ids[0], labelOf: id => (ids.includes(id) ? id : null), sessionFor };
}

/** @param {ManagerOptions} o @returns {object} a TabManager: every pass-4 instance function, plus profile, spaces, normalizeInput, setSearchTemplate */
function createManager(o) {
  const opts = o;
  const sp = o.spaces || (o.spaceNames ? fixedSpaces(o.spaceNames, o.sessionFor) : require('./spaces').of(o.profile));
  const tabs = new Map(); // id -> { id, view, pending, favicon, closed, space, internal, blocked, lazy, gestureAt, gate }; insertion order = tab order
  let active = null;      // active tab of the current space
  let current = sp.defaultId();
  const lastActive = new Map(); // space -> tab id last active there
  const lastWeb = new Map();    // space -> web (non-internal) tab id last active there: the chat tab's @page
  const docked = new Map();     // internal kind -> Set of WebContents shown outside a tab (the chat side panel, 16.9)
  let insetLeft = 0, bottomBar = false;
  let insetRight = 0;           // px the chat side panel takes from the right of the tab area
  let template = null;          // this window's search engine (its profile's); null = the module default

  function emit() { if (managers.has(m)) opts.onChange(list()); }
  let emitTimer = null;
  function emitSoon() { if (!emitTimer) emitTimer = setTimeout(() => { emitTimer = null; emit(); }, 250); }

  const alive = t => !t.view.webContents.isDestroyed();
  const inSpace = s => [...tabs.values()].filter(t => t.space === s && alive(t));
  const norm = input => normalizeInput(input, template || undefined);

  /** @returns {TabState} */
  function stateOf(t) {
    const wc = t.view.webContents, raw = wc.getURL() || t.pending, home = isHomeUrl(raw), err = errorOf(raw), title = wc.getTitle();
    const url = home ? HOME_LABEL : t.internal ? INTERNAL[t.internal].label : err ? (isHomeUrl(err.url) ? HOME_LABEL : err.url) : raw;
    return {
      id: t.id,
      title: home ? 'Home' : t.internal ? INTERNAL[t.internal].title : err ? hostOf(err.url) : (title && title !== raw ? title : hostOf(raw)),
      url,
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack() || !!t.boundaryBack?.length,
      canGoForward: wc.navigationHistory.canGoForward() || !!t.boundaryForward?.length,
      isHome: home,
      ...(t.favicon && !home && !t.internal && !err ? { favicon: t.favicon } : {}),
      space: t.space,
      blocked: t.blocked,
      zoom: Math.round(wc.getZoomFactor() * 100),
      ...(t.internal ? { internal: t.internal } : {}),
      ...(err ? { error: err.kind } : {}),
      ...(t.meta || {}), // pass D1: video, pip (setMeta)
      ...(opts.blockingOf && !t.internal && !err && /^https?:/i.test(url) ? { blocking: blockingOf(url) } : {}),
      ...(splitOf(t.id) ? { split: splitState(t.id) } : {})
    };
  }
  const blockingOf = url => { try { return opts.blockingOf(url) !== false; } catch { return true; } };

  /**
   * Current space only. spaces[].name is the space id (pass-4 callers keep working); label is what the owner sees.
   * @returns {{ tabs: TabState[], activeId: number|null, space: string, spaceLabel: string, spaces: {name:string, label:string, tabs:number}[] }}
   */
  function list() {
    const labels = new Map(sp.list().map(s => [s.id, s.name]));
    return {
      tabs: inSpace(current).map(stateOf), activeId: active, space: current, spaceLabel: labels.get(current) || current,
      spaces: sp.ids().map(name => ({ name, label: labels.get(name) || name, tabs: inSpace(name).length }))
    };
  }
  /** Every space, for session save. @returns {{ current:string, spaces: Object<string, {tabs:TabState[], activeId:number|null}> }} */
  function listAll() {
    const spaces = {};
    for (const name of sp.ids()) {
      const mine = inSpace(name);
      const a = name === current ? active : lastActive.get(name);
      spaces[name] = { tabs: mine.map(stateOf), activeId: mine.some(t => t.id === a) ? a : (mine[0] ? mine[0].id : null) };
    }
    return { current, spaces };
  }
  /** @returns {number|null} */
  function activeId() { return active; }
  /** @returns {string} */
  function currentSpace() { return current; }

  /** The content frame: below (or above) the bar, right of the vertical rail, left of the chat dock. */
  function frame() {
    const [width, height] = opts.win.getContentSize();
    return { x: insetLeft, y: bottomBar ? 0 : opts.barHeight, width: Math.max(0, width - insetRight - insetLeft), height: Math.max(0, height - opts.barHeight) };
  }
  /** A tab fills the frame, or its pane of a split (25.5). */
  function place(t) {
    if (t.id === fsId) { const [width, height] = opts.win.getContentSize(); return t.view.setBounds({ x: 0, y: 0, width, height }); } // the whole window
    const s = pairs.get(t.id); t.view.setBounds(s ? panes(s)[s.left === t.id ? 'left' : 'right'] : frame());
  }
  /** The bar's height (89, or 117 with the bookmarks bar) and the side panel's width; call layout() after. */
  function setFrame({ barHeight, right, left, bottom } = {}) {
    if (Number.isInteger(barHeight) && barHeight >= 0) opts.barHeight = barHeight; // 0: the bar floats over the page (full screen)
    if (Number.isInteger(right) && right >= 0) insetRight = right;
    if (Number.isInteger(left) && left >= 0) insetLeft = left;
    if (typeof bottom === 'boolean') bottomBar = bottom;
  }

  /** Tabs fill everything below the bar. Call on window resize. */
  function layout() { for (const t of tabs.values()) place(t); syncSplit(); }

  /** Starts a load. The returned promise is also pre-caught, so callers that do not await it never leak a rejection. */
  function load(t, url) {
    t.pending = url;
    t.lazy = false;
    t.view.setBackgroundColor(isHomeUrl(url) || errorOf(url) || isInternalUrl(url) ? '#09090a' : '#ffffff'); // no white flash on our pages
    const p = t.loading = t.view.webContents.loadURL(t.plugin && isHomeUrl(url) ? t.plugin.url : url);
    p.catch(() => {}); // ERR_ABORTED etc.; the tab state events still report what happened
    return p;
  }

  function wire(t) {
    const wc = t.view.webContents;
    const mine = () => tabs.get(t.id) === t && !wc.isDestroyed();
    const changed = () => { if (tabs.get(t.id) === t) emit(); };
    // every listener is recorded, so detach() can hand the page back to a ghost without closing it (pass 4.5, 17.6.4)
    t.listeners = [];
    const on = (ev, fn) => { wc.on(ev, fn); t.listeners.push([ev, fn]); };
    // registered before `changed` so the resets are reported
    on('did-navigate', (_e, url) => {
      t.favicon = undefined; t.blocked = 0;
      const err = errorOf(url), target = err ? err.url : url;
      // Drop what failed loads of this URL left behind just before it: the blank entry Chromium commits for a failed URL
      // and an older error page for it (a ⌘R retry), so "go back" leaves instead of showing the same failure again.
      setImmediate(() => {
        if (!mine()) return;
        const h = wc.navigationHistory;
        let dropped = false;
        for (let i = h.getActiveIndex(); i > 0; i = h.getActiveIndex()) {
          const prev = h.getEntryAtIndex(i - 1).url, pe = errorOf(prev);
          const stale = (err && err.kind !== 'crash' && prev === target) || (pe && pe.url === target);
          if (!stale || !h.removeEntryAtIndex(i - 1)) break;
          dropped = true;
        }
        if (dropped) changed();
      });
      if (opts.onVisit) opts.onVisit({ tabId: t.id, space: t.space, url, title: wc.getTitle(), inPage: false });
      if (opts.onNavigated) opts.onNavigated(t.id, url);
    });
    on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame && opts.onVisit) opts.onVisit({ tabId: t.id, space: t.space, url, title: wc.getTitle(), inPage: true });
    });
    on('page-title-updated', (_e, title) => { if (opts.onTitle) opts.onTitle({ tabId: t.id, space: t.space, url: wc.getURL(), title }); });
    for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) on(ev, changed);
    on('page-favicon-updated', (_e, favicons) => {
      const u = favicons.find(f => /^(https?:|data:image\/)/i.test(f)), page = wc.getURL();
      if (u) iconOf(wc, u).then(d => { if (mine() && wc.getURL() === page && d !== t.favicon) { t.favicon = d; changed(); } }, () => {});
    });
    on('context-menu', (_e, params) => { if (opts.onContextMenu) opts.onContextMenu(t.id, params); });
    // Error pages (14.4): a failed main-frame load or a crashed renderer shows pages/error.html in the same tab.
    // Certificate errors are never bypassed: with no 'certificate-error' handler Electron rejects them and the load fails here.
    on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3 || t.internal || errorOf(url)) return;
      if(t.plugin){setImmediate(()=>{if(mine())replaceView(t,HOME_URL,{fallback:true});});return;} // -3 ERR_ABORTED: replaced, stopped or a download
      setImmediate(() => { if (mine()) load(t, errorPageUrl({ kind: errorKind(code), code, url })); });
    });
    on('render-process-gone', (_e, d) => {
      if (d.reason === 'clean-exit') return;
      if(t.plugin){setImmediate(()=>{if(mine())replaceView(t,HOME_URL,{fallback:true});});return;}
      if (t.internal) { setImmediate(() => { if (mine()) load(t, INTERNAL[t.internal].url); }); return; } // an internal page just comes back
      const url = wc.getURL() || t.pending;
      if (errorOf(url)) return;
      setImmediate(() => { if (mine()) load(t, errorPageUrl({ kind: 'crash', code: d.exitCode, url })); });
    });
    // details.url on current Electron; the positional url is the deprecated fallback. Internal pages never navigate;
    // while an agent run holds the tab, its gate decides every main-frame navigation and redirect (agent.run).
    const guard = (e, url) => {
      const u = e.url || url;
      if (t.internal || t.plugin || !isAllowedUrl(u) || (t.gate && e.isMainFrame !== false && !t.gate(u))) e.preventDefault();
    };
    on('will-navigate', guard);
    on('will-redirect', guard);
    // A page leaving with unsaved changes (beforeunload): the event is synchronous, so a native sheet asks, not the bar.
    on('will-prevent-unload', e => {
      const leave = require('electron').dialog.showMessageBoxSync(opts.win, { type: 'question', buttons: ['Leave', 'Stay'],
        defaultId: 1, cancelId: 1, message: `Leave ${hostOf(wc.getURL())}?`, detail: 'Changes you made may not be saved.' }) === 0;
      if (leave) e.preventDefault();
    });
    on('input-event', (_e, i) => {
      if (GESTURES.has(i.type)) { t.gestureAt = Date.now(); focusSide(t); }
      if (opts.onInput) opts.onInput(t.id, i); // the owner clicked, scrolled or typed here: an agent working in this tab pauses (takeover)
    });
    on('focus', () => focusSide(t)); // pass D1 (25.5): a click or key in the other side of a split makes it the focused one
    // pass FS: the page asked for full screen (a video's button, F on a player) or left it (Esc, its own button, a navigation, a crash)
    on('enter-html-full-screen', () => { if (opts.onFullscreen && tabs.get(t.id) === t) opts.onFullscreen(t.id, true); });
    on('leave-html-full-screen', () => { if (opts.onFullscreen && tabs.get(t.id) === t) opts.onFullscreen(t.id, false); });
    // window.open and target=_blank: a real tab that keeps its opener (sign-in and payment pop-ups need it), at most one
    // per click or key press in the page, in the opener's space. Never from internal pages, never to settings or a file.
    wc.setWindowOpenHandler(({ url, disposition }) => {
      const blank = !url || url === 'about:blank';
      if (t.internal || t.plugin || !(blank || (isAllowedUrl(url) && !/^file:/i.test(url))) || Date.now() - (t.gestureAt || 0) > GESTURE_MS) return { action: 'deny' };
      t.gestureAt = 0;
      return {
        action: 'allow', outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: { ...tabPrefs(), sandbox: true, contextIsolation: true, nodeIntegration: false, ...PAGE_FS } },
        // o.webContents is the new page that keeps window.opener; it is absent for noopener, then the tab loads url itself
        createWindow: o => tabs.get(create({ url: blank ? 'about:blank' : url, activate: disposition !== 'background-tab', space: t.space, webContents: o.webContents, opener: t.id })).view.webContents
      };
    });
    on('before-input-event', (e, input) => {
      if (input.type === 'keyDown' && input.key === '/' && !input.meta && !input.control && !input.alt && isHomeUrl(wc.getURL())) {
        e.preventDefault();
        opts.onSlash();
      }
    });
    // pass 4.5 (17.8.3): the start page finished loading in this tab; main applies the profile's start-page prefs
    on('did-finish-load', () => { if (opts.onHomeReady && mine() && isHomeUrl(wc.getURL())) { try { opts.onHomeReady(t.id); } catch {} } });
    t.closed = new Promise((_, reject) => wc.once('destroyed', () => reject(new Error('tab closed'))));
    t.closed.catch(() => {});
    // pass D1 (25.2): picture in picture and the blocker's cosmetic filtering watch every tab's page (they add their own listeners)
    if (opts.onWebContents) { try { opts.onWebContents(t.id, wc); } catch (e) { process.stderr.write(`tab hook failed: ${e.message}\n`); } }
  }

  /**
   * New tab (home when url omitted) in `space` (default: the current one). url must already be normalized/allowed.
   * An internal page gets its own preload and the default session (an incognito window's: its in-memory one); every other tab gets its space's session and no preload.
   * Activates it unless activate:false. @returns {number} id
   */
  function create({ url = HOME_URL, activate: act = true, space, lazy = false, webContents: guest, view: adopt, opener = null } = {}) {
    const { WebContentsView } = require('electron');
    if (!sp.has(space)) space = current;
    const internal = internalOf(url); // 'settings'|'chat'|'import'|'ghosts'|null
    const open = internal && inSpace(space).find(x => x.internal === internal); // one of each internal page per space (⌘⇧T, tabs:new)
    if (open) { if (act || active == null) activate(open.id); return open.id; }
    const prefs = { ...opts.viewPrefs, ...(internal ? {} : tabPrefs()), sandbox: true, contextIsolation: true, nodeIntegration: false, ...PAGE_FS };
    if (internal) prefs.preload = INTERNAL[internal].preload;
    else if (sp.sessionFor) prefs.session = sp.sessionFor(space);
    if (internal && opts.profile && opts.profile.incognito) prefs.session = require('./incognito').uiSession(opts.profile); // 25.4: never the saved default session
    // guest: a pop-up's WebContents, already set up by Chromium from its opener (same session, no preload); it loads itself
    // adopt: a ghost tab's own view (ghost.takeOver / surface), page and session kept; Electron cannot re-wrap its WebContents
    const homePlugin = !internal && !adopt && !guest && isHomeUrl(url) && opts.profile && require('./plugins').isInitialized() ? require('./plugin-host').background(opts.profile, opts.viewPrefs) : null;
    if (!internal && !adopt && !guest && isHomeUrl(url) && opts.profile && require('./plugins').isInitialized() && !homePlugin) url = pathToFileURL(path.join(P.PAGES_DIR, 'start.html')).href;
    const view = homePlugin ? homePlugin.view : adopt && !internal ? adopt : new WebContentsView(guest && !internal ? { webContents: guest } : { webPreferences: prefs });
    const t = { id: nextId++, view, plugin: homePlugin, backgroundId: homePlugin?.id || null, pending: url, favicon: undefined, closed: null, space, internal, blocked: 0, lazy: false, gestureAt: 0, gate: null,
      opener: Number.isInteger(opener) ? opener : null }; // the tab whose page opened this one (takeover ties pop-ups to a task)
    tabs.set(t.id, t);
    const profiles = require('./profiles');
    profiles.tag(view.webContents, opts.profile || profiles.fallback()); // 17.3.2: sender -> profile
    wire(t);
    if (internal && opts.profile) require('./looks').attach(view.webContents, opts.profile, internal);
    if (internal === 'dashboard') view.setBackgroundColor('#00000000');
    view.setVisible(false);
    opts.win.contentView.addChildView(view);
    opts.raiseShell(); // the shell view must stay the topmost child
    place(t);
    if ((adopt || guest) && !internal) view.setBackgroundColor('#ffffff');
    else if (lazy && !act) t.lazy = true; // session restore: loads on first activate
    else load(t, url);
    if (t.plugin) t.plugin.view = t.view;
    if (act || (active == null && !t.lazy)) activate(t.id); else emit(); // restore activates the saved active tab itself
    return t.id;
  }

  function replaceView(t, url, {history=null,fallback=false}={}) {
    if (fsId === t.id) endFs(); // its page leaves the screen with its renderer
    const old = t.view, wc = old.webContents;
    for (const [ev, fn] of t.listeners || []) wc.removeListener(ev, fn);
    opts.win.contentView.removeChildView(old);
    if (t.plugin) t.plugin.close(); else if (!wc.isDestroyed()) wc.close();
    const home = isHomeUrl(url), plugin = !fallback && home && opts.profile && require('./plugins').isInitialized() ? require('./plugin-host').background(opts.profile, opts.viewPrefs) : null;
    t.plugin = plugin; t.backgroundId = plugin?.id || null;
    t.view = plugin ? plugin.view : new (require('electron').WebContentsView)({ webPreferences: { ...opts.viewPrefs, ...tabPrefs(), session: sp.sessionFor(t.space), sandbox: true, contextIsolation: true, nodeIntegration: false, ...PAGE_FS } });
    require('./profiles').tag(t.view.webContents, opts.profile);
    wire(t); opts.win.contentView.addChildView(t.view); place(t); t.view.setVisible(visibleIds().includes(t.id)); opts.raiseShell();
    t.lazy=false;t.pending=url;
    if(history && !plugin && t.view.webContents.navigationHistory.restore) { const restored=t.view.webContents; restored.navigationHistory.restore(history).catch(()=>{if(t.view.webContents===restored&&!restored.isDestroyed())load(t,url);}); }
    else load(t, home && !plugin ? pathToFileURL(path.join(P.PAGES_DIR, 'start.html')).href : url); emit();
  }
  function refreshBackgrounds() {
    if (!opts.profile) return;
    const store = require('./plugins').of(opts.profile), selected = store.data.background;
    const id = selected && require('./plugins').entries.has(selected) && store.state(selected).enabled && store.current(selected).manifest.provides.includes('background') ? selected : null;
    for (const t of tabs.values()) if (isHomeUrl(t.pending) || isHomeUrl(t.view.webContents.getURL())) {
      const same = id === t.backgroundId && (!id || JSON.stringify(store.current(id)) === JSON.stringify(t.plugin.snapshot));
      if (!same) replaceView(t, HOME_URL);
    }
  }

  /** Closing the last tab of the current space opens a fresh home tab there. @returns {boolean} false if unknown */
  function close(id, { quiet = false } = {}) { // quiet: a tab Dot opened for itself, not one ⌘⇧T should bring back
    const t = tabs.get(id);
    if (!t) return false;
    if (fsId === id) endFs();
    if (!quiet && opts.onClosed && alive(t)) { try { opts.onClosed({ url: stateOf(t).url, space: t.space }); } catch {} }
    const was = visibleIds(), s = dropPair(id); // a split side closing: the other side fills the frame (25.5)
    const sib = inSpace(t.space), i = sib.indexOf(t);
    tabs.delete(id);
    if (lastActive.get(t.space) === id) lastActive.delete(t.space);
    opts.win.contentView.removeChildView(t.view);
    if (t.plugin) t.plugin.close(); else t.view.webContents.close();
    if (active !== id) { if (s) showOnly(was); emit(); return true; }
    const next = (s && tabs.get(s.left === id ? s.right : s.left)) || sib[i + 1] || sib[i - 1];
    if (next) activate(next.id);
    else { active = null; create({ space: t.space }); }
    return true;
  }

  /**
   * pass 4.5 (17.6.4): take a web tab out of the strip WITHOUT closing its page, for ghost.submerge (a surfaced ghost
   * going back to being a ghost after hand back). Its listeners come off and its pop-ups are refused; the view stays in
   * the window, hidden, and the caller re-wires it. The usual neighbour (or a new home tab) takes over when it was active.
   * @returns {import('electron').WebContentsView|null} null for an unknown, internal or closed tab
   */
  function detach(id) {
    const t = tabs.get(id);
    if (!t || t.internal || !alive(t)) return null;
    if (fsId === id) endFs();
    const was = visibleIds(), s = dropPair(id), sib = inSpace(t.space), i = sib.indexOf(t), wc = t.view.webContents;
    tabs.delete(id);
    if (lastActive.get(t.space) === id) lastActive.delete(t.space);
    if (lastWeb.get(t.space) === id) lastWeb.delete(t.space);
    for (const [ev, fn] of t.listeners || []) wc.removeListener(ev, fn);
    t.listeners = [];
    t.gate = null;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    t.view.setVisible(false);
    if (active === id) {
      const next = (s && tabs.get(s.left === id ? s.right : s.left)) || sib[i + 1] || sib[i - 1];
      if (next) activate(next.id);
      else { active = null; create({ space: t.space }); }
    } else { if (s) showOnly(was); emit(); }
    return t.view;
  }

  /** Activating a tab of another space switches to that space. @returns {boolean} false if unknown */
  function activate(id) {
    const t = tabs.get(id);
    if (!t) return false;
    if (fsId != null && id !== fsId) endFs(); // a tab switch while a page is in full screen leaves it first, as in Chrome
    const previous = current, wasVisible = visibleIds();
    active = id;
    current = t.space;
    t.seenAt = ++seen;
    if (previous !== current && opts.onSpaceChange) opts.onSpaceChange(sp.labelOf(previous) || previous, sp.labelOf(current) || current);
    lastActive.set(t.space, id);
    if (!t.internal) lastWeb.set(t.space, id);
    showOnly(wasVisible);
    t.view.webContents.focus();
    opts.onActive(id);
    emit();
    return true;
  }
  /** The tabs on screen: the active one, plus its split partner (25.5). */
  function visibleIds() { if (fsId != null) return [fsId]; const s = shownPair(); return s ? [s.left, s.right] : active == null ? [] : [active]; }
  /** Shows exactly visibleIds() (a restored tab loads when first shown); tabs that stop showing hear it first. */
  function showOnly(wasVisible) {
    const shown = visibleIds();
    for (const x of shown) { const v = tabs.get(x); if (v && v.lazy) load(v, v.pending); }
    // pass D1 (25.2): tabs that stop being visible hear it before their view hides (auto picture in picture)
    if (opts.onDeactivate) for (const x of wasVisible) if (!shown.includes(x) && tabs.has(x)) { try { opts.onDeactivate(x); } catch {} }
    for (const x of tabs.values()) x.view.setVisible(shown.includes(x.id));
    syncSplit();
  }

  /** pass D1 (25.2): event-driven TabState fields (video, pip); anything else is ignored. @returns {boolean} false if unknown */
  function setMeta(id, patch) {
    const t = tabs.get(id);
    if (!t || !patch || typeof patch !== 'object') return false;
    const next = { ...(t.meta || {}) };
    for (const k of META_KEYS) if (typeof patch[k] === 'boolean') next[k] = patch[k];
    if (JSON.stringify(next) !== JSON.stringify(t.meta || {})) { t.meta = next; if (t.space === current) emit(); }
    return true;
  }

  /**
   * pass FS (ARCHITECTURE.md 27): id's page is in full screen: its view fills the whole window above every other view, and
   * every other tab (a split's other side too) hides without onDeactivate, so nothing pops out. null puts the layout back.
   * @returns {boolean} false for a tab that is not on screen
   */
  function setFullscreen(id) {
    if (id != null && (!tabs.has(id) || !alive(tabs.get(id)) || !visibleIds().includes(id))) return false;
    const was = fsId != null ? tabs.get(fsId) : null, kids = opts.win.contentView.children || [];
    if (id != null && fsId == null) fsAt = kids.indexOf(tabs.get(id).view);
    fsId = id ?? null;
    for (const t of tabs.values()) { place(t); t.view.setVisible(visibleIds().includes(t.id)); }
    syncSplit();
    if (fsId != null) opts.win.contentView.addChildView(tabs.get(fsId).view); // above the bar, the rail, the chat panel, ghosts and transitions
    else if (was) { if (fsAt >= 0) opts.win.contentView.addChildView(was.view, fsAt); opts.raiseShell(); }
    return true;
  }
  /** Main ends the full screen (its layout, then the page); without main's hook only the layout comes back. */
  function endFs() { const f = fsId; if (opts.onFullscreenEnd) { try { opts.onFullscreenEnd(f); } catch {} } if (fsId === f) setFullscreen(null); }

  // ---- split view (pass D1, ARCHITECTURE.md 25.5): two tabs of one space side by side; `active` is the focused side ----
  const SPLIT_GAP = 6, MIN_PANE = 240;
  const pairs = new Map(); // tab id -> its pair {left, right, ratio}; both members map to the same object
  let splitter = null, dragging = false, lastSplit = 'null', seen = 0;
  let fsId = null, fsAt = -1; // pass FS: the tab whose page is in full screen, and where its view sat among the window's views
  /** 0.2–0.8, and neither pane under 240 px of `avail` when that fits (else the middle). */
  const clampRatio = (r, avail) => {
    const lo = Math.max(0.2, MIN_PANE / avail), hi = Math.min(0.8, 1 - MIN_PANE / avail);
    return lo > hi ? 0.5 : Math.round(Math.min(hi, Math.max(lo, r)) * 1000) / 1000;
  };
  const avail = () => Math.max(0, frame().width - SPLIT_GAP);
  /** The pair's two panes and the gap between them (the splitter), in window pixels. */
  function panes(s) {
    const f = frame(), a = Math.max(0, f.width - SPLIT_GAP), gap = f.width - a, lw = Math.round(a * clampRatio(s.ratio, a));
    return { left: { ...f, width: lw }, gap: { ...f, x: f.x + lw, width: gap }, right: { ...f, x: f.x + lw + gap, width: a - lw } };
  }
  /** The split on screen: the active tab's pair, if it has one. */
  const shownPair = () => (fsId == null && active != null && pairs.get(active)) || null; // a page in full screen hides its split
  /** Ends the pair holding id (both tabs stay, each placed to fill the frame). @returns {object|null} the old pair */
  function dropPair(id) {
    const s = pairs.get(id);
    if (!s) return null;
    pairs.delete(s.left); pairs.delete(s.right);
    for (const x of [s.left, s.right]) { const t = tabs.get(x); if (t) place(t); }
    return s;
  }
  /** Moves tab x to just after tab y in the strip (Map insertion order is tab order). */
  function moveAfter(x, y) {
    const tx = tabs.get(x), all = [...tabs.values()].filter(t => t !== tx);
    all.splice(all.indexOf(tabs.get(y)) + 1, 0, tx);
    tabs.clear();
    for (const t of all) tabs.set(t.id, t);
  }
  /** a = left, b = right; either may already be in a split (it re-pairs). focus defaults to the active one of the two,
   *  else left. activate:false (session restore) pairs them without showing them, unless one is on screen already.
   *  @returns {{ok:true, left:number, right:number}|{ok:false, error:string, message?:string}} */
  function split(a, b, { ratio = 0.5, focus, activate: act = true } = {}) {
    const ta = tabs.get(a), tb = tabs.get(b);
    if (!ta || !tb || !alive(ta) || !alive(tb)) return { ok: false, error: 'no-tab', message: 'that tab is gone' };
    if (a === b || ta.space !== tb.space) return { ok: false, error: 'bad-input', message: 'pick two tabs of one space' };
    const was = visibleIds();
    dropPair(a); dropPair(b);
    const s = { left: a, right: b, ratio: clampRatio(typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : 0.5, avail()) };
    pairs.set(a, s); pairs.set(b, s);
    moveAfter(b, a);
    place(ta); place(tb);
    if (act) activate(focus === 'right' ? b : focus === 'left' ? a : active === b ? b : a);
    else { showOnly(was); emit(); }
    return { ok: true, left: a, right: b };
  }
  /** Ends id's split, both tabs stay; id goes out of view and the other side fills the frame. @returns {boolean} */
  function unsplit(id) {
    const s = pairs.get(id);
    if (!s) return false;
    const was = visibleIds(), other = s.left === id ? s.right : s.left;
    dropPair(id);
    if (active === id && was.includes(other)) activate(other);
    else { showOnly(was); emit(); }
    return true;
  }
  /** The two sides change places (the divider stays where it is). @returns {boolean} */
  function swapSplit(id) {
    const s = pairs.get(id);
    if (!s) return false;
    [s.left, s.right] = [s.right, s.left];
    moveAfter(s.right, s.left);
    for (const x of [s.left, s.right]) place(tabs.get(x));
    syncSplit(); emit();
    return true;
  }
  /** @returns {number|null} the clamped ratio, null when id is in no split or r is not a number */
  function setSplitRatio(id, r) {
    const s = pairs.get(id);
    if (!s || typeof r !== 'number' || !Number.isFinite(r)) return null;
    s.ratio = clampRatio(r, avail());
    for (const x of [s.left, s.right]) place(tabs.get(x));
    syncSplit(); emitSoon(); // a drag sends many: the tab list (and the session save) hears the last one
    return s.ratio;
  }
  /** @returns {{left:number, right:number, ratio:number}|null} */
  function splitOf(id) { const s = pairs.get(id); return s ? { left: s.left, right: s.right, ratio: s.ratio } : null; }
  /** TabState.split for a member: {with, side, ratio} */
  function splitState(id) { const s = splitOf(id); return s ? { with: s.left === id ? s.right : s.left, side: s.left === id ? 'left' : 'right', ratio: s.ratio } : undefined; }
  /** The splitter view covers the content frame while dragging (so its ratio is clientX / innerWidth). @returns {boolean} */
  function splitDrag(on) {
    if (on && !shownPair()) return false;
    const was = dragging;
    dragging = !!on;
    if (on) { opts.win.contentView.addChildView(splitterView()); opts.raiseShell(); } // above both panes, below the bar
    else if (was) { const t = tabs.get(active); if (t && alive(t)) t.view.webContents.focus(); } // keys go back to the focused side
    syncSplit();
    return true;
  }
  /** True for this window's splitter view (main.handle counts it as a shell sender). */
  function isSplitter(wc) { return !!wc && !!splitter && !splitter.webContents.isDestroyed() && wc === splitter.webContents; }
  /** The other side of the split on screen got a click, a key or focus: it becomes the focused (active) side. */
  function focusSide(t) { if (active !== t.id && tabs.get(t.id) === t && visibleIds().includes(t.id)) activate(t.id); }
  /** The current space's most recently shown tab outside `exclude`, else its first one. @returns {number|null} */
  function recentTab(exclude = []) {
    let best = null;
    for (const t of inSpace(current)) if (!exclude.includes(t.id) && (!best || (t.seenAt || 0) > (best.seenAt || 0))) best = t;
    return best ? best.id : null;
  }
  /** The divider: a trusted shell view (index.html?split=1), made when a split first shows. */
  function splitterView() {
    if (splitter && !splitter.webContents.isDestroyed()) return splitter;
    const { WebContentsView } = require('electron'), profiles = require('./profiles');
    const v = splitter = new WebContentsView({ webPreferences: { ...opts.viewPrefs, preload: path.join(__dirname, 'preload-shell.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const wc = v.webContents;
    v.setBackgroundColor('#00000000');
    profiles.tag(wc, opts.profile || profiles.fallback());
    if (opts.profile) require('./looks').attach(wc, opts.profile, 'shell');
    wc.on('will-navigate', e => e.preventDefault());
    wc.on('will-redirect', e => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('did-finish-load', () => { if (!wc.isDestroyed()) wc.send('split:update', { split: splitPayload() }); });
    // a dead divider must not cover the panes: the drag ends and the page comes back
    wc.on('render-process-gone', (_e, d) => { if (d.reason === 'clean-exit') return; dragging = false; syncSplit(); setImmediate(() => { if (!wc.isDestroyed()) wc.reload(); }); });
    v.setVisible(false);
    v.setBounds(shownPair() ? panes(shownPair()).gap : frame()); // sized before the first load (an offscreen view keeps its first size)
    opts.win.contentView.addChildView(v);
    opts.raiseShell();
    wc.loadFile(path.join(__dirname, 'shell', 'index.html'), { query: { split: '1' } }).catch(() => {});
    return v;
  }
  /** split:update payload (x and width in window pixels), or null when no split is on screen. */
  function splitPayload() {
    const s = shownPair();
    if (!s) return null;
    const p = panes(s);
    return { left: { id: s.left, x: p.left.x, width: p.left.width }, right: { id: s.right, x: p.right.x, width: p.right.width },
      ratio: s.ratio, focused: active === s.left ? 'left' : 'right', dragging };
  }
  /** The splitter follows the split on screen; onSplit and the splitter hear every change. */
  function syncSplit() {
    const s = shownPair();
    if (!s) dragging = false;
    if (s) { const v = splitterView(); v.setBounds(dragging ? frame() : panes(s).gap); v.setVisible(true); }
    else if (splitter && !splitter.webContents.isDestroyed()) splitter.setVisible(false);
    const state = splitPayload(), json = JSON.stringify(state);
    if (json === lastSplit || !managers.has(m)) return;
    lastSplit = json;
    if (splitter && !splitter.webContents.isDestroyed()) splitter.webContents.send('split:update', { split: state });
    if (opts.onSplit) { try { opts.onSplit(state); } catch {} }
  }

  /** Show a space (by id): its last active tab, else its first, else a new home tab there. @returns {boolean} false if unknown */
  function setSpace(name) {
    if (!sp.has(name)) return false;
    if (name === current && active != null) return true;
    const last = tabs.get(lastActive.get(name));
    const t = last && last.space === name && alive(last) ? last : inSpace(name)[0];
    if (t) return activate(t.id);
    create({ space: name });
    return true;
  }

  const withTab = (id, fn) => { const t = tabs.get(id); if (!t) return false; fn(t.view.webContents, t); return true; };
  /** url must already be normalized/allowed. Never loads web content into an internal view or an internal page into a web view. */
  function navigate(id, url) {
    const t = tabs.get(id);
    if (!t) return false;
    const ik = internalOf(url);
    if (ik) { if (t.internal !== ik) openInternal(ik); return true; } // internal pages never load in a web view
    if (t.internal) { // web content never loads in an internal view: a new tab takes its place, and its side of a split
      const s = pairs.get(id), n = create({ url, space: t.space, activate: !s });
      if (s) {
        const was = visibleIds();
        pairs.delete(id); pairs.set(n, s); s[s.left === id ? 'left' : 'right'] = n;
        moveAfter(n, id); place(tabs.get(n));
        if (active === id) activate(n); else { showOnly(was); emit(); }
      }
      close(id); return true;
    }
    t.boundaryForward=[];
    if (t.plugin && !isHomeUrl(url) || !t.plugin && isHomeUrl(url) && !isHomeUrl(t.pending)) {
      const before=rendererState(t);
      afterUnload(t,url,()=>{t.boundaryBack=(t.boundaryBack||[]).concat(before).slice(-20);replaceView(t,url);});return true;
    }
    load(t, url);
    return true;
  }
  function rendererState(t) {
    const wc=t.view.webContents,home=isHomeUrl(wc.getURL()||t.pending),history=wc.navigationHistory;
    let saved=null;
    if(!home&&history.getAllEntries){const all=history.getAllEntries(),index=history.getActiveIndex(),start=Math.max(0,index-99);saved={entries:all.slice(start,start+100),index:index-start};}
    return {url:home?HOME_URL:wc.getURL()||t.pending,history:saved};
  }
  function afterUnload(t,url,commit) {
    const wc=t.view.webContents;
    // Let Chromium run the existing beforeunload sheet before replacing a web renderer with a home sandbox.
    if(!t.plugin&&!isHomeUrl(wc.getURL()||t.pending)&&isHomeUrl(url)) {
      wc.loadURL('about:blank').then(()=>{if(tabs.get(t.id)===t&&t.view.webContents===wc&&!wc.isDestroyed()&&wc.getURL()==='about:blank')commit();}).catch(()=>{});
    } else commit();
  }
  function historyStep(id,dir) { return withTab(id,(wc,t)=>{
    const native=wc.navigationHistory,back=dir==='back',can=back?native.canGoBack():native.canGoForward();
    if(can){back?native.goBack():native.goForward();return;}
    const key=back?'boundaryBack':'boundaryForward',other=back?'boundaryForward':'boundaryBack',target=t[key]?.at(-1),before=rendererState(t);
    if(target)afterUnload(t,target.url,()=>{t[key].pop();t[other]=(t[other]||[]).concat(before).slice(-20);replaceView(t,target.url,{history:target.history});});
  }); }
  function back(id) { return historyStep(id,'back'); }
  function forward(id) { return historyStep(id,'forward'); }
  /** On an error page, reload retries the URL that failed. */
  function reload(id) {
    return withTab(id, (wc, t) => { const err = errorOf(wc.getURL()); if (err && isAllowedUrl(err.url)) load(t, err.url); else wc.reload(); });
  }

  /** The named internal tab of the current space (activated), else a new one. @returns {number} id */
  function openInternal(name) {
    if (!Object.hasOwn(INTERNAL, name)) throw new Error('unknown internal page');
    const t = inSpace(current).find(x => x.internal === name);
    if (t) { activate(t.id); return t.id; }
    return create({ url: INTERNAL[name].url });
  }

  /** "@2" = 2nd tab of the current space's strip; "@word" = first tab there whose title or host contains word. @returns {number|null} */
  function resolveRef(ref) {
    const mine = inSpace(current), r = String(ref).replace(/^@/, '').toLowerCase();
    if (!r) return null;
    if (/^\d+$/.test(r)) return (mine[Number(r) - 1] || {}).id ?? null;
    const hit = mine.find(t => { const s = stateOf(t); return s.title.toLowerCase().includes(r) || hostOf(s.url).toLowerCase().includes(r); });
    return hit ? hit.id : null;
  }

  // ---- hooks for main-process modules (never hand these to the agent) ----

  function tabOfWc(wcOrId) {
    const wid = typeof wcOrId === 'number' ? wcOrId : wcOrId && !wcOrId.isDestroyed() ? wcOrId.id : null;
    if (wid == null) return null;
    for (const t of tabs.values()) if (alive(t) && t.view.webContents.id === wid) return t;
    return null;
  }
  function idOf(wc) { const t = tabOfWc(wc); return t ? t.id : null; }
  function spaceOf(id) { const t = tabs.get(id); return t ? t.space : null; }
  function wcOf(id) { const t = tabs.get(id); return t && alive(t) ? t.view.webContents : null; }
  function noteBlocked(webContentsId) { const t = tabOfWc(webContentsId); if (t) { t.blocked++; if (t.space === current) emitSoon(); } }
  function refresh() { emit(); }
  function internalContents(name) {
    return [...tabs.values()].filter(t => t.internal === name && alive(t)).map(t => t.view.webContents)
      .concat([...(docked.get(name) || [])].filter(wc => !wc.isDestroyed()));
  }
  function dockView(name, wc) {
    if (!Object.hasOwn(INTERNAL, name)) throw new Error('unknown internal page');
    if (!docked.has(name)) docked.set(name, new Set());
    docked.get(name).add(wc);
    wc.once('destroyed', () => { const set = docked.get(name); if (set) set.delete(wc); }); // dispose() may have cleared it already
  }
  function lastWebTab() {
    const a = tabs.get(active);
    if (a && !a.internal) return a.id;
    const t = tabs.get(lastWeb.get(current));
    return t && alive(t) && t.space === current && !t.internal ? t.id : null;
  }
  function downloadStarted(wc) {
    const t = tabOfWc(wc);
    const blank = () => { const u = t.view.webContents.getURL(); return !u || u === 'about:blank'; };
    if (t && !t.internal && blank()) setImmediate(() => { if (tabs.get(t.id) === t && alive(t) && blank()) close(t.id); });
  }
  /** True only for an IPC event from the main frame of this window's internal tab (or docked view) of this kind showing its own page file. */
  function isInternalSender(e, name) {
    const t = tabOfWc(e && e.sender);
    const f = e && e.senderFrame;
    const ours = t ? t.internal === name : !!e && !!e.sender && !!(docked.get(name) || new Set()).has(e.sender);
    return ours && !!f && f === e.sender.mainFrame && internalOf(f.url) === name;
  }
  /** A WebContents is one of this window's tabs or docked views. */
  function owns(wc) {
    if (!wc) return false;
    if (tabOfWc(wc)) return true;
    for (const set of docked.values()) if (set.has(wc)) return true;
    return false;
  }

  // ---- home bridge ----

  /** In the current space: active tab if it is home, else first home tab, else (create:true) a new home tab. @returns {number|null} */
  function homeTab({ create: make = false } = {}) {
    const isHome = t => isHomeUrl(t.view.webContents.getURL() || t.pending);
    const a = tabs.get(active);
    if (a && isHome(a)) return a.id;
    for (const t of inSpace(current)) if (isHome(t)) return t.id;
    return make ? create() : null;
  }

  /** Resolves true once loaded, false on timeout; rejects if the tab is closed. Starts a restored tab that never loaded. */
  function waitLoad(t, ms) {
    const wc = t.view.webContents;
    if (wc.isDestroyed()) return Promise.reject(new Error('tab closed'));
    if (t.lazy) load(t, t.pending);
    if (!wc.isLoading() && wc.getURL()) return Promise.resolve(true);
    let timer;
    return Promise.race([
      new Promise(resolve => { wc.once('did-stop-loading', () => resolve(true)); timer = setTimeout(resolve, ms, false); }),
      t.closed
    ]).finally(() => clearTimeout(timer));
  }

  /** Waits for the tab's load (<= LOAD_WAIT_MS), then returns window.dotState(). @returns {Promise<HomeState>} */
  async function homeState(id) {
    const t = tabs.get(id);
    if (!t) throw codeErr('no-home', 'no home tab');
    if (!await waitLoad(t, LOAD_WAIT_MS)) throw codeErr('timeout', 'home page did not load');
    const s = await t.view.webContents.executeJavaScript("typeof dotRun==='function'&&typeof dotState==='function'?dotState():null");
    if (!s) throw codeErr('no-home', 'start page bridge missing');
    return s;
  }

  /** text must already be an exact command from homeState().commands. Calls window.dotRun(text). */
  async function homeRun(id, text) {
    const t = tabs.get(id);
    if (!t) throw codeErr('no-home', 'no home tab');
    if (t.plugin && ['/home','/work','/personal','/studio'].includes(text)) { t.plugin.context = {from:t.plugin.context.to || 'home',to:text.slice(1)}; t.plugin.update(); }
    await t.view.webContents.executeJavaScript(`window.dotRun(${JSON.stringify(text)})`);
  }

  // ---- agent page adapter ----

  /**
   * Narrow handle the agent uses to touch a tab. The agent never sees the WebContents itself.
   * null for an unknown tab and for internal pages (the agent never reads or drives settings).
   * @returns {{ isHome:boolean, url:()=>string, title:()=>string, exec:(code:string)=>Promise<any>, setGate:(fn:Function|null)=>void,
   *             navigate:(input:string)=>Promise<{ok:boolean, url?:string, error?:string}> } | null}
   */
  function pageFor(id) {
    const t = tabs.get(id);
    if (!t || t.internal) return null;
    // the tab's current page: leaving the start page swaps the view (replaceView), so it is read on every call
    const W = () => t.view.webContents;
    const alive = () => { if (W().isDestroyed() || tabs.get(id) !== t) throw new Error('tab closed'); };
    // a page stuck in alert() or a slow load must not hang the agent forever (stop only aborts the agent's wait)
    const bounded = p => {
      let timer;
      return Promise.race([p, t.closed, new Promise((_, rej) => { timer = setTimeout(rej, AGENT_WAIT_MS, codeErr('timeout', 'page did not respond')); })])
        .finally(() => clearTimeout(timer));
    };
    return {
      tabId: id,
      get isHome() { const wc = W(); return !wc.isDestroyed() && isHomeUrl(wc.getURL() || t.pending); },
      url: () => (W().isDestroyed() ? '' : W().getURL()),
      title: () => (W().isDestroyed() ? '' : W().getTitle()),
      async exec(code) {
        alive();
        if (t.lazy) await waitLoad(t, AGENT_WAIT_MS); // an @-mentioned tab restored but never shown
        return bounded(W().executeJavaScriptInIsolatedWorld(1001, [{ code: String(code) }], true));
      },
      /** fn(url) -> boolean decides every main-frame navigation and redirect in this tab; null removes it. */
      setGate(fn) { t.gate = typeof fn === 'function' ? fn : null; },
      async navigate(input) {
        alive();
        const n = norm(String(input));
        if (!n.ok) return n;
        if (n.internal || isInternalUrl(n.url)) return fail('blocked-url');
        try {
          if (t.plugin && !n.home) { // the start page is its own view: leave it as the bar does (a new view), then wait for the page
            const before = t.view;
            navigate(id, n.url);
            await new Promise(r => { const i = setInterval(() => { if (t.view !== before || tabs.get(id) !== t) { clearInterval(i); r(); } }, 40); setTimeout(() => { clearInterval(i); r(); }, AGENT_WAIT_MS); });
            alive();
            await bounded(t.loading);
          } else await bounded(load(t, n.url));
        } catch (e) { // ERR_ABORTED = replaced by a redirect or a client-side navigation: still a success
          alive();
          if (e.code !== 'ERR_ABORTED') return { ok: false, error: e.code === 'timeout' ? 'timeout' : 'load-failed', url: W().getURL() };
        }
        return { ok: true, url: n.home ? HOME_LABEL : W().getURL() };
      }
    };
  }

  /** For shot.js only (screen capture). Never hand this to the agent. @returns {import('electron').WebContentsView|null} */
  function viewOf(id) { const t = tabs.get(id); return t ? t.view : null; }

  /** The window closed: close every tab's page (a BaseWindow does not) and forget this manager. Save the session first. */
  function dispose() {
    managers.delete(m);
    clearTimeout(emitTimer);
    for (const t of tabs.values()) { try { if (t.plugin) t.plugin.close(); else if (alive(t)) t.view.webContents.close(); } catch {} }
    try { if (splitter && !splitter.webContents.isDestroyed()) splitter.webContents.close(); } catch {}
    tabs.clear();
    docked.clear();
    pairs.clear();
  }

  const m = {
    profile: o.profile || null, spaces: sp,
    normalizeInput: norm,
    /** this window's search engine (its profile's); false (and unchanged) for a bad template */
    setSearchTemplate(t) { if (!validTemplate(t)) return false; template = t; return true; },
    list, listAll, activeId, currentSpace, setSpace, create, close, activate, navigate, back, forward, reload, layout, setFrame,
    dockView, lastWebTab, openInternal, openSettings: () => openInternal('settings'), openChat: () => openInternal('chat'),
    openImport: () => openInternal('import'), openGhosts: () => openInternal('ghosts'), resolveRef, spaceOf, wcOf, refresh,
    settingsContents: () => internalContents('settings'), internalContents, isSettingsSender: e => isInternalSender(e, 'settings'),
    isInternalSender, homeTab, homeState, homeRun, pageFor, viewOf, detach, openerOf: id => (tabs.get(id) || {}).opener ?? null,
    refreshBackgrounds, idOf, noteBlocked, downloadStarted, owns, has: id => tabs.has(id), dispose,
    setMeta, split, unsplit, swapSplit, setSplitRatio, splitOf, splitDrag, isSplitter, recentTab, // pass D1 (25.2, 25.5)
    setFullscreen, fullscreenId: () => fsId // pass FS (27)
  };
  managers.add(m);
  return m;
}

/** The TabManager of P's window, or null while it has none (17.3.1). */
function of(P) {
  if (!P) return null;
  for (const m of managers) if (m.profile && m.profile.id === P.id) return m;
  return null;
}
/** The TabManager holding a tab id or a WebContents (tab or docked view). Global: a tab id or WebContents names its window. */
function managerOf(wcOrTabId) {
  if (wcOrTabId == null) return null;
  for (const m of managers) if (typeof wcOrTabId === 'number' ? m.has(wcOrTabId) : m.owns(wcOrTabId)) return m;
  return null;
}
/** Tab id of a WebContents (or webContents id), in any window. @returns {number|null} */
function idOf(wc) { for (const m of managers) { const id = m.idOf(wc); if (id != null) return id; } return null; }
/** Counts one blocked request on the page in that WebContents (blocker.js); its bar hears about it within 250 ms. */
function noteBlocked(webContentsId) { for (const m of managers) m.noteBlocked(webContentsId); }
/** downloads.js: a tab whose first navigation became a download has nothing to show, so it closes (as in Chrome). */
function downloadStarted(wc) { const m = managerOf(wc); if (m) m.downloadStarted(wc); }
/** True only for an IPC event from the main frame of an internal tab (or docked view) of this kind showing its own page file. */
function isInternalSender(e, name) { const m = managerOf(e && e.sender); return !!m && m.isInternalSender(e, name); }
/** True only for an IPC event from the main frame of a settings tab that shows pages/settings.html. */
function isSettingsSender(e) { return isInternalSender(e, 'settings'); }

// ---- deprecated (pass 4.5): pass 4's module-level instance functions, for callers not yet given a profile. ----
// Each goes to the focused (fallback) profile's window, else the first window; a tab id goes to the window that holds it.
function focused() {
  let P = null;
  try { P = require('./profiles').fallback(); } catch {}
  return (P && of(P)) || managers.values().next().value || null;
}
const noWindow = () => { throw codeErr('no-window', 'no window is open'); };
const viaFocus = (name, none) => (...a) => { const m = focused(); return m ? m[name](...a) : typeof none === 'function' ? none() : none; };
const viaTab = (name, none) => (id, ...a) => { const m = managerOf(id) || focused(); return m ? m[name](id, ...a) : typeof none === 'function' ? none() : none; };
const noHome = () => { throw codeErr('no-home', 'no home tab'); };

/** deprecated (pass 4.5): the first window's manager; use createManager(opts). @returns {object} TabManager */
function init(o) { return createManager(o); }

module.exports = {
  of, createManager, managerOf, init,
  PROJECT_DIR, HOME_URL, HOME_LABEL, SETTINGS_URL, SETTINGS_LABEL, SEARCH_URL,
  CHAT_URL, CHAT_LABEL, IMPORT_URL, IMPORT_LABEL, GHOSTS_URL, GHOSTS_LABEL,
  normalizeInput, isAllowedUrl, isHomeUrl, isSettingsUrl, isInternalUrl, internalOf, setSearchTemplate, errorPageUrl, errorOf, errorKind,
  idOf, noteBlocked, downloadStarted, isSettingsSender, isInternalSender,
  // deprecated delegates (pass 4.5)
  create: viaFocus('create', noWindow), list: viaFocus('list', () => ({ tabs: [], activeId: null, space: 'home', spaceLabel: 'home', spaces: [] })),
  listAll: viaFocus('listAll', () => ({ current: 'home', spaces: {} })), activeId: viaFocus('activeId', null),
  currentSpace: viaFocus('currentSpace', 'home'), setSpace: viaFocus('setSpace', false), layout: viaFocus('layout'),
  setFrame: viaFocus('setFrame'), dockView: viaFocus('dockView', noWindow), lastWebTab: viaFocus('lastWebTab', null),
  openInternal: viaFocus('openInternal', noWindow), openSettings: viaFocus('openSettings', noWindow), openChat: viaFocus('openChat', noWindow),
  openImport: viaFocus('openImport', noWindow), openGhosts: viaFocus('openGhosts', noWindow), resolveRef: viaFocus('resolveRef', null),
  refresh: viaFocus('refresh'), settingsContents: viaFocus('settingsContents', () => []), internalContents: viaFocus('internalContents', () => []),
  homeTab: viaFocus('homeTab', null),
  close: viaTab('close', false), activate: viaTab('activate', false), navigate: viaTab('navigate', false), back: viaTab('back', false),
  forward: viaTab('forward', false), reload: viaTab('reload', false), spaceOf: viaTab('spaceOf', null), wcOf: viaTab('wcOf', null),
  homeState: viaTab('homeState', noHome), homeRun: viaTab('homeRun', noHome), pageFor: viaTab('pageFor', null),
  viewOf: viaTab('viewOf', null), detach: viaTab('detach', null)
};

// `npm run check` (node tabs.js): assert-based self-check of the URL rules. No Electron needed.
if (require.main === module) {
  const assert = require('node:assert');
  const ok = (input, url, home = false) => assert.deepStrictEqual(normalizeInput(input), { ok: true, url, home }, input);
  const no = (input, error) => assert.deepStrictEqual(normalizeInput(input), { ok: false, error }, input);
  const proj = pathToFileURL(PROJECT_DIR).href;
  // 1 home, 1b settings
  ok('', HOME_URL, true); ok('  dot://home ', HOME_URL, true); ok('about:home', HOME_URL, true);
  assert.deepStrictEqual(normalizeInput('dot://Settings'), { ok: true, url: SETTINGS_URL, home: false, internal: 'settings' });
  // 2 commands
  no('/time dusk', 'command'); no('/', 'command');
  // 3 http(s)
  ok('https://example.com/a?b=1', 'https://example.com/a?b=1'); ok('HTTP://Example.com', 'http://example.com/');
  no('http://', 'bad-input');
  // 4 file: inside the project only
  ok(proj + '/gallery.html', proj + '/gallery.html');
  ok(pathToFileURL(HOME_FILE).href + '?time=night', pathToFileURL(HOME_FILE).href + '?time=night&embed=1', true);
  no('file:///etc/passwd', 'blocked-url'); no(proj + '/../secret.txt', 'blocked-url'); no(proj + '/%2e%2e/x', 'blocked-url');
  no(proj + '-evil/x.html', 'blocked-url'); no('file://remote-host/x', 'blocked-url');
  // 5 localhost / IPv4
  ok('localhost:4173/road.html', 'http://localhost:4173/road.html'); ok('127.0.0.1', 'http://127.0.0.1/');
  // 6 name.tld
  ok('example.com', 'https://example.com/'); ok('news.ycombinator.com/item?id=1', 'https://news.ycombinator.com/item?id=1');
  ok('example.com:8080', 'https://example.com:8080/');
  // 7 other schemes
  for (const s of ['javascript:alert(1)', 'data:text/html,hi', 'chrome://settings', 'about:blank', 'view-source:https://x.com', 'mailto:a@b.co', 'dot://evil']) no(s, 'blocked-url');
  // 8 search, with the engine template from the settings
  ok('what is dot art', SEARCH_URL + 'what%20is%20dot%20art'); ok('3.14', SEARCH_URL + '3.14');
  ok('note: buy milk', SEARCH_URL + encodeURIComponent('note: buy milk')); ok('me@example.com', SEARCH_URL + encodeURIComponent('me@example.com'));
  for (const bad of ['http://x.com/?q=%s', 'https://x.com/', 'https://x.com/%s/%s', 'javascript:%s', 42]) assert.ok(!setSearchTemplate(bad), String(bad));
  assert.ok(setSearchTemplate('https://kagi.com/search?q=%s'));
  ok('$& dots', 'https://kagi.com/search?q=' + encodeURIComponent('$& dots'));
  assert.ok(setSearchTemplate(SEARCH_URL + '%s'));
  no('x'.repeat(MAX_INPUT + 1), 'bad-input'); no(42, 'bad-input');
  // isAllowedUrl
  for (const u of ['https://a.com', 'http://localhost:4173/x', HOME_URL, proj + '/cars/car-retro.js', SETTINGS_URL, ERROR_URL]) assert.ok(isAllowedUrl(u), u);
  for (const u of ['file:///etc/passwd', proj + '/../x', 'javascript:alert(1)', 'data:text/html,x', 'chrome://gpu', 'about:blank', 'nonsense', '', 'dot://settings']) assert.ok(!isAllowedUrl(u), u);
  assert.ok(isHomeUrl(HOME_URL) && isHomeUrl(pathToFileURL(HOME_FILE).href) && !isHomeUrl(proj + '/gallery.html'));
  assert.ok(isSettingsUrl(SETTINGS_URL) && !isSettingsUrl(HOME_URL));
  // error pages round trip
  const e = errorPageUrl({ kind: 'dns', code: -105, url: 'https://nope.invalid/a?b=1&c=2' });
  assert.deepStrictEqual(errorOf(e), { kind: 'dns', code: -105, url: 'https://nope.invalid/a?b=1&c=2' });
  assert.strictEqual(errorOf(errorPageUrl({ kind: 'evil', code: 'x', url: 'u' })).kind, 'failed');
  assert.strictEqual(errorOf('https://a.com/pages/error.html?kind=dns'), null);
  assert.deepStrictEqual([-106, -105, -201, -2].map(errorKind), ['offline', 'dns', 'cert', 'failed']);
  // per-window search engines: an explicit template wins, a bad one falls back to the module default
  assert.strictEqual(normalizeInput('a b', 'https://kagi.com/search?q=%s').url, 'https://kagi.com/search?q=a%20b');
  assert.strictEqual(normalizeInput('a b', 'http://bad/%s').url, SEARCH_URL + 'a%20b');

  // ---- TabManagers (17.3.1): two windows with fake views (Electron is faked in the module cache for this check only)
  let wcSeq = 100;
  class FakeView {
    constructor(o = {}) {
      this.prefs = o.webPreferences || {};
      const ev = {}, wc = this.webContents = { id: ++wcSeq, url: '', destroyed: false, mainFrame: {}, sent: [],
        on: (n, fn) => { (ev[n] = ev[n] || []).push(fn); }, once: (n, fn) => { (ev[n] = ev[n] || []).push(fn); },
        removeListener: (n, fn) => { ev[n] = (ev[n] || []).filter(f => f !== fn); }, listeners: n => ev[n] || [],
        emit: (n, ...a) => { for (const fn of [...(ev[n] || [])]) fn(...a); },
        isDestroyed: () => wc.destroyed, getURL: () => wc.url, getTitle: () => '', isLoading: () => false, focus() {},
        navigationHistory: { canGoBack: () => false, canGoForward: () => false }, getZoomFactor: () => 1, setWindowOpenHandler() {},
        loadURL: u => { wc.url = u; return Promise.resolve(); }, loadFile: (f, q) => { wc.url = f; wc.query = q; return Promise.resolve(); },
        send: (ch, d) => wc.sent.push([ch, d]), reload() {},
        close: () => { wc.destroyed = true; for (const fn of ev.destroyed || []) fn(); } };
      wc.mainFrame = { url: '' };
      this.visible = false;
    }
    setVisible(v) { this.visible = v; } setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; } setBackgroundColor() {}
  }
  require.cache[require.resolve('electron')] = { id: 'electron', filename: require.resolve('electron'), loaded: true, exports: { WebContentsView: FakeView } };
  const size = [800, 600], win = { getContentSize: () => size, contentView: { children: [],
    addChildView(v, i) { const c = this.children.filter(x => x !== v); c.splice(i ?? c.length, 0, v); this.children = c; }, removeChildView(v) { this.children = this.children.filter(x => x !== v); } } };
  const mkSpaces = (ids, PA) => { const l = ids.map(id => ({ id, name: id.toUpperCase() })); return { ids: () => l.map(x => x.id), list: () => l.map(x => ({ ...x })),
    has: id => l.some(x => x.id === id), defaultId: () => l[0].id, add: id => l.push({ id, name: id }), sessionFor: id => ({ partition: PA + id }) }; };
  const PA = { id: 'default', name: 'main' }, PB = { id: 'bbbbbbbb', name: 'b' }, changes = { a: 0, b: 0 };
  const base = { win, barHeight: 89, raiseShell() {}, onActive() {}, onSlash() {} };
  const A = createManager({ ...base, profile: PA, spaces: mkSpaces(['home', 'work'], 'a-'), onChange: () => changes.a++ });
  const B = createManager({ ...base, profile: PB, spaces: mkSpaces(['home'], 'b-'), onChange: () => changes.b++ });
  assert.strictEqual(of(PA), A); assert.strictEqual(of(PB), B); assert.strictEqual(of({ id: 'nope' }), null); assert.strictEqual(of(null), null);
  const a1 = A.create(), a2 = A.create({ url: 'https://a.example/', space: 'work' }), b1 = B.create({ url: 'https://b.example/' });
  assert.ok(new Set([a1, a2, b1]).size === 3, 'tab ids are unique across windows');
  assert.strictEqual(A.currentSpace(), 'work'); assert.strictEqual(B.currentSpace(), 'home');
  assert.deepStrictEqual(A.list().spaces, [{ name: 'home', label: 'HOME', tabs: 1 }, { name: 'work', label: 'WORK', tabs: 1 }]);
  assert.strictEqual(A.list().spaceLabel, 'WORK');
  assert.deepStrictEqual(B.list().tabs.map(t => t.id), [b1], 'B lists only its own tabs');
  assert.strictEqual(B.create({ space: 'work' }) && B.spaceOf(b1), 'home', 'B has no work space: a tab asked for there opens in the current one');
  assert.strictEqual(B.setSpace('work'), false);
  assert.strictEqual(A.wcOf(b1), null, 'A never reaches B\'s tabs'); assert.strictEqual(A.close(b1), false);
  assert.strictEqual(managerOf(b1), B); assert.strictEqual(managerOf(A.wcOf(a2)), A); assert.strictEqual(idOf(B.wcOf(b1)), b1);
  // live spaces: a space added to the profile's list is usable at once
  A.spaces.add('sx1');
  assert.ok(A.setSpace('sx1') && A.currentSpace() === 'sx1' && A.list().tabs.length === 1, 'a new space shows a fresh home tab');
  assert.deepStrictEqual(Object.keys(A.listAll().spaces), ['home', 'work', 'sx1']);
  assert.strictEqual(A.wcOf(a2).getURL(), 'https://a.example/');
  // per-window search engines
  assert.ok(B.setSearchTemplate('https://kagi.com/search?q=%s') && !B.setSearchTemplate('nope'));
  assert.strictEqual(B.normalizeInput('x y').url, 'https://kagi.com/search?q=x%20y'); assert.strictEqual(A.normalizeInput('x y').url, SEARCH_URL + 'x%20y');
  // internal senders are checked against the window that holds them
  const sid = A.openSettings(), swc = A.wcOf(sid); swc.mainFrame.url = SETTINGS_URL;
  const ev = { sender: swc, senderFrame: swc.mainFrame };
  assert.ok(A.isInternalSender(ev, 'settings') && !B.isInternalSender(ev, 'settings') && isSettingsSender(ev) && !isInternalSender(ev, 'chat'));
  assert.deepStrictEqual(A.settingsContents(), [swc]); assert.deepStrictEqual(B.settingsContents(), []);
  // deprecated module-level calls: a tab id goes to its own window; the rest to the focused (else first) window
  assert.strictEqual(module.exports.spaceOf(b1), 'home'); assert.strictEqual(module.exports.wcOf(a2), A.wcOf(a2));
  assert.strictEqual(module.exports.activeId(), A.activeId());
  // detach keeps the page alive, out of the strip; dispose closes every page and forgets the window
  const bwc = B.wcOf(b1), view = B.detach(b1);
  assert.ok(view && !bwc.isDestroyed() && B.wcOf(b1) === null && !B.list().tabs.some(t => t.id === b1));
  assert.ok(bwc.listeners('did-navigate').length === 0, 'its listeners came off');
  const n = changes.b; const left = B.wcOf(B.activeId());
  B.dispose();
  assert.ok(left.isDestroyed() && of(PB) === null && managerOf(b1) === null);
  B.refresh(); assert.strictEqual(changes.b, n, 'a disposed window sends nothing');
  A.dispose();
  assert.deepStrictEqual(module.exports.list().tabs, []); assert.throws(() => module.exports.create(), e => e.code === 'no-window');
  // pass D1 hooks (25.2): onWebContents for every tab, onDeactivate when a tab stops showing, setMeta, blockingOf
  const wired = [], gone = [];
  const C = createManager({ ...base, profile: { id: 'cccccccc', name: 'c' }, spaces: mkSpaces(['home'], 'c-'), onChange() {},
    onWebContents: id => wired.push(id), onDeactivate: id => gone.push(id), blockingOf: url => !url.includes('excepted') });
  const c1 = C.create({ url: 'https://a.example/' }), c2 = C.create({ url: 'https://excepted.example/' });
  assert.deepStrictEqual([wired, gone], [[c1, c2], [c1]], 'the first tab stopped showing when the second opened');
  C.activate(c2); assert.deepStrictEqual(gone, [c1], 'activating the shown tab again hides nothing');
  assert.ok(C.setMeta(c2, { video: true, pip: 'yes', junk: 1 }) && !C.setMeta(999, { video: true }));
  const st = id => C.list().tabs.find(t => t.id === id);
  assert.deepStrictEqual([st(c2).video, st(c2).pip, st(c2).junk, st(c2).blocking, st(c1).blocking], [true, undefined, undefined, false, true]);
  C.dispose();

  // ---- split view (pass D1, 25.5): panes and gap, focus, show/hide with onDeactivate, ratio, drag, swap, close, restore
  const ev2 = { active: [], gone: [], split: [] };
  const D = createManager({ ...base, profile: { id: 'dddddddd', name: 'd' }, spaces: mkSpaces(['home', 'work'], 'd-'), onChange() {},
    onActive: id => ev2.active.push(id), onDeactivate: id => ev2.gone.push(id), onSplit: x => ev2.split.push(x) });
  const vw = id => D.viewOf(id), shownIds = () => D.list().tabs.filter(t => vw(t.id).visible).map(t => t.id), order = () => D.list().tabs.map(t => t.id);
  const FULL = { x: 0, y: 89, width: 800, height: 511 }, lastSplit = () => ev2.split.at(-1), reset = () => { ev2.gone.length = 0; };
  const d1 = D.create({ url: 'https://one.example/' }), d2 = D.create({ url: 'https://two.example/' }), d3 = D.create({ url: 'https://three.example/' });
  const dw = D.create({ url: 'https://w.example/', space: 'work', activate: false });
  reset();
  assert.strictEqual(D.split(d1, d1).error, 'bad-input'); assert.strictEqual(D.split(d1, 999).error, 'no-tab');
  assert.strictEqual(D.split(d1, dw).error, 'bad-input', 'tabs of two spaces never split');
  assert.strictEqual(D.splitOf(d1), null);
  assert.deepStrictEqual(D.split(d3, d1), { ok: true, left: d3, right: d1 });
  assert.deepStrictEqual(order(), [d2, d3, d1], 'the right tab moves to just after the left one');
  assert.strictEqual(D.activeId(), d3, 'the active one of the two keeps focus');
  assert.deepStrictEqual([shownIds(), ev2.gone], [[d3, d1], []]);
  // 800 x 600 with an 89 px bar: a 800 x 511 frame; 794 px for the panes and a 6 px gap
  assert.deepStrictEqual([vw(d3).bounds, vw(d1).bounds], [{ x: 0, y: 89, width: 397, height: 511 }, { x: 403, y: 89, width: 397, height: 511 }]);
  const spl = win.contentView.children.find(v => D.isSplitter(v.webContents));
  assert.ok(spl && spl.visible && spl.prefs.sandbox === true && spl.prefs.contextIsolation === true && spl.prefs.nodeIntegration === false && /preload-shell\.js$/.test(spl.prefs.preload));
  assert.deepStrictEqual([spl.bounds, spl.webContents.query], [{ x: 397, y: 89, width: 6, height: 511 }, { query: { split: '1' } }]);
  assert.ok(!D.isSplitter(vw(d3).webContents) && !D.isSplitter(null) && !A.isSplitter(spl.webContents));
  assert.deepStrictEqual(lastSplit(), { left: { id: d3, x: 0, width: 397 }, right: { id: d1, x: 403, width: 397 }, ratio: 0.5, focused: 'left', dragging: false });
  assert.deepStrictEqual(spl.webContents.sent.at(-1), ['split:update', { split: lastSplit() }], 'the splitter hears it too');
  const tsplit = id => D.list().tabs.find(t => t.id === id).split;
  assert.deepStrictEqual([tsplit(d3), tsplit(d1), tsplit(d2)], [{ with: d1, side: 'left', ratio: 0.5 }, { with: d3, side: 'right', ratio: 0.5 }, undefined]);
  // focus: a focus or a click in the other side makes it active; nothing shows or hides
  const nAct = ev2.active.length;
  vw(d1).webContents.emit('focus');
  assert.deepStrictEqual([D.activeId(), ev2.active.slice(nAct), shownIds(), ev2.gone, lastSplit().focused], [d1, [d1], [d3, d1], [], 'right']);
  vw(d3).webContents.emit('input-event', {}, { type: 'mouseDown' }); assert.strictEqual(D.activeId(), d3);
  vw(d2).webContents.emit('focus'); assert.strictEqual(D.activeId(), d3, 'a hidden tab taking focus changes nothing');
  // ratio: 0.2–0.8 and neither pane under 240 px
  assert.strictEqual(D.setSplitRatio(d3, 0.1), 0.302); assert.ok(vw(d3).bounds.width >= 240 && vw(d1).bounds.width >= 240);
  assert.strictEqual(D.setSplitRatio(d1, 0.95), 0.698); assert.ok(vw(d1).bounds.width >= 240);
  for (const bad of [NaN, Infinity, '0.4', null]) assert.strictEqual(D.setSplitRatio(d3, bad), null);
  assert.strictEqual(D.setSplitRatio(d2, 0.5), null, 'not in a split');
  size[0] = 2000; D.layout();
  assert.strictEqual(D.setSplitRatio(d3, 0.1), 0.2, 'a wide window allows 0.2');
  assert.deepStrictEqual([vw(d3).bounds.width, spl.bounds.x, vw(d1).bounds.x, vw(d1).bounds.width], [399, 399, 405, 1595]);
  // a vertical rail, the chat dock and a bottom bar: the split shares the frame they leave
  size[0] = 1400; size[1] = 900; D.setFrame({ left: 184, right: 360, bottom: true }); D.setSplitRatio(d3, 0.5); D.layout();
  assert.deepStrictEqual([vw(d3).bounds, spl.bounds, vw(d1).bounds],
    [{ x: 184, y: 0, width: 425, height: 811 }, { x: 609, y: 0, width: 6, height: 811 }, { x: 615, y: 0, width: 425, height: 811 }]);
  assert.deepStrictEqual([lastSplit().left, lastSplit().right], [{ id: d3, x: 184, width: 425 }, { id: d1, x: 615, width: 425 }], 'a resize is reported');
  D.setFrame({ right: 900 }); D.layout(); // 316 px: two 240 px panes cannot fit, so it halves
  assert.deepStrictEqual([vw(d3).bounds.width, vw(d1).bounds.width], [155, 155]);
  D.setFrame({ left: 0, right: 0, bottom: false }); size[0] = 800; size[1] = 600; D.layout();
  // dragging: the splitter covers the frame, above both panes, then shrinks back to the gap
  assert.ok(D.splitDrag(true));
  const kids = win.contentView.children;
  assert.deepStrictEqual([spl.bounds, lastSplit().dragging], [FULL, true]);
  assert.ok(kids.indexOf(spl) > kids.indexOf(vw(d3)) && kids.indexOf(spl) > kids.indexOf(vw(d1)));
  assert.ok(D.splitDrag(false)); assert.deepStrictEqual([spl.bounds, lastSplit().dragging], [{ x: 397, y: 89, width: 6, height: 511 }, false]);
  // swap: the sides change places, the strip follows, the focus stays on the same tab
  assert.ok(D.swapSplit(d1) && !D.swapSplit(d2));
  assert.deepStrictEqual([D.splitOf(d3), order(), vw(d1).bounds.x, vw(d3).bounds.x, lastSplit().focused], [{ left: d1, right: d3, ratio: 0.5 }, [d2, d1, d3], 0, 403, 'right']);
  // another tab or space hides both (each hears it); coming back to either member brings the pair back
  D.activate(d2);
  assert.deepStrictEqual([shownIds(), ev2.gone.sort(), spl.visible, lastSplit()], [[d2], [d1, d3].sort(), false, null]);
  reset(); D.activate(d1);
  assert.deepStrictEqual([shownIds(), ev2.gone, spl.visible], [[d1, d3], [d2], true]);
  reset(); D.setSpace('work'); assert.deepStrictEqual(ev2.gone.sort(), [d1, d3].sort()); D.setSpace('home');
  assert.deepStrictEqual([D.activeId(), shownIds()], [d1, [d1, d3]]);
  // leaving the split: that tab goes out of view, the other fills the frame, both stay in the strip
  reset();
  assert.ok(D.unsplit(d1) && !D.unsplit(d1));
  assert.deepStrictEqual([D.activeId(), shownIds(), ev2.gone, vw(d3).bounds, spl.visible, order()], [d3, [d3], [d1], FULL, false, [d2, d1, d3]]);
  // re-pairing: a tab already in a split leaves it for the new one
  D.split(d1, d2); D.split(d3, d2);
  assert.deepStrictEqual([D.splitOf(d1), D.splitOf(d2).left, D.activeId(), shownIds()], [null, d3, d3, [d3, d2]]);
  // closing the focused side: the other side takes over and fills the frame
  D.close(d3);
  assert.deepStrictEqual([D.activeId(), shownIds(), D.splitOf(d2), vw(d2).bounds, lastSplit()], [d2, [d2], null, FULL, null]);
  // closing the side that is not focused: the focused one stays and fills the frame
  D.split(d2, d1); D.close(d1);
  assert.deepStrictEqual([D.activeId(), shownIds(), vw(d2).bounds], [d2, [d2], FULL]);
  // session restore: lazy tabs pair without showing or loading; the partner loads when the pair first shows
  const r1 = D.create({ url: 'https://r1.example/', activate: false, lazy: true }), r2 = D.create({ url: 'https://r2.example/', activate: false, lazy: true });
  assert.deepStrictEqual(D.split(r1, r2, { ratio: 0.4, activate: false }), { ok: true, left: r1, right: r2 });
  assert.deepStrictEqual([vw(r1).visible, vw(r1).webContents.getURL(), D.activeId()], [false, '', d2], 'not shown, not loaded');
  D.activate(r2);
  assert.deepStrictEqual([shownIds(), vw(r1).webContents.getURL(), lastSplit().focused, lastSplit().ratio], [[r1, r2], 'https://r1.example/', 'right', 0.4]);
  // a restored pair holding the tab on screen shows its partner with it; the focus stays
  const r3 = D.create({ url: 'https://r3.example/', activate: false, lazy: true });
  D.split(r2, r3, { activate: false });
  assert.deepStrictEqual([D.activeId(), shownIds(), vw(r3).webContents.getURL()], [r2, [r2, r3], 'https://r3.example/']);
  // an address typed on a split's internal side: a new web tab takes that side
  const sset = D.openSettings(); D.split(r3, sset);
  assert.strictEqual(D.activeId(), sset, 'the active one of the two keeps focus');
  D.navigate(sset, 'https://after.example/');
  const nw = D.activeId();
  assert.ok(nw !== sset && !D.has(sset) && D.wcOf(nw).getURL() === 'https://after.example/');
  assert.deepStrictEqual([D.splitOf(nw), shownIds()], [{ left: r3, right: nw, ratio: 0.5 }, [r3, nw]]);
  assert.strictEqual(D.recentTab([nw, r3]), r2, 'the most recently shown other tab');
  // a side handed back to a ghost (detach): the other side fills the frame
  assert.ok(D.detach(nw) && D.activeId() === r3 && D.splitOf(r3) === null);
  assert.deepStrictEqual([shownIds(), vw(r3).bounds], [[r3], FULL]);
  const splWc = spl.webContents; D.dispose(); assert.ok(splWc.destroyed, 'the splitter closes with its window');

  // ---- page full screen (pass FS, ARCHITECTURE.md 27): the page's view fills the window over everything; tab changes end it first
  const fsEv = { on: [], ended: [], gone: [] };
  const E = createManager({ ...base, profile: { id: 'eeeeeeee', name: 'e' }, spaces: mkSpaces(['home'], 'e-'), onChange() {},
    onDeactivate: id => fsEv.gone.push(id), onFullscreen: (id, on) => { fsEv.on.push([id, on]); E.setFullscreen(on ? id : null); },
    onFullscreenEnd: id => { fsEv.ended.push(id); E.setFullscreen(null); } });
  const evw = id => E.viewOf(id), eShown = () => E.list().tabs.filter(t => evw(t.id).visible).map(t => t.id), wkids = () => win.contentView.children;
  const e1 = E.create({ url: 'https://one.example/' }), e2 = E.create({ url: 'https://two.example/' }), e3 = E.create({ url: 'https://three.example/' });
  E.split(e1, e2, { focus: 'left' }); fsEv.gone.length = 0;
  const espl = wkids().find(v => E.isSplitter(v.webContents)), atFirst = wkids().indexOf(evw(e2));
  assert.strictEqual(E.setFullscreen(e3), false, 'a tab that is not on screen never takes it');
  assert.ok(evw(e2).prefs.disableHtmlFullscreenWindowResize === true, 'a page never resizes the window itself');
  evw(e2).webContents.emit('enter-html-full-screen'); // the unfocused side's video
  assert.deepStrictEqual([fsEv.on, E.fullscreenId(), E.activeId(), eShown(), evw(e2).bounds, espl.visible, fsEv.gone],
    [[[e2, true]], e2, e1, [e2], { x: 0, y: 0, width: 800, height: 600 }, false, []], 'the whole window, the other side hidden without onDeactivate');
  assert.strictEqual(wkids().at(-1), evw(e2), 'above every other view');
  size[0] = 1000; E.layout(); assert.deepStrictEqual(evw(e2).bounds, { x: 0, y: 0, width: 1000, height: 600 }, 'it follows the window'); size[0] = 800; E.layout();
  evw(e1).webContents.emit('focus'); assert.strictEqual(E.activeId(), e1, 'the hidden side taking focus changes nothing');
  evw(e2).webContents.emit('leave-html-full-screen');
  assert.deepStrictEqual([E.fullscreenId(), eShown(), espl.visible, wkids().indexOf(evw(e2)), evw(e2).bounds.width], [null, [e1, e2], true, atFirst, 397], 'the split comes back as it was');
  evw(e1).webContents.emit('enter-html-full-screen');
  E.activate(e3); // a tab switch: the page leaves full screen first, then the usual switch (each side hears it)
  assert.deepStrictEqual([fsEv.ended, E.fullscreenId(), eShown(), fsEv.gone.sort()], [[e1], null, [e3], [e1, e2].sort()]);
  E.activate(e1); evw(e1).webContents.emit('enter-html-full-screen'); E.close(e1);
  assert.deepStrictEqual([fsEv.ended, E.fullscreenId(), eShown()], [[e1, e1], null, [e2]], 'closing it ends it too');
  E.dispose();
  delete require.cache[require.resolve('electron')];
  console.log('tabs self-check ok');
}
