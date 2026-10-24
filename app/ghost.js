// Ghost-tab manager: hidden WebContentsViews that AIs (Dot's own agent, plugins, MCP) drive instead of the owner's
// visible tabs. Ghosts are VISIBLE to the owner through a count badge + ghost panel (live thumbnail, owner, current step,
// cost, Stop / Take over / Peek). Main process; Electron is required inside functions. OWNER: GHOST builder (pass 4).
// Contract: ARCHITECTURE.md 16.4. Self-check: node ghost.js
'use strict';

const DOT_AGENT_CAP = 4;   // Dot's own agents: at most this many ghost tabs per task (settings ghost.cap). MCP/plugins: unlimited.
const KINDS = ['agent', 'plugin', 'mcp'];
const WAIT_MS = 15000;     // exec/navigate wait, as tabs.pageFor: a page stuck in a slow load must not hang the caller
const THUMB_MS = 1500;     // one thumbnail round this often, and only while the ghost panel is the tab on screen
const THUMB_W = 360;
const SHOT_W = 1280;       // screenshot() width cap
const PEEK_TOP = 48;       // a peek leaves the ghost panel's header strip visible; equals --peek-top in pages/ghost.css
const BAD = { ok: false, error: 'bad-input' };
const NOT_FOUND = { ok: false, error: 'not-found', message: 'that ghost tab is gone' };
const codeErr = (code, message) => Object.assign(new Error(message), { code });
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);

// A ghost: { id, owner, ownerKind, space, isolated, step, cost, url, title, view, wc, ses, gate, listeners, handle, onEnd, closed, kill }
let seq = 0;
const ghosts = new Map(); // id -> ghost
let ctx = null;
let peeking = null;       // { id, timer } while one ghost is shown full-size
let thumbTimer = null, emitTimer = null, resizeHooked = false;

/** Owners are capped only for Dot's own agents. @returns {boolean} */
function underCap(ownerKind, taskCount, cap = DOT_AGENT_CAP) { return ownerKind !== 'agent' || taskCount < cap; }

/** The owner's ghost settings (settings-store `ghost`), re-checked here; missing or bad -> defaults. */
function prefs() {
  let s; try { s = require('./settings-store').get('ghost'); } catch {}
  s = s && typeof s === 'object' ? s : {};
  return { cap: Number.isInteger(s.cap) && s.cap >= 1 && s.cap <= 16 ? s.cap : DOT_AGENT_CAP, session: s.session === 'isolated' ? 'isolated' : 'space' };
}

/** Pure: the session a new ghost gets. Shared = its space's persist: partition (logins carry); isolated = in-memory throwaway. */
function pickSession({ space, isolated }, def = 'space') {
  const iso = typeof isolated === 'boolean' ? isolated : def === 'isolated';
  return iso ? { isolated: true, partition: 'ghost-' + require('node:crypto').randomUUID() }
    : { isolated: false, partition: require('./spaces').partitionOf(space) };
}

/** An isolated ghost's session asks nobody: every permission denied, every download cancelled. */
function lockDown(ses) {
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', e => e.preventDefault());
  return ses;
}

/** Public list for the badge, the panel and MCP. No WebContents leaks out. */
function list() {
  return [...ghosts.values()].map(g => ({ id: g.id, owner: g.owner, ownerKind: g.ownerKind, space: g.space,
    isolated: g.isolated, step: g.step, cost: g.cost, url: g.url, title: g.title }));
}
const state = () => ({ ghosts: list(), cap: prefs().cap, peek: peeking ? peeking.id : null });

/** ghosts:update {ghosts, cap, peek} to the bar and every ghost panel, at most every 100 ms. */
function emitSoon() {
  if (emitTimer || !ctx) return;
  emitTimer = setTimeout(() => { emitTimer = null; const s = state(); ctx.send('ghosts:update', s); ctx.sendTo('ghosts', 'ghosts:update', s); }, 100);
}

// ---- in-page code for click/type (outside agents via MCP) ---------------------------------------------------------
// Runs in isolated world 1001 (sent as source, so self-contained). Outside agents never pay and never type a password
// or payment detail: login(site) fills sign-ins, and the owner takes over for anything that costs money.
function ghostTool(op, a) {
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const CARD = /card.?(num|no)|credit.?card|cvv|cvc|csc|\bexp(iry|iration)?\b|iban|routing|account.?number/i;
  const SECRET = /pass(word|wd|code)|\bpin\b|ssn|social.?security|\botp\b|one.?time/i;
  const PAY = /\b(pay|pay now|payment|buy|buy now|purchase|checkout|check out|place (your )?order|complete (your )?(order|purchase)|confirm (and pay|order|purchase|payment)|subscribe|donate)\b/i;
  const acs = f => clean(f.autocomplete).toLowerCase().split(' ');
  const card = f => acs(f).some(t => t.startsWith('cc-')) || f.names.some(n => CARD.test(clean(n)));
  const secret = f => clean(f.type).toLowerCase() === 'password' || card(f)
    || acs(f).some(t => /^(current-password|new-password|one-time-code)$/.test(t)) || f.names.some(n => SECRET.test(clean(n)));
  if (op === 'kind') return { secret: secret(a), card: card(a), pay: PAY.test(clean(a.label)) }; // pure: the Node self-check
  const shown = el => (el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : el.getClientRects().length > 0);
  const img = el => el.querySelector('img[alt]');
  const clickNames = el => [el.getAttribute('aria-label'), el.innerText, el.value, el.title, img(el) && img(el).alt].map(clean).filter(Boolean);
  const fieldNames = el => [el.getAttribute('aria-label'), ...Array.from(el.labels || [], l => l.innerText), el.getAttribute('placeholder'),
    el.getAttribute('name'), el.title, el.id].map(clean).filter(Boolean); // never the field's value
  const desc = el => ({ type: el.type, autocomplete: el.getAttribute('autocomplete'), names: fieldNames(el) });
  const pick = (els, want, names) => { // exact match first, then substring
    const q = clean(want).toLowerCase();
    const named = els.map(el => [el, names(el).map(n => n.toLowerCase())]);
    const hit = q && (named.find(([, ns]) => ns.includes(q)) || named.find(([, ns]) => ns.some(n => n.includes(q))));
    return hit ? hit[0] : null;
  };
  const options = (els, names) => [...new Set(els.map(e => (names(e)[0] || '').slice(0, 80)).filter(Boolean))].slice(0, 40);
  const REFUSED = { ok: false, error: 'refused', message: 'outside agents never pay or enter payment details · the owner can take over' };
  if (op === 'click') {
    const els = Array.from(document.querySelectorAll('a, button, [role=button], input[type=submit], input[type=button], summary, label')).filter(shown);
    const el = pick(els, a.target, clickNames);
    if (!el) return { ok: false, error: 'not-found', options: options(els, clickNames) };
    const label = (clickNames(el)[0] || clean(a.target)).slice(0, 80), form = el.form || el.closest('form');
    if (PAY.test(label) || (form && Array.from(form.elements).some(f => card(desc(f))))) return REFUSED;
    el.scrollIntoView({ block: 'center' });
    el.click();
    return { ok: true, clicked: label };
  }
  if (op === 'type') {
    const els = Array.from(document.querySelectorAll('input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'))
      .filter(el => !el.disabled && !el.readOnly && !/^(hidden|submit|button|reset|image|file|checkbox|radio|range|color)$/i.test(el.type || '') && shown(el));
    const el = clean(a.target) ? pick(els, a.target, fieldNames) : (els.includes(document.activeElement) ? document.activeElement : null);
    if (!el) return { ok: false, error: 'not-found', options: options(els, fieldNames) };
    if (secret(desc(el))) return { ok: false, error: 'refused', message: 'refused: password or payment field · use login(site) to sign in' };
    el.focus();
    if (el.isContentEditable) {
      document.execCommand('selectAll');
      if (!document.execCommand('insertText', false, a.text)) el.textContent = a.text;
    } else { // native setter, so frameworks that track .value (React) see the change
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, a.text);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, field: (fieldNames(el)[0] || el.tagName.toLowerCase()).slice(0, 80) };
  }
  return { ok: false, error: 'unknown op' };
}
const inPage = (op, arg) => `(${String(ghostTool)})(${JSON.stringify(op)},${JSON.stringify(arg)})`;

// ---- views --------------------------------------------------------------------------------------------------------

/** The tab area (the active tab's bounds), where hidden ghosts lay out at a realistic size. */
function area() {
  const tabs = require('./tabs'), v = tabs.viewOf(tabs.activeId());
  if (v) return v.getBounds();
  const [width, height] = ctx.win().getContentSize();
  return { x: 0, y: 0, width, height };
}
/** Over the active tab; on the ghost panel itself, below its header strip so back / take over / stop stay clickable. */
function peekBounds() {
  const tabs = require('./tabs'), b = area(), a = tabs.activeId();
  return tabs.list().tabs.some(t => t.id === a && t.internal === 'ghosts') ? { ...b, y: b.y + PEEK_TOP, height: Math.max(0, b.height - PEEK_TOP) } : b;
}
function relayout() { for (const g of ghosts.values()) g.view.setBounds(peeking && peeking.id === g.id ? peekBounds() : area()); }

/** Is a ghost panel the tab on screen? Thumbnails are captured only then. */
function watched() {
  const tabs = require('./tabs'), a = tabs.activeId();
  return tabs.internalContents('ghosts').some(wc => tabs.idOf(wc) === a);
}
async function thumb(g) {
  if (g.capturing || g.wc.isDestroyed()) return;
  g.capturing = true;
  try {
    const img = await g.wc.capturePage();
    if (!img.isEmpty() && ghosts.get(g.id) === g) {
      ctx.sendTo('ghosts', 'ghosts:thumb', { id: g.id, dataUrl: 'data:image/jpeg;base64,' + img.resize({ width: THUMB_W }).toJPEG(70).toString('base64') });
    }
  } catch {} // no display surface yet (or a headless host): the card keeps its last picture
  finally { g.capturing = false; }
}

/**
 * New ghost tab -> its handle (shaped like tabs.pageFor, plus report/setCost and the MCP tools).
 * ownerKind 'agent' is capped per task (taskCount, else the owner's live ghosts) at settings ghost.cap; plugin/mcp are not.
 * isolated omitted = the settings default (ghost.session); space omitted = the current space.
 * onEnd(reason) runs once when the ghost goes away: 'closed' (handle/close), 'stop' (owner), 'takeover', 'gone'.
 */
function open({ owner, ownerKind = 'agent', space, isolated, taskCount, onEnd } = {}) {
  if (!ctx || !ctx.win()) throw codeErr('internal', 'no window yet');
  if (!KINDS.includes(ownerKind)) throw codeErr('bad-input', 'unknown owner kind');
  const who = clip(owner, 80) || ownerKind, p = prefs();
  const n = Number.isInteger(taskCount) ? taskCount : [...ghosts.values()].filter(g => g.ownerKind === ownerKind && g.owner === who).length;
  if (!underCap(ownerKind, n, p.cap)) throw codeErr('quota', `ghost tab limit reached (${p.cap} per task)`);
  const tabs = require('./tabs'), spaces = require('./spaces'), { WebContentsView, session } = require('electron');
  const sp = spaces.isSpace(space) ? space : tabs.currentSpace();
  const pick = pickSession({ space: sp, isolated }, p.session);
  const ses = pick.isolated ? lockDown(session.fromPartition(pick.partition)) : spaces.sessionFor(sp);
  // No preload, no IPC. Test modes render offscreen so capturePage works without a window server.
  const view = new WebContentsView({ webPreferences: { ...(ctx.isTest ? { offscreen: true } : {}), session: ses, sandbox: true,
    contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, disableDialogs: true } });
  const g = { id: ++seq, owner: who, ownerKind, space: sp, isolated: pick.isolated, step: '', cost: 0, url: '', title: '',
    view, wc: view.webContents, ses, gate: null, listeners: [], onEnd: typeof onEnd === 'function' ? onEnd : null, capturing: false };
  g.closed = new Promise((_, reject) => { g.kill = reject; });
  g.closed.catch(() => {});
  wire(g);
  g.handle = handleOf(g);
  ghosts.set(g.id, g);
  const win = ctx.win();
  view.setVisible(false);
  view.setBounds(area());
  win.contentView.addChildView(view);
  ctx.raiseShell();
  if (!resizeHooked) { win.on('resize', relayout); resizeHooked = true; }
  if (!thumbTimer) thumbTimer = setInterval(() => { if (watched()) for (const x of ghosts.values()) thumb(x); }, THUMB_MS);
  emitSoon();
  return g.handle;
}

function wire(g) {
  const wc = g.wc, on = (ev, fn) => { wc.on(ev, fn); g.listeners.push([ev, fn]); };
  on('did-navigate', (_e, url) => { g.url = url; emitSoon(); });
  on('did-navigate-in-page', (_e, url, main) => { if (main) { g.url = url; emitSoon(); } });
  on('page-title-updated', (_e, t) => { g.title = clip(t, 200); emitSoon(); });
  // web pages only; while a caller holds a gate (agent.run), it decides every main-frame navigation and redirect
  const guard = (e, url) => { const u = e.url || url; if (!/^https?:/i.test(u) || (g.gate && e.isMainFrame !== false && !g.gate(u))) e.preventDefault(); };
  on('will-navigate', guard);
  on('will-redirect', guard);
  on('will-prevent-unload', e => e.preventDefault()); // nobody is there to answer "leave this page?"
  on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape' && peeking && peeking.id === g.id) { e.preventDefault(); unpeek(); } });
  on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') { g.step = 'this page stopped working'; emitSoon(); } });
  on('destroyed', () => end(g, 'gone'));
  wc.setWindowOpenHandler(() => ({ action: 'deny' })); // pop-ups: the AI navigates the ghost itself
  wc.setAudioMuted(true);
}

function handleOf(g) {
  const wc = g.wc;
  const alive = () => { if (ghosts.get(g.id) !== g || wc.isDestroyed()) throw new Error('ghost tab closed'); };
  const bounded = p => {
    let timer;
    return Promise.race([p, g.closed, new Promise((_, rej) => { timer = setTimeout(rej, WAIT_MS, codeErr('timeout', 'page did not respond')); })])
      .finally(() => clearTimeout(timer));
  };
  const exec = async code => { alive(); return bounded(wc.executeJavaScriptInIsolatedWorld(1001, [{ code: String(code) }], true)); };
  return {
    id: g.id, owner: g.owner, ownerKind: g.ownerKind, isGhost: true,
    isHome: false,
    url: () => (wc.isDestroyed() ? '' : wc.getURL()),
    title: () => (wc.isDestroyed() ? '' : wc.getTitle()),
    exec,
    /** fn(url) -> boolean decides every main-frame navigation and redirect; null removes it (as tabs.pageFor). */
    setGate(fn) { g.gate = typeof fn === 'function' ? fn : null; },
    async navigate(input) {
      alive();
      const n = require('./tabs').normalizeInput(String(input));
      if (!n.ok) return n;
      if (!/^https?:/i.test(n.url)) return { ok: false, error: 'blocked-url' }; // never home, an internal page or a local file
      try { await bounded(wc.loadURL(n.url)); }
      catch (e) { // ERR_ABORTED = replaced by a redirect or a client-side navigation: still a success
        alive();
        if (e.code !== 'ERR_ABORTED') return { ok: false, error: e.code === 'timeout' ? 'timeout' : 'load-failed', url: wc.getURL() };
      }
      return { ok: true, url: wc.getURL() };
    },
    /** What the panel shows as this ghost's current step (model text: the panel renders it with textContent). */
    report(step) { g.step = clip(step, 200); emitSoon(); },
    setCost(usd) { const n = Number(usd); if (Number.isFinite(n) && n >= 0) { g.cost = n; emitSoon(); } },
    /** -> {url, title, text, clickables} (agent.READ_PAGE_JS) */
    read: () => exec(require('./agent').READ_PAGE_JS),
    /** Click the visible link/button whose label matches text. Refuses payment actions. */
    click: text => exec(inPage('click', { target: clip(text, 200) })),
    /** Type into the field whose label matches `into` (empty = the focused field). Refuses password/payment fields. */
    type: (into, text) => exec(inPage('type', { target: clip(into, 200), text: String(text == null ? '' : text).slice(0, 2000) })),
    /** -> {ok, mime:'image/jpeg', data:<base64>, width, height}, at most SHOT_W wide. */
    async screenshot() {
      let img = null;
      for (let i = 0; i < 6 && !(img && !img.isEmpty()); i++) {
        if (i) await new Promise(r => setTimeout(r, 150)); // just after a load there is no frame yet (UnknownVizError)
        alive();
        img = await bounded(wc.capturePage()).catch(() => null);
      }
      alive();
      if (!img || img.isEmpty()) return { ok: false, error: 'not-found', message: 'nothing painted yet' };
      const out = img.getSize().width > SHOT_W ? img.resize({ width: SHOT_W }) : img;
      return { ok: true, mime: 'image/jpeg', data: out.toJPEG(80).toString('base64'), ...out.getSize() };
    },
    close: () => { end(g, 'closed'); }
  };
}

/** Removes a ghost once. destroy:false = its view lives on as a normal tab (takeover). */
function end(g, reason, destroy = true) {
  if (ghosts.get(g.id) !== g) return;
  ghosts.delete(g.id);
  if (peeking && peeking.id === g.id) unpeek();
  for (const [ev, fn] of g.listeners) g.wc.removeListener(ev, fn);
  g.listeners = [];
  g.kill(new Error('ghost tab closed'));
  if (destroy) {
    const win = ctx.win();
    if (win && !win.isDestroyed()) win.contentView.removeChildView(g.view);
    if (!g.wc.isDestroyed()) g.wc.close();
    if (g.isolated) { g.ses.clearStorageData().catch(() => {}); g.ses.clearCache().catch(() => {}); } // the throwaway's cookies go with it
  } else if (!g.wc.isDestroyed()) g.wc.setAudioMuted(false);
  if (!ghosts.size) { clearInterval(thumbTimer); thumbTimer = null; }
  emitSoon();
  if (g.onEnd) { try { g.onEnd(reason); } catch {} }
}

/** {owner, ownerKind} when wc is a live ghost tab's page, else null: downloads name the AI, permissions are never given. */
function ownerOf(wc) {
  if (!wc) return null;
  for (const g of ghosts.values()) if (g.wc === wc) return { owner: g.owner, ownerKind: g.ownerKind };
  return null;
}

/** The handle of a live ghost (the same object open() returned), else null. */
function get(id) { const g = ghosts.get(id); return g ? g.handle : null; }
/** @returns {boolean} false if unknown */
function close(id, reason = 'closed') { const g = ghosts.get(id); if (!g) return false; end(g, reason); return true; }

/**
 * Take over: the ghost becomes a normal, visible tab in its space and its owner loses it (onEnd 'takeover').
 * Electron refuses to re-wrap a WebContents that was ever in a window, so tabs.create must adopt the ghost's own VIEW
 * (`view` option, integrator); until it does, tabs.create ignores `view` and the page reloads in a new tab instead.
 */
function takeOver(id) {
  const g = ghosts.get(id);
  if (!g) return NOT_FOUND;
  const tabs = require('./tabs'), url = g.wc.getURL();
  if (peeking && peeking.id === id) unpeek();
  for (const [ev, fn] of g.listeners) g.wc.removeListener(ev, fn); // before tabs wires its own
  g.listeners = [];
  const tabId = tabs.create({ url: /^https?:/i.test(url) ? url : undefined, space: g.space, view: g.view });
  const adopted = tabs.viewOf(tabId) === g.view;
  end(g, 'takeover', !adopted);
  return { ok: true, tabId, adopted };
}

/** Peek: show one ghost full-size over the active tab, under the bar, until un-peek, Esc, or another tab comes up. */
function peek(id, on) {
  unpeek();
  if (!on) return { ok: true, peek: null };
  const g = ghosts.get(id);
  if (!g) return NOT_FOUND;
  const tabs = require('./tabs'), tabId = tabs.activeId();
  g.view.setBounds(peekBounds());
  ctx.win().contentView.addChildView(g.view); // re-adding moves it to the top
  g.view.setVisible(true);
  ctx.raiseShell();
  peeking = { id, timer: setInterval(() => { if (tabs.activeId() !== tabId) unpeek(); }, 400) };
  emitSoon();
  return { ok: true, peek: id };
}
function unpeek() {
  if (!peeking) return;
  clearInterval(peeking.timer);
  const g = ghosts.get(peeking.id);
  peeking = null;
  if (g) { g.view.setVisible(false); g.view.setBounds(area()); }
  emitSoon();
}

/**
 * IPC: ghosts:list {} / ghosts:open {} (shell + panel); ghosts:stop {id}, ghosts:take-over {id}, ghosts:peek {id, on}
 * (panel only). ghosts:list -> {ok, ghosts, cap, peek}; a panel asking also gets fresh thumbnails at once.
 */
function register(c) {
  ctx = c;
  const idOf = p => (Number.isInteger(p.id) && p.id > 0 ? p.id : null);
  c.handle('ghosts:list', (_p, { from } = {}) => {
    if (from === 'ghosts') for (const g of ghosts.values()) thumb(g);
    return { ok: true, ...state() };
  }, ['shell', 'ghosts']);
  c.handle('ghosts:open', () => ({ ok: true, id: require('./tabs').openGhosts() }), ['shell', 'ghosts']);
  c.handle('ghosts:stop', p => (idOf(p) ? (close(idOf(p), 'stop') ? { ok: true } : NOT_FOUND) : BAD), 'ghosts');
  c.handle('ghosts:take-over', p => (idOf(p) ? takeOver(idOf(p)) : BAD), 'ghosts');
  c.handle('ghosts:peek', p => (typeof p.on !== 'boolean' ? BAD : !p.on ? peek(null, false) : idOf(p) ? peek(idOf(p), true) : BAD), 'ghosts');
  // pass 4.5 stub (architect, ARCHITECTURE.md 17.6.4): the panel's "take over" pauses the ghost's task; TAKEOVER builds it
  c.handle('ghosts:pause', () => ({ ok: false, error: 'internal', message: 'pausing is coming in pass 4.5' }), 'ghosts');
}

/** pass 4.5 shim (architect, ARCHITECTURE.md 17.2): this store for profile P. One profile today, so the module itself;
 * TAKEOVER makes it a per-profile instance (profiles.scoped) with the same method names. */
function of(_P) { return module.exports; }

module.exports = { of, DOT_AGENT_CAP, underCap, pickSession, list, open, get, close, takeOver, peek, ownerOf, register };

// node ghost.js : cap logic, the public list() shape, session choice, IPC payload rules and the in-page refusals.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(underCap('mcp', 999) && underCap('plugin', 999)); // outside agents and plugins are unlimited
  assert.ok(underCap('agent', 3));                             // under the default cap of 4
  assert.ok(!underCap('agent', 4));                            // at the cap
  assert.ok(underCap('agent', 4, 8));                          // configurable cap
  assert.deepEqual(prefs(), { cap: DOT_AGENT_CAP, session: 'space' }); // no ghost settings yet -> defaults
  // session choice: shared = the space's persist: partition; isolated = a fresh in-memory one (never persist:)
  assert.deepEqual(pickSession({ space: 'work' }), { isolated: false, partition: 'persist:space-work' });
  assert.deepEqual(pickSession({ space: 'work', isolated: false }, 'isolated'), { isolated: false, partition: 'persist:space-work' });
  const i1 = pickSession({ space: 'work', isolated: true }), i2 = pickSession({ space: 'home' }, 'isolated');
  for (const i of [i1, i2]) assert.ok(i.isolated && /^ghost-[0-9a-f-]{36}$/.test(i.partition));
  assert.notEqual(i1.partition, i2.partition);
  // list(): plain data only, never the view or WebContents
  assert.deepEqual(list(), []);
  ghosts.set(7, { id: 7, owner: 'claude-code', ownerKind: 'mcp', space: 'home', isolated: true, step: 'reading', cost: 0.01,
    url: 'https://a.test/', title: 'A', view: {}, wc: {}, ses: {}, handle: {}, listeners: [] });
  assert.deepEqual(list(), [{ id: 7, owner: 'claude-code', ownerKind: 'mcp', space: 'home', isolated: true, step: 'reading', cost: 0.01, url: 'https://a.test/', title: 'A' }]);
  assert.equal(get(7), ghosts.get(7).handle);
  ghosts.clear();
  // IPC payload rules (fake ctx; nothing here touches Electron)
  const h = {}, sent = [];
  register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; }, send: (...a) => sent.push(a), sendTo: () => {}, win: () => null });
  assert.deepEqual(h['ghosts:list'].from, ['shell', 'ghosts']);
  for (const ch of ['ghosts:stop', 'ghosts:take-over', 'ghosts:peek']) assert.equal(h[ch].from, 'ghosts');
  assert.deepEqual(h['ghosts:list'].fn({}, { from: 'shell' }), { ok: true, ghosts: [], cap: DOT_AGENT_CAP, peek: null });
  for (const id of [undefined, 0, -1, 1.5, '3', null]) { assert.deepEqual(h['ghosts:stop'].fn({ id }), BAD); assert.deepEqual(h['ghosts:take-over'].fn({ id }), BAD); }
  assert.deepEqual(h['ghosts:stop'].fn({ id: 99 }), NOT_FOUND);
  assert.deepEqual(h['ghosts:take-over'].fn({ id: 99 }), NOT_FOUND);
  assert.deepEqual(h['ghosts:peek'].fn({ id: 1, on: 'yes' }), BAD);
  assert.deepEqual(h['ghosts:peek'].fn({ on: true }), BAD);
  assert.deepEqual(h['ghosts:peek'].fn({ id: 99, on: true }), NOT_FOUND);
  assert.deepEqual(h['ghosts:peek'].fn({ on: false }), { ok: true, peek: null });
  assert.throws(() => open({ ownerKind: 'agent' }), e => e.code === 'internal'); // no window: refused, nothing created
  // in-page refusals (the pure 'kind' op of the code that runs in the page)
  const kind = f => ghostTool('kind', { type: '', autocomplete: '', names: [], label: '', ...f });
  assert.ok(kind({ type: 'password' }).secret);
  assert.ok(kind({ autocomplete: 'cc-number' }).secret && kind({ autocomplete: 'cc-number' }).card);
  assert.ok(kind({ names: ['Card number'] }).card && kind({ names: ['CVC'] }).card && kind({ names: ['IBAN'] }).card);
  assert.ok(kind({ autocomplete: 'one-time-code' }).secret && kind({ names: ['PIN'] }).secret);
  assert.ok(!kind({ names: ['Search', 'q'] }).secret && !kind({ type: 'email', names: ['Email'] }).secret);
  for (const l of ['Pay now', 'Place order', 'Buy', 'Checkout', 'Confirm and pay', 'Subscribe']) assert.ok(kind({ label: l }).pay, l);
  for (const l of ['Next page', 'PayPal help', 'Order history', 'Sign in', 'Go']) assert.ok(!kind({ label: l }).pay, l);
  assert.ok(inPage('click', { target: '"x' }).includes(JSON.stringify({ target: '"x' }))); // args travel as JSON, never spliced
  console.log('ghost self-check ok');
}
