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
 *          onWebContents?:(tabId:number,wc:object)=>void, onDeactivate?:(tabId:number)=>void,
 *          blockingOf?:(url:string)=>boolean, onSplit?:(state:object|null)=>void }} ManagerOptions
 * Pass D1 (ARCHITECTURE.md 25.2): onWebContents runs whenever a tab's WebContents is wired (pip, blocker); onDeactivate
 * when a tab stops being visible, before its view hides (pip); blockingOf fills TabState.blocking; onSplit sends split:update.
 */
const META_KEYS = ['video', 'pip']; // pass D1: the event-driven TabState fields m.setMeta may set (booleans)
/** Extra webPreferences for web tabs and pop-ups (print.js: the PDF viewer). The security ones are applied after it. */
const tabPrefs = () => { try { return require('./print').TAB_PREFS || {}; } catch { return {}; } };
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

  function place(view) {
    const [width, height] = opts.win.getContentSize();
    view.setBounds({ x: insetLeft, y: bottomBar ? 0 : opts.barHeight, width: Math.max(0, width - insetRight - insetLeft), height: Math.max(0, height - opts.barHeight) });
  }
  /** The bar's height (89, or 117 with the bookmarks bar) and the side panel's width; call layout() after. */
  function setFrame({ barHeight, right, left, bottom } = {}) {
    if (Number.isInteger(barHeight) && barHeight > 0) opts.barHeight = barHeight;
    if (Number.isInteger(right) && right >= 0) insetRight = right;
    if (Number.isInteger(left) && left >= 0) insetLeft = left;
    if (typeof bottom === 'boolean') bottomBar = bottom;
  }

  /** Tabs fill everything below the bar. Call on window resize. */
  function layout() { for (const t of tabs.values()) place(t.view); }

  /** Starts a load. The returned promise is also pre-caught, so callers that do not await it never leak a rejection. */
  function load(t, url) {
    t.pending = url;
    t.lazy = false;
    t.view.setBackgroundColor(isHomeUrl(url) || errorOf(url) || isInternalUrl(url) ? '#09090a' : '#ffffff'); // no white flash on our pages
    const p = t.view.webContents.loadURL(t.plugin && isHomeUrl(url) ? t.plugin.url : url);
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
    on('input-event', (_e, i) => { if (GESTURES.has(i.type)) t.gestureAt = Date.now(); });
    // window.open and target=_blank: a real tab that keeps its opener (sign-in and payment pop-ups need it), at most one
    // per click or key press in the page, in the opener's space. Never from internal pages, never to settings or a file.
    wc.setWindowOpenHandler(({ url, disposition }) => {
      const blank = !url || url === 'about:blank';
      if (t.internal || t.plugin || !(blank || (isAllowedUrl(url) && !/^file:/i.test(url))) || Date.now() - (t.gestureAt || 0) > GESTURE_MS) return { action: 'deny' };
      t.gestureAt = 0;
      return {
        action: 'allow', outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: { ...tabPrefs(), sandbox: true, contextIsolation: true, nodeIntegration: false } },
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
   * An internal page gets its own preload and the default session; every other tab gets its space's session and no preload.
   * Activates it unless activate:false. @returns {number} id
   */
  function create({ url = HOME_URL, activate: act = true, space, lazy = false, webContents: guest, view: adopt, opener = null } = {}) {
    const { WebContentsView } = require('electron');
    if (!sp.has(space)) space = current;
    const internal = internalOf(url); // 'settings'|'chat'|'import'|'ghosts'|null
    const open = internal && inSpace(space).find(x => x.internal === internal); // one of each internal page per space (⌘⇧T, tabs:new)
    if (open) { if (act || active == null) activate(open.id); return open.id; }
    const prefs = { ...opts.viewPrefs, ...(internal ? {} : tabPrefs()), sandbox: true, contextIsolation: true, nodeIntegration: false };
    if (internal) prefs.preload = INTERNAL[internal].preload;
    else if (sp.sessionFor) prefs.session = sp.sessionFor(space);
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
    place(view);
    if ((adopt || guest) && !internal) view.setBackgroundColor('#ffffff');
    else if (lazy && !act) t.lazy = true; // session restore: loads on first activate
    else load(t, url);
    if (t.plugin) t.plugin.view = t.view;
    if (act || (active == null && !t.lazy)) activate(t.id); else emit(); // restore activates the saved active tab itself
    return t.id;
  }

  function replaceView(t, url, {history=null,fallback=false}={}) {
    const old = t.view, wc = old.webContents;
    for (const [ev, fn] of t.listeners || []) wc.removeListener(ev, fn);
    opts.win.contentView.removeChildView(old);
    if (t.plugin) t.plugin.close(); else if (!wc.isDestroyed()) wc.close();
    const home = isHomeUrl(url), plugin = !fallback && home && opts.profile && require('./plugins').isInitialized() ? require('./plugin-host').background(opts.profile, opts.viewPrefs) : null;
    t.plugin = plugin; t.backgroundId = plugin?.id || null;
    t.view = plugin ? plugin.view : new (require('electron').WebContentsView)({ webPreferences: { ...opts.viewPrefs, ...tabPrefs(), session: sp.sessionFor(t.space), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    require('./profiles').tag(t.view.webContents, opts.profile);
    wire(t); opts.win.contentView.addChildView(t.view); place(t.view); t.view.setVisible(t.id === active); opts.raiseShell();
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
    if (!quiet && opts.onClosed && alive(t)) { try { opts.onClosed({ url: stateOf(t).url, space: t.space }); } catch {} }
    const sib = inSpace(t.space), i = sib.indexOf(t);
    tabs.delete(id);
    if (lastActive.get(t.space) === id) lastActive.delete(t.space);
    opts.win.contentView.removeChildView(t.view);
    if (t.plugin) t.plugin.close(); else t.view.webContents.close();
    if (active !== id) { emit(); return true; }
    const next = sib[i + 1] || sib[i - 1];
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
    const sib = inSpace(t.space), i = sib.indexOf(t), wc = t.view.webContents;
    tabs.delete(id);
    if (lastActive.get(t.space) === id) lastActive.delete(t.space);
    if (lastWeb.get(t.space) === id) lastWeb.delete(t.space);
    for (const [ev, fn] of t.listeners || []) wc.removeListener(ev, fn);
    t.listeners = [];
    t.gate = null;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    t.view.setVisible(false);
    if (active === id) {
      const next = sib[i + 1] || sib[i - 1];
      if (next) activate(next.id);
      else { active = null; create({ space: t.space }); }
    } else emit();
    return t.view;
  }

  /** Activating a tab of another space switches to that space. @returns {boolean} false if unknown */
  function activate(id) {
    const t = tabs.get(id);
    if (!t) return false;
    const previous = current, wasVisible = visibleIds();
    active = id;
    current = t.space;
    if (previous !== current && opts.onSpaceChange) opts.onSpaceChange(sp.labelOf(previous) || previous, sp.labelOf(current) || current);
    lastActive.set(t.space, id);
    if (!t.internal) lastWeb.set(t.space, id);
    if (t.lazy) load(t, t.pending);
    const shown = visibleIds();
    // pass D1 (25.2): tabs that stop being visible hear it before their view hides (auto picture in picture)
    if (opts.onDeactivate) for (const x of wasVisible) if (!shown.includes(x) && tabs.has(x)) { try { opts.onDeactivate(x); } catch {} }
    for (const x of tabs.values()) x.view.setVisible(shown.includes(x.id));
    t.view.webContents.focus();
    opts.onActive(id);
    emit();
    return true;
  }
  /** The tabs on screen: the active one, plus its split partner (SPLIT). */
  function visibleIds() { return active == null ? [] : [active]; }

  /** pass D1 (25.2): event-driven TabState fields (video, pip); anything else is ignored. @returns {boolean} false if unknown */
  function setMeta(id, patch) {
    const t = tabs.get(id);
    if (!t || !patch || typeof patch !== 'object') return false;
    const next = { ...(t.meta || {}) };
    for (const k of META_KEYS) if (typeof patch[k] === 'boolean') next[k] = patch[k];
    if (JSON.stringify(next) !== JSON.stringify(t.meta || {})) { t.meta = next; if (t.space === current) emit(); }
    return true;
  }

  // ---- split view (pass D1, ARCHITECTURE.md 25.5): the SPLIT builder fills these in; stubs until then ----
  const SPLIT_NOT_BUILT = { ok: false, error: 'internal', message: 'split view is coming in pass D1' };
  /** a = left, b = right. @returns {{ok:true, left:number, right:number}|{ok:false, error:string, message?:string}} */
  function split(_a, _b, _o = {}) { return SPLIT_NOT_BUILT; }
  /** Take a member (and its partner) out of the split; both tabs stay. @returns {boolean} */
  function unsplit(_id) { return false; }
  function swapSplit(_id) { return false; }
  /** @returns {number|null} the clamped ratio */
  function setSplitRatio(_id, _r) { return null; }
  /** @returns {{left:number, right:number, ratio:number}|null} */
  function splitOf(_id) { return null; }
  /** TabState.split for a member: {with, side, ratio} */
  function splitState(id) { const s = splitOf(id); return s ? { with: s.left === id ? s.right : s.left, side: s.left === id ? 'left' : 'right', ratio: s.ratio } : undefined; }
  /** The splitter view covers the content frame while dragging. @returns {boolean} */
  function splitDrag(_on) { return false; }
  /** True for this window's splitter view (main.handle counts it as a shell sender). */
  function isSplitter(_wc) { return false; }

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
    if (t.internal) { create({ url, space: t.space }); close(id); return true; } // web content never loads in an internal view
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
    const wc = t.view.webContents;
    const alive = () => { if (wc.isDestroyed() || tabs.get(id) !== t) throw new Error('tab closed'); };
    // a page stuck in alert() or a slow load must not hang the agent forever (stop only aborts the agent's wait)
    const bounded = p => {
      let timer;
      return Promise.race([p, t.closed, new Promise((_, rej) => { timer = setTimeout(rej, AGENT_WAIT_MS, codeErr('timeout', 'page did not respond')); })])
        .finally(() => clearTimeout(timer));
    };
    return {
      get isHome() { return !wc.isDestroyed() && isHomeUrl(wc.getURL() || t.pending); },
      url: () => (wc.isDestroyed() ? '' : wc.getURL()),
      title: () => (wc.isDestroyed() ? '' : wc.getTitle()),
      async exec(code) {
        alive();
        if (t.lazy) await waitLoad(t, AGENT_WAIT_MS); // an @-mentioned tab restored but never shown
        return bounded(wc.executeJavaScriptInIsolatedWorld(1001, [{ code: String(code) }], true));
      },
      /** fn(url) -> boolean decides every main-frame navigation and redirect in this tab; null removes it. */
      setGate(fn) { t.gate = typeof fn === 'function' ? fn : null; },
      async navigate(input) {
        alive();
        const n = norm(String(input));
        if (!n.ok) return n;
        if (n.internal || isInternalUrl(n.url)) return fail('blocked-url');
        try { await bounded(load(t, n.url)); }
        catch (e) { // ERR_ABORTED = replaced by a redirect or a client-side navigation: still a success
          alive();
          if (e.code !== 'ERR_ABORTED') return { ok: false, error: e.code === 'timeout' ? 'timeout' : 'load-failed', url: wc.getURL() };
        }
        return { ok: true, url: n.home ? HOME_LABEL : wc.getURL() };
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
    tabs.clear();
    docked.clear();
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
    setMeta, split, unsplit, swapSplit, setSplitRatio, splitOf, splitDrag, isSplitter // pass D1 (25.2, 25.5)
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
    constructor() {
      const ev = {}, wc = this.webContents = { id: ++wcSeq, url: '', destroyed: false, mainFrame: {},
        on: (n, fn) => { (ev[n] = ev[n] || []).push(fn); }, once: (n, fn) => { (ev[n] = ev[n] || []).push(fn); },
        removeListener: (n, fn) => { ev[n] = (ev[n] || []).filter(f => f !== fn); }, listeners: n => ev[n] || [],
        isDestroyed: () => wc.destroyed, getURL: () => wc.url, getTitle: () => '', isLoading: () => false, focus() {},
        navigationHistory: { canGoBack: () => false, canGoForward: () => false }, getZoomFactor: () => 1, setWindowOpenHandler() {},
        loadURL: u => { wc.url = u; return Promise.resolve(); }, close: () => { wc.destroyed = true; for (const fn of ev.destroyed || []) fn(); } };
      wc.mainFrame = { url: '' };
      this.visible = false;
    }
    setVisible(v) { this.visible = v; } setBounds() {} setBackgroundColor() {}
  }
  require.cache[require.resolve('electron')] = { id: 'electron', filename: require.resolve('electron'), loaded: true, exports: { WebContentsView: FakeView } };
  const win = { getContentSize: () => [800, 600], contentView: { addChildView() {}, removeChildView() {} } };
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
  assert.strictEqual(C.split(c1, c2).ok, false, 'split view is a stub until the SPLIT builder lands');
  C.dispose();
  delete require.cache[require.resolve('electron')];
  console.log('tabs self-check ok');
}
