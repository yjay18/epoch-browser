// Tab managers (one per window, pass 4.5) + spaces + URL rules + home bridge + error pages + agent page adapter. Main process.
// Area: tabs-navigation. Contract: ARCHITECTURE.md 14, 16 and 17.3.1.
// The tab pass (27.2, 27.9): tab order, groups, pins, audio and mute.
// Electron is required lazily (in create) so `node tabs.js` runs the URL self-check without Electron.
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const P = require('./paths');
// §223: pages the shell paints over the whole content area (shell/wave2.js, shell/import-view.js); like the Home item they never sit in split view
const SHELL_PAGES = Object.freeze(['reading-list', 'tasks', 'import']), unsplittable = t => !!t?.homeItem || SHELL_PAGES.includes(t?.internal);
const files = require('./local-files');
const localSessions = require('./local-file-session');
const leavePage = require('./leave-page');
const navigationState = require('./navigation-state');
const tabGroups = require('./tab-groups'); // pure helpers (no Electron; its IPC requires this module lazily)

const PROJECT_DIR = P.SITE_DIR; // road.html and cars/ (Resources/site when packaged)
const HOME_FILE = P.HOME_FILE;
const HOME_URL = pathToFileURL(HOME_FILE).href + '?embed=1';
const HOME_LABEL = 'epoch://home';
const SETTINGS_URL = pathToFileURL(P.SETTINGS_FILE).href;
const SETTINGS_LABEL = 'epoch://settings';
const ERROR_URL = pathToFileURL(P.ERROR_FILE).href;
// Internal pages (local files, each with a minimal preload). Pass 4 (ARCHITECTURE.md 16) adds chat, import, ghosts.
// Keep 'settings' exactly as pass 3 had it; the others are additive.
const INTERNAL = {
  'reading-list': { label: 'epoch://reading-list', url: pathToFileURL(path.join(P.PAGES_DIR, 'reading-list.html')).href, file: path.join(P.PAGES_DIR, 'reading-list.html'), title: 'Reading list' },
  recall: { label: 'epoch://recall', url: pathToFileURL(path.join(P.PAGES_DIR, 'recall.html')).href, file: path.join(P.PAGES_DIR, 'recall.html'), preload: path.join(P.PAGES_DIR, 'preload-recall.js'), title: 'Recall' }, // 70
  tasks: { label: 'epoch://tasks', url: pathToFileURL(path.join(P.PAGES_DIR, 'tasks.html')).href, file: path.join(P.PAGES_DIR, 'tasks.html'), title: 'Task manager' },
  lab: {label:'epoch://lab',url:pathToFileURL(P.LAB_FILE).href,file:P.LAB_FILE,preload:P.PRELOAD_LAB,title:'Lab'},
  dashboard: { label: 'epoch://dashboard', url: pathToFileURL(P.DASHBOARD_FILE).href, file: P.DASHBOARD_FILE, preload: P.PRELOAD_DASHBOARD, title: 'Dashboard' },
  resume: { label: 'epoch://resume', url: pathToFileURL(P.RESUME_FILE).href, file: P.RESUME_FILE, preload: P.PRELOAD_RESUME, title: 'Resume' },
  settings: { label: SETTINGS_LABEL, url: SETTINGS_URL, file: P.SETTINGS_FILE, preload: P.PRELOAD_INTERNAL, title: 'Settings' },
  chat: { label: 'epoch://chat', url: pathToFileURL(P.CHAT_FILE).href, file: P.CHAT_FILE, preload: P.PRELOAD_CHAT, title: 'Chat' },
  import: { label: 'epoch://import', url: pathToFileURL(P.IMPORT_FILE).href, file: P.IMPORT_FILE, title: 'Import' },
  ghosts: { label: 'epoch://ghosts', url: pathToFileURL(P.GHOSTS_FILE).href, file: P.GHOSTS_FILE, preload: P.PRELOAD_GHOST, title: 'Ghost tabs' },
  focus: {label:'epoch://focus',url:require('./focus').PAGE,file:path.join(P.PAGES_DIR,'focus.html'),title:'Focus session'},
  captions: { label: 'epoch://captions', url: pathToFileURL(path.join(P.PAGES_DIR, 'captions.html')).href, file: path.join(P.PAGES_DIR, 'captions.html'), preload: path.join(P.PAGES_DIR, 'preload-listen.js'), title: 'Live captions' },
  docs: { label: 'epoch://docs', url: pathToFileURL(path.join(P.PAGES_DIR, 'docs.html')).href, file: path.join(P.PAGES_DIR, 'docs.html'), preload: path.join(P.PAGES_DIR, 'preload-docs.js'), title: 'Notes' },
  draw: { label: 'epoch://draw', url: pathToFileURL(path.join(P.PAGES_DIR, 'draw.html')).href, file: path.join(P.PAGES_DIR, 'draw.html'), preload: path.join(P.PAGES_DIR, 'preload-draw.js'), title: 'Drawing' }, // 159
  notes: { label: 'epoch://notes', url: pathToFileURL(path.join(P.PAGES_DIR, 'notes.html')).href, file: path.join(P.PAGES_DIR, 'notes.html'), preload: path.join(P.PAGES_DIR, 'preload-notes.js'), title: 'Meeting notes' },
  art: { label: 'epoch://art', url: pathToFileURL(path.join(P.PAGES_DIR, 'art.html')).href, file: path.join(P.PAGES_DIR, 'art.html'), preload: path.join(P.PAGES_DIR, 'preload-image.js'), title: 'Make art' },
  'image-edit': { label: 'epoch://image-edit', url: pathToFileURL(path.join(P.PAGES_DIR, 'image-edit.html')).href, file: path.join(P.PAGES_DIR, 'image-edit.html'), preload: path.join(P.PAGES_DIR, 'preload-image.js'), title: 'Image editor' },
  downloads: { label: 'epoch://downloads', url: pathToFileURL(path.join(P.PAGES_DIR, 'downloads.html')).href, file: path.join(P.PAGES_DIR, 'downloads.html'), preload: path.join(P.PAGES_DIR, 'preload-downloads.js'), title: 'Downloads' }
};
const CHAT_URL = INTERNAL.chat.url, CHAT_LABEL = INTERNAL.chat.label;
// Internal pages that open one tab per item (a note, a drawing): `epoch://<kind>/<16 hex>` is that page with ?id=.
const ITEM = { docs: true, draw: true };
const itemId = raw => { const id = parse(raw)?.searchParams.get('id') || ''; return /^[a-f0-9]{16}$/.test(id) ? id : ''; };
const IMPORT_URL = INTERNAL.import.url, IMPORT_LABEL = INTERNAL.import.label;
const GHOSTS_URL = INTERNAL.ghosts.url, GHOSTS_LABEL = INTERNAL.ghosts.label;
const SEARCH_URL = 'https://duckduckgo.com/?q=';
const LOAD_WAIT_MS = 5000;   // home tab load wait
const AGENT_WAIT_MS = 15000; // agent navigate / exec wait
const { MAX_URL: MAX_INPUT, typed } = require('./pages/link-rules');
const ERROR_KINDS = new Set(['offline', 'dns', 'cert', 'crash', 'failed', 'insecure', 'file']); // insecure: HTTPS-only's failed upgrade (69); file: a local file (§447)
const GESTURE_MS = 5000; // a page may open one tab within this long after a click or key press in it (like Chrome's user activation)
const GESTURES = new Set(['mouseDown', 'mouseUp', 'rawKeyDown', 'keyDown', 'touchEnd']);
const ICON_PX = 32;
const ICON_MAX_BYTES = 256 * 1024;
const ICON_WORLD = 1002; // isolated world for drawing favicons (the agent uses 1001)

/**
 * @typedef {{ id:number, title:string, url:string, loading:boolean, canGoBack:boolean, canGoForward:boolean,
 *             isHome:boolean, favicon?:string, space:string, blocked:number, zoom:number,
 *             internal?:'settings'|'chat'|'import'|'ghosts', error?:'offline'|'dns'|'cert'|'crash'|'failed',
 *             pinned?:true, group?:number, audible?:true, muted?:true }} TabState (the last four: the tab pass, 27.2)
 * @typedef {{ mode:'home'|'enter'|'dash'|'exit', dashboard:string|null, time:'day'|'dusk'|'night',
 *             commands:{c:string,d:string}[] }} HomeState
 * @typedef {{ ok:true, url:string, home:boolean, internal?:'settings' } | { ok:false, error:'bad-input'|'command'|'blocked-url' }} Normalized
 */

const fail = error => ({ ok: false, error });
const parse = s => { try { return new URL(s); } catch { return null; } };
const codeErr = (code, message) => Object.assign(new Error(message), { code });
const fileOf = u => { try { return u && u.protocol === 'file:' ? fileURLToPath(u) : null; } catch { return null; } };

function isHomeUrl(url) { const u = parse(url); return fileOf(u) === HOME_FILE || fileOf(u) === path.join(P.PAGES_DIR, 'start.html') || !!u && u.protocol === 'dot-plugin:' && (u.pathname === '/__epoch_home__.html' || u.pathname === '/__dot_home__.html'); }
/** Internal-page key for a file: URL, else null. @returns {'settings'|'chat'|'import'|'ghosts'|null} */
function internalOf(url) { const f = fileOf(parse(url)); if (!f) return null; for (const k in INTERNAL) if (INTERNAL[k].file === f) return k; return null; }
/** Internal-page key for an `epoch://…` label (case-insensitive), else null. */
const canonicalLabel = s => s.replace(/^dot:\/\//i, 'epoch://');
function internalByLabel(s) { const t = canonicalLabel(String(s).trim()).toLowerCase(); for (const k in INTERNAL) if (INTERNAL[k].label === t) return k; return null; }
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
function errorPageUrl({ kind, code, url, token }) {
  return ERROR_URL + '?' + new URLSearchParams({ kind: ERROR_KINDS.has(kind) ? kind : 'failed', code: String(Number(code) || 0), url: String(url).slice(0, MAX_INPUT),
    ...(kind === 'insecure' && /^[a-f0-9]{32}$/.test(token || '') ? { token } : {}) });
}
/** @returns {{kind:string, code:number, url:string}|null} for an error page URL, else null */
function errorOf(url) {
  const u = parse(url);
  if (fileOf(u) !== P.ERROR_FILE) return null;
  const kind = u.searchParams.get('kind'), failed = u.searchParams.get('url') || '';
  return { kind: ERROR_KINDS.has(kind) ? kind : 'failed', code: Number(u.searchParams.get('code')) || 0, url: failed.slice(0, MAX_INPUT) };
}

/** §456: the page an address in a tab's history stands for: Home and our own pages have one each, an error or a warning is the site's it is about. */
function pageOf(url) {
  const kind = internalOf(url), err = errorOf(url);
  if (isHomeUrl(url)) return HOME_URL;
  if (kind) return ITEM[kind] ? url : INTERNAL[kind].url;
  return err ? err.url : url.startsWith(require('./safe-browsing').WARNING) ? parse(url).searchParams.get('display') || url : url;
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
  const s = canonicalLabel(input.trim());
  if (s.length > MAX_INPUT) return fail('bad-input');
  if (['', HOME_LABEL, 'about:home'].includes(s.toLowerCase())) return { ok: true, url: HOME_URL, home: true }; // 1
  { const ik = internalByLabel(s); if (ik) return { ok: true, url: INTERNAL[ik].url, home: false, internal: ik }; } // 1b: epoch://settings|chat|import|ghosts
  { const m = /^epoch:\/\/(docs|draw)(?:\/|\?id=)([a-f0-9]{16})(#[a-z0-9]{8})?$/.exec(s); if (m && (!m[3] || m[1] === 'draw')) return { ok: true, url: INTERNAL[m[1]].url + '?id=' + m[2] + (m[3] || ''), home: false, internal: m[1] }; }
  if (s === '/' || s.startsWith('/') && (require('./command-list').some(c => s.split(/\s/)[0].toLowerCase() === c.c.split(' ')[0]) || /^\/time(?:\s|$)/i.test(s))) return fail('command'); // 2
  const kind = typed(s);
  if (kind === 'url') { const u = parse(s); return u ? { ok: true, url: u.href, home: false } : fail('bad-input'); } // 3
  if (s.startsWith('/') || s.startsWith('~/') || /^file:/i.test(s) || process.platform === 'win32' && /^[a-z]:[\\/]/i.test(s)) { // §283: C:\…
    const url = files.fileUrl(s);
    if (!url) return fail('blocked-url');
    if (!isHomeUrl(url)) return { ok: true, url, home: false };
    const u = new URL(url); u.searchParams.set('embed', '1');
    return { ok: true, url: u.href, home: true };
  }
  if (kind === 'web' || kind === 'local') { // 5, 6: numbers, name:port and names on the local network open over http
    const u = parse('http://' + s);
    if (!u) return fail('bad-input');
    if (kind === 'web' && !require('./https-only').exempt(u.hostname)) return { ok: true, url: parse('https://' + s).href, home: false };
    return { ok: true, url: u.href, home: false };
  }
  if (kind === 'scheme') return fail('blocked-url'); // 7: "javascript:x", "chrome://", "mailto:a"; "site:x" and "note: buy milk" search
  return { ok: true, url: engine.replace('%s', () => encodeURIComponent(s)), home: false };                 // 8 (fn: no $& patterns)
}

/** 31: a page of an extension loaded in this tab's own session (its options page moving between its own pages). */
function extensionPage(url, wc) { const m = /^chrome-extension:\/\/([a-p]{32})\//.exec(String(url)); return !!m && !!wc.session.extensions && !!wc.session.extensions.getExtension(m[1]); }

/** File navigations require an explicit owner source or an ordinary local file page. */
function isAllowedUrl(url, source = {}) {
  const u = parse(url);
  if (!u) return false;
  if (u.protocol === 'http:' || u.protocol === 'https:') return true;
  return u.protocol === 'file:' && files.navigationAllowed(url, source);
}

/**
 * §447: a document a page built itself (an invoice, a print preview, an embedded PDF). data: and blob: open inside the
 * page; a tab or a pop-up shows only a blob: of the web page it holds.
 */
function madeByPage(url, wc, main) {
  if (!main) return /^(?:data|blob):/i.test(url);
  try { const { origin } = new URL(url); return /^blob:https?:/i.test(url) && origin === wc.mainFrame.origin; } catch { return false; }
}

// ---- pure helpers shared by every window ----

function hostOf(url) { if (files.isFile(url)) return files.nameOf(url); if (/^blob:/i.test(url)) return hostOf(url.slice(5)); const u = parse(url); return (u && (u.host || u.pathname.split('/').pop())) || url; }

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
 * Full screen (pass FS, ARCHITECTURE.md 28): onFullscreen hears a page enter or leave full screen (enter/leave-html-full-screen);
 * onFullscreenEnd asks main to end it before a tab switch, a close or a renderer swap takes that page off the screen.
 */
const META_KEYS = ['video', 'pip']; // pass D1: the event-driven TabState fields m.setMeta may set (booleans)
/** Extra webPreferences for web tabs and pop-ups (print.js: the PDF viewer). The security ones are applied after it. */
const tabPrefs = P => {
  let p = {};
  try { p = require('./print').TAB_PREFS || {}; } catch {}
  // pass Streaming (30): the session's page preload runs in every frame (sandboxed: still no Node) and gets its data
  // safeDialogs: a page that keeps opening alert boxes can be told to stop
  return { ...p, safeDialogs: true, nodeIntegrationInSubFrames: true, additionalArguments: require('./streaming').pageArgs(false, P?.incognito === true) };
};
/** pass FS: a page's full screen never resizes the window by itself; main lays the window out (and fakes macOS full screen in tests). */
const PAGE_FS = Object.freeze({ disableHtmlFullscreenWindowResize: true });
const filePrefs = local => ({ plugins: true, session: local.session, preload: undefined, additionalArguments: [], nodeIntegrationInSubFrames: false });
const detached = new WeakMap(); // live view handoffs retain grants and boundary history without exposing them to renderers
const managers = new Set(); // every open window's TabManager, in creation order
let nextId = 1;             // tab ids stay unique across all windows
let nextGroup = 1;          // group ids too, never reused (27.2)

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
  let recentCycle = null, recentTimer = null, recentStepping = false;
  function endRecentCycle() {
    clearTimeout(recentTimer); recentTimer = null;
    if (!recentCycle) return;
    recentCycle = null;
    const t = tabs.get(active);
    if (t) { require('./tab-activity').touch(t); t.seenAt = ++seen; }
  }
  function cycleRecent(direction = 1, held = false) {
    const activity = require('./tab-activity');
    recentCycle ||= activity.mruSnapshot(inSpace(current), active);
    const id = activity.mruStep(recentCycle, direction, id => tabs.get(id)?.space === current && alive(tabs.get(id)));
    if (id == null) { endRecentCycle(); return false; }
    recentStepping = true;
    try { activate(id); } finally { recentStepping = false; }
    clearTimeout(recentTimer);
    if (held) { recentTimer = setTimeout(endRecentCycle, 3000); recentTimer.unref?.(); }
    else endRecentCycle();
    return true;
  }

  function emit() { if (managers.has(m)) opts.onChange(list()); }
  let emitTimer = null;
  function emitSoon() { if (!emitTimer) emitTimer = setTimeout(() => { emitTimer = null; emit(); }, 250); }
  let frameTimer = null;
  function emitFrame() { if (!frameTimer) { frameTimer = setTimeout(() => { frameTimer = null; emit(); }, 16); frameTimer.unref?.(); } }

  const alive = t => { try { const wc = t?.view?.webContents; return !!wc && !wc.isDestroyed(); } catch { return false; } };
  const inSpace = s => [...tabs.values()].filter(t => t.space === s && alive(t));
  const norm = input => {
    const hit = require('./site-keywords').resolve(input, require('./settings-store').of(opts.profile).get('siteKeywords'));
    return hit ? { ok: true, url: hit.url, home: false } : normalizeInput(input, template || undefined);
  };

  /** @returns {TabState} */
  function stateOf(t) {
    // A pop-up's opener can stop its load and write its own page into it, so the address it asked for shows only once Chromium reports it.
    const wc = t.view.webContents, raw = wc.getURL() || (t.guest ? 'about:blank' : t.pending), home = isHomeUrl(raw), err = errorOf(raw), title = files.isFile(raw) && t.explicitTitle === false ? '' : wc.getTitle();
    const warning = raw.startsWith(require('./safe-browsing').WARNING) && require('./safe-browsing').warningOf(wc);
    const url = warning ? warning.displayUrl : home ? HOME_LABEL : ITEM[t.internal] ? INTERNAL[t.internal].label + (itemId(raw) ? '/' + itemId(raw) : '') : t.internal ? INTERNAL[t.internal].label : err ? (isHomeUrl(err.url) ? HOME_LABEL : err.url) : raw;
    return require('./page-document').stamp({
      id: t.id, lastActiveAt: visibleIds().includes(t.id) ? Date.now() : t.lastActiveAt,
      title: home ? 'Home' : ITEM[t.internal] ? (title || INTERNAL[t.internal].title) : t.internal ? INTERNAL[t.internal].title : err ? hostOf(err.url) : (title && title !== raw ? title : (t.lazy && t.savedTitle) || hostOf(raw)),
      url,
      loading: wc.isLoading(),
      ...(t.sleeping ? { sleeping: true } : {}), ...(t.lazy ? { lazy: true } : {}), ...(t.tour ? { tour: true } : {}), ...(t.tempSession || t.tour ? { temporary: true } : {}), // §189
      ...(t.volume != null ? { volume: Math.round(t.volume * 100) } : {}), // §195
      canGoBack: wc.navigationHistory.canGoBack() || !!t.boundaryBack?.length,
      canGoForward: wc.navigationHistory.canGoForward() || !!t.boundaryForward?.length,
      isHome: home,
      ...(t.homeItem ? { homeItem: true } : {}),
      ...(home ? { pageGlyph: require('./data/page-glyphs.json').home } : {}),
      ...(t.favicon && !home && !t.internal && !err ? { favicon: t.favicon } : {}),
      space: t.space,
      blocked: t.blocked,
      zoom: Math.round(wc.getZoomFactor() * 100),
      ...(t.internal ? { internal: t.internal, pageGlyph: require('./data/page-glyphs.json')[t.internal] } : {}),
      ...(t.homeItem ? { pageGlyph: require('./data/page-glyphs.json').home } : {}),
      ...(err ? { error: err.kind } : {}),
      ...(t.meta || {}), // pass D1: video, pip (setMeta)
      ...(opts.blockingOf && !warning && !t.internal && !err && /^https?:/i.test(url)
        ? opts.blockingPaused?.(wc, url) ? { blocking:false, blockingPaused:true } : { blocking: blockingOf(url) } : {}),
      ...(splitOf(t.id) ? { split: splitState(t.id) } : {}),
      ...(t.pinned ? { pinned: true } : {}), ...(t.group != null ? { group: t.group } : {}), // 27.2
      ...(t.audible ? { audible: true } : {}), ...(isWeb(t) && wc.isAudioMuted() ? { muted: true } : {}) // 27.9
    }, wc);
  }
  /** A web tab: not the start page, a plugin home view or an Epoch page (27.9: only these mute). */
  const isWeb = t => !t.internal && !t.plugin && !isHomeUrl(t.view.webContents.getURL() || t.pending);
  const blockingOf = url => { try { return opts.blockingOf(url) !== false; } catch { return true; } };

  /**
   * Current space only. spaces[].name is the space id (pass-4 callers keep working); label is what the owner sees.
   * @returns {{ tabs: TabState[], activeId: number|null, space: string, spaceLabel: string, spaces: {name:string, label:string, tabs:number}[] }}
   */
  function list() {
    const labels = new Map(sp.list().map(s => [s.id, s.name]));
    return {
      tabs: inSpace(current).map(stateOf), activeId: active, space: current, spaceLabel: labels.get(current) || current,
      spaces: sp.ids().map(name => ({ name, label: labels.get(name) || name, tabs: inSpace(name).filter(t => !t.homeItem).length })),
      ...(opts.profile && require('./settings-store').of(opts.profile).get('fadeSleepingTabs') ? { fadeSleepingTabs: true } : {}),
      groups: groups(current) // 27.2: the current space's groups, in strip order
    };
  }
  /** Every space, for session save. @returns {{ current:string, spaces: Object<string, {tabs:TabState[], activeId:number|null, groups:object[]}> }} */
  function listAll() {
    const spaces = {};
    for (const name of sp.ids()) {
      const mine = inSpace(name);
      const a = name === current ? active : lastActive.get(name);
      spaces[name] = { tabs: mine.map(stateOf), activeId: mine.some(t => t.id === a) ? a : lastActive.has(name) ? null : (mine[0] ? mine[0].id : null), groups: groups(name) };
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
    if (t.id === fsId) { const [width, height] = opts.win.getContentSize(); return require('./motion').bounds(opts.win, t.view, { x: 0, y: 0, width, height }, null); } // the whole window
    const s = pairs.get(t.id);
    require('./motion').bounds(opts.win, t.view, s ? panes(s)[s.left === t.id ? 'left' : 'right'] : frame(), s ? `${s.left}:${s.right}` : 'single');
  }
  /** The bar's height (81, or 109 with the bookmarks bar) and the side panel's width; call layout() after. */
  function setFrame({ barHeight, right, left, bottom } = {}) {
    if (Number.isInteger(barHeight) && barHeight >= 0) opts.barHeight = barHeight; // 0: the bar floats over the page (full screen)
    if (Number.isInteger(right) && right >= 0) insetRight = right;
    if (Number.isInteger(left) && left >= 0) insetLeft = left;
    if (typeof bottom === 'boolean') bottomBar = bottom;
  }

  /** Tabs fill everything below the bar. Call on window resize. */
  function layout() { for (const t of tabs.values()) place(t); syncSplit(); }

  function invalidateNavigation(t) { t.origin?.cancel(); return t.origin = require('./home-themes').request(opts.profile, opts.win, t.id); }
  /** Starts a load. The returned promise is also pre-caught, so callers that do not await it never leak a rejection. */
  function load(t, url, origin = invalidateNavigation(t)) {
    t.restoring?.cancel();
    const focus=opts.profile&&require('./focus');
    if(focus&&focus.blocks(opts.profile,url)){ // the session's own page takes the view, once the page that is open agrees to leave; one the session ends itself is not asked
      const from=t.view.webContents.getURL(),show=()=>replaceView(t,url,{origin});
      const p=t.navigation=from&&!focus.blocks(opts.profile,from)?afterUnload(t,show):Promise.resolve(show());
      p.catch(()=>{});return p;
    }
    if (!url.startsWith(require('./safe-browsing').WARNING)) require('./safe-browsing').clearWarning(t.view.webContents);
    t.pending = url;
    t.sleeping = false;
    t.ownerTyping = false;
    t.lazy = false;
    // no white flash on our pages; a dashboard stays see-through so its background scene shows behind the cards
    t.view.setBackgroundColor(t.internal === 'dashboard' ? '#00000000' : isHomeUrl(url) || errorOf(url) || isInternalUrl(url) ? '#09090a' : '#ffffff');
    const p = t.loading = t.view.webContents.loadURL(t.plugin && isHomeUrl(url) ? t.plugin.url : url);
    p.catch(() => {}); // ERR_ABORTED etc.; the tab state events still report what happened
    return p;
  }

  function wire(t) {
    const view = t.view, wc = view.webContents;
    require('./page-document').track(wc);
    const mine = () => tabs.get(t.id) === t && !wc.isDestroyed();
    const changed = () => { if (tabs.get(t.id) === t) emitFrame(); }; // page events (title, loading, sound) share one update per frame (156)
    // every listener is recorded, so detach() can hand the page back to a ghost without closing it (pass 4.5, 17.6.4)
    t.listeners = [];
    const on = (ev, fn) => { wc.on(ev, fn); t.listeners.push([ev, fn]); };
    on('did-start-navigation', (e, url, inPlace, mainFrame) => {
      if (!t.tour) require('./first-web-page').observe(e.url ?? url, e.isMainFrame ?? mainFrame, e.isSameDocument ?? inPlace);
    });
    // A popup can close itself; Electron then clears view.webContents. Discard replaces its own destroyed view.
    on('destroyed', () => {
      if (managers.has(m) && tabs.get(t.id) === t && t.view === view && !t.discarding) {
        if (t.homeItem) setImmediate(() => { if (managers.has(m) && tabs.get(t.id) === t && t.view === view) { replaceView(t, t.internal === 'dashboard' ? INTERNAL.dashboard.url : HOME_URL); if (active === t.id) showOnly([]); } });
        else close(t.id, { quiet: true });
      }
    });
    if (t.internal === 'settings') for (const event of ['blur', 'did-start-loading']) on(event, () => { if (!wc.isDestroyed()) wc.setIgnoreMenuShortcuts?.(false); });
    const arrived = () => { if (t.leaving) { t.leaving = false; t.boundaryForward = []; } }; // §456: what lay ahead goes with the page that comes: the open one may stay, or it was a download
    // registered before `changed` so the resets are reported
    if (t.localFiles) t.localFiles.refused = url => setImmediate(() => { if (mine() && ['', 'about:blank'].includes(wc.getURL())) fileFailed(t, url, 0); });
    on('did-navigate', (_e, url, status) => {
      arrived(); leavePage.fresh(wc);
      if (status >= 400 && localSessions.isSession(wc.session)) setImmediate(() => { if (mine() && wc.getURL() === url) fileFailed(t, url, -6); });
      t.favicon = undefined; t.explicitTitle = undefined; t.blocked = 0; t.ownerTyping = false; t.mediaPlaying = false;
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
      if (!t.tour && opts.onVisit) opts.onVisit({ tabId: t.id, space: t.space, url, title: wc.getTitle(), inPage: false });
      if (opts.onNavigated) opts.onNavigated(t.id, url);
    });
    on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) arrived();
      if (!t.tour && isMainFrame && opts.onVisit) opts.onVisit({ tabId: t.id, space: t.space, url, title: wc.getTitle(), inPage: true });
    });
    on('page-title-updated', (_e, title, explicitSet) => { t.explicitTitle = explicitSet; if (!t.tour && opts.onTitle) opts.onTitle({ tabId: t.id, space: t.space, url: wc.getURL(), title }); });
    for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) on(ev, changed);
    on('page-favicon-updated', (_e, favicons) => {
      const u = favicons.find(f => /^(https?:|data:image\/)/i.test(f)), page = wc.getURL();
      if (u) iconOf(wc, u).then(d => { if (mine() && wc.getURL() === page && d !== t.favicon) { t.favicon = d; changed(); } }, () => {});
    });
    on('context-menu', (_e, params) => { if (opts.onContextMenu) opts.onContextMenu(t.id, params); });
    // Error pages (14.4): a failed main-frame load or a crashed renderer shows pages/error.html in the same tab.
    // Certificate errors are never bypassed: with no 'certificate-error' handler Electron rejects them and the load fails here.
    on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3 || t.internal || localSessions.isSession(wc.session) || errorOf(url) || require('./safe-browsing').warningOf(wc)) return;
      if(t.plugin){setImmediate(()=>{if(mine())replaceView(t,HOME_URL,{fallback:true});});return;} // -3 ERR_ABORTED: replaced, stopped or a download
      const insecure = require('./https-only').failed(wc, url, code); // 69: the upgrade failed: offer http instead
      setImmediate(() => { if (mine()) load(t, errorPageUrl(insecure ? { kind: 'insecure', code, ...insecure } : { kind: errorKind(code), code, url })); });
      require('./https-only').afterFailure(wc, code, u => !!errorOf(u)); // §188: a Wi-Fi sign-in page in the way opens here
    });
    on('render-process-gone', (_e, d) => {
      if (d.reason === 'clean-exit') return;
      opts.onCrashed?.(d);
      if(t.plugin){setImmediate(()=>{if(mine())replaceView(t,HOME_URL,{fallback:true});});return;}
      if (t.internal) { setImmediate(() => { if (mine()) load(t, ITEM[t.internal] ? t.pending : INTERNAL[t.internal].url); }); return; } // an internal page just comes back
      const url = wc.getURL() || t.pending;
      if (errorOf(url) || localSessions.isSession(wc.session)) return;
      setImmediate(() => { if (mine()) load(t, errorPageUrl({ kind: 'crash', code: d.exitCode, url })); });
    });
    let hung = false;
    on('unresponsive', () => { if (!hung && opts.onHung) { hung = true; Promise.resolve(opts.onHung(t.id)).finally(() => { hung = false; }); } });
    // details.url on current Electron; the positional url is the deprecated fallback. Internal pages never navigate;
    // while an agent run holds the tab, its gate decides every main-frame navigation and redirect (agent.run).
    const guard = (e, url) => {
      const u = e.url || url;
      if (e.isMainFrame === false && isHomeUrl(wc.getURL()) && require('./visualizer').allowsHomeFrame(wc, e, u)) return;
      if (require('./external-apps').classify(u)) { e.preventDefault(); if (t.gate) t.externalRefusal = require('./external-apps').OWNER; opts.onExternalApp?.(t, u, e.initiator || e.frame); return; }
      if (t.homeItem && e.isMainFrame !== false && isAllowedUrl(u, { from: wc.getURL() }) && (!t.gate || t.gate(u))) { e.preventDefault(); navigate(t.id, u, { owner: false }); return; }
      if(e.isMainFrame!==false&&opts.profile){
        if(t.internal==='focus'&&u?.split('?')[0]===require('./focus').PAGE&&wc.getURL().split('?')[0]===require('./focus').PAGE){const action=new URL(u).searchParams.get('action');if(['allow','end'].includes(action)){e.preventDefault();require('./focus').action(opts.profile,t.id,action);return;}}
        if(require('./focus').blocks(opts.profile,u)){e.preventDefault();replaceView(t,u);return;} // Chromium has asked the page before this event
      }
      if (t.internal || t.plugin || !(isAllowedUrl(u, { from: e.initiator?.url ?? e.frame?.url ?? wc.getURL(), warningAction: e.isMainFrame !== false }) || madeByPage(u, wc, e.isMainFrame !== false) || extensionPage(u, wc)) || (t.gate && e.isMainFrame !== false && !t.gate(u))) { e.preventDefault(); return; }
      if (e.isMainFrame !== false && localSessions.isSession(wc.session) && /^https?:/i.test(u)) {
        e.preventDefault(); navigate(t.id, u, { owner: false });
      } else if (e.isMainFrame !== false) invalidateNavigation(t);
    };
    on('will-navigate', guard);
    on('will-redirect', (e, url) => { if (files.isFile(e.url || url)) e.preventDefault(); else guard(e, url); });
    on('will-frame-navigate', guard);
    // A page leaving with unsaved changes (beforeunload): the event is synchronous, so a native sheet asks, not the bar.
    on('will-prevent-unload', e => {
      // a sleep's own close: its veto keeps the page. §177: a sleep Chromium never finished does not swallow the owner's later Leave or Stay
      if (t.discarding) { const own = Date.now() - (t.discardingAt || 0) < 2500; t.discarding(false); if (own) return; }
      if (['docs', 'chat', 'draw'].includes(t.internal)) return; // failed doc saves never offer a destructive Leave override
      if (leavePage.ask(opts.win, hostOf(wc.getURL()))) e.preventDefault();
    });
    on('input-event', (_e, i) => {
      leavePage.input(wc, i);
      if (GESTURES.has(i.type)) { t.gestureAt = Date.now(); require('./page-document').track(wc).ownerMoves++; focusSide(t); } // ownerMoves: a click or key may move the page (w7-chattabs)
      if (visibleIds().includes(t.id) && t.view.getVisible() && i.isTrusted !== false && ['keyDown', 'rawKeyDown'].includes(i.type) && !(i.modifiers || []).some(m => /control|meta|command/i.test(m))) t.ownerTyping = true;
      if (visibleIds().includes(t.id) && t.view.getVisible() && i.isTrusted !== false && (GESTURES.has(i.type) || ['keyDown', 'rawKeyDown', 'mouseWheel', 'touchStart'].includes(i.type))) require('./tab-activity').touch(t);
      if (opts.onInput && visibleIds().includes(t.id) && t.view.getVisible() && i.isTrusted !== false) opts.onInput(t.id, { ...i, trusted: true, visible: true }); // trusted means Electron input-event (no isTrusted field); DOM events cannot reach it and the agent never uses sendInputEvent
    });
    on('focus', () => focusSide(t)); // pass D1 (25.5): a click or key in the other side of a split makes it the focused one
    // 27.9: Chromium's audio state (it reports a muted tab's sound too); a moved view starts from what it plays now
    t.audible = typeof wc.isCurrentlyAudible === 'function' && wc.isCurrentlyAudible();
    t.stopMedia?.();
    t.stopMedia = require('./media-state').observe(wc, state => { t.mediaPlaying = state.eligible; });
    on('audio-state-changed', e => { t.audible = !!(e && e.audible); changed(); });
    // pass FS: the page asked for full screen (a video's button, F on a player) or left it (Esc, its own button, a navigation, a crash)
    on('enter-html-full-screen', () => { if (opts.onFullscreen && tabs.get(t.id) === t) opts.onFullscreen(t.id, true); });
    on('leave-html-full-screen', () => { if (opts.onFullscreen && tabs.get(t.id) === t) opts.onFullscreen(t.id, false); });
    // window.open and target=_blank: a real tab that keeps its opener (sign-in and payment pop-ups need it), at most one
    // per click or key press in the page, in the opener's space. Only local pages may open another local file.
    wc.setWindowOpenHandler(({ url, disposition, referrer }) => {
      if (require('./external-apps').classify(url)) { if (t.gate) t.externalRefusal = require('./external-apps').OWNER; opts.onExternalApp?.(t, url); return { action: 'deny' }; }
      const blank = !url || url === 'about:blank';
      if (t.internal || t.plugin || !(blank || isAllowedUrl(url, { from: wc.getURL() }) || madeByPage(url, wc, true)) || Date.now() - (t.gestureAt || 0) > GESTURE_MS) return { action: 'deny' };
      t.gestureAt = 0;
      // This API has no initiating frame, so file pop-ups fail closed while any non-file frame is present.
      if (files.isFile(url) && (referrer?.url && !files.isLocalPage(referrer.url) || wc.mainFrame?.framesInSubtree?.some(f => !files.isLocalPage(f.url)))) return { action: 'deny' };
      if (files.isFile(url)) { create({ url, activate: disposition !== 'background-tab', space: t.space, owner: false, fileRoots: new Set(t.localFiles?.roots) }); return { action: 'deny' }; }
      if (localSessions.isSession(wc.session)) {
        if (!blank) create({ url, activate: disposition !== 'background-tab', space: t.space });
        return { action: 'deny' };
      }
      if (!blank && opts.onOpenLink?.(t.id, url, disposition)) return { action: 'deny' };
      return {
        action: 'allow', outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: { ...tabPrefs(opts.profile), sandbox: true, contextIsolation: true, nodeIntegration: false, ...PAGE_FS } },
        // o.webContents is the new page that keeps window.opener; it is absent for noopener, then the tab loads url itself
        createWindow: o => {
          const made = tabs.get(create({ url: blank ? 'about:blank' : url, activate: disposition !== 'background-tab', space: t.space, webContents: o.webContents, opener: t.id, temporary: t.tempSession || null }));
          made.maker = /^blob:/i.test(wc.getURL()) ? t.maker : { url: wc.getURL(), title: wc.getTitle() }; // §447: where a document this page builds in it comes back to
          return made.view.webContents;
        }
      };
    });
    on('before-input-event', (e, input) => {
      if (input.type === 'keyDown' && input.key === '/' && !input.meta && !input.control && !input.alt && isHomeUrl(wc.getURL())) {
        e.preventDefault();
        opts.onSlash();
      }
    });
    // pass 4.5 (17.8.3): the start page finished loading in this tab; main applies the profile's start-page prefs
    on('did-finish-load', () => {
      if (!mine()) return;
      if (opts.onHomeReady && isHomeUrl(wc.getURL())) { try { opts.onHomeReady(t.id); } catch {} }
      // The standalone Ghost tab has its own lifecycle. Only the drawer
      // receives the recording scope attached to a specific reply.
      if (t.internal === 'ghosts' && internalOf(wc.getURL()) === 'ghosts') wc.send('ghosts:view', { open: true });
    });
    t.closed = new Promise((_, reject) => wc.once('destroyed', () => reject(new Error('tab closed'))));
    t.closed.catch(() => {});
    // pass D1 (25.2): picture in picture and the blocker's cosmetic filtering watch every tab's page (they add their own listeners)
    require('./safe-browsing').markAgent(wc, !!t.gate);
    // a hook may return a disposer (blocker.watch): detach() calls it when the page goes back to being a ghost
    if (opts.onWebContents) { try { const off = opts.onWebContents(t.id, wc, { tour:t.tour }); t.unhook = typeof off === 'function' ? off : null; } catch (e) { process.stderr.write(`tab hook failed: ${e.message}\n`); } }
  }

  /**
   * New tab (home when url omitted) in `space` (default: the current one). url must already be normalized/allowed.
   * Owner files get an isolated local-files session; internal pages and web tabs keep their own sessions.
   * Activates it unless activate:false. @returns {number} id
   */
  function create({ url = HOME_URL, newItem = false, activate: act = true, space, lazy = false, webContents: guest, view: adopt, opener = null, history = null, lastUsedAt = null, lastActiveAt = null, homeDefault = true, dashboardId = null, owner = true, fileRoots, origin: suppliedOrigin = null, gate = null, regular = false, temporary = null, tour = false } = {}) {
    if (!require('./settings-store').aiOn() && ['chat', 'ghosts', 'lab', 'art', 'captions'].includes(internalByLabel(url) || internalOf(url))) return null;
    const { WebContentsView } = require('electron');
    if (!sp.has(space)) space = current;
    // regular (§160): + and ⌘T open an ordinary, closable tab on Home beside the space's fixed Home item
    const homeItem = !regular && !adopt && !guest && (isHomeUrl(url) || url === HOME_LABEL);
    if (homeItem) {
      url = HOME_URL;
      const existing = tabs.get(homeTab({ space }));
      if (existing) {
        if (act) {
          activate(existing.id);
          const chosen = homeDefault && opts.profile && require('./dashboard-defaults').chosen(opts.profile, space);
          themedSurface(chosen || null);
        }
        return existing.id;
      }
    }
    if(homeDefault&&homeItem&&opts.profile){dashboardId=require('./dashboard-defaults').chosen(opts.profile,space);if(dashboardId&&!inSpace(space).some(t=>t.internal==='dashboard'))url=INTERNAL.dashboard.url;}
    const internal = internalOf(url); // 'settings'|'chat'|'import'|'ghosts'|null
    const open = !homeItem && !(newItem && ITEM[internal]) && internal && inSpace(space).find(x => x.internal === internal && (!ITEM[internal] || (x.view.webContents.getURL() || x.pending) === url)); // one of each internal page per space (⌘⇧T, tabs:new)
    if (open) { cancelChatClose(open); if(dashboardId)open.dashboardId=dashboardId;if (act || active == null) activate(open.id); return open.id; }
    const prefs = { ...opts.viewPrefs, ...(internal ? {} : { ...tabPrefs(opts.profile), preload: undefined }), sandbox: true, contextIsolation: true, nodeIntegration: false, ...PAGE_FS };
    if (internal) prefs.preload = INTERNAL[internal].preload;
    else if (sp.sessionFor) prefs.session = sp.sessionFor(space);
    if (internal && opts.profile && opts.profile.incognito) prefs.session = require('./incognito').uiSession(opts.profile); // 25.4: never the saved default session
    // §189: a temporary tab's own throwaway session (true: a new one; a session: its opener's, for the pop-ups it opens)
    const tempSession = !internal && temporary && opts.profile && (!opts.profile.incognito || tour) ? (temporary === true ? require('./temp-tabs').session(opts.profile) : temporary)
      : !internal && adopt && require('./temp-tabs').isTemporary(adopt.webContents.session) ? adopt.webContents.session : null; // §457: a peeked link kept as a tab stays temporary too
    if (tempSession) prefs.session = tempSession;
    const handoff = adopt && detached.get(adopt);
    const local = handoff?.localFiles || (files.isLocalPage(url) ? localSessions.create(opts.profile, fileRoots) : null);
    if (adopt) detached.delete(adopt);
    if (local && !handoff) { if (owner && !adopt) local.grant(url); Object.assign(prefs, filePrefs(local)); guest = null; adopt = null; }
    // guest: a pop-up's WebContents, already set up by Chromium from its opener (same session, no preload); it loads itself
    // adopt: a ghost tab's own view (ghost.takeOver / surface), page and session kept; Electron cannot re-wrap its WebContents
    const homePlugin = !internal && !adopt && !guest && isHomeUrl(url) && opts.profile && require('./plugins').isInitialized() ? require('./home-themes').background(opts.profile, opts.viewPrefs) : null;
    if (!internal && !adopt && !guest && isHomeUrl(url) && opts.profile && (require('./home-themes').usesHost(opts.profile) || require('./plugins').isInitialized()) && !homePlugin) url = pathToFileURL(path.join(P.PAGES_DIR, 'start.html')).href;
    const view = homePlugin ? homePlugin.view : adopt && !internal ? adopt : new WebContentsView(guest && !internal ? { webContents: guest } : { webPreferences: prefs });
    const t = { id: nextId++, tour, homeItem, pinned: homeItem, view, tempSession, localFiles: local, guest: !!guest, plugin: homePlugin, backgroundId: homePlugin?.id || null, pending: url, favicon: undefined, closed: null, space, internal, dashboardId, blocked: 0, lazy: false, lastUsedAt: Number.isSafeInteger(lastUsedAt) && lastUsedAt >= 0 && lastUsedAt <= Date.now() ? lastUsedAt : Date.now(), gestureAt: 0, gate,
      lastActiveAt: require('./tab-activity').validTime(lastActiveAt) ? lastActiveAt : Date.now(),
      opener: Number.isInteger(opener) ? opener : null, mediaPlaying: !!(adopt || guest) }; // the tab whose page opened this one (takeover ties pop-ups to a task)
    if (handoff) { Object.assign(t, handoff); if (t.restoring?.settled) delete t.restoring; else if (t.restoring) t.restoring.tab = t; }
    tabs.set(t.id, t);
    normalize(space);
    const origin = t.origin = suppliedOrigin || invalidateNavigation(t);
    const profiles = require('./profiles');
    profiles.tag(view.webContents, opts.profile || profiles.fallback()); // 17.3.2: sender -> profile
    wire(t);
    if (gate) require('./safe-browsing').markAgent(view.webContents, true);
    if (internal && opts.profile) require('./looks').attach(view.webContents, opts.profile, internal);
    if (opts.profile && (internal === 'dashboard' || !homePlugin && isHomeUrl(url))) require('./home-themes').attach(opts.profile, opts.win, view, internal === 'dashboard' ? 'dashboard' : 'home', 'launch', origin);
    if (internal === 'dashboard') view.setBackgroundColor('#00000000');
    view.setVisible(false);
    opts.win.contentView.addChildView(view);
    opts.raiseShell(); // the shell view must stay the topmost child
    place(t);
    if ((adopt || guest) && !internal) view.setBackgroundColor('#ffffff');
    else if (lazy && !act) { // session restore: loads on first activate; until then its title is the one history kept
      t.lazy = true;
      if (okHistory(history)) t.savedHistory = history;
      if (opts.titleOf) { try { t.savedTitle = String(opts.titleOf(space, url) || '').slice(0, 300); } catch {} }
    }
    else if (!internal && !homePlugin && !isHomeUrl(url) && okHistory(history)) restoreHistory(t, history, url); // 27.2: Duplicate
    else load(t, url, origin);
    if (t.plugin) t.plugin.view = t.view;
    if (act || (active == null && !t.lazy)) activate(t.id, origin); else emit(); // restore activates the saved active tab itself
    if (act && homeItem && dashboardId && !internal) themedSurface(dashboardId);
    return t.id;
  }

  /** {entries, index} as navigationHistory.getAllEntries() / getActiveIndex() give them: entries from memory, none an Epoch page. */
  const okHistory = h => !!h && Array.isArray(h.entries) && h.entries.length > 0 &&
    Number.isInteger(h.index) && h.index >= 0 && h.index < h.entries.length &&
    h.entries.every(e => e && typeof e.url === 'string' && e.url.length <= MAX_INPUT && !isInternalUrl(e.url));
  /** A web tab comes back with its back and forward list (as replaceView does); url when Chromium refuses it. */
  function restoreHistory(t, history, url) {
    if (t.internal || t.plugin || isHomeUrl(url) || isInternalUrl(url)) { load(t, url); return; }
    if (history.entries.some(e => files.isLocalPage(e.url) !== files.isLocalPage(url))) { load(t, url); return; }
    if(opts.profile&&require('./focus').blocks(opts.profile,url)){load(t,url);return;}
    const wc = t.view.webContents;
    t.restoring?.cancel();
    const controller = new AbortController();
    const r = t.restoring = { tab: t, wc, url: history.entries[history.index].url, started: false, cancelled: false,
      cancel() { r.cancelled = true; controller.abort(); } };
    const current = () => r.tab.restoring === r && !r.cancelled && (r.detached || tabs.get(t.id) === t) && r.tab.view.webContents === wc && !wc.isDestroyed();
    // Restoration belongs to the page; its cancellation listeners survive adoption until readiness settles.
    const listeners = [], on = (event, fn) => { wc.on(event, fn); listeners.push([event, fn]); };
    on('did-start-navigation', (e, next, inPlace, main) => {
      if (!(e?.isMainFrame ?? main)) return;
      if ((e?.isSameDocument ?? inPlace) && (e?.url || next) === r.url) return;
      if (!r.started && (e?.url || next) === r.url) r.started = true;
      else if (!(r.refreshing && (e?.url || next) === r.url)) r.cancel();
    });
    on('did-navigate', () => { r.committed = true; });
    on('input-event', (_e, i) => {
      if (r.committed && (r.detached || visibleIds().includes(t.id)) && r.tab.view.getVisible() && i.isTrusted !== false && GESTURES.has(i.type)) r.cancel();
    });
    t.pending = url; t.lazy = false; t.sleeping = false; delete t.savedHistory;
    t.view.setBackgroundColor('#ffffff');
    const { wait } = require('./contents-wait');
    const options = { signal: controller.signal, cancel: ['destroyed', 'render-process-gone'] };
    r.promise = wait(wc, async () => {
      try { await wc.navigationHistory.restore({ entries: history.entries, index: history.index }); }
      catch { if (current()) await (r.detached ? wc.loadURL(url) : load(t, url)); return; }
      // Chromium's RESTORE load can leave a stale blank page; revalidate without losing back/forward entries.
      if (current() && !t.internal && !t.plugin && !isHomeUrl(wc.getURL()) && !isInternalUrl(wc.getURL())) {
        r.refreshing = true;
        const loaded = wait(wc, 'did-stop-loading', options);
        try { wc.reload(); } catch { r.cancel(); }
        await loaded;
      }
    }, options)
      // A stalled restore/refresh keeps the live view and history available for hand-back.
      .catch(() => { r.cancel(); })
      .finally(() => { r.settled = true; for (const [event, fn] of listeners) wc.removeListener(event, fn); if (r.tab.restoring === r) delete r.tab.restoring; });
    t.loading = r.promise;
    r.promise.catch(() => {});
  }

  function replaceView(t, url, {history=null,fallback=false,origin=invalidateNavigation(t),moment='frompage'}={}) {
    t.restoring?.cancel();
    const blocked=opts.profile&&require('./focus').page(opts.profile,url,t.id);if(blocked){url=blocked;history=null;t.internal='focus';}
    if (fsId === t.id) endFs(); // its page leaves the screen with its renderer
    const old = t.view; let wc; try { wc = old.webContents; } catch {}
    t.stopMedia?.(); t.stopMedia = null;
    if (t.unhook) { try { t.unhook(); } catch {} t.unhook = null; }
    for (const [ev, fn] of t.listeners || []) wc?.removeListener(ev, fn);
    const exiting = !isHomeUrl(url) && !internalOf(url) && require('./home-themes').exit(opts.profile, opts.win, old, opts.raiseShell, false, origin);
    if (!exiting) {
      try { old.setVisible(false); opts.win.contentView.removeChildView(old); } catch {}
      try { t.plugin?.close(); } catch {}
      if (wc && !wc.isDestroyed()) wc.close();
    }
    t.internal = internalOf(url);
    const home = isHomeUrl(url), plugin = !fallback && home && opts.profile && require('./plugins').isInitialized() ? require('./home-themes').background(opts.profile, opts.viewPrefs) : null;
    t.plugin = plugin; t.backgroundId = plugin?.id || null;
    t.view = plugin ? plugin.view : new (require('electron').WebContentsView)({ webPreferences: { ...opts.viewPrefs, ...(t.internal ? { preload: INTERNAL[t.internal].preload } : { ...tabPrefs(opts.profile), preload: undefined }), session: t.internal ? (opts.profile?.incognito ? require('./incognito').uiSession(opts.profile) : undefined) : t.tempSession || sp.sessionFor(t.space), ...(files.isLocalPage(url) ? filePrefs(t.localFiles) : {}), sandbox: true, contextIsolation: true, nodeIntegration: false, ...PAGE_FS } });
    require('./profiles').tag(t.view.webContents, opts.profile);
    if(t.internal&&opts.profile)require('./looks').attach(t.view.webContents,opts.profile,t.internal);
    if (t.muted && !home) t.view.webContents.setAudioMuted(true); // 27.9: muted while the tab lives (never the start page)
    wire(t);
    if (opts.profile && (t.internal === 'dashboard' || home && !plugin)) require('./home-themes').attach(opts.profile, opts.win, t.view, t.internal === 'dashboard' ? 'dashboard' : 'home', moment, origin);
    opts.win.contentView.addChildView(t.view); place(t); t.view.setVisible(visibleIds().includes(t.id)); opts.raiseShell();
    t.lazy=false;t.guest=false;t.pending=url;
    if(history && !plugin && t.view.webContents.navigationHistory.restore) restoreHistory(t,history,url);
    else load(t, home && !plugin ? pathToFileURL(path.join(P.PAGES_DIR, 'start.html')).href : url, origin); emit();
  }
  function refreshBackgrounds() {
    if (!opts.profile) return;
    const store = require('./plugins').of(opts.profile), selected = require('./home-themes').backgroundId(opts.profile);
    const id = selected && require('./plugins').entries.has(selected) && store.state(selected).enabled && store.current(selected).manifest.provides.includes('background') ? selected : null;
    for (const t of tabs.values()) if (isHomeUrl(t.pending) || isHomeUrl(t.view.webContents.getURL())) {
      if (t.sleeping) continue;
      const same = id === t.backgroundId && (!id || JSON.stringify(store.current(id)) === JSON.stringify(t.plugin.snapshot));
      if (!same) replaceView(t, HOME_URL);
    }
  }

  function cancelChatClose(t) {
    if (t.internal === 'chat' && t.docsLeaving?.closing) {
      t.docsLeaving.controller.abort();
      t.docsLeaving = null;
    }
  }

  function saveDocs(t, next, closing = false) {
    if (!['docs', 'chat', 'draw'].includes(t.internal) || t.docsSaved || !alive(t)) return false;
    if (!t.docsLeaving) {
      const wc = t.view.webContents, leaving = t.docsLeaving = { next, closing, controller: new AbortController() };
      require('./docs').beforeLeave([wc], { signal: leaving.controller.signal }).then(ok => {
        if (t.docsLeaving !== leaving) return;
        t.docsLeaving = null;
        if (!ok || tabs.get(t.id) !== t || t.view.webContents !== wc || wc.isDestroyed()) return;
        t.docsSaved = true; try { leaving.next(); } finally { t.docsSaved = false; }
      });
    }
    return true;
  }

  /** A web page the owner clicked or typed in since it loaded. */
  const mayAsk = t => !t.internal && !t.plugin && !t.lazy && alive(t) && leavePage.used(t.view.webContents);
  const pagesThatMayAsk = (ids = [...tabs.keys()]) => ids.map(id => tabs.get(id)).filter(t => t && mayAsk(t));
  /**
   * Asks each such page whether it may go, bringing one that objects forward; one used while another was asked is asked
   * again, so all of them may go when this ends. The owner is then back on the tab they were on, unless they went elsewhere
   * meanwhile, and a page brought forward only to ask is as it was: not typed in now, nor just used (§457).
   * @returns {Promise<boolean>} false: the owner stays
   */
  async function leavePages(ids, show = () => {}) {
    let back = null, shown = null; const undo = [];
    for (let t; (t = pagesThatMayAsk(ids)[0]);) if (!await leavePage.mayClose(t.view.webContents, wc => {
      if (tabs.get(t.id) !== t) return true;
      if (!visibleIds().includes(t.id)) {
        if (active !== shown) back = active;
        const { lastUsedAt, lastActiveAt, seenAt, space } = t, g = gmap.get(t.group), collapsed = g?.collapsed, last = lastActive.get(space);
        undo.unshift(() => { Object.assign(t, { lastUsedAt, lastActiveAt, seenAt }); if (g) g.collapsed = collapsed; if (last === undefined) lastActive.delete(space); else lastActive.set(space, last); });
        activate(shown = t.id);
      }
      show(); return leavePage.ask(opts.win, hostOf(wc.getURL()));
    })) return false;
    if (shown != null && active === shown && activate(back)) { for (const f of undo) f(); emit(); }
    return true;
  }
  /** Home cannot close; closing the last regular tab reveals the existing Home. @returns {boolean} false if unknown */
  function close(id, { quiet = false } = {}) { // quiet: a tab Epoch opened for itself, not one ⌘⇧T should bring back
    const t = tabs.get(id);
    if (!t || t.homeItem && sp.has(t.space)) return false;
    if (!quiet && mayAsk(t)) { // §447: its page may object; the tab goes once it, or the owner, agrees
      t.asking ||= leavePages([id]).then(ok => { t.asking = null; if (ok && tabs.get(id) === t) close(id); });
      return true;
    }
    if (t.internal === 'chat' && alive(t)) { try { t.view.webContents.send('voice:closed', {}); } catch {} }
    if (saveDocs(t, () => close(id, { quiet }), true)) return true;
    // A discarded renderer (or plugin teardown) may already be gone; finish the model even if native cleanup fails.
    const safely = fn => { try { return fn(); } catch {} };
    if (!quiet && opts.onClosed) safely(() => opts.onClosed(require('./nav-extras').snapshotTab(m, id)));
    const was = visibleIds(), s = pairs.get(id), sib = [...tabs.values()].filter(x => x.space === t.space && (x === t || alive(x))), i = sib.indexOf(t);
    if (fsId === id) { safely(endFs); fsId = null; }
    tabs.delete(id);
    if (lastActive.get(t.space) === id) lastActive.delete(t.space);
    if (lastWeb.get(t.space) === id) lastWeb.delete(t.space);
    if (s) {
      pairs.delete(s.left); pairs.delete(s.right);
      for (const x of [s.left, s.right]) if (tabs.has(x)) safely(() => place(tabs.get(x)));
    }
    normalize(t.space); // 27.2: a group whose last tab closed is gone
    disposeTab(t);
    if (active === id || (current === t.space && !alive(tabs.get(active)))) {
      const next = nextOf(sib, i, s);
      if (next) safely(() => activate(next.id));
      else { active = null; safely(() => create({ space: t.space })); }
    } else if (s || was.includes(id)) safely(() => showOnly(was));
    safely(emit);
    return true;
  }

  function disposeTab(t) {
    const safely = fn => { try { return fn(); } catch {} };
    safely(() => t.discarding?.(false));
    safely(() => t.stopMedia?.()); t.stopMedia = null;
    safely(() => t.unhook?.()); t.unhook = null;
    const view = safely(() => t.view), wc = safely(() => view?.webContents);
    for (const [ev, fn] of t.listeners || []) safely(() => wc?.removeListener(ev, fn));
    t.listeners = []; t.gate = null;
    const themeExit = t.themeExit && require('./home-themes').exit(opts.profile, opts.win, view, opts.raiseShell, true, t.origin);
    if (!themeExit) t.origin?.cancel();
    if (view && !themeExit) { safely(() => view.setVisible(false)); safely(() => opts.win.contentView.removeChildView(view)); }
    if (t.plugin) safely(() => t.plugin.close());
    if (wc && !themeExit) safely(() => { if (!wc.isDestroyed()) wc.close(); });
    safely(() => t.restoring?.cancel());
    safely(() => t.localFiles?.close());
  }

  /**
   * pass 4.5 (17.6.4): take a web tab out of the strip WITHOUT closing its page, for ghost.submerge (a surfaced ghost
   * going back to being a ghost after hand back). Its listeners come off and its pop-ups are refused; the view stays in
   * the window, hidden, for ghosts. Moving/local views leave the source window and carry their controller to create(). The usual neighbour (or a new home tab) takes over when it was active.
   * onRestore transfers pending restoration and its readiness to the adopted handle.
   * @returns {import('electron').WebContentsView|null} null for an unknown, internal or closed tab
   */
  function detach(id, { moving = false, onRestore } = {}) {
    const t = tabs.get(id);
    if (!t || t.homeItem || t.internal || !alive(t)) return null;
    if (fsId === id) endFs();
    const was = visibleIds(), s = dropPair(id), sib = inSpace(t.space), i = sib.indexOf(t), wc = t.view.webContents;
    if (t.restoring) { t.restoring.detached = true; onRestore?.(t.restoring.promise); }
    tabs.delete(id);
    normalize(t.space); // 27.2: a group whose last tab left is gone
    if (lastActive.get(t.space) === id) lastActive.delete(t.space);
    if (lastWeb.get(t.space) === id) lastWeb.delete(t.space);
    t.stopMedia?.(); t.stopMedia = null;
    for (const [ev, fn] of t.listeners || []) wc.removeListener(ev, fn);
    t.listeners = [];
    if (t.unhook) { try { t.unhook(); } catch {} t.unhook = null; } // the blocker's cosmetic and scriptlet listeners too
    t.gate = null;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    t.view.setVisible(false);
    detached.set(t.view, { restoring: t.restoring, loading: t.loading, localFiles: t.localFiles, boundaryBack: t.boundaryBack, boundaryForward: t.boundaryForward, leaving: t.leaving, lazy: t.lazy, sleeping: t.sleeping, savedHistory: t.savedHistory, savedTitle: t.savedTitle, maker: t.maker, tempSession: t.tempSession, volume: t.volume });
    wc.once('destroyed', () => { if (detached.delete(t.view)) t.localFiles?.close(); });
    if (moving || t.localFiles) opts.win.contentView.removeChildView(t.view);
    if (active === id) {
      const next = nextOf(sib, i, s);
      if (next) activate(next.id);
      else { active = null; create({ space: t.space }); }
    } else { if (s) showOnly(was); emit(); }
    return t.view;
  }

  /** Activating a tab of another space switches to that space. @returns {boolean} false if unknown */
  function activate(id, origin = null) {
    const t = tabs.get(id);
    if (!t) return false;
    if (!recentStepping) endRecentCycle();
    if (t.homeItem && !alive(t)) replaceView(t, t.internal === 'dashboard' ? INTERNAL.dashboard.url : HOME_URL);
    cancelChatClose(t);
    if (origin) { if (t.origin !== origin) t.origin?.cancel(); t.origin = origin; origin.move(id); }
    require('./home-themes').cancelExit(opts.profile);
    require('./home-themes').cancelPresentation(opts.profile, opts.win, origin);
    if(t.dashboardId)opts.onDashboardDefault?.(t.dashboardId);
    if (fsId != null && id !== fsId) endFs(); // a tab switch while a page is in full screen leaves it first, as in Chrome
    const previous = current, wasVisible = visibleIds();
    active = id;
    t.lastUsedAt = Date.now();
    if (!recentCycle) require('./tab-activity').touch(t);
    current = t.space;
    if (homeTab() == null) create({ space: current, activate: false, lazy: true });
    if (previous !== current) require('./space-sleep').changed(m);
    if (!recentCycle) t.seenAt = ++seen;
    if (t.group != null && gmap.has(t.group)) gmap.get(t.group).collapsed = false; // 27.2 invariant 4: the active tab shows
    if (previous !== current && opts.onSpaceChange) opts.onSpaceChange(sp.labelOf(previous) || previous, sp.labelOf(current) || current);
    lastActive.set(t.space, id);
    if (!t.internal) lastWeb.set(t.space, id);
    showOnly(wasVisible, origin);
    t.view.webContents.focus();
    opts.onActive(id);
    emit();
    return true;
  }
  /** ⌘1 to ⌘8: that tab of the strip; ⌘9: the last one. */
  function activateAt(n) {
    const strip = inSpace(current).filter(t => !t.homeItem && !gmap.get(t.group)?.collapsed), t = n === 9 ? strip.at(-1) : strip[n - 1];
    return !!t && activate(t.id);
  }
  /** The tabs on screen: the active one, plus its split partner (25.5). */
  function visibleIds() { if (fsId != null) return [fsId]; const s = shownPair(); return s ? [s.left, s.right] : active == null ? [] : [active]; }
  /** Shows exactly visibleIds() (a restored tab loads when first shown); tabs that stop showing hear it first. */
  function showOnly(wasVisible, origin = null) {
    const shown = visibleIds();
    for (const x of shown) { const v = tabs.get(x); if (v && v.lazy) { if (v.sleeping && isHomeUrl(v.pending)) replaceView(v, HOME_URL); else if (v.savedHistory) restoreHistory(v, v.savedHistory, v.pending); else load(v, v.pending); } }
    // pass D1 (25.2): tabs that stop being visible hear it before their view hides (auto picture in picture)
    if (opts.onDeactivate) for (const x of wasVisible) if (!shown.includes(x) && tabs.has(x)) { try { opts.onDeactivate(x); } catch {} }
    for (const x of tabs.values()) {
      if (wasVisible.includes(x.id) && !shown.includes(x.id)) x.lastUsedAt = Date.now();
      if (!recentCycle && (wasVisible.includes(x.id) || shown.includes(x.id))) require('./tab-activity').touch(x);
      x.view.setVisible(shown.includes(x.id));
    }
    if (opts.profile) require('./home-themes').sync(opts.profile, origin);
    if (opts.onVisibility) opts.onVisibility();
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
   * pass FS (ARCHITECTURE.md 28): id's page is in full screen: its view fills the whole window above every other view, and
   * every other tab (a split's other side too) hides without onDeactivate, so nothing pops out. null puts the layout back.
   * @returns {boolean} false for a tab that is not on screen
   */
  function setFullscreen(id) {
    if (id != null && (!tabs.has(id) || !alive(tabs.get(id)) || !visibleIds().includes(id))) return false;
    const was = fsId != null ? tabs.get(fsId) : null, kids = opts.win.contentView.children || [];
    if (id != null && fsId == null) fsAt = kids.indexOf(tabs.get(id).view);
    for (const x of visibleIds()) require('./tab-activity').touch(tabs.get(x)); // a pane full screen hides was in use until now (showOnly's rule)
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
    if (unsplittable(ta) || unsplittable(tb) || a === b || ta.space !== tb.space) return { ok: false, error: 'bad-input', message: 'pick two tabs of one space' };
    const was = visibleIds();
    for (const x of was) require('./tab-activity').touch(tabs.get(x)); // a pane this pair replaces was in use until now (activate only sees the new pair)
    dropPair(a); dropPair(b);
    const s = { left: a, right: b, ratio: clampRatio(typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : 0.5, avail()) };
    pairs.set(a, s); pairs.set(b, s);
    moveAfter(b, a);
    normalize(ta.space); // 27.2 invariant 3: b gets a's pin and group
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
  function setSpace(name, { restore = false } = {}) {
    if (!sp.has(name)) return false;
    endRecentCycle();
    if (name === current && active != null && !restore) return true;
    let home = tabs.get(homeTab({ space: name }));
    const remembered = tabs.get(lastActive.get(name));
    const last = remembered && remembered.space === name && alive(remembered) ? remembered : null;
    if (!home && !last) { create({ space: name }); return true; }
    if (!home) home = tabs.get(create({ space: name, activate: false, lazy: true }));
    const t = last || home;
    if (t) return activate(t.id);
    create({ space: name });
    return true;
  }

  const withTab = (id, fn) => { const t = tabs.get(id); if (!t) return false; fn(t.view.webContents, t); return true; };
  /** url must already be normalized/allowed. Never loads web content into an internal view or an internal page into a web view. */
  /** gated (31, an extension's tabs.update): a main-process load skips will-navigate, so an agent's gate is asked here. */
  function destination(t, url, { owner = true, blank = false } = {}) {
    if (!t.homeItem || isHomeUrl(url) || url === HOME_LABEL || internalOf(url) === 'dashboard') return t;
    const internal = internalOf(url);
    const gate = owner || internal ? null : t.gate;
    const id = create({ url: blank ? 'about:blank' : url, space: t.space, owner, gate });
    if (!internal && t.pageBinding) { t.pageBinding.tab = tabs.get(id); tabs.get(id).pageBinding ||= t.pageBinding; delete t.pageBinding; }
    t.gate = null; require('./safe-browsing').markAgent(t.view.webContents, false);
    return tabs.get(id);
  }
  /** §447: a local file that is gone (-6), or of a type no page shows: the tab says so instead of staying empty. */
  function fileFailed(t, url, code) {
    const before = rendererState(t, true), h = before.history;
    if (h?.entries.at(-1)?.url === url) h.entries.pop();
    const last = h?.entries.at(-1);
    if (last) t.boundaryBack = (t.boundaryBack || []).concat({ ...before, url: last.url, history: { entries: h.entries, index: h.entries.length - 1 } }).slice(-20);
    replaceView(t, errorPageUrl({ kind: 'file', code, url }));
  }
  function navigate(id, url, { gated = false, owner = true } = {}) {
    if (!require('./settings-store').aiOn() && ['chat', 'ghosts', 'lab', 'art', 'captions'].includes(internalByLabel(url) || internalOf(url))) return { ...require('./settings-store').AI_OFF };
    const t = tabs.get(id);
    if (!t) return false;
    if (gated && t.gate && !t.gate(url)) return false;
    if (isHomeUrl(url) || url === HOME_LABEL) { create({ space: t.space }); return true; }
    if (destination(t, url, { owner }) !== t) return true;
    const origin = invalidateNavigation(t);
    const ik = internalOf(url);
    if (ik) { if (ITEM[ik]) create({ url }); else if (t.internal !== ik) openInternal(ik); return true; } // internal pages never load in a web view
    if (saveDocs(t, () => navigate(id, url, { gated, owner }))) return true;
    if (t.internal === 'dashboard' && opts.profile && require('./home-themes').usesHost(opts.profile) && !files.isLocalPage(url)) {
      const before = rendererState(t);
      t.boundaryBack = (t.boundaryBack || []).concat(before).slice(-20); t.boundaryForward = [];
      replaceView(t, url, { origin }); t.navigation = Promise.resolve(); return true;
    }
    if (t.internal === 'dashboard' && opts.profile) t.themeExit = true;
    if (t.internal) { // web content never loads in an internal view: a new tab takes its place, and its side of a split
      const s = pairs.get(id), n = create({ url, space: t.space, activate: !s, owner, origin }), tn = tabs.get(n);
      tn.pinned = t.pinned; tn.group = t.group; moveAfter(n, id); // 27.2: it takes the tab's place, pin and group
      if (s) {
        const was = visibleIds();
        pairs.delete(id); pairs.set(n, s); s[s.left === id ? 'left' : 'right'] = n;
        place(tn);
        if (active === id) activate(n, origin); else { showOnly(was, origin); emit(); }
      }
      close(id); return true;
    }
    if (files.isLocalPage(url)) {
      t.localFiles ||= localSessions.create(opts.profile);
      if (owner) t.localFiles.grant(url);
    }
    const fileBoundary = localSessions.isSession(t.view.webContents.session) !== files.isLocalPage(url);
    if ((t.plugin || isHomeUrl(t.pending) && opts.profile && require('./home-themes').usesHost(opts.profile)) && !isHomeUrl(url) || !t.plugin && isHomeUrl(url) && !isHomeUrl(t.pending) || fileBoundary) {
      t.restoring?.cancel();
      const before=rendererState(t, fileBoundary);
      t.navigation = afterUnload(t,()=>{t.boundaryBack=(t.boundaryBack||[]).concat(before).slice(-20);t.boundaryForward=[];return replaceView(t,url,{origin});});
      t.navigation.catch(() => {}); return true;
    }
    t.leaving = true; t.navigation = Promise.resolve(); load(t, url, origin); return true;
  }
  function themedSurface(dashboardId = null, geometry = Promise.resolve(), origin = null) {
    let t = tabs.get(dashboardId ? active : homeTab({ startPage: true }) ?? create({ homeDefault: false }));
    if (!t) { const id = create({ homeDefault: false }); t = tabs.get(id); }
    const id = t.id, url = dashboardId ? INTERNAL.dashboard.url : HOME_URL;
    if (origin && !origin.valid) return id;
    const existing = dashboardId && t.homeItem && inSpace(t.space).find(x => x !== t && x.internal === 'dashboard');
    if (existing) {
      // Keep the fixed id and the live dashboard document, including unsaved editor state.
      const wc = existing.view.webContents, oldId = existing.id, before = rendererState(t);
      origin ||= invalidateNavigation(t);
      origin.move(oldId);
      if (fsId === oldId) endFs();
      dropPair(oldId);
      existing.stopMedia?.(); existing.stopMedia = null;
      try { existing.unhook?.(); } catch {} existing.unhook = null;
      for (const [event, fn] of existing.listeners || []) wc.removeListener(event, fn);
      tabs.delete(oldId); tabs.set(id, existing);
      if (lastWeb.get(t.space) === oldId) lastWeb.delete(t.space);
      if (t.origin === origin) t.origin = null;
      disposeTab(t);
      existing.id = id; existing.homeItem = true; existing.pinned = true; existing.group = null;
      existing.boundaryBack = (t.boundaryBack || []).concat(before).slice(-20); existing.boundaryForward = [];
      existing.origin?.cancel(); existing.origin = origin;
      origin.move(id);
      wire(existing); normalize(existing.space); t = existing;
      activate(id, origin);
    }
    origin ||= invalidateNavigation(t);
    if (!origin.valid) return id;
    if (t.origin !== origin) { t.origin?.cancel(); t.origin = origin; origin.move(id); }
    if (saveDocs(t, () => { if (origin.valid) themedSurface(dashboardId, geometry, origin); })) return id;
    if (dashboardId && t.internal === 'dashboard') { t.dashboardId = dashboardId; opts.onDashboardDefault?.(dashboardId); return id; }
    if (!dashboardId && isHomeUrl(t.view.webContents.getURL() || t.pending) && !require('./safe-browsing').warningOf(t.view.webContents)) return id;
    const before = rendererState(t);
    const commit = () => { if (tabs.get(id) !== t || !origin.valid) return; return afterUnload(t, () => { t.boundaryBack = (t.boundaryBack || []).concat(before).slice(-20); t.dashboardId = dashboardId; replaceView(t, url, {origin, moment: null}); }); };
    // Trusted surfaces have no beforeunload work. Geometry belongs to presentation, not renderer readiness.
    t.navigation = isHomeUrl(t.pending) || t.internal ? commit() : geometry.then(commit);
    t.navigation.catch(() => {}); return id;
  }
  function rendererState(t, truncateForward = false) {
    const wc=t.view.webContents,home=isHomeUrl(wc.getURL()||t.pending),history=wc.navigationHistory;
    let saved=null;
    if(!home&&history.getAllEntries){const all=history.getAllEntries(),index=history.getActiveIndex(),start=Math.max(0,index-99);saved={entries:all.slice(start,truncateForward?index+1:start+100),index:index-start};}
    return {url:home?HOME_URL:wc.getURL()||t.pending,history:saved,dashboardId:t.internal==='dashboard'?t.dashboardId:null};
  }
  function afterUnload(t,commit) {
    const wc=t.view.webContents, origin=t.origin;
    const current=()=>tabs.get(t.id)===t&&origin.valid&&t.view.webContents===wc&&!wc.isDestroyed();
    // Every commit replaces the view: let Chromium run the web page's own beforeunload sheet first.
    if(!t.internal&&!t.plugin&&!isHomeUrl(wc.getURL()||t.pending)) {
      return wc.loadURL('about:blank').then(()=>{if(current()&&wc.getURL()==='about:blank')return commit();});
    } else return Promise.resolve(current() ? commit() : undefined);
  }
  function historyStep(id,dir) { return withTab(id,(wc,t)=>{
    const origin = invalidateNavigation(t);
    t.leaving = false; t.restoring?.cancel();
    const native=wc.navigationHistory,back=dir==='back',can=back?native.canGoBack():native.canGoForward();
    if(can){const entry=native.getAllEntries?.()[native.getActiveIndex()+(back?-1:1)];if(entry&&opts.profile&&require('./focus').blocks(opts.profile,entry.url)){load(t,entry.url);return;}back?native.goBack():native.goForward();return;}
    const key=back?'boundaryBack':'boundaryForward',other=back?'boundaryForward':'boundaryBack',target=t[key]?.at(-1),before=rendererState(t);
    if(target)afterUnload(t,()=>{t[key].pop();t[other]=(t[other]||[]).concat(before).slice(-20);t.dashboardId=target.dashboardId||null;if(t.dashboardId)opts.onDashboardDefault?.(t.dashboardId);return replaceView(t,target.url,{history:target.history,origin});}).catch(()=>{});
  }); }
  /**
   * §456: what Back and Forward can reach in a tab, oldest first. Each surface is Home, a dashboard, a file, or the web pages
   * of one renderer; history: its own list, null when it is a single page without one.
   */
  function surfacesOf(t) {
    const nav = t.view.webContents.navigationHistory, all = nav.getAllEntries?.() || [], now = rendererState(t);
    if (all.length > 1) now.history = { entries: all, index: nav.getActiveIndex() }; // a plain Home has the pages after it in its own list
    const behind = (t.boundaryBack || []).map(s => (s.history ? { ...s, history: { ...s.history, entries: s.history.entries.slice(0, s.history.index + 1) } } : s)); // Back never lands on what lay ahead there
    return [...behind, now, ...(t.boundaryForward || []).toReversed()].map(s => ({ ...s, history: s.history?.entries.length ? s.history : null }));
  }
  /**
   * The pages of those surfaces, and which one the tab is on. over: how many surfaces away (behind: negative), at: its place
   * in that surface.
   * @returns {{entries:{url:string, title:string, over:number, at:number}[], index:number}}
   */
  function stepsOf(id) {
    const t = tabs.get(id), entries = [];
    let index = -1;
    if (alive(t)) surfacesOf(t).forEach((s, n) => {
      const over = n - (t.boundaryBack?.length || 0), h = s.history || { entries: [s], index: 0 };
      h.entries.forEach((e, at) => {
        const here = !over && at === h.index, url = pageOf(e.url || 'about:blank'), kind = internalOf(url);
        if (url === 'about:blank' && !here) return;
        const title = isHomeUrl(url) ? 'Home' : kind ? ITEM[kind] && e.title || INTERNAL[kind].title : url === e.url && e.title && e.title !== url ? e.title : hostOf(url);
        entries.push({ url, title, over, at });
        if (here) index = entries.length - 1;
      });
    });
    return { entries, index };
  }
  /** Go to one of stepsOf's pages, however far it is. What lies between is met from its near end after that, as if the owner had walked there. */
  function goStep(id, { over, at }) { return withTab(id, (wc, t) => {
    const origin = invalidateNavigation(t), nav = wc.navigationHistory;
    t.leaving = false; t.restoring?.cancel();
    if (!over) { const { url } = nav.getEntryAtIndex(at); if (opts.profile && require('./focus').blocks(opts.profile, url)) load(t, url); else nav.goToIndex(at); return; }
    const all = surfacesOf(t), to = (t.boundaryBack?.length || 0) + over, { history, dashboardId } = all[to], url = history ? history.entries[at].url : all[to].url;
    const met = (s, index) => (s.history ? { ...s, url: s.history.entries.at(index).url, history: { entries: s.history.entries, index: index < 0 ? s.history.entries.length - 1 : index } } : s);
    const rest = history && isHomeUrl(url) ? history.entries.slice(at + 1) : []; // Home opens by itself: its list cannot be restored
    afterUnload(t, () => {
      t.boundaryBack = all.slice(0, to).map(s => met(s, -1)).slice(-20);
      t.boundaryForward = all.slice(to + 1).toReversed().map(s => met(s, 0)).concat(rest.length ? { url: rest[0].url, history: { entries: rest, index: 0 } } : []).slice(-20);
      t.dashboardId = dashboardId || null; if (t.dashboardId) opts.onDashboardDefault?.(t.dashboardId);
      return replaceView(t, url, { history: history && !isHomeUrl(url) ? { entries: history.entries, index: at } : null, origin });
    }).catch(() => {});
  }); }
  function back(id) { return historyStep(id,'back'); }
  function forward(id) { return historyStep(id,'forward'); }
  /** On an error page, reload retries the URL that failed. */
  function reload(id) {
    return withTab(id, (wc, t) => { if (saveDocs(t, () => reload(id))) return; invalidateNavigation(t); t.leaving = false; t.restoring?.cancel(); const err = errorOf(wc.getURL()); 
      if (err && files.isFile(err.url)) { t.localFiles?.retry(err.url); navigate(id, err.url, { owner: false }); } // a file opens only in its own session
      else if (err && isAllowedUrl(err.url, { owner: true })) load(t, err.url); else wc.reload(); });
  }

  function stop(id) { return withTab(id, (wc, t) => { invalidateNavigation(t); t.restoring?.cancel(); wc.stop(); }); }
  // The bar, menus, keys and voice move a tab for the owner; the agent's own loads go through pageFor().navigate.
  const byOwner = fn => (id, ...rest) => { const t = tabs.get(id); if (t) require('./page-document').track(t.view.webContents).ownerMoves++; return fn(id, ...rest); };

  /** Activate the named internal tab (settings in any space of this window), else create one. @returns {number} id */
  function openInternal(name, dashboardId, origin = null) {
    if (!require('./settings-store').aiOn() && ['chat', 'ghosts', 'lab', 'art', 'captions'].includes(name)) return null;
    if (!Object.hasOwn(INTERNAL, name)) throw new Error('unknown internal page');
    const t = inSpace(current).find(x => x.internal === name)
      || (name === 'settings' && [...tabs.values()].find(x => x.internal === name && alive(x)));
    if (t) { if(dashboardId)t.dashboardId=dashboardId;activate(t.id, origin); return t.id; }
    return create({ url: INTERNAL[name].url, dashboardId, origin });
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
  /** Real beforeunload, never the owner's Leave sheet. A dormant view starts no navigation until shown. */
  async function discard(id, eligible = () => true, { surface = false } = {}) {
    const t = tabs.get(id);
    if (!t || t.homeItem || !alive(t) || t.discarding) return false;
    const observed = t.view.webContents; await require('./media-state').reconcile(observed);
    if (tabs.get(id) !== t || t.view.webContents !== observed) return false;
    const ownSurface = surface && (isHomeUrl(t.pending) || t.internal === 'dashboard');
    const safe = () => t && alive(t) && !visibleIds().includes(id) && !pairs.has(id) && !t.pinned && !t.audible && !t.mediaPlaying && !t.meta?.video && !t.meta?.pip && !t.meta?.recording && !t.ownerTyping && !t.gate && !t.lazy && (ownSurface || !t.internal && isWeb(t)) && !require('./w6-memory').protectedContents(observed) && eligible();
    if (!safe() || t.discarding) return false;
    const old = t.view, wc = old.webContents, h = wc.navigationHistory;
    const history = { entries: h.getAllEntries(), index: h.getActiveIndex() };
    if (!ownSurface && !okHistory(history)) return false;
    const saved = stateOf(t);
    return new Promise(resolve => {
      let timer;
      const finish = ok => { clearTimeout(timer); wc.removeListener('destroyed', destroyed); t.discarding = null; resolve(ok); };
      const destroyed = () => {
        if (!managers.has(m) || tabs.get(id) !== t) return finish(false);
        t.stopMedia?.(); t.stopMedia = null;
        for (const [ev, fn] of t.listeners || []) wc.removeListener(ev, fn);
        if (t.unhook) { t.unhook(); t.unhook = null; }
        opts.win.contentView.removeChildView(old);
        t.view = new (require('electron').WebContentsView)({ webPreferences: { ...opts.viewPrefs, ...(t.internal ? { preload: INTERNAL[t.internal].preload, ...(opts.profile?.incognito ? { session: require('./incognito').uiSession(opts.profile) } : {}) } : { ...tabPrefs(opts.profile), session: t.tempSession || sp.sessionFor(t.space), ...(files.isLocalPage(saved.url) ? filePrefs(t.localFiles) : {}) }), sandbox: true, contextIsolation: true, nodeIntegration: false, ...PAGE_FS } });
        require('./profiles').tag(t.view.webContents, opts.profile);
        if (t.muted) t.view.webContents.setAudioMuted(true);
        t.pending = saved.url; t.savedTitle = saved.title; t.favicon = saved.favicon;
        if (ownSurface) { t.plugin?.close(); t.plugin = null; t.backgroundId = null; t.pending = ITEM[t.internal] ? saved.url : t.internal ? INTERNAL[t.internal].url : HOME_URL; }
        t.savedHistory = ownSurface ? null : history; t.lazy = true; t.sleeping = true;
        wire(t); t.view.setVisible(false); opts.win.contentView.addChildView(t.view); place(t); opts.raiseShell();
        if (visibleIds().includes(id)) showOnly([]);
        finish(true); emit();
      };
      t.discarding = finish; t.discardingAt = Date.now();
      wc.once('destroyed', destroyed);
      timer = setTimeout(() => resolve(false), 2000); // keep the unload veto and destroyed hook until Chromium finishes
      try { if (safe()) wc.close({ waitForBeforeUnload: true }); else finish(false); } catch { finish(false); }
    });
  }
  function resourceTabs() {
    return [...tabs.values()].filter(alive).map(t => ({ ...stateOf(t), lastUsedAt: t.lastUsedAt || 0,
      visible: visibleIds().includes(t.id), mediaPlaying: !!t.mediaPlaying, ownerTyping: !!t.ownerTyping, gated: !!t.gate, lazy: t.lazy, wc: t.view.webContents }));
  }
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
    const s = pairs.get(active), b = s && tabs.get(s.left === active ? s.right : s.left);
    if (b && alive(b) && !b.internal) return b.id; // an Epoch page split beside a page (25.5): the page beside it, what the owner sees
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

  /** In the current space: the persistent Home item, even while it shows a dashboard; create only when absent. @returns {number|null} */
  function homeTab({ create: make = false, startPage = false, space = current } = {}) {
    const existing = [...tabs.values()].find(t => t.space === space && t.homeItem);
    return make ? create({ space, homeDefault: !startPage }) : existing?.id ?? null;
  }

  /** Resolves true once loaded, false on timeout; rejects if the tab is closed. Starts a restored tab that never loaded. */
  function waitLoad(t, ms) {
    const wc = t.view.webContents;
    if (wc.isDestroyed()) return Promise.reject(new Error('tab closed'));
    if (t.lazy) { if (t.savedHistory) restoreHistory(t, t.savedHistory, t.pending); else load(t, t.pending); }
    let timer;
    return Promise.race([
      (async () => {
        if (t.restoring) await t.restoring.promise;
        if (!wc.isLoading() && wc.getURL()) return true;
        return new Promise(resolve => wc.once('did-stop-loading', () => resolve(true)));
      })(),
      new Promise(resolve => { timer = setTimeout(resolve, ms, false); }),
      t.closed
    ]).finally(() => clearTimeout(timer));
  }

  /** Waits for the tab's load (<= LOAD_WAIT_MS), then returns window.epochState() (falling back to window.dotState() for legacy Road). @returns {Promise<HomeState>} */
  async function homeState(id) {
    const t = tabs.get(id);
    if (!t) throw codeErr('no-home', 'no home tab');
    if (!await waitLoad(t, LOAD_WAIT_MS)) throw codeErr('timeout', 'home page did not load');
    const s = await t.view.webContents.executeJavaScript("(() => {const st=typeof epochState==='function'?epochState:typeof dotState==='function'?dotState:null,rn=typeof epochRun==='function'?epochRun:typeof dotRun==='function'?dotRun:null;return st&&rn?st():null;})()");
    if (!s) throw codeErr('no-home', 'start page bridge missing');
    return s;
  }

  /** text must already be an exact command from homeState().commands. Calls window.epochRun(text) (or window.dotRun for legacy Road). */
  async function homeRun(id, text) {
    const t = tabs.get(id);
    if (!t) throw codeErr('no-home', 'no home tab');
    if (t.plugin && ['/home','/work','/personal','/studio'].includes(text)) { t.plugin.context = {from:t.plugin.context.to || 'home',to:text.slice(1)}; t.plugin.update(); }
    await t.view.webContents.executeJavaScript(`(() => {const rn=typeof epochRun==='function'?epochRun:dotRun;return rn(${JSON.stringify(text)});})()`);
  }

  // ---- agent page adapter ----

  /**
   * Narrow handle the agent uses to touch a tab. The agent never sees the WebContents itself.
   * null for an unknown tab and for internal pages (the agent never reads or drives settings).
   * @returns {{ isHome:boolean, url:()=>string, title:()=>string, exec:(code:string)=>Promise<any>, setGate:(fn:Function|null)=>void,
   *             navigate:(input:string)=>Promise<{ok:boolean, url?:string, error?:string}> } | null}
   */
  function pageFor(id) {
    let t = tabs.get(id);
    if (!t || t.internal || t.tour) return null;
    // the tab's current page: leaving the start page swaps the view (replaceView), so it is read on every call
    const binding = t.pageBinding ||= { tab: t };
    const W = () => { t = binding.tab; id = t.id; if (t.internal || t.tour) throw new Error('internal page unavailable'); return t.view.webContents; };
    const alive = () => { if (W().isDestroyed() || tabs.get(id) !== t) throw new Error('tab closed'); };
    // a page stuck in alert() or a slow load must not hang the agent forever (stop only aborts the agent's wait)
    const bounded = (p, watchClose = true) => {
      let timer;
      return Promise.race([p, ...(watchClose ? [t.closed] : []), new Promise((_, rej) => { timer = setTimeout(rej, AGENT_WAIT_MS, codeErr('timeout', 'page did not respond')); })])
        .finally(() => clearTimeout(timer));
    };
    return {
      get tabId() { W(); return id; },
      document: () => require('./page-document').track(W()).token,
      navigating: () => require('./page-document').navigating(W()),
      settle: options => require('./page-document').settle(W(), 8000, options),
      ownerMoves: () => { const d = require('./page-document').track(W()); return d.ownerMoves + d.outsideMoves; }, // shared with a retained ghost handle
      get isHome() { const wc = W(); return !wc.isDestroyed() && isHomeUrl(wc.getURL() || t.pending); },
      url: () => (W().isDestroyed() ? '' : W().getURL()),
      title: () => (W().isDestroyed() ? '' : W().getTitle()),
      frameUrls: () => { alive(); return W().mainFrame.framesInSubtree.map(f => f.url); },
      devtools: () => { alive(); return W(); },
      /** A masked picture of the visible page (page-capture.js: sensitive fields painted over, no raw fallback). */
      capture: () => { alive(); return require('./page-capture').capture(W()); },
      safety(since) { require('./safe-browsing').assertPage(W(), since); },
      async exec(code) {
        alive();
        require('./safe-browsing').assertPage(W());
        await require('./safe-browsing').agentCheck(W().getURL(), opts.profile, W());
        alive();
        if (t.lazy || t.restoring) await waitLoad(t, AGENT_WAIT_MS); // an @-mentioned tab restored but never shown
        alive();
        const result = await bounded(W().executeJavaScriptInIsolatedWorld(1001, [{ code: String(code) }], true));
        alive();
        if (t.externalRefusal) { const message = t.externalRefusal; t.externalRefusal = ''; throw Error(message); }
        return result;
      },
      getGate: () => { W(); return t.gate; },
      /** fn(url) -> boolean decides every main-frame navigation and redirect in this tab; null removes it. */
      setGate(fn, expected) { W(); if (expected && t.gate !== expected) return false; require('./safe-browsing').markAgent(W(), !!fn); t.gate = typeof fn === 'function' ? fn : null; if (!t.gate) t.externalRefusal = ''; },
      async navigate(input) {
        alive();
        if (require('./external-apps').classify(input)) return { ok: false, error: 'owner', message: require('./external-apps').OWNER };
        const n = norm(String(input));
        if (!n.ok) return n;
        if (n.internal || isInternalUrl(n.url) || files.isFile(n.url)) return fail('blocked-url');
        const target = destination(t, n.url, { owner: false, blank: true });
        if (target !== t) { W(); await bounded(t.loading); alive(); }
        await require('./safe-browsing').agentCheck(n.url, opts.profile, W());
        // Electron settles loadURL on a load still ending here (a new tab's about:blank, a held redirect being cancelled),
        // before this page even starts: end that load first.
        if (W().isLoading()) { const wc = W(); await Promise.race([new Promise(r => { wc.once('did-stop-loading', r); wc.stop(); }), t.closed, new Promise(r => setTimeout(r, 2000))]).catch(() => {}); alive(); }
        try {
          navigate(id, n.url, { owner: false });
          W();
          // The old renderer closes at a boundary; wait for the replacement, then its own load/close.
          await bounded(t.navigation, false);
          alive();
          await bounded(t.loading);
        } catch (e) { // ERR_ABORTED = replaced by a redirect or a client-side navigation: still a success
          alive();
          require('./safe-browsing').assertPage(W());
          if (e.code !== 'ERR_ABORTED') return { ok: false, error: e.code === 'timeout' ? 'timeout' : 'load-failed', url: W().getURL() };
        }
        require('./safe-browsing').assertPage(W());
        return { ok: true, url: n.home ? HOME_LABEL : W().getURL() };
      }
    };
  }

  /** For shot.js only (screen capture). Never hand this to the agent. @returns {import('electron').WebContentsView|null} */
  function viewOf(id) { const t = tabs.get(id); return t ? t.view : null; }

  // ---- the tab pass (ARCHITECTURE.md 27.2): order, units, groups, pins, mute ----
  // A space's strip is its tabs in Map order. A unit is a tab, or a split pair (left then right, adjacent). Every operation
  // ends in normalize(space), which restores the invariants: pins first and never grouped, groups contiguous, a pair
  // adjacent with one pin and group, the active tab never in a collapsed group. So a tab put down inside another group
  // or between a pair's two sides ends up just after it (a group gathers at its first tab, a pair at its left side).
  const gmap = new Map(); // group id -> { id, name, color, collapsed, space }
  const T = id => tabs.get(id);
  const gstate = g => ({ id: g.id, name: g.name, color: g.color, collapsed: g.collapsed });
  const hidden = t => t.group != null && !!(gmap.get(t.group) || {}).collapsed;
  const strip = space => inSpace(space).map(t => t.id);
  /** id's unit: [left, right] for a split member, else [id]. */
  const unitOf = id => { const s = pairs.get(id); return s ? [s.left, s.right].filter(x => tabs.has(x)) : [id]; };
  /** [start, end) of group gid's tabs in the id list xs, else null. */
  function span(xs, gid) {
    const s = xs.findIndex(x => T(x).group === gid);
    if (s < 0) return null;
    let e = s;
    while (e < xs.length && T(xs[e]).group === gid) e++;
    return [s, e];
  }
  /** The space's strip becomes ids (a permutation of it); other spaces' tabs keep their slots in the Map. */
  function setOrder(space, ids) {
    const q = ids.map(T), all = [...tabs.values()].map(t => (t.space === space && alive(t) ? q.shift() : t));
    tabs.clear();
    for (const t of all) tabs.set(t.id, t);
  }
  /** The invariants of 27.2 for one space (tabGroups.order decides the order); a group with no tab left is gone. */
  function normalize(space) {
    const out = tabGroups.order(inSpace(space).map(t => {
      const s = pairs.get(t.id), g = t.group != null && (gmap.get(t.group) || {}).space === space ? t.group : null;
      return { id: t.id, pinned: !!t.pinned, group: g, ...(s ? { with: s.left === t.id ? s.right : s.left, side: s.left === t.id ? 'left' : 'right' } : {}) };
    }));
    for (const e of out) { const t = T(e.id); t.pinned = e.pinned; t.group = e.group ?? undefined; }
    setOrder(space, [...out.filter(e => T(e.id).homeItem), ...out.filter(e => !T(e.id).homeItem)].map(e => e.id));
    for (const g of [...gmap.values()]) if (g.space === space && !out.some(e => e.group === g.id)) gmap.delete(g.id);
    const a = T(active);
    if (a && a.space === space && a.group != null && gmap.has(a.group)) gmap.get(a.group).collapsed = false; // invariant 4
  }
  const snap = space => JSON.stringify([inSpace(space).map(t => [t.id, !!t.pinned, t.group]), groups(space)]);
  /** Runs fn on space's strip, restores the invariants, and tells the bar when anything changed. @returns fn's result */
  function edit(space, fn) {
    const before = snap(space), r = fn();
    normalize(space);
    if (snap(space) !== before) emit();
    return r;
  }
  /** The tab to show when sib[i] goes: its split partner, else the next shown tab after it, else before it. */
  function nextOf(sib, i, s) {
    const id = sib[i].id, partner = s && tabs.get(s.left === id ? s.right : s.left);
    if (partner && alive(partner) && available(partner)) return partner;
    const live = x => available(x) && !hidden(x);
    return sib.slice(i + 1).find(live) || sib.slice(0, i).reverse().find(live) || [sib[i + 1], sib[i - 1]].find(available);
  }
  const available = x => x && tabs.has(x.id) && !(x.internal === 'chat' && x.docsLeaving?.closing);
  const tabOk = id => { const t = T(id); return t && alive(t) ? t : null; };

  /** @returns {boolean} id's unit lands at index of the space's strip without it; group: number joins, null leaves, omitted keeps */
  function move(id, index, o = {}) {
    const t = tabOk(id), has = !!o && Object.hasOwn(o, 'group'), want = has ? o.group : undefined;
    if (!t || t.homeItem || !Number.isInteger(index) || index < 0) return false;
    if (has && want !== null && !(Number.isInteger(want) && (gmap.get(want) || {}).space === t.space)) return false;
    for (const x of unitOf(id)) T(x).moves = (T(x).moves || 0) + 1; // §115: research grouping leaves a moved tab alone
    // the shown tab dropped into a collapsed group is tucked away there: the group stays collapsed, the nearest tab shows
    const tuck = has && want !== null && gmap.get(want).collapsed && unitOf(id).includes(t.space === current ? active : lastActive.get(t.space));
    const ok = edit(t.space, () => {
      const unit = unitOf(id), xs = strip(t.space).filter(x => !unit.includes(x)), gid = t.pinned ? null : has ? want : t.group ?? null;
      const sp = gid != null ? span(xs, gid) : null; // null too when the unit is its group's only tab
      const i = sp ? Math.max(sp[0], Math.min(index, sp[1])) : Math.min(index, xs.length); // normalize keeps it on its side of the pins
      for (const x of unit) T(x).group = gid ?? undefined;
      xs.splice(i, 0, ...unit);
      setOrder(t.space, xs);
      return true;
    });
    if (tuck) updateGroup(want, { collapsed: true });
    return ok;
  }
  /** The space's units in strip order: {ids, pinned, group}. */
  function unitsOf(space) {
    const out = [], seen = new Set();
    for (const t of inSpace(space)) {
      if (seen.has(t.id)) continue;
      const ids = unitOf(t.id);
      for (const x of ids) seen.add(x);
      out.push({ ids, pinned: !!t.pinned, group: t.group ?? null });
    }
    return out;
  }
  /** What one step of moveBy does: {group} (leave or join in place), {to} (the unit's new index among units), or null. */
  function stepOf(id, dir) {
    const t = tabOk(id);
    if (!t || t.homeItem || (dir !== -1 && dir !== 1)) return null;
    const us = unitsOf(t.space), k = us.findIndex(u => u.ids.includes(id)), u = us[k], n = us[k + dir];
    if (u.group != null) return !n || n.group !== u.group ? { group: null } : { to: k + dir }; // at its group's edge it leaves first
    if (!n || T(n.ids[0]).homeItem || n.pinned !== u.pinned) return null;                                          // never across the pinned boundary
    if (n.group == null) return { to: k + dir };
    if (!gmap.get(n.group).collapsed) return { group: n.group };                           // joins as the group's edge tab
    let j = k + dir;                                                                       // jumps over a collapsed group
    while (us[j + dir] && us[j + dir].group === n.group) j += dir;
    return { to: j };
  }
  /** @returns {boolean} one step left (-1) or right (1), entering or leaving a group at its edge first; false when nothing moves */
  function moveBy(id, dir) {
    const step = stepOf(id, dir);
    if (!step) return false;
    for (const x of unitOf(id)) T(x).moves = (T(x).moves || 0) + 1;
    const space = T(id).space;
    return edit(space, () => {
      const us = unitsOf(space), k = us.findIndex(u => u.ids.includes(id)), u = us[k];
      if ('group' in step) for (const x of u.ids) T(x).group = step.group ?? undefined;
      else { us.splice(k, 1); us.splice(step.to, 0, u); setOrder(space, us.flatMap(v => v.ids)); }
      return true;
    });
  }
  /** @returns {boolean} whether moveBy would change anything */
  function canMove(id, dir) { return !!stepOf(id, dir); }
  /** @returns {boolean} the whole group to index of the strip without its tabs, after the pins and outside other groups */
  function moveGroup(gid, index) {
    const g = gmap.get(gid);
    if (!g || !Number.isInteger(index) || index < 0) return false;
    return edit(g.space, () => {
      const all = strip(g.space), mine = all.filter(x => T(x).group === gid), xs = all.filter(x => T(x).group !== gid);
      xs.splice(Math.min(index, xs.length), 0, ...mine); // normalize keeps it after the pins
      setOrder(g.space, xs);
      return true;
    });
  }
  /** @returns {boolean} pins (out of its group, end of the pinned zone) or unpins (first unpinned) id's unit */
  /** §195: the tab's volume (0..1; 1 is untouched), sent to every frame now; new pages get it from the page preload's policy. */
  function setVolume(id, v) {
    const t = tabOk(id);
    if (!t || !isWeb(t) || !(typeof v === 'number' && v >= 0 && v <= 1)) return false;
    t.volume = v === 1 ? null : v;
    const wc = t.view.webContents;
    try { for (const f of wc.mainFrame.framesInSubtree) f.send('epoch:volume', v); } catch {}
    emit(); return true;
  }
  function pin(id, on) {
    const t = tabOk(id);
    if (!t || t.homeItem || typeof on !== 'boolean') return false;
    // normalize does the rest: pins come first in their order and lose their group, so a new pin lands at the end of the
    // pinned zone and an unpinned tab (still before every other unpinned one) becomes the first unpinned
    return edit(t.space, () => { for (const x of unitOf(id)) T(x).pinned = on; return true; });
  }
  /** @returns {number|null} a new group of those tabs' units (pinned skipped), where the first of them is */
  function group(ids, { name = '', color, collapsed = false, restoreId } = {}) {
    if (!Array.isArray(ids)) return null;
    const lead = ids.map(tabOk).find(t => t && !t.pinned), nm = tabGroups.cleanName(name);
    if (!lead || nm == null || (color !== undefined && !tabGroups.isColor(color)) || typeof collapsed !== 'boolean') return null;
    const space = lead.space, have = groups(space);
    if (have.length >= tabGroups.MAX_GROUPS) return null;
    const pick = new Set(ids.map(tabOk).filter(t => t && t.space === space && !t.pinned).flatMap(t => unitOf(t.id)));
    if (restoreId !== undefined && (!Number.isInteger(restoreId) || restoreId < 1 || gmap.has(restoreId))) return null;
    const gid = restoreId ?? nextGroup++;
    nextGroup = Math.max(nextGroup, gid + 1);
    edit(space, () => {
      const all = strip(space), at = all.findIndex(x => pick.has(x)), mine = all.filter(x => pick.has(x)), xs = all.filter(x => !pick.has(x));
      gmap.set(gid, { id: gid, name: nm, color: color ?? tabGroups.nextColor(have.map(g => g.color)), collapsed: false, space });
      for (const x of mine) T(x).group = gid;
      xs.splice(at, 0, ...mine); // from the middle of another group: normalize puts it just after that one
      setOrder(space, xs);
    });
    if (collapsed) updateGroup(gid, { collapsed: true });
    return gid;
  }
  /** @returns {boolean} those units (pinned skipped) go to the group's end, in strip order */
  function addToGroup(ids, gid) {
    const g = gmap.get(gid);
    if (!g || !Array.isArray(ids)) return false;
    const pick = new Set(ids.map(tabOk).filter(t => t && t.space === g.space && !t.pinned && t.group !== gid).flatMap(t => unitOf(t.id)));
    if (!pick.size) return false;
    return edit(g.space, () => {
      const all = strip(g.space), mine = all.filter(x => pick.has(x)), xs = all.filter(x => !pick.has(x));
      for (const x of mine) T(x).group = gid;
      xs.splice(span(xs, gid)[1], 0, ...mine);
      setOrder(g.space, xs);
      return true;
    });
  }
  /** @returns {boolean} those units leave their groups; the ones from inside a group go to just after it, in order */
  function ungroup(ids) {
    if (!Array.isArray(ids)) return false;
    const pick = new Set(ids.map(tabOk).filter(t => t && t.group != null).flatMap(t => unitOf(t.id)));
    if (!pick.size) return false;
    for (const space of new Set([...pick].map(x => T(x).space))) edit(space, () => {
      let xs = strip(space);
      for (const g of new Set(xs.filter(x => pick.has(x)).map(x => T(x).group))) {
        const [s, e] = span(xs, g);
        let lead = s;
        while (lead < e && pick.has(xs[lead])) lead++; // the group's first tabs leave in place, before it
        const out = xs.slice(lead, e).filter(x => pick.has(x));
        for (const x of xs.slice(s, e)) if (pick.has(x)) T(x).group = undefined;
        xs = xs.filter(x => !out.includes(x));
        if (out.length) xs.splice(span(xs, g)[1], 0, ...out);
      }
      setOrder(space, xs);
    });
    return true;
  }
  /** @returns {boolean} every tab of the group leaves it in place; the group is gone */
  function dissolveGroup(gid) {
    const g = gmap.get(gid);
    if (!g) return false;
    return edit(g.space, () => { for (const t of tabs.values()) if (t.group === gid) t.group = undefined; gmap.delete(gid); return true; });
  }
  /** Collapsing the shown tab's group first shows the nearest tab outside it (after, else before, else a new home tab). */
  function hideGroup(g) {
    const here = g.space === current, a = T(here ? active : lastActive.get(g.space));
    g.collapsed = true;
    if (!a || a.group !== g.id) return;
    const sib = inSpace(g.space), [s, e] = span(sib.map(t => t.id), g.id);
    const live = x => available(x) && !hidden(x);
    const n = sib.slice(e).find(live) || sib.slice(0, s).reverse().find(live);
    if (here) { if (n) activate(n.id); else create({ space: g.space }); }
    else if (n) lastActive.set(g.space, n.id); else lastActive.delete(g.space);
  }
  /** @returns {{id:number,name:string,color:string,collapsed:boolean}|null} null for an unknown group or any bad field */
  function updateGroup(gid, patch) {
    const g = gmap.get(gid);
    if (!g || !patch || typeof patch !== 'object') return null;
    const { name, color, collapsed } = patch, nm = name === undefined ? g.name : tabGroups.cleanName(name);
    if (nm == null || (color !== undefined && !tabGroups.isColor(color)) || (collapsed !== undefined && typeof collapsed !== 'boolean')) return null;
    edit(g.space, () => {
      g.name = nm;
      if (color !== undefined) g.color = color;
      if (collapsed === true && !g.collapsed) hideGroup(g); else if (collapsed === false) g.collapsed = false;
    });
    return gmap.has(gid) ? gstate(g) : null;
  }
  /** @returns {{id:number,name:string,color:string,collapsed:boolean}[]} the space's groups in strip order */
  function groups(space = current) {
    const out = [], seen = new Set();
    for (const t of inSpace(space)) if (t.group != null && !seen.has(t.group) && gmap.has(t.group)) { seen.add(t.group); out.push(gstate(gmap.get(t.group))); }
    return out;
  }
  /** @returns {object|null} GroupState plus space and tabs (strip order) */
  function groupOf(gid) {
    const g = gmap.get(gid);
    return g ? { ...gstate(g), space: g.space, tabs: inSpace(g.space).filter(t => t.group === gid).map(t => t.id) } : null;
  }
  /** @returns {boolean} web tabs only (27.9); the page stays muted across its navigations while the tab lives */
  function setMuted(id, on) {
    const t = tabOk(id);
    if (!t || typeof on !== 'boolean' || !isWeb(t)) return false;
    const wc = t.view.webContents;
    t.muted = on; // replaceView gives a new page view (the start page and back): the mute goes along
    if (wc.isAudioMuted() !== on) { wc.setAudioMuted(on); emit(); }
    return true;
  }

  /** The window closed: close every tab's page (a BaseWindow does not) and forget this manager. Save the session first. */
  function dispose() {
    endRecentCycle();
    require('./space-sleep').dispose(m);
    managers.delete(m);
    if (m.profile && currentOf.get(m.profile.id) === m) currentOf.delete(m.profile.id);
    clearTimeout(emitTimer); clearTimeout(frameTimer); frameTimer = null;
    for (const t of tabs.values()) {
      try { t.stopMedia?.(); } catch {} t.stopMedia = null;
      try { t.unhook?.(); } catch {} t.unhook = null;
      try { t.origin?.cancel(); t.restoring?.cancel(); if (t.plugin) t.plugin.close(); else if (alive(t)) t.view.webContents.close(); } catch {}
      t.localFiles?.close();
    }
    try { if (splitter && !splitter.webContents.isDestroyed()) splitter.webContents.close(); } catch {}
    tabs.clear();
    docked.clear();
    pairs.clear();
    gmap.clear();
  }

  const m = {
    profile: o.profile || null, spaces: sp,
    normalizeInput: norm,
    /** this window's search engine (its profile's); false (and unchanged) for a bad template */
    setSearchTemplate(t) { if (!validTemplate(t)) return false; template = t; return true; },
    list, listAll, sessionSnapshot() {
      const all = listAll();
      for (const s of Object.values(all.spaces)) { s.homePresent = s.tabs.some(t => t.homeItem); s.tabs = s.tabs.filter(t => !t.homeItem); }
      for (const s of Object.values(all.spaces)) for (const t of s.tabs) {
        const live = tabs.get(t.id), h = live?.view.webContents.navigationHistory;
        const original=require('./focus').held(opts.profile,t);if(original){t.url=original;delete t.internal;}
        t.lastUsedAt = live.lastUsedAt;
        if (live.localFiles) t.fileRoots = [...live.localFiles.roots];
        Object.assign(t, navigationState.lasting(t.url, t.title, live?.savedHistory || (h?.getAllEntries ? { entries: h.getAllEntries(), index: h.getActiveIndex() } : null), live?.maker));
        t.history = navigationState.clean(t.history);
      }
      return all;
    }, activeId, currentSpace, setSpace, create, close, leavePages, mayLeavePages: ids => pagesThatMayAsk(ids).length > 0, activate, activateAt, cycleRecent, endRecentCycle, navigate: byOwner(navigate), back: byOwner(back), forward: byOwner(forward), stepsOf, goStep: byOwner(goStep), reload: byOwner(reload), stop, layout, setFrame, frame,
    dockView, lastWebTab, openInternal, themedSurface, navigationOf: id => tabs.get(id)?.navigation, presentationRequest: id => { const t = tabs.get(id); return t && invalidateNavigation(t); }, openSettings: () => openInternal('settings'), openChat: () => openInternal('chat'),
    openImport: () => openInternal('import'), openGhosts: () => openInternal('ghosts'), resolveRef, spaceOf, wcOf, refresh,
    settingsContents: () => internalContents('settings'), internalContents, isSettingsSender: e => isInternalSender(e, 'settings'),
    dashboardIdOf: wc => tabs.get(idOf(wc))?.dashboardId || null,
    isInternalSender, homeTab, homeState, homeRun, pageFor, viewOf, detach, openerOf: id => (tabs.get(id) || {}).opener ?? null,
    refreshBackgrounds, idOf, noteBlocked, downloadStarted, owns, has: id => tabs.has(id), dispose,
    setMeta, split, unsplit, swapSplit, setSplitRatio, splitOf, splitDrag, isSplitter, recentTab, // pass D1 (25.2, 25.5)
    move, moveBy, canMove, moveGroup, movesOf: id => tabs.get(id)?.moves || 0, pin, group, addToGroup, ungroup, dissolveGroup, updateGroup, groups, groupOf, setMuted, setVolume, volumeOf: id => tabs.get(id)?.volume ?? null, // 27.2; setVolume §195
    discard, resourceTabs,
    resumeFocus(id,url){const t=tabs.get(id);if(t?.internal==='focus'){t.internal=null;replaceView(t,url);return true;}return false;},
    forgetSpace(space) { if (sp.has(space)) return false; for (const t of tabs.values()) if (t.space === space) close(t.id, { quiet: true }); lastActive.delete(space); lastWeb.delete(space); return true; },
    restoreActive(space, id) { if (id == null || tabs.get(id)?.space === space) lastActive.set(space, id ?? null); },
    restoreActivity(entries) {
      for (const { id, lastUsedAt, lastActiveAt } of entries) {
        const t = tabs.get(id);
        if (t && !visibleIds().includes(id) && require('./tab-activity').validTime(lastActiveAt)) t.lastActiveAt = lastActiveAt;
        if (t && !visibleIds().includes(id) && Number.isSafeInteger(lastUsedAt) && lastUsedAt >= 0 && lastUsedAt <= Date.now()) t.lastUsedAt = lastUsedAt;
      }
    },
    isRestoring: id => !!tabs.get(id)?.restoring,
    fileRootsOf: id => [...(tabs.get(id)?.localFiles?.roots || [])],
    savedHistoryOf: id => tabs.get(id)?.savedHistory,
    makerOf: id => tabs.get(id)?.maker,
    isOwnerTyping: id => !!tabs.get(id)?.ownerTyping && visibleIds().includes(id),
    setFullscreen, fullscreenId: () => fsId // pass FS (28)
  };
  managers.add(m);
  require('./space-sleep').attach(m);
  return m;
}

const currentOf = new Map(); // profile id -> the TabManager of its current window (27.3: a profile may have several windows)
/** The TabManager of P's current window (the last focused, or the last that sent an IPC), else its first; null while it has none (17.3.1, 27.3). */
function of(P) {
  if (!P) return null;
  const c = currentOf.get(P.id);
  if (c && managers.has(c)) return c;
  for (const m of managers) if (m.profile && m.profile.id === P.id) return m;
  return null;
}
/** main.js (27.3): m's window became its profile's current one. */
function setCurrent(m) { if (m && m.profile && managers.has(m)) currentOf.set(m.profile.id, m); }
/** The TabManager holding a tab id or a WebContents (tab or docked view). Global: a tab id or WebContents names its window. */
function managerOf(wcOrTabId) {
  if (wcOrTabId == null) return null;
  for (const m of managers) if (typeof wcOrTabId === 'number' ? m.has(wcOrTabId) : m.owns(wcOrTabId)) return m;
  return null;
}
/** §195: the volume (0..1) of the tab showing wc, or null when untouched. */
function volumeOf(wc) { const m = managerOf(wc), id = m ? m.idOf(wc) : null; return id == null ? null : m.volumeOf(id); }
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

module.exports = { SHELL_PAGES, unsplittable, volumeOf,
  of, setCurrent, createManager, managerOf, init, tabPrefs, allManagers: () => [...managers],
  PROJECT_DIR, HOME_URL, HOME_LABEL, SETTINGS_URL, SETTINGS_LABEL, SEARCH_URL,
  CHAT_URL, CHAT_LABEL, IMPORT_URL, IMPORT_LABEL, GHOSTS_URL, GHOSTS_LABEL,
  normalizeInput, isAllowedUrl, isHomeUrl, isSettingsUrl, isInternalUrl, internalOf, setSearchTemplate, errorPageUrl, errorOf, errorKind,
  idOf, noteBlocked, downloadStarted, isSettingsSender, isInternalSender,
  // deprecated delegates (pass 4.5)
  create: viaFocus('create', noWindow), list: viaFocus('list', () => ({ tabs: [], activeId: null, space: 'home', spaceLabel: 'home', spaces: [], groups: [] })),
  listAll: viaFocus('listAll', () => ({ current: 'home', spaces: {} })), activeId: viaFocus('activeId', null),
  currentSpace: viaFocus('currentSpace', 'home'), setSpace: viaFocus('setSpace', false), layout: viaFocus('layout'),
  setFrame: viaFocus('setFrame'), dockView: viaFocus('dockView', noWindow), lastWebTab: viaFocus('lastWebTab', null),
  openInternal: viaFocus('openInternal', noWindow), openSettings: viaFocus('openSettings', noWindow), openChat: viaFocus('openChat', noWindow),
  openImport: viaFocus('openImport', noWindow), openGhosts: viaFocus('openGhosts', noWindow), resolveRef: viaFocus('resolveRef', null),
  refresh: viaFocus('refresh'), settingsContents: viaFocus('settingsContents', () => []), internalContents: viaFocus('internalContents', () => []),
  homeTab: viaFocus('homeTab', null),
  close: viaTab('close', false), activate: viaTab('activate', false), navigate: viaTab('navigate', false), back: viaTab('back', false),
  forward: viaTab('forward', false), reload: viaTab('reload', false), stop: viaTab('stop', false), spaceOf: viaTab('spaceOf', null), wcOf: viaTab('wcOf', null),
  homeState: viaTab('homeState', noHome), homeRun: viaTab('homeRun', noHome), pageFor: viaTab('pageFor', null),
  viewOf: viaTab('viewOf', null), detach: viaTab('detach', null),
  iconOf
};

// `npm run check` (node tabs.js): assert-based self-check of the URL rules. No Electron needed.
if (require.main === module) {
  const assert = require('node:assert');
  const ok = (input, url, home = false) => assert.deepStrictEqual(normalizeInput(input), { ok: true, url, home }, input);
  const no = (input, error) => assert.deepStrictEqual(normalizeInput(input), { ok: false, error }, input);
  const proj = pathToFileURL(PROJECT_DIR).href;
  // 1 home, 1b settings
  for (const route of ['home', 'Settings', 'chat', 'docs/1234567890abcdef', 'draw/1234567890abcdef#12345678']) {
    const current = normalizeInput('epoch://' + route);
    assert.ok(current.ok);
    assert.deepEqual(normalizeInput('dot://' + route), current);
  }
  ok('', HOME_URL, true); ok('  epoch://home ', HOME_URL, true); ok('about:home', HOME_URL, true);
  assert.deepStrictEqual(normalizeInput('epoch://Settings'), { ok: true, url: SETTINGS_URL, home: false, internal: 'settings' });
  // 2 commands
  no('/time dusk', 'command'); no('/', 'command');
  // 3 http(s)
  ok('https://example.com/a?b=1', 'https://example.com/a?b=1'); ok('HTTP://Example.com', 'http://example.com/');
  no('http://', 'bad-input');
  // 4 owner file inputs
  ok(proj + '/gallery.html', proj + '/gallery.html');
  ok(pathToFileURL(HOME_FILE).href + '?time=night', pathToFileURL(HOME_FILE).href + '?time=night&embed=1', true);
  ok('file:///tmp/a.html', 'file:///tmp/a.html'); no('file://remote-host/x', 'blocked-url');
  // 5 localhost / IPv4
  ok('localhost:4173/road.html', 'http://localhost:4173/road.html'); ok('127.0.0.1', 'http://127.0.0.1/');
  // 6 name.tld
  ok('example.com', 'https://example.com/'); ok('news.ycombinator.com/item?id=1', 'https://news.ycombinator.com/item?id=1');
  ok('example.com:8080', 'https://example.com:8080/'); ok('https:example.com', 'https://example.com/');
  // §447: a name on the local network opens over http; names in any script are addresses
  ok('raspberrypi:8080', 'http://raspberrypi:8080/'); ok('homeassistant.local:8123/lovelace', 'http://homeassistant.local:8123/lovelace');
  ok('printer.local', 'http://printer.local/'); ok('[::1]:3000', 'http://[::1]:3000/');
  ok('президент.рф', 'https://xn--d1abbgf6aiiy.xn--p1ai/'); ok('xn--d1abbgf6aiiy.xn--p1ai/x', 'https://xn--d1abbgf6aiiy.xn--p1ai/x');
  // 7 other schemes
  for (const s of ['javascript:alert(1)', 'data:text/html,hi', 'chrome://settings', 'about:blank', 'view-source:https://x.com', 'mailto:a@b.co', 'tel:911', 'epoch://evil', 'steam://run/1', 'me:secret@example.com']) no(s, 'blocked-url');
  // 8 search, with the engine template from the settings
  ok('what is dot art', SEARCH_URL + 'what%20is%20dot%20art'); ok('3.14', SEARCH_URL + '3.14');
  for (const s of ['site:example.com dots', 'define:dot', 'std::vector', 'note: buy milk', 'http: what is it', 'ratio 16:9', '16:9', 'C#', 'node.js', 'report.pdf',
    'site:medium.com/@name', 'site:example.com/watch?v=1', 'error:/usr/bin/x not found']) ok(s, SEARCH_URL + encodeURIComponent(s));
  // an app's sign-in link without //, and a password with a slash in it, carry secrets: never a search
  for (const s of ['org.example.app:/callback?code=DEMO', 'com.example.app:oauth?code=DEMO', 'myapp:done#access_token=DEMO', 'alice:pass/word@example.test', 'alice:pass@example.test']) no(s, 'blocked-url');
  ok('raspberrypi:8080/x?y=1', 'http://raspberrypi:8080/x?y=1');
  ok('me@example.com', SEARCH_URL + encodeURIComponent('me@example.com'));
  for (const bad of ['http://x.com/?q=%s', 'https://x.com/', 'https://x.com/%s/%s', 'javascript:%s', 42]) assert.ok(!setSearchTemplate(bad), String(bad));
  assert.ok(setSearchTemplate('https://kagi.com/search?q=%s'));
  ok('$& dots', 'https://kagi.com/search?q=' + encodeURIComponent('$& dots'));
  assert.ok(setSearchTemplate(SEARCH_URL + '%s'));
  { const long = 'https://login.test/?state=' + 'x'.repeat(9000); ok(long, long); assert.equal(errorOf(errorPageUrl({ kind: 'dns', code: -105, url: long })).url, long); }
  no('x'.repeat(MAX_INPUT + 1), 'bad-input'); no(42, 'bad-input');
  // isAllowedUrl
  for (const u of ['https://a.com', 'http://localhost:4173/x', HOME_URL, proj + '/cars/car-retro.js', SETTINGS_URL, ERROR_URL]) assert.ok(isAllowedUrl(u, { owner: true }), u);
  for (const u of ['file:///etc/passwd', proj + '/../x', 'javascript:alert(1)', 'data:text/html,x', 'chrome://gpu', 'about:blank', 'nonsense', '', 'epoch://settings']) assert.ok(!isAllowedUrl(u), u);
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
        isDestroyed: () => wc.destroyed, getURL: () => wc.url, getTitle: () => '', isLoading: () => !!wc.loading, focus() {},
        executeJavaScript: async () => null,
        navigationHistory: { canGoBack: () => false, canGoForward: () => false,
          getAllEntries: () => wc.restored?.entries || [{ url: wc.url }], getActiveIndex: () => wc.restored?.index || 0,
          getEntryAtIndex: i => wc.navigationHistory.getAllEntries()[i],
          restore: h => { wc.restored = h; wc.url = h.entries[h.index].url; wc.emit('did-start-navigation', { isMainFrame: true, url: wc.url }); return wc.restoreWait || Promise.resolve(); } },
        getZoomFactor: () => 1, setWindowOpenHandler(fn) { wc.openWindow = wc.open = fn; }, muted: false, isAudioMuted: () => wc.muted, setAudioMuted: v => { wc.muted = v; },
        loads: 0, loadURL: u => { wc.loads++; wc.url = u; return Promise.resolve(); }, loadFile: (f, q) => { wc.url = f; wc.query = q; return Promise.resolve(); },
        send: (ch, d) => wc.sent.push([ch, d]), reloads: 0, reload() { wc.reloads++; Promise.resolve().then(() => wc.emit('did-stop-loading')); }, stop() { wc.stopped = true; },
        close: () => { wc.destroyed = true; for (const fn of ev.destroyed || []) fn(); } };
      wc.mainFrame = { url: '' }; wc.session = this.prefs.session;
      this.visible = false;
    }
    getVisible() { return this.visible; } setVisible(v) { this.visible = v; } setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; } setBackgroundColor() {}
  }
  require.cache[require.resolve('electron')] = { id: 'electron', filename: require.resolve('electron'), loaded: true, exports: { WebContentsView: FakeView, nativeTheme: { shouldUseDarkColors: true }, session: { fromPartition(partition) {
    const ses = { partition, protocol: { handle: (scheme, handler) => { assert.equal(scheme, 'file'); ses.fileHandler = handler; } },
      setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, on() {} };
    for (const method of ['clearStorageData', 'clearCache', 'clearAuthCache', 'closeAllConnections']) ses[method] = async () => {};
    return ses;
  } } } };
  const size = [800, 600], win = { getContentSize: () => size, contentView: { children: [],
    addChildView(v, i) { const c = this.children.filter(x => x !== v); c.splice(i ?? c.length, 0, v); this.children = c; }, removeChildView(v) { this.children = this.children.filter(x => x !== v); } } };
  const mkSpaces = (ids, PA) => { const l = ids.map(id => ({ id, name: id.toUpperCase() })); return { ids: () => l.map(x => x.id), list: () => l.map(x => ({ ...x })),
    has: id => l.some(x => x.id === id), remove: id => { const i = l.findIndex(x => x.id === id); if (i >= 0) l.splice(i, 1); }, defaultId: () => l[0].id, add: id => l.push({ id, name: id }), sessionFor: id => ({ partition: PA + id }) }; };
  const PA = { id: 'default', name: 'main' }, PB = { id: 'bbbbbbbb', name: 'b' }, changes = { a: 0, b: 0 };
  const base = { win, barHeight: 81, raiseShell() {}, onActive() {}, onSlash() {} };
  {
    const seen = [], titles = [], M = createManager({ ...base, spaces: mkSpaces(['home'], 'tour-'), onChange() {}, onVisit:v=>seen.push(v), onTitle:v=>titles.push(v) });
    const demo = M.create({url:'http://127.0.0.1/epoch-tour/fixture/article.html',tour:true});
    assert.equal(M.pageFor(demo),null,'the agent cannot read or mutate a tour page');
    const wc = M.wcOf(demo); wc.emit('did-navigate',{},wc.getURL()); wc.emit('page-title-updated',{},'Bundled example',true);
    assert.equal(seen.length,0); assert.equal(titles.length,0,'the tour never records a visit or title');
    assert.equal(M.list().tabs.find(t=>t.id===demo).temporary,true,'tour tabs never enter session snapshots'); M.dispose();
    const Pi={id:'private-tour-test',incognito:true,parent:PA}, privateSession={partition:'tour-memory'};
    const settings=require('./settings-store'), originalOf=settings.of;
    // Only session selection is under test; the private settings store stays a fixture.
    settings.of=P=>P===Pi?{get:key=>settings.DEFAULTS[key]}:originalOf(P);
    try {
      const privateTabs=createManager({...base,profile:Pi,spaces:mkSpaces(['home'],'private-tour-'),onChange(){}});
      const privateDemo=privateTabs.create({url:'http://127.0.0.1/epoch-tour/fixture/article.html',tour:true,temporary:privateSession,activate:false,lazy:true});
      assert.equal(privateTabs.viewOf(privateDemo).prefs.session,privateSession,'private tours also use the offline session');
      const ordinary=privateTabs.create({url:'https://fixture.test/',temporary:privateSession,activate:false,lazy:true});
      assert.notEqual(privateTabs.viewOf(ordinary).prefs.session,privateSession,'ordinary private tab session rules are unchanged'); privateTabs.dispose();
    } finally { settings.of=originalOf; }

  }

  {
    const M = createManager({ ...base, spaces: mkSpaces(['home'], 'popup-'), onChange() {} });
    const first = M.create({ url: 'https://first.test/' }), opener = M.create({ url: 'https://opener.test/' });
    const popup = M.create({ url: 'about:blank', opener }), view = M.viewOf(popup), wc = view.webContents;
    const next = M.create({ url: 'https://next.test/', activate: false });
    // Electron drops the getter's WebContents on renderer-initiated window.close().
    view.webContents = undefined; wc.destroyed = true; wc.emit('destroyed');
    assert.ok(!M.has(popup), 'a self-closing popup is removed from the map, not merely filtered out');
    assert.equal(M.activeId(), next, 'its next neighbour becomes active');
    assert.ok(!win.contentView.children.includes(view));
    M.wcOf(opener).emit('did-stop-loading');
    assert.deepStrictEqual(M.list().tabs.map(t => t.id), [M.homeTab(), first, opener, next], 'later emits still list every live tab');
    assert.ok(M.close(next));
    const detached = M.create({ url: 'https://detached.test/' }), detachedView = M.detach(detached);
    detachedView.webContents.close(); assert.ok(!M.has(detached), 'a detached view no longer belongs to this manager');
    M.close(first); const lastWC = M.wcOf(opener); lastWC.close();
    assert.ok(!M.has(opener) && M.list().tabs.length === 1 && M.list().tabs[0].isHome, 'external close of the last tab opens Home');
    M.dispose();
  }
  { // §237: real manager activation against fake views, including ties and Home.
    const M = createManager({ ...base, spaces: mkSpaces(['home', 'work'], 'mru-'), onChange() {} });
    const a = M.create({ url: 'https://a.test/' }), b = M.create({ url: 'https://b.test/' }), c = M.create({ url: 'https://c.test/' });
    const other = M.create({ url: 'https://other.test/', space: 'work', activate: false });
    M.activate(a); M.activate(b); M.activate(c);
    assert.ok(M.cycleRecent(1, true)); assert.equal(M.activeId(), b);
    assert.ok(M.cycleRecent(1, true)); assert.equal(M.activeId(), a, 'snapshot survives live activation');
    assert.ok(M.cycleRecent(-1, true)); assert.equal(M.activeId(), b, 'Shift reverses the same snapshot');
    M.cycleRecent(1, true); M.endRecentCycle();
    assert.equal(M.activeId(), a);
    M.cycleRecent(1, true); assert.equal(M.activeId(), c, 'only the landed tab becomes most recent');
    M.cycleRecent(1, true); assert.equal(M.activeId(), b);
    M.cycleRecent(1, true); assert.equal(M.activeId(), M.homeTab(), 'Home participates');
    assert.notEqual(M.activeId(), other, 'other spaces do not participate');
    M.endRecentCycle();
    M.activate(c); M.cycleRecent(1, true); M.close(a); M.cycleRecent(1, true);
    assert.ok(M.has(M.activeId()), 'closed tabs cannot strand a cycle');
    M.setSpace('work'); M.cycleRecent(1, true); assert.equal(M.spaceOf(M.activeId()), 'work');
    M.endRecentCycle();
    let idle;
    const originalTimeout = global.setTimeout;
    try {
      global.setTimeout = (fn, ms, ...args) => { if (ms === 3000) idle = fn; return originalTimeout(fn, ms, ...args); };
      M.cycleRecent(1, true);
    } finally { global.setTimeout = originalTimeout; }
    assert.equal(typeof idle, 'function', 'missing Control key-up has a three-second idle fallback');
    idle();
    M.dispose();
  }
  { // §153: production restore/navigation with disposable session data and fake views.
    const fs = require('node:fs'), vm = require('node:vm');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'epoch-w18-home-'));
    const H = createManager({ ...base, spaces: mkSpaces(['home', 'work'], 'persistent-'), onChange() {} });
    try {
      fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ v: 2, current: 'home', spaces: {
        home: { tabs: [{ url: HOME_LABEL, active: true }, { url: 'https://saved.test/' }, { url: HOME_URL }] },
        work: { tabs: [{ url: HOME_LABEL }, { url: 'https://work.test/', active: true }, { url: HOME_URL }] }
      } }));
      const session = require('./session'), body = session.loadAll(dir, H.spaces.ids());
      const source = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
      const restore = (m, body) => vm.runInNewContext(source.slice(source.indexOf('function restore(m,'), source.indexOf('/** P\'s window is gone:')) + '\nrestore(m, body);', { m, body, require });
      restore(H, body);
      const background = createManager({ ...base, spaces: mkSpaces(['home', 'work'], 'home-selection-'), onChange() {} });
      const recovered = createManager({ ...base, spaces: mkSpaces(['home'], 'home-recovery-'), onChange() {} });
      try {
        restore(background, { current: 'home', spaces: { work: [{ url: HOME_LABEL, active: true }, { url: 'https://inactive.test/' }] } });
        assert.equal(background.listAll().spaces.work.activeId, null, 'unvisited implicit Home is an explicit selection');
        session.saveAll(dir, background.sessionSnapshot(), background.spaces.ids());
        const again = session.loadAll(dir, background.spaces.ids());
        assert.equal(again.spaces.work[0].active, false, 'saving before visiting never selects the first website');
        restore(background, again); background.setSpace('work');
        assert.equal(background.activeId(), background.homeTab(), 'Home stays selected across save and restore');
        const recoveryHome = recovered.create();
        restore(recovered, { current: 'home', spaces: { home: [{ url: 'https://recovered.test/', active: true }] } });
        assert.notEqual(recovered.activeId(), recoveryHome, 'same-space recovery applies the saved active selection');
        assert.equal(recovered.wcOf(recovered.activeId()).getURL(), 'https://recovered.test/');
      } finally { background.dispose(); recovered.dispose(); }
      const home = H.homeTab(), first = H.list().tabs;
      assert.equal(first.length, 2); assert(first[0].homeItem && first[0].pinned && first[0].isHome); assert.equal(H.activeId(), home);
      assert.equal(H.listAll().spaces.work.tabs.length, 1, 'unvisited spaces restore only their regular tabs');
      assert.equal(H.create(), home); assert.equal(H.create({ url: HOME_URL }), home); assert.equal(H.homeTab({ create: true }), home);
      assert.equal(H.list().tabs.length, 2, 'all new-Home paths reuse the fixed item');
      assert(!H.close(home) && !H.pin(home, false) && !H.move(home, 99) && !H.moveBy(home, 1) && !H.detach(home));
      const regular = first.find(t => !t.homeItem).id;
      assert.equal(H.group([home]), null); assert.equal(H.split(home, regular).ok, false); assert(!H.setMuted(home, true));
      assert(H.navigate(home, 'https://typed.test/')); const typed = H.activeId();
      assert.notEqual(typed, home); assert.equal(H.wcOf(typed).getURL(), 'https://typed.test/'); assert(H.list().tabs.find(t => t.id === home).isHome);
      assert.equal(H.homeTab({ create: true }), home); assert.equal(H.activeId(), home, 'create:true activates the existing Home');
      H.activate(typed);
      assert(H.navigate(typed, HOME_URL)); assert.equal(H.activeId(), home); assert.equal(H.wcOf(typed).getURL(), 'https://typed.test/');
      assert(H.navigate(home, SETTINGS_URL)); const settings = H.activeId(); assert.notEqual(settings, home); assert.equal(H.list().tabs.find(t => t.id === settings).internal, 'settings');
      H.close(settings); H.close(typed); H.close(regular); assert.equal(H.activeId(), home); assert.equal(H.list().tabs.length, 1);
      // §160: + and ⌘T open an ordinary tab on Home, however often, beside the fixed item
      { const one = H.create({ regular: true }), two = H.create({ regular: true }), row = id => H.list().tabs.find(t => t.id === id);
        assert(one !== home && two !== one && two !== home); assert.equal(H.activeId(), two);
        assert(row(one).isHome && !row(one).homeItem && !row(one).pinned); assert.equal(H.list().tabs.filter(t => t.homeItem).length, 1);
        assert(H.navigate(two, 'https://from-new-tab.test/')); assert.equal(H.activeId(), two, 'a new tab navigates in place');
        assert.equal(H.list().tabs.length, 3); assert(H.pin(one, true) && H.pin(one, false) && H.move(one, 1));
        assert.equal(H.list().spaces.find(s => s.name === 'home').tabs, 2, 'new tabs count as closable tabs');
        session.saveAll(dir, H.sessionSnapshot(), H.spaces.ids());
        assert.deepEqual(session.loadAll(dir, H.spaces.ids()).spaces.home.map(t => t.url), ['https://from-new-tab.test/'], 'an untouched new tab is not restored; a used one is');
        assert(H.close(one) && H.close(two)); assert.equal(H.activeId(), home, 'closing the last regular tab reveals the space Home'); assert.equal(H.list().tabs.length, 1); }
      H.setSpace('work'); const workHome = H.homeTab(); assert.notEqual(workHome, home); assert.equal(H.list().tabs.filter(t => t.homeItem).length, 1);
      assert(!H.list().tabs.find(t => t.id === H.activeId()).homeItem, 'the other space retains its saved active website');
      H.create(); H.setSpace('home'); assert.equal(H.homeTab(), home);
      session.saveAll(dir, H.sessionSnapshot(), H.spaces.ids());
      assert(!JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir, 'session.json')))).includes(HOME_LABEL));
      assert.deepEqual(session.loadAll(dir, H.spaces.ids()).spaces.home, []);
      assert.equal(H.list().spaces.find(s => s.name === 'home').tabs, 0, 'Home is not a closable tab count');
    } finally { H.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
  }
  { // §457: moved to another window a tab stays temporary, keeps its volume and the address a Focus session holds back; a peeked link kept as a tab stays temporary too
    const X = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'x-'), onChange() {} }), Y = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'y-'), onChange() {} });
    const temp = require('./temp-tabs'), ses = { partition: 'temp-moved' }, focus = require('./focus'), held = 'https://held.example/a';
    const row = (m, id) => m.list().tabs.find(t => t.id === id), move = id => require('./tab-actions').transferTabs(X, Y, [id]).ids[0];
    temp._sessions.set(ses, { P: PA, pages: new Set(), timer: null });
    try {
      const a = X.create({ url: 'https://temp.test/', temporary: ses }); assert(X.setVolume(a, 0.4)); X.wcOf(a).session = { partition: 'local-files' }; // it shows a file, which has a session of its own
      const b = move(a); assert.deepEqual([row(Y, b).temporary, row(Y, b).volume, X.has(a)], [true, 40, false]);
      assert(!require('./session').keepSpace({ tabs: Y.list().tabs }).tabs.length, 'so it is still never saved');
      const plain = move(X.create({ url: 'https://plain.test/' })); assert.deepEqual([row(Y, plain).temporary, row(Y, plain).volume], [undefined, undefined]);
      const peek = new FakeView({ webPreferences: { session: ses } }); peek.webContents.url = 'https://peek.test/';
      assert.equal(row(Y, Y.create({ url: 'https://peek.test/', view: peek })).temporary, true);
      focus.of(PA).start({ minutes: 5, domains: ['held.example'] });
      const shut = X.create({ url: held }); assert.equal(row(X, shut).internal, 'focus');
      const moved = move(shut); assert.equal(row(Y, moved).internal, 'focus', 'still held back there');
      assert.equal(focus.held(PA, row(Y, moved)), held); assert.equal(require('./nav-extras').snapshotTab(Y, moved).url, held, 'and reopened once closed');
      assert(Y.sessionSnapshot().spaces.home.tabs.some(t => t.url === held && !t.internal));
    } finally { focus.of(PA).dispose(); temp._sessions.delete(ses); X.dispose(); Y.dispose(); }
  }
  const A = createManager({ ...base, profile: PA, spaces: mkSpaces(['home', 'work'], 'a-'), onChange: () => changes.a++ });
  const B = createManager({ ...base, profile: PB, spaces: mkSpaces(['home'], 'b-'), onChange: () => changes.b++ });
  assert.strictEqual(of(PA), A); assert.strictEqual(of(PB), B); assert.strictEqual(of({ id: 'nope' }), null); assert.strictEqual(of(null), null);
  // 27.3: a second window of one profile; of(P) names its current one, else its first
  const A2 = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'a2-'), onChange() {} });
  assert.strictEqual(of(PA), A, 'a new window is not current until main says so');
  setCurrent(A2); assert.strictEqual(of(PA), A2); setCurrent(A); assert.strictEqual(of(PA), A);
  setCurrent(A2); A2.dispose(); assert.strictEqual(of(PA), A, 'a closed current window falls back to the first');
  const a1 = A.create(), a2 = A.create({ url: 'https://a.example/', space: 'work' }), b1 = B.create({ url: 'https://b.example/' });
  assert.ok(new Set([a1, a2, b1]).size === 3, 'tab ids are unique across windows');
  assert.strictEqual(A.currentSpace(), 'work'); assert.strictEqual(B.currentSpace(), 'home');
  assert.deepStrictEqual(A.list().spaces, [{ name: 'home', label: 'HOME', tabs: 0 }, { name: 'work', label: 'WORK', tabs: 1 }]);
  assert.strictEqual(A.list().spaceLabel, 'WORK');
  assert.deepStrictEqual(B.list().tabs.map(t => t.id), [B.homeTab(), b1], 'B lists only its own tabs');
  assert.strictEqual(B.create({ space: 'work' }) && B.spaceOf(b1), 'home', 'B has no work space: a tab asked for there opens in the current one');
  assert.strictEqual(B.setSpace('work'), false);
  assert.strictEqual(A.wcOf(b1), null, 'A never reaches B\'s tabs'); assert.strictEqual(A.close(b1), false);
  assert.strictEqual(managerOf(b1), B); assert.strictEqual(managerOf(A.wcOf(a2)), A); assert.strictEqual(idOf(B.wcOf(b1)), b1);
  // live spaces: a space added to the profile's list is usable at once
  A.spaces.add('sx1');
  assert.ok(A.setSpace('sx1') && A.currentSpace() === 'sx1' && A.list().tabs.length === 1, 'a new space shows a fresh home tab');
  assert.deepStrictEqual(Object.keys(A.listAll().spaces), ['home', 'work', 'sx1']);
  assert.strictEqual(A.wcOf(a2).getURL(), 'https://a.example/');
  assert.ok(A.stop(a2) && A.wcOf(a2).stopped && !A.stop(b1), "stop loading stays in the tab's own window");
  assert.ok(module.exports.stop(b1) && B.wcOf(b1).stopped && !module.exports.stop(-1));
  // per-window search engines
  assert.ok(B.setSearchTemplate('https://kagi.com/search?q=%s') && !B.setSearchTemplate('nope'));
  assert.strictEqual(B.normalizeInput('x y').url, 'https://kagi.com/search?q=x%20y'); assert.strictEqual(A.normalizeInput('x y').url, SEARCH_URL + 'x%20y');
  // internal senders are checked against the window that holds them
  const sid = A.openSettings(), swc = A.wcOf(sid); swc.mainFrame.url = SETTINGS_URL;
  const ev = { sender: swc, senderFrame: swc.mainFrame };
  assert.ok(A.isInternalSender(ev, 'settings') && !B.isInternalSender(ev, 'settings') && isSettingsSender(ev) && !isInternalSender(ev, 'chat'));
  assert.deepStrictEqual(A.settingsContents(), [swc]); assert.deepStrictEqual(B.settingsContents(), []);
  A.setSpace('home');
  assert.strictEqual(A.openSettings(), sid, 'settings in another space of this window is reused');
  assert.strictEqual(A.currentSpace(), 'sx1'); assert.strictEqual(A.activeId(), sid);
  const A3 = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'a3-'), onChange() {} });
  const otherSettings = A3.openSettings();
  assert.notStrictEqual(otherSettings, sid, 'another window of the same profile gets its own settings');
  const ghostWC = new (require('node:events').EventEmitter)(); ghostWC.isDestroyed = () => false;
  ghostWC.mainFrame = { url: GHOSTS_URL }; A.dockView('ghosts', ghostWC);
  const ge = { sender: ghostWC, senderFrame: ghostWC.mainFrame };
  assert.ok(A.isInternalSender(ge, 'ghosts') && !B.isInternalSender(ge, 'ghosts') && !A3.isInternalSender(ge, 'ghosts'));
  assert.equal(A.idOf(ghostWC), null, 'the hosted ghost page is not a tab');
  assert.ok(!A.isInternalSender({ ...ge, senderFrame: { url: GHOSTS_URL } }, 'ghosts'), 'child frames are refused');
  ghostWC.mainFrame.url = 'https://example.test/'; assert.ok(!A.isInternalSender(ge, 'ghosts')); ghostWC.mainFrame.url = GHOSTS_URL;
  ghostWC.emit('destroyed'); assert.ok(!A.isInternalSender(ge, 'ghosts'));
  A3.dispose();
  // deprecated module-level calls: a tab id goes to its own window; the rest to the focused (else first) window
  assert.strictEqual(module.exports.spaceOf(b1), 'home'); assert.strictEqual(module.exports.wcOf(a2), A.wcOf(a2));
  assert.strictEqual(module.exports.activeId(), A.activeId());
  // detach keeps the page alive, out of the strip; dispose closes every page and forgets the window
  const bwc = B.wcOf(b1), view = B.detach(b1);
  assert.ok(view && !bwc.isDestroyed() && B.wcOf(b1) === null && !B.list().tabs.some(t => t.id === b1));
  assert.ok(bwc.listeners('did-navigate').length === 1, 'only the document tracker stays with the detached page');
  const n = changes.b; const left = B.wcOf(B.activeId());
  B.dispose();
  assert.ok(left.isDestroyed() && of(PB) === null && managerOf(b1) === null);
  B.refresh(); assert.strictEqual(changes.b, n, 'a disposed window sends nothing');
  A.dispose();
  assert.deepStrictEqual(module.exports.list().tabs, []); assert.throws(() => module.exports.create(), e => e.code === 'no-window');
  // pass D1 hooks (25.2): onWebContents for every tab, onDeactivate when a tab stops showing, setMeta, blockingOf
  const wired = [], gone = [], unhooked = [];
  const C = createManager({ ...base, profile: { id: 'cccccccc', name: 'c' }, spaces: mkSpaces(['home'], 'c-'), onChange() {},
    onWebContents: id => { wired.push(id); return () => unhooked.push(id); }, onDeactivate: id => gone.push(id), blockingOf: url => !url.includes('excepted') });
  const c1 = C.create({ url: 'https://a.example/' }), c2 = C.create({ url: 'https://excepted.example/' });
  assert.deepStrictEqual([wired, gone], [[c1, C.homeTab(), c2], [c1]], 'the first tab stopped showing when the second opened');
  C.activate(c2); assert.deepStrictEqual(gone, [c1], 'activating the shown tab again hides nothing');
  assert.ok(C.setMeta(c2, { video: true, pip: 'yes', junk: 1 }) && !C.setMeta(999, { video: true }));
  const st = id => C.list().tabs.find(t => t.id === id);
  assert.deepStrictEqual([st(c2).video, st(c2).pip, st(c2).junk, st(c2).blocking, st(c1).blocking], [true, undefined, undefined, false, true]);
  assert.ok(C.detach(c1) && JSON.stringify(unhooked) === JSON.stringify([c1]), 'detach (a hand-back) calls the hook\'s disposer');
  C.dispose();

  // ---- split view (pass D1, 25.5): panes and gap, focus, show/hide with onDeactivate, ratio, drag, swap, close, restore
  const ev2 = { active: [], gone: [], split: [] };
  const ownerInputs = [];
  const D = createManager({ ...base, onInput: (id, input) => ownerInputs.push([id, input]), profile: { id: 'dddddddd', name: 'd' }, spaces: mkSpaces(['home', 'work'], 'd-'), onChange() {},
    onActive: id => ev2.active.push(id), onDeactivate: id => ev2.gone.push(id), onSplit: x => ev2.split.push(x) });
  const vw = id => D.viewOf(id), shownIds = () => D.list().tabs.filter(t => vw(t.id).visible).map(t => t.id), order = () => D.list().tabs.filter(t => !t.homeItem).map(t => t.id);
  const FULL = { x: 0, y: 81, width: 800, height: 519 }, lastSplit = () => ev2.split.at(-1), reset = () => { ev2.gone.length = 0; };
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
  // 800 x 600 with a 81 px bar: a 800 x 519 frame; 794 px for the panes and a 6 px gap
  assert.deepStrictEqual([vw(d3).bounds, vw(d1).bounds], [{ x: 0, y: 81, width: 397, height: 519 }, { x: 403, y: 81, width: 397, height: 519 }]);
  const spl = win.contentView.children.find(v => D.isSplitter(v.webContents));
  assert.ok(spl && spl.visible && spl.prefs.sandbox === true && spl.prefs.contextIsolation === true && spl.prefs.nodeIntegration === false && /preload-shell\.js$/.test(spl.prefs.preload));
  assert.deepStrictEqual([spl.bounds, spl.webContents.query], [{ x: 397, y: 81, width: 6, height: 519 }, { query: { split: '1' } }]);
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
  assert.deepStrictEqual(ownerInputs.at(-1), [d3, { type: 'mouseDown', trusted: true, visible: true }]);
  const ownerCount = ownerInputs.length;
  vw(d2).webContents.emit('input-event', {}, { type: 'mouseDown' });
  vw(d3).webContents.emit('input-event', {}, { type: 'mouseDown', isTrusted: false });
  assert.strictEqual(ownerInputs.length, ownerCount, 'hidden tabs and explicitly synthetic input never reach takeover');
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
    [{ x: 184, y: 0, width: 425, height: 819 }, { x: 609, y: 0, width: 6, height: 819 }, { x: 615, y: 0, width: 425, height: 819 }]);
  assert.deepStrictEqual([lastSplit().left, lastSplit().right], [{ id: d3, x: 184, width: 425 }, { id: d1, x: 615, width: 425 }], 'a resize is reported');
  D.setFrame({ right: 900 }); D.layout(); // 316 px: two 240 px panes cannot fit, so it halves
  assert.deepStrictEqual([vw(d3).bounds.width, vw(d1).bounds.width], [155, 155]);
  D.setFrame({ left: 0, right: 0, bottom: false }); size[0] = 800; size[1] = 600; D.layout();
  // dragging: the splitter covers the frame, above both panes, then shrinks back to the gap
  assert.ok(D.splitDrag(true));
  const kids = win.contentView.children;
  assert.deepStrictEqual([spl.bounds, lastSplit().dragging], [FULL, true]);
  assert.ok(kids.indexOf(spl) > kids.indexOf(vw(d3)) && kids.indexOf(spl) > kids.indexOf(vw(d1)));
  assert.ok(D.splitDrag(false)); assert.deepStrictEqual([spl.bounds, lastSplit().dragging], [{ x: 397, y: 81, width: 6, height: 519 }, false]);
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
  assert.strictEqual(D.lastWebTab(), r3, 'an Epoch page split beside a page: the page beside it, not the last web tab shown');
  { const moves = D.pageFor(r3).ownerMoves(); D.reload(r3); D.back(r3); assert.strictEqual(D.pageFor(r3).ownerMoves(), moves + 2, 'bar, menu and key navigations count as the owner moving the tab'); }
  {
    const fs = require('node:fs'), vm = require('node:vm'), mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(require.resolve('./ghost'), 'utf8') + '\nmodule.exports.seed = g => { ghosts.set(g.id, g); wire(g); return handleOf(g); };', {
      module: mod, require: name => name === './tabs' ? { of: () => D } : require(name), setTimeout, clearTimeout, clearInterval
    });
    const view = new FakeView(), wc = view.webContents; wc.url = 'https://research.test/';
    const ghost = { id: 900, view, wc, space: 'home', listeners: [], kill() {} }, handle = mod.exports.seed(ghost);
    wc.emit('input-event', {}, { type: 'mouseDown' });
    const before = handle.ownerMoves(), surfaced = mod.exports.surface(ghost.id, { activate: false });
    assert.ok(surfaced.ok); mod.exports.keep(ghost.id);
    assert.equal(handle.ownerMoves(), before + 1, 'surfacing keeps prior input history');
    D.navigate(surfaced.tabId, 'https://research.test/owner-private');
    wc.emit('input-event', {}, { type: 'mouseDown' });
    assert.equal(handle.ownerMoves(), before + 3, 'kept ghost sees bar navigation and visible-tab input');
    assert.equal(handle.ownerMoves(), D.pageFor(surfaced.tabId).ownerMoves(), 'both handles share one persistent counter');
    assert.equal(wc.openWindow({ url: 'https://research.test/popup', disposition: 'new-window' }).action, 'allow', 'surfaced pages keep the owner popup handler');
    D.close(surfaced.tabId);
  }
  D.navigate(sset, 'https://after.example/');
  const nw = D.activeId();
  assert.ok(nw !== sset && !D.has(sset) && D.wcOf(nw).getURL() === 'https://after.example/');
  assert.deepStrictEqual([D.splitOf(nw), shownIds()], [{ left: r3, right: nw, ratio: 0.5 }, [r3, nw]]);
  assert.strictEqual(D.recentTab([nw, r3]), r2, 'the most recently shown other tab');
  // a side handed back to a ghost (detach): the other side fills the frame
  assert.ok(D.detach(nw) && D.activeId() === r3 && D.splitOf(r3) === null);
  assert.deepStrictEqual([shownIds(), vw(r3).bounds], [[r3], FULL]);
  const splWc = spl.webContents; D.dispose(); assert.ok(splWc.destroyed, 'the splitter closes with its window');

  { // ---- the tab pass (27.2, 27.9): order, units, groups, pins, collapse, mute, audio, history
  const HEX = tabGroups.COLORS.map(x => x.hex);
  const mgr = (id, ids = ['home', 'work']) => createManager({ ...base, profile: { id, name: id }, spaces: mkSpaces(ids, id + '-'), onChange() {} });
  const kit = M => ({ ord: () => M.list().tabs.filter(t => !t.homeItem).map(t => t.id), st: id => M.list().tabs.find(t => t.id === id),
    web: (n, o = {}) => M.create({ url: `https://${n}.example/`, ...o }) });
  let E = mgr('eeeeeeee'), { ord, st, web } = kit(E);
  const hm = web('ordering-fixture'), [ta, tb, tc, td, te] = ['a', 'b', 'c', 'd', 'e'].map(n => web(n));
  assert.deepStrictEqual([ord(), E.groups(), E.list().groups], [[hm, ta, tb, tc, td, te], [], []]);
  // move: index counts the strip with the unit taken out, clamped; bad input changes nothing
  assert.ok(E.move(te, 0)); assert.deepStrictEqual(ord(), [te, hm, ta, tb, tc, td]);
  assert.ok(E.move(te, 99)); assert.deepStrictEqual(ord(), [hm, ta, tb, tc, td, te], 'clamped to the end');
  for (const bad of [[999, 0], [ta, -1], [ta, 1.5], [ta, '1'], [ta, 0, { group: 12345 }], [ta, 0, { group: 'x' }]]) assert.strictEqual(E.move(...bad), false, JSON.stringify(bad));
  assert.deepStrictEqual(ord(), [hm, ta, tb, tc, td, te]);
  // group: a new group of those tabs, where the first is, with the next free colour; names cleaned; bad input refused
  for (const bad of [[[tb], { name: 'a\nb' }], [[tb], { name: 'x'.repeat(41) }], [[tb], { color: '#000000' }], [[tb], { collapsed: 'yes' }], [[999]], ['x'], [[]]])
    assert.strictEqual(E.group(...bad), null, JSON.stringify(bad));
  const g1 = E.group([td, tb, tc], { name: ' Read ' });
  assert.deepStrictEqual(E.groupOf(g1), { id: g1, name: 'Read', color: HEX[0], collapsed: false, space: 'home', tabs: [tb, tc, td] });
  assert.deepStrictEqual([st(tb).group, st(td).group, 'group' in st(ta), E.list().groups], [g1, g1, false, [{ id: g1, name: 'Read', color: HEX[0], collapsed: false }]]);
  // a tab from the middle of a group making its own: it leaves, and the new group goes just after the old one
  const g2 = E.group([tc]);
  assert.deepStrictEqual([ord(), E.groups().map(g => [g.id, g.color, g.name])], [[hm, ta, tb, td, tc, te], [[g1, HEX[0], 'Read'], [g2, HEX[1], '']]]);
  assert.ok(g2 > g1 && E.groupOf(g2).tabs.length === 1);
  // joining a group lands inside its span (clamped); omitted keeps the group (clamped to it); null leaves
  assert.ok(E.move(ta, 99, { group: g1 })); assert.deepStrictEqual([ord(), st(ta).group], [[hm, tb, td, ta, tc, te], g1]);
  assert.ok(E.move(ta, 0)); assert.deepStrictEqual([ord(), st(ta).group], [[hm, ta, tb, td, tc, te], g1], 'kept in its group');
  assert.ok(E.move(ta, 0, { group: null })); assert.deepStrictEqual([ord(), 'group' in st(ta)], [[ta, hm, tb, td, tc, te], false]);
  assert.ok(E.move(ta, 3)); assert.deepStrictEqual(ord(), [hm, tb, td, ta, tc, te], 'an ungrouped tab dropped inside a group goes after it');
  assert.ok(E.move(tc, 0)); assert.deepStrictEqual([ord(), st(tc).group, E.groups().map(g => g.id)], [[tc, hm, tb, td, ta, te], g2, [g2, g1]], 'a group\'s only tab moves as an ungrouped one, keeping it');
  // pins: the end of the pinned zone, out of its group; the pinned zone is kept by every move; unpin = first unpinned
  assert.ok(E.pin(te, true) && E.pin(tb, true));
  assert.deepStrictEqual([ord(), st(te).pinned, st(tb).pinned, 'group' in st(tb), E.groupOf(g1).tabs], [[te, tb, tc, hm, td, ta], true, true, false, [td]]);
  assert.ok(E.move(tb, 99) && E.move(tb, 0)); assert.deepStrictEqual(ord(), [tb, te, tc, hm, td, ta], 'pinned stays in the pinned zone');
  assert.ok(E.move(ta, 0)); assert.deepStrictEqual(ord(), [tb, te, ta, tc, hm, td], 'unpinned stays after it');
  assert.ok(E.move(tb, 2, { group: g1 })); assert.ok(!('group' in st(tb)), 'a pinned tab never joins a group');
  assert.strictEqual(E.group([tb]), null, 'pinned tabs are skipped'); assert.strictEqual(E.addToGroup([tb], g1), false);
  assert.ok(E.pin(te, false) && E.pin(te, false) && !E.pin(te, 'no') && !E.pin(999, true));
  assert.deepStrictEqual([ord(), 'pinned' in st(te)], [[tb, te, ta, tc, hm, td], false], 'unpinned: first after the pins');
  E.dispose();

  // addToGroup, ungroup, dissolveGroup, moveGroup (a fresh window: f0 … f6)
  E = mgr('ffffffff'); ({ ord, st, web } = kit(E));
  const F = Array.from({ length: 7 }, (_, i) => web('f' + i));
  const gA = E.group([F[1], F[2], F[3], F[4]], { name: 'A' }), gB = E.group([F[6]], { name: 'B', color: HEX[4] });
  assert.deepStrictEqual(E.groupOf(gB).color, HEX[4]);
  assert.ok(E.addToGroup([F[0], F[6]], gA) && !E.addToGroup([F[1]], gA) && !E.addToGroup([F[0]], 999));
  assert.deepStrictEqual([ord(), E.groupOf(gA).tabs, E.groupOf(gB)], [[F[1], F[2], F[3], F[4], F[0], F[6], F[5]], [F[1], F[2], F[3], F[4], F[0], F[6]], null], 'to the group\'s end, in strip order; B emptied is gone');
  // ungroup: the group's first tabs leave in place, the others go just after it, in order
  assert.ok(E.ungroup([F[2], F[3]])); assert.deepStrictEqual([ord(), E.groupOf(gA).tabs], [[F[1], F[4], F[0], F[6], F[2], F[3], F[5]], [F[1], F[4], F[0], F[6]]]);
  assert.ok(E.ungroup([F[1]])); assert.deepStrictEqual([ord(), E.groupOf(gA).tabs], [[F[1], F[4], F[0], F[6], F[2], F[3], F[5]], [F[4], F[0], F[6]]], 'the first tab leaves in place');
  assert.ok(E.ungroup([F[6]])); assert.deepStrictEqual(ord(), [F[1], F[4], F[0], F[6], F[2], F[3], F[5]], 'the last tab too');
  assert.ok(!E.ungroup([F[6]]) && !E.ungroup('x'));
  // moveGroup: after the pins, never inside another group; the group keeps its order
  const gC = E.group([F[3], F[5]], { name: 'C' }); // [F1 (F4 F0)A F6 F2 (F3 F5)C]
  assert.deepStrictEqual(ord(), [F[1], F[4], F[0], F[6], F[2], F[3], F[5]]);
  assert.ok(E.pin(F[1], true) && E.moveGroup(gC, 0)); assert.deepStrictEqual(ord(), [F[1], F[3], F[5], F[4], F[0], F[6], F[2]], 'clamped after the pins');
  assert.ok(E.moveGroup(gC, 3)); assert.deepStrictEqual(ord(), [F[1], F[4], F[0], F[3], F[5], F[6], F[2]], 'inside another group: just after it');
  assert.ok(!E.moveGroup(999, 0) && !E.moveGroup(gC, -1));
  assert.ok(E.dissolveGroup(gA) && !E.dissolveGroup(gA)); assert.deepStrictEqual([ord(), E.groupOf(gA), E.groups().map(g => g.id)], [[F[1], F[4], F[0], F[3], F[5], F[6], F[2]], null, [gC]]);
  E.dispose();

  // moveBy: Chrome's step rule; canMove says whether it would do anything
  E = mgr('abababab'); ({ ord, st, web } = kit(E));
  const K = Array.from({ length: 6 }, (_, i) => web('k' + i));
  const gK = E.group([K[2], K[3]]);
  assert.ok(E.moveBy(K[1], 1)); assert.deepStrictEqual([ord(), st(K[1]).group], [K, gK], 'next to an expanded group: joins it in place');
  assert.ok(E.moveBy(K[1], -1)); assert.ok(!('group' in st(K[1])), 'at its group\'s edge: leaves it in place first');
  assert.ok(E.moveBy(K[3], 1)); assert.deepStrictEqual([ord(), 'group' in st(K[3])], [K, false]);
  assert.ok(E.moveBy(K[3], -1) && E.moveBy(K[2], 1)); assert.deepStrictEqual([ord(), st(K[2]).group], [[K[0], K[1], K[3], K[2], K[4], K[5]], gK], 'inside its group: swaps');
  assert.ok(E.updateGroup(gK, { collapsed: true }).collapsed && E.activeId() === K[5], 'the active tab was outside: it stays');
  assert.ok(E.moveBy(K[1], 1)); assert.deepStrictEqual(ord(), [K[0], K[3], K[2], K[1], K[4], K[5]], 'a collapsed group is jumped');
  assert.ok(E.moveBy(K[1], -1)); assert.deepStrictEqual(ord(), [K[0], K[1], K[3], K[2], K[4], K[5]]);
  assert.ok(E.moveBy(K[4], 1)); assert.deepStrictEqual(ord(), [K[0], K[1], K[3], K[2], K[5], K[4]], 'swaps with an ungrouped neighbour');
  assert.ok(!E.canMove(K[0], -1) && !E.moveBy(K[0], -1) && !E.canMove(K[4], 1) && !E.canMove(K[0], 2) && !E.canMove(999, 1) && E.canMove(K[0], 1));
  assert.ok(E.pin(K[0], true) && !E.canMove(K[1], -1) && !E.canMove(K[0], 1), 'never across the pinned boundary');
  // collapse moves the active tab out (after the group, else before it); activating a hidden tab expands its group
  assert.ok(E.activate(K[2]) && E.groupOf(gK).collapsed === false, 'activating a tab of a collapsed group expands it');
  assert.ok(E.updateGroup(gK, { collapsed: true }) && E.activeId() === K[5], 'after the group');
  const gL = E.group([K[5], K[4]]); E.activate(K[4]);
  assert.ok(E.updateGroup(gL, { collapsed: true }) && E.activeId() === K[1], 'nothing shown after it: before it, skipping hidden tabs');
  assert.ok(E.setSpace('work') && E.setSpace('home') && E.activeId() === K[1]);
  assert.deepStrictEqual(E.updateGroup(gL, { name: 'Later', color: HEX[3], collapsed: false }), { id: gL, name: 'Later', color: HEX[3], collapsed: false });
  for (const bad of [{ name: 'a\u0000' }, { color: 'red' }, { collapsed: 1 }, null]) assert.strictEqual(E.updateGroup(gL, bad), null, JSON.stringify(bad));
  assert.strictEqual(E.updateGroup(999, { name: 'x' }), null); assert.strictEqual(E.groupOf(gL).name, 'Later', 'a refused patch changes nothing');
  assert.ok(E.groupOf(gK).collapsed && E.addToGroup([E.activeId()], gK) && !E.groupOf(gK).collapsed, 'the active tab joining a collapsed group shows it');
  const shown = E.activeId();
  assert.ok(E.updateGroup(gK, { collapsed: true }) && E.move(shown, 0, { group: gK }) && E.groupOf(gK).collapsed && st(shown).group === gK
    && E.activeId() !== shown && st(E.activeId()).group !== gK, 'a drag of the shown tab into it tucks the tab away: the group stays collapsed, a tab outside shows');
  E.dispose();
  // collapsing the only tab's group: a new home tab at the end; group(…, {collapsed}) does the same
  E = mgr('acacacac'); ({ ord, st, web } = kit(E));
  const only = web('only'), gO = E.group([only], { collapsed: true });
  assert.ok(E.groupOf(gO).collapsed && E.activeId() !== only && ord().length === 1 && E.homeTab() === E.activeId() && st(E.activeId()).isHome);
  // close and detach end empty groups; closing the active tab skips tabs hidden in a collapsed group
  const n1 = web('n1'), n2 = web('n2'), n3 = web('n3'), gN = E.group([n2]); E.updateGroup(gN, { collapsed: true }); E.activate(n1);
  assert.ok(E.close(n1) && E.activeId() === n3, 'the next shown tab, not the hidden one');
  assert.ok(E.close(n2) && E.groupOf(gN) === null && !E.groups().some(g => g.id === gN), 'its last tab closed: the group is gone');
  assert.ok(E.detach(only) && E.groupOf(gO) === null, 'detached: gone too');
  E.dispose();

  // a split pair moves, pins and groups as one unit; split() gives the right side the left one's pin and group
  E = mgr('adadadad'); ({ ord, st, web } = kit(E));
  const S = Array.from({ length: 5 }, (_, i) => web('s' + i));
  E.split(S[1], S[3]); assert.deepStrictEqual(ord(), [S[0], S[1], S[3], S[2], S[4]]);
  assert.ok(E.move(S[3], 0)); assert.deepStrictEqual(ord(), [S[1], S[3], S[0], S[2], S[4]], 'the pair moves together, left first');
  assert.ok(E.move(S[4], 2)); assert.deepStrictEqual(ord(), [S[1], S[3], S[4], S[0], S[2]], 'never between the two sides');
  const gS = E.group([S[3]]); assert.deepStrictEqual([E.groupOf(gS).tabs, st(S[1]).group], [[S[1], S[3]], gS], 'grouping one side groups the pair');
  assert.ok(E.ungroup([S[1]]) && !('group' in st(S[3])));
  assert.ok(E.pin(S[3], true)); assert.deepStrictEqual([st(S[1]).pinned, st(S[3]).pinned, ord().slice(0, 2)], [true, true, [S[1], S[3]]]);
  assert.ok(E.pin(S[1], false) && !st(S[3]).pinned);
  const gT = E.group([S[0]]); E.split(S[0], S[2]);
  assert.deepStrictEqual([st(S[2]).group, E.groupOf(gT).tabs], [gT, [S[0], S[2]]], 'split(a, b): b joins a\'s group');
  assert.ok(E.pin(S[4], true)); E.split(S[4], S[0]);
  assert.deepStrictEqual([st(S[0]).pinned, 'group' in st(S[0]), E.groupOf(gT).tabs, ord().slice(0, 2)], [true, false, [S[2]], [S[4], S[0]]], 'and a\'s pin');
  E.dispose();

  // groups are per space; listAll carries each space's; an internal tab replaced by a web one keeps its place, pin and group
  E = mgr('aeaeaeae'); ({ ord, st, web } = kit(E));
  const w1 = web('w1', { space: 'work' }), w2 = web('w2', { space: 'work' }), h1 = web('h1', { space: 'home' });
  const gW = E.group([w1, w2], { name: 'Work' });
  assert.deepStrictEqual([E.groups('work').map(g => g.id), E.groups('home'), E.groups('nope')], [[gW], [], []]);
  assert.deepStrictEqual(E.listAll().spaces.work.groups, [{ id: gW, name: 'Work', color: HEX[0], collapsed: false }]);
  assert.deepStrictEqual(E.listAll().spaces.home.groups, []);
  const gH = E.group([h1, w1]);
  assert.deepStrictEqual([E.groupOf(gH).tabs, E.groupOf(gW).tabs], [[h1], [w1, w2]], 'one space: the first tab\'s');
  assert.strictEqual(E.move(h1, 0, { group: gW }), false, 'another space\'s group');
  E.activate(w1); const set1 = E.openSettings(); E.move(set1, 0, { group: gW }); E.pin(w2, true);
  assert.deepStrictEqual(E.list().tabs.filter(t => !t.homeItem).map(t => t.id), [w2, set1, w1]);
  E.navigate(set1, 'https://typed.example/'); const typed = E.activeId();
  assert.deepStrictEqual([ord(), st(typed).group], [[w2, typed, w1], gW]);
  // 51 groups is one too many
  const many = Array.from({ length: 51 }, (_, i) => web('m' + i, { space: 'home' }));
  const made = many.map(id => E.group([id]));
  assert.deepStrictEqual([made.slice(0, 49).every(Number.isInteger), made[49], made[50]], [true, null, null], 'h1 holds one of the 50');
  E.dispose();

  // mute (web tabs only), audio state, Duplicate's history
  E = mgr('afafafaf'); ({ ord, st, web } = kit(E));
  const home2 = E.create(), wm = web('sound'), sm = E.openSettings();
  assert.ok(!E.setMuted(home2, true) && !E.setMuted(sm, true) && !E.setMuted(999, true) && !E.setMuted(wm, 'yes'), 'not the start page, an Epoch page, junk');
  assert.ok(E.setMuted(wm, true) && E.wcOf(wm).muted);
  E.activate(wm); assert.deepStrictEqual([st(wm).muted, 'muted' in st(home2)], [true, false]);
  assert.ok(E.setMuted(wm, false) && !('muted' in st(wm)));
  assert.ok(!('audible' in st(wm)));
  E.wcOf(wm).emit('audio-state-changed', { audible: true }); assert.strictEqual(st(wm).audible, true);
  E.setMuted(wm, true); assert.deepStrictEqual([st(wm).audible, st(wm).muted], [true, true], 'a muted tab still reports its sound');
  E.wcOf(wm).emit('audio-state-changed', { audible: false }); assert.ok(!('audible' in st(wm)));
  const safety = require('./safe-browsing'), originalWarningOf = safety.warningOf;
  try {
    safety.warningOf = wc => wc === E.wcOf(wm) ? { url: 'https://bad-frame.test/', displayUrl: 'https://parent.test/' } : undefined;
    const page = E.wcOf(wm).getURL(); assert.equal(st(wm).url, page, 'a warning left behind never names the page in front');
    E.wcOf(wm).loadURL(safety.WARNING + '?host=bad-frame.test');
    assert.equal(st(wm).url, 'https://parent.test/', 'an embedded warning retains the top-level address');
    assert.equal(E.listAll().spaces.home.tabs.find(t => t.id === wm).url, 'https://parent.test/', 'the session snapshot saves the top-level address');
  } finally { safety.warningOf = originalWarningOf; }
  const hist = { entries: [{ url: 'https://one.example/', title: 'One' }, { url: 'https://two.example/', title: 'Two' }], index: 1 };
  const dup = E.create({ url: 'https://two.example/', history: hist });
  assert.deepStrictEqual([E.wcOf(dup).restored, E.wcOf(dup).getURL()], [hist, 'https://two.example/'], 'restored, not loaded');
  for (const bad of [{ entries: [], index: 0 }, { entries: hist.entries, index: 2 }, { entries: [{ url: SETTINGS_URL }], index: 0 }, { entries: 'x', index: 0 }]) {
    const x = E.create({ url: 'https://fallback.example/', history: bad });
    assert.deepStrictEqual([E.wcOf(x).restored, E.wcOf(x).getURL()], [undefined, 'https://fallback.example/'], JSON.stringify(bad).slice(0, 60));
  }
  assert.strictEqual(E.wcOf(E.create({ history: hist })).restored, undefined, 'a home tab ignores it');
  const idleArchive = E.create({ url: 'https://archive.test/', activate: false, lazy: true, lastUsedAt: 100 });
  E.restoreActivity([{ id: idleArchive, lastUsedAt: 200 }, { id: E.activeId(), lastUsedAt: 1 }]);
  assert.strictEqual(E.resourceTabs().find(t => t.id === idleArchive).lastUsedAt, 200, 'session restore retains background inactivity');
  assert.ok(E.resourceTabs().find(t => t.id === E.activeId()).lastUsedAt > 1, 'visible tabs are in use now');
  E.close(idleArchive, { quiet: true });
  const longHistory = { entries: Array.from({ length: 150 }, (_, i) => ({ url: 'https://history.example/' + i })), index: 75 };
  const lazyReopen = E.create({ url: longHistory.entries[75].url, history: longHistory, lazy: true, activate: false });
  assert.deepStrictEqual(E.savedHistoryOf(lazyReopen), longHistory, 'a lazy reopened tab retains all history before first activation');
  E.activate(lazyReopen);
  assert.deepStrictEqual(E.wcOf(lazyReopen).restored, longHistory, 'activation restores both back and forward entries');
  E.wcOf(lazyReopen).emit('input-event', {}, { type: 'keyDown' });
  assert.equal(E.isOwnerTyping(lazyReopen), true, 'native typing protects the visible tab');
  E.dispose();
  }

  // ---- page full screen (pass FS, ARCHITECTURE.md 28): the page's view fills the window over everything; tab changes end it first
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
  // the tab pass (27): pins, order, groups and mute leave the page on screen alone; collapsing its group or moving it to a
  // new window (detach) takes it off the screen, so the full screen ends first
  const eg = E.group([e2], { name: 'watch' }); evw(e2).webContents.emit('enter-html-full-screen');
  E.pin(e3, true); E.move(e2, 0); E.setMuted(e2, true);
  assert.deepStrictEqual([E.fullscreenId(), eShown(), evw(e2).bounds], [e2, [e2], { x: 0, y: 0, width: 800, height: 600 }], 'strip changes keep it');
  E.updateGroup(eg, { collapsed: true });
  assert.deepStrictEqual([fsEv.ended.length, E.fullscreenId(), E.activeId(), eShown()], [3, null, e3, [e3]], 'collapsing its group ends it first');
  E.activate(e2); evw(e2).webContents.emit('enter-html-full-screen');
  assert.ok(E.detach(e2) && fsEv.ended.length === 4 && E.fullscreenId() === null && E.activeId() === e3, 'moving it to a new window ends it first');
  E.dispose();
  (async () => {
    // 156: page events (title, loading, sound) from any number of tabs share one update per frame
    {
      let n = 0;
      const F = createManager({ ...base, spaces: mkSpaces(['home'], 'frame-'), onChange: () => n++ });
      const a = F.create({ url: 'https://batch-a.test/' }), b = F.create({ url: 'https://batch-b.test/' }), before = n;
      for (let i = 0; i < 20; i++) { F.wcOf(a).emit('page-title-updated', {}, 'T' + i, true); F.wcOf(b).emit('did-stop-loading'); }
      assert.strictEqual(n, before, 'page events do not update at once');
      await new Promise(resolve => setTimeout(resolve, 40));
      assert.strictEqual(n, before + 1, 'forty page events, one update');
      F.destroy?.();
    }
    { // Home's agent handle follows its destination without losing redirect authority.
      const H = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'home-agent-'), onChange() {} });
      try {
        const home = H.create(), page = H.pageFor(home), gate = url => !url.includes('refused');
        page.setGate(gate); const result = await page.navigate('https://agent-destination.test/');
        assert(result.ok && page.tabId !== home && page.tabId === H.activeId());
        assert.equal(page.url(), 'https://agent-destination.test/'); assert.equal(page.getGate(), gate);
        assert.equal(H.pageFor(home).getGate(), null); assert(H.list().tabs.find(t => t.id === home).isHome);
        let prevented = false; H.wcOf(page.tabId).emit('will-navigate', { url: 'https://refused.test/', isMainFrame: true, preventDefault() { prevented = true; } });
        assert(prevented, 'the new renderer retains the original navigation gate');
        page.setGate(null, gate); assert.equal(page.getGate(), null);
        assert.equal(await H.discard(home, () => true, { surface: true }), false);
        H.activate(home); const view = H.viewOf(home), wc = view.webContents;
        view.webContents = undefined; wc.destroyed = true; wc.emit('destroyed');
        assert.equal(H.create(), home, 'a concurrent new-tab action repairs the same Home after native destruction');
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(H.list().tabs.filter(t => t.homeItem).length, 1); assert.equal(H.homeTab(), home);
        const pin = H.create({ url: 'https://pin.test/' }); H.pin(pin, true); H.move(pin, 0);
        assert.equal(H.list().tabs[0].id, home, 'regular pins never displace Home');
        assert.equal(H.canMove(pin, -1), false);
      } finally { H.dispose(); }
    }
    { // Retained Home handles never gain internal-page authority, including across async work.
      const safe = require('./safe-browsing'), check = safe.agentCheck;
      const H = createManager({ ...base, spaces: mkSpaces(['home'], 'home-internal-'), onChange() {} });
      try {
        const home = H.create(), page = H.pageFor(home); let settingsExec = 0;
        H.navigate(home, SETTINGS_URL);
        const settings = H.activeId(); H.wcOf(settings).executeJavaScriptInIsolatedWorld = async () => { settingsExec++; };
        H.wcOf(home).executeJavaScriptInIsolatedWorld = async () => 'home';
        assert.equal(H.pageFor(settings), null); assert.equal(page.tabId, home);
        assert.equal(await page.exec('true'), 'home'); assert.equal(settingsExec, 0);
        const L = createManager({ ...base, spaces: mkSpaces(['home'], 'home-load-'), onChange() {} });
        try {
          const id = L.create({ activate: false, lazy: true }), handle = L.pageFor(id), wc = L.wcOf(id);
          let waiting, executions = 0;
          const ready = new Promise(resolve => { waiting = resolve; });
          wc.isLoading = () => true; wc.loadURL = () => { waiting(); return Promise.resolve(); };
          wc.executeJavaScriptInIsolatedWorld = async () => { executions++; };
          safe.agentCheck = async () => {};
          const result = handle.exec('true'); await ready; await Promise.resolve();
          // Simulate a trusted renderer replacement while waitLoad is awaiting readiness.
          L.themedSurface('load-fixture'); await L.navigationOf(id); wc.emit('did-stop-loading');
          await assert.rejects(result, /internal page unavailable|tab closed/); assert.equal(executions, 0);
        } finally { L.dispose(); }
        for (const phase of ['safety', 'execution']) {
          H.activate(home); H.themedSurface(); await H.navigationOf(home);
          const handle = H.pageFor(home), wc = H.wcOf(home); let release, started;
          const ready = new Promise(resolve => { started = resolve; });
          const pending = new Promise(resolve => { release = resolve; });
          safe.agentCheck = phase === 'safety' ? () => { started(); return pending; } : async () => {};
          wc.executeJavaScriptInIsolatedWorld = () => { started(); return pending; };
          if (phase === 'execution') wc.close = () => { wc.destroyed = true; }; // native destruction notification can lag the result
          const result = handle.exec('true'); await ready;
          H.themedSurface('internal-fixture'); await H.navigationOf(home);
          release('internal-result');
          await assert.rejects(result, /internal page unavailable|tab closed/);
          await assert.rejects(handle.exec('true'), /internal page unavailable/);
        }
      } finally { safe.agentCheck = check; H.dispose(); }
    }
    { // A default dashboard already opened from a website moves into Home without reloading.
      const defaults = require('./dashboard-defaults'), chosen = defaults.chosen;
      const H = createManager({ ...base, profile: PA, spaces: mkSpaces(['home', 'extra'], 'home-reuse-'), onChange() {} });
      try {
        const home = H.create({ homeDefault: false }), web = H.create({ url: 'https://dashboard-source.test/' });
        const dashboard = H.openInternal('dashboard', 'reuse-fixture');
        const renderer = H.wcOf(dashboard), loads = renderer.loads; renderer.editorMarker = 'unsaved';
        defaults.chosen = () => 'reuse-fixture';
        assert.equal(H.homeTab({ create: true }), home);
        assert.equal(H.wcOf(home), renderer); assert.equal(renderer.editorMarker, 'unsaved'); assert.equal(renderer.loads, loads);
        assert(!H.has(dashboard)); assert(H.has(web)); assert.equal(H.internalContents('dashboard').length, 1);
        assert.equal(H.idOf(renderer), home); assert.equal(H.close(home), false);
        assert.equal(H.list().tabs[0].id, home); assert(H.list().tabs[0].pinned);
        assert(H.sessionSnapshot().spaces.home.tabs.every(t => t.id !== home));
        const extra = H.create({ space: 'extra' }), extraRenderer = H.wcOf(extra);
        require('./test/home-harness').removeSpace(H, 'extra');
        assert(!H.has(extra)); assert(extraRenderer.isDestroyed());
        assert(!H.internalContents('dashboard').includes(extraRenderer));
        H.back(home); await H.navigationOf(home);
        assert(isHomeUrl(H.wcOf(home).getURL()), 'adoption retains Home boundary history');
      } finally { defaults.chosen = chosen; H.dispose(); }
    }
    { // A Home/plugin link hands every existing adapter and its gate to the same destination.
      const H = createManager({ ...base, spaces: mkSpaces(['home'], 'home-links-'), onChange() {} });
      try {
        const home = H.create(), page = H.pageFor(home), other = H.pageFor(home), gate = url => !url.includes('refused');
        page.setGate(gate); let prevented = false;
        H.wcOf(home).emit('will-navigate', { url: 'https://native-link.test/', isMainFrame: true, preventDefault() { prevented = true; } });
        const target = H.activeId();
        assert(prevented && target !== home); assert.equal(page.tabId, target); assert.equal(other.tabId, target);
        assert.equal(page.getGate(), gate); assert.equal(H.pageFor(home).getGate(), null);
        page.setGate(null, gate); assert.equal(H.pageFor(target).getGate(), null);
        let stale = false;
        H.wcOf(target).emit('will-navigate', { url: 'https://refused.test/', isMainFrame: true, preventDefault() { stale = true; } });
        assert(!stale, 'owner navigation is not blocked by a gate left behind after cleanup');
      } finally { H.dispose(); }
    }
    { // Safe Browsing must bind its warning and owner continuation to Home's regular destination.
      const safe = require('./safe-browsing'), state = safe._state(PA); await state.ready;
      const lists = state.lists; state.lists = [{ id: 'fixture', name: 'Fixture list', data: safe.indexList({ hosts: ['home-blocked.test'], urls: [], prefixes: [] }) }];
      const H = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'home-safe-'), onChange() {}, onWebContents: (_id, wc) => safe.watch(PA, wc) });
      const tick = () => new Promise(resolve => setImmediate(resolve));
      try {
        const home = H.create(), page = H.pageFor(home), blocked = 'https://home-blocked.test/';
        const gate = () => true; page.setGate(gate);
        await assert.rejects(page.navigate(blocked), { code: 'dangerous-site' }); await tick();
        const target = page.tabId, wc = H.wcOf(target);
        assert.notEqual(target, home); assert.equal(H.activeId(), target); assert(H.list().tabs.find(t => t.id === home).isHome);
        assert(safe.warningOf(wc)); assert.equal(safe.warningOf(H.wcOf(home)), undefined);
        assert.equal(page.getGate(), gate); page.setGate(null, gate);
        H.themedSurface(); await H.navigationOf(home);
        wc.emit('did-navigate', {}, wc.getURL()); wc.emit('input-event', {}, { type: 'mouseDown' });
        const token = safe.warningOf(wc).token;
        wc.emit('will-navigate', { url: safe.WARNING + '?action=continue&token=' + token, preventDefault() {} });
        assert.equal(wc.getURL(), blocked); assert(!H.list().tabs.find(t => t.id === target).homeItem);
        assert(H.list().tabs.find(t => t.id === home).isHome); assert(H.sessionSnapshot().spaces.home.tabs.some(t => t.id === target));
        // A stale pending Home URL cannot conceal a renderer that a warning replaced.
        await assert.rejects(safe.agentCheck(blocked, PA, H.wcOf(home)), { code: 'dangerous-site' }); await tick();
        H.themedSurface(); await H.navigationOf(home); assert(isHomeUrl(H.wcOf(home).getURL()));
      } finally { state.lists = lists; H.dispose(); }
    }
    { // Run production ghost surface/handle/keep against real TabManagers, including an unvisited space.
      const fs = require('node:fs'), vm = require('node:vm'), source = fs.readFileSync(path.join(__dirname, 'ghost.js'), 'utf8');
      const H = createManager({ ...base, spaces: mkSpaces(['home', 'work'], 'home-ghost-'), onChange() {} });
      const ghosts = new Map(), kept = new Map();
      const scope = { require, ghosts, kept, same: () => true, T: () => H, NOT_FOUND: {}, peeking: null, emitSoon() {}, release() {}, wire() {}, clearInterval, setTimeout, clearTimeout, WAIT_MS: 100, codeErr, thumbTimer: null };
      const extract = (start, end, name) => vm.runInNewContext(source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start))) + ';' + name, scope);
      const surface = extract('function surface(', '/** Restore a cold page', 'surface'); scope.surface = surface;
      const keep = extract('function keep(', 'function release(', 'keep');
      const handleOf = extract('function handleOf(', '/** Removes a ghost', 'handleOf');
      try {
        for (const existing of [false, true]) {
          if (existing) H.setSpace('work');
          const view = new FakeView({ webPreferences: { session: {} } }), wc = view.webContents;
          await wc.loadURL('about:blank');
          const g = { id: existing ? 2 : 1, manager: H, space: 'work', profile: PA, view, wc, listeners: [], closed: new Promise(() => {}), ready: Promise.resolve() };
          g.handle = handleOf(g); ghosts.set(g.id, g);
          const r = surface(g.id, {}, PA); assert(r.ok); assert.equal(H.viewOf(r.tabId), view);
          assert(!H.list().tabs.find(t => t.id === r.tabId).homeItem);
          assert((await g.handle.navigate('https://ghost-destination.test/')).ok);
          assert(keep(g.id, PA).ok); assert(H.sessionSnapshot().spaces.work.tabs.some(t => t.id === r.tabId));
          assert(H.close(r.tabId)); assert.equal(H.list().tabs.filter(t => t.homeItem).length, 1);
        }
        const guest = new FakeView().webContents, guestId = H.create({ webContents: guest });
        assert(!H.list().tabs.find(t => t.id === guestId).homeItem, 'guest WebContents never become the implicit Home');
        const blankGuest = new FakeView().webContents, written = H.create({ url: 'https://accounts.bank.test/', webContents: blankGuest });
        assert.equal(blankGuest.getURL(), ''); assert.equal(H.list().tabs.find(t => t.id === written).url, 'about:blank', 'a pop-up that loaded nothing never shows the address it asked for');
      } finally { H.dispose(); }
    }
    { // Native fixture teardown and smoke/probe inspection preserve the persistent item and saved selection.
      const fs = require('node:fs'), vm = require('node:vm');
      const H = createManager({ ...base, spaces: mkSpaces(['home', 'work'], 'home-harness-'), onChange() {} });
      try {
        const home = H.create(), web = H.create({ url: 'https://smoke-selection.test/' });
        const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
        H.wcOf(home).executeJavaScript = async () => ({ commands: [{ c: '/home' }] });
        const smoke = (manager = H) => new Promise(resolve => vm.runInNewContext(main.slice(main.indexOf('function runSmoke('), main.indexOf('function runShot(')) + ';runSmoke(W);', {
          W: { tabs: manager, shellReady: Promise.resolve(), shellView: { webContents: { executeJavaScript: async () => true } }, barH: 81 },
          report: resolve, setTimeout() {}, SMOKE_TIMEOUT_MS: 100, process
        }));
        assert((await smoke()).ok); assert.equal(H.activeId(), web, 'smoke never activates Home while checking its bridge');
        const lazy = createManager({ ...base, spaces: mkSpaces(['home'], 'smoke-lazy-'), onChange() {} });
        try {
          const saved = lazy.create({ url: 'https://smoke-lazy.test/' });
          assert((await smoke(lazy)).ok); assert.equal(lazy.activeId(), saved);
          assert(lazy.list().tabs.find(t => t.homeItem).lazy, 'smoke never executes code in an unloaded background Home');
        } finally { lazy.dispose(); }

        H.activate(home); H.themedSurface('fixture'); await H.navigationOf(home);
        H.wcOf(home).executeJavaScript = async () => true;
        assert((await smoke()).ok); assert.equal(H.dashboardIdOf(H.wcOf(home)), 'fixture', 'smoke preserves a hosted default dashboard');
        await require('./test/home-harness').closeDashboard(H, home);
        assert(H.has(home) && isHomeUrl(H.wcOf(home).getURL()), 'fixture teardown releases the hosted renderer without closing Home');
        H.create({ url: 'https://probe-work.test/', space: 'work', activate: false, lazy: true });
        const all = H.listAll(), started = new Map(), probe = fs.readFileSync(path.join(__dirname, 'e2e.js'), 'utf8');
        const start = probe.indexOf('  for (const s of Object.values(all.spaces)) for (const t of s.tabs) { const w = tabs.wcOf(t.id);');
        vm.runInNewContext(probe.slice(start, probe.indexOf('  await until(', start)), { tabs: H, all, started, Map, Object });
        assert.equal(all.spaces.work.tabs.filter(t => t.homeItem).length, 1, 'probe merges Homes created by inspection');
        assert(H.listAll().spaces.work.tabs.every(t => !t.lazy), 'probe loads the new Home before executing JavaScript');
      } finally { H.dispose(); }
    }
    { // Reopening Chat while its Docs save is pending must cancel the queued close.
      const C = createManager({ ...base, spaces: mkSpaces(['home'], 'chat-close-'), onChange() {} });
      const web = C.create({ url: 'https://keep.test/' });
      const tick = () => new Promise(resolve => setImmediate(resolve));
      try {
        for (const reopen of [
          id => C.openChat(),
          id => C.openInternal('chat'),
          id => C.create({ url: CHAT_URL, activate: false }),
          id => { assert(C.activate(id)); return id; }
        ]) {
          const id = C.openChat(), wc = C.wcOf(id);
          let release, saves = 0, resumed = 0, dismissed = 0;
          wc.send = channel => { if (channel === 'voice:closed') dismissed++; };
          wc.executeJavaScript = code => {
            if (code.includes('resume')) { resumed++; return Promise.resolve(true); }
            saves++; return new Promise(resolve => { release = resolve; });
          };
          C.close(id); C.close(id); C.activate(web);
          assert.equal(dismissed, 2, 'close dismisses transient chat UI even before the Docs save settles');
          assert.equal(saves, 1, 'repeated close shares the pending save');
          assert.equal(reopen(id), id, 'reopen keeps the singleton and cancels its close');
          release(true); await tick();
          assert(C.has(id) && !wc.isDestroyed(), 'the chat handed to the caller survives the pending save');
          assert.equal(resumed, 1, 'a cancelled close restores Docs editing');
          wc.executeJavaScript = async () => true;
          C.close(id); await tick();
          assert(!C.has(id), 'a later close still works');
          assert.notEqual(C.openChat(), id, 'a completed close opens a fresh Chat');
        }
        const id = C.openChat(), wc = C.wcOf(id);
        let release;
        wc.executeJavaScript = () => new Promise(resolve => { release = resolve; });
        C.close(id); C.openChat(); C.close(id); release(true); await tick();
        assert(!C.has(id), 'close after reopening during the same save is honoured');
        const queued = C.openChat(), queuedWC = C.wcOf(queued);
        C.activate(web);
        queuedWC.executeJavaScript = () => new Promise(resolve => { release = resolve; });
        C.close(queued); C.close(web); release(true); await tick();
        assert(!C.has(queued), 'automatic neighbour selection must not cancel another queued close');
      } finally { C.dispose(); }
    }
    { // Collapsing a group must not focus a Chat whose successful save is meant to close it.
      for (const neighbour of ['after', 'before', 'none']) {
        const C = createManager({ ...base, spaces: mkSpaces(['home'], 'collapse-close-'), onChange() {} });
        const web = C.create({ url: 'https://group.test/' }), group = C.group([web]);
        const chat = C.openChat(), wc = C.wcOf(chat);
        const next = neighbour === 'none' ? null : C.create({ url: 'https://neighbour.test/' });
        if (neighbour === 'before') C.move(next, 0);
        C.activate(web);
        let finish;
        wc.executeJavaScript = code => code.includes('resume') ? Promise.resolve(true) : new Promise(resolve => { finish = resolve; });
        C.close(chat); C.updateGroup(group, { collapsed: true });
        assert.notEqual(C.activeId(), chat, '4: group collapse excludes a Chat with a queued close');
        if (next != null) assert.equal(C.activeId(), next, '4: choose the available neighbour');
        finish(true); await new Promise(resolve => setImmediate(resolve));
        assert(!C.has(chat), '4: automatic group selection cannot cancel the queued close');
        assert(C.has(C.activeId()), '4: even with no neighbour a visible tab remains');
        C.dispose();
      }
    }
    { // Native teardown can fail after discard or renderer destruction; the strip must still finish closing.
      let unhooked = 0, teardownFault = false;
      const C = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'close-'), onChange() {},
        onWebContents: () => () => { unhooked++; if (teardownFault) throw Error('hook already gone'); }, onFullscreenEnd: () => { throw Error('fullscreen renderer gone'); } });
      const keep = C.create({ url: 'https://keep.test/' }), sleeping = C.create({ url: 'https://sleep.test/', activate: false });
      const old = C.wcOf(sleeping), history = { entries: [{ url: 'https://sleep.test/' }], index: 0 };
      old.navigationHistory.getAllEntries = () => history.entries; old.navigationHistory.getActiveIndex = () => 0;
      assert.equal(await C.discard(sleeping), true);
      assert(C.list().tabs.find(t => t.id === sleeping).sleeping && old.isDestroyed());
      assert.deepStrictEqual(C.savedHistoryOf(sleeping), history);
      teardownFault = true;
      const dormant = C.viewOf(sleeping);
      Object.defineProperty(dormant, 'webContents', { get() { throw Error('discarded view'); } });
      assert(C.close(sleeping) && !C.has(sleeping) && C.activeId() === keep, 'a sleeping tab with no accessible renderer still closes');
      for (const fault of ['destroyed', 'remove', 'close', 'split', 'fullscreen']) {
        const id = C.create({ url: 'https://' + fault + '.test/' }), view = C.viewOf(id), wc = view.webContents;
        const gid = C.group([id], { name: fault }), remove = win.contentView.removeChildView;
        if (fault === 'destroyed') { wc.destroyed = true; wc.close = () => { throw Error('already destroyed'); }; }
        if (fault === 'remove') win.contentView.removeChildView = v => { if (v === view) throw Error('not a child'); remove.call(win.contentView, v); };
        if (fault === 'close') wc.close = () => { throw Error('native close'); };
        if (fault === 'split') { C.split(id, keep); view.setBounds = () => { throw Error('closing split view'); }; }
        if (fault === 'fullscreen') { C.setFullscreen(id); view.setBounds = () => { throw Error('closing fullscreen view'); }; }
        try { assert.equal(C.close(id), true, fault); } finally { win.contentView.removeChildView = remove; }
        assert(!C.has(id) && !C.groupOf(gid)?.tabs.includes(id) && C.activeId() === keep && C.splitOf(keep) === null && C.fullscreenId() === null, fault + ': selection, split and group repaired');
        // Even a failed native close has no tab listeners left to re-enter the model.
        assert.equal(wc.listeners('focus').length, 0); assert.equal(view.visible, false);
      }
      const broken = C.create({ url: 'https://broken.test/' }), mate = C.create({ url: 'https://mate.test/', activate: false });
      C.split(broken, mate); const brokenGroup = C.group([broken, mate]);
      const brokenWC = C.wcOf(broken), mateWC = C.wcOf(mate); brokenWC.destroyed = true; mateWC.destroyed = true;
      assert(C.close(mate) && C.activeId() === keep && C.groupOf(brokenGroup) === null, 'a dead active split partner cannot break normalization or become the next tab');
      assert(C.close(broken));
      const themes = require('./home-themes'), originalTheme = themes.of(PA).state.theme; themes.of(PA).configure({ theme: 'city' });
      const plugins = require('./plugins'), host = require('./plugin-host'), initialized = plugins.isInitialized, background = host.background;
      let pluginClosed = 0;
      const view = new FakeView(), plugin = { view, url: 'https://plugin.test/', close() { pluginClosed++; throw Error('plugin already gone'); } };
      plugins.isInitialized = () => true; host.background = () => plugin;
      let id;
      try { C.spaces.add('plugin-fixture'); C.setSpace('plugin-fixture'); id = C.homeTab(); } finally { plugins.isInitialized = initialized; host.background = background; themes.of(PA).configure({ theme: originalTheme }); }
      assert(!C.close(id) && C.has(id), 'Home cannot close even when plugin teardown would fail');
      C.setSpace('home');
      assert(unhooked >= 7, 'hook cleanup runs even when it throws');
      assert(C.close(keep) && C.has(C.activeId()), 'closing the last tab creates a home tab');
      C.dispose();
      assert.equal(pluginClosed, 1, 'window disposal contains a Home plugin teardown failure');
    }
    {
      const F = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'fresh-'), onChange() {} });
      F.create();
      const history = { entries: [{ url: 'https://fresh.example/back' }, { url: 'https://fresh.example/' }, { url: 'https://fresh.example/forward' }], index: 1 };
      const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
      const flush = () => new Promise(resolve => setImmediate(resolve));
      const lazy = (url = history.entries[1].url, h = history) => {
        const id = F.create({ url, history: h, lazy: true, activate: false }), wc = F.wcOf(id), done = deferred();
        wc.restoreWait = done.promise;
        return { id, wc, done };
      };
      const restored = lazy();
      assert.equal(restored.wc.reloads, 0, 'background lazy tabs do not refresh before activation');
      F.activate(restored.id);
      assert.equal(restored.wc.reloads, 0, 'refresh waits for history restore to resolve');
      restored.done.resolve(); await flush();
      assert.equal(restored.wc.reloads, 1, 'activation refreshes restored history exactly once');
      assert.deepStrictEqual(restored.wc.restored, history, 'refresh retains both back and forward entries');
      F.activate(restored.id); await flush();
      assert.equal(restored.wc.reloads, 1, 'showing the restored tab again does not refresh it');

      for (const action of ['refresh', 'navigate', 'input', 'destroy']) {
        const x = lazy(); F.activate(x.id);
        let ready, finished = false;
        const view = F.detach(x.id, { onRestore: promise => { ready = promise; promise.then(() => { finished = true; }); } });
        assert.equal(finished, false, 'adoption waits for restoration readiness');
        view.setVisible(true);
        if (action === 'navigate') x.wc.emit('did-start-navigation', { isMainFrame: true, url: 'https://fresh.example/new' });
        if (action === 'input') { x.wc.emit('did-navigate', {}, history.entries[1].url); x.wc.emit('input-event', {}, { type: 'mouseDown' }); }
        if (action === 'destroy') x.wc.close();
        x.done.resolve(); await flush(); await ready;
        assert.equal(x.wc.reloads, action === 'refresh' ? 1 : 0, `adopted restore preserves refresh and cancellation: ${action}`);
        assert.ok(ready && finished, 'the adopted handle receives restoration readiness');
        if (!x.wc.isDestroyed()) x.wc.close();
      }

      for (const [input, committed, visible, reloads] of [
        [{ type: 'keyDown' }, true, true, 0],
        [{ type: 'rawKeyDown', modifiers: ['meta'] }, true, true, 0],
        [{ type: 'mouseDown' }, true, true, 0],
        [{ type: 'keyDown' }, false, true, 1],
        [{ type: 'mouseDown' }, false, true, 1],
        [{ type: 'keyDown', isTrusted: false }, true, true, 1],
        [{ type: 'mouseDown', isTrusted: false }, true, true, 1],
        [{ type: 'keyDown' }, true, false, 1],
        [{ type: 'mouseMove' }, true, true, 1],
      ]) {
        const x = lazy(); F.activate(x.id);
        if (committed) x.wc.emit('did-navigate', {}, history.entries[1].url);
        if (!visible) F.activate(restored.id);
        x.wc.emit('input-event', {}, input);
        if (input.type === 'keyDown' && input.isTrusted !== false && visible) assert.ok(F.isOwnerTyping(x.id));
        x.done.resolve(); await flush();
        assert.equal(x.wc.reloads, reloads, `restore refresh after input: ${JSON.stringify({ input, committed, visible })}`);
      }

      for (const positional of [false, true]) {
        const x = lazy(); F.activate(x.id);
        if (positional) x.wc.emit('did-start-navigation', {}, history.entries[1].url, true, true);
        else x.wc.emit('did-start-navigation', { isMainFrame: true, url: history.entries[1].url, isSameDocument: true }, history.entries[1].url, false, true);
        x.done.resolve(); await flush();
        assert.equal(x.wc.reloads, 1, 'same-document startup replaceState at the restored URL keeps its refresh');
      }
      for (const existing of [false, true]) {
        const x = lazy(); F.activate(x.id);
        const settings = F.list().tabs.find(t => t.internal === 'settings')?.id;
        assert.equal(!!settings, existing);
        assert.ok(F.navigate(x.id, SETTINGS_URL));
        assert.equal(F.list().tabs.find(t => t.id === F.activeId()).internal, 'settings');
        if (existing) assert.equal(F.activeId(), settings, 'the existing Settings tab is activated');
        x.done.resolve(); await flush();
        F.activate(x.id); await flush();
        assert.equal(x.wc.reloads, 1, 'opening or activating Settings keeps the original tab refresh');
        assert.equal(x.wc.loads, 0, 'Settings never navigates the original tab');
        assert.equal(x.wc.getURL(), history.entries[1].url);
      }

      for (const action of ['navigate', 'page', 'same-url', 'in-page', 'close', 'destroy', 'replace']) {
        const x = lazy(); F.activate(x.id);
        if (action === 'navigate') F.navigate(x.id, 'https://fresh.example/new');
        if (action === 'page' || action === 'same-url') x.wc.emit('did-start-navigation', { isMainFrame: true, url: action === 'same-url' ? history.entries[1].url : 'https://fresh.example/link' });
        if (action === 'in-page') x.wc.emit('did-start-navigation', { isMainFrame: true, url: history.entries[1].url + '#next', isSameDocument: true });
        if (action === 'close') F.close(x.id);
        if (action === 'destroy') x.wc.close();
        if (action === 'replace') { F.themedSurface('restore-replacement'); await F.navigationOf(x.id); }
        x.done.resolve(); await flush();
        assert.equal(x.wc.reloads, 0, `${action} during restore cancels its refresh`);
      }
      for (const url of [HOME_URL, SETTINGS_URL, 'dot-plugin://test/__epoch_home__.html']) {
        const x = lazy(url); F.activate(x.id); x.done.resolve(); await flush();
        assert.equal(x.wc.restored, undefined, 'home, internal and plugin pages load normally');
        assert.equal(x.wc.reloads, 0, 'home, internal and plugin pages do not auto-refresh');
      }
      const plain = lazy('https://fresh.example/plain', null); F.activate(plain.id); await flush();
      assert.equal(plain.wc.reloads, 0, 'normal lazy loads are not loaded twice');
      assert.equal(plain.wc.loads, 1, 'normal lazy loads loadURL exactly once');
      const failed = lazy(); F.activate(failed.id); failed.done.reject(Error('restore failed')); await flush();
      assert.equal(failed.wc.getURL(), history.entries[1].url, 'a failed history restore falls back to loadURL');
      assert.equal(failed.wc.loads, 1, 'a failed restore loads the fallback URL once');
      assert.equal(failed.wc.reloads, 0, 'the fallback load does not auto-refresh');

      F.activate(plain.id);
      assert.ok(await F.discard(restored.id), 'a background web tab can sleep');
      const sleeping = F.wcOf(restored.id), wake = deferred(); sleeping.restoreWait = wake.promise;
      F.activate(restored.id);
      assert.equal(sleeping.reloads, 0, 'sleeping history waits for restore');
      wake.resolve(); await flush();
      assert.equal(sleeping.reloads, 1, 'waking a sleeping tab refreshes it exactly once');
      assert.deepStrictEqual(sleeping.restored, history, 'sleep and wake retain history');

      const read = lazy(); let executed = false;
      read.wc.reload = () => { read.wc.reloads++; read.wc.loading = true; };
      read.wc.executeJavaScriptInIsolatedWorld = async () => { executed = true; return 'fresh body'; };
      const result = F.pageFor(read.id).exec('document.body.innerText');
      await flush(); read.wc.emit('did-stop-loading'); await flush();
      assert.equal(executed, false, 'background reads wait for history restore');
      read.done.resolve(); await flush();
      assert.equal(read.wc.reloads, 1, 'background reads refresh restored history too');
      assert.equal(executed, false, 'background reads wait for the refresh to load');
      read.wc.loading = false; read.wc.emit('did-stop-loading');
      assert.equal(await result, 'fresh body', 'background reads resolve after the refresh');
      F.dispose();
    }

    const R = createManager({ ...base, profile: PA, spaces: mkSpaces(['home', 'work'], 'undo-'), onChange() {} });
    setCurrent(R);
    const pin = R.create({ url: 'https://pin-fixture.test/' }), a = R.create({ url: 'https://undo.example/a' }), b = R.create({ url: 'https://undo.example/b' }), c = R.create({ url: 'https://undo.example/c' }), d = R.create({ url: 'https://undo.example/d', space: 'work' });
    R.pin(pin, true); R.split(a, b, { ratio: 0.6, activate: false }); R.activate(c);
    const g = R.group([a, b], { name: 'Original', color: '#5aa9e6', collapsed: true }), other = R.group([d], { name: 'Other' });
    const history = { entries: [{ url: 'https://undo.example/back' }, { url: 'https://undo.example/a' }, { url: 'https://undo.example/forward' }], index: 1 };
    R.wcOf(a).navigationHistory.getAllEntries = () => history.entries;
    R.wcOf(a).navigationHistory.getActiveIndex = () => history.index;
    const shape = () => Object.fromEntries(Object.entries(R.listAll().spaces).map(([space, s]) => [space, { groups: s.groups,
      tabs: s.tabs.map(t => ({ url: t.url, pinned: !!t.pinned, group: t.group, split: t.split ? { with: s.tabs.find(x => x.id === t.split.with)?.url, side: t.split.side, ratio: t.split.ratio } : null })) }]));
    const before = shape(), edit = require('./tab-actions').chatTurn(PA, R, { tainted: () => false });
    await edit.call('open_tab', { url: 'about:blank' });
    await edit.call('group_tabs', { ids: [b, c], group: g, name: 'Research', color: '#c792ea' });
    await edit.call('ungroup_tabs', { ids: [a] });
    await edit.call('close_tabs', { ids: [a] });
    await edit.call('close_group', { group: other });
    assert.equal(edit.undo().ok, true);
    assert.deepStrictEqual(shape(), before, 'real model Undo restores order, split units and original group ids, names, colours and collapse');
    const restored = R.listAll().spaces.home.tabs.find(t => t.url === 'https://undo.example/a');
    assert.deepStrictEqual(R.savedHistoryOf(restored.id), history);
    R.activate(restored.id); assert.deepStrictEqual(R.wcOf(restored.id).restored, history);
    R.dispose();
    const fs = require('node:fs'), root = fs.realpathSync.native(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'epoch-file-tabs-')));
    const F = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'normal-'), onChange() {} });
    try {
      const one = path.join(root, 'one'), two = path.join(root, 'two'); fs.mkdirSync(one); fs.mkdirSync(two);
      const file = path.join(one, 'index.html'), outside = path.join(two, 'secret.json');
      fs.writeFileSync(file, '<!doctype html>'); fs.writeFileSync(outside, '{}');
      const url = pathToFileURL(file).href, other = pathToFileURL(outside).href;
      const id = F.create({ url }), restored = F.create({ url: other, lazy: true, activate: false });
      const wc = F.wcOf(id), ses = wc.session, serve = async target => { const response = await ses.fileHandler(new Request(target)); await response.arrayBuffer(); return response; };
      assert.ok(localSessions.isSession(ses) && ses !== F.wcOf(restored).session);
      assert.ok(ses.partition.startsWith('local-files-default-') && !ses.partition.startsWith('persist:'));
      assert.equal(F.viewOf(id).prefs.preload, undefined); assert.deepEqual(F.viewOf(id).prefs.additionalArguments, []);
      assert.equal((await serve(url)).status, 200); assert.equal((await serve(other)).status, 403);
      fs.symlinkSync(one, path.join(root, 'linked')); fs.symlinkSync(outside, path.join(one, 'out.json'));
      assert.equal((await serve(pathToFileURL(path.join(root, 'linked', 'index.html')).href)).status, 200, 'a linked folder (~/Dropbox) opens the page it leads to');
      assert.equal((await serve(pathToFileURL(path.join(one, 'out.json')).href)).status, 403, 'a link that leaves the granted folder is still refused');
      F.activate(restored); assert.equal(F.wcOf(restored).getURL(), other);
      wc.emit('will-navigate', { url: other, isMainFrame: true, preventDefault() { assert.fail('protocol handler enforces the root'); } });
      assert.equal((await serve(other)).status, 403, 'page navigation adds no grant');
      F.navigate(id, other); assert.equal((await serve(other)).status, 200, 'owner address-bar load adds a directory');
      wc.emit('input-event', {}, { type: 'mouseDown' });
      const before = F.list().tabs.map(t => t.id);
      assert.equal(wc.open({ url, disposition: 'foreground-tab' }).action, 'deny');
      const popup = F.list().tabs.find(t => !before.includes(t.id));
      assert.ok(popup && F.wcOf(popup.id).session !== ses, 'local popup gets its own partition');
      F.close(popup.id, { quiet: true });
      assert.equal((await serve(url)).status, 200, 'closing popup does not revoke parent grants');
      // Native history stays in its renderer; only a partition boundary replaces the view.
      let index = 1;
      const entries = [{ url }, { url: other }];
      Object.assign(wc.navigationHistory, { getAllEntries: () => entries, getActiveIndex: () => index,
        canGoBack: () => index > 0, canGoForward: () => index < entries.length - 1,
        goBack() { wc.url = entries[--index].url; }, goForward() { wc.url = entries[++index].url; } });
      F.back(id); assert.equal(F.wcOf(id), wc); assert.equal(wc.getURL(), url);
      F.forward(id); assert.equal(F.wcOf(id), wc); assert.equal(wc.getURL(), other);
      F.navigate(id, 'https://file-exit.example/'); await Promise.resolve(); await Promise.resolve();
      assert.notEqual(F.wcOf(id), wc); assert.ok(!localSessions.isSession(F.wcOf(id).session), 'web exit returns to profile session');
      F.back(id); await Promise.resolve(); await Promise.resolve();
      assert.equal(F.wcOf(id).session, ses); assert.equal(F.wcOf(id).getURL(), other);
      assert.deepEqual(F.wcOf(id).restored, { entries, index: 1 }, 'boundary Back restores the local native history');
      F.forward(id); await Promise.resolve(); await Promise.resolve();
      assert.equal(F.wcOf(id).getURL(), 'https://file-exit.example/');
      const web = F.wcOf(id), webEntries = [{ url: 'https://file-exit.example/' }, { url: 'https://abandoned.example/' }];
      Object.assign(web.navigationHistory, { getAllEntries: () => webEntries, getActiveIndex: () => 0 });
      F.navigate(id, url); await Promise.resolve(); await Promise.resolve();
      assert.equal(F.wcOf(id).session, ses, 'owner reopen returns to the confined session');
      F.back(id); await Promise.resolve(); await Promise.resolve();
      assert.deepEqual(F.wcOf(id).restored, { entries: webEntries.slice(0, 1), index: 0 }, 'opening a file discards the abandoned web forward branch');
      // §456: a jump over Home, files or other web pages keeps the whole way, and Back and Forward follow it.
      const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }, way = [url, other, 'https://file-exit.example/', url, 'https://two.example/'];
      F.forward(id); await settle(); F.navigate(id, way[4]); await settle();
      const steps = () => { const s = F.stepsOf(id); return [s.entries.map(e => e.url), s.index]; }, jump = async i => { const left = F.wcOf(id); F.goStep(id, F.stepsOf(id).entries[i]); await settle(); return left; };
      assert.deepEqual(steps(), [way, 4]);
      const asked = await jump(2); assert.deepEqual([asked.getURL(), ...steps()], ['about:blank', way, 2], 'a page left for another one is asked first');
      await jump(0); assert.deepEqual(steps(), [way, 0]); assert.deepEqual(F.wcOf(id).restored, { entries, index: 0 });
      await jump(3); assert.deepEqual(steps(), [way, 3]); F.back(id); await settle(); assert.deepEqual(steps(), [way, 2], 'Back meets what the jump passed');
      await jump(0); await jump(4); await jump(1); assert.deepEqual(steps(), [way, 1]); F.navigate(id, way[4]); await settle(); assert.deepEqual(steps(), [[url, other, way[4]], 2], 'a new page drops what lay ahead');
      F.back(id); await settle(); F.navigate(id, url); assert.equal(steps()[0].length, 3, 'not before it comes'); F.wcOf(id).emit('did-navigate', {}, url); assert.deepEqual(steps()[0], [url, other], 'and also between two files'); F.navigate(id, way[4]); await settle();
      // A page that objects and is kept loses nothing. A page a Focus session holds back asks it too, unless a link did already.
      const refuse = () => { const wc = F.wcOf(id), was = wc.loadURL; wc.loadURL = () => Promise.reject(Object.assign(Error('stay'), { code: 'ERR_ABORTED' })); return () => { wc.loadURL = was; }; };
      F.back(id); await settle(); const kept = steps(), agree = refuse();
      assert.deepEqual(kept, [[url, other, way[4]], 1]);
      for (const to of ['https://three.example/', url]) { F.navigate(id, to); await settle(); assert.deepEqual(steps(), kept, 'Forward is still there after Stay'); }
      for (const to of [other, url]) F.navigate(id, to); await settle(); assert.deepEqual(steps(), kept, 'also after two in a row');
      agree(); for (const instead of [() => F.reload(id), () => F.forward(id), () => F.goStep(id, F.stepsOf(id).entries[2])]) {
        const again = refuse(); F.navigate(id, url); instead(); again(); F.wcOf(id).emit('did-navigate', {}, other); await settle(); assert.deepEqual(steps(), kept, 'a reload or a step instead of it drops nothing');
      }
      await jump(2);
      const focus = require('./focus'), { blocks, page } = focus, held = 'https://held.example/', shows = () => F.wcOf(id).getURL().startsWith(focus.PAGE);
      try {
        let on = true; focus.blocks = (_P, u) => on && u.startsWith(held); focus.page = (P, u) => (focus.blocks(P, u) ? focus.PAGE + '?until=1' : null);
        let wc = F.wcOf(id); const stay = refuse(), here = steps(); F.navigate(id, held); await settle();
        assert.ok(F.wcOf(id) === wc); assert.deepEqual(steps(), here, 'the page may keep the tab'); stay();
        F.navigate(id, held); assert.equal(wc.getURL(), 'about:blank', 'it is asked first'); await F.navigationOf(id); assert.ok(shows() && wc.destroyed);
        on = false; const next = F.create({ url: held }); on = true; wc = F.wcOf(next); F.navigate(next, held); assert.ok(wc.destroyed && wc.getURL() === held, 'a page the session ends is not asked'); F.close(next, { quiet: true });
        const link = F.create({ url: way[4] }); wc = F.wcOf(link); wc.emit('will-navigate', { url: held, isMainFrame: true, preventDefault() {} }); assert.ok(wc.destroyed && wc.getURL() === way[4], 'nor one that answered for the link'); F.close(link, { quiet: true });
      } finally { Object.assign(focus, { blocks, page }); }
      // will-frame-navigate runs first in Electron; it must let the warning's token/gesture handler see its action.
      const safe = require('./safe-browsing'), warning = new URL(safe.WARNING), token = 'a'.repeat(32);
      for (const [key, value] of Object.entries({ host: 'bad.test', url: 'https://bad.test/', back: 'https://safe.test/', token })) warning.searchParams.set(key, value);
      const warningId = F.create({ url: warning.href }), warningWC = F.wcOf(warningId);
      safe.watch(null, warningWC); warningWC.emit('did-navigate', {}, warning.href);
      const action = safe.WARNING + '?action=back&token=' + token;
      const follow = initiator => {
        let prevented = false;
        const e = { url: action, isMainFrame: true, initiator, preventDefault() { prevented = true; } };
        warningWC.emit('will-frame-navigate', e);
        if (!prevented) warningWC.emit('will-navigate', e);
        return prevented;
      };
      assert.ok(follow({ url: warning.href })); assert.equal(warningWC.getURL(), warning.href, 'no synthetic bypass');
      warningWC.emit('input-event', {}, { type: 'keyDown' });
      assert.ok(follow({ url: 'https://web.test/' })); assert.equal(warningWC.getURL(), warning.href, 'a web frame cannot choose a warning action');
      assert.ok(follow({ url: warning.href })); assert.equal(warningWC.getURL(), 'https://safe.test/', 'owner Back reaches the token/gesture handler');
      F.close(warningId, { quiet: true });
      F.close(id, { quiet: true }); assert.equal((await serve(url)).status, 403, 'closed tab revokes roots');
      const privateFiles = localSessions.create({ id: 'incognito-test', incognito: true });
      assert.ok(privateFiles.session.partition.startsWith('local-files-incognito-test-')); privateFiles.close();
    } finally { F.dispose(); fs.rmSync(root, { recursive: true, force: true }); }
    {
      const T = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'dotted-'), onChange() {} });
      const id = T.create({ homeDefault: false });
      const home = T.wcOf(id);
      assert.equal(T.themedSurface('fixture-dashboard'), id); await T.navigationOf(id);
      assert.equal(T.activeId(), id); assert.equal(T.dashboardIdOf(T.wcOf(id)), 'fixture-dashboard');
      assert.equal(T.viewOf(id).prefs.preload, P.PRELOAD_DASHBOARD);
      assert.notEqual(T.wcOf(id), home, 'the dashboard gets a fresh trusted renderer at the same tab id');
      T.themedSurface(); await T.navigationOf(id);
      assert.equal(T.activeId(), id); assert.equal(T.viewOf(id).prefs.preload, undefined);
      T.wcOf(id).executeJavaScript = () => new Promise(() => {});
      T.navigate(id, 'https://dotted-exit.test/');
      assert.equal(T.wcOf(T.activeId()).getURL(), 'https://dotted-exit.test/', 'navigation from Home starts without waiting for renderer work');
      assert.notEqual(T.activeId(), id); assert(isHomeUrl(T.wcOf(id).getURL()), 'Home keeps its own surface');
      assert.equal(T.viewOf(id).prefs.preload, undefined);
      T.dispose();
    }
    {
      const T = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'dotted-race-'), onChange() {} });
      try {
        const id = T.create({ url: 'https://dotted-source.test/' });
        let resolveGeometry;
        T.themedSurface('stale-dashboard', new Promise(resolve => { resolveGeometry = resolve; }));
        const stale = T.navigationOf(id), wc = T.wcOf(id), loads = wc.loads;
        T.navigate(id, 'https://newer-owner-navigation.test/');
        resolveGeometry([]); await stale;
        assert.equal(T.wcOf(id), wc, 'stale geometry must not replace the newer renderer');
        assert.equal(wc.loads, loads + 1, 'stale geometry must not even start unloading the newer page');
        assert.equal(wc.getURL(), 'https://newer-owner-navigation.test/');
        // Supersession during beforeunload must also prevent replacement, even if blank eventually commits.
        let finishUnload;
        const loadURL = wc.loadURL;
        wc.loadURL = url => url === 'about:blank' ? new Promise(resolve => { finishUnload = () => { wc.url = url; resolve(); }; }) : loadURL(url);
        T.themedSurface('stale-unload'); const unloading = T.navigationOf(id); await Promise.resolve();
        T.navigate(id, 'https://newest-owner-navigation.test/'); finishUnload(); await unloading;
        assert.equal(T.wcOf(id), wc, 'superseded unload must not install the old dashboard');
      } finally { T.dispose(); }
    }
    {
      const T = createManager({ ...base, profile: PA, spaces: mkSpaces(['home'], 'dashboard-history-'), onChange() {} });
      try {
        const id = T.create({ homeDefault: false });
        T.themedSurface('dashboard-a'); await T.navigationOf(id);
        T.navigate(id, 'https://dashboard-history.test/');
        T.themedSurface(); await T.navigationOf(id); T.activate(id);
        T.themedSurface('dashboard-b'); await T.navigationOf(id);
        for (let i = 0; i < 2; i++) { T.back(id); await new Promise(resolve => setImmediate(resolve)); }
        assert.equal(T.dashboardIdOf(T.wcOf(id)), 'dashboard-a', 'boundary Back restores the historical dashboard identity');
        for (let i = 0; i < 2; i++) { T.forward(id); await new Promise(resolve => setImmediate(resolve)); }
        assert.equal(T.dashboardIdOf(T.wcOf(id)), 'dashboard-b', 'boundary Forward restores the newer dashboard identity');
      } finally { T.dispose(); }
    }
    {
      const Home = require('./home-themes'), D = require('./dashboards'), profiles = require('./profiles'), fs = require('node:fs');
      const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'epoch-dashboard-lifetime-'));
      const profile = { id: 'dashboard-lifetime-fixture', name: 'Fixture', dir };
      const testWin = { ...win, isVisible: () => true, isMinimized: () => false, isDestroyed: () => false };
      const W = { win: testWin }, windowOf = profiles.windowOf;
      const T = W.tabs = createManager({ ...base, win: testWin, profile, spaces: mkSpaces(['home'], 'dashboard-lifetime-'), onChange() {}, onDashboardDefault: id => { W.dashboardId = id; } });
      profiles.windowOf = () => W;
      try {
        const first = D.of(profile).create('First fixture'), second = D.of(profile).create('Second fixture');
        const home = T.create({ homeDefault: false }), source = T.wcOf(home);
        let geometry;
        source.executeJavaScript = code => code.includes('?.rects') ? new Promise(resolve => { geometry = resolve; }) : Promise.resolve();
        const opened = D.open(profile, first.id); let dashboard = T.wcOf(opened.tabId);
        assert.equal(opened.tabId, home, 'the first dashboard keeps the Home tab id');
        assert.notEqual(dashboard, source, 'the destination renderer exists before open returns, even with pending geometry');
        assert.equal(T.viewOf(home).prefs.preload, P.PRELOAD_DASHBOARD);
        assert.equal(T.viewOf(home).prefs.nodeIntegrationInSubFrames, undefined, 'replaced dashboards use internal preferences, without web subframe preloads');
        assert.equal(D.open(profile, second.id).tabId, home);
        assert.equal(T.wcOf(home), dashboard, 'switching dashboards keeps their renderer');
        assert.equal(T.dashboardIdOf(dashboard), second.id);
        const returned = D.home(profile);
        assert.equal(returned.tabId, home); assert.equal(T.list().tabs.length, 1, 'Home returns at its fixed id without another tab');
        assert.equal(D.open(profile, first.id).tabId, home); dashboard = T.wcOf(home);
        const sourceWeb = T.create({ url: 'https://home-return.test/' });
        assert.equal(D.home(profile).tabId, home); await T.navigationOf(home);
        assert(isHomeUrl(T.wcOf(home).getURL()), 'a Home request from a website replaces the inactive fixed dashboard');
        assert.equal(T.wcOf(sourceWeb).getURL(), 'https://home-return.test/');
        D.open(profile, first.id); dashboard = T.wcOf(home); T.close(sourceWeb);
        const web = T.create({ url: 'https://download-fixture.test/' }), webContents = T.wcOf(web);
        const partner = T.create({ url: 'https://split-partner.test/' });
        T.split(partner, web, { ratio: .4, focus: 'right' });
        D.open(profile, second.id);
        assert.equal(T.wcOf(web), webContents, 'dashboard opening keeps the web/download tab addressable');
        assert.equal(webContents.isDestroyed(), false); assert.equal(T.splitOf(web).ratio, .4, 'opening a dashboard keeps both split sides');
        const settings = T.openSettings(), settingsContents = T.wcOf(settings);
        D.open(profile, first.id);
        assert.equal(T.wcOf(settings), settingsContents, 'Sources Settings keeps its trusted renderer for account removal');
        assert.equal(T.wcOf(home), dashboard);
        const warning = require('./safe-browsing').WARNING + '?token=' + 'a'.repeat(32);
        webContents.restored = { entries: [{ url: 'https://safe-fixture.test/' }, { url: warning }, { url: 'https://continued-fixture.test/' }], index: 2 };
        T.activate(web); D.open(profile, second.id);
        assert.equal(T.wcOf(web), webContents); assert.equal(webContents.navigationHistory.getAllEntries()[1].url, warning, 'dashboard visits keep consumed warning entries in the original native history');
        // Reusing the dashboard transfers Home's pending geometry; hiding must cancel it permanently.
        let visible = true, releaseRects; const plays = [];
        testWin.isVisible = () => visible;
        dashboard.executeJavaScript = code => { if (code.includes('?.play')) plays.push(code); return Promise.resolve(); };
        dashboard.emit('did-finish-load');
        T.activate(returned.tabId);
        T.wcOf(returned.tabId).executeJavaScript = code => code.includes('?.rects') ? new Promise(resolve => { releaseRects = resolve; }) : Promise.resolve();
        assert.equal(D.open(profile, first.id).tabId, home);
        visible = false; Home.sync(profile); visible = true; Home.sync(profile);
        releaseRects([]); await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(plays, [], 'restoring visibility cannot revive transferred dashboard geometry');
        const origin = T.presentationRequest(home), beforeMove = origin.id; origin.move(web);
        assert(origin.id > beforeMove, 'the destination presentation follows its old host cancellation epoch');
        T.presentationRequest(web);
        assert.equal(origin.valid, false, 'a transferred presentation is superseded at its destination');
        geometry([]); await new Promise(resolve => setImmediate(resolve));
      } finally { T.dispose(); profiles.windowOf = windowOf; D.of.drop(profile.id); Home.of.drop(profile.id); fs.rmSync(dir, { recursive: true, force: true }); }
    }
    {
      const Home = require('./home-themes'), D = require('./dashboards'), profiles = require('./profiles'), fs = require('node:fs');
      const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'epoch-presentation-'));
      const profile = { id: 'presentation-fixture', name: 'Fixture', dir };
      const testWin = { ...win, isVisible: () => true, isMinimized: () => false, isDestroyed: () => false };
      const T = createManager({ ...base, win: testWin, profile, spaces: mkSpaces(['home'], 'dotted-presentation-'), onChange() {} });
      const windowOf = profiles.windowOf;
      profiles.windowOf = () => ({ win: testWin, tabs: T });
      try {
        Home.of(profile).configure({ pinned: 'kinetic' });
        const id = T.create({ homeDefault: false }), source = T.wcOf(id);
        let resolveGeometry;
        source.executeJavaScript = code => code.includes('?.rects') ? new Promise(resolve => { resolveGeometry = resolve; }) : Promise.resolve();
        const dashboard = D.of(profile).create('Stale presentation fixture');
        D.open(profile, dashboard.id); const stale = T.navigationOf(id);
        T.navigate(id, 'https://newer-renderer.test/');
        T.navigate(id, HOME_URL); await T.navigationOf(id);
        const plays = [], current = T.wcOf(id);
        current.executeJavaScript = code => { if (code.includes('?.play')) plays.push(JSON.parse(code.slice(code.indexOf('(...') + 4, -1))[0]); return Promise.resolve(); };
        current.emit('did-finish-load');
        await new Promise(resolve => setImmediate(resolve)); plays.length = 0;
        resolveGeometry([]); await stale; await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(plays, [], 'superseded dashboard geometry cannot play against the newer Home');
        for (const foreground of [true, false]) {
          T.spaces.add('arrival-' + foreground);
          const arrival = T.create({ space: 'arrival-' + foreground, homeDefault: false, activate: foreground }), page = T.wcOf(arrival), moments = [];
          page.executeJavaScript = code => { if (code.includes('?.play')) moments.push(JSON.parse(code.slice(code.indexOf('(...') + 4, -1))[0]); return Promise.resolve(); };
          if (!foreground) T.activate(arrival);
          page.emit('did-finish-load'); await new Promise(resolve => setImmediate(resolve));
          assert.deepEqual(moments, foreground ? ['launch'] : [], 'only foreground creation preserves arrival eligibility before load');
        }
        T.activate(id); D.open(profile, dashboard.id); await T.navigationOf(T.activeId());
        const destination = T.wcOf(T.activeId()), moments = [];
        destination.executeJavaScript = code => { if (code.includes('?.play')) moments.push(JSON.parse(code.slice(code.indexOf('(...') + 4, -1))[0]); return Promise.resolve(); };
        destination.emit('did-finish-load'); await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(moments, ['open'], 'a current dashboard request keeps its origin through replacement and readiness');
        T.navigate(T.activeId(), 'https://leaving-dashboard.test/'); await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(moments, ['open'], 'leaving the fixed dashboard creates a web tab and keeps its renderer');
        T.navigate(T.activeId(), 'https://newer-page.test/');
        assert.equal(destination.isDestroyed(), false, 'new web navigation leaves the fixed Home dashboard intact');
      } finally { T.dispose(); profiles.windowOf = windowOf; D.of.drop(profile.id); Home.of.drop(profile.id); fs.rmSync(dir, { recursive: true, force: true }); }
    }
    {
      const V = createManager({ ...base, spaces: mkSpaces(['home', 'work'], 'vol-'), onChange() {} });
      try {
        const a = V.create({ url: 'https://music.test/', space: 'home' });
        const b = V.create({ url: 'https://work.test/', space: 'work', activate: false });
        assert.equal(V.setVolume(a, 0.3), true);
        assert.equal(volumeOf(V.wcOf(a)), 0.3);
        V.activate(b);
        assert.equal(volumeOf(V.wcOf(a)), 0.3, 'per-tab volume persists in background spaces');
      } finally { V.dispose(); }
    }
    {
      const disposed = [];
      const D = createManager({ ...base, spaces: mkSpaces(['home'], 'disp-'), onChange() {}, onWebContents: id => () => disposed.push(id) });
      const a = D.create({ url: 'https://a.test/' }), b = D.create({ url: 'https://b.test/', activate: false });
      const open = D.list().tabs.map(t => t.id).sort((x, y) => x - y);
      D.dispose();
      assert.deepEqual(disposed.sort((x, y) => x - y), open, 'dispose runs onWebContents cleanup for every open tab');
      assert.ok(open.includes(a) && open.includes(b));
    }
    { // §457: a page behind asks in front; once it may go the owner is back where they were, and it is not one they type in
      const M = createManager({ ...base, spaces: mkSpaces(['home', 'work'], 'leave-'), onChange() {} }), own = leavePage.ask, asked = []; let leave = false;
      const form = M.create({ url: 'https://form.test/', space: 'work' }), wc = M.wcOf(form); wc.mainFrame = { framesInSubtree: [{ executeJavaScript: async () => true }] };
      wc.emit('input-event', {}, { type: 'keyDown' }); assert.ok(M.isOwnerTyping(form));
      const front = M.create({ url: 'https://front.test/', space: 'home' }); assert.equal(M.activeId(), front);
      leavePage.ask = (_win, host) => { asked.push([host, M.activeId()]); return leave; };
      try {
        assert.equal(await M.leavePages([form, front]), false); assert.equal(M.activeId(), form, 'Stay: on the page that asked');
        M.activate(front); leave = true; assert.equal(await M.leavePages([form, front]), true);
        assert.deepEqual([M.activeId(), M.isOwnerTyping(form), M.mayLeavePages([form])], [front, false, false]); assert.deepEqual(asked, [['form.test', form], ['form.test', form]]);
        const other = M.create({ url: 'https://other.test/', space: 'home' }); M.activate(front); wc.emit('input-event', {}, { type: 'keyDown' });
        leavePage.ask = () => { queueMicrotask(() => M.activate(other)); return true; };
        assert.equal(await M.leavePages([form]), true); assert.equal(M.activeId(), other, 'the owner went on to another tab: they stay there');
        const use = w => w.emit('input-event', {}, { type: 'keyDown' }), frame = wc.mainFrame.framesInSubtree[0]; leavePage.ask = () => true; use(wc); M.activate(front);
        frame.executeJavaScript = async () => { M.activate(other); return true; };
        assert.equal(await M.leavePages([form]), true); assert.equal(M.activeId(), other, 'they had gone there before it came forward: back there'); frame.executeJavaScript = async () => true;
        // asking leaves no trace, and a page used while another was asked is asked again
        const plain = M.create({ url: 'https://plain.test/', space: 'work' }), late = M.create({ url: 'https://late.test/', space: 'work' }), lateWc = M.wcOf(late); lateWc.mainFrame = wc.mainFrame; use(lateWc); use(wc);
        M.activate(plain); M.activate(front); const gid = M.group([form], { name: 'Forms' }); M.updateGroup(gid, { collapsed: true });
        M.restoreActivity([form, late].map(id => ({ id, lastUsedAt: 5, lastActiveAt: 5 })));
        const trace = () => [M.listAll().spaces.work.activeId, M.groupOf(gid).collapsed, ...[form, late].flatMap(id => [M.resourceTabs().find(t => t.id === id).lastUsedAt, M.listAll().spaces.work.tabs.find(t => t.id === id).lastActiveAt])];
        assert.deepEqual(trace(), [plain, true, 5, 5, 5, 5]); asked.length = 0;
        leavePage.ask = (_win, host) => { asked.push(host); if (asked.length === 2) use(wc); return true; };
        assert.equal(await M.leavePages([form, late]), true); assert.deepEqual([asked, M.activeId(), M.mayLeavePages()], [['form.test', 'late.test', 'form.test'], front, false]);
        assert.deepEqual(trace(), [plain, true, 5, 5, 5, 5], 'chat closes tabs left alone for days only while nothing about them changed');
      } finally { leavePage.ask = own; M.dispose(); }
    }
    delete require.cache[require.resolve('electron')];
    console.log('tabs self-check ok');
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
