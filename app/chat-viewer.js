// Chat-owned ghost pages. Only a full chat document can bind or position its viewer.
'use strict';
const CAP = 8, SLEEP_MS = 10 * 60e3;
const hosted = p => !!(p.docId || p.drawId); // a note or a board: shown by the chat page itself, with no web view behind it
const BAD = { ok: false, error: 'bad-input' }, GONE = { ok: false, error: 'not-found' };
const records = new Set(), chatClosures = new WeakMap(), windowClosures = new WeakMap();
// Real tabs a docked chat opened (its research) or handed back from its viewer: tab manager -> Map(tab id -> chat id).
// Memory only: after a restart the tabs are ordinary tabs and expanding that chat moves none of them.
const owners = new WeakMap(), showing = new WeakMap(); // showing: full chat tab WebContents -> the chat it shows
let ctx, seq = 0;
const urlsOnly = (pages, privateWindow = false) => privateWindow ? [] : (Array.isArray(pages) ? pages : []).map(p => typeof p === 'string' ? p : p?.url).filter(u => typeof u === 'string' && u.length <= 8192 && /^https?:\/\//i.test(u) && (() => { try { return !!new URL(u).hostname; } catch { return false; } })()).slice(-CAP);
const route = (full, name) => full && ['navigate', 'search', 'new_tab', 'open_tab', 'click', 'type'].includes(name) ? 'viewer' : 'tabs';
const eviction = (pages, active) => pages.find(p => p.id !== active && !p.returning);
function rectInside(rect, bounds) {
  return !!rect && typeof rect === 'object' && !Array.isArray(rect) && Object.keys(rect).length === 4 &&
    ['x', 'y', 'width', 'height'].every(k => Number.isInteger(rect[k])) && rect.x >= 0 && rect.y >= 0 && rect.width >= 1 && rect.height >= 1 &&
    rect.x + rect.width <= bounds.width && rect.y + rect.height <= bounds.height;
}
function paneRect(rect, bounds, zoom = 1) {
  if (!bounds || !Number.isFinite(zoom) || zoom <= 0 || !rectInside(rect, { width: bounds.width / zoom, height: bounds.height / zoom })) return null;
  const x = Math.ceil(rect.x * zoom), y = Math.ceil(rect.y * zoom);
  const result = { x, y, width: Math.floor((rect.x + rect.width) * zoom) - x, height: Math.floor((rect.y + rect.height) * zoom) - y };
  return rectInside(result, bounds) ? result : null;
}
function fullSender(W, sender) {
  const id = W?.tabs?.idOf?.(sender);
  // IPC from a Chat in another space can finish after a space switch (including its deletion/unbind).
  const rows = W?.tabs?.listAll ? Object.values(W.tabs.listAll().spaces).flatMap(s => s.tabs) : W?.tabs?.list().tabs || [];
  return id != null && rows.some(t => t.id === id && t.internal === 'chat');
}
// One record per chat per full chat tab: the same conversation in a second tab never closes the first tab's live pages.
const find = (P, id, source) => [...records].find(r => r.P === P && r.chatId === id && r.source === source);
function ratio(P) { return P?.incognito ? .5 : require('./settings-store').of(P).get('chatViewerRatio') || .5; }
function state(r) {
  return { chatId: r.chatId, open: r.open, ratio: ratio(r.P), active: r.active, pages: r.pages.map(p => {
    const wc = p.wc, task = p.pg && require('./takeover').ghostInfo(p.pg.id);
    return { id: p.id, url: p.url, ...(p.docId ? { docId: p.docId } : {}), ...(p.drawId ? { drawId: p.drawId } : {}), title: p.title || p.url || 'New page', favicon: p.favicon || '', ghostId: p.pg?.id, driving: !!p.driving, working: !!p.driving && !!task && !task.paused,
      back: !!wc && wc.navigationHistory.canGoBack(), forward: !!wc && wc.navigationHistory.canGoForward() };
  }) };
}
function emit(r) { if (records.has(r) && !r.source.isDestroyed()) r.source.send('chat:viewer-update', state(r)); }
function save(r) {
  if (r.P?.incognito) return;
  require('./chat-store').of(r.P).saveViewer(r.chatId, urlsOnly(r.pages, r.P?.incognito));
}
function own(m, id, chatId) { if (m && Number.isInteger(id) && typeof chatId === 'string') { if (!owners.has(m)) owners.set(m, new Map()); owners.get(m).set(id, chatId); } }
const ownerOf = (m, id) => owners.get(m)?.get(id) ?? null;
/** The full chat tab of W already showing chatId, else null. */
function shownIn(W, chatId) {
  return W.tabs.list().tabs.find(t => t.internal === 'chat' && showing.get(W.tabs.wcOf(t.id)) === chatId)?.id ??
    Object.values(W.tabs.listAll?.().spaces || {}).flatMap(s => s.tabs).find(t => t.internal === 'chat' && showing.get(W.tabs.wcOf(t.id)) === chatId)?.id ?? null;
}
const busyTabs = (P, taskId) => { try { return require('./takeover').list(P).filter(T => !taskId || T.id !== taskId).flatMap(T => T.tabs || []); } catch { return []; } };
// A web tab that may move into a viewer: not pinned, split, audible, typed in or used by another task.
const movable = (m, t, busy) => !!t && !t.pinned && !t.internal && !t.isHome && /^https?:/i.test(t.url || '') && !t.split && !m.isOwnerTyping?.(t.id) && !busy.includes(t.id);
function detach(r, p) {
  if (!p.view || !p.attached) return;
  p.view.setVisible(false); r.W.win.contentView.removeChildView(p.view); p.attached = false;
}
function sleep(r, p) {
  if (!p.pg || p.driving || require('./takeover').ghostInfo(p.pg.id)) return;
  if (p.adopted) return toTab(r, p);
  detach(r, p); p.clean?.();
  const pg = p.pg; p.pg = null; p.view = null; p.wc = null; pg.gone = true;
  pg.close();
}
function layout(W) {
  for (const r of records) {
    if (r.W !== W) continue;
    const bounds = W.tabs.viewOf(r.tabId)?.getBounds();
    const visible = bounds && W.tabs.activeId() === r.tabId && !W.win.isMinimized() && !W.ghostsOpen && W.tabs.fullscreenId() == null && r.open && rectInside(r.rect, bounds);
    for (const p of r.pages) {
      const on = visible && p.id === r.active && !hosted(p);
      if (on && !p.pg && !p.waking) {
        p.waking = true;
        Promise.resolve().then(async () => { if (!records.has(r) || !r.pages.includes(p)) return; const pg = wake(r, p); await pg.ready; }).catch(() => {}).finally(() => { p.waking = false; emit(r); layout(W); });
      }
      if (on) {
        clearTimeout(p.timer); p.timer = null;
        if (!p.view) continue;
        if (!p.attached) { W.win.contentView.addChildView(p.view); p.attached = true; }
        p.view.setBounds({ x: bounds.x + r.rect.x, y: bounds.y + r.rect.y, width: r.rect.width, height: r.rect.height }); p.view.setVisible(true);
      } else {
        detach(r, p);
        if (p.pg && !p.timer && !p.returning) { p.timer = setTimeout(() => { p.timer = null; sleep(r, p); layout(W); }, SLEEP_MS); p.timer.unref?.(); }
      }
    }
    if (visible) ctx?.raise?.(W);
  }
}
function closePage(r, p) {
  clearTimeout(p.timer); detach(r, p); p.clean?.();
  r.pages = r.pages.filter(x => x !== p);
  if (r.active === p.id) r.active = r.pages.at(-1)?.id ?? null;
  const pg = p.pg; p.pg = null; if (pg) { pg.gone = true; pg.close(); }
  save(r); emit(r); layout(r.W);
}
function evict(r) { const p = eviction(r.pages, r.active); if (p?.adopted) toTab(r, p); else if (p) closePage(r, p); }
/** A viewer page becomes an ordinary tab again: a live one keeps its view and history (surface/keep), a sleeping one opens lazily. */
function toTab(r, page, owned = true) {
  if (!records.has(r) || !r.pages.includes(page) || hosted(page)) return GONE;
  if (page.returning) return page.returning;
  if (page.pg?.ready) {
    const pg = page.pg;
    page.returning = Promise.resolve(pg.ready).then(() => {
      page.returning = null; pg.ready = null;
      return r.pages.includes(page) ? toTab(r, page, owned) : GONE;
    }, () => {
      if (!records.has(r)) return GONE;
      const tabId = pg.originalTabId;
      page.returning = null;
      if (tabId == null || !r.W.tabs.has(tabId)) {
        detach(r, page); page.clean?.(); page.pg = null; page.view = null; page.wc = null; pg.gone = true; pg.close();
        return toTab(r, page, owned);
      }
      closePage(r, page); if (owned) own(r.W.tabs, tabId, r.chatId);
      return { ok: true, tabId };
    });
    return page.returning;
  }
  let tabId = null;
  if (page.pg) {
    const pg = page.pg, takeover = require('./takeover'), task = takeover.ghostInfo(pg.id); if (task) takeover.stop(r.P, task.task);
    detach(r, page); page.clean?.();
    // surface adopts this exact WebContentsView, retaining Chromium's navigation history.
    const result = require('./ghost').of(r.P).surface(pg.id, { activate: false });
    if (!result.ok) return result;
    require('./ghost').of(r.P).keep(pg.id); pg.close(); tabId = pg.tabId; page.pg = null; page.view = null; page.wc = null;
  } else if (page.url) tabId = r.W.tabs.create({ url: page.url, space: r.space, history: page.history, activate: false, lazy: true });
  closePage(r, page);
  if (owned) own(r.W.tabs, tabId, r.chatId);
  return { ok: true, tabId };
}
/** Every page (or those given) goes back to the strip, two or more as the chat's research group; activate shows the viewer's page. */
async function handBack(r, list = r.pages.slice(), { title = '', activate = false } = {}) {
  const m = r.W.tabs, front = r.active, ids = [];
  let shown = null;
  for (const p of list.filter(p => !hosted(p))) { const res = await toTab(r, p); if (res.tabId != null) { ids.push(res.tabId); if (p.id === front) shown = res.tabId; } }
  const live = ids.filter(id => m.has?.(id) ?? true), space = live.length && m.spaceOf(live[0]);
  if (live.length >= 2 && live.every(id => m.spaceOf(id) === space)) {
    const { groupName } = require('./tab-activity'), { nextColor } = require('./tab-groups');
    m.group(live, { name: groupName(title), color: nextColor((m.listAll().spaces[space]?.groups || []).map(g => g.color)) });
  }
  if (activate && shown != null && (m.has?.(shown) ?? true)) m.activate(shown);
  return live;
}
const chatTitle = async (P, chatId) => { try { return (await require('./chat-store').of(P).getChat(chatId)).chat?.title || ''; } catch { return ''; } };
/** Real tabs move into r's viewer, in order, keeping their pages; front (default the last) is shown. */
function adoptInto(r, ids, front = ids.at(-1)) {
  const m = r.W.tabs, rows = Object.values(m.listAll().spaces).flatMap(s => s.tabs);
  let shown = null, last = null, n = 0;
  for (const id of ids) {
    const t = rows.find(x => x.id === id); if (!t) continue;
    const p = { id: --seq, url: t.url, title: t.title || '', adopted: true, sendTabId: id };
    r.pages.push(p);
    if (t.sleeping || t.lazy) { p.history = m.savedHistoryOf(id); m.close(id, { quiet: true }); } // cold: keep the pending address and history
    else if (!wake(r, p, id)) { r.pages = r.pages.filter(x => x !== p); continue; }
    if (r.pages.filter(p => !p.returning).length > CAP) evict(r);
    last = p; n++; if (id === front) shown = p;
  }
  shown ||= last;
  if (!shown) return 0;
  r.active = shown.id; r.open = true;
  save(r); emit(r); layout(r.W);
  return n;
}
function record(P, chatId, W, source, saved = []) {
  let r = find(P, chatId, source);
  if (!r) {
    for (const old of [...records]) if (old.source === source && !old.pages.length) { old.pruned = true; dispose(old); } // §220: a tab moving between chats keeps no empty viewers (nor their listeners)
    r = { P, chatId, W, source, tabId: W.tabs.idOf(source), space: W.tabs.spaceOf(W.tabs.idOf(source)), open: true, active: null, rect: null,
      pages: urlsOnly(saved).map(url => ({ id: --seq, url, title: '' })) };
    r.active = r.pages[0]?.id ?? null;
    // The chat tab closed: its pages go back to the strip (never closed silently). A closing window (its tab still listed
    // when the page goes) just closes them; session restore keeps their URLs.
    r.destroyed = () => setImmediate(async () => {
      if (!records.has(r)) return;
      if (r.pages.length && !r.W.win.isDestroyed?.() && !r.W.tabs.has?.(r.tabId)) { const title = await chatTitle(P, chatId); if (records.has(r)) await handBack(r, r.pages.slice(), { title }); }
      dispose(r);
    });
    source.once('destroyed', r.destroyed);
    r.loading = () => { r.rect = null; layout(W); }; source.on('did-start-loading', r.loading);
    records.add(r);
    if (!W.chatViewerHooked) {
      W.chatViewerHooked = true; W.chatViewerLayout = () => layout(W);
      W.win.on('minimize', () => layout(W)); W.win.on('restore', () => layout(W));
    }
  }
  return r;
}
/**
 * The dock expanded into the full chat tab tabId: the real tabs this chat owns in that space move into its viewer, in strip
 * order, the most recently used one shown. @returns {Promise<number>} how many moved
 */
async function expand(P, W, chatId, tabId) {
  const m = W.tabs, source = m.wcOf(tabId), map = owners.get(m);
  if (!map || !source || !fullSender(W, source)) return 0;
  const space = m.spaceOf(tabId), busy = busyTabs(P), rows = (m.listAll().spaces[space]?.tabs || []), mine = id => map.get(id) === chatId;
  // a group the owner mixed their own tabs into is theirs now
  const ids = rows.filter(t => mine(t.id) && !t.audible && movable(m, t, busy) && (t.group == null || (m.groupOf(t.group)?.tabs || []).every(mine)));
  if (!ids.length) return 0;
  const saved = (await require('./chat-store').of(P).getChat(chatId)).chat?.viewerUrls;
  const r = record(P, chatId, W, source, saved), front = ids.reduce((a, t) => (t.lastActiveAt || 0) >= (a.lastActiveAt || 0) ? t : a);
  const selected = new Set([front, ...ids.filter(t => t !== front).reverse()].slice(0, CAP));
  return adoptInto(r, ids.filter(t => selected.has(t)).map(t => t.id), front.id);
}
/** The full chat tab goes back to the dock: its pages go back to the strip as the chat's group, the shown one in front. */
async function collapse(P, W, chatId, source) {
  const r = find(P, chatId, source);
  if (!r) return [];
  const title = await chatTitle(P, chatId);
  return records.has(r) ? handBack(r, r.pages.slice(), { title, activate: true }) : [];
}
/**
 * show_tabs: owner tabs (ids, already checked and approved by tab-actions) move into the viewer of the full chat tab source.
 * An Epoch split beside a web page becomes one pane: that page goes in first. @returns {{ok, shown}}
 */
function showTargets(W, source, ids) {
  if (!fullSender(W, source)) throw Error('show_tabs works in the full chat tab');
  const m = W.tabs, me = m.idOf(source), s = m.splitOf?.(me), partner = s && (s.left === me ? s.right : s.left);
  return partner != null && m.pageFor?.(partner) && !ids.includes(partner) ? [partner, ...ids] : ids;
}
function showTabs(P, chatId, W, source, ids, taskId) {
  if (!fullSender(W, source)) throw Error('show_tabs works in the full chat tab');
  const m = W.tabs, me = m.idOf(source), space = m.spaceOf(me), busy = busyTabs(P, taskId), rows = Object.values(m.listAll().spaces).flatMap(s => s.tabs);
  const s = m.splitOf?.(me), partner = s && (s.left === me ? s.right : s.left);
  const picked = ids.map(id => rows.find(t => t.id === id));
  if (picked.some(t => !t || t.space !== space)) throw Error('pick tabs of this space');
  if (picked.some(t => !movable(m, { ...t, split: t.id === partner ? null : t.split }, busy))) throw Error('pick web pages that are not pinned, typed in or in use');
  // Never add an unapproved target here: tab-actions includes the partner before consent and revalidation.
  if (showTargets(W, source, ids).length !== ids.length) throw Error('these tabs changed while asking');
  const r = record(P, chatId, W, source);
  const n = adoptInto(r, ids, ids.at(-1));
  m.activate(me);
  return { ok: true, shown: n };
}
function dispose(r) {
  if (!records.delete(r)) return;
  for (const p of r.pages) { clearTimeout(p.timer); detach(r, p); p.clean?.(); if (p.pg) { p.pg.gone = true; p.pg.close(); } }
  r.source.removeListener('destroyed', r.destroyed); r.source.removeListener('did-start-loading', r.loading);
}
function docChanged(P, id) {
  const s = require('./docs').of(P);
  for (const r of records) if (r.P === P) { const p = r.pages.find(p => p.docId === id); if (p) { if (!s.has(id)) closePage(r, p); else { p.title = s.get(id).title; emit(r); } } }
}
// Deleting a chat closes the pages it opened; pages that were the owner's tabs go back to the strip.
async function closeChat(P, chatId) {
  if (!chatClosures.has(P)) chatClosures.set(P, new Map());
  const closed = chatClosures.get(P); closed.set(chatId, (closed.get(chatId) || 0) + 1);
  for (const r of [...records]) if (r.P === P && r.chatId === chatId) { await handBack(r, r.pages.filter(p => p.adopted)); dispose(r); }
}
function closeWindow(W) { windowClosures.set(W, (windowClosures.get(W) || 0) + 1); for (const r of [...records]) if (r.W === W) dispose(r); }
function show(r, p) {
  r.active = p.id; r.open = true;
  r.W.tabs.activate(r.tabId); r.source.send('chat:update', { kind: 'show', chatId: r.chatId }); emit(r); layout(r.W);
  return r.tabId;
}
function wake(r, p, tabId) {
  if (p.pg) return p.pg;
  const ghost = require('./ghost'), onEnd = () => { if (p.pg === pg && records.has(r)) closePage(r, p); };
  const origin = { manager: r.W.tabs, window: r.W.win };
  const pg = tabId == null ? ghost.of(r.P).open({ owner: 'Epoch chat', ownerKind: 'agent', space: r.space, isolated: false, embedded: true, onEnd, ...origin })
    : ghost.of(r.P).adopt(tabId, { owner: 'Epoch chat', onEnd, ...origin }); // an owner's tab moving in keeps its page and history
  if (!pg) return null;
  const { view, wc } = ghost.contents(pg.id, r.P);
  Object.assign(p, { pg, view, wc });
  const listeners = [], on = (event, fn) => { wc.on(event, fn); listeners.push([event, fn]); };
  p.clean = () => { for (const [event, fn] of listeners) wc.removeListener(event, fn); p.clean = null; };
  Object.assign(pg, { isViewer: true, tabId: p.id, hostTabId: r.tabId, show: () => show(r, p) }); // hostTabId: the chat tab a task's viewer page keeps busy
  if (p.sendTabId != null) pg.sendTabId = p.sendTabId; // the new viewer id retains the original tab's identity for this turn's Send snapshot
  const update = () => {
    if (p.pg !== pg) return;
    p.url = /^https?:/i.test(wc.getURL()) ? wc.getURL() : p.url; p.title = wc.getTitle().slice(0, 200);
    save(r); emit(r);
  };
  for (const event of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-stop-loading']) on(event, update);
  on('page-favicon-updated', (_e, icons) => {
    const url = icons.find(u => /^(https?:|data:image\/)/i.test(u));
    if (url) require('./tabs').iconOf(wc, url).then(icon => { if (p.pg === pg) { p.favicon = icon || ''; emit(r); } }).catch(() => {});
  });
  const input = (_e, i) => {
    if (!p.attached || !['mouseDown', 'keyDown', 'rawKeyDown'].includes(i.type) || i.isTrusted === false || (i.modifiers || []).some(m => /control|meta|command/i.test(m))) return;
    require('./takeover').pause(r.P, { ghostId: pg.id });
  };
  on('input-event', input);
  on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown' || i.key !== 'Escape' || !p.attached) return;
    e.preventDefault(); r.open = false; layout(r.W); r.source.focus();
    r.source.send('chat:viewer-update', { ...state(r), focusToggle: true });
  });
  if (tabId == null && p.url) { pg.ready = p.history ? pg.restore(p.history, p.url) : pg.navigate(p.url); pg.ready.catch(() => {}); }
  return pg;
}
function besidePage(W, source) {
  const id = W.tabs.idOf(source), s = W.tabs.splitOf?.(id), other = s && (s.left === id ? s.right : s.left);
  return other != null && !!W.tabs.pageFor?.(other);
}
const beside = (W, source) => fullSender(W, source) && besidePage(W, source);
// A turn's viewer. A chat tab the owner split beside a web page drives that page (pass 6): no viewer, and one kept from an earlier turn steps aside.
// atSend: beside() taken when the owner pressed Send, so a split changed while the turn starts keeps that decision.
function turn(P, chatId, W, source, saved, atSend = beside(W, source)) {
  if (!atSend) return session(P, chatId, W, source, saved);
  const r = find(P, chatId, source);
  if (r) { r.open = false; for (const p of r.pages) p.driving = false; emit(r); layout(W); }
  return null;
}
function session(P, chatId, W, source, saved = []) {
  if (!fullSender(W, source)) return null;
  let r = record(P, chatId, W, source, saved);
  const chatLife = chatClosures.get(P)?.get(chatId), windowLife = windowClosures.get(W);
  const current = () => {
    if (chatClosures.get(P)?.get(chatId) !== chatLife || windowClosures.get(W) !== windowLife) throw Error('The chat is closed');
    if (r.pruned && !source.isDestroyed() && !W.win.isDestroyed?.() && fullSender(W, source)) r = record(P, chatId, W, source, saved);
    if (!records.has(r)) throw Error('The chat is closed');
  };
  const read = new Set(); // viewer pages this turn's reads and pictures used, so pausing or promoting one reaches the task
  const api = {
    open(dest, fresh = false) {
      current();
      let p = !fresh && r.pages.find(p => !hosted(p) && p.id === r.active && (!p.url || p.url === dest));
      if (!p) {
        if (r.pages.filter(p => !p.returning).length >= CAP) evict(r);
        p = { id: --seq, url: '', title: '' }; r.pages.push(p);
      }
      r.active = p.id; r.open = true;
      for (const page of r.pages) page.driving = false;
      const pg = wake(r, p); p.driving = true;
      emit(r); layout(W); return pg;
    },
    doc(id) {
      current();
      const d = require('./docs').of(P).get(id);
      let p = r.pages.find(p => p.docId === id);
      if (!p) { if (r.pages.filter(p => !p.returning).length >= CAP) evict(r); p = { id: --seq, docId: id, url: require('./docs').link(id), title: d.title }; r.pages.push(p); }
      p.title = d.title; r.active = p.id; r.open = true; emit(r); layout(W);
    },
    /** 161: a whiteboard beside the chat, where the owner watches the model draw. */
    board(id) {
      current();
      const store = require('./docs').of(P); store.drawings.get(id);
      let p = r.pages.find(p => p.drawId === id);
      if (!p) { if (r.pages.filter(p => !p.returning).length >= CAP) evict(r); p = { id: --seq, drawId: id, url: 'epoch://draw/' + id, title: store.drawingDoc(id)?.title || 'Canvas' }; r.pages.push(p); }
      r.active = p.id; r.open = true; emit(r); layout(W);
    },
    hasBoard: id => r.pages.some(p => p.drawId === id),
    first() {
      current();
      const p = r.pages.find(p => p.id === r.active && !hosted(p)) || r.pages.find(p => !hosted(p));
      if (!p) return api.open('');
      const pg = wake(r, p); for (const page of r.pages) page.driving = page === p;
      return pg;
    },
    owns: id => r.pages.some(p => p.id === id && !hosted(p)),
    driving(pg) { for (const p of r.pages) p.driving = p.pg === pg; if (pg) { const p = r.pages.find(p => p.pg === pg); if (p) r.active = p.id; } emit(r); layout(W); },
    end() { for (const p of r.pages) p.driving = false; emit(r); layout(W); },
    pages: () => r.pages.filter(p => p.pg).map(p => p.pg),
    read: () => [...read].filter(pg => !pg.gone),
    adapter(tabs) {
      const rows = () => r.pages.filter(p => !hosted(p)).map(p => ({ id: p.id, title: p.title, url: p.url }));
      return { list: () => ({ ...tabs.list(), tabs: [...tabs.list().tabs, ...rows()] }),
        listAll: () => ({ spaces: { viewer: { tabs: [...Object.values(tabs.listAll().spaces).flatMap(s => s.tabs), ...rows()] } } }),
        pageFor: id => {
          const p = r.pages.find(p => p.id === id && !hosted(p));
          if (!p) return tabs.pageFor(id);
          if (!p.pg) wake(r, p);
          read.add(p.pg); return p.pg;
        }, activeId: () => api.activeId ?? tabs.activeId(), lastWebTab: () => api.activeId ?? tabs.lastWebTab() };
    },
    get activeId() { return r.pages.find(p => p.id === r.active && !hosted(p))?.id ?? null; },
    state: () => state(r)
  };
  return api;
}
function register(c) {
  ctx = c;
  c.handle('chat:viewer', async (p, { profile: P, W, sender }) => {
    if (!fullSender(W, sender)) return { ok: false, error: 'forbidden' };
    if (Object.keys(p).some(k => !['chatId', 'action', 'id', 'rect', 'open', 'ratio'].includes(k)) ||
        (p.chatId !== null && (typeof p.chatId !== 'string' || !/^[a-f0-9]{16}$/.test(p.chatId)))) return BAD;
    if (p.action === 'bind') {
      showing.set(sender, p.chatId);
      for (const r of records) if (r.source === sender && r.chatId !== p.chatId) { r.open = false; r.rect = null; layout(W); }
      if (p.chatId === null) return { ok: true, pages: [], ratio: ratio(P), open: false };
      const result = await require('./chat-store').of(P).getChat(p.chatId);
      if (!result.ok) return result;
      const s = session(P, p.chatId, W, sender, result.chat.viewerUrls); const r = find(P, p.chatId, sender);
      r.rect = null; emit(r); layout(W); return { ok: true, ...s.state() };
    }
    const r = find(P, p.chatId, sender);
    if (!r) return GONE;
    if (p.action === 'layout') {
      const bounds = W.tabs.viewOf(r.tabId)?.getBounds();
      const rect = p.rect === null ? null : paneRect(p.rect, bounds, sender.getZoomFactor?.() || 1);
      if (typeof p.open !== 'boolean' || p.rect !== null && !rect) return BAD;
      r.open = p.open; r.rect = rect; layout(W); return { ok: true };
    }
    if (p.action === 'ratio') {
      if (!Number.isFinite(p.ratio) || p.ratio < .25 || p.ratio > .75) return BAD;
      if (!P.incognito) require('./settings-store').of(P).set('chatViewerRatio', p.ratio);
      return { ok: true };
    }
    const page = r.pages.find(x => x.id === p.id);
    if (!Number.isInteger(p.id) || !page) return BAD;
    if (hosted(page)) {
      if (p.action === 'select') { r.active = page.id; r.open = true; emit(r); layout(W); return { ok: true }; }
      if (p.action === 'close') { closePage(r, page); return { ok: true }; }
      if (p.action === 'promote') { const result = page.drawId ? require('./docs').openDrawing(W, page.drawId) : require('./docs').open(W, page.docId); closePage(r, page); return result; }
      return BAD;
    }
    if (p.action === 'focus') { if (!page.attached) return GONE; page.wc.focus(); return { ok: true }; }
    if (p.action === 'select') { r.active = page.id; emit(r); layout(W); return { ok: true }; }
    if (p.action === 'close') { closePage(r, page); return { ok: true }; }
    if (p.action === 'promote') {
      return toTab(r, page, false); // the owner took it out: expanding again leaves it in the strip
    }
    if (p.action === 'back' || p.action === 'forward') {
      if (!page.wc) return GONE;
      const task = require('./takeover').ghostInfo(page.pg.id); if (task) require('./takeover').pause(P, { ghostId: page.pg.id });
      const h = page.wc.navigationHistory;
      if (p.action === 'back' && h.canGoBack()) h.goBack();
      if (p.action === 'forward' && h.canGoForward()) h.goForward();
      return { ok: true };
    }
    return BAD;
  }, 'chat');
}
module.exports = { CAP, SLEEP_MS, route, eviction, urlsOnly, rectInside, fullSender, beside, session, turn, register, layout, closeChat, closeWindow, paneRect, docChanged,
  own, ownerOf, shownIn, expand, collapse, showTargets, showTabs };
