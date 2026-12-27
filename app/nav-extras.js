// Find in page, per-site zoom, page context menu, devtools, reopen closed tab. Main process.
// Area: tabs-navigation. Contract: ARCHITECTURE.md 14.3; per profile since 17.9. File: <profile>/zoom.json.
// Electron is required inside functions.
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
const findHooked = new WeakSet(); // WebContents that already report found-in-page
const pc = P => (ctx && P && typeof ctx.forProfile === 'function' ? ctx.forProfile(P) : ctx);
const T = P => tabs.of(P); // the profile's window's tab manager (null while it has none)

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

/**
 * One profile's zoom levels (<c.userData>/zoom.json), reopen stack and find state (17.9). c = the profile-bound context.
 */
function create(c) {
  const zoomFile = c.userData ? path.join(c.userData, 'zoom.json') : null;
  const hosts = new Map(); // host -> zoom factor (never 1); Map order = oldest change first
  const closed = [];       // {url, space} of closed tabs, newest last
  let lifetime = { cleared: false };
  function clearClosed() {
    // A pending Chat Undo can outlive an entry evicted from this stack.
    // Invalidate all pre-clear tokens without retaining those old batches.
    lifetime.cleared = true;
    lifetime = { cleared: false };
    closed.length = 0;
    require('./resume').recentChanged(c.profile);
  }
  let findWc = null;       // the WebContents the current search runs in
  const data = zoomFile ? store.readJson(zoomFile) : null;
  const h = data && data.v === 1 && data.hosts && typeof data.hosts === 'object' && !Array.isArray(data.hosts) ? data.hosts : {};
  for (const [host, f] of Object.entries(h)) {
    if (hosts.size < MAX_HOSTS && /^[a-z0-9._\-[\]:]{1,255}$/.test(host) && f !== 1 && FACTORS.includes(f)) hosts.set(host, f);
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
  return { hosts, closed, clearClosed, get lifetime() { return lifetime; }, remember, saveZoom,
    get findWc() { return findWc; }, set findWc(w) { findWc = w; }, dispose: clearClosed };
}
const of = require('./profiles').scoped(create);

/** Zoom one of P's tabs in, out or back to 100 %, and remember it for the page's host. @returns {number|null} percent */
function zoomTab(P, id, dir, m = T(P)) {
  const wc = m && m.wcOf(id);
  if (!wc) return null;
  if (require('./internal-pages').pageOf(wc.getURL()) === 'pages/draw.html') { wc.send('draw:zoom', dir); return null; } // 161: on the canvas the zoom keys zoom the drawing, not the page
  const f = step(wc.getZoomFactor(), dir), z = of(P);
  wc.setZoomFactor(f);
  if (z.remember(hostOf(wc.getURL()), f)) z.saveZoom();
  m.refresh();
  return Math.round(f * 100);
}

function startFind(P, id, text, { forward = true, findNext = false } = {}) {
  const m = T(P), wc = m && m.wcOf(id), z = of(P);
  if (!wc) return null;
  if (!findHooked.has(wc)) {
    findHooked.add(wc);
    wc.on('found-in-page', (_e, r) => {
      const c = pc(P);
      if (c) c.send('find:result', { tabId: id, matches: r.matches, active: r.activeMatchOrdinal, final: r.finalUpdate });
    });
  }
  if (z.findWc && z.findWc !== wc && !z.findWc.isDestroyed()) z.findWc.stopFindInPage('clearSelection');
  z.findWc = wc;
  // Electron's findNext means "start a new session": the opposite of the contract's findNext ("go to the next match")
  return wc.findInPage(text, { forward, findNext: !findNext });
}

/** IPC (shell): find:start, find:stop, zoom:set, each on the sender's window's active tab. */
function register(c) {
  ctx = c;
  c.handle('find:start', ({ text, forward, findNext }, { profile }) => {
    const t = typeof text === 'string' ? text.trim() : '';
    if (!t || t.length > 200 || ![forward, findNext].every(v => v === undefined || typeof v === 'boolean')) return BAD;
    const m = T(profile);
    const requestId = m ? startFind(profile, m.activeId(), t, { forward: forward !== false, findNext: findNext === true }) : null;
    return requestId == null ? NO_TAB : { ok: true, requestId };
  });
  c.handle('find:stop', (_p, { profile }) => {
    const z = of(profile);
    if (z.findWc && !z.findWc.isDestroyed()) z.findWc.stopFindInPage('clearSelection');
    z.findWc = null;
    return { ok: true };
  });
  c.handle('zoom:set', ({ dir }, { profile }) => {
    if (!DIRS.has(dir)) return BAD;
    const m = T(profile), zoom = m ? zoomTab(profile, m.activeId(), dir) : null;
    return zoom == null ? NO_TAB : { ok: true, zoom };
  });
}

/**
 * tabs.js hook after a main-frame navigation: the stored zoom (P's) for the URL's host, else 100 %. Web pages only: every
 * local page (home, error pages) shares one Chromium zoom level, so setting it here would undo a zoomed home tab.
 */
function onNavigated(tabId, url, P) {
  const m = tabs.managerOf(tabId) || T(P), wc = m && m.wcOf(tabId);
  if (!wc || !/^https?:/i.test(url)) return;
  const f = of(P).hosts.get(hostOf(url)) || 1;
  if (Math.abs(wc.getZoomFactor() - f) > 1e-3) wc.setZoomFactor(f);
}

/** Opens devtools detached (never docked into the tab view), then inspects the point. */
function inspect(wc, x, y) {
  if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' });
  wc.inspectElement(x, y);
}

/** The page menu's template, only the items that apply (14.3 order). It never navigates the current tab. */
function contextMenuItems(tabId, p, P, hit = null) {
  const m = () => tabs.managerOf(tabId) || T(P);
  const live = fn => () => { const x = m(), wc = x && x.wcOf(tabId); if (wc) fn(wc); }; // the tab may close while the menu is open
  const http = u => typeof u === 'string' && /^https?:\/\//i.test(u);
  const link = [], edit = [];
  if (http(p.linkURL) && tabs.isAllowedUrl(p.linkURL)) {
    link.push({ label: 'Open link in new tab', click: () => { const x = m(); if (x?.has(tabId)) require('./navigation').openLink(x, p.linkURL, { activate: false, space: x.spaceOf(tabId) }).catch(() => {}); } });
  }
  if (http(p.linkURL) && require('./pages/link-rules').webUrl(p.linkURL)) link.push({ label: 'Peek link', click: () => { const x = m(); if (x?.has(tabId)) require('./navigation').peekLink(x, p.linkURL, x.spaceOf(tabId)); } });
  if (p.linkURL) link.push({ label: 'Copy link', click: async () => { try { await require('electron').clipboard.writeText(p.linkURL); } catch {} } }); // a menu click has no result to report
  const extra = (mod, fallback) => { try { return require(mod).menuItems(tabId, p, P, m()) || fallback; } catch { return fallback; } };
  link.push(...extra('./ai-marked', []));
  if (p.mediaType === 'image' && (http(p.srcURL) || /^data:image\//i.test(p.srcURL || ''))) {
    edit.push({ label: 'Save image', click: live(wc => wc.downloadURL(p.srcURL)) }); // goes through the download prompt
  }
  const flags = p.editFlags || {};
  if (flags.canCopy) edit.push({ label: 'Copy', click: live(wc => wc.copy()) });
  if (p.isEditable && flags.canPaste) edit.push({ label: 'Paste', click: live(wc => wc.paste()) });
  const inspectItem = [{ label: 'Inspect element', click: live(wc => inspect(wc, p.x, p.y)) }];
  // pass D1 (25.2): spelling and print entries (print.js) and picture in picture on a video (pip.js); a failure adds nothing
  const pr = extra('./print', {}), pip = extra('./pip', []), codes = extra('./twofactor', []), write = extra('./write-ai', []); // 70: Rewrite with AI
  const image = extra('./image-actions', []), at = edit.findIndex(i => i.label === 'Save image') + 1; // wave 5: image tools sit with Save image
  let marks = []; try { marks = require('./highlights').menuItems(tabId, p, P, m(), hit); } catch {} // §179: with Copy, on selected text
  edit.splice(edit.findIndex(i => i.label === 'Copy') + 1, 0, ...marks);
  edit.splice(at, 0, ...image);
  const groups = [Array.isArray(pr.top) ? pr.top : [], link, [...edit, ...codes, ...extra('./docs-capture', []), ...extra('./source-local', []), ...extra('./read-aloud', []), ...(Array.isArray(write) ? write : []), ...(Array.isArray(pip) ? pip : [])], Array.isArray(pr.bottom) ? pr.bottom : [], [...extra('./site-switches', []), ...extra('./inspector', []), ...inspectItem]]; // §186 Hide element, §200 Identify font, beside Inspect
  return groups.filter(g => g.length).flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g));
}

/** tabs.js hook: right-click in one of P's pages; the menu opens over P's window. */
async function onContextMenu(tabId, params, P) {
  const m = tabs.managerOf(tabId) || T(P), c = pc(P);
  if (!c || !m || !m.wcOf(tabId)) return;
  // §179: a right-click on a highlight offers Remove highlight (a page that does not answer within 300 ms counts as none)
  let hit = null; if (!params?.selectionText && require('./highlights').of(P).forUrl(m.wcOf(tabId).getURL()).length) hit = await require('./highlights').at(m.wcOf(tabId), params.x, params.y).catch(() => null);
  if (!m.wcOf(tabId)) return;
  const { Menu } = require('electron');
  const win = ctx?.windowsOf?.(P)?.find(W => W.tabs === m)?.win || c.win();
  Menu.buildFromTemplate(contextMenuItems(tabId, params || {}, P, hit)).popup({ ...(win ? { window: win } : {}), ...(params && params.frame ? { frame: params.frame } : {}) });
}

/** The same in-memory state for ⌘⇧T and chat Undo; never written to disk. */
function snapshotTab(m, id, state = m.listAll()) {
  const space = m.spaceOf(id), here = state.spaces[space], strip = here?.tabs || [], at = strip.findIndex(t => t.id === id), t = strip[at];
  if (!t || typeof t.url !== 'string' || !t.url) return null;
  const g = t.group == null ? null : here.groups?.find(g => g.id === t.group);
  let history;
  try {
    history = m.savedHistoryOf?.(id);
    if (!history) {
      const wc = m.wcOf(id), h = wc?.getURL() && wc.navigationHistory;
      if (h?.getAllEntries) {
        const entries = h.getAllEntries(), index = h.getActiveIndex();
        if (entries.length && index >= 0) history = { entries, index };
      }
    }
  } catch {} // A stale renderer must not lose the captured address, place, group or split.
  const held = require('./focus').held(m.profile, t); if (held) history = null;
  const fileRoots = m.fileRootsOf?.(id), back = require('./navigation-state').lasting(held || t.url, held ? '' : t.title, history, m.makerOf?.(id));
  history = back.history;
  return { id, url: back.url, space, at, ...(t.temporary ? { temporary:true } : {}),
    ...(back.title ? { title:String(back.title).slice(0,300) } : {}),
    ...(fileRoots?.length ? { fileRoots } : {}), ...(history ? { history } : {}), ...(t.muted ? { muted: true } : {}),
    ...(t.pinned ? { pinned: true } : {}), ...(t.split ? { split: t.split } : {}),
    ...(g ? { group: { id: g.id, name: g.name, color: g.color, collapsed: g.collapsed } } : {}) };
}

/** tabs.js hook before one tab closes. */
function onClosed(tab, P) { return onClosedBatch(tab ? [tab] : [], P); }

/** Each close gets its own undo token. Large group/menu closes can exceed
 * the 500-tab limit already enforced on one Chat or multiselect action. */
const MAX_BATCH = 500, MAX_REOPEN = MAX_BATCH * MAX_CLOSED;
function onClosedBatch(list, P) {
  const all = Array.isArray(list) ? list.filter(t => t && typeof t.url === 'string' && t.url && Number.isInteger(t.at)) : [];
  if (!all.length || !P || all.length > MAX_REOPEN) return null;
  const { closed, lifetime } = of(P), restored = new Map(), closedAt = Date.now();
  // Pop in strip order. Share restored ids so split pairs can straddle the boundary.
  for (let i = Math.floor((all.length - 1) / MAX_BATCH) * MAX_BATCH; i >= 0; i -= MAX_BATCH) {
    closed.push({ batch:all.slice(i,i+MAX_BATCH), restored, lifetime, closedAt });
  }
  if (closed.length > MAX_CLOSED) closed.splice(0, closed.length - MAX_CLOSED);
  require('./resume').recentChanged(P);
  return closed.at(-1);
}
function forgetClosed(P, entry) {
  const closed = of(P).closed, at = closed.indexOf(entry);
  if (at >= 0) { closed.splice(at, 1); require('./resume').recentChanged(P); }
}
/** Reopen lazily, keeping navigation history, strip positions, groups and split pairs. */
function reopenBatch(m, batch, restored = new Map()) {
  const made = [], gids = new Map();
  for (const t of [...batch].sort((a, b) => a.at - b.at)) {
    if (restored.has(t.id) && m.has(restored.get(t.id))) continue;
    const n = m.normalizeInput(t.url);
    if (!n.ok) continue;
    const id = m.create({ url: n.url, owner: false, fileRoots: require('./local-file-session').restoreRoots(t.fileRoots, n.url), space: t.space, history: t.history, activate: false, lazy: true });
    if (id == null) continue;
    restored.set(t.id, id);
    if (t.muted) m.setMuted(id, true);
    if (t.pinned) m.pin(id, true);
    if (t.group && !gids.has(t.group.id)) {
      const g = m.groupOf(t.group.id);
      gids.set(t.group.id, g && g.space === m.spaceOf(id) ? g.id : m.group([id], { name: t.group.name, color: t.group.color, restoreId: t.group.id }));
    }
    const gid = t.group ? gids.get(t.group.id) : null;
    m.move(id, t.at, gid != null ? { group: gid } : {});
    made.push(id);
  }
  // Two sides may come back separately through Resume and the shortcut.
  // Restore a pair once, without breaking a newer split made in between.
  const fresh = new Set(made);
  for (const t of batch) if (t.split && fresh.has(restored.get(t.id))) {
    const self = restored.get(t.id), other = restored.get(t.split.with) ?? t.split.with;
    const left = t.split.side === 'left';
    if ((!left && fresh.has(other)) || !m.has(other) || m.splitOf?.(other) || m.splitOf?.(self)) continue;
    m.split(left ? self : other, left ? other : self, { ratio: t.split.ratio, activate: false });
  }
  for (const t of batch) if (t.group?.collapsed) { const gid = gids.get(t.group.id); if (gid != null) m.updateGroup(gid, { collapsed: true }); }
  if (made.length && m.spaceOf(made[0]) !== m.currentSpace()) m.activate(made[0]);
  return made.length ? made[0] : null;
}

/** ⌘⇧T: reopen P's most recently closed tab in its space (which becomes the current one), or the tabs closed together
 *  last. @returns {number|null} new tab id (a batch's first) */
function reopen(P) {
  const m = T(P);
  if (!m) return null;
  const closed = of(P).closed;
  if (closed.length) require('./resume').recentChanged(P);
  while (closed.length) {
    const c = closed.pop();
    if (c.batch) {
      const archives = require('./archived-tabs').of(P);
      c.batch = c.batch.filter(t => !t.archivedId || archives.has(t.archivedId));
      if (!c.batch.length) continue;
      const id = reopenBatch(m, c.batch, c.restored);
      if (id != null) for (const t of c.batch) if (t.archivedId) archives.remove(t.archivedId);
      if (id != null && c.batch.length === 1) m.activate(id); // one closed tab comes back in front, as before
      if (id != null) return id; continue;
    }
    const n = m.normalizeInput(c.url);
    if (n.ok) return m.create({ url: n.url, space: c.space });
  }
  return require('./archived-tabs').of(P).reopen(m);
}

/** ⌘+ ⌘- ⌘0 on the active tab of P's window. @param {'in'|'out'|'reset'} dir */
function zoom(dir, P, m = T(P)) { if (DIRS.has(dir) && m) zoomTab(P, m.activeId(), dir, m); }

/** ⌘⌥I: toggle detached devtools on the active tab of P's window (tabs only, never the shell view). */
function devtools(P) {
  const m = T(P), wc = m && m.wcOf(m.activeId());
  if (!wc) return;
  if (wc.isDevToolsOpened()) wc.closeDevTools();
  else wc.openDevTools({ mode: 'detach' });
}

module.exports = { FACTORS, MAX_REOPEN, step, of, create, register, onNavigated, onContextMenu, onClosed, onClosedBatch, snapshotTab, reopenBatch, forgetClosed, reopen, zoom, devtools, contextMenuItems };
