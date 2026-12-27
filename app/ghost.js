// Ghost-tab manager: hidden WebContentsViews that AIs (Epoch's own agent, plugins, MCP) drive instead of the owner's
// visible tabs. Ghosts are VISIBLE to the owner through a count badge + ghost panel (live thumbnail, owner, current step,
// cost, Stop / Take over / Peek). Main process; Electron is required inside functions. Area: ghost-viewer.
// Contract: ARCHITECTURE.md 16.4; 17.6.4: per-profile (of(P)), and a paused task's ghost is shown as a
// visible tab (surface), goes back to being a ghost at hand back (submerge) or stays a tab the agent goes on driving (keep).
// Self-check: node ghost.js
'use strict';

const EPOCH_AGENT_CAP = 4;   // Epoch's own agents: at most this many ghost tabs per task (settings ghost.cap). MCP/plugins: unlimited.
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

// A ghost: { id, profile, owner, ownerKind, space, isolated, step, cost, url, title, view, wc, ses, gate, listeners, handle,
//   onEnd, closed, kill, shownAs?: tabId while surfaced, kept?: true once it is the owner's tab for good }
let seq = 0;              // one counter for every profile: ghost ids are unique across windows
const ghosts = new Map(); // id -> ghost
const adopting = new WeakMap(); // manager -> original tab ids reserved until their extension twins settle
const kept = new Map();   // id -> ghost kept as a normal tab at hand back: no longer listed, its handle valid until released
let ctx = null;
let peeking = null;       // { id, timer } while one ghost is shown full-size
let thumbTimer = null, emitTimer = null;
const hooked = new WeakSet(); // windows whose resize re-lays-out the ghosts
const fallbackP = () => { try { return require('./profiles').fallback(); } catch { return null; } };
const same = (g, P) => !P || !g.profile || g.profile.id === P.id;
const pc = P => (ctx && P && typeof ctx.forProfile === 'function' ? ctx.forProfile(P) : ctx);
const T = P => require('./tabs').of(P);

/** Owners are capped only for Epoch's own agents. @returns {boolean} */
function underCap(ownerKind, taskCount, cap = EPOCH_AGENT_CAP) { return ownerKind !== 'agent' || taskCount < cap; }

/** The owner's ghost settings (settings-store `ghost`), re-checked here; missing or bad -> defaults. */
function prefs(P) {
  let s; try { const ss = require('./settings-store'); s = (P ? ss.of(P) : ss).get('ghost'); } catch {}
  s = s && typeof s === 'object' ? s : {};
  return { cap: Number.isInteger(s.cap) && s.cap >= 1 && s.cap <= 16 ? s.cap : EPOCH_AGENT_CAP, session: s.session === 'isolated' ? 'isolated' : 'space' };
}

/** Pure: the session a new ghost gets. Shared = its profile's Home partition (logins carry); isolated = in-memory throwaway. */
function pickSession({ space, isolated }, def = 'space', partitionOf = require('./spaces').partitionOf) {
  const iso = typeof isolated === 'boolean' ? isolated : def === 'isolated';
  return iso ? { isolated: true, partition: 'ghost-' + require('node:crypto').randomUUID() }
    : { isolated: false, partition: partitionOf(space) };
}

/** An isolated ghost's session asks nobody: every permission denied, every download cancelled. */
function lockDown(ses, P) {
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e, item) => {
    const urls = [...new Set([item.getURL(), ...(item.getURLChain?.() || [])])], name = item.getFilename();
    e.preventDefault(); // DownloadItem is destroyed on return: capture its metadata before checking asynchronously.
    (async () => { for (const url of urls) { const hit = await require('./safe-browsing').check(url, P, ses, { download: true }); if (hit) { require('./downloads').of(P).blocked(url, name, hit); break; } } })().catch(() => {});
  });
  return ses;
}

const taskOf = id => { try { return require('./takeover').ghostInfo(id); } catch { return null; } };
/** §457: the agent has this page now, not the owner; only then a replay takes pictures. A tab an outside agent opened in front is the owner's from their first click there until they hand back, and while no task runs in it. */
const agentHas = g => g.shownAs == null || g.visibleAgentTab && taskOf(g.id)?.running === true;
/** Public list for the badge, the panel and MCP (P's ghosts; none given = all). No WebContents leaks out. */
function list(P) {
  return [...ghosts.values()].filter(g => same(g, P) && !g.embedded).map(g => {
    const t = taskOf(g.id);
    return { id: g.id, owner: g.owner, ownerKind: g.ownerKind, space: g.space, isolated: g.isolated, step: g.step, cost: g.cost, url: g.url, title: g.title,
      task: t ? t.task : null, ...(t?.needsYou ? { needsYou: true } : {}), paused: !!(t && t.paused), ...(g.shownAs != null ? { shownAs: g.shownAs } : {}),
      ...(g.planUsd > 0 ? { planUsd: g.planUsd } : {}), ...(g.free ? { free: true } : {}), ...(g.est ? { est: true } : {}) }; // pass 4.6: "· plan" / "free" / "≈" in the panel
  });
}
const recording = P => !P?.incognito && require('./settings-store').of(P).get('ghost').replay !== 'off';
function state(P, W = require('./profiles').windowOf(P)) {
  const rows = list(P);
  // Resolve display names only on Epoch's UI copy. Keep the stable routing
  // id and the public list for external agents unchanged.
  for (const row of rows) row.spaceLabel = W?.tabs?.spaces?.labelOf(row.space) || '';
  const peek = peeking && (!P || same(ghosts.get(peeking.id) || {}, P)) && (!peeking.window || peeking.window === W);
  return { ghosts: rows, cap: prefs(P).cap, peek: peek ? peeking.id : null };
}

/** ghosts:update {ghosts, cap, peek} to each profile's bar and ghost panels, at most every 100 ms. */
const touched = new Map(); // profile id -> profile that had ghosts: it hears when the last one goes
function emitSoon() {
  if (emitTimer || !ctx) return;
  emitTimer = setTimeout(() => {
    emitTimer = null;
    for (const g of ghosts.values()) if (g.profile) touched.set(g.profile.id, g.profile);
    const Ps = touched.size ? [...touched.values()] : [fallbackP()];
    for (const P of Ps) { if (ctx.ghostUpdate) ctx.ghostUpdate(P, W => state(P, W)); else { const c = pc(P) || ctx, s = state(P); c.send('ghosts:update', s); c.sendTo('ghosts', 'ghosts:update', s); } }
  }, 100);
}

// ---- in-page code for click/type (outside agents via MCP) ---------------------------------------------------------
// Runs in isolated world 1001 (sent as source, so self-contained). Outside agents never pay and never type a password
// or payment detail: login(site) fills sign-ins, and the owner takes over for anything that costs money.
function ghostTool(op, a) {
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const CARD = /card.?(num|no)|credit.?card|cvv|cvc|csc|\bexp(iry|iration)?\b|iban|routing|account.?number/i;
  const SECRET = /pass(word|wd|code)|\bpin\b|ssn|social.?security|\b(?:otp|totp)\b|one.?time|verification.?code|\b2fa\b|\bmfa\b/i;
  const PAY = /\b(pay|pay now|payment|buy|buy now|purchase|checkout|check out|place (your )?order|complete (your )?(order|purchase)|confirm (and pay|order|purchase|payment)|subscribe|donate)\b/i;
  const acs = f => clean(f.autocomplete).toLowerCase().split(' ');
  const card = f => acs(f).some(t => t.startsWith('cc-')) || f.names.some(n => CARD.test(clean(n)));
  const secret = f => clean(f.type).toLowerCase() === 'password' || card(f)
    || acs(f).some(t => /^(current-password|new-password|one-time-code)$/.test(t)) || f.names.some(n => SECRET.test(clean(n)));
  if (op === 'kind') return { secret: secret(a), card: card(a), pay: PAY.test(clean(a.label)) }; // pure: the Node self-check
  const shown = el => (el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : el.getClientRects().length > 0);
  const all = (root, selector) => Array.from(root.querySelectorAll(selector));
  const refs = (el, attr) => clean(el.getAttribute(attr)).split(' ').map(id => document.getElementById(id)).filter(Boolean);
  const aria = el => [el.getAttribute('aria-label'), refs(el, 'aria-labelledby').map(l => l.textContent).join(' '), ...refs(el,'aria-labelledby').map(l => l.textContent)];
  const fieldNames = el => [...aria(el), ...Array.from(el.labels || [], l => l.innerText), el.getAttribute('placeholder'),
    el.getAttribute('name'), el.title, el.id].map(clean).filter(Boolean);
  const clickNames = el => [...aria(el), el.innerText, ...Array.from(el.labels || [], l => l.innerText), el.matches('input[type=button],input[type=submit],input[type=radio],input[type=checkbox],button,option') ? el.value : '',
    el.title, el.getAttribute('alt'), ...all(el,'img[alt]').map(i => i.alt)].map(clean).filter(Boolean);
  const desc = el => ({ type: el.type, autocomplete: el.getAttribute('autocomplete'), names: fieldNames(el) });
  const pick = (els, want, names) => { // exact match first, then substring
    const q = clean(want).toLowerCase();
    const named = els.map(el => [el, names(el).map(n => n.toLowerCase())]);
    const hit = q && (named.find(([, ns]) => ns.includes(q)) || named.find(([, ns]) => ns.some(n => n.includes(q))));
    return hit ? hit[0] : null;
  };
  const options = (els, names) => [...new Set(els.map(e => (names(e)[0] || '').slice(0, 80)).filter(Boolean))].slice(0, 40);
  const REFUSED = { ok: false, error: 'refused', message: 'outside agents never pay or enter payment details · the owner can take over' };
  const quality = (names, query) => {
    const q = clean(query).toLowerCase(), ns = names.map(n => clean(n).toLowerCase());
    return !q ? 0 : ns.includes(q) ? 2 : ns.some(n => n.includes(q)) ? 1 : 0;
  };
  if (op === 'quality') return quality(a.names, a.query);
  function bestMatches(hits) {
    hits.sort((x, y) => y.q - x.q || y.w - x.w || y.distance - x.distance);
    const first = hits[0];
    return hits.filter(h => h.q === first.q && h.w === first.w && h.distance === first.distance);
  }
  if (op === 'rank') return bestMatches(a.hits);
  const headings = 'legend,label,h1,h2,h3,h4,h5,h6,[role=heading]';
  function scope(el, within) {
    let best = [0, 0, ''];
    for (let child = el, parent = el.parentElement, d = 1; parent && parent !== document.body; child = parent, parent = parent.parentElement, d++) {
      const children = Array.from(parent.children);
      const before = children.slice(0, children.indexOf(child));
      const preceding = before.reverse().find(n => n.matches(headings) || n.querySelector(headings));
      const heading = preceding && (preceding.matches(headings) ? preceding : all(preceding, headings).at(-1));
      const own = Array.from(parent.childNodes).filter(n => n !== child && !n.querySelector?.(headings) && !n.matches?.(headings))
        .map(n => n.innerText ?? n.textContent).join(' ');
      const names = [...aria(parent), heading?.innerText, parent.querySelector(':scope > legend')?.innerText,
        ...(children.filter(n => n !== child && n.matches('label') && !n.control).map(n => n.innerText)), own].map(clean).filter(Boolean);
      const q = quality(names, within);
      if (q > best[0]) best = [q, -d, names.find(n => quality([n], within) === q)];
      if (!within && names.length) return [0, 0, names[0]];
    }
    return best;
  }
  function resolve(els, query, names, within) {
    const hits = [];
    for (const el of els) {
      const q = quality(names(el), query);
      if (!q) continue;
      const [w, distance, context] = scope(el, within);
      if (!within || w) hits.push({ el, q, w, distance, context });
    }
    const ties = bestMatches(hits);
    const first = ties[0];
    if (!first) return { ok:false, error:'not-found', options:options(els, names) };
    if (ties.length > 1) return { ok:false, error:'ambiguous', message:'Add within to identify the control.', candidates:ties.slice(0,5).map(h =>
      [names(h.el)[0], h.context].filter(Boolean).map(n => clean(n).slice(0,60)).join(' · ')) };
    return { el:first.el };
  }
  // Components keep controls in shadow roots: look inside the open ones, and climb out through their hosts.
  const deep = (x, y) => { let el = document.elementFromPoint(x, y); for (let inner; (inner = el?.shadowRoot?.elementFromPoint(x, y)) && inner !== el;) el = inner; return el; };
  const outer = el => el.getRootNode().host;
  const up = (el, selector) => { for (let n = el; n; n = outer(n)) { const hit = n.closest(selector); if (hit) return hit; } return null; };
  const holds = (el, inner) => { for (let n = inner; n; n = outer(n)) if (el.contains(n)) return true; return false; };
  const blocked = el => {
    const form = el.form || up(el, 'form');
    return secret(desc(el)) || clickNames(el).some(n => PAY.test(n)) || (form && Array.from(form.elements).some(f => card(desc(f))));
  };
  const sensitive = el => blocked(el) || (el.control && blocked(el.control)) ||
    Array.from(el.labels || []).some(blocked) || (el.closest('[role=radiogroup],fieldset') &&
      secret({ names: [el.closest('[role=radiogroup],fieldset').querySelector(':scope > legend')?.textContent,
        ...aria(el.closest('[role=radiogroup],fieldset'))] }));
  const radio = '[role=radio],input[type=radio]';
  const picker = '[role=combobox],[aria-haspopup=listbox]';
  const boxes = el => [...new Set([...refs(el,'aria-controls'), ...refs(el,'aria-owns')])].filter(n => n.matches('[role=listbox]'));
  const ready = el => shown(el) && !el.matches(':disabled,[aria-disabled=true]');
  if (op.startsWith('upload-')) {
    const stale = { ok:false, error:'the page changed' };
    const inputs = all(document, 'input[type=file]');
    // §420: no field on a page with one file input (often hidden behind an "add" button) means that one
    let hit = clean(a.field) ? resolve(inputs, a.field, fieldNames, a.within)
      : inputs.length === 1 ? { el:inputs[0] } : { ok:false, error:'Choose a file field', options:options(inputs, fieldNames) };
    if (hit.error === 'not-found') {
      hit = resolve(inputs, a.field, el => [scope(el, '')[2], el.previousElementSibling?.textContent], a.within);
    }
    if (op === 'upload-start') {
      if (!hit.el) return hit.error === 'not-found' && document.querySelector('iframe,frame')
        ? { ok:false, error:'For a field in a frame, use request_takeover' } : hit;
      if (hit.el.disabled || sensitive(hit.el) || (!hit.el.multiple && a.count > 1)) return { ok:false, error:'File input unavailable' };
      globalThis.epochUpload = { el:hit.el, token:a.token, count:a.count, url:location.href, transfer:new DataTransfer() };
      return { ok:true };
    }
    const pending = globalThis.epochUpload;
    if (!pending || pending.token !== a.token || pending.url !== location.href || hit.el !== pending.el ||
        hit.el.disabled || (!hit.el.multiple && pending.count > 1) || sensitive(hit.el)) return stale;
    if (op === 'upload-stage') {
      const raw = atob(a.data);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      pending.transfer.items.add(new File([bytes], a.name, { type: a.type || '' })); // sites check the type, as a picked file has it
    } else {
      delete globalThis.epochUpload;
      hit.el.files = pending.transfer.files;
      for (const event of ['input','change']) hit.el.dispatchEvent(new Event(event,{bubbles:true}));
    }
    return { ok:true };
  }
  // §420: synthetic pointer events only (never trusted input: Epoch treats that as the owner). x, y are pixels of the
  // agent's latest screenshot, a.shot wide; the page's CSS pixels differ by its zoom.
  const CLICKABLE = 'a,button,[role=button],input[type=submit],input[type=button],summary,label,[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=tab],[role=switch],[role=checkbox],input[type=checkbox],' + radio + ',' + picker;
  const k = a.shot > 0 ? innerWidth / a.shot : 1;
  const label = el => (clickNames(el)[0] || el.getAttribute('aria-label') || el.tagName.toLowerCase()).slice(0, 80);
  const send = (el, types, x, y, extra) => { for (const type of types) el.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type,
    { bubbles: !/enter|leave/.test(type), cancelable: !/enter|leave/.test(type), composed: true, view: window, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, ...extra })); };
  const chain = el => { const c = []; for (let n = el; n; n = n.parentElement) c.push(n); return c; };
  function move(el, x, y) { // a real pointer leaves the last element and enters each new ancestor once
    const prev = globalThis.epochPointer?.isConnected ? globalThis.epochPointer : null, was = prev ? chain(prev) : [], now = chain(el);
    if (prev && prev !== el) { send(prev, ['pointerout', 'mouseout'], x, y); for (const n of was) if (!now.includes(n)) send(n, ['pointerleave', 'mouseleave'], x, y); }
    if (prev !== el) { send(el, ['pointerover', 'mouseover'], x, y); for (const n of now) if (!was.includes(n)) send(n, ['pointerenter', 'mouseenter'], x, y); }
    send(el, ['pointermove', 'mousemove'], x, y);
    globalThis.epochPointer = el;
  }
  function target() {
    if (Number.isFinite(a.x) && Number.isFinite(a.y)) {
      const x = a.x * k, y = a.y * k, el = deep(x, y);
      if (!el) return { ok:false, error:'not-found', message:'nothing there · take a new screenshot' };
      if (/^I?FRAME$/.test(el.tagName)) return { ok:false, error:'frame', message:'that point is inside a frame · use request_takeover' };
      return { el, act:up(el, CLICKABLE) || el, x, y };
    }
    const usable = el => !el.matches(':disabled,[aria-disabled=true]') && !(el.control && ready(el.control) && el.control.matches(radio + ',input[type=checkbox]'));
    // controls a hover revealed (CSS :hover never applies to synthetic events, so they stay hidden) count in the hovered card
    const card = globalThis.epochHover?.isConnected ? globalThis.epochHover : null;
    let hit = card && resolve(all(card, CLICKABLE).filter(el => el.getClientRects().length && usable(el)), a.target, clickNames, a.within);
    if (!hit?.el) hit = resolve(all(document, CLICKABLE).filter(el => shown(el) && usable(el)), a.target, clickNames, a.within);
    if (!hit.el) return hit;
    hit.el.scrollIntoView({ block:'center' });
    const r = hit.el.getBoundingClientRect();
    return { el:hit.el, act:hit.el, x:r.left + r.width / 2, y:r.top + r.height / 2 };
  }
  if (op === 'click' || op === 'hover') {
    const t = target();
    if (!t.el) return t;
    if (sensitive(t.act) || sensitive(t.el)) return REFUSED;
    if (op === 'click' && a.real) { // §422: Epoch clicks this spot with real input next, so it must land on this control
      if (t.act.matches('input[type=file]') || t.act.control?.type === 'file') return { ok:false, error:'refused', message:'use ghost_upload for files' };
      // a component whose inside is closed to Epoch and that has no name could be anything, a Pay button included
      if (t.act.localName.includes('-') && !t.act.shadowRoot && !clickNames(t.act).length) return { ok:false, error:'refused', message:'cannot tell what this control does · use request_takeover' };
      const hit = deep(t.x, t.y);
      return hit && holds(t.act, hit) ? { ok:true, x:t.x, y:t.y, clicked:label(t.act) } : { ok:false, error:'covered', message:'something covers it · take a new screenshot' };
    }
    move(t.el, t.x, t.y);
    if (op === 'hover') {
      const others = n => all(n, CLICKABLE).filter(c => c !== t.act && !c.contains(t.el));
      let card = t.el;
      while (card.parentElement && card !== document.body && !others(card).length) card = card.parentElement;
      globalThis.epochHover = card === document.body || card === document.documentElement ? null : card;
      return { ok:true, hovered:label(t.act), controls:globalThis.epochHover ? others(card).filter(c => c.getClientRects().length).slice(0, 20)
        .map(c => label(c) + (shown(c) ? '' : ' (shows on hover)')) : [] };
    }
    send(t.el, ['pointerdown', 'mousedown'], t.x, t.y, { buttons:1 });
    const f = t.el.closest('input,textarea,select,button,a[href],[tabindex],[contenteditable=""],[contenteditable=true],[contenteditable=plaintext-only]');
    if (f && f !== document.activeElement) f.focus({ preventScroll:true }); // so ghost_type with no field types where it clicked
    send(t.el, ['pointerup', 'mouseup'], t.x, t.y);
    send(t.el, ['click'], t.x, t.y, { detail:1 }); // links, labels, checkboxes and submit buttons act on it as on a real click
    return { ok:true, clicked:a.target && t.act === t.el ? (clickNames(t.el)[0] || clean(a.target)).slice(0,80) : label(t.act) };
  }
  if (op === 'press') {
    const KEYS = { enter:['Enter',13], escape:['Escape',27], esc:['Escape',27], tab:['Tab',9], backspace:['Backspace',8], delete:['Delete',46],
      arrowup:['ArrowUp',38], arrowdown:['ArrowDown',40], arrowleft:['ArrowLeft',37], arrowright:['ArrowRight',39], home:['Home',36], end:['End',35],
      pageup:['PageUp',33], pagedown:['PageDown',34], space:[' ',32,'Space'] };
    const m = /^((?:(?:shift|ctrl|control|alt|option|meta|cmd|command)\+)*)(.+)$/i.exec(String(a.key || ''));
    const name = m && m[2], mods = m ? m[1].toLowerCase() : '';
    const def = name && (KEYS[name.toLowerCase()] || (name.length === 1 && [name, /[a-z0-9]/i.test(name) ? name.toUpperCase().charCodeAt(0) : 0,
      /[a-z]/i.test(name) ? 'Key' + name.toUpperCase() : /\d/.test(name) ? 'Digit' + name : '']));
    if (!def) return { ok:false, error:'bad-key', message:'use Enter, Escape, Tab, Backspace, Delete, an arrow, Home, End, PageUp, PageDown, Space or one character' };
    const [key, keyCode, code = key] = def, el = document.activeElement && document.activeElement !== document.documentElement ? document.activeElement : document.body;
    if (el !== document.body && sensitive(el)) return REFUSED;
    const init = { key, code, keyCode, which:keyCode, bubbles:true, cancelable:true, composed:true, view:window,
      shiftKey:/shift/.test(mods), ctrlKey:/ctrl|control/.test(mods), altKey:/alt|option/.test(mods), metaKey:/meta|cmd|command/.test(mods) };
    const down = el.dispatchEvent(new KeyboardEvent('keydown', init));
    if (down && (key === 'Enter' || key.length === 1)) el.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode:key === 'Enter' ? 13 : key.charCodeAt(0) }));
    el.dispatchEvent(new KeyboardEvent('keyup', init));
    // Enter in a form field submits its form, as a real key would; never a form with a payment, card or password control
    if (down && key === 'Enter' && el.form && el.matches('input') && el.isConnected) {
      if (Array.from(el.form.elements).some(sensitive)) return REFUSED;
      el.form.requestSubmit();
    }
    return { ok:true, pressed:(mods ? m[1] : '') + (key === ' ' ? 'Space' : key) };
  }
  if (op === 'scroll') {
    const at = Number.isFinite(a.x) && Number.isFinite(a.y) ? document.elementFromPoint(a.x * k, a.y * k) : document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    const scrolls = el => /auto|scroll|overlay/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1;
    let box = at;
    while (box && box !== document.body && box !== document.documentElement && !scrolls(box)) box = box.parentElement;
    if (!box || box === document.body || box === document.documentElement) box = document.scrollingElement || document.documentElement;
    const top = box.scrollTop;
    box.scrollBy({ top:a.screens * box.clientHeight * 0.85, behavior:'instant' });
    return { ok:true, moved:box.scrollTop !== top, atTop:box.scrollTop <= 0, atEnd:box.scrollTop + box.clientHeight >= box.scrollHeight - 2 };
  }
  if (op === 'has') { // ghost_wait's check
    const text = (document.body ? document.body.innerText : '').toLowerCase();
    return { found:!!a.text && text.includes(a.text.toLowerCase()), gone:!!a.gone && !text.includes(a.gone.toLowerCase()) };
  }
  if (op === 'controls' || op === 'select') {
    const groups = new Map();
    for (const el of all(document,radio).filter(shown)) {
      const container = el.closest('[role=radiogroup],fieldset');
      const key = container || (el.name && Array.from(groups.keys()).find(k => k.name === el.name && k.form === el.form)) || el;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(el);
    }
    const fields = [...new Set([...all(document,'select,' + picker).filter(shown), ...groups.keys()])];
    const labels = el => [groups.has(el) && el.matches(radio) && el.name, ...aria(el), el.querySelector(':scope > legend')?.innerText, ...fieldNames(el), el.matches(picker) && el.innerText].filter(Boolean);
    const choices = el => groups.get(el) || (el.options ? Array.from(el.options) : boxes(el).flatMap(b => all(b,'[role=option]')));
    const choiceNames = el => el.tagName === 'OPTION' ? [el.label] : [...clickNames(el), ...fieldNames(el)];
    if (op === 'controls') return fields.filter(el => !sensitive(el) && (groups.has(el) || el.options || boxes(el).length || el.hasAttribute('aria-controls') || el.hasAttribute('aria-owns')) && !boxes(el).some(sensitive)).map(el => {
      const opts = choices(el).filter(o => !sensitive(o));
      const current = opts.find(o => o.selected || o.checked || o.matches('[aria-selected=true],[aria-checked=true]'));
      return { label:clean(labels(el)[0]), options:opts.slice(0,50).map(o => clean(choiceNames(o)[0])), value:current ? clean(choiceNames(current)[0]) : '' };
    });
    const hit = resolve(fields,a.field,labels,a.within);
    if (!hit.el) {
      if (hit.error === 'not-found') return { ...hit, message:'Field not found. Open a custom picker with ghost_click, then click the option.' };
      return hit;
    }
    const el = hit.el;
    if (sensitive(el) || !ready(el)) return REFUSED;
    const choose = () => {
      if (!ready(el)) return REFUSED;
      const options = choices(el).filter(o => !o.matches(':disabled,[aria-disabled=true]') && (el.options || shown(o)));
      const match = resolve(options,a.option,choiceNames,'');
      if (!match.el) return match;
      if (sensitive(el) || sensitive(match.el)) return REFUSED;
      if (el.options) {
        el.selectedIndex = match.el.index;
        el.dispatchEvent(new Event('input',{ bubbles:true }));
        if (!el.isConnected || sensitive(el)) return REFUSED;
        el.dispatchEvent(new Event('change',{ bubbles:true }));
      } else match.el.click();
      return { ok:true, selected:clean(choiceNames(match.el)[0]) };
    };
    if (el.options || groups.has(el)) return choose();
    if (!el.getAttribute('aria-controls') && !el.getAttribute('aria-owns')) return {ok:false,error:'unsupported',message:'Open the picker with ghost_click, then click the option.'};
    return (async () => {
      if (!choices(el).some(shown)) el.click();
      const until = Date.now()+2000;
      while (el.isConnected && !choices(el).some(shown) && Date.now()<until) await new Promise(r => setTimeout(r,40));
      if (!el.isConnected) return {ok:false,error:'changed',message:'the picker changed; read the page again'};
      if (boxes(el).some(sensitive)) return REFUSED;
      return choose();
    })();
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

const winOf = P => { const c = pc(P); return c && c.win ? c.win() : null; };
const panelWindow = P => { const W = require('./profiles').windowOf(P); return W?.ghostsOpen && !W.ghostReplayOnly ? W : ctx?.ghostWindow?.(P); };
/** The tab area of P's window (the active tab's bounds), where hidden ghosts lay out at a realistic size. */
function area(P, W = panelWindow(P) || require('./profiles').windowOf(P)) {
  const tabs = W?.tabs || T(P), v = W?.ghostsOpen ? W.ghostView : tabs && tabs.viewOf(tabs.activeId()), win = winOf(P);
  if (v) return require('./motion').target(v);
  const [width, height] = win && !win.isDestroyed() ? win.getContentSize() : [1280, 731];
  return { x: 0, y: 0, width, height };
}
/** Over the active tab; on the ghost panel itself, below its header strip so back / take over / stop stay clickable. */
function peekBounds(P, W = require('./profiles').windowOf(P)) {
  const tabs = W?.tabs || T(P), b = area(P, W), a = tabs.activeId();
  return W?.ghostsOpen || tabs.list().tabs.some(t => t.id === a && t.internal === 'ghosts') ? { ...b, y: b.y + PEEK_TOP, height: Math.max(0, b.height - PEEK_TOP) } : b;
}
function relayout() { for (const g of ghosts.values()) if (!g.embedded && g.shownAs == null) { g.view.setBounds(peeking && peeking.id === g.id ? peekBounds(g.profile, peeking.window) : area(g.profile)); g.shield?.setBounds(area(g.profile)); } }

/** Is a ghost panel the tab on screen in P's window? Thumbnails are captured only then. */
function watched(P) {
  const tabs = T(P);
  if (!tabs) return false;
  const a = tabs.activeId();
  return !!panelWindow(P) || tabs.internalContents('ghosts').some(wc => tabs.idOf(wc) === a);
}
/**
 * Why the packaged app said "No preview": a view hidden with setVisible(false) gets no display surface, so capturePage
 * fails ("Current display surface not available for capture"); only the test modes' offscreen views ever painted. While
 * the ghost panel is the tab on screen, each ghost is shown at the very bottom of the window, under the panel's own
 * opaque view: it paints (and its page sees itself as visible) but the owner never sees it there. Replay also keeps
 * ghosts painting below an opaque web view cover (§423), even while the panel is closed.
 */
function reveal(g, on) {
  if (g.embedded || g.shownAs != null || (peeking && peeking.id === g.id) || g.wc.isDestroyed() || !!g.revealed === on) return;
  const win = panelWindow(g.profile)?.win || winOf(g.profile);
  if (!win || win.isDestroyed()) return;
  g.revealed = on;
  if (on) {
    // §423: the opaque cover is a web view. On macOS a plain View paints beneath every web view, so the ghost showed
    // through a tab that had not drawn yet (a new tab, a sleeping tab waking). ponytail: one blank renderer per ghost.
    if (!g.shield) {
      g.shield = new (require('electron').WebContentsView)({ webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
      g.shield.setBackgroundColor(require('./motion').color(g.profile)); g.shield.webContents.loadURL('about:blank').catch(() => {});
    }
    g.view.setVisible(false);
    win.contentView.removeChildView(g.view); win.contentView.removeChildView(g.shield);
    g.shield.setBounds(area(g.profile)); win.contentView.addChildView(g.shield, 0); g.shieldWin=win;
    g.view.setBounds(area(g.profile)); win.contentView.addChildView(g.view, 0);
    g.shield.setVisible(true);
  } else g.shield?.setVisible(false);
  g.view.setVisible(on);
}
async function thumb(g, tries = 3) {
  if (g.capturing || g.wc.isDestroyed() || !watched(g.profile)) return;
  g.capturing = true;
  let img = null;
  try { img = await Promise.race([require('./page-capture').capture(g.wc), new Promise(r => setTimeout(r, 3000, null))]); } // a capture that never answers must not stop later ones
  catch {} // no display surface yet: the first frame after reveal() takes a moment
  finally { g.capturing = false; }
  if (ghosts.get(g.id) !== g || !watched(g.profile)) return;
  if (img && !img.isEmpty()) (pc(g.profile).sendToAll || pc(g.profile).sendTo)('ghosts', 'ghosts:thumb', { id: g.id, dataUrl: 'data:image/jpeg;base64,' + img.resize({ width: THUMB_W }).toJPEG(70).toString('base64') });
  else if (tries > 1) setTimeout(() => thumb(g, tries - 1), 250);
}
/** One thumbnail round: ghosts paint (and get a picture) only while P's ghost panel is on screen. */
function thumbRound() {
  for (const g of ghosts.values()) {
    if (g.embedded || g.shownAs != null) continue;
    const visiblePanel = watched(g.profile), on = visiblePanel || recording(g.profile);
    reveal(g, on);
    if (visiblePanel) thumb(g);
  }
}

/**
 * New ghost tab -> its handle (shaped like tabs.pageFor, plus report/setCost and the MCP tools).
 * ownerKind 'agent' is capped per task (taskCount, else the owner's live ghosts) at settings ghost.cap; plugin/mcp are not.
 * isolated omitted = the settings default (ghost.session); space omitted = the current space.
 * sites (outside agents) = the Always ask hosts the owner allowed so far; a jump to any other one is held.
 * onEnd(reason) runs once when the ghost goes away: 'closed' (handle/close), 'stop' (owner), 'takeover', 'gone'.
 */
function open({ owner, ownerKind = 'agent', space, isolated, taskCount, onEnd, profile, visibleAgentTab = false, embedded = false, manager, window, scheduled = false, sites = null } = {}) {
  const P = profile || fallbackP(), win = window || ctx && winOf(P);
  if (!win && !(scheduled && !P.incognito && !P.locked && ownerKind === 'agent')) throw codeErr('internal', 'no window yet');
  if (!embedded && ownerKind === 'agent' && require('./settings-store').of(P).get('backgroundAgent')?.enabled === false) throw codeErr('refused', 'Background agent is off');
  if (!KINDS.includes(ownerKind)) throw codeErr('bad-input', 'unknown owner kind');
  const who = clip(owner, 80) || ownerKind, p = prefs(P);
  const n = Number.isInteger(taskCount) ? taskCount : [...ghosts.values()].filter(g => same(g, P) && g.ownerKind === ownerKind && g.owner === who).length;
  if (!embedded && !underCap(ownerKind, n, p.cap)) throw codeErr('quota', `ghost tab limit reached (${p.cap} per task)`);
  const spaces = require('./spaces').of(P), { WebContentsView, session } = require('electron');
  if (scheduled && space && !spaces.has(space)) throw codeErr('refused', 'The scheduled space no longer exists');
  const sp = spaces.has(space) ? space : T(P)?.currentSpace() || spaces.defaultId();
  const pick = pickSession({ space: sp, isolated }, p.session, spaces.partitionOf);
  // 31: a space whose profile has extensions on lends its cookies to a twin session instead, and a shared ghost holds its
  // space's session so no extension loads there while it works: extensions never run in a ghost. The twin gets every space
  // session hook (spaces.prepare): streaming's hints and ghost DRM policy, the blocker with Safe Browsing, downloads, permissions.
  const spaceSes = pick.isolated ? null : spaces.sessionFor(sp), ext = require('./extensions');
  const twin = spaceSes && ext.inSession(spaceSes) ? ext.ghostTwin(spaceSes, P, sp) : null;
  const ses = pick.isolated ? require('./streaming').hook(lockDown(session.fromPartition(pick.partition), P), P?.incognito === true, P) : twin ? twin.ses : spaceSes;
  if (pick.isolated) require('./google-signin').hook(ses, P);
  if (pick.isolated) require('./blocker').attachSession(ses, P);
  const hold = spaceSes && !twin ? ext.holdSession(spaceSes) : null;
  // No IPC; only the web sessions' page preload, in every frame, told by --epoch-ghost to turn DRM off (30). Test modes
  // render offscreen so capturePage works without a window server.
  const view = new WebContentsView({ webPreferences: { ...(ctx.isTest ? { offscreen: true } : {}), session: ses, sandbox: true,
    contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, disableDialogs: true, nodeIntegrationInSubFrames: true, additionalArguments: require('./streaming').pageArgs(true, P?.incognito === true),
    disableHtmlFullscreenWindowResize: true } }); // pass FS: a ghost's page in full screen never takes the window full screen
  const g = { id: ++seq, profile: P, manager: manager || (scheduled ? null : T(P)), window, owner: who, ownerKind, space: sp, isolated: pick.isolated, step: '', cost: 0, url: '', title: '',
    visibleAgentTab, embedded, sites, view, wc: view.webContents, ses, twin, hold, gate: null, listeners: [], onEnd: typeof onEnd === 'function' ? onEnd : null, capturing: false };
  try { require('./profiles').tag(g.wc, P); } catch {} // 17.3.2: every WebContents Epoch makes names its profile
  g.closed = new Promise((_, reject) => { g.kill = reject; });
  g.closed.catch(() => {});
  wire(g);
  require('./safe-browsing').watch(P, g.wc);
  g.handle = handleOf(g);
  ghosts.set(g.id, g);
  g.replay = embedded ? null : require('./replays').start(P, g.wc, who, g.id, () => agentHas(g));
  view.setBackgroundColor(require('./motion').color(P));
  view.setVisible(false);
  view.setBounds(area(P));
  // A scheduled ghost may work in a detached view, with the same session and gates.
  if (win) {
    if (!embedded) win.contentView.addChildView(view);
    pc(P).raiseShell();
    if (!hooked.has(win)) { win.on('resize', relayout); hooked.add(win); }
    if (recording(P)) reveal(g, true);
  }
  if (!thumbTimer) thumbTimer = setInterval(thumbRound, THUMB_MS);
  emitSoon();
  return g.handle;
}

function wire(g) {
  require('./page-document').track(g.wc);
  const wc = g.wc, on = (ev, fn) => { wc.on(ev, fn); g.listeners.push([ev, fn]); };
  on('did-navigate', (_e, url, httpResponseCode) => { g.httpStatus = httpResponseCode; g.url = url; g.replay?.wake(); emitSoon(); });
  on('did-navigate-in-page', (_e, url, main) => { if (main) { g.url = url; emitSoon(); } });
  on('page-title-updated', (_e, t) => { g.title = clip(t, 200); emitSoon(); });
  // web pages only; while a caller holds a gate (agent.run), it decides every main-frame navigation and redirect
  const guard = (e, url) => {
    const u = e.url || url;
    if (e.isMainFrame === false && /^(?:data|blob):/i.test(u)) return; // §447: a preview the page built inside itself
    if (!/^https?:/i.test(u)) { if (require('./external-apps').classify(u)) g.externalRefusal = require('./external-apps').OWNER; e.preventDefault(); return; }
    if (g.gate && e.isMainFrame !== false) { if (!g.gate(u)) e.preventDefault(); return; }
    try { require('./agent').assertAgentSite(u, g.profile); } catch { e.preventDefault(); return; }
    // an outside agent has no gate: a jump to a site marked Always ask waits for its next call, which asks the owner first
    if (g.sites && g.shownAs == null && e.isMainFrame !== false && require('./agent').askSite(u, g.profile, g.sites)) { e.preventDefault(); g.heldUrl = u; }
  };
  on('will-navigate', guard);
  on('will-redirect', guard);
  on('will-frame-navigate', guard);
  on('will-prevent-unload', e => e.preventDefault()); // nobody is there to answer "leave this page?"
  on('input-event', (_e, i) => { if (['mouseDown', 'rawKeyDown', 'keyDown', 'touchEnd'].includes(i.type)) require('./page-document').track(wc).ownerMoves++; }); // persists when this view becomes a tab
  on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape' && peeking && peeking.id === g.id) { e.preventDefault(); if (peeking.window?.ghostsOpen) ctx.toggleGhosts(peeking.window); else unpeek(); } });
  on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') { g.step = 'this page stopped working'; emitSoon(); } });
  on('destroyed', () => end(g, 'gone'));
  wc.setWindowOpenHandler(({ url } = {}) => { if (require('./external-apps').classify(url)) g.externalRefusal = require('./external-apps').OWNER; return { action: 'deny' }; }); // pop-ups: the AI navigates the ghost itself
  wc.setAudioMuted(true);
  // §422: an agent's real click is never the owner's input (owner moves, takeover, https-only warnings, autofill, extension gestures)
  const emit = wc.emit;
  wc.emit = function (name, ...args) { return name === 'input-event' && g.agentInput ? false : emit.call(this, name, ...args); };
}

function handleOf(g) {
  const wc = g.wc;
  const alive = () => { if ((ghosts.get(g.id) !== g && kept.get(g.id) !== g) || wc.isDestroyed()) throw new Error('ghost tab closed'); };
  const bounded = p => {
    let timer;
    return Promise.race([p, g.closed, new Promise((_, rej) => { timer = setTimeout(rej, WAIT_MS, codeErr('timeout', 'page did not respond')); })])
      .finally(() => clearTimeout(timer));
  };
  // x, y from an agent are pixels of its latest screenshot; with none yet, of the one it would get now
  const point = at => (at ? { x: at.x, y: at.y, shot: g.shotW || Math.min(SHOT_W, g.view.getBounds().width) } : {});
  const exec = async (code, guard) => { await g.handle.ready; alive(); require('./agent').assertAgentSite(wc.getURL(), g.profile); require('./safe-browsing').assertPage(wc); await require('./safe-browsing').agentCheck(wc.getURL(), g.profile, wc); guard?.(); const result = await bounded(wc.executeJavaScriptInIsolatedWorld(1001, [{ code: String(code) }], true)); if (g.externalRefusal) { const message = g.externalRefusal; g.externalRefusal = ''; throw Error(message); } return result; };
  // §422: real input for a control that ignores synthetic clicks (Google Flow's generate button). The page has just checked
  // the spot (refusals, frames, nothing covering it); file pickers stay shut and wire()'s emit filter hides it from owner-input listeners.
  const realClick = async (r, doc) => {
    alive();
    if (require('./page-document').track(wc).token !== doc) return { ok: false, error: 'changed', message: 'the page changed; read it again' };
    const dbg = wc.debugger, send = (method, params) => bounded(dbg.sendCommand(method, params));
    if (!dbg.isAttached()) dbg.attach();
    await send('Page.setInterceptFileChooserDialog', { enabled: true });
    clearTimeout(g.pickerTimer); // a page may open a picker until the click's activation expires (about 5 s)
    g.pickerTimer = setTimeout(() => { if (!wc.isDestroyed() && dbg.isAttached()) dbg.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {}); }, 6000);
    const at = { x: r.x, y: r.y, button: 'left', clickCount: 1 };
    g.agentInput = true;
    try {
      await send('Input.dispatchMouseEvent', { ...at, type: 'mouseMoved', button: 'none', clickCount: 0 });
      await send('Input.dispatchMouseEvent', { ...at, type: 'mousePressed', buttons: 1 });
      await send('Input.dispatchMouseEvent', { ...at, type: 'mouseReleased', buttons: 0 });
    } finally { g.agentInput = false; }
    return { ok: true, clicked: r.clicked };
  };
  return {
    id: g.id, owner: g.owner, ownerKind: g.ownerKind, isGhost: true,
    isHome: false,
    /** set once the owner kept it as a normal tab at hand back: the visible tab it is (takeover brings that forward) */
    get tabId() { return g.kept || g.visibleAgentTab ? g.shownAs : g.viewerTabId; },
    /** The Always ask address a jump was held at, once ('' = none). */
    held() { const url = g.heldUrl || ''; g.heldUrl = ''; return url; },
    usesVisibleTab: (id, manager) => g.shownAs === id && (g.kept ? kept.get(g.id) === g : g.visibleAgentTab && ghosts.has(g.id) && g.manager === manager), // §457: a tab the owner kept counts as well
    set tabId(id) { g.viewerTabId = id; },
    document: () => require('./page-document').track(wc).token,
    navigating: () => require('./page-document').navigating(wc),
    settle: async options => { await g.handle.ready; return require('./page-document').settle(wc, 8000, options); },
    ownerMoves: () => { const d = require('./page-document').track(wc); return d.ownerMoves + d.outsideMoves; },
    url: () => (wc.isDestroyed() ? '' : wc.getURL()),
    title: () => (wc.isDestroyed() ? '' : wc.getTitle()),
    exec,
    restore: (history, url) => restore(g, history, url),
    safety(since) { require('./safe-browsing').assertPage(wc, since); },
    /** fn(url) -> boolean decides every main-frame navigation and redirect; null removes it (as tabs.pageFor). While the
     * ghost is a visible tab (surfaced or kept) the tab's own guard holds it. */
    getGate: () => g.gate,
    setGate(fn, expected) {
      if (expected && g.gate !== expected) return false;
      require('./safe-browsing').markAgent(wc, !!fn);
      g.gate = typeof fn === 'function' ? fn : null; if (!g.gate) g.externalRefusal = '';
      if (g.shownAs != null) { const pg = (g.manager || T(g.profile)).pageFor(g.shownAs); if (pg) pg.setGate(g.gate); }
    },
    async navigate(input, { responseMeta = false } = {}) {
      await g.handle.ready; alive();
      if (require('./external-apps').classify(input)) return { ok: false, error: 'owner', message: require('./external-apps').OWNER };
      const n = require('./tabs').normalizeInput(String(input));
      if (!n.ok) return n;
      if (!/^https?:/i.test(n.url)) return { ok: false, error: 'blocked-url' }; // never home, an internal page or a local file
      require('./agent').assertAgentSite(n.url, g.profile);
      if (g.twin) await bounded(g.twin.ready); // 31: the space's cookies are in the twin before its first request
      await require('./safe-browsing').agentCheck(n.url, g.profile, wc);
      g.httpStatus = null;
      try { await bounded(wc.loadURL(n.url)); }
      catch (e) { // ERR_ABORTED = replaced by a redirect or a client-side navigation: still a success
        alive();
        require('./safe-browsing').assertPage(wc);
        if (e.code !== 'ERR_ABORTED') return { ok: false, error: e.code === 'timeout' ? 'timeout' : 'load-failed', url: wc.getURL(), ...(responseMeta ? { httpStatus: g.httpStatus } : {}) };
      }
      require('./safe-browsing').assertPage(wc);
      return { ok: true, url: wc.getURL(), ...(responseMeta ? { httpStatus: g.httpStatus } : {}) };
    },
    /** What the panel shows as this ghost's current step (model text: the panel renders it with textContent). */
    replayId: () => g.replay?.id,
    report(step) { g.step = clip(require('./pages/ui-copy').toolStatus(step), 200); g.replay?.step(g.step); emitSoon(); },
    /** spend (optional, agent.js): {planUsd, calls, freeCalls}: the panel tags a plan-covered or free spend (pass 4.6) */
    setCost(usd, spend) {
      const n = Number(usd);
      if (!(Number.isFinite(n) && n >= 0)) return;
      g.cost = n;
      const pl = spend && Number(spend.planUsd);
      g.planUsd = Number.isFinite(pl) && pl > 0 ? pl : 0;
      g.free = !!spend && n === 0 && spend.calls > 0 && spend.freeCalls === spend.calls;
      g.est = !!spend && spend.estCalls > 0;
      emitSoon();
    },
    /** -> {url, title, text, clickables} (agent.READ_PAGE_JS) */
    read: () => exec(`({...(${require('./agent').READ_PAGE_JS}), controls:(() => { try { return ${inPage('controls', {})}; } catch { return []; } })()})`),
    devtools: () => { alive(); return wc; },
    capture: () => { alive(); return require('./page-capture').capture(wc); },
    frameUrls: () => { alive(); return wc.mainFrame.framesInSubtree.map(f => f.url); }, // view_page refuses embedded sign-in and payment frames
    /** Click the visible link/button whose label matches text, or the point at {x, y} of the latest screenshot. Refuses payment
     * actions. real (§422): real input at the spot the page checked, for controls that ignore synthetic clicks. */
    click: async (text, within, at, real) => {
      const doc = require('./page-document').track(wc).token;
      const r = await exec(inPage('click', { target: clip(text, 200), within: clip(within || '', 200), ...point(at), real: !!real }));
      return real && r?.ok ? realClick(r, doc) : r;
    },
    /** Pointer over a control or point -> {hovered, controls}: what its card shows on hover (ghost_click finds those next). */
    hover: (text, within, at) => exec(inPage('hover', { target: clip(text, 200), within: clip(within || '', 200), ...point(at) })),
    /** A key in the focused element, e.g. Escape or Shift+Enter. Refuses password and payment fields. */
    press: key => exec(inPage('press', { key: clip(key, 40) })),
    scroll: (screens, at) => exec(inPage('scroll', { screens, ...point(at) })),
    /** Until text shows or gone goes (neither: just ms), stop() says to give up early (a pause), or ms pass. */
    async wait({ text = '', gone = '', ms = 30000, stop = () => false } = {}) {
      const until = Date.now() + ms, q = { text: clip(text, 200), gone: clip(gone, 200) };
      for (;;) {
        const r = q.text || q.gone ? await exec(inPage('has', q)) : {};
        if (r.found || r.gone) return { ok: true, ...(r.found ? { found: q.text } : { gone: q.gone }) };
        if (stop()) return { ok: false, error: 'paused', message: 'stopped waiting · the owner has the wheel' };
        if (Date.now() >= until) return q.text || q.gone ? { ok: false, error: 'timeout', message: `not yet after ${Math.round(ms / 1000)} s · call again to keep waiting` } : { ok: true, waited: Math.round(ms / 1000) };
        await new Promise(r => setTimeout(r, Math.min(500, until - Date.now())));
      }
    },
    upload: (op, args, guard) => exec(inPage('upload-' + op, args), guard),
    select: (field, option, within) => exec(inPage('select', { field: clip(field,200), option:clip(option,200), within:clip(within || '',200) })),
    /** Type into the field whose label matches `into` (empty = the focused field). Refuses password/payment fields. */
    type: (into, text) => exec(inPage('type', { target: clip(into, 200), text: String(text == null ? '' : text).slice(0, 2000) })),
    /** -> {ok, mime:'image/jpeg', data:<base64>, width, height}, at most SHOT_W wide. */
    async screenshot() {
      let img = null, why = null;
      for (let i = 0; i < 6 && !(img && !img.isEmpty()); i++) {
        if (i) await new Promise(r => setTimeout(r, 150)); // just after a load there is no frame yet (UnknownVizError)
        alive();
        img = await bounded(require('./page-capture').capture(wc)).catch(e => { why = e; return null; });
      }
      alive();
      if (!img || img.isEmpty()) return { ok: false, error: 'not-found', message: why?.message || 'nothing painted yet' };
      const out = img.getSize().width > SHOT_W ? img.resize({ width: SHOT_W }) : img;
      g.shotW = out.getSize().width; // toJPEG encodes 1x: this is the picture's pixel width, the space of an agent's x, y
      return { ok: true, mime: 'image/jpeg', data: out.toJPEG(80).toString('base64'), ...out.getSize() };
    },
    close: () => { if (kept.get(g.id) === g) release(g); else end(g, 'closed'); }
  };
}

/** Removes a ghost once. destroy:false = its view lives on as a normal tab (takeover); a surfaced ghost is a tab already. */
function end(g, reason, destroy = true) {
  if (ghosts.get(g.id) !== g) return;
  ghosts.delete(g.id);
  g.replay?.end();
  if (g.shield) { try { g.shield.setVisible(false); g.shieldWin?.contentView.removeChildView(g.shield); g.shield.webContents.close(); } catch {} g.shield=null; }
  if (g.shownAs != null) destroy = false; // the owner is using it: stopping the task leaves it as a normal tab
  if (peeking && peeking.id === g.id) unpeek();
  for (const [ev, fn] of g.listeners) g.wc.removeListener(ev, fn);
  g.listeners = [];
  g.kill(new Error('ghost tab closed'));
  if (destroy) {
    const win = g.window || winOf(g.profile);
    if (win && !win.isDestroyed()) win.contentView.removeChildView(g.view);
    if (!g.wc.isDestroyed()) g.wc.close();
    if (g.isolated) { g.ses.clearStorageData().catch(() => {}); g.ses.clearCache().catch(() => {}); } // the throwaway's cookies go with it
    if (g.twin) { g.twin.dispose(); g.twin = null; } // 31: its last cookie changes go back to the space first
  } else if (!g.wc.isDestroyed()) g.wc.setAudioMuted(false);
  if (!destroy && g.twin && g.shownAs != null) g.newTab = toSpace(g, g.shownAs); // 31: the owner keeps it as a normal tab: in the space's session
  if (g.hold) { g.hold(); g.hold = null; }
  if (!ghosts.size) { clearInterval(thumbTimer); thumbTimer = null; }
  emitSoon();
  if (g.onEnd) { try { g.onEnd(reason); } catch {} }
}

/** {owner, ownerKind} when wc is a live ghost tab's page, else null: downloads name the AI, permissions are never given.
 * A surfaced ghost is the owner's tab while paused, so it is not a ghost here. */
function ownerOf(wc) {
  if (!wc) return null;
  for (const g of ghosts.values()) if (g.wc === wc && (g.shownAs == null || g.visibleAgentTab)) return { owner: g.owner, ownerKind: g.ownerKind };
  return null;
}

/** The handle of a live ghost (the same object open() returned; a kept one too, until released), else null. */
function get(id, P) { const g = ghosts.get(id) || kept.get(id); return g && same(g, P) ? g.handle : null; }
/** @returns {boolean} false if unknown */
function close(id, reason = 'closed', P) { const g = ghosts.get(id); if (!g || !same(g, P)) return false; end(g, reason); return true; }

// ---- pass 4.5: a paused task's ghost as a visible tab (17.6.4) ----------------------------------------------------

/** The ghost's own view becomes a visible tab in its space; the record and its handle stay (exec, navigate, read …). */
function surface(id, { activate = true } = {}, P) {
  const g = ghosts.get(id);
  if (!g || !same(g, P)) return NOT_FOUND;
  if (g.shownAs != null) { if (activate) (g.manager || T(g.profile)).activate(g.shownAs); return { ok: true, tabId: g.shownAs }; }
  const tabs = (g.manager || T(g.profile)), url = g.wc.getURL();
  if (!tabs) return { ok: false, error: 'no-window', message: 'its window is closed' };
  if (peeking && peeking.id === id) unpeek();
  for (const [ev, fn] of g.listeners) g.wc.removeListener(ev, fn); // before tabs wires its own
  g.listeners = [];
  const tabId = tabs.create({ url: /^https?:/i.test(url) ? url : 'about:blank', space: g.space, view: g.view, activate });
  if (tabs.viewOf(tabId) !== g.view) { tabs.close(tabId); wire(g); return { ok: false, error: 'internal', message: 'the ghost could not be shown as a tab' }; }
  g.shownAs = tabId; g.embedded = false; require('./page-document').track(g.wc).ownerMoves++; // a visible tab the owner may drive
  g.revealed = false;
  const gone = () => end(g, 'gone'); // the owner closed it while paused
  g.wc.on('destroyed', gone); g.listeners.push(['destroyed', gone]);
  g.wc.setAudioMuted(false);
  emitSoon();
  return { ok: true, tabId };
}
/** Restore a cold page only after its authentication cookies arrive. */
async function restore(g, history, url) {
  let cancelled = false;
  const alive = () => { if (cancelled || ghosts.get(g.id) !== g || g.wc.isDestroyed()) throw Error('ghost tab closed'); };
  try {
    await require('./contents-wait').wait(g.wc, async () => {
      await g.twin?.ready;
      alive();
      try { if (history) await g.wc.navigationHistory.restore(history); else await g.wc.loadURL(url); }
      catch { alive(); await g.wc.loadURL(url); }
      alive();
    }, { cancel: ['destroyed', 'render-process-gone'] });
  } finally { cancelled = true; }
}
/**
 * The inverse of surface for the in-chat viewer (§121): the owner's web tab leaves the strip and becomes an embedded ghost
 * on its own view, so its page and history stay (no reload). A session with extensions opens the page again, with its
 * history, in a twin instead (31: extensions never run in a page an AI drives). @returns handle | null (no such web tab)
 */
function adopt(tabId, { owner, onEnd, manager, window } = {}, P) {
  const m = manager || T(P), wc = m?.wcOf(tabId), space = m?.spaceOf(tabId);
  if (adopting.get(m)?.has(tabId)) return null;
  if (!wc || wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return null;
  const ext = require('./extensions');
  if (ext.inSession(wc.session)) {
    const h = wc.navigationHistory, history = { entries: h.getAllEntries(), index: h.getActiveIndex() }, url = wc.getURL();
    const handle = open({ owner, ownerKind: 'agent', space, isolated: false, embedded: true, onEnd, profile: P, manager: m, window }), g = ghosts.get(handle.id);
    handle.originalTabId = tabId;
    if (!adopting.has(m)) adopting.set(m, new Set());
    adopting.get(m).add(tabId);
    handle.ready = restore(g, history, url).then(() => { m.close(tabId, { quiet: true }); handle.originalTabId = null; })
      .finally(() => adopting.get(m).delete(tabId));
    handle.ready.catch(() => {}); // failed or cancelled adoption leaves the original tab and its history intact
    return handle;
  }
  let ready;
  const view = m.detach(tabId, { onRestore: promise => { ready = promise; } });
  if (!view) return null;
  const g = { id: ++seq, profile: P, manager: m, window: window || winOf(P), owner: clip(owner, 80) || 'agent', ownerKind: 'agent', space, isolated: false, step: '', cost: 0, url: wc.getURL(), title: clip(wc.getTitle(), 200),
    embedded: true, view, wc, ses: wc.session, twin: null, hold: ext.holdSession(wc.session), gate: null, listeners: [], onEnd: typeof onEnd === 'function' ? onEnd : null, capturing: false, replay: null };
  g.closed = new Promise((_, reject) => { g.kill = reject; });
  g.closed.catch(() => {});
  wire(g);
  require('./safe-browsing').watch(P, wc);
  g.handle = handleOf(g);
  g.handle.ready = ready;
  ghosts.set(g.id, g);
  g.window?.contentView.removeChildView(view); // the viewer attaches it where its pane is
  emitSoon();
  return g.handle;
}
/** Hand back: the visible tab goes back to being a hidden ghost (same page, no reload). */
function submerge(id, P) {
  const g = ghosts.get(id);
  if (!g || !same(g, P)) return NOT_FOUND;
  if (g.shownAs == null) return { ok: true };
  const view = (g.manager || T(g.profile)).detach(g.shownAs);
  if (!view) return NOT_FOUND;
  for (const [ev, fn] of g.listeners) g.wc.removeListener(ev, fn);
  g.listeners = [];
  g.shownAs = null;
  g.gate = null;
  wire(g);
  require('./safe-browsing').watch(P, g.wc);
  if (!g.wc.isDestroyed()) { g.url = g.wc.getURL(); g.title = clip(g.wc.getTitle(), 200); } // the owner may have moved it while it was a tab
  view.setVisible(false);
  view.setBounds(area(g.profile));
  emitSoon();
  return { ok: true };
}
/** Hand back with "keep this tab": it stays a normal tab, leaves the ghost list, and its handle works until released. */
function keep(id, P) {
  const g = ghosts.get(id);
  if (!g || !same(g, P)) return NOT_FOUND;
  if (g.shownAs == null) { const r = surface(id, { activate: false }, P); if (!r.ok) return r; }
  ghosts.delete(id);
  g.replay?.end(); // §457: from here on it is the owner's tab
  for (const [ev, fn] of g.listeners) g.wc.removeListener(ev, fn);
  g.listeners = [];
  g.kept = true;
  kept.set(id, g);
  g.wc.once('destroyed', () => release(g));
  if (!ghosts.size) { clearInterval(thumbTimer); thumbTimer = null; }
  emitSoon();
  return { ok: true, tabId: g.shownAs };
}
/** The task holding a kept ghost ended: the tab is simply the owner's now (never closed). */
function release(g) {
  if (kept.get(g.id) !== g) return;
  kept.delete(g.id); g.kill(new Error('ghost tab closed'));
  if (g.twin) g.shownAs = toSpace(g, g.shownAs); // 31: a kept tab leaves the twin session for its space's own
  if (g.hold) { g.hold(); g.hold = null; }
}
/**
 * 31: a ghost tab on a twin session becomes the owner's tab: the page opens again at its address in the space's own
 * session, in its place in the strip, and the twin goes (its cookies flushed back first). @returns {number|null} the tab
 */
function toSpace(g, tabId) {
  const m = (g.manager || T(g.profile)), wc = m && tabId != null ? m.wcOf(tabId) : null;
  let n = null;
  if (m && wc && !wc.isDestroyed()) {
    const url = wc.getURL(), sp = m.spaceOf(tabId), at = ((m.listAll().spaces[sp] || {}).tabs || []).findIndex(t => t.id === tabId), act = m.activeId() === tabId;
    const h = wc.navigationHistory, history = h ? { entries: h.getAllEntries(), index: h.getActiveIndex() } : null;
    n = m.create({ url: /^https?:/i.test(url) ? url : 'about:blank', space: sp, activate: act, history });
    m.close(tabId, { quiet: true });
    if (at >= 0) m.move(n, at);
  }
  if (g.twin) { g.twin.dispose(); g.twin = null; }
  return n;
}

/**
 * Take over: the ghost becomes a normal, visible tab in its space and its owner loses it (onEnd 'takeover').
 * Electron refuses to re-wrap a WebContents that was ever in a window, so tabs.create must adopt the ghost's own VIEW
 * (`view` option); until it does, tabs.create ignores `view` and the page reloads in a new tab instead.
 */
function takeOver(id, P) {
  const g = ghosts.get(id);
  if (!g || !same(g, P)) return NOT_FOUND;
  if (g.shownAs != null) { const tabId = g.shownAs; end(g, 'takeover', false); return g.newTab != null ? { ok: true, tabId: g.newTab, adopted: false } : { ok: true, tabId, adopted: true }; } // a tab already
  const tabs = (g.manager || T(g.profile)), url = g.wc.getURL();
  if (peeking && peeking.id === id) unpeek();
  for (const [ev, fn] of g.listeners) g.wc.removeListener(ev, fn); // before tabs wires its own
  g.listeners = [];
  // 31: a twin's page opens again in the space's own session (the owner's tab never stays on the twin)
  const tabId = tabs.create({ url: /^https?:/i.test(url) ? url : 'about:blank', space: g.space, ...(g.twin ? {} : { view: g.view }) });
  const adopted = tabs.viewOf(tabId) === g.view;
  end(g, 'takeover', !adopted);
  return { ok: true, tabId, adopted };
}

/** Peek: show one ghost full-size over the active tab, under the bar, until un-peek, Esc, or another tab comes up. */
function peek(id, on, P, W = require('./profiles').windowOf(P)) {
  if (!on) { if (!P || peeking && same(ghosts.get(peeking.id) || {}, P) && (!W || peeking.window === W)) unpeek(); return { ok: true, peek: null }; }
  unpeek();
  const g = ghosts.get(id);
  if (!g || !same(g, P)) return NOT_FOUND;
  const tabs = T(g.profile);
  if (g.shownAs != null) { tabs.activate(g.shownAs); return { ok: true, peek: null, tabId: g.shownAs }; } // a visible tab while paused
  const tabId = tabs.activeId();
  g.revealed = false; // on top now, not under the panel
  g.view.setBounds(peekBounds(g.profile));
  winOf(g.profile).contentView.addChildView(g.view); // re-adding moves it to the top
  g.view.setVisible(true);
  peeking = { id, tabs, window: W || require('./profiles').windowOf(g.profile), timer: setInterval(() => { if (tabs.activeId() !== tabId) unpeek(); }, 400) };
  pc(g.profile).raiseShell();
  emitSoon();
  return { ok: true, peek: id };
}
function panelClosed(tabs) { if (peeking?.tabs === tabs) unpeek(); }
function raisePeek(tabs) { const g = peeking?.tabs === tabs && ghosts.get(peeking.id); if (g && peeking.window && !peeking.window.win.isDestroyed()) peeking.window.win.contentView.addChildView(g.view); }
function unpeek() {
  if (!peeking) return;
  clearInterval(peeking.timer);
  const g = ghosts.get(peeking.id);
  peeking = null;
  if (g && g.shownAs == null) { g.revealed = false; g.view.setVisible(false); g.view.setBounds(area(g.profile)); }
  emitSoon();
}

/**
 * IPC: ghosts:list {} / ghosts:open {} (shell + panel); ghosts:stop {id}, ghosts:take-over {id}, ghosts:peek {id, on}
 * (panel only). ghosts:list -> {ok, ghosts, cap, peek}; a panel asking also gets fresh thumbnails at once.
 */
function register(c) {
  ctx = c;
  require('./settings-store').onAnyChange((P, key, value) => {
    if (key === 'backgroundAgent' && !value.enabled) for (const g of [...ghosts.values()]) if (same(g, P) && g.ownerKind === 'agent' && g.shownAs == null) close(g.id, 'stop', P);
  });
  const idOf = p => (Number.isInteger(p.id) && p.id > 0 ? p.id : null);
  // every call acts on the sender's profile only: another profile's ghost id is "gone"
  c.handle('ghosts:list', (p, { from, profile, W, sender } = {}) => {
    // A linked result needs the waiting count but no live previews. Returning
    // to the list resumes only this window's subscription. Shell reads never do.
    if (from === 'ghosts' && p?.previews === true && W?.ghostsOpen && sender === W.ghostView?.webContents && !W.ghostRecordings) W.ghostReplayOnly = false;
    if (from === 'ghosts' && watched(profile)) for (const g of ghosts.values()) if (same(g, profile) && g.shownAs == null) { reveal(g, true); thumb(g); }
    return { ok: true, ...state(profile, W) };
  }, ['shell', 'ghosts']);
  c.handle('ghosts:open', (p, { W, from, sender } = {}) => {
    if (!p?.close) return c.toggleGhosts(W);
    if (from === 'ghosts' && sender !== W.ghostView?.webContents) {
      const tab = W.tabs.idOf(sender);
      if (tab != null) W.tabs.close(tab);
      return { ok:true };
    }
    return W?.ghostsOpen ? c.toggleGhosts(W) : { ok:true };
  }, ['shell', 'ghosts']);
  c.handle('ghosts:stop', (p, { profile } = {}) => (idOf(p) ? (close(idOf(p), 'stop', profile) ? { ok: true } : NOT_FOUND) : BAD), 'ghosts');
  // pass 4.5: shown as "keep this tab, end task" (pass 4's take over)
  c.handle('ghosts:take-over', (p, { profile } = {}) => (idOf(p) ? takeOver(idOf(p), profile) : BAD), 'ghosts');
  c.handle('ghosts:peek', (p, { profile, W } = {}) => (typeof p.on !== 'boolean' ? BAD : !p.on ? peek(null, false, profile, W) : idOf(p) ? peek(idOf(p), true, profile, W) : BAD), 'ghosts');
  // pass 4.5 (17.6.4): the panel's "take over" pauses the ghost's task (mode pause | see); hand back is takeover:hand-back
  c.handle('ghosts:pause', (p, { profile } = {}) => {
    const mode = p.mode === undefined ? 'pause' : p.mode;
    if (!idOf(p) || !['pause', 'see'].includes(mode)) return BAD;
    const g = ghosts.get(idOf(p));
    if (!g || !same(g, profile)) return NOT_FOUND;
    return require('./takeover').pause(profile || g.profile, { ghostId: g.id, mode });
  }, 'ghosts');
}

/** Re-send ghosts:update soon (takeover calls it when a task pauses or resumes). */
function refresh() { emitSoon(); }
/** Only explicitly persistent, active schedules survive the last window closing. */
function closeAll(P, scheduled) {
  for (const g of [...ghosts.values()]) if (same(g, P) && !scheduled?.has(g.id)) end(g, 'gone');
  for (const g of [...kept.values()]) if (same(g, P)) release(g);
}

/** pass 4.5 (17.2): the ghost manager as profile P sees it: the same method names, bound to P (P's window, its spaces,
 * only its ghosts). Ghost records stay in one map so ids are unique across windows and ownerOf works on any WebContents. */
function of(P) {
  return { list: () => list(P), open: o => open({ ...o, profile: P }), get: id => get(id, P), close: (id, reason) => close(id, reason, P),
    takeOver: id => takeOver(id, P), adopt: (tabId, o) => adopt(tabId, o, P), peek: (id, on) => peek(id, on, P), surface: (id, o) => surface(id, o, P), submerge: id => submerge(id, P),
    keep: id => keep(id, P), closeAll: () => closeAll(P), ownerOf, refresh, underCap, pickSession, EPOCH_AGENT_CAP };
}

/** A tab came to the front or a split moved (main): recording ghosts paint below a native cover; previews only run on screen,
 * sized to its pane (a stale size would show through the split's see-through divider). */
function paint() { relayout(); thumbRound(); }

function contents(id, P) { const g = ghosts.get(id); return g && same(g, P) ? { view: g.view, wc: g.wc } : null; }
module.exports = { of, EPOCH_AGENT_CAP, underCap, pickSession, list, open, get, close, takeOver, peek, surface, submerge, keep, refresh, closeAll, ownerOf, register, paint, panelClosed, raisePeek,
  _views: P => [...ghosts.values()].filter(g => same(g, P)).map(g => ({ id: g.id, view: g.view, shield: g.shield, revealed: !!g.revealed })), contents }; // e2e: where each ghost's view is

// node ghost.js : cap logic, the public list() shape, session choice, IPC payload rules and the in-page refusals.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(underCap('mcp', 999) && underCap('plugin', 999)); // outside agents and plugins are unlimited
  assert.ok(underCap('agent', 3));                             // under the default cap of 4
  assert.ok(!underCap('agent', 4));                            // at the cap
  assert.ok(underCap('agent', 4, 8));                          // configurable cap
  assert.deepEqual(prefs(), { cap: EPOCH_AGENT_CAP, session: 'space' }); // no ghost settings yet -> defaults
  // session choice: shared = the profile's Home partition; isolated = a fresh in-memory one (never persist:)
  assert.deepEqual(pickSession({ space: 'work' }), { isolated: false, partition: 'persist:space-home' });
  assert.deepEqual(pickSession({ space: 'work', isolated: false }, 'isolated'), { isolated: false, partition: 'persist:space-home' });
  const i1 = pickSession({ space: 'work', isolated: true }), i2 = pickSession({ space: 'home' }, 'isolated');
  for (const i of [i1, i2]) assert.ok(i.isolated && /^ghost-[0-9a-f-]{36}$/.test(i.partition));
  assert.notEqual(i1.partition, i2.partition);
  // list(): plain data only, never the view or WebContents
  assert.deepEqual(list(), []);
  ghosts.set(7, { id: 7, owner: 'claude-code', ownerKind: 'mcp', space: 'home', isolated: true, step: 'reading', cost: 0.01,
    url: 'https://a.test/', title: 'A', view: {}, wc: {}, ses: {}, handle: {}, listeners: [] });
  assert.deepEqual(list(), [{ id: 7, owner: 'claude-code', ownerKind: 'mcp', space: 'home', isolated: true, step: 'reading', cost: 0.01, url: 'https://a.test/', title: 'A', task: null, paused: false }]);
  assert.equal(get(7), ghosts.get(7).handle);
  // pass 4.5: per profile. A ghost of profile A is invisible and unreachable from B; a surfaced one says which tab it is
  const A = { id: 'default' }, B = { id: 'b2345678' };
  ghosts.get(7).profile = A; ghosts.get(7).shownAs = 12;
  assert.deepEqual(of(A).list().map(g => [g.id, g.shownAs]), [[7, 12]]); assert.deepEqual(of(B).list(), []);
  assert.equal(of(B).get(7), null); assert.equal(of(A).get(7), ghosts.get(7).handle);
  for (const fn of ['surface', 'submerge', 'keep', 'takeOver']) assert.deepEqual(of(B)[fn](7), NOT_FOUND, fn);
  assert.equal(of(B).close(7), false);
  assert.equal(ownerOf(ghosts.get(7).wc), null, 'a surfaced ghost is the owner\'s tab while paused');
  { let ended = 0; const row = ghosts.get(7); // §457: a tab the owner keeps is no longer recorded, before the agent lets go of it
    Object.assign(row, { wc: Object.assign(new (require('node:events').EventEmitter)(), { getURL: () => 'https://a.test/', isDestroyed: () => false }), replay: { end: () => { ended++; } }, kill() {} });
    assert.deepEqual(of(A).keep(7), { ok: true, tabId: 12 }); assert.equal(ended, 1, 'keeping the tab ends its recording');
    const page = handleOf(row); assert.ok(page.usesVisibleTab(12, {}) && !page.usesVisibleTab(13, {}), 'the owner\'s click there counts');
    release(row); assert.ok(!page.usesVisibleTab(12, {})); assert.equal(kept.size, 0); ghosts.set(7, Object.assign(row, { kept: false })); }
  { // §457: a tab an outside agent opened in front is recorded only while that agent works in it
    const takeover = require('./takeover'), row = { ...ghosts.get(7), visibleAgentTab: true }, start = () => takeover.task({ profile: A, owner: 'claude-code', ownerKind: 'mcp', tabs: () => [{ id: 7, isGhost: true, tabId: 12 }] });
    assert.deepEqual([{ ...row, shownAs: null }, { ...row, visibleAgentTab: false }, row].map(agentHas), [true, false, false], 'in the background, out as the owner\'s tab, in front without a task');
    const one = start(); assert.equal(agentHas(row), true, 'the agent works in it');
    takeover.pause(A, { taskId: one.id }); assert.deepEqual([one.state(), agentHas(row)], ['paused', false]); one.end();
    const acts = start(); acts.busy(new Promise(() => {})); takeover.pause(A, { taskId: acts.id });
    assert.deepEqual([acts.state(), agentHas(row)], ['pausing', false], 'nor while a step already under way settles'); acts.end(); }
  const watchA = { tabs: { spaces: { labelOf: id => id === 'home' ? 'Fieldwork' : null } } }, watchB = { tabs: {} };
  assert.equal(state(A, watchA).ghosts[0].spaceLabel, 'Fieldwork');
  assert.equal('spaceLabel' in of(A).list()[0], false);
  peeking = { id: 7, tabs: watchA.tabs, window: watchA };
  assert.equal(state(A, watchA).peek, 7); assert.equal(state(A, watchB).peek, null); assert.equal(state(B, watchA).peek, null);
  peek(null, false, A, watchB); assert.equal(peeking.id, 7, 'another window cannot stop this watch');
  panelClosed(watchB.tabs); assert.equal(peeking.id, 7); panelClosed(watchA.tabs); assert.equal(peeking, null);
  ghosts.clear();
  // IPC payload rules (fake ctx; nothing here touches Electron)
  const h = {}, sent = [];
  register({ handle: (ch, fn, from) => { h[ch] = { fn, from }; }, send: (...a) => sent.push(a), sendTo: () => {}, win: () => null, toggleGhosts: W => ({ ok: true, open: W.open = !W.open }) });
  const windowA = { open: false }, windowB = { open: false };
  assert.equal(h['ghosts:open'].fn({}, { W: windowA }).open, true); assert.equal(windowB.open, false);
  assert.equal(h['ghosts:open'].fn({}, { W: windowA }).open, false);
  assert.deepEqual(h['ghosts:list'].from, ['shell', 'ghosts']);
  for (const ch of ['ghosts:stop', 'ghosts:take-over', 'ghosts:peek']) assert.equal(h[ch].from, 'ghosts');
  assert.deepEqual(h['ghosts:list'].fn({}, { from: 'shell' }), { ok: true, ghosts: [], cap: EPOCH_AGENT_CAP, peek: null });
  for (const id of [undefined, 0, -1, 1.5, '3', null]) { assert.deepEqual(h['ghosts:stop'].fn({ id }), BAD); assert.deepEqual(h['ghosts:take-over'].fn({ id }), BAD); }
  assert.deepEqual(h['ghosts:stop'].fn({ id: 99 }), NOT_FOUND);
  assert.deepEqual(h['ghosts:take-over'].fn({ id: 99 }), NOT_FOUND);
  assert.deepEqual(h['ghosts:peek'].fn({ id: 1, on: 'yes' }), BAD);
  assert.deepEqual(h['ghosts:peek'].fn({ on: true }), BAD);
  assert.deepEqual(h['ghosts:peek'].fn({ id: 99, on: true }), NOT_FOUND);
  assert.deepEqual(h['ghosts:peek'].fn({ on: false }), { ok: true, peek: null });
  assert.equal(h['ghosts:pause'].from, 'ghosts');
  for (const p of [{}, { id: 0 }, { id: 3, mode: 'watch' }]) assert.deepEqual(h['ghosts:pause'].fn(p, {}), BAD, JSON.stringify(p));
  assert.deepEqual(h['ghosts:pause'].fn({ id: 99, mode: 'see' }, {}), NOT_FOUND);
  assert.throws(() => open({ ownerKind: 'agent' }), e => e.code === 'internal'); // no window: refused, nothing created
  // Run main's actual host lifecycle without Electron: reuse per window, isolate profiles and incognito, restore focus.
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), { EventEmitter } = require('node:events');
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8'), hosted = [], tagged = [], hidden = [];
  class View {
    constructor(options) { this.options = options; this.webContents = new EventEmitter(); Object.assign(this.webContents, { events: [], send(name, data) { this.events.push([name, data.open]); }, focus() {}, isDestroyed: () => false, async loadURL(url) { this.url = url; }, setWindowOpenHandler(fn) { this.open = fn; } }); hosted.push(this); }
    setVisible(on) { this.visible = on; } setBackgroundColor() {}
  }
  let aiFeatures = true;
  const host = vm.runInNewContext(main.slice(main.indexOf('function setGhosts('), main.indexOf('/** The chat side panel')) + '; setGhosts', {
    WebContentsView: View, OFFSCREEN: {}, path, __dirname, motion: require('./motion'), alive: W => !!W, incognito: { aiOn: P => P.ai, uiSession: P => P.session }, settings: { aiOn: () => aiFeatures },
    profiles: { tag: (wc, P) => tagged.push([wc, P]) }, looks: { attach() {} }, tabs: { GHOSTS_URL: 'file:///ghost.html' },
    ghost: { panelClosed: m => hidden.push(m), paint() {} }, layout: W => W.ghostView?.setVisible(W.ghostsOpen), endPageFs() {}, ownerFill: { close() {} }, send() {}, setImmediate,
    sendTo(W, to, ch, state) { assert.equal(to, 'ghosts'); W.ghostView?.webContents.send(ch, state); }
  });
  const windowOf = profile => ({ profile, win: { contentView: { addChildView() {} } }, ghostsOpen: false,
    tabs: { dockView(name, wc) { this.hosted = [name, wc]; }, activeId: () => 17, wcOf: () => ({ focus() { profile.focused = true; } }) } });
  const wa = windowOf(A), wb = windowOf(B), pi = { incognito: true, ai: false, session: {} }, wi = windowOf(pi);
  aiFeatures = false; assert.equal(host(wa, true), false); assert.equal(hosted.length, 0); aiFeatures = true; // §234: AI off opens no ghost view
  assert.equal(host(wa, true), true); const firstView = wa.ghostView;
  assert.equal(host(wb, true), true); assert.notEqual(wb.ghostView, firstView); assert.equal(tagged[0][1], A); assert.equal(tagged[1][1], B);
  assert.equal(wa.tabs.hosted[0], 'ghosts'); assert.equal(firstView.webContents.url, 'file:///ghost.html'); assert.equal(firstView.webContents.open().action, 'deny');
  let prevented = false; firstView.webContents.emit('will-navigate', { preventDefault() { prevented = true; } }); assert.ok(prevented);
  host(wa, false); assert.equal(firstView.visible, false); assert.ok(A.focused); assert.ok(hidden.includes(wa.tabs)); assert.equal(wb.ghostsOpen, true);
  firstView.webContents.emit('did-finish-load'); // A late finish must not restart polling in a closed panel.
  assert.deepEqual(firstView.webContents.events, [['ghosts:view', false]], 'the closed view never starts live playback');
  assert.deepEqual(wb.ghostView.webContents.events, [], 'do not choose a default recording before the view is ready');
  const wc = wb.ghostView.webContents;
  const inbox = [];
  wc.send = (name, data) => inbox.push({ name, open:data.open, ids:data.recordings });
  host(wb, true, ['older']); host(wb, true, ['most recent']);
  wc.emit('did-finish-load');
  assert.deepEqual(inbox, [{name:'ghosts:view', open:true, ids:['most recent']}]);
  assert.equal(wb.ghostRecordings, null);
  host(wa, true); assert.equal(wa.ghostView, firstView); assert.equal(hosted.length, 2);
  assert.deepEqual(firstView.webContents.events.at(-1), ['ghosts:view', true]);
  assert.equal(host(wi, true), false); assert.equal(hosted.length, 2); pi.ai = true; host(wi, true);
  assert.equal(wi.ghostView.options.webPreferences.session, pi.session); pi.ai = false; host(wi, true); assert.equal(wi.ghostsOpen, false);
  const appWC = new EventEmitter(); appWC.setWindowOpenHandler = fn => { appWC.open = fn; }; appWC.setAudioMuted = () => {};
  const appGhost = { wc: appWC, listeners: [] }; wire(appGhost);
  let externalPrevented = false;
  appWC.emit('will-frame-navigate', { url: 'slack://x', isMainFrame: false, preventDefault() { externalPrevented = true; } });
  assert.ok(externalPrevented && appGhost.externalRefusal === 'Opening other apps needs the owner');
  appGhost.externalRefusal = ''; assert.equal(appWC.open({ url: 'magnet:?xt=test' }).action, 'deny');
  assert.equal(appGhost.externalRefusal, 'Opening other apps needs the owner');
  // in-page refusals (the pure 'kind' op of the code that runs in the page)
  const nearest = { q:2, w:2, distance:-1 };
  assert.deepEqual(ghostTool('rank', {hits:[{...nearest, distance:-2}, nearest, nearest, {...nearest, w:1}]}), [nearest, nearest]);
  assert.equal(ghostTool('quality', {names:[' None  today ', 'NONE'], query:'None'}),2);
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
