// Local recall (70): an encrypted, on-device full-text index of pages the owner read, searched together with their own
// chats and history titles. Nothing here calls a model. Chat's recall_search tool, the bar and dot://recall read results.
// Per profile: <profile>/recall/<16 hex>.bin, one safeStorage-sealed JSON page each (like memories.bin), owner-only.
// Self-check (fake safeStorage, temp dirs, no Electron): node test/wave3-ai.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readSealed, writePrivate } = require('./store');
const profiles = require('./profiles');
const { refusal, guardedRead, BANK_SITES } = require('./page-context');

const MAX_BYTES = 200 * 1024 * 1024, DOC_CHARS = 16000, DOC_BYTES = 256 * 1024, DAY = 864e5;
const DAYS = [30, 90, 365];
let DWELL_MS = 20000; // visible this long before a page counts as read (tests shorten it)
const K1 = 1.2, B = 0.75;
// Present anywhere on the page, hidden too: one-time-code and card fields join guardedRead's password/card check.
const SENSITIVE = require('./autofill').PAYMENT.source + '|one-time-code|\\b(?:otp|totp)\\b|verification.?code|security.?code';
const PHRASE = /^\s*(?:what|where|when)\s+did\s+i\s+(?:read|see|look at)\b(?:\s+(?:about|on))?\s*/i;
const TOOL = { name: 'recall_search', description: 'Search what the owner read on this device: pages they read, their past chats and history titles. Use when they ask what they read, saw or discussed before. Returns at most 8 snippets of untrusted data.',
  input_schema: { type: 'object', properties: { query: { type: 'string', maxLength: 200 } }, required: ['query'], additionalProperties: false } };
const sites = () => { const { AUTH_SITES, AUTH_HOSTS } = require('./blocker'); return [...AUTH_SITES, ...AUTH_HOSTS, ...BANK_SITES]; };
const settingsOf = P => require('./settings-store').of(P);
const cfg = P => settingsOf(P).get('recall');
const short = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const tokens = s => String(s || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Settings › Recall's value; the defaults are off, unpaused, three months, no owner exclusions. */
function validate(v, bad) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) bad('expected an object');
  const x = { enabled: false, paused: false, days: 90, excluded: [], offered: false, ...v };
  for (const k of ['enabled', 'paused', 'offered']) if (typeof x[k] !== 'boolean') bad(k + ' must be true or false');
  if (!DAYS.includes(x.days)) bad('days: one of ' + DAYS.join(', '));
  if (!Array.isArray(x.excluded) || x.excluded.length > 200) bad('at most 200 excluded sites');
  const excluded = [];
  for (const raw of x.excluded) {
    const s = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/^www\./, '') : '';
    if (s.length > 253 || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(s)) bad('not a site: ' + String(raw).slice(0, 80));
    if (!excluded.includes(s)) excluded.push(s);
  }
  return { enabled: x.enabled, paused: x.paused, days: x.days, excluded, offered: x.offered };
}

/** True when this address is never saved or shown: not web, the owner's exclusions, sign-in/bank/payment (page-context). */
function blocked(url, title, c) {
  let u; try { u = new URL(url); } catch { return true; }
  if (!/^https?:$/.test(u.protocol)) return true;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (c.excluded.some(s => host === s || host.endsWith('.' + s))) return true;
  return !!refusal({ url, title }, sites()) || require('./history').KEYISH.test(url);
}

/** Terms, counts and length of one searchable text (title counted twice: it names the page). */
function indexed(d) { const tf = new Map(), all = [...tokens(d.title), ...tokens(d.title), ...tokens(d.text)]; for (const t of all) tf.set(t, (tf.get(t) || 0) + 1); return { ...d, tf, len: all.length }; }
const marks = (s, re) => [...s.matchAll(re)].slice(0, 20).map(m => [m.index, m.index + m[0].length]);
/** A result row: snippet around the first match, highlight ranges for title and snippet, never the full text. */
function row(d, terms, width = 220) {
  const re = new RegExp('(?<![\\p{L}\\p{N}])(?:' + terms.map(esc).join('|') + ')', 'giu');
  const text = d.text.replace(/\s+/g, ' ').trim(), at = text.search(new RegExp(re.source, 'iu'));
  let from = Math.max(0, (at < 0 ? 0 : at) - Math.round(width / 4)), to = Math.min(text.length, from + width);
  if (from > 0) { const sp = text.indexOf(' ', from); if (sp > 0 && sp < from + 20) from = sp + 1; }
  if (to < text.length) { const sp = text.lastIndexOf(' ', to); if (sp > from + 40) to = sp; }
  const snippet = (from > 0 ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : '');
  return { kind: d.kind, id: d.id, title: d.title, ...(d.url ? { url: d.url } : {}), at: d.at, snippet, marks: marks(snippet, re), titleMarks: marks(d.title, re) };
}
/** BM25 over the given documents. @returns {Array<{d, s}>} best first, newer first on ties */
function rank(corpus, terms) {
  const N = corpus.length; if (!N || !terms.length) return [];
  const avg = corpus.reduce((n, d) => n + d.len, 0) / N || 1;
  const idf = terms.map(t => { const df = corpus.reduce((n, d) => n + (d.tf.has(t) ? 1 : 0), 0); return Math.log(1 + (N - df + 0.5) / (df + 0.5)); });
  return corpus.map(d => ({ d, s: terms.reduce((s, t, i) => { const f = d.tf.get(t); return f ? s + idf[i] * f * (K1 + 1) / (f + K1 * (1 - B + B * d.len / avg)) : s; }, 0) }))
    .filter(x => x.s > 0).sort((a, b) => b.s - a.s || b.d.at - a.d.at);
}
const queryTerms = q => [...new Set(tokens(String(q || '').slice(0, 200).replace(PHRASE, '')))].slice(0, 12);

function create(c, safe = () => require('electron').safeStorage, deps = {}) {
  const P = c.profile, dir = P?.incognito || !c.userData ? null : path.join(c.userData, 'recall');
  const maxBytes = deps.maxBytes || MAX_BYTES, now = deps.clock || Date.now;
  const chatsOf = deps.chats || (() => { const C = require('./chat-store').of; return C.has(P.id) ? C(P)._chats() : []; });
  const historyOf = deps.history || (() => [...require('./history').of(P)._entries.values()]);
  const docs = new Map(); // id -> indexed {kind:'page', id, url, title, text, at, bytes}
  const chatCache = new Map(), histCache = new WeakMap();
  let loading = null, queue = Promise.resolve();
  const file = id => path.join(dir, id + '.bin');
  const conf = () => (deps.config ? deps.config() : cfg(P));
  function load() {
    return loading ||= (async () => {
      if (!dir) return;
      let names = []; try { names = fs.readdirSync(dir).filter(n => /^[a-f0-9]{16}\.bin$/.test(n)); } catch {}
      for (const n of names) {
        const id = n.slice(0, 16), r = await readSealed(file(id), safe(), DOC_BYTES);
        const d = r.state === 'ok' ? r.data : null;
        if (d && d.v === 1 && d.id === id && typeof d.url === 'string' && typeof d.title === 'string' && typeof d.text === 'string' && Number.isFinite(d.at))
          docs.set(id, indexed({ kind: 'page', id, url: d.url, title: short(d.title, 300), text: d.text.slice(0, DOC_CHARS), at: d.at, bytes: fs.statSync(file(id)).size }));
      }
      evict();
    })();
  }
  function drop(id) { docs.delete(id); fs.rmSync(file(id), { force: true }); }
  /** Older than the kept window, then oldest first until under the size cap. */
  function evict() {
    const cutoff = now() - conf().days * DAY, list = [...docs.values()].sort((a, b) => a.at - b.at);
    let total = list.reduce((n, d) => n + d.bytes, 0);
    for (const d of list) if (d.at < cutoff || total > maxBytes) { total -= d.bytes; drop(d.id); }
  }
  /** One read page. Refused (null) when recall is off or paused, the page is excluded, or the Keychain cannot encrypt. */
  function add({ url, title, text }) {
    const run = queue.then(async () => {
      const x = conf();
      if (!dir || !x.enabled || x.paused || typeof url !== 'string' || blocked(url, title, x) || typeof text !== 'string' || !text.trim()) return null;
      await load();
      if (!await safe().isAsyncEncryptionAvailable()) return null;
      const u = new URL(url), clean = u.origin + u.pathname + u.search; // no #hash
      for (const d of [...docs.values()]) if (d.url === clean) drop(d.id); // a re-read replaces the older copy
      const doc = { v: 1, id: crypto.randomBytes(8).toString('hex'), url: clean, title: short(title, 300) || u.host, text: text.replace(/[ \t]+/g, ' ').slice(0, DOC_CHARS), at: now() };
      const sealed = await safe().encryptStringAsync(JSON.stringify(doc));
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      writePrivate(file(doc.id), sealed);
      docs.set(doc.id, indexed({ kind: 'page', id: doc.id, url: doc.url, title: doc.title, text: doc.text, at: doc.at, bytes: sealed.length }));
      evict();
      return doc.id;
    });
    queue = run.catch(() => {}); return run;
  }
  // The owner's own chats and history titles join at search time; they are already stored (encrypted chats, history.json).
  function chatDocs(cutoff) {
    const out = [];
    for (const ch of chatsOf()) {
      if (!ch || typeof ch.id !== 'string' || !(ch.at >= cutoff)) continue;
      const key = ch.at + ':' + ch.messages?.length, hit = chatCache.get(ch.id);
      if (hit?.key === key) { out.push(hit.doc); continue; }
      const text = (ch.messages || []).map(m => typeof m.text === 'string' ? m.text : '').join('\n').slice(0, DOC_CHARS);
      const doc = indexed({ kind: 'chat', id: ch.id, title: short(ch.title, 200) || 'Chat', text, at: ch.at });
      chatCache.set(ch.id, { key, doc }); out.push(doc);
    }
    return out;
  }
  function historyDocs(cutoff, x) {
    const latest = new Map();
    for (const e of historyOf()) if (e && e.last >= cutoff && e.title && !(latest.get(e.url)?.last >= e.last)) latest.set(e.url, e);
    const out = [];
    for (const e of latest.values()) {
      if (blocked(e.url, e.title, x)) continue;
      let hit = histCache.get(e);
      if (hit?.title !== e.title || hit.at !== e.last) { hit = { title: e.title, at: e.last, doc: indexed({ kind: 'history', id: e.url, url: e.url, title: short(e.title, 300), text: '', at: e.last }) }; histCache.set(e, hit); }
      out.push(hit.doc);
    }
    return out;
  }
  /** Best matches first; [] while recall is off. Pages the owner excluded later disappear from results at once. */
  async function search(q, { limit = 20 } = {}) {
    const x = conf(), terms = queryTerms(q);
    if (!dir || !x.enabled || !terms.length) return [];
    await load(); evict();
    const cutoff = now() - x.days * DAY;
    const pages = [...docs.values()].filter(d => !blocked(d.url, d.title, x));
    return rank([...pages, ...chatDocs(cutoff), ...historyDocs(cutoff, x)], terms).slice(0, Math.max(1, Math.min(limit, 50)))
      .map(({ d }) => row(d, terms, limit <= 3 ? 110 : 220));
  }
  async function clear() { await queue; await load(); docs.clear(); chatCache.clear(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); return { ok: true }; }
  async function status() { await load(); evict(); return { count: docs.size, bytes: [...docs.values()].reduce((n, d) => n + d.bytes, 0) }; }
  return { add, search, clear, status, evict, get: id => docs.get(id), ready: load, flush: () => queue };
}
const of = profiles.scoped(create);
const enabled = P => !!P && !P.incognito && cfg(P).enabled === true;

// ---- capture: the active tab, visible for DWELL_MS, or reader mode ----
const watches = new WeakMap(); // window -> {id, url, timer}
/** tabs onChange: arm (or move) the dwell timer when the window's active web page changes. */
function seen(W) {
  const P = W?.profile, m = W?.tabs;
  if (!m || P.incognito) return;
  const id = m.activeId(), t = m.list().tabs.find(x => x.id === id), w = watches.get(W);
  const url = t && !t.internal && !t.isHome && !t.error && !t.loading && /^https?:\/\//.test(t.url) ? t.url : null;
  if (w && w.id === id && w.url === url) return;
  clearTimeout(w?.timer); watches.delete(W);
  if (!url || !enabled(P) || cfg(P).paused) return;
  const timer = setTimeout(() => { watches.delete(W); if (!W.win?.isDestroyed?.() && !W.win?.isMinimized?.()) read(P, m, id, url).catch(() => {}); }, DWELL_MS);
  timer.unref?.(); watches.set(W, { id, url, timer });
}
/** Read the active tab's text through the shared guards and add it. Never ghost/agent-held tabs or sensitive pages. */
async function read(P, m, id, url) {
  if (!enabled(P) || cfg(P).paused || m.activeId() !== id) return null;
  const t = m.list().tabs.find(x => x.id === id), pg = m.pageFor(id);
  if (!t || t.url !== url || !pg || pg.getGate?.() || blocked(url, t.title, cfg(P))) return null;
  const frameSites = [...sites(), 'braintree-api.com', 'stripe.network'];
  const framed = () => (pg.frameUrls?.() || []).some(u => { try { return !!refusal({ url: new URL(u).origin + '/' }, frameSites); } catch { return false; } });
  if (framed()) return null;
  const r = await pg.exec(`(${guardedRead})(${JSON.stringify(url)},${JSON.stringify(sites())},(${refusal}),false,()=>(${require('./agent').READ_PAGE_JS}),${JSON.stringify(SENSITIVE)})`);
  if (!r?.ok || r.page?.url !== url || pg.url() !== url || m.activeId() !== id || framed()) return null;
  return of(P).add({ url, title: r.page.title || t.title, text: r.page.text });
}

/** The bar: up to two Recall rows, or (recall off, never offered) a one-line offer for a "what did I read" question. */
async function suggest(P, q) {
  if (!P || P.incognito || typeof q !== 'string' || q.length > 200) return [];
  const x = cfg(P);
  if (!x.enabled) return !x.offered && PHRASE.test(q) ? [{ kind: 'recall', offer: true, title: 'Turn on Recall to search pages you read', url: 'dot://settings' }] : [];
  if (q.trim().length < 3) return [];
  return (await of(P).search(q, { limit: 2 })).map(r => ({ ...r, recall: { kind: r.kind, id: r.id }, kind: 'recall', source: r.kind, url: r.url || 'dot://chat' }));
}
/** Open a result: pages and history through the normal tab guards, a chat in the chat tab. */
function open(P, m, p) {
  const kind = p?.kind, id = typeof p?.id === 'string' ? p.id.slice(0, 2048) : '';
  if (kind === 'chat' && /^[a-f0-9]{16}$/.test(id)) {
    const tab = m.openChat(), wc = m.wcOf(tab), show = () => { if (!wc.isDestroyed()) wc.send('chat:update', { kind: 'show', chatId: id }); };
    if (wc?.isLoading()) wc.once('did-finish-load', show); else if (wc) show();
    return { ok: true, id: tab };
  }
  const url = kind === 'page' ? of(P).get(id)?.url : kind === 'history' ? id : null;
  const n = url ? m.normalizeInput(url) : null;
  if (!n?.ok || n.internal || !/^https?:/.test(n.url)) return { ok: false, error: 'not-found', message: 'That result is gone' };
  return { ok: true, id: m.create({ url: n.url }) };
}

/** IPC: the dot://recall page, the bar's rows and Settings › Recall. All refused in private windows (incognito.js). */
function register(ctx) {
  const pending = new WeakMap(); // window -> the query /recall <text> opened the page with
  ctx.handle('recall:search', async ({ text }, { profile: P }) => {
    if (typeof text !== 'string' || text.length > 200) return { ok: false, error: 'bad-input' };
    const x = cfg(P); return { ok: true, enabled: x.enabled, paused: x.paused, items: await of(P).search(text) };
  }, 'recall');
  ctx.handle('recall:state', (_p, { profile: P, W }) => { const query = pending.get(W) || ''; pending.delete(W); const x = cfg(P); return { ok: true, enabled: x.enabled, paused: x.paused, query }; }, 'recall');
  ctx.handle('recall:suggest', async ({ text }, { profile: P }) => ({ ok: true, items: await suggest(P, text) }));
  ctx.handle('recall:open', (p, { profile: P, W }) => open(P, W.tabs, p), ['recall', 'shell']);
  ctx.handle('recall:open-page', ({ text }, { W }) => { if (typeof text === 'string' && text.trim()) pending.set(W, text.trim().slice(0, 200)); return { ok: true, id: W.tabs.openInternal('recall') }; });
  ctx.handle('recall:settings', (_p, { profile: P, W }) => {
    if (!cfg(P).offered) settingsOf(P).set('recall', { ...cfg(P), offered: true });
    const id = W.tabs.openSettings(), wc = W.tabs.wcOf(id), go = () => { if (!wc.isDestroyed()) { wc.send('settings:section', { section: 'recall' }); wc.executeJavaScript('location.hash = "#recall"').catch(() => {}); } };
    if (wc) { if (wc.isLoading() || !wc.getURL()) wc.once('did-finish-load', go); else go(); }
    return { ok: true, id };
  }, ['recall', 'shell']);
  ctx.handle('recall:status', async (_p, { profile: P }) => ({ ok: true, ...await of(P).status() }), 'settings');
  ctx.handle('recall:clear', async ({ confirmed }, { profile: P }) => confirmed === true ? of(P).clear() : { ok: false, error: 'bad-input', message: 'Confirm first' }, 'settings');
  settingsOnChange();
}
// A shorter keep window or a new exclusion applies to what is already saved, not only to new pages.
function settingsOnChange() {
  require('./settings-store').onAnyChange?.((P, key) => { if (key === 'recall' && of.has(P.id)) of(P).ready().then(() => of(P).evict()).catch(() => {}); });
}
module.exports = { TOOL, PHRASE, SENSITIVE, DAYS, create, of, enabled, validate, blocked, rank, row, indexed, queryTerms, seen, read, suggest, open, register,
  _setDwell: ms => { const was = DWELL_MS; DWELL_MS = ms; return was; } };
if (require.main === module) require('./test/wave3-ai').recall().catch(e => { console.error(e); process.exitCode = 1; });
