// Tab actions: the tab and group menus (native, built here, shown by main), duplicate, close others / to the right, move
// to a new window, mute, and the bar's tab commands. Area: tabs-navigation. Contract: ARCHITECTURE.md 27.3,
// 27.7, 27.10 and 27.11. The model (order, groups, pins, mute state) is tabs.js; a new window comes from ctx.newWindow.
// Electron is required inside functions only.
'use strict';

const { COLORS, MAX_NAME, CTRL } = require('./tab-groups');
const CTRLS = new RegExp(CTRL.source, 'g');

const OPS = Object.freeze(['pin', 'unpin', 'reload', 'mute', 'unmute', 'duplicate', 'close-others', 'close-right',
  'move-window', 'group', 'ungroup', 'split-left', 'split-right']);
const MAX_TEXT = 200, MAX_HISTORY = 100;
const BAD = { ok: false, error: 'bad-input' };
const NO_TAB = { ok: false, error: 'no-tab', message: 'no such tab here' };
const NO_PAGE = { ok: false, error: 'no-page', message: 'only a web page can be muted' };
const NO_GROUP = { ok: false, error: 'not-found', message: 'no such group here' };
const INCOGNITO = { ok: false, error: 'incognito', message: 'not in an incognito window' };
const BUSY = { ok: false, error: 'busy', message: 'the agent is using this tab' };

let popup = null;   // (template, win) => void; tests record the menu instead of showing a real one
let lastMenu = null;
let appCtx = null;  // register(ctx): menus reach P's window (send, newWindow) through ctx.forProfile(P)
let tabsOf = P => require('./tabs').of(P);                // the self-check swaps in fakes
let tasksOf = P => require('./takeover').list(P);
let remember = (P, batch) => require('./nav-extras').onClosedBatch(batch, P);

const pc = P => (appCtx && P && appCtx.forProfile ? appCtx.forProfile(P) : null);
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const colourName = hex => (COLORS.find(c => c.hex === hex) || COLORS[0]).name;
/** What a group is called in a menu: its name, else "<Colour> group". */
const groupLabel = g => (g.name ? cut(String(g.name), MAX_NAME) : colourName(g.color) + ' group');
const web = s => !s.isHome && !s.internal;
const words = t => t.toLowerCase().split(' ').filter(Boolean);
/** Tab search's rule (27.8): every word in the title or the URL without its scheme. */
const matches = (s, ws) => {
  const title = String(s.title || '').toLowerCase(), url = String(s.url || '').toLowerCase().replace(/^[a-z][a-z0-9+.-]*:(\/\/)?/, '');
  return ws.every(w => title.includes(w) || url.includes(w));
};

/** A tab's state, its space's strip (strip order) and groups, and the window's tab count. @returns {object|null} */
function info(m, id) {
  const space = m.spaceOf(id);
  if (space == null) return null;
  const spaces = m.listAll().spaces, here = spaces[space] || { tabs: [] }, s = here.tabs.find(t => t.id === id);
  return s ? { s, space, strip: here.tabs.filter(t => !t.tour), groups: here.groups || [], total: Object.values(spaces).reduce((n, x) => n + x.tabs.filter(t => !t.homeItem).length, 0) } : null;
}
/** The tab and its split partner (a unit, 27.2). */
const unitOf = (m, id) => { const p = m.splitOf(id); return p ? [p.left, p.right] : [id]; };
const others = (m, id, i) => { const u = unitOf(m, id); return i.strip.filter(t => !u.includes(t.id)).map(t => t.id); };
const rightOf = (m, id, i) => {
  const u = unitOf(m, id), end = Math.max(...u.map(x => i.strip.findIndex(t => t.id === x)));
  return i.strip.slice(end + 1).map(t => t.id);
};
const busyTabs = (P, exceptTask, states = ['running', 'pausing']) => { try { return (tasksOf(P) || []).filter(T => states.includes(T.state) && (!exceptTask || T.id !== exceptTask)).flatMap(T => T.tabs || []); } catch { return []; } };
/** §457: a paused task goes on with its tab in this window after the hand back, so the tab may close but not move away. */
const heldTabs = P => busyTabs(P, null, ['running', 'pausing', 'paused']);
const remainingNonHome = m => Object.values(m.listAll().spaces).reduce((n, x) => n + x.tabs.filter(t => !t.homeItem && !t.tour).length, 0);

/** Why ids (whole units) cannot go to a new window, or null. allowAll: true when melding into another existing window. */
function refuseMove(P, m, ids, total, kind, { allowAll = false } = {}) {
  if (!P || P.incognito) return INCOGNITO;
  if (heldTabs(P).some(x => ids.includes(x))) return BUSY;
  if (!allowAll && ids.length >= total) return { ok: false, error: 'bad-input',
    message: kind === 'group' ? 'this group holds every tab in this window' : ids.length > 1 ? 'this split holds every tab in this window' : 'this is the only tab in this window' };
  return null;
}

/**
 * §27.3 / §311: Move ids (expanded to whole split units, strip order, excluding homeItem/tour) from m into n.
 * Live web pages move with their WebContentsView (page, history, scroll, sound, mute, PiP); start & Epoch pages reopen by URL.
 * opts: { group?, index?, joinGroup?, targetSpace?, focusId? }
 */
function transferTabs(m, n, ids, opts = {}) {
  const all = m.listAll().spaces;
  const byId = new Map(Object.values(all).flatMap(x => x.tabs).map(t => [t.id, t]));
  const want = new Set(ids), states = [], seen = new Set();
  for (const sp of Object.values(all)) {
    for (const t of sp.tabs) {
      if (!want.has(t.id) || t.homeItem || t.tour || seen.has(t.id)) continue;
      for (const u of unitOf(m, t.id)) {
        const s = byId.get(u);
        if (s && !s.homeItem && !s.tour && !seen.has(u)) { seen.add(u); states.push(s); }
      }
    }
  }
  if (!states.length) return NO_TAB;
  const pairs = [...new Map(states.map(s => m.splitOf(s.id)).filter(Boolean).map(p => [p.left, p])).values()];
  const was = m.activeId(), focus = opts.focusId && seen.has(opts.focusId) ? opts.focusId : seen.has(was) ? was : states[0].id;
  const map = new Map(), targetSpace = opts.targetSpace || null;
  for (const s of states) {
    const sp = targetSpace || s.space;
    const wc = web(s) ? m.wcOf(s.id) : null;
    const view = wc && (wc.getURL() || s.lazy || s.sleeping || m.isRestoring?.(s.id) || require('./local-file-session').isSession(wc.session)) ? m.detach(s.id, { moving: true }) : null;
    const u = n.normalizeInput(require('./focus').held(m.profile, s) || s.url), url = u && u.ok ? { url: u.url } : {}; // with a view too: its pending address is never home
    let nid;
    if (view) nid = n.create({ view, ...url, space: sp, activate: false });
    else {
      nid = n.create({ ...url, space: sp, activate: false, lazy: s.id !== focus, ...(s.temporary ? { temporary: true } : {}) });
      m.close(s.id, { quiet: true });
    }
    map.set(s.id, nid);
    if (s.muted) n.setMuted(nid, true); // a page still loading reopens there: the mute goes along too
    if (s.pinned) n.pin(nid, true);
  }
  for (const p of pairs) if (map.has(p.left) && map.has(p.right)) n.split(map.get(p.left), map.get(p.right), { ratio: p.ratio, activate: false });
  const created = [...map.values()];
  let newGid = null;
  if (opts.group) {
    const groupable = created.filter(id => !states.find(s => map.get(s.id) === id)?.pinned);
    if (groupable.length) newGid = n.group(groupable, { name: opts.group.name, color: opts.group.color });
  }
  if (Number.isInteger(opts.index) && opts.index >= 0) {
    if (newGid != null && typeof n.moveGroup === 'function') n.moveGroup(newGid, opts.index);
    else if (typeof n.move === 'function') {
      const stripAfter = n.list ? n.list().tabs : [];
      const createdSet = new Set(created);
      const rest = stripAfter.filter(t => !createdSet.has(t.id));
      const beforeId = opts.index < rest.length ? rest[opts.index].id : null;
      const movedUnits = new Set();
      for (const nid of created) {
        if (movedUnits.has(nid)) continue;
        const spPair = n.splitOf?.(nid), u = spPair ? [spPair.left, spPair.right] : [nid];
        for (const x of u) movedUnits.add(x);
        const cur = (n.list ? n.list().tabs : []).filter(t => !u.includes(t.id));
        const at = beforeId == null ? cur.length : Math.max(0, cur.findIndex(t => t.id === beforeId));
        const isPin = !!states.find(s => map.get(s.id) === nid)?.pinned;
        const gOpt = !isPin && (opts.joinGroup === null || Number.isInteger(opts.joinGroup)) ? { group: opts.joinGroup } : {};
        n.move(nid, at, gOpt);
      }
    }
  }
  if (map.has(focus)) n.activate(map.get(focus));
  return { ok: true, ids: created, activeId: map.get(focus), ...(newGid != null ? { group: newGid } : {}) };
}

/**
 * ids (whole units, strip order) go to a new window of P (27.3): a live web page moves with its view (page, history,
 * sound, mute, picture in picture), including dormant/restoring tabs; start and Epoch pages reopen by URL. Pins and split
 * pairs stay; g (a group) makes them one group there, expanded. The moved tab that was active (else the first) is active.
 */
function moveOut(P, m, ids, ctx, g = null, opts = {}) {
  if (!ctx || typeof ctx.newWindow !== 'function') return { ok: false, error: 'internal', message: 'no window to move to' };
  return ctx.newWindow(P, n => { transferTabs(m, n, ids, { group: g }); }, opts);
}

/**
 * §311: Meld ids (tabs, split pair, picked set or group) from srcW into an existing peer window dstW of the same profile.
 * Preserves live WebContentsViews, places at opts.index / opts.joinGroup in dstW's current space, focuses dstW, and closes
 * srcW cleanly when no non-home tabs remain there.
 */
function moveToWindow(P, srcW, dstW, ids, opts = {}) {
  if (!P || P.incognito) return INCOGNITO;
  if (!srcW || !dstW || srcW === dstW || !srcW.tabs || !dstW.tabs) return BAD;
  if (srcW.profile?.id !== P.id || dstW.profile?.id !== P.id || !!dstW.profile?.incognito) return BAD;
  const m = srcW.tabs, n = dstW.tabs;
  const units = [...new Set(ids.flatMap(id => unitOf(m, id)))];
  const refused = refuseMove(P, m, units, remainingNonHome(m), opts.group ? 'group' : 'tab', { allowAll: true });
  if (refused) return refused;
  const targetSpace = opts.targetSpace || n.currentSpace();
  const res = transferTabs(m, n, units, { ...opts, targetSpace });
  if (!res.ok) return res;
  appCtx?.focusWindow?.(dstW);
  if (remainingNonHome(m) === 0 && srcW.win && !srcW.win.isDestroyed()) {
    if (appCtx?.closeWindowLater) appCtx.closeWindowLater(srcW, () => remainingNonHome(m) === 0);
    else { try { srcW.win.close(); } catch {} }
    res.closedSource = true;
  }
  return res;
}

/** Move group to new window (the group menu). */
function moveGroupOut(P, m, gid, ctx) {
  const g = m.groupOf(gid);
  if (!g || !g.tabs.length) return NO_GROUP;
  const i = info(m, g.tabs[0]);
  return refuseMove(P, m, g.tabs, i ? i.total : 0, 'group') || moveOut(P, m, g.tabs, ctx, g);
}

/**
 * Closes ids (tabs of one space) as one ⌘⇧T entry (27.7): each tab's address, place and group, so one reopen brings them
 * all back where they were. Closes in the order given. A page with something unsaved asks first; Stay closes none (§457).
 * @returns {number|Promise<number>} how many closed; a promise only while a page may ask
 */
function closeMany(P, m, ids, record, focus) {
  const nav = require('./nav-extras'), busy = busyTabs(P), reasons = new Set(), snapshots = new Map();
  const unique = [...new Set(ids)];
  if (unique.length > nav.MAX_REOPEN) {
    pc(P)?.send?.('listen:error', { ok:false, message:'Too many tabs to reopen safely. Close a smaller selection.' });
    return 0;
  }
  let state;
  try { state = m.listAll(); } catch {}
  const rows = new Map(Object.values(state?.spaces || {}).flatMap(s => s.tabs).map(t => [t.id, t]));
  const targets = unique.filter(id => {
    if (!m.has(id) || rows.get(id)?.tour) return false;
    const unit = unitOf(m, id);
    const reason = unit.some(id => rows.get(id)?.pinned) ? 'pinned tabs stay' : unit.some(id => m.isOwnerTyping?.(id)) ? 'the owner is typing in this tab' : unit.some(id => busy.includes(id)) ? BUSY.message : null;
    if (reason) { reasons.add(reason); return false; }
    try { snapshots.set(id, nav.snapshotTab(m, id, state)); } catch {}
    if (!snapshots.get(id)) { reasons.add('could not save a tab for reopening'); return false; }
    return true;
  });
  if (m.mayLeavePages?.(targets)) return m.leavePages(targets).then(ok => (ok ? closeMany(P, m, ids, record, focus) : 0));
  // Read typing protection before switching away: isOwnerTyping only covers visible tabs.
  if (focus != null && (!ids.includes(m.activeId()) || targets.includes(m.activeId()))) {
    try { m.activate(focus); } catch { reasons.add('could not switch tabs'); }
  }
  let count = 0;
  const closed = [];
  for (const id of targets) {
    let gone = false;
    try { gone = m.close(id, { quiet: true }); } catch { gone = !m.has(id); }
    if (gone) { count++; if (snapshots.get(id)) closed.push(snapshots.get(id)); }
    else if (m.has(id)) reasons.add('a tab could not be closed');
  }
  if (closed.length) {
    const entry = remember(P, closed);
    if (record) record(closed, entry);
  }
  if (reasons.size) pc(P)?.send?.('listen:error', { ok: false, message: [...reasons].join(' · ') });
  return count;
}

const groupState = (m, gid) => { const g = gid != null ? m.groupOf(gid) : null; return g ? { id: g.id, name: g.name, color: g.color, collapsed: g.collapsed } : null; };

// one function per op: (P, m, id, info, text, ctx) -> Result
const RUN = {
  pin: (P, m, id) => { m.pin(id, true); return { ok: true }; },
  unpin: (P, m, id) => { m.pin(id, false); return { ok: true }; },
  reload: (P, m, id) => { m.reload(id); return { ok: true }; },
  mute: (P, m, id, i) => (web(i.s) && m.setMuted(id, true) ? { ok: true, muted: true } : NO_PAGE),
  unmute: (P, m, id, i) => (web(i.s) && m.setMuted(id, false) ? { ok: true, muted: false } : NO_PAGE),

  // right after the unit, same pin and group, its history restored; the start page gives a new home tab
  duplicate(P, m, id, { s, space }) {
    if (s.internal) return { ok: false, error: 'bad-input', message: 'an Epoch page opens once per space' };
    let url, history;
    if (!s.isHome) {
      const u = m.normalizeInput(s.url), wc = m.wcOf(id), h = wc && wc.getURL() ? wc.navigationHistory : null;
      if (u && u.ok) url = u.url;
      if (h) { // as tabs.js keeps a page's history: the 100 entries around the current one
        const all = h.getAllEntries(), at = h.getActiveIndex(), from = Math.max(0, at - (MAX_HISTORY - 1));
        if (all.length && at >= 0) history = { entries: all.slice(from, from + MAX_HISTORY), index: at - from };
      }
    }
    const n = m.create({ ...(url ? { url } : {}), ...(history ? { history } : {}), owner: false, fileRoots: new Set(m.fileRootsOf?.(id) || []), space, activate: false });
    if (s.pinned) m.pin(n, true);
    const unit = unitOf(m, id), rest = m.listAll().spaces[space].tabs.map(t => t.id).filter(x => x !== n);
    m.move(n, Math.max(...unit.map(x => rest.indexOf(x))) + 1, s.group != null ? { group: s.group } : {});
    m.activate(n);
    return { ok: true, id: n };
  },

  // never pinned tabs; no card, as every closed tab comes back with ⌘⇧T; the menu's tab ends up active
  async 'close-others'(P, m, id, i) {
    const gone = others(m, id, i);
    return { ok: true, closed: await closeMany(P, m, gone, null, id) };
  },
  async 'close-right'(P, m, id, i) {
    const gone = rightOf(m, id, i);
    return { ok: true, closed: await closeMany(P, m, gone, null, gone.includes(m.activeId()) ? id : null) };
  },

  'move-window'(P, m, id, i, _t, ctx) {
    const unit = unitOf(m, id);
    return refuseMove(P, m, unit, i.total) || moveOut(P, m, unit, ctx);
  },

  // /group <words>: this space's tabs whose title or address has every word join the group of that name (any case),
  // else a new one named as typed; alone: this tab in a new unnamed group. Pinned tabs never join.
  group(P, m, id, { s, space, strip, groups }, text) {
    if (!text) {
      if (s.pinned) return { ok: false, error: 'bad-input', message: 'a pinned tab stays out of groups' };
      const gid = m.group([id]), g = groupState(m, gid);
      return g ? { ok: true, group: g, count: unitOf(m, id).length } : { ok: false, error: 'bad-input', message: 'this space has as many groups as it can hold' };
    }
    const ws = words(text), hit = strip.filter(t => !t.pinned && matches(t, ws)).map(t => t.id);
    if (!hit.length) return { ok: false, error: 'not-found', message: strip.some(t => t.pinned && matches(t, ws)) ? 'the tabs that match are pinned, and pinned tabs stay out of groups' : `no tab here matches “${cut(text, 60)}”` };
    const name = text.slice(0, MAX_NAME).trim(), same = groups.find(g => g.name.toLowerCase() === name.toLowerCase());
    let gid = same ? same.id : null;
    if (same) { const add = hit.filter(x => strip.find(t => t.id === x).group !== gid); if (add.length) m.addToGroup(add, gid); }
    else gid = m.group(hit, { name });
    const g = groupState(m, gid);
    return g ? { ok: true, group: g, count: hit.length } : { ok: false, error: 'bad-input', message: 'this space has as many groups as it can hold' };
  },
  // this tab's group, or the space's group of that name ("<Colour> group" for an unnamed one); its tabs stay in place
  ungroup(P, m, id, { s, groups }, text) {
    const g = text ? groups.find(x => groupLabel(x).toLowerCase() === text.toLowerCase()) : groups.find(x => x.id === s.group);
    const full = g && m.groupOf(g.id);
    if (!full) return { ok: false, error: 'not-found', message: text ? `no group here is called “${cut(text, 60)}”` : 'this tab is in no group' };
    m.dissolveGroup(g.id);
    return { ok: true, count: full.tabs.length };
  },

  // a split member goes to that side of its own pair; another tab takes that side of the split on screen
  'split-left': (P, m, id) => toSide(m, id, 'left'),
  'split-right': (P, m, id) => toSide(m, id, 'right')
};
function toSide(m, id, side) {
  const own = m.splitOf(id);
  if (own) { if (own[side] !== id) m.swapSplit(id); return { ok: true }; }
  const shown = m.activeId() != null ? m.splitOf(m.activeId()) : null;
  if (!shown) return { ok: false, error: 'not-found', message: 'no split on screen' };
  if (side === 'left') { // a pair takes its left side's pin and group: the tab coming in takes the staying side's, and the old left's place
    const i = info(m, shown.right), at = i && i.strip.filter(t => t.id !== id).findIndex(t => t.id === shown.left);
    if (i && at >= 0) { m.pin(id, !!i.s.pinned); if (!i.s.pinned) m.move(id, at, { group: i.s.group ?? null }); }
  }
  const r = side === 'left' ? m.split(id, shown.right, { ratio: shown.ratio, focus: 'left' }) : m.split(shown.left, id, { ratio: shown.ratio, focus: 'right' });
  return r && r.ok ? { ok: true } : r || BAD;
}

/**
 * One op on the sender's window (m = its TabManager, P its profile). args: {id?, text?, ctx?} (id omitted = the active
 * tab; ctx: P's context, for a new window). The one function behind tabs:act, the menus and the commands (27.11).
 * @returns {Promise<object>} Result
 */
async function act(P, m, op, { id, text, ctx } = {}) {
  if (!OPS.includes(op) || (id != null && !Number.isInteger(id)) || (text !== undefined && (typeof text !== 'string' || text.length > MAX_TEXT))) return BAD;
  if (!m) return NO_TAB;
  const tab = id == null ? m.activeId() : id, i = tab == null ? null : info(m, tab);
  if (!i || i.s.tour) return NO_TAB;
  const clean = typeof text === 'string' ? text.replace(CTRLS, ' ').trim().replace(/\s+/g, ' ') : '';
  if (i.s.homeItem && !['reload', 'close-others', 'close-right'].includes(op) && !(clean && ['group', 'ungroup'].includes(op))) return BAD;
  return RUN[op](P, m, tab, i, clean, ctx || pc(P));
}

/**
 * The agent's card for a command that closes tabs (27.10), counted on P's current window (where the command runs):
 * {text} saying how many close, or {result} at once when none would (no card). null for any other command.
 */
function preview(P, command) {
  const q = String(command || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (q !== '/close others' && q !== '/close right') return null;
  const m = tabsOf(P), id = m ? m.activeId() : null, i = id == null ? null : info(m, id);
  if (!i) return null;
  const n = (q === '/close others' ? others : rightOf)(m, id, i).filter(id => !i.strip.find(t => t.id === id)?.pinned).length, tabs = n === 1 ? '1 tab' : n + ' tabs';
  let host = ''; try { const u = new URL(i.s.url); if (/^https?:$/.test(u.protocol)) host = ' (' + u.host + ')'; } catch {}
  if (!n) return { result: { ok: true, closed: 0, message: q === '/close others' ? 'no other tab to close' : 'no tab to the right to close' } };
  return { text: q === '/close others' ? `Close ${n === 1 ? '1 other tab' : n + ' other tabs'}? This tab${host} and pinned tabs stay.` : `Close ${tabs} to the right of this tab${host}?` };
}

const CHAT_TOOLS = Object.freeze(['list_tabs', 'open_tab', 'close_tabs', 'group_tabs', 'ungroup_tabs', 'close_group', 'switch_tab', 'show_tabs']);
const layoutKey = m => JSON.stringify(Object.entries(m.listAll().spaces).map(([space, s]) => [space,
  s.tabs.map(t => [t.id, !!t.pinned, t.group ?? null, t.split || null]), s.groups || []]));

/** One owner chat turn, bound to its starting window. Mutations use the same model and reopen path as the menus. */
function chatTurn(P, m, { tainted = () => true, ownerAsked = () => true, confirm = async () => false, signal, startId = m?.activeId(), onOpened, tabNumber, show, showTargets = ids => ids, taskId, chatOwns = () => false } = {}) {
  let before = null, after = null, settled = false, conflicted = false, declined = false;
  const inactiveTargets = new Map();
  let rechecks = 0; // tab changes cancelled after a Yes: each one gives every later card a new key, so no Yes is reused
  const closed = [], opened = new Set(), touched = new Set(), changes = [], decisions = new Map();
  const all = () => Object.values(m.listAll().spaces).flatMap(s => s.tabs).filter(t => !t.tour);
  const live = () => m && (!m.profile || require('./tabs').managerOf(m.activeId()) === m);
  const check = () => {
    if (signal?.aborted) throw new Error('stopped');
    if (!live() || (m.profile && (m.profile.id !== P.id || !!m.profile.incognito !== !!P.incognito))) throw new Error('no window here');
    if (settled) throw new Error('this tab edit has ended');
  };
  async function call(name, input = {}, policy = {}) {
    check();
    if (!CHAT_TOOLS.includes(name)) throw new Error('unknown tab tool');
    if (name === 'list_tabs') {
      const activity = require('./tab-activity'), now = Date.now(), busy = input.inactiveFor === undefined ? [] : busyTabs(P).flatMap(id => unitOf(m, id));
      const rows = activity.filter(m, all(), input, now).filter(t => !busy.includes(t.id)); // a tab the agent uses, or its split partner (closing either closes both), is never inactive
      if (input.inactiveFor !== undefined) for (const t of rows) inactiveTargets.set(t.id, { minutes: input.inactiveFor, at: t.lastActiveAt });
      return { ok: true, tabs: rows.map(t => {
        const g = t.group == null ? null : m.groupOf(t.group);
        let host = ''; try { host = new URL(t.url).host; } catch {}
        return { id: t.id, title: t.title, host, group: g ? { id: g.id, name: g.name, color: g.color } : null, pinned: !!t.pinned, start: t.id === startId, active: t.id === m.activeId(), lastActive: t.id === m.activeId() ? 0 : activity.minutesAgo(t, now), sleeping: !!t.sleeping, audible: !!t.audible, space: t.space, ...(tabNumber?.(t.id) ? { n: tabNumber(t.id) } : {}) };
      }), colors: COLORS };
    }
    if (name === 'switch_tab') return require('./w7-chattabs').switchTab(m, input);
    // §121: show_tabs moves tabs into the full chat tab's viewer (reversible with Open as tab); the dock has none
    if (name === 'show_tabs') {
      if (typeof show !== 'function') throw new Error('show_tabs works in the full chat tab; open the chat full screen first');
      if (!input || typeof input !== 'object' || Object.keys(input).some(k => k !== 'ids') || !Array.isArray(input.ids) || !input.ids.length || input.ids.length > 8) throw new Error('pick one to eight tabs from list_tabs');
    }
    const targetBusy = () => busyTabs(P, name === 'show_tabs' ? taskId : undefined);
    let ids = input.ids, g;
    if (name === 'close_group') { g = m.groupOf(input.group); if (!g) throw new Error('no such group here'); ids = g.tabs; }
    if (name !== 'open_tab') {
      if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => !Number.isInteger(id) || !m.has(id))) throw new Error('pick tabs in this window');
      if (ids.some(id => info(m,id)?.s.tour)) throw new Error('pick tabs from list_tabs');
      ids = name === 'show_tabs' ? [...new Set(showTargets(ids))] : [...new Set(ids.flatMap(id => unitOf(m, id)))];
      if (name === 'show_tabs' && ids.length > 8) throw new Error('pick at most eight tabs including the page beside the chat');
      if (ids.length > 500) throw new Error('pick at most 500 tabs at a time');
      const states = ids.map(id => info(m, id).s);
      if (states.some(t => t.tour)) throw new Error('pick tabs from list_tabs');
      if (states.some(t => t.pinned)) throw new Error('pinned tabs stay');
      if (ids.some(id => m.isOwnerTyping?.(id))) throw new Error('the owner is typing in this tab');
      if (targetBusy().some(id => ids.includes(id))) throw new Error('the agent is using this tab');
      if (name === 'group_tabs') {
        if (new Set(ids.map(id => m.spaceOf(id))).size !== 1) throw new Error('group tabs of one space');
        if (require('./tab-groups').cleanName(input.name) == null || !COLORS.some(c => c.hex === input.color)) throw new Error('use a group name and a listed colour');
        if (input.group !== undefined) {
          g = m.groupOf(input.group);
          if (!g || g.space !== m.spaceOf(ids[0])) throw new Error('no such group here');
          if (g.tabs.some(id => info(m,id)?.s.tour || m.isOwnerTyping?.(id) || busyTabs(P).includes(id))) throw new Error('this group is in use');
        }
      }
    } else if (typeof input.url !== 'string' || (input.url !== 'about:blank' && !/^https?:/i.test(m.normalizeInput(input.url).url || ''))) throw new Error('invalid tab address');
    if (name === 'ungroup_tabs') {
      ids = ids.filter(id => info(m, id).s.group != null);
      if (!ids.length) return { ok: true, count: 0 };
    }
    const requestedLayout = layoutKey(m);
    const sites = name === 'show_tabs' ? ids.map(id => require('./page-document').origin(info(m, id).s.url)) : null;
    if (declined) throw new Error('tab change declined; do not retry');
    const action = name === 'open_tab' ? 'Open a tab' : name === 'show_tabs' ? `Show ${ids.length} ${ids.length === 1 ? 'tab' : 'tabs'} in this chat` : name === 'group_tabs' ? `Group ${ids.length} tabs as ${require('./chat-consent').quote(input.name)}` : name === 'ungroup_tabs' ? `Ungroup ${ids.length} tabs` : `Close ${ids.length} ${ids.length === 1 ? 'tab' : 'tabs'}`;
    const inactiveClose = ['close_tabs', 'close_group'].includes(name) && ids.some(id => inactiveTargets.has(id)), sorted = ids?.slice().sort((a, b) => a - b);
    // An inactive close's Yes, here and in the chat's card cache, covers the tabs as listed (their activity) only
    const target = name === 'open_tab' ? input.url : JSON.stringify([sorted, name === 'group_tabs' ? [input.name, input.color, input.group] : null,
      ...(sites ? [sites] : []), ...(inactiveClose ? [sorted.map(id => inactiveTargets.get(id)?.at ?? null)] : []), rechecks]);
    const permission = name === 'close_group' ? 'close_tabs' : name;
    const key = permission + '\0' + target;
    const unchangedInactive = () => !inactiveClose || require('./tab-activity').selectionUnchanged(m, ids, inactiveTargets);
    if (!unchangedInactive()) throw new Error('these tabs changed or are in use');
    // tabs this chat opened itself move without a card; the owner's own tabs follow the usual owner-asked and taint rules
    const asks = name === 'show_tabs' ? !ids.every(id => chatOwns(id)) && (tainted() || !ownerAsked(name)) : inactiveClose || policy.reason || tainted() || !ownerAsked(name);
    if (asks) {
      if (!decisions.has(key)) decisions.set(key, Promise.resolve(confirm({ action: permission, target, question: policy.question || action + (name === 'open_tab' ? ' on ' + new URL(input.url).host : '') + '?', detail: ['close_tabs', 'close_group', 'show_tabs'].includes(name) ? require('./tab-activity').closeDetails(m, ids) : undefined, reason: policy.reason, origin: policy.host || (name === 'open_tab' ? new URL(input.url).host : ''), signal })));
      if (!await decisions.get(key)) { declined = true; throw new Error('tab change declined; do not retry'); }
      if (name === 'open_tab') decisions.delete(key);
    }
    // §457: asked before the recheck below, so the closing itself stays one step
    if (permission === 'close_tabs' && m.mayLeavePages?.(ids) && !await m.leavePages(ids)) { declined = true; throw new Error('the owner stayed on a page with something unsaved; do not retry'); }

    try {
      check();
      if (!unchangedInactive()) throw new Error('these tabs changed or are in use');
      if (requestedLayout !== layoutKey(m)) throw new Error('these tabs changed while asking');
      // Revalidate after a permission card: native owner input and other tasks may have changed the target tabs.
      if (ids?.some(id => !m.has(id) || info(m, id).s.tour || info(m, id).s.pinned || m.isOwnerTyping?.(id) || targetBusy().includes(id))) throw new Error('these tabs changed or are in use');
      if (sites && ids.some((id, i) => require('./page-document').origin(info(m, id).s.url) !== sites[i])) throw new Error('these tabs changed while asking');
      if (g && name === 'group_tabs' && (!m.groupOf(g.id) || m.groupOf(g.id).tabs.some(id => info(m,id)?.s.tour || m.isOwnerTyping?.(id) || busyTabs(P).includes(id)))) throw new Error('this group changed or is in use');
    } catch (e) { if (asks) rechecks++; throw e; } // the cancelled Yes is spent, here and in the chat's card cache
    if (name === 'show_tabs') { const result = show(ids); if (before) after = layoutKey(m); return result; } // not part of Keep/Undo: Open as tab reverses it
    if (before && after !== requestedLayout) conflicted = true;
    before ||= { spaces: m.listAll().spaces, active: m.activeId() };
    const oldIds = new Set(all().map(t => t.id));
    let result;
    if (name === 'open_tab') {
      const id = m.create({ url: input.url === 'about:blank' ? input.url : m.normalizeInput(input.url).url, activate: false });
      touched.add(m.spaceOf(id)); changes.push({ kind: 'opened', count: 1 }); result = { ok: true, id, ...(onOpened ? { tab: onOpened(id) } : {}) };
    } else {
      for (const id of ids) touched.add(m.spaceOf(id));
      if (name === 'group_tabs') {
        const gid = g ? g.id : m.group(ids, { name: input.name, color: input.color });
        if (gid == null) throw new Error('this space has as many groups as it can hold');
        if (g) { m.addToGroup(ids, gid); m.updateGroup(gid, { name: input.name, color: input.color }); }
        changes.push({ kind: 'grouped', ids, name: input.name }); result = { ok: true, group: groupState(m, gid), count: ids.length };
      } else if (name === 'ungroup_tabs') {
        m.ungroup(ids); changes.push({ kind: 'ungrouped', count: ids.length }); result = { ok: true, count: ids.length };
      } else {
        let n = 0;
        for (const space of new Set(ids.map(id => m.spaceOf(id)))) n += await closeMany(P, m, ids.filter(id => m.spaceOf(id) === space), (batch, entry) => closed.push({ batch, entry }));
        changes.push({ kind: 'closed', count: n }); result = { ok: true, closed: n };
      }
    }
    for (const t of all()) if (!oldIds.has(t.id)) opened.add(t.id); // includes the last-tab home fallback
    after = layoutKey(m);
    return result;
  }
  function undo() {
    if (settled) return { ok: false, message: 'This tab edit has ended.' };
    if (!live()) return { ok: false, message: 'This window has closed.' };
    if (!before) return { ok: true };
    if (conflicted) return { ok: false, message: 'Tabs changed during this edit. Kept your changes.' };
    if (closed.some(c => c.entry?.lifetime?.cleared)) return { ok: false, message: 'History was cleared. Closed tabs cannot be reopened.' };
    if (closed.some(c => c.entry?.restored.size)) return { ok: false, message: 'Closed tabs were already reopened. Kept your changes.' };
    if (layoutKey(m) !== after) return { ok: false, message: 'Tabs changed since this edit. Kept your changes.' };
    if ([...opened].some(id => m.isOwnerTyping?.(id) || busyTabs(P).includes(id) || info(m, id)?.s.pinned)) return { ok: false, message: 'A new tab is in use. Kept your changes.' };
    if (all().some(t => touched.has(m.spaceOf(t.id)) && (m.isOwnerTyping?.(t.id) || busyTabs(P).includes(t.id)))) return { ok: false, message: 'A tab is in use. Kept your changes.' };
    const nav = require('./nav-extras'), restored = new Map();
    for (const c of closed) {
      nav.reopenBatch(m, c.batch.filter(t => !opened.has(t.id)), restored);
      if (c.entry) nav.forgetClosed(P, c.entry);
    }
    // Dissolve before placing individual tabs; grouping them again restores the model's contiguity invariants.
    for (const space of touched) for (const g of m.listAll().spaces[space]?.groups || []) m.dissolveGroup(g.id);
    for (const id of opened) if (m.has(id)) m.close(id, { quiet: true });
    const idOf = id => restored.get(id) ?? id;
    for (const space of touched) {
      const s = before.spaces[space]; if (!s) continue;
      for (const t of s.tabs.filter(t => !t.tour)) if (t.split?.side === 'left' && m.has(idOf(t.id)) && m.has(idOf(t.split.with))) m.split(idOf(t.id), idOf(t.split.with), { ratio: t.split.ratio, activate: false });
      s.tabs.forEach((t, at) => { if (!t.tour && m.has(idOf(t.id))) m.move(idOf(t.id), at, { group: null }); });
      for (const g of s.groups || []) {
        const ids = s.tabs.filter(t => !t.tour && t.group === g.id).map(t => idOf(t.id)).filter(id => m.has(id));
        if (ids.length) m.group(ids, { name: g.name, color: g.color, collapsed: g.collapsed, restoreId: g.id });
      }
    }
    if (m.has(idOf(before.active)) && !info(m,idOf(before.active))?.s.tour) m.activate(idOf(before.active));
    settled = true;
    return { ok: true };
  }
  async function command(text) {
    const q = text.trim(), id = m.activeId(), i = info(m, id);
    if (!i || i.s.tour) return NO_TAB;
    if (/^\/close (others|right)$/i.test(q)) {
      const ids = (/others$/i.test(q) ? others : rightOf)(m, id, i).filter(id => !i.strip.find(t => t.id === id)?.pinned);
      return ids.length ? call('close_tabs', { ids }) : { ok: true, closed: 0 };
    }
    if (/^\/group(?: |$)/i.test(q)) {
      const name = q.replace(/^\/group\s*/i, '').slice(0, MAX_NAME), ids = name ? i.strip.filter(t => !t.pinned && matches(t, words(name))).map(t => t.id) : [id];
      const g = name ? i.groups.find(g => g.name.toLowerCase() === name.toLowerCase()) : null;
      return call('group_tabs', { ids, name, color: g?.color || require('./tab-groups').nextColor(i.groups.map(g => g.color)), ...(g ? { group: g.id } : {}) });
    }
    const name = q.replace(/^\/ungroup\s*/i, ''), g = name ? i.groups.find(g => groupLabel(g).toLowerCase() === name.toLowerCase()) : i.groups.find(g => g.id === i.s.group);
    if (!g) return NO_GROUP;
    return call('ungroup_tabs', { ids: m.groupOf(g.id).tabs });
  }
  function summary() {
    const out = [], groups = new Map();
    for (const kind of ['opened', 'closed', 'ungrouped']) {
      const n = changes.filter(c => c.kind === kind).reduce((n, c) => n + c.count, 0);
      if (n) out.push(`${kind} ${n} ${n === 1 ? 'tab' : 'tabs'}`);
    }
    for (const c of changes.filter(c => c.kind === 'grouped')) groups.set(c.name, new Set([...(groups.get(c.name) || []), ...c.ids]));
    if (groups.size > 2) out.push(`grouped tabs in ${groups.size} groups`);
    else for (const [name, ids] of groups) out.push(`grouped ${ids.size} as ${name || 'an unnamed group'}`);
    const text = out.join(' · ');
    return text ? text[0].toUpperCase() + text.slice(1) : '';
  }
  return { call, command, undo, summary, keep: () => { settled = true; }, ownLayout(change) {
    const previous = layoutKey(m); change();
    if (before && after === previous) after = layoutKey(m);
  } };
}

const quiet = p => { Promise.resolve(p).catch(() => {}); };
const editGroup = (P, gid) => { const c = pc(P); if (c && c.send && gid != null) c.send('tabs:edit-group', { group: gid }); };
/** Sections joined by separators, empty ones left out. */
const sections = (...xs) => xs.filter(x => x.length).flatMap((x, i) => (i ? [{ type: 'separator' }, ...x] : x));

/**
 * The tab's menu (27.7). split: split.js's splitItems for this tab. Items only when they apply; every click re-checks that
 * the tab (and a picked group) still exists. Labels are plain text.
 */
function menuItems(m, id, P, { split = [], W } = {}) {
  const i = info(m, id);
  if (!i) return [];
  const { s, groups } = i, live = fn => () => { if (m.has(id)) fn(); };
  const run = op => live(() => quiet(act(P, m, op, { id })));
  if (s.homeItem) return [{ label: 'Reload', click: run('reload') }];
  const elsewhere = groups.filter(g => g.id !== s.group);
  const peers = !P || P.incognito ? [] : peerWindowItems(P, m, () => (m.has(id) ? unitOf(m, id) : []), null);
  const out = !P || P.incognito ? [] : [
    { label: 'Move to new window', enabled: !refuseMove(P, m, unitOf(m, id), i.total), click: run('move-window') },
    ...(peers.length ? [{ label: 'Move to window', enabled: !heldTabs(P).some(x => unitOf(m, id).includes(x)), submenu: peers }] : [])
  ];
  return sections(
    [
      { label: 'Reload', click: run('reload') },
      ...(!P?.incognito && /^https?:\/\//i.test(s.url) && web(s) ? [{ label: 'Add to sidebar…', click: live(() => {
        if (W?.tabs === m) require('./sidebar').edit(W, { tabId: id, url: info(m, id)?.s.url });
      }) }] : []),
      ...(process.platform !== 'win32' && !P?.incognito && /^https?:\/\//i.test(s.url) && web(s) ? [{ label: 'Install as app…', click: live(() => { if (W?.tabs === m) require('./site-apps').edit(W, { tabId: id, url: info(m, id)?.s.url }); }) }] : []),
      { label: 'Duplicate', enabled: !s.internal, click: run('duplicate') },
      ...(web(s) && /^https?:\/\//i.test(s.url) && !s.pinned ? require('./snooze').menuItems(P, m, id) : []), // §193
      s.pinned ? { label: 'Unpin tab', click: run('unpin') } : { label: 'Pin tab', click: run('pin') },
      ...(web(s) ? [s.muted ? { label: 'Unmute tab', click: run('unmute') } : { label: 'Mute tab', click: run('mute') }] : [])
    ],
    web(s) && W ? [
      ...(require('./site-captions').has(W.tabs.wcOf(id)) ? [{ label: 'Epoch captions', type: 'checkbox', checked: !!require('./captions').states.get(W)?.site && require('./captions').states.get(W)?.tab.id === id, click: live(() => require('./captions').beginSite(W, { tabId: id }).then(r => { if (!r.ok) W.shellView.webContents.send('listen:error', r); })) }] : []),
      { label: 'Live captions', visible: require('./settings-store').aiOn(), click: live(() => require('./captions').begin(W, 'captions', { tabId: id }).then(r => { if (!r.ok) W.shellView.webContents.send('listen:error', r); })) },
      { label: 'Take meeting notes', visible: require('./settings-store').aiOn(), click: live(() => require('./captions').begin(W, 'sheet', { tabId: id }).then(r => { if (!r.ok) W.shellView.webContents.send('listen:error', r); })) }
    ] : [],
    s.pinned ? [] : [
      { label: 'Add to new group', click: live(() => editGroup(P, m.group([id]))) },
      ...(elsewhere.length ? [{ label: 'Add to group', submenu: elsewhere.map(g => ({ label: groupLabel(g), click: live(() => { if (m.groupOf(g.id)) m.addToGroup([id], g.id); }) })) }] : []),
      ...(s.group != null ? [{ label: 'Remove from group', click: live(() => m.ungroup([id])) }] : [])
    ],
    split,
    [
      { label: 'Move left', enabled: !!m.canMove(id, -1), click: live(() => m.moveBy(id, -1)) },
      { label: 'Move right', enabled: !!m.canMove(id, 1), click: live(() => m.moveBy(id, 1)) },
      ...out
    ],
    [
      { label: 'Close tab', click: live(() => m.close(id)) },
      { label: 'Close other tabs', enabled: others(m, id, i).some(id => !i.strip.find(t => t.id === id)?.pinned), click: run('close-others') },
      { label: 'Close tabs to the right', enabled: rightOf(m, id, i).some(id => !i.strip.find(t => t.id === id)?.pinned), click: run('close-right') }
    ]
  );
}

/** §311: Peer-window submenu items for melding tabs/groups into another open window of the same profile. */
function peerWindowItems(P, m, getIds, group) {
  if (!P || P.incognito || !appCtx?.windowsOf) return [];
  const all = appCtx.windowsOf(P).filter(X => X.tabs && (!X.win || !X.win.isDestroyed()));
  const srcW = all.find(X => X.tabs === m);
  if (!srcW) return [];
  return all.filter(X => X !== srcW).map((dstW, idx) => {
    const act = dstW.tabs.activeId(), list = dstW.tabs.list ? dstW.tabs.list().tabs : Object.values(dstW.tabs.listAll().spaces).flatMap(x => x.tabs), cur = list.find(t => t.id === act) || list.find(t => !t.homeItem);
    const count = remainingNonHome(dstW.tabs), title = cur?.title ? cut(cur.title, 28) : 'Window';
    return {
      label: `Window ${idx + 2} · ${title} (${count === 1 ? '1 tab' : count + ' tabs'})`,
      click: () => {
        const ids = getIds();
        if (ids.length) quiet(moveToWindow(P, srcW, dstW, ids, { group }));
      }
    };
  });
}

/**
 * §190 / §311: the menu for several tabs picked in the strip (⌘-click, Shift-click): pin, mute, group, bookmark,
 * move to another/new window, close. The same model calls as the single-tab menu; every click re-checks existence.
 */
function selectionItems(m, ids, P) {
  const rows = new Map(Object.values(m.listAll().spaces).flatMap(x => x.tabs).map(t => [t.id, t]));
  const picked = [...new Set(ids)].filter(id => m.has(id) && rows.has(id) && !rows.get(id).homeItem);
  if (picked.length < 2) return [];
  const tabs = n => n === 1 ? '1 tab' : n + ' tabs', alive = () => picked.filter(id => m.has(id));
  const live = fn => () => { const now = alive(); if (now.length) fn(now); };
  const loose = picked.filter(id => !rows.get(id).pinned), oneSpace = new Set(picked.map(id => m.spaceOf(id))).size === 1;
  const pages = picked.filter(id => web(rows.get(id)) && /^https?:\/\//i.test(rows.get(id).url));
  const webPicked = picked.filter(id => web(rows.get(id)));
  const allPinned = picked.every(id => rows.get(id).pinned);
  const allMuted = webPicked.length > 0 && webPicked.every(id => rows.get(id).muted);
  const units = now => [...new Set(now.flatMap(id => unitOf(m, id)))], first = info(m, picked[0]);
  const W = appCtx?.windowsOf?.(P)?.find(x => x.tabs === m);
  const peers = !P || P.incognito ? [] : peerWindowItems(P, m, () => units(alive()), null);
  return sections(
    require('./tab-collect').compareItems(P, m, pages, W), // §201
    [
      { label: allPinned ? `Unpin ${tabs(picked.length)}` : `Pin ${tabs(picked.length)}`, click: live(now => { for (const id of now) m.pin(id, !allPinned); }) },
      ...(webPicked.length ? [{ label: allMuted ? `Unmute ${tabs(webPicked.length)}` : `Mute ${tabs(webPicked.length)}`, click: live(now => { for (const id of now) if (web(rows.get(id) || {})) m.setMuted(id, !allMuted); }) }] : []),
      ...(loose.length > 1 && oneSpace ? [{ label: `Add ${tabs(loose.length)} to new group`, click: live(now => editGroup(P, m.group(now.filter(id => !rows.get(id).pinned)))) }] : []),
      ...(pages.length && !P?.incognito ? [{ label: `Bookmark ${tabs(pages.length)}`, click: live(now => {
        const b = require('./bookmarks').of(P), all = new Map(Object.values(m.listAll().spaces).flatMap(x => x.tabs).map(t => [t.id, t]));
        for (const id of now) {
          const t = all.get(id), r = t && web(t) && /^https?:\/\//i.test(t.url) && b.add({ url: t.url, title: t.title, space: t.space });
          if (r?.error === 'write-failed') return pc(P)?.notify?.({ title: 'Epoch · Bookmarks', body: r.message });
        }
      }) }] : [])
    ],
    !P || P.incognito ? [] : [
      { label: `Move ${tabs(picked.length)} to new window`, enabled: !!first && !refuseMove(P, m, units(picked), first.total), click: live(now => quiet(moveOut(P, m, units(now), pc(P)))) },
      ...(peers.length ? [{ label: `Move ${tabs(picked.length)} to window`, enabled: !heldTabs(P).some(x => units(picked).includes(x)), submenu: peers }] : [])
    ],
    [{ label: `Close ${tabs(picked.length)}`, click: live(now => quiet(closeMany(P, m, now))) }]
  );
}

/** The group label's menu (27.7). Every click re-checks that the group still exists. */
function groupMenuItems(m, gid, P) {
  const g = m.groupOf(gid);
  if (!g) return [];
  const live = fn => () => { const x = m.groupOf(gid); if (x) fn(x); };
  const i = g.tabs.length ? info(m, g.tabs[0]) : null;
  const peers = !P || P.incognito ? [] : peerWindowItems(P, m, () => (m.groupOf(gid)?.tabs || []), g);
  return [
    { label: 'Rename…', click: live(() => editGroup(P, gid)) },
    { label: 'Colour', submenu: COLORS.map(c => ({ label: c.name, type: 'radio', checked: c.hex === g.color, click: live(() => m.updateGroup(gid, { color: c.hex })) })) },
    { label: 'Ungroup', click: live(() => m.dissolveGroup(gid)) },
    // the active tab closes last, so no other tab of the group is shown (and loaded) on the way
    { label: 'Close group', click: live(x => { const a = m.activeId(); quiet(closeMany(P, m, [...x.tabs.filter(t => t !== a), ...x.tabs.filter(t => t === a)])); }) },
    ...(!P || P.incognito ? [] : [
      { label: 'Move group to new window', enabled: !refuseMove(P, m, g.tabs, i ? i.total : 0, 'group'), click: live(() => moveGroupOut(P, m, gid, pc(P))) },
      ...(peers.length ? [{ label: 'Move group to window', enabled: !heldTabs(P).some(x => g.tabs.includes(x)), submenu: peers }] : [])
    ]),
    { label: g.collapsed ? 'Expand group' : 'Collapse group', click: live(x => m.updateGroup(gid, { collapsed: !x.collapsed })) }
  ];
}

function show(template, meta) {
  const win = meta.ctx && meta.ctx.win ? meta.ctx.win() : null;
  if (popup) popup(template, win);
  else require('electron').Menu.buildFromTemplate(template).popup(win ? { window: win } : {});
}

/** IPC (27.11): tabs:act and groups:menu (shell), each on the sender's window. */
function register(ctx) {
  appCtx = ctx;
  if (ctx.isTest && !popup) popup = t => { lastMenu = t; }; // never a real menu in a test
  ctx.handle('tabs:act', (p, meta) => act(meta.profile, tabsOf(meta.profile), p.op, { id: p.id, text: p.text, ctx: meta.ctx }));
  ctx.handle('tabs:close-many', async (p, meta) => {
    const m = tabsOf(meta.profile);
    if (!m) return NO_TAB;
    if (!Array.isArray(p.ids) || !p.ids.length || p.ids.length > 500 || p.ids.some(x => !Number.isInteger(x))) return BAD;
    return { ok: true, closed: await closeMany(meta.profile, m, p.ids) };
  });
  ctx.handle('groups:menu', (p, meta) => {
    const m = tabsOf(meta.profile);
    if (!m) return NO_TAB;
    if (!Number.isInteger(p.group)) return BAD;
    if (!m.groupOf(p.group)) return NO_GROUP;
    show(groupMenuItems(m, p.group, meta.profile), meta);
    return { ok: true };
  });
}

/** Tests: fn(template, win) instead of the real menu (null: back to the real one; under ctx.isTest the default records). */
function _setPopup(fn) { popup = typeof fn === 'function' ? fn : null; }

module.exports = { CHAT_TOOLS, chatTurn, OPS, act, preview, menuItems, selectionItems, groupMenuItems, moveGroupOut, moveOut, moveToWindow, transferTabs, refuseMove, remainingNonHome, closeMany, unitOf, register, _setPopup, _lastMenu: () => lastMenu, _popup: () => popup };

// node tab-actions.js (npm run check): every op, both menus and both handlers against fake managers and a fake newWindow.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const { PALETTE } = require('./profiles');
  const HOME = 'file:///home.html', calls = [];
  // a fake TabManager: tabs in strip order (all spaces), groups, one optional pair; every change recorded as [name, ...args]
  let made = 100;
  const fake = (spec = [], gs = []) => {
    const f = { tabs: spec.map(t => ({ space: 'home', title: 'Tab ' + t.id, url: `https://t${t.id}.example/`, ...t })), gs: new Map(gs.map(g => [g.id, { name: '', color: PALETTE[0], collapsed: false, ...g }])), active: null, pair: null, log: [] };
    f.active = f.tabs.length ? f.tabs[0].id : null;
    const rec = (...a) => { f.log.push(a); calls.push(a); };
    const T = id => f.tabs.find(t => t.id === id);
    const strip = sp => f.tabs.filter(t => t.space === sp);
    const state = t => { const { live, entries, index, ...s } = t; return { ...s, ...(t.url === 'epoch://home' ? { isHome: true } : {}) }; };
    const groupsIn = sp => [...new Set(strip(sp).map(t => t.group).filter(g => g != null))].map(id => ({ id, ...f.gs.get(id) }));
    Object.assign(f, {
      currentSpace: () => 'home', isOwnerTyping: id => !!T(id)?.typing,
      has: id => !!T(id), activeId: () => f.active, spaceOf: id => (T(id) ? T(id).space : null),
      activate: id => { rec('activate', id); if (T(id)) f.active = id; return !!T(id); },
      listAll: () => ({ current: 'home', spaces: Object.fromEntries(['home', 'work'].map(sp => [sp, { tabs: strip(sp).map(state), groups: groupsIn(sp) }])) }),
      wcOf: id => { const t = T(id); return t && { getURL: () => (t.live === false || t.url === 'epoch://home' ? '' : t.url),
        navigationHistory: { getAllEntries: () => t.entries || [{ url: t.url, title: t.title }], getActiveIndex: () => t.index ?? (t.entries || [0]).length - 1 } }; },
      normalizeInput: u => (u === 'epoch://home' ? { ok: true, url: HOME, home: true } : /^epoch:\/\//.test(u) ? { ok: true, url: 'file:///' + u.slice('epoch://'.length) + '.html' } : /^https?:/.test(u) ? { ok: true, url: u } : { ok: false, error: 'blocked-url' }),
      create: o => { rec('create', o); const id = ++made, url = o.view ? o.view.url : !o.url || o.url === HOME ? 'epoch://home' : o.url;
        f.tabs.push({ id, space: o.space || 'home', title: 'New', url, ...(o.history ? { entries: o.history.entries, index: o.history.index } : {}), ...(o.view ? { muted: o.view.muted } : {}) }); if (o.activate !== false || f.active == null) f.active = id; return id; },
      close: (id, o) => { rec('close', id, ...(o ? [o] : [])); if (!T(id)) return false; f.tabs = f.tabs.filter(t => t.id !== id); if (f.pair && [f.pair.left, f.pair.right].includes(id)) f.pair = null; if (f.active === id) f.active = f.tabs.length ? f.tabs[0].id : null; return true; },
      detach: id => { rec('detach', id); const t = T(id); if (!t || t.internal) return null; f.close(id); f.log.pop(); calls.pop(); return { url: t.url, muted: t.muted, from: id }; },
      reload: id => rec('reload', id),
      pin: (id, on) => { rec('pin', id, on); const t = T(id); if (on) { t.pinned = true; delete t.group; } else delete t.pinned; f.tabs = [...f.tabs.filter(x => x.pinned), ...f.tabs.filter(x => !x.pinned)]; return true; },
      group: (ids, o = {}) => { rec('group', ids, o); const mine = ids.filter(x => T(x) && !T(x).pinned); if (!mine.length) return null;
        const gid = o.restoreId ?? ++made; f.gs.set(gid, { name: o.name || '', color: o.color || PALETTE[0], collapsed: o.collapsed === true }); for (const x of mine) T(x).group = gid; return gid; },
      addToGroup: (ids, gid) => { rec('addToGroup', ids, gid); for (const x of ids) if (!T(x).pinned) T(x).group = gid; return true; },
      ungroup: ids => { rec('ungroup', ids); for (const x of ids) delete T(x).group; return true; },
      dissolveGroup: gid => { rec('dissolveGroup', gid); for (const t of f.tabs) if (t.group === gid) delete t.group; return f.gs.delete(gid); },
      updateGroup: (gid, p) => { rec('updateGroup', gid, p); Object.assign(f.gs.get(gid), p); return { id: gid, ...f.gs.get(gid) }; },
      groupOf: gid => { const tabs = f.tabs.filter(t => t.group === gid).map(t => t.id); return f.gs.has(gid) && tabs.length ? { id: gid, ...f.gs.get(gid), space: T(tabs[0]).space, tabs } : null; },
      setMuted: (id, on) => { rec('setMuted', id, on); const t = T(id); if (!t || t.internal || t.url === 'epoch://home') return false; t.muted = on || undefined; return true; },
      move: (id, index, o = {}) => { rec('move', id, index, o); const t = T(id), rest = f.tabs.filter(x => x !== t), sp = rest.filter(x => x.space === t.space);
        rest.splice(sp[index] ? rest.indexOf(sp[index]) : rest.length, 0, t); f.tabs = rest; if (o.group !== undefined) { if (o.group == null) delete t.group; else t.group = o.group; } return true; },
      canMove: (id, dir) => { const sp = strip(T(id).space), i = sp.indexOf(T(id)); return dir < 0 ? i > 0 : i < sp.length - 1; },
      moveBy: (id, dir) => rec('moveBy', id, dir),
      splitOf: id => (f.pair && [f.pair.left, f.pair.right].includes(id) ? { ...f.pair } : null),
      split: (a, b, o) => { rec('split', a, b, o); f.pair = { left: a, right: b, ratio: o && o.ratio || 0.5 }; return { ok: true, left: a, right: b }; },
      swapSplit: id => { rec('swapSplit', id); [f.pair.left, f.pair.right] = [f.pair.right, f.pair.left]; return true; }
    });
    return f;
  };
  const P = { id: 'aaaaaaaa' }, INC = { id: 'iiiiiiii', incognito: true };
  const wins = [], sent = [];
  let busy = [], taskState = 'running', refuseWindow = null;
  const pctx = { send: (ch, d) => sent.push([ch, d]), win: () => 'the window',
    newWindow: (Q, fill) => { if (Q.incognito) return INCOGNITO; if (refuseWindow) return refuseWindow; const n = fake(); n.active = null; fill(n); if (n.active == null) n.create({}); wins.push(n); return { ok: true }; } };
  tasksOf = () => busy.map(tabs => ({ state: taskState, tabs }));
  const batches = []; remember = (Q, b) => batches.push([Q, b]);
  let M = null;
  tabsOf = Q => (Q === P || Q === INC ? M : null);
  const h = {};
  register({ isTest: true, handle: (ch, fn) => { h[ch] = fn; }, forProfile: () => pctx });
  assert.deepEqual(Object.keys(h).sort(), ['groups:menu', 'tabs:act', 'tabs:close-many']);
  const call = (p, Q = P) => h['tabs:act'](p, { profile: Q, ctx: pctx });
  const names = log => log.map(c => c[0]);
  const labels = t => t.map(i => (i.type === 'separator' ? '-' : i.label));
  const G = PALETTE[1];

  (async () => {
    // bad payloads and gone tabs change nothing
    M = fake([{ id: 1 }, { id: 2 }]);
    for (const p of [{ op: 'nope' }, { op: 'pin', id: '1' }, { op: 'pin', id: 1.5 }, { op: 'group', text: 3 }, { op: 'group', text: 'x'.repeat(201) }])
      assert.equal((await call(p)).error, 'bad-input', JSON.stringify(p));
    assert.equal((await call({ op: 'pin', id: 9 })).error, 'no-tab');
    assert.equal((await call({ op: 'pin' }, { id: 'other' })).error, 'no-tab', 'a profile with no window');
    M.active = null; assert.equal((await call({ op: 'pin' })).error, 'no-tab', 'no active tab');
    assert.equal(M.log.length, 0);

    // pin, unpin, reload, mute: the active tab when id is omitted
    M = fake([{ id: 1 }, { id: 2 }, { id: 3, url: 'epoch://home' }, { id: 4, url: 'epoch://settings', internal: 'settings' }]);
    assert.deepEqual(await call({ op: 'pin' }), { ok: true }); assert.deepEqual(M.log.at(-1), ['pin', 1, true]);
    assert.deepEqual(await call({ op: 'unpin', id: 1 }), { ok: true }); assert.deepEqual(M.log.at(-1), ['pin', 1, false]);
    assert.deepEqual(await call({ op: 'reload', id: 2 }), { ok: true }); assert.deepEqual(M.log.at(-1), ['reload', 2]);
    assert.deepEqual(await call({ op: 'mute', id: 2 }), { ok: true, muted: true });
    assert.deepEqual(await call({ op: 'unmute', id: 2 }), { ok: true, muted: false });
    for (const id of [3, 4]) assert.equal((await call({ op: 'mute', id })).error, 'no-page', 'the start page and Epoch pages are not muted');
    assert.equal(names(M.log).filter(n => n === 'setMuted').length, 2, 'never asked for a page that is not a web tab');

    // duplicate: right after the unit, same pin and group, history (at most 100 entries around the current one), active
    const entries = Array.from({ length: 150 }, (_, k) => ({ url: `https://t2.example/${k}`, title: 'p' + k }));
    M = fake([{ id: 1, pinned: true }, { id: 2, group: 7, entries }, { id: 3, group: 7 }, { id: 5 }, { id: 6, url: 'epoch://home', homeItem: true, pinned: true }, { id: 8, url: 'epoch://chat', internal: 'chat' }, { id: 9, live: false }], [{ id: 7, color: G }]);
    let r = await call({ op: 'duplicate', id: 2 });
    assert.ok(r.ok && Number.isInteger(r.id));
    const cr = M.log.find(c => c[0] === 'create')[1];
    assert.equal(cr.url, 'https://t2.example/'); assert.equal(cr.activate, false);
    assert.equal(cr.history.entries.length, 100); assert.equal(cr.history.index, 99); assert.equal(cr.history.entries[99].url, entries[149].url);
    assert.deepEqual(M.log.find(c => c[0] === 'move'), ['move', r.id, 2, { group: 7 }], 'after tab 2 (index 2 of the strip without it), in group 7');
    assert.deepEqual(M.tabs.map(t => t.id).slice(0, 3), [1, 2, r.id]); assert.equal(M.active, r.id);
    M.close(r.id); M.log.length = 0; M.pair = { left: 2, right: 3, ratio: 0.5 };
    r = await call({ op: 'duplicate', id: 2 });
    assert.equal(M.log.find(c => c[0] === 'move')[2], 3, 'after the whole split pair');
    M.pair = null; M.log.length = 0;
    r = await call({ op: 'duplicate', id: 1 });
    assert.deepEqual(names(M.log), ['create', 'pin', 'move', 'activate'], 'a pinned tab: pinned, then placed');
    assert.deepEqual(M.log[2], ['move', r.id, 1, {}]);
    M.log.length = 0; r = await call({ op: 'duplicate', id: 6 });
    assert.equal(r.error, 'bad-input'); assert.equal(M.log.length, 0, 'the fixed Home cannot be duplicated');
    for (const op of ['unpin', 'pin', 'mute', 'move-window', 'group', 'split-left', 'split-right']) assert.equal((await call({ op, id: 6 })).error, 'bad-input', op);
    assert.deepEqual(labels(menuItems(M, 6, P)), ['Reload'], 'Home exposes no unavailable actions');
    M.log.length = 0; r = await call({ op: 'duplicate', id: 9 });
    assert.ok(r.ok && M.log[0][1].url === 'https://t9.example/' && !M.log[0][1].history, 'a tab never loaded: its address, no history');
    M.log.length = 0;
    assert.equal((await call({ op: 'duplicate', id: 8 })).error, 'bad-input', 'one of each Epoch page per space'); assert.equal(M.log.length, 0);

    // close others / to the right: never pinned tabs, never the unit, other spaces untouched; the tab ends up active
    const strip6 = () => fake([{ id: 1, pinned: true }, { id: 2 }, { id: 3, group: 7 }, { id: 4, group: 7 }, { id: 5 }, { id: 6, pinned: true }, { id: 10, space: 'work' }], [{ id: 7 }]);
    M = strip6(); M.pair = { left: 3, right: 4, ratio: 0.5 }; M.active = 5;
    assert.deepEqual(await call({ op: 'close-others', id: 3 }), { ok: true, closed: 2 });
    assert.deepEqual(M.log, [['activate', 3], ['close', 2, { quiet: true }], ['close', 5, { quiet: true }]], 'active first, so no neighbour is shown on the way');
    assert.deepEqual([batches.at(-1)[0], batches.at(-1)[1].map(({ id, history, ...t }) => t)], [P, [{ title: 'Tab 2', url: 'https://t2.example/', space: 'home', at: 1 }, { title: 'Tab 5', url: 'https://t5.example/', space: 'home', at: 4 }]], 'one ⌘⇧T entry: each tab\'s address and place');
    assert.deepEqual(M.tabs.map(t => t.id), [1, 3, 4, 6, 10]);
    M = strip6(); M.active = 4;
    assert.deepEqual(await call({ op: 'close-right', id: 2 }), { ok: true, closed: 3 });
    assert.deepEqual(M.log, [['activate', 2], ['close', 3, { quiet: true }], ['close', 4, { quiet: true }], ['close', 5, { quiet: true }]]);
    assert.deepEqual(batches.at(-1)[1].map(t => [t.at, t.group && t.group.id]), [[2, 7], [3, 7], [4, undefined]], 'grouped tabs keep their group for the reopen');
    M = strip6(); M.active = 6;
    assert.deepEqual(await call({ op: 'close-right', id: 1 }), { ok: true, closed: 4 }, 'from a pinned tab: every unpinned tab');
    assert.ok(!names(M.log).includes('activate'), 'the active tab stays when it is not closed');
    M = strip6();
    assert.deepEqual(await call({ op: 'close-right', id: 5 }), { ok: true, closed: 0 });
    assert.ok(M.tabs.some(t => t.id === 6), 'a pinned tab after it stays');

    // Refuse the action before closing anything if even an empty stack would drop a tab.
    {
      M = strip6();
      const before = batches.length, limit = require('./nav-extras').MAX_REOPEN;
      assert.equal(closeMany(P,M,Array.from({length:limit+1},(_,i)=>i)),0);
      assert.equal(batches.length,before);
      assert.equal(M.log.length,0);
      assert.match(sent.at(-1)[1].message,/smaller selection/);
    }
    // A bad renderer loses only optional history; every removed tab enters one batch.
    {
      M = fake([1, 2, 3, 4, 5, 6].map(id => ({ id, group: 7 })), [{ id: 7, name: 'Research', color: G }]);
      const wcOf = M.wcOf, close = M.close, before = batches.length;
      M.close = (id, o) => { if (id === 2) throw Error('stale view'); const r = close(id, o); if (id === 3) throw Error('native teardown'); return r; };
      M.wcOf = id => { if (id === 4) throw Error('destroyed contents'); const wc = wcOf(id); if (id === 5) wc.navigationHistory.getAllEntries = () => { throw Error('destroyed history'); }; return wc; };
      sent.length = 0;
      assert.equal(closeMany(P, M, [1, 2, 3, 4, 5, 6]), 5);
      assert.deepEqual(M.tabs.map(t => t.id), [2]);
      assert.equal(batches.length, before + 1);
      assert.deepEqual(batches.at(-1)[1].map(t => [t.id, t.at, t.group.name, t.group.color]), [1, 3, 4, 5, 6].map(id => [id, id - 1, 'Research', G]));
      assert.equal(sent.at(-1)[0], 'listen:error'); assert.match(sent.at(-1)[1].message, /could not be closed/);
    }
    {
      M = fake([{ id: 1 }, { id: 2 }]);
      const nav = require('./nav-extras'), snapshot = nav.snapshotTab, before = batches.length;
      nav.snapshotTab = () => null;
      try { assert.equal(closeMany(P, M, [2]), 0); } finally { nav.snapshotTab = snapshot; }
      assert(M.has(2), 'a tab without a recoverable snapshot stays open'); assert.equal(batches.length, before);
      assert.match(sent.at(-1)[1].message, /reopening/);
    }
    // §457: a page with something unsaved asks before several tabs close: Stay closes none, Leave closes all as one entry
    {
      let stay = true; const asked = [];
      const form = () => { M = fake([{ id: 1 }, { id: 2 }, { id: 3, unsaved: true }, { id: 4, unsaved: true, pinned: true }]);
        M.mayLeavePages = ids => ids.some(id => M.tabs.find(t => t.id === id)?.unsaved);
        M.isOwnerTyping = id => id === 3 && M.active === 3; // typed in, then left behind
        M.leavePages = async ids => { const back = M.active; for (const t of M.tabs) if (ids.includes(t.id) && t.unsaved) { asked.push(t.id); M.active = t.id; if (stay) return false; t.unsaved = false; } M.active = back; return true; }; };
      form(); const before = batches.length;
      assert.equal(await closeMany(P, M, [2, 3, 4]), 0); assert.deepEqual(M.tabs.map(t => t.id), [1, 2, 3, 4]); assert.equal(batches.length, before); assert.deepEqual(asked, [3], 'a pinned tab stays, so it is not asked');
      M.active = 1; const kept = chatTurn(P, M, { tainted: () => false });
      await assert.rejects(kept.call('close_tabs', { ids: [2, 3] }), /owner stayed/); await assert.rejects(kept.call('close_tabs', { ids: [2] }), /declined/); assert.equal(M.tabs.length, 4, 'nor does chat close them');
      stay = false; M.active = 1;
      assert.equal(await closeMany(P, M, [2, 3, 4]), 2); assert.deepEqual(M.tabs.map(t => t.id), [1, 4]); assert.equal(batches.length, before + 1); assert.equal(M.active, 1, 'back on the tab the owner was on');
      form(); assert.deepEqual(await call({ op: 'close-others', id: 1 }), { ok: true, closed: 2 });
      form(); assert.equal((await chatTurn(P, M, { tainted: () => false }).call('close_tabs', { ids: [2, 3] })).closed, 2);
      form(); const once = M.leavePages; M.leavePages = async ids => { const ok = await once(ids); M.leavePages = once; M.tabs.find(t => t.id === 3).unsaved = true; return ok; };
      asked.length = 0; assert.equal((await chatTurn(P, M, { tainted: () => false }).call('close_tabs', { ids: [2, 3] })).closed, 2, 'typed in again meanwhile: asked again, and chat hears how many closed'); assert.deepEqual(asked, [3, 3]);
    }
    for (const op of ['close-others', 'close-right', 'group']) {
      M = fake([{ id: 0 }, { id: 1, pinned: true, group: 7 }, ...[2, 3, 4, 5, 6].map(id => ({ id, group: 7 }))], [{ id: 7 }]);
      M.active = 2; M.isOwnerTyping = id => id === 2 && M.active === 2;
      const tasks = tasksOf;
      tasksOf = () => [{ state: 'running', tabs: [3] }, { state: 'paused', tabs: [4] }, { state: 'ended', tabs: [5] }];
      sent.length = 0;
      try {
        if (op === 'group') groupMenuItems(M, 7, P).find(i => i.label === 'Close group').click();
        else assert.deepEqual(await call({ op, id: 0 }), { ok: true, closed: 3 });
      } finally { tasksOf = tasks; }
      assert.deepEqual(M.tabs.map(t => t.id), [0, 1, 2, 3], op + ': only pinned, typing and running-task tabs stay');
      assert.equal(M.active, 2, 'typing protection is checked before switching tabs');
      assert.equal(sent.at(-1)[0], 'listen:error');
      for (const reason of ['pinned', 'typing', 'agent']) assert(sent.at(-1)[1].message.includes(reason));
    }
    for (const state of ['running', 'pausing', 'paused', 'ended']) {
      M = fake([{ id: 1, group: 7 }, { id: 2, group: 7 }], [{ id: 7 }]); busy = [[2]]; taskState = state;
      const edit = chatTurn(P, M, { tainted: () => false });
      if (state === 'running' || state === 'pausing') await assert.rejects(edit.call('close_group', { group: 7 }), /agent/);
      else assert.equal((await edit.call('close_group', { group: 7 })).closed, 2, state + ' tasks do not hold a group open');
    }
    busy = []; taskState = 'running';

    // move to new window: refusals first (nothing moves), then live pages move, the start page reopens, pins and pairs stay
    M = fake([{ id: 1 }, { id: 2 }]);
    assert.equal((await call({ op: 'move-window', id: 1 }, INC)).error, 'incognito');
    busy = [[2]]; for (taskState of ['paused', 'pausing', 'running']) assert.deepEqual(await call({ op: 'move-window', id: 2 }), BUSY, taskState); busy = []; // §457: a paused task goes on in this window
    M = fake([{ id: 1 }, { id: 10, space: 'work' }]); M.pair = null;
    M.pair = { left: 1, right: 10, ratio: 0.4 };
    r = await call({ op: 'move-window', id: 1 });
    assert.deepEqual([r.error, r.message], ['bad-input', 'this split holds every tab in this window']);
    M = fake([{ id: 1 }]);
    assert.deepEqual((await call({ op: 'move-window' })).message, 'this is the only tab in this window');
    M = fake([{ id: 1 }, { id: 2 }]); refuseWindow = { ok: false, error: 'bad-input', message: 'a profile has at most 8 windows' };
    assert.equal((await call({ op: 'move-window', id: 2 })).message, 'a profile has at most 8 windows'); refuseWindow = null;
    assert.equal(M.log.length, 0, 'nothing moved');
    assert.equal(wins.length, 0);
    M = fake([{ id: 1 }, { id: 2, pinned: true, muted: true }, { id: 3, url: 'epoch://home' }, { id: 4, live: false }, { id: 5 }]);
    M.pair = { left: 2, right: 3, ratio: 0.3 }; M.active = 3;
    assert.deepEqual(await call({ op: 'move-window', id: 2 }), { ok: true });
    let n = wins.at(-1);
    assert.deepEqual(M.log, [['detach', 2], ['close', 3, { quiet: true }]], 'the page moves live; the start page closes quietly here');
    assert.deepEqual(names(n.log), ['create', 'setMuted', 'pin', 'create', 'split', 'activate'], 'its mute goes along (a page still loading reopens by its address)');
    assert.deepEqual(n.log[0][1], { view: { url: 'https://t2.example/', muted: true, from: 2 }, url: 'https://t2.example/', space: 'home', activate: false });
    assert.deepEqual(n.log[3][1], { url: HOME, space: 'home', activate: false, lazy: false });
    const [, a2, a3] = n.log[4];
    assert.deepEqual(n.log[4][3], { ratio: 0.3, activate: false }); assert.deepEqual(n.log[5], ['activate', a3], 'the side that was active');
    assert.ok(n.tabs.find(t => t.id === a2).pinned && n.tabs.find(t => t.id === a2).muted, 'pinned and muted there');
    M.log.length = 0;
    assert.deepEqual(await call({ op: 'move-window', id: 4 }), { ok: true });
    n = wins.at(-1);
    assert.deepEqual(M.log, [['close', 4, { quiet: true }]], 'a tab never loaded opens by its address');
    M.tabs.find(t => t.id === 5).live = false; M.tabs.find(t => t.id === 5).muted = true;
    assert.deepEqual(await call({ op: 'move-window', id: 5 }), { ok: true });
    assert.deepEqual([M.log.at(-1), wins.at(-1).log[1]], [['close', 5, { quiet: true }], ['setMuted', wins.at(-1).tabs.find(t => t.url === 'https://t5.example/').id, true]], 'a page not committed yet reopens there by its address, muted too');
    assert.equal(n.log[0][1].url, 'https://t4.example/');
    M = fake([{ id: 1 }, { id: 2, space: 'work' }]);
    assert.deepEqual(await call({ op: 'move-window', id: 2 }), { ok: true });
    assert.equal(wins.at(-1).log[0][1].space, 'work', 'its own space there');

    // /group: every word in the title or the address (no scheme), any case, pinned tabs skipped; a group of that name gains them
    M = fake([{ id: 1, pinned: true, title: 'YouTube home', url: 'https://www.youtube.com/' }, { id: 2, title: 'Cats - YouTube', url: 'https://www.youtube.com/watch?v=1' },
      { id: 3, title: 'News', url: 'https://news.example/' }, { id: 4, title: 'Music', url: 'https://music.youtube.com/', group: 7 }, { id: 5, title: 'https', url: 'https://x.example/' }], [{ id: 7, name: 'Old', color: G }]);
    r = await call({ op: 'group', text: '  YouTube  ' });
    assert.ok(r.ok && r.count === 2 && r.group.name === 'YouTube' && r.group.color === PALETTE[0] && r.group.collapsed === false, JSON.stringify(r));
    assert.deepEqual(M.log.at(-1), ['group', [2, 4], { name: 'YouTube' }], 'pinned skipped; a grouped tab moves over');
    M.log.length = 0;
    M.tabs.push({ id: 6, space: 'home', title: 'more youtube', url: 'https://y.example/' });
    r = await call({ op: 'group', text: 'youtube' });
    assert.deepEqual(M.log, [['addToGroup', [6], r.group.id]], 'the group of that name (any case) gains the new one only');
    assert.equal(r.count, 3);
    assert.deepEqual((await call({ op: 'group', text: 'youtube cats' })).count, 1, 'every word');
    assert.equal((await call({ op: 'group', text: 'https' })).count, 1, 'the scheme is not part of the address');
    M.tabs.push({ id: 11, space: 'home', title: 'Pinned only', url: 'https://pinned.example/', pinned: true });
    assert.equal((await call({ op: 'group', text: 'pinned only' })).message, 'the tabs that match are pinned, and pinned tabs stay out of groups');
    M.tabs.pop();
    r = await call({ op: 'group', text: 'nothing here' });
    assert.deepEqual([r.error, r.message], ['not-found', 'no tab here matches “nothing here”']);
    M = fake([{ id: 1, title: 'x'.repeat(30) + ' ' + 'y'.repeat(30) }, { id: 2 }]);
    r = await call({ op: 'group', text: 'x'.repeat(30) + ' ' + 'y'.repeat(30) });
    assert.equal(r.group.name, 'x'.repeat(30) + ' ' + 'y'.repeat(9), 'the name is cut to 40');
    r = await call({ op: 'group', text: 'qq\u0007\tzz' });
    assert.ok(r.error === 'not-found' && r.message === 'no tab here matches “qq zz”', 'control characters are never part of a name');
    r = await call({ op: 'group', text: 'qq\u202ezz\u2028' });
    assert.ok(r.error === 'not-found' && r.message === 'no tab here matches “qq zz”', 'nor bidi controls or line separators');
    M = fake([{ id: 1 }, { id: 2, pinned: true }]);
    r = await call({ op: 'group' }); assert.ok(r.ok && r.count === 1 && r.group.name === ''); assert.deepEqual(M.log.at(-1), ['group', [1], {}]);
    assert.equal((await call({ op: 'group', id: 2 })).error, 'bad-input', 'a pinned tab stays out');
    M.group = () => null; assert.equal((await call({ op: 'group', id: 1 })).error, 'bad-input', 'the space is full');

    // /ungroup: this tab's group, or by name (an unnamed one by "<Colour> group")
    M = fake([{ id: 1, group: 7 }, { id: 2, group: 7 }, { id: 3, group: 8 }, { id: 4 }], [{ id: 7, name: 'Work' }, { id: 8, color: G }]);
    assert.deepEqual(await call({ op: 'ungroup', id: 2 }), { ok: true, count: 2 }); assert.deepEqual(M.log.at(-1), ['dissolveGroup', 7]);
    assert.deepEqual(await call({ op: 'ungroup', id: 4, text: 'blue GROUP' }), { ok: true, count: 1 }); assert.deepEqual(M.log.at(-1), ['dissolveGroup', 8]);
    assert.equal((await call({ op: 'ungroup', id: 4 })).message, 'this tab is in no group');
    assert.equal((await call({ op: 'ungroup', text: 'work' })).error, 'not-found');

    // split sides: a member goes to that side of its pair; another tab takes that side of the split on screen
    M = fake([{ id: 1 }, { id: 2 }, { id: 3 }]);
    assert.equal((await call({ op: 'split-left', id: 3 })).error, 'not-found', 'no split on screen');
    M.pair = { left: 1, right: 2, ratio: 0.4 }; M.active = 1;
    assert.deepEqual(await call({ op: 'split-left', id: 1 }), { ok: true }); assert.equal(M.log.length, 0, 'already there');
    await call({ op: 'split-left', id: 2 }); assert.deepEqual(M.log.at(-1), ['swapSplit', 2]);
    M.pair = { left: 1, right: 2, ratio: 0.4 };
    await call({ op: 'split-right', id: 3 }); assert.deepEqual(M.log.at(-1), ['split', 1, 3, { ratio: 0.4, focus: 'right' }]);
    M.pair = { left: 1, right: 2, ratio: 0.4 }; M.log.length = 0;
    await call({ op: 'split-left', id: 3 }); assert.deepEqual(M.log.at(-1), ['split', 3, 2, { ratio: 0.4, focus: 'left' }]);
    assert.deepEqual(M.log.slice(0, 2), [['pin', 3, false], ['move', 3, 0, { group: null }]], 'the tab coming in takes the staying side\'s pin and group, at the old left\'s place');
    M = fake([{ id: 1, group: 7 }, { id: 2, group: 7 }, { id: 3, pinned: true }], [{ id: 7 }]); M.pair = { left: 1, right: 2, ratio: 0.5 }; M.active = 1;
    await call({ op: 'split-left', id: 3 });
    assert.deepEqual(M.log.slice(0, 3), [['pin', 3, false], ['move', 3, 0, { group: 7 }], ['split', 3, 2, { ratio: 0.5, focus: 'left' }]], 'a pinned tab dropped on a grouped pair\'s left: unpinned, in that group');

    // the tab menu: items only when they apply, in 27.7's order; split.js's rows in the middle
    const SPLIT = [{ label: 'Split with…', submenu: [] }];
    M = fake([{ id: 1, pinned: true }, { id: 2 }, { id: 3, group: 7 }, { id: 4, url: 'epoch://home' }, { id: 5, url: 'epoch://settings', internal: 'settings' }], [{ id: 7, name: '<b>Research</b> & more, a long name over forty' }]);
    let t = menuItems(M, 2, P, { split: SPLIT });
    assert.deepEqual(labels(t), ['Reload', 'Add to sidebar…', 'Install as app…', 'Duplicate', 'Snooze', 'Pin tab', 'Mute tab', '-', 'Add to new group', 'Add to group', '-', 'Split with…', '-',
      'Move left', 'Move right', 'Move to new window', '-', 'Close tab', 'Close other tabs', 'Close tabs to the right']);
    assert.deepEqual(t.find(i => i.label === 'Add to group').submenu.map(i => i.label), ['<b>Research</b> & more, a long name ove…'], 'plain text, cut to 40');
    assert.equal(t.find(i => i.label === 'Add to group').submenu[0].label.length, 40);
    assert.deepEqual(['Move left','Move right','Move to new window','Close other tabs','Close tabs to the right'].map(label => t.find(i => i.label === label).enabled), [true, true, true, true, true]);
    t = menuItems(M, 1, P, { split: SPLIT });
    assert.deepEqual(labels(t), ['Reload', 'Add to sidebar…', 'Install as app…', 'Duplicate', 'Unpin tab', 'Mute tab', '-', 'Split with…', '-', 'Move left', 'Move right', 'Move to new window', '-', 'Close tab', 'Close other tabs', 'Close tabs to the right'], 'no groups for a pinned tab');
    assert.equal(t.find(i => i.label === 'Move left').enabled, false, 'Move left from canMove');
    t = menuItems(M, 3, P, { split: SPLIT });
    assert.deepEqual(labels(t).slice(7, 10), ['-', 'Add to new group', 'Remove from group'], 'its own group is not offered');
    assert.ok(!labels(menuItems(M, 2, INC)).includes('Snooze'), '§193: no snooze in a private window');
    { // §457: Windows has no launcher for a site app, so the menu does not offer one
      const real = Object.getOwnPropertyDescriptor(process, 'platform');
      try { Object.defineProperty(process, 'platform', { ...real, value: 'win32' }); assert.ok(!labels(menuItems(M, 2, P)).includes('Install as app…')); } finally { Object.defineProperty(process, 'platform', real); }
    }
    assert.equal(t.find(i => i.label === 'Close tabs to the right').enabled, true);
    t = menuItems(M, 4, P, { split: SPLIT });
    assert.ok(!labels(t).includes('Mute tab') && !labels(t).includes('Unmute tab'), 'the start page has no mute');
    t = menuItems(M, 5, P, { split: SPLIT });
    assert.equal(t.find(i => i.label === 'Duplicate').enabled, false, 'an Epoch page');
    assert.equal(t.find(i => i.label === 'Close tabs to the right').enabled, false);
    assert.ok(labels(menuItems(M, 2, INC, { split: SPLIT })).every(l => l !== 'Move to new window'), 'never in incognito');
    M.tabs.find(t => t.id === 2).muted = true;
    assert.ok(labels(menuItems(M, 2, P)).includes('Unmute tab'));
    for (const i of menuItems(M, 2, P, { split: SPLIT }).flatMap(i => [i, ...(i.submenu || [])])) assert.ok(i.type === 'separator' || typeof i.label === 'string');
    // §190 / §311: several picked tabs: pin, mute, group (unpinned, one space), bookmark (web pages), move, close; Home and gone tabs never count
    assert.deepEqual(labels(selectionItems(M, [1, 2, 3, 4, 5, 99], P)), ['Pin 5 tabs', 'Mute 3 tabs', 'Add 4 tabs to new group', 'Bookmark 3 tabs', '-', 'Move 5 tabs to new window', '-', 'Close 5 tabs']);
    assert.deepEqual(labels(selectionItems(M, [1, 2], INC)), ['Pin 2 tabs', 'Mute 2 tabs', '-', 'Close 2 tabs'], 'incognito: pin, mute and close only (never move window)');
    assert.deepEqual(selectionItems(M, [2, 99], P), [], 'one tab left is no selection');
    M = fake([{ id: 1 }]);
    t = menuItems(M, 1, P);
    assert.deepEqual(['Move to new window', 'Close other tabs', 'Close tabs to the right'].map(l => t.find(i => i.label === l).enabled), [false, false, false], 'the only tab');
    M = fake([{ id: 1, pinned: true }, { id: 2, pinned: true }, { id: 3 }, { id: 4 }]);
    await call({ op: 'close-others', id: 3 });
    assert.deepEqual(M.tabs.map(t => t.id), [1, 2, 3]);
    t = menuItems(M, 3, P);
    assert.deepEqual(['Close other tabs', 'Close tabs to the right'].map(l => t.find(i => i.label === l).enabled), [false, false], 'only pinned tabs remain beside the menu tab');
    t = menuItems(M, 1, P);
    assert.deepEqual(['Close other tabs', 'Close tabs to the right'].map(l => t.find(i => i.label === l).enabled), [true, true], 'a pinned tab can close other unpinned tabs');
    await call({ op: 'close-right', id: 1 });
    t = menuItems(M, 1, P);
    assert.deepEqual(['Close other tabs', 'Close tabs to the right'].map(l => t.find(i => i.label === l).enabled), [false, false], 'only pinned tabs remain, including to the right');
    busy = [[2]]; M = fake([{ id: 1 }, { id: 2 }]);
    assert.equal(menuItems(M, 2, P).find(i => i.label === 'Move to new window').enabled, false, 'a tab the agent uses'); busy = [];
    assert.deepEqual(menuItems(M, 9, P), [], 'a gone tab: split.js shows its own menu');

    // its clicks
    M = fake([{ id: 1 }, { id: 2 }, { id: 3, group: 7 }], [{ id: 7 }]); sent.length = 0;
    t = menuItems(M, 1, P);
    const click = (menu, l) => menu.find(i => i.label === l).click();
    click(t, 'Add to new group');
    const ng = M.tabs.find(x => x.id === 1).group;
    assert.ok(ng && sent.length === 1 && sent[0][0] === 'tabs:edit-group' && sent[0][1].group === ng, 'a new group, then its name is edited');
    t = menuItems(M, 2, P);
    t.find(i => i.label === 'Add to group').submenu[1].click(); assert.deepEqual(M.log.at(-1), ['addToGroup', [2], 7]);
    click(menuItems(M, 2, P), 'Remove from group'); assert.deepEqual(M.log.at(-1), ['ungroup', [2]]);
    click(menuItems(M, 2, P), 'Move right'); assert.deepEqual(M.log.at(-1), ['moveBy', 2, 1]);
    click(menuItems(M, 2, P), 'Pin tab'); await new Promise(res => setImmediate(res)); assert.deepEqual(M.log.at(-1), ['pin', 2, true]);
    t = menuItems(M, 2, P); const late = menuItems(M, 3, P);
    click(t, 'Close tab'); assert.deepEqual(M.log.at(-1), ['close', 2]);
    M.dissolveGroup(ng); M.log.pop();
    const before = M.log.length;
    for (const i of t) if (i.click) i.click();
    late.find(i => i.label === 'Add to group').submenu.forEach(i => i.click());
    M.close(3); M.log.pop(); for (const i of late) if (i.click) i.click();
    await new Promise(res => setImmediate(res));
    assert.equal(M.log.length, before, 'clicks on a gone tab (or a gone group) do nothing');

    // the group menu
    M = fake([{ id: 1, group: 7 }, { id: 2, group: 7 }, { id: 3 }, { id: 4, space: 'work' }], [{ id: 7, name: 'Trip', color: G }]); M.active = 1; sent.length = 0;
    t = groupMenuItems(M, 7, P);
    assert.deepEqual(labels(t), ['Rename…', 'Colour', 'Ungroup', 'Close group', 'Move group to new window', 'Collapse group']);
    assert.deepEqual(t[1].submenu.map(i => i.label), ['Orange', 'Blue', 'Green', 'Purple', 'Yellow', 'Red', 'Grey']);
    assert.deepEqual(t[1].submenu.map(i => i.checked), [false, true, false, false, false, false, false]);
    assert.ok(t[4].enabled);
    t[0].click(); assert.deepEqual(sent, [['tabs:edit-group', { group: 7 }]]);
    t[1].submenu[4].click(); assert.deepEqual(M.log.at(-1), ['updateGroup', 7, { color: PALETTE[4] }]);
    assert(!t.some(i => i.label === 'New tab in group'), 'Home cannot join a group');
    M.log.length = 0; M.active = 1;
    groupMenuItems(M, 7, P)[3].click();
    assert.deepEqual(M.log, [['close', 2, { quiet: true }], ['close', 1, { quiet: true }]], 'the active tab closes last');
    assert.deepEqual(batches.at(-1)[1].map(t => [t.at, t.group.name]), [[1, 'Trip'], [0, 'Trip']], 'Close group is one named reopen entry');
    M = fake([{ id: 1, group: 7 }, { id: 2, group: 7 }, { id: 3 }], [{ id: 7, name: 'Trip', color: G }]); M.pair = { left: 1, right: 2, ratio: 0.6 };
    groupMenuItems(M, 7, P)[4].click();
    n = wins.at(-1);
    assert.deepEqual(names(n.log), ['create', 'create', 'split', 'group', 'activate']);
    assert.deepEqual(n.log[3][2], { name: 'Trip', color: G }, 'name and colour kept, expanded'); assert.deepEqual(n.log[2][3], { ratio: 0.6, activate: false });
    assert.equal(M.groupOf(7), null, 'gone from the first window');
    M = fake([{ id: 1, group: 7 }, { id: 2, group: 7 }], [{ id: 7 }]);
    assert.equal(groupMenuItems(M, 7, P)[4].enabled, false, 'every tab of the window');
    assert.equal(moveGroupOut(P, M, 7, pctx).message, 'this group holds every tab in this window');
    assert.ok(labels(groupMenuItems(M, 7, INC)).every(l => l !== 'Move group to new window'));
    t = groupMenuItems(M, 7, P); M.dissolveGroup(7); M.log.length = 0; sent.length = 0;
    for (const i of t) if (i.click) i.click();
    t[1].submenu[0].click();
    assert.deepEqual([M.log.length, sent.length], [0, 0], 'a gone group: nothing');
    assert.deepEqual(groupMenuItems(M, 7, P), []);

    // groups:menu: shown over the sender's window (recorded under test), not-found for a gone group
    M = fake([{ id: 1, group: 7 }, { id: 2 }], [{ id: 7 }]);
    const gm = p => h['groups:menu'](p, { profile: P, ctx: pctx });
    assert.equal(gm({ group: '7' }).error, 'bad-input'); assert.equal(gm({ group: 9 }).error, 'not-found');
    assert.equal(h['groups:menu']({ group: 7 }, { profile: { id: 'x' }, ctx: pctx }).error, 'no-tab');
    let shown = null; _setPopup((tpl, w) => { shown = [tpl, w]; });
    assert.deepEqual(gm({ group: 7 }), { ok: true }); assert.equal(shown[1], 'the window'); assert.equal(shown[0][0].label, 'Rename…');
    _setPopup(null); popup = tpl => { lastMenu = tpl; };
    gm({ group: 7 }); assert.equal(module.exports._lastMenu()[0].label, 'Rename…', 'the test default records the menu');
    // the agent's card for the closing commands: how many close; nothing to close, no card (27.10)
    M = fake([{ id: 1, pinned: true }, { id: 2 }, { id: 3, url: 'https://news.example/a' }, { id: 4 }, { id: 10, space: 'work' }]); M.active = 3;
    assert.deepEqual(preview(P, '/close others'), { text: 'Close 2 other tabs? This tab (news.example) and pinned tabs stay.' });
    assert.deepEqual(preview(P, ' /Close  RIGHT '), { text: 'Close 1 tab to the right of this tab (news.example)?' });
    M.active = 4; assert.equal(preview(P, '/close right').result.closed, 0, 'nothing to its right: answered at once');
    assert.equal(preview(P, '/pin'), null); assert.equal(preview({ id: 'other' }, '/close others'), null, 'no window');
    // Owner chat: every tool, one reversible edit, protected tabs and page-tainted permission.
    const nav = require('./nav-extras');
    remember = (Q, batch) => nav.onClosedBatch(batch, Q);
    const history = { entries: Array.from({ length: 150 }, (_, i) => ({ url: `https://history.example/${i}`, title: 'Page ' + i })), index: 75 };
    M = fake([{ id: 1, pinned: true }, { id: 2, entries: history.entries, index: history.index, muted: true, group: 7 }, { id: 3, group: 7 }, { id: 4 }, { id: 5, space: 'work', group: 9 }, { id: 6, space: 'work', group: 9 }],
      [{ id: 7, name: 'Before', color: PALETTE[1], collapsed: true }, { id: 9, name: 'Other', color: PALETTE[2] }]);
    M.active = 4;
    const baseline = M.listAll(), edits = chatTurn(P, M, { tainted: () => false, confirm: () => { throw new Error('owner edit asked first'); } });
    const listed = await edits.call('list_tabs');
    assert.deepEqual(listed.colors, COLORS); assert.deepEqual(Object.keys(listed.tabs[0]), ['id', 'title', 'host', 'group', 'pinned', 'start', 'active', 'lastActive', 'sleeping', 'audible', 'space']);
    assert.equal(listed.tabs[0].pinned, true); assert.equal(listed.tabs[1].group.name, 'Before');
    await assert.rejects(edits.call('close_tabs', { ids: [1, 2] }), /pinned/);
    await assert.rejects(edits.call('group_tabs', { ids: [1], name: 'No', color: PALETTE[0] }), /pinned/);
    await assert.rejects(edits.call('close_tabs', { ids: [999] }), /this window/);
    M.tabs.find(t => t.id === 2).typing = true;
    await assert.rejects(edits.call('close_tabs', { ids: [2] }), /typing/);
    delete M.tabs.find(t => t.id === 2).typing;
    busy = [[3]]; await assert.rejects(edits.call('close_tabs', { ids: [3] }), /agent/); busy = [];
    const normalize = M.normalizeInput; M.normalizeInput = require('./tabs').normalizeInput;
    for (const url of ['file:///tmp/scene.html', '/tmp/scene.html', '~/scene.html']) await assert.rejects(edits.call('open_tab', { url }), /invalid tab address/);
    M.normalizeInput = normalize;
    assert.equal((await edits.call('open_tab', { url: 'https://opened.example/' })).ok, true);
    assert.equal((await edits.call('group_tabs', { ids: [3, 4], name: 'Research', color: PALETTE[3], group: 7 })).group.name, 'Research');
    await edits.call('ungroup_tabs', { ids: [3] });
    assert.equal((await edits.call('close_tabs', { ids: [2] })).closed, 1);
    assert.equal((await edits.call('close_group', { group: 9 })).closed, 2);
    assert.ok(edits.summary().includes('closed 3 tabs'));
    assert.equal(edits.undo().ok, true);
    assert.deepEqual(M.listAll().spaces.home.tabs.map(t => [t.url, t.pinned, t.group]), baseline.spaces.home.tabs.map(t => [t.url, t.pinned, t.group]), 'Undo restores order, pins and group identities');
    assert.deepEqual(M.listAll().spaces.home.groups, baseline.spaces.home.groups, 'changed and removed groups keep name, colour and collapse');
    assert.deepEqual(M.listAll().spaces.work.tabs.map(t => [t.url, t.group]), baseline.spaces.work.tabs.map(t => [t.url, t.group]), 'closed group restored in its own space');
    const restored = M.tabs.find(t => t.url === 'https://t2.example/');
    assert.deepEqual({ entries: restored.entries, index: restored.index }, history, 'back and forward history restored without truncation');
    assert.equal(restored.muted, true); assert.equal(nav.of(P).closed.length, 0, 'Undo consumes its own reopen entries');
    const metadataOnly = chatTurn(P, M, { tainted: () => false, ownerAsked: () => false, confirm: async () => false });
    await assert.rejects(metadataOnly.call('group_tabs', { ids: [4], name: 'From a title', color: PALETTE[0] }), /declined/, 'a tab title cannot authorise grouping in a read-only owner turn');
    const asks = [], tainted = chatTurn(P, M, { tainted: () => true, confirm: async req => { asks.push(req); return false; } });
    await assert.rejects(tainted.call('close_tabs', { ids: [4] }), /declined/);
    await assert.rejects(tainted.call('close_tabs', { ids: [4] }), /declined/);
    assert.equal(asks.length, 1); assert.equal(asks[0].question, 'Close 1 tab?'); assert.ok(M.has(4), 'tainted No changes nothing and is final');
    const yes = chatTurn(P, M, { tainted: () => true, confirm: async () => true });
    await yes.call('group_tabs', { ids: [4], name: 'Asked', color: PALETTE[0] }); assert.equal(yes.undo().ok, true);
    const kept = chatTurn(P, M, { tainted: () => false });
    await kept.call('group_tabs', { ids: [4], name: 'Kept', color: PALETTE[0] }); kept.keep(); assert.equal(kept.undo().ok, false);
    const transient = chatTurn(P, M, { tainted: () => false }), transientBefore = M.listAll();
    const transientTab = await transient.call('open_tab', { url: 'https://transient.example/' });
    await transient.call('close_tabs', { ids: [transientTab.id] });
    assert.equal(transient.undo().ok, true); assert.deepEqual(M.listAll(), transientBefore, 'Undo never reopens a tab created and closed in the same turn');
    const lost = M.create({url:'https://cleared.invalid/'}), undoAfterClear = chatTurn(P,M,{tainted:()=>false});
    assert.equal((await undoAfterClear.call('close_tabs',{ids:[lost]})).closed,1);
    nav.of(P).clearClosed();
    assert.match(undoAfterClear.undo().message, /History was cleared/);
    assert(!M.tabs.some(t=>t.url==='https://cleared.invalid/'));
    const conflict = chatTurn(P, M, { tainted: () => false });
    await conflict.call('ungroup_tabs', { ids: [4] }); M.create({ url: 'https://owner.example/' });
    assert.equal(conflict.undo().ok, false, 'Undo preserves later owner edits');
    // §311: moveToWindow (melding live views, closing emptied source window, index insertion, cross-profile & incognito refusals)
    {
      const srcM = fake([{ id: 1, url: 'epoch://home', homeItem: true, pinned: true }, { id: 2, url: 'https://a.example/', muted: true }, { id: 3, url: 'https://b.example/' }]);
      const dstM = fake([{ id: 10, url: 'epoch://home', homeItem: true, pinned: true }, { id: 11, url: 'https://x.example/' }, { id: 12, url: 'https://y.example/' }]);
      let closedSrc = false, focusedDst = null;
      const srcW = { profile: P, tabs: srcM, win: { isDestroyed: () => closedSrc, close: () => { closedSrc = true; } } };
      const dstW = { profile: P, tabs: dstM, win: { isDestroyed: () => false } };
      const prevCtx = appCtx;
      appCtx = { ...prevCtx, windowsOf: Q => Q === P ? [srcW, dstW] : [], focusWindow: w => { focusedDst = w; } };
      // refusals: incognito, different profile, same window, busy
      assert.equal(moveToWindow(INC, srcW, dstW, [2]).error, 'incognito');
      assert.equal(moveToWindow(P, srcW, { profile: { id: 'other' }, tabs: dstM }, [2]).error, 'bad-input');
      assert.equal(moveToWindow(P, srcW, srcW, [2]).error, 'bad-input');
      busy = [[2]]; assert.equal(moveToWindow(P, srcW, dstW, [2]).error, 'busy'); busy = [];
      // peer submenu appears on single-tab and multi-tab menus
      const sm = selectionItems(srcM, [2, 3], P);
      assert.ok(sm.some(i => i.label === 'Pin 2 tabs') && sm.some(i => i.label === 'Mute 2 tabs') && sm.some(i => i.label === 'Move 2 tabs to window'), 'selection menu offers Pin, Mute and Move to window');
      // meld tab 2 into dstW (srcW still has tab 3 -> stays open)
      const r1 = moveToWindow(P, srcW, dstW, [2]);
      assert.equal(r1.ok, true); assert.equal(closedSrc, false); assert.equal(focusedDst, dstW);
      assert.ok(!srcM.has(2) && dstM.tabs.some(t => t.url === 'https://a.example/' && t.muted === true), 'moved web tab keeps view and mute');
      // meld last non-home tab 3 into dstW -> srcW closes cleanly
      const r2 = moveToWindow(P, srcW, dstW, [3]);
      assert.equal(r2.ok, true); assert.equal(r2.closedSource, true); assert.equal(closedSrc, true);
      // tabs:close-many IPC validation
      M = fake([{ id: 1 }, { id: 2 }, { id: 3 }]);
      assert.equal((await h['tabs:close-many']({ ids: [] }, { profile: P })).error, 'bad-input');
      assert.equal((await h['tabs:close-many']({ ids: [1, 2] }, { profile: P })).closed, 2);
      appCtx = prevCtx;
    }
    // Runtime creation/navigation paths must never silently invent a group.
    const fs = require('node:fs'), path = require('node:path');
    for (const file of ['tabs.js', 'agent.js', 'tab-groups.js', 'dashboards.js', 'widget-service.js', 'pages/dashboard.js']) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8').split(/if \(require.main === module/)[0];
      assert.ok(!/\.group\(/.test(source), file + ': grouping only through explicit tab actions or restore');
    }
    console.log('tab-actions self-check ok');
  })().catch(e => { console.error(e); process.exit(1); });
}
