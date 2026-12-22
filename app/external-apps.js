// External protocols are owner actions, bound to the initiating site's current document.
'use strict';
const path = require('node:path'), crypto = require('node:crypto'), documents = require('./page-document');
const DENIED = new Set('javascript vbscript data blob file about chrome chrome-extension devtools view-source filesystem dot epoch ws wss x-apple.systempreferences http https'.split(' '));
const OWNER = 'Opening other apps needs the owner', TTL = 60000;
const stores = new WeakMap(), pages = new WeakMap(), pending = new WeakMap();
let ctx, deps;
function classify(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\\u0000-\u001f\u007f]/.test(value) || /%(?![a-f\d]{2})/i.test(value)) return null;
  const match = /^([a-z][a-z\d+.-]*):(.+)$/i.exec(value);
  if (!match || DENIED.has(match[1].toLowerCase())) return null;
  try { const u = new URL(value); if (u.username || u.password || value.includes('://') && !u.hostname) return null; if (u.href.length > 2048) return null; return { url: u.href, scheme: match[1].toLowerCase() }; } catch { return null; }
}
function site(value) {
  try { const u = new URL(value); return documents.origin(value) && !u.username && !u.password ? u.origin : ''; } catch { return ''; }
}
function decision({ agent, internal, private: privateWindow, remembered, foreground, launched, gestureAt, now = Date.now() }) {
  if (agent || internal) return 'owner';
  if (!foreground || launched) return 'ignore';
  if (remembered && !privateWindow) return 'open';
  return gestureAt > 0 && now >= gestureAt && now - gestureAt <= 5000 ? 'sheet' : 'chip';
}
/** A remembered site opens its app by itself; a frame of another site inside it asks. window.open names no frame: there a recent click counts. */
function ownFrame(wc, origin, frame, clicked) {
  const own = f => { try { return f.origin === origin; } catch { return false; } };
  return frame ? own(frame) : clicked || (wc.mainFrame?.framesInSubtree || []).every(own);
}
function store(P) {
  if (!stores.has(P)) {
    const file = !P.incognito && P.dir ? path.join(P.dir, 'external-apps.json') : null;
    const data = file && require('./store').readJson(file, 512 * 1024), rows = new Map();
    if (Array.isArray(data?.allows)) for (const r of data.allows.slice(0, 1000)) {
      if (r && site(r.origin) === r.origin && classify(r.scheme + ':x')?.scheme === r.scheme && typeof r.name === 'string' && r.name.length <= 100) rows.set(r.origin + '\n' + r.scheme, { origin: r.origin, scheme: r.scheme, name: r.name });
    }
    stores.set(P, {
      rows,
      set(key, item) {
        const next = new Map([...this.rows].filter(([, row]) => !row.pendingRemoval));
        next.delete(key);
        if (item) {
          if (next.size >= 1000) next.delete(next.keys().next().value);
          next.set(key, item);
        }
        try {
          if (file && require('./store').writePrivate(file, JSON.stringify({ v: 1, allows: [...next.values()] })) !== false) {
            this.rows = next;
            return true;
          }
        } catch {}
        // A failed grant never starts working. A failed removal still blocks
        // automatic opens this session and stays visible for a retry.
        if (!item && this.rows.has(key)) this.rows.get(key).pendingRemoval = true;
        return false;
      }
    });
  }
  return stores.get(P);
}
function page(wc) {
  const document = documents.snapshot(wc);
  if (!documents.same(pages.get(wc)?.document, document)) pages.set(wc, { document, offered: new Set(), missing: new Set(), launched: false, at: 0 });
  return pages.get(wc);
}
function foreground(W, t) { return !W.win.isDestroyed() && W.tabs.activeId() === t.id && (ctx?.isTest || W.win.isFocused()); }
function valid(W, r) {
  return r && Date.now() < r.until && documents.current(r.wc, r.document) && site(r.wc.getURL()) === r.origin && W.tabs.wcOf(r.t.id) === r.wc && !r.t.gate && !r.t.internal && !r.t.plugin && foreground(W, r.t);
}
function send(W, data) { if (!W.shellView.webContents.isDestroyed()) W.shellView.webContents.send('external-apps:update', data); }
function clear(W) {
  const r = pending.get(W); clearTimeout(r?.timer); pending.delete(W);
  send(W, { closed: true });
  if (r?.mode === 'sheet' && !ctx.isTest && foreground(W, r.t) && !r.wc.isDestroyed()) r.wc.focus();
}
function state(W) {
  const r = pending.get(W);
  if (!valid(W, r)) { if (r) clear(W); return { closed: true }; }
  return { token: r.token, mode: r.mode, name: r.name, host: new URL(r.origin).host, origin: r.origin, scheme: r.scheme, private: !!W.profile.incognito, message: r.message, symbols: require('./data/external-app-symbols.json') };
}
async function launch(W, r, remember = false) {
  if (!valid(W, r) || page(r.wc).launched || W.profile.incognito && remember) return { ok: false, error: 'expired', message: 'Open the link again' };
  Object.assign(page(r.wc), { launched: true, at: Date.now() });
  clear(W);
  const report = text => {
    const shell = W.shellView.webContents;
    if (!shell.isDestroyed()) shell.send('ui:echo', { text });
  };
  try {
    await deps.open(r.url, { activate: true });
  } catch {
    // The consent card closed before the system opener finished.
    const message = 'Could not open this app';
    report(message);
    return { ok: false, error: 'unavailable', message };
  }
  if (remember && !store(W.profile).set(r.origin + '\n' + r.scheme, { origin: r.origin, scheme: r.scheme, name: r.name })) {
    report('Opened once. Could not save “Always allow”.');
    return { ok: true, remembered: false };
  }
  return { ok: true };
}
async function request(W, t, value, frame = null) {
  const link = classify(value); if (!link) return { ok: false, error: 'blocked-url' };
  if (t.gate || t.internal || t.plugin || t.isGhost || t.peek) { if (t.gate) t.externalRefusal = OWNER; return { ok: false, error: 'owner', message: OWNER }; }
  const wc = t.view.webContents, origin = site(wc.getURL());
  if (require('./ghost').ownerOf(wc) || require('./ghost').list(W.profile).some(g => g.shownAs === t.id)) return { ok: false, error: 'owner', message: OWNER };
  if (!origin || !foreground(W, t)) return { ok: false, error: 'no-page' };
  const p = page(wc), document = documents.snapshot(wc);
  // one offer per document, so a page cannot keep asking; the owner's next click starts over (§447)
  if (t.gestureAt > p.at) { p.launched = false; p.offered.clear(); p.missing.clear(); }
  if (p.launched || p.offered.has(link.scheme) || p.missing.has(link.scheme)) return { ok: false, error: 'already-offered' };
  p.offered.add(link.scheme); p.at = Date.now();
  let name; try { name = await deps.name(link.url); } catch {}
  const r = { ...link, t, wc, origin, document, name: String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100), token: crypto.randomUUID(), until: Date.now() + TTL };
  if (!valid(W, r)) return { ok: false, error: 'expired' };
  if (!r.name) { p.missing.add(link.scheme); r.mode = 'notice'; r.message = `No app opens ${link.scheme}: links`; }
  else {
    const allow = store(W.profile).rows.get(origin + '\n' + link.scheme);
    r.mode = decision({ agent: !!t.gate, private: W.profile.incognito, remembered: !!allow && !allow.pendingRemoval && ownFrame(wc, origin, frame, Date.now() - (t.gestureAt || 0) <= 5000),
      foreground: foreground(W, t), launched: p.launched, gestureAt: t.gestureAt });
  }
  if (r.mode === 'ignore') return { ok: false, error: 'already-offered' };
  if (r.mode === 'open') return launch(W, r);
  clear(W); p.offered.add(link.scheme); pending.set(W, r); r.timer = setTimeout(() => { if (pending.get(W) === r) clear(W); }, TTL); r.timer.unref?.();
  if (r.mode === 'sheet' && !ctx.isTest) W.shellView.webContents.focus();
  send(W, state(W)); return { ok: true, mode: r.mode };
}
// The site menu receives this origin's remembered handlers only, never a link target.
function forSite(P, origin) {
  if (P.incognito || !origin || site(origin) !== origin) return [];
  return [...store(P).rows.values()].filter(r => r.origin === origin)
    .map(r => ({ scheme:r.scheme, name:r.name, pendingRemoval:!!r.pendingRemoval }));
}
function forget(P, origin, scheme, name) {
  if (P.incognito || !origin || site(origin) !== origin || typeof scheme !== 'string' || classify(scheme + ':x')?.scheme !== scheme) return { ok:false, error:'bad-input' };
  const s = store(P), key = origin + '\n' + scheme;
  const row = s.rows.get(key);
  if (name !== undefined && (!row || row.name !== name)) return { ok:false, error:'expired' };
  return row && !s.set(key, null) ? { ok:false, error:'save' } : { ok:true };
}
function register(c) {
  ctx = c;
  deps = c.isTest ? { name: () => '', open: async () => {} } : { name: url => c.app.getApplicationNameForProtocol(url), open: (url, options) => require('electron').shell.openExternal(url, options) };
  c.handle('external-apps:state', (p, { W }) => Object.keys(p).length ? { ok: false, error: 'bad-input' } : { ok: true, ...state(W) });
  c.handle('external-apps:reply', async (p, { W }) => {
    if (Object.keys(p).some(k => !['token', 'open', 'remember'].includes(k)) || typeof p.token !== 'string' || p.token.length > 100 || typeof p.open !== 'boolean' || typeof p.remember !== 'boolean' || W.profile.incognito && p.remember) return { ok: false, error: 'bad-input' };
    const r = pending.get(W); if (!r || r.token !== p.token || !valid(W, r)) return { ok: false, error: 'expired' };
    if (!p.open) { clear(W); return { ok: true }; }
    if (!['chip', 'sheet'].includes(r.mode)) return { ok: false, error: 'bad-input' };
    return launch(W, r, p.remember && r.mode === 'sheet');
  });
  c.handle('external-apps:list', (p, { profile: P }) => Object.keys(p).length ? { ok: false, error: 'bad-input' } : { ok: true, items: P.incognito ? [] : [...store(P).rows.values()] }, 'settings');
  c.handle('external-apps:remove', (p, { profile: P }) => {
    if (Object.keys(p).sort().join(',') !== 'origin,scheme') return { ok:false, error:'bad-input' };
    return forget(P, p.origin, p.scheme);
  }, 'settings');
}
module.exports = { classify, decision, request, register, state, forSite, forget, OWNER, TTL,
  _setDeps(value) { if (!ctx?.isTest) throw Error('Test mode only'); deps = value; },
  _drop(P) { if (!ctx?.isTest) throw Error('Test mode only'); stores.delete(P); } };
