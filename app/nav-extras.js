// Find in page, per-site zoom, page context menu, devtools, reopen closed tab. Main process.
// OWNER: NAV builder. Contract: ARCHITECTURE.md 14.3. File: <userData>/zoom.json. Electron is required inside functions.
const path = require('node:path');
const store = require('./store');
const tabs = require('./tabs');

const FACTORS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const MAX_HOSTS = 1000;
const MAX_CLOSED = 25;
const DIRS = new Set(['in', 'out', 'reset']);
const BAD = { ok: false, error: 'bad-input' };
const NO_TAB = { ok: false, error: 'no-tab' };

let ctx = null;
let zoomFile = null;
const hosts = new Map();        // host -> zoom factor (never 1); Map order = oldest change first
const closed = [];              // {url, space} of closed tabs, newest last
const findHooked = new WeakSet(); // WebContents that already report found-in-page
let findWc = null;              // the WebContents the current search runs in

/** Lower-case hostname of an http(s) URL, else ''. */
function hostOf(url) {
  try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase() : ''; } catch { return ''; }
}

/** Next zoom factor from f. Electron reports factors through zoom levels, so compare with a little slack. */
function step(f, dir) {
  if (dir === 'reset') return 1;
  return dir === 'in' ? FACTORS.find(x => x > f + 1e-3) ?? FACTORS[FACTORS.length - 1]
    : [...FACTORS].reverse().find(x => x < f - 1e-3) ?? FACTORS[0];
}

function loadZoom(file) {
  zoomFile = file;
  hosts.clear();
  const data = store.readJson(file);
  const h = data && data.v === 1 && data.hosts && typeof data.hosts === 'object' && !Array.isArray(data.hosts) ? data.hosts : {};
  for (const [host, f] of Object.entries(h)) {
    if (hosts.size < MAX_HOSTS && /^[a-z0-9._\-[\]:]{1,255}$/.test(host) && f !== 1 && FACTORS.includes(f)) hosts.set(host, f);
  }
}

function saveZoom() {
  if (!zoomFile) return;
  try { store.writePrivate(zoomFile, JSON.stringify({ v: 1, hosts: Object.fromEntries(hosts) })); }
  catch (e) { process.stderr.write(`zoom not saved: ${e.code || 'error'}\n`); }
}

/** Remember f for host (1 forgets it). @returns {boolean} changed */
function remember(host, f) {
  if (!host || (hosts.get(host) ?? 1) === f) return false;
  hosts.delete(host); // re-insert: the oldest change is dropped first
  if (f !== 1) hosts.set(host, f);
  while (hosts.size > MAX_HOSTS) hosts.delete(hosts.keys().next().value);
  return true;
}

/** Zoom one tab in, out or back to 100 %, and remember it for the page's host. @returns {number|null} percent */
function zoomTab(id, dir) {
  const wc = tabs.wcOf(id);
  if (!wc) return null;
  const f = step(wc.getZoomFactor(), dir);
  wc.setZoomFactor(f);
  if (remember(hostOf(wc.getURL()), f)) saveZoom();
  tabs.refresh();
  return Math.round(f * 100);
}

function startFind(id, text, { forward = true, findNext = false } = {}) {
  const wc = tabs.wcOf(id);
  if (!wc) return null;
  if (!findHooked.has(wc)) {
    findHooked.add(wc);
    wc.on('found-in-page', (_e, r) => {
      if (ctx) ctx.send('find:result', { tabId: id, matches: r.matches, active: r.activeMatchOrdinal, final: r.finalUpdate });
    });
  }
  if (findWc && findWc !== wc && !findWc.isDestroyed()) findWc.stopFindInPage('clearSelection');
  findWc = wc;
  // Electron's findNext means "start a new session": the opposite of the contract's findNext ("go to the next match")
  return wc.findInPage(text, { forward, findNext: !findNext });
}

/** IPC (shell): find:start, find:stop, zoom:set. Loads zoom.json. */
function register(c) {
  ctx = c;
  loadZoom(path.join(c.userData, 'zoom.json'));
  c.handle('find:start', ({ text, forward, findNext }) => {
    const t = typeof text === 'string' ? text.trim() : '';
    if (!t || t.length > 200 || ![forward, findNext].every(v => v === undefined || typeof v === 'boolean')) return BAD;
    const requestId = startFind(tabs.activeId(), t, { forward: forward !== false, findNext: findNext === true });
    return requestId == null ? NO_TAB : { ok: true, requestId };
  });
  c.handle('find:stop', () => {
    if (findWc && !findWc.isDestroyed()) findWc.stopFindInPage('keepSelection');
    findWc = null;
    return { ok: true };
  });
  c.handle('zoom:set', ({ dir }) => {
    if (!DIRS.has(dir)) return BAD;
    const zoom = zoomTab(tabs.activeId(), dir);
    return zoom == null ? NO_TAB : { ok: true, zoom };
  });
}

/**
 * tabs.js hook after a main-frame navigation: the stored zoom for the URL's host, else 100 %. Web pages only: every
 * local page (home, error pages) shares one Chromium zoom level, so setting it here would undo a zoomed home tab.
 */
function onNavigated(tabId, url) {
  const wc = tabs.wcOf(tabId);
  if (!wc || !/^https?:/i.test(url)) return;
  const f = hosts.get(hostOf(url)) || 1;
  if (Math.abs(wc.getZoomFactor() - f) > 1e-3) wc.setZoomFactor(f);
}

/** Opens devtools detached (never docked into the tab view), then inspects the point. */
function inspect(wc, x, y) {
  if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' });
  wc.inspectElement(x, y);
}

/** The page menu's template, only the items that apply (14.3 order). It never navigates the current tab. */
function contextMenuItems(tabId, p) {
  const live = fn => () => { const wc = tabs.wcOf(tabId); if (wc) fn(wc); }; // the tab may close while the menu is open
  const http = u => typeof u === 'string' && /^https?:\/\//i.test(u);
  const link = [], edit = [];
  if (http(p.linkURL) && tabs.isAllowedUrl(p.linkURL)) {
    link.push({ label: 'Open Link in New Tab', click: () => tabs.create({ url: p.linkURL, activate: false, space: tabs.spaceOf(tabId) }) });
  }
  if (p.linkURL) link.push({ label: 'Copy Link', click: () => require('electron').clipboard.writeText(p.linkURL) });
  if (p.mediaType === 'image' && (http(p.srcURL) || /^data:image\//i.test(p.srcURL || ''))) {
    edit.push({ label: 'Save Image', click: live(wc => wc.downloadURL(p.srcURL)) }); // goes through the download prompt
  }
  const flags = p.editFlags || {};
  if (flags.canCopy) edit.push({ label: 'Copy', click: live(wc => wc.copy()) });
  if (p.isEditable && flags.canPaste) edit.push({ label: 'Paste', click: live(wc => wc.paste()) });
  const inspectItem = [{ label: 'Inspect Element', click: live(wc => inspect(wc, p.x, p.y)) }];
  return [link, edit, inspectItem].filter(g => g.length).flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g));
}

/** tabs.js hook: right-click in a page. */
function onContextMenu(tabId, params) {
  if (!ctx || !tabs.wcOf(tabId)) return;
  const { Menu } = require('electron');
  const win = ctx.win();
  Menu.buildFromTemplate(contextMenuItems(tabId, params || {})).popup({ ...(win ? { window: win } : {}), ...(params && params.frame ? { frame: params.frame } : {}) });
}

/** tabs.js hook before a tab closes: remember it for reopen (last 25, memory only). */
function onClosed({ url, space } = {}) {
  if (typeof url !== 'string' || !url) return;
  closed.push({ url, space });
  if (closed.length > MAX_CLOSED) closed.shift();
}

/** ⌘⇧T: reopen the most recently closed tab in its space (which becomes the current one). @returns {number|null} new tab id */
function reopen() {
  while (closed.length) {
    const c = closed.pop(), n = tabs.normalizeInput(c.url);
    if (n.ok) return tabs.create({ url: n.url, space: c.space });
  }
  return null;
}

/** ⌘+ ⌘- ⌘0 on the active tab. @param {'in'|'out'|'reset'} dir */
function zoom(dir) { if (DIRS.has(dir)) zoomTab(tabs.activeId(), dir); }

/** ⌘⌥I: toggle detached devtools on the active tab (tabs only, never the shell view). */
function devtools() {
  const wc = tabs.wcOf(tabs.activeId());
  if (!wc) return;
  if (wc.isDevToolsOpened()) wc.closeDevTools();
  else wc.openDevTools({ mode: 'detach' });
}

/** pass 4.5 shim (architect, ARCHITECTURE.md 17.2): this store for profile P. One profile today, so the module itself;
 * PROFILES-STORES makes it a per-profile instance (profiles.scoped) with the same method names. */
function of(_P) { return module.exports; }

module.exports = { of, register, onNavigated, onContextMenu, onClosed, reopen, zoom, devtools, contextMenuItems };
