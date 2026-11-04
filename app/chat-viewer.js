// Chat-owned ghost pages. Only a full chat document can bind or position its viewer.
'use strict';
const CAP = 8, SLEEP_MS = 10 * 60e3;
const BAD = { ok: false, error: 'bad-input' }, GONE = { ok: false, error: 'not-found' };
const records = new Set();
let ctx, seq = 0;
const urlsOnly = (pages, privateWindow = false) => privateWindow ? [] : (Array.isArray(pages) ? pages : []).map(p => typeof p === 'string' ? p : p?.url).filter(u => typeof u === 'string' && u.length <= 8192 && /^https?:\/\//i.test(u) && (() => { try { return !!new URL(u).hostname; } catch { return false; } })()).slice(-CAP);
const route = (full, name) => full && ['navigate', 'search', 'new_tab', 'open_tab', 'click', 'type'].includes(name) ? 'viewer' : 'tabs';
const eviction = (pages, active) => pages.find(p => p.id !== active);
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
  return id != null && W.tabs.list().tabs.some(t => t.id === id && t.internal === 'chat');
}
// One record per chat per full chat tab: the same conversation in a second tab never closes the first tab's live pages.
const find = (P, id, source) => [...records].find(r => r.P === P && r.chatId === id && r.source === source);
function ratio(P) { return P?.incognito ? .5 : require('./settings-store').of(P).get('chatViewerRatio') || .5; }
function state(r) {
  return { chatId: r.chatId, open: r.open, ratio: ratio(r.P), active: r.active, pages: r.pages.map(p => {
    const wc = p.wc, task = p.pg && require('./takeover').ghostInfo(p.pg.id);
    return { id: p.id, url: p.url, ...(p.docId ? { docId: p.docId } : {}), title: p.title || p.url || 'New page', favicon: p.favicon || '', ghostId: p.pg?.id, driving: !!p.driving, working: !!p.driving && !!task && !task.paused,
      back: !!wc && wc.navigationHistory.canGoBack(), forward: !!wc && wc.navigationHistory.canGoForward() };
  }) };
}
function emit(r) { if (records.has(r) && !r.source.isDestroyed()) r.source.send('chat:viewer-update', state(r)); }
function save(r) {
  if (r.P?.incognito) return;
  require('./chat-store').of(r.P).saveViewer(r.chatId, urlsOnly(r.pages, r.P?.incognito));
}
function detach(r, p) {
  if (!p.view || !p.attached) return;
  p.view.setVisible(false); r.W.win.contentView.removeChildView(p.view); p.attached = false;
}
function sleep(r, p) {
  if (!p.pg || p.driving || require('./takeover').ghostInfo(p.pg.id)) return;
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
      const on = visible && p.id === r.active && !p.docId;
      if (on && !p.pg && !p.waking) {
        p.waking = true;
        Promise.resolve().then(async () => { if (!records.has(r) || !r.pages.includes(p)) return; const pg = wake(r, p); await pg.navigate(p.url); }).catch(() => {}).finally(() => { p.waking = false; emit(r); layout(W); });
      }
      if (on) {
        clearTimeout(p.timer); p.timer = null;
        if (!p.view) continue;
        if (!p.attached) { W.win.contentView.addChildView(p.view); p.attached = true; }
        p.view.setBounds({ x: bounds.x + r.rect.x, y: bounds.y + r.rect.y, width: r.rect.width, height: r.rect.height }); p.view.setVisible(true);
      } else {
        detach(r, p);
        if (p.pg && !p.timer) { p.timer = setTimeout(() => { p.timer = null; sleep(r, p); layout(W); }, SLEEP_MS); p.timer.unref?.(); }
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
function dispose(r) {
  if (!records.delete(r)) return;
  for (const p of r.pages) { clearTimeout(p.timer); detach(r, p); p.clean?.(); if (p.pg) { p.pg.gone = true; p.pg.close(); } }
  r.source.removeListener('destroyed', r.destroyed); r.source.removeListener('did-start-loading', r.loading);
}
function docChanged(P, id) {
  const s = require('./docs').of(P);
  for (const r of records) if (r.P === P) { const p = r.pages.find(p => p.docId === id); if (p) { if (!s.has(id)) closePage(r, p); else { p.title = s.get(id).title; emit(r); } } }
}
function closeChat(P, chatId) { for (const r of [...records]) if (r.P === P && r.chatId === chatId) dispose(r); }
function closeWindow(W) { for (const r of [...records]) if (r.W === W) dispose(r); }
function show(r, p) {
  r.active = p.id; r.open = true;
  r.W.tabs.activate(r.tabId); r.source.send('chat:update', { kind: 'show', chatId: r.chatId }); emit(r); layout(r.W);
  return r.tabId;
}
function wake(r, p) {
  if (p.pg) return p.pg;
  const ghost = require('./ghost');
  const pg = ghost.of(r.P).open({ owner: 'Dot chat', ownerKind: 'agent', space: r.W.tabs.spaceOf(r.tabId), isolated: false, embedded: true,
    onEnd: () => { if (p.pg === pg && records.has(r)) closePage(r, p); } });
  const { view, wc } = ghost.contents(pg.id, r.P);
  Object.assign(p, { pg, view, wc });
  const listeners = [], on = (event, fn) => { wc.on(event, fn); listeners.push([event, fn]); };
  p.clean = () => { for (const [event, fn] of listeners) wc.removeListener(event, fn); p.clean = null; };
  Object.assign(pg, { isViewer: true, tabId: p.id, hostTabId: r.tabId, show: () => show(r, p) }); // hostTabId: the chat tab a task's viewer page keeps busy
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
  let r = find(P, chatId, source);
  if (!r) {
    r = { P, chatId, W, source, tabId: W.tabs.idOf(source), open: true, active: null, rect: null,
      pages: urlsOnly(saved).map(url => ({ id: --seq, url, title: '' })) };
    r.active = r.pages[0]?.id ?? null;
    r.destroyed = () => dispose(r); source.once('destroyed', r.destroyed);
    r.loading = () => { r.rect = null; layout(W); }; source.on('did-start-loading', r.loading);
    records.add(r);
    if (!W.chatViewerHooked) {
      W.chatViewerHooked = true; W.chatViewerLayout = () => layout(W);
      W.win.on('minimize', () => layout(W)); W.win.on('restore', () => layout(W));
    }
  }
  const read = new Set(); // viewer pages this turn's reads and pictures used, so pausing or promoting one reaches the task
  const api = {
    open(dest, fresh = false) {
      if (!records.has(r)) throw Error('The chat is closed');
      let p = !fresh && r.pages.find(p => !p.docId && p.id === r.active && (!p.url || p.url === dest));
      if (!p) {
        if (r.pages.length >= CAP) closePage(r, eviction(r.pages, r.active));
        p = { id: --seq, url: '', title: '' }; r.pages.push(p);
      }
      r.active = p.id; r.open = true;
      for (const page of r.pages) page.driving = false;
      const pg = wake(r, p); p.driving = true;
      emit(r); layout(W); return pg;
    },
    doc(id) {
      const d = require('./docs').of(P).get(id);
      let p = r.pages.find(p => p.docId === id);
      if (!p) { if (r.pages.length >= CAP) closePage(r, eviction(r.pages, r.active)); p = { id: --seq, docId: id, url: require('./docs').link(id), title: d.title }; r.pages.push(p); }
      p.title = d.title; r.active = p.id; r.open = true; emit(r); layout(W);
    },
    first() {
      if (!records.has(r)) throw Error('The chat is closed');
      const p = r.pages.find(p => p.id === r.active && !p.docId) || r.pages.find(p => !p.docId);
      if (!p) return api.open('');
      const cold = !p.pg, pg = wake(r, p); for (const page of r.pages) page.driving = page === p;
      if (cold && p.url) pg.ready = pg.navigate(p.url);
      return pg;
    },
    owns: id => r.pages.some(p => p.id === id && !p.docId),
    driving(pg) { for (const p of r.pages) p.driving = p.pg === pg; if (pg) { const p = r.pages.find(p => p.pg === pg); if (p) r.active = p.id; } emit(r); layout(W); },
    end() { for (const p of r.pages) p.driving = false; emit(r); layout(W); },
    pages: () => r.pages.filter(p => p.pg).map(p => p.pg),
    read: () => [...read].filter(pg => !pg.gone),
    adapter(tabs) {
      const rows = () => r.pages.filter(p => !p.docId).map(p => ({ id: p.id, title: p.title, url: p.url }));
      return { list: () => ({ ...tabs.list(), tabs: [...tabs.list().tabs, ...rows()] }),
        listAll: () => ({ spaces: { viewer: { tabs: [...Object.values(tabs.listAll().spaces).flatMap(s => s.tabs), ...rows()] } } }),
        pageFor: id => {
          const p = r.pages.find(p => p.id === id && !p.docId);
          if (!p) return tabs.pageFor(id);
          if (!p.pg) { const pg = wake(r, p); if (p.url) pg.ready = pg.navigate(p.url); }
          read.add(p.pg); return p.pg;
        }, activeId: () => api.activeId ?? tabs.activeId(), lastWebTab: () => api.activeId ?? tabs.lastWebTab() };
    },
    get activeId() { return r.pages.find(p => p.id === r.active && !p.docId)?.id ?? null; },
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
    if (page.docId) {
      if (p.action === 'select') { r.active = page.id; r.open = true; emit(r); layout(W); return { ok: true }; }
      if (p.action === 'close') { closePage(r, page); return { ok: true }; }
      if (p.action === 'promote') { const result = require('./docs').open(W, page.docId); closePage(r, page); return result; }
      return BAD;
    }
    if (p.action === 'focus') { if (!page.attached) return GONE; page.wc.focus(); return { ok: true }; }
    if (p.action === 'select') { r.active = page.id; emit(r); layout(W); return { ok: true }; }
    if (p.action === 'close') { closePage(r, page); return { ok: true }; }
    if (p.action === 'promote') {
      const pg = wake(r, page); if (page.url && !pg.url()) await pg.navigate(page.url);
      const task = require('./takeover').ghostInfo(pg.id); if (task) require('./takeover').stop(P, task.task);
      detach(r, page); page.clean?.();
      // surface adopts this exact WebContentsView, retaining Chromium's navigation history.
      const result = require('./ghost').of(P).surface(pg.id, { activate: false });
      if (!result.ok) return result;
      require('./ghost').of(P).keep(pg.id); pg.close(); result.tabId = pg.tabId; page.pg = null; page.view = null; page.wc = null;
      closePage(r, page); return result;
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
module.exports = { CAP, SLEEP_MS, route, eviction, urlsOnly, rectInside, fullSender, beside, session, turn, register, layout, closeChat, closeWindow, paneRect, docChanged };
