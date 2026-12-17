// Per-site permission prompts. Only explicit Always choices are remembered per origin.
// Area: privacy-blocking. Contract: ARCHITECTURE.md 14.5. File: <userData>/permissions.json.
const path = require('node:path');
const store = require('./store');

const SILENT = new Set(['fullscreen', 'clipboard-sanitized-write', 'mediaKeySystem']); // allowed without asking (mediaKeySystem: DRM, 30)
const NAMES = ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read', 'midi', 'display-capture'];
// Electron name -> ours ('media' is split below). Chromium now asks for plain requestMIDIAccess() as midiSysex: one MIDI card.
const SIMPLE = { geolocation: 'geolocation', 'geolocation-approximate': 'geolocation', notifications: 'notifications',
  'clipboard-read': 'clipboard-read', midi: 'midi', midiSysex: 'midi', 'display-capture': 'display-capture' };
// Electron's check handler can only answer yes or no, and a "no" reads as "blocked" to sites, which then never ask.
// These are asked by the request handler before any access, so before a decision their check says yes.
const ASK_FIRST = new Set(['camera', 'microphone', 'geolocation']);
const ONCE_ONLY = 'display-capture'; // Never remember a grant to share the screen.
const TEXT = { camera: 'your camera', microphone: 'your microphone', geolocation: 'your location', notifications: 'notifications',
  'clipboard-read': 'your clipboard', midi: 'your MIDI devices', 'display-capture': 'your screen' };
const MAX_ORIGINS = 1000;
const ASK_MS = 60000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Our names for an Electron permission request or check ([] = deny without asking). */
function namesFor(permission, mediaTypes) {
  if (permission === 'media') {
    const t = Array.isArray(mediaTypes) ? mediaTypes : [];
    return [...(t.includes('video') ? ['camera'] : []), ...(t.includes('audio') ? ['microphone'] : [])];
  }
  return Object.hasOwn(SIMPLE, permission) ? [SIMPLE[permission]] : [];
}

/** Canonical origin when it may be asked at all (https, or http on a loopback host), else null. */
function askableOrigin(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname))) return u.origin;
  return null;
}

/** Pure: 'deny' if any name is denied (or none given), 'allow' if every name is allowed, else 'ask'. */
function decide(stored, names) {
  const s = stored || {};
  if (!names.length || names.some(n => s[n] === 'deny')) return 'deny';
  return names.every(n => s[n] === 'allow') ? 'allow' : 'ask';
}

/** 'wants to use your camera and microphone' etc. */
function textFor(names) {
  if (names.length === 1 && names[0] === 'notifications') return 'wants to show notifications';
  if (names.length === 1 && names[0] === 'geolocation') return 'wants to know your location';
  if (names.length === 1 && names[0] === 'clipboard-read') return 'wants to read your clipboard';
  if (names.length === 1 && names[0] === 'display-capture') return 'wants to share your screen';
  const parts = names.map(n => TEXT[n]);
  return 'wants to use ' + (parts.length === 2 && names[0] === 'camera' && names[1] === 'microphone'
    ? 'your camera and microphone' : parts.join(' and '));
}

// ---- store (per profile, 17.9): origin -> { name: 'allow'|'deny' }; Map order = oldest change first ----
/** One profile's decisions: <c.userData>/permissions.json (memory only without a folder). */
function create(c = {}) {
  const origins = new Map(), pending = new Set();
  const file = c.userData ? path.join(c.userData, 'permissions.json') : null;
  const data = file ? store.readJson(file) : null;
  const raw = data && data.v === 1 && data.origins && typeof data.origins === 'object' && !Array.isArray(data.origins) ? data.origins : {};
  for (const [o, d] of Object.entries(raw)) {
    if (askableOrigin(o) !== o || !d || typeof d !== 'object' || Array.isArray(d)) continue;
    const clean = {};
    for (const n of NAMES) if (d[n] === 'deny' || (d[n] === 'allow' && n !== ONCE_ONLY)) clean[n] = d[n];
    if (Object.keys(clean).length) origins.set(o, clean);
  }
  while (origins.size > MAX_ORIGINS) origins.delete(origins.keys().next().value);
  function persist(next) {
    if (file) {
      try {
        if (store.writePrivate(file, JSON.stringify({ v:1, origins:Object.fromEntries(next) })) === false) return false;
      } catch (e) {
        process.stderr.write('permissions not saved: ' + (e.code || 'error') + '\n');
        return false;
      }
    }
    pending.clear();
    return true;
  }
  function save() { return persist(origins); }
  function remember(origin, names, value) {
    const next = new Map(origins), d = { ...next.get(origin) };
    for (const n of names) {
      if (value === 'ask') delete d[n];
      else if (n !== ONCE_ONLY || value === 'deny') d[n] = value;
    }
    next.delete(origin);
    if (Object.keys(d).length) next.set(origin,d);
    while (next.size > MAX_ORIGINS) next.delete(next.keys().next().value);
    const saved = persist(next);
    // Never leave an unsaved allowance in the map that a later save flushes.
    // Blocks and revocations take effect now even if disk persistence failed.
    if (!saved && value === 'allow') return false;
    origins.clear();
    for (const [site, decisions] of next) origins.set(site, decisions);
    if (!saved) {
      pending.add(origin);
      if (pending.size > MAX_ORIGINS) pending.delete(pending.values().next().value);
    }
    return saved;
  }
  return { origins, pending, save, remember, dispose() {} };
}
const of = require('./profiles').scoped(create);

// "allow once": kept in memory for that tab while it stays on that origin (closing it or leaving the origin ends it)
const onceProfiles = new Map();
const onceGrants = new Map(); // `${webContents id} ${origin}` -> Set of names
function grantOnce(wc, origin, names) {
  const k = wc.id + ' ' + origin;
  if (!onceGrants.has(k)) {
    onceGrants.set(k, new Set());
    onceProfiles.set(k, require('./profiles').ofWebContents(wc)?.id);
    const onNav = (_e, url) => { if (askableOrigin(url) !== origin) drop(); };
    const drop = () => { onceGrants.delete(k); onceProfiles.delete(k); if (!wc.isDestroyed()) wc.removeListener('did-navigate', onNav); };
    wc.on('did-navigate', onNav);
    wc.once('destroyed', drop);
  }
  for (const n of names) onceGrants.get(k).add(n);
}
const hasOnce = (wc, origin, names) => {
  const g = wc && !wc.isDestroyed() && onceGrants.get(wc.id + ' ' + origin);
  return !!g && names.every(n => g.has(n));
};

// The safe answer doubles as the result for Escape, dismissal and teardown. It must
// never grant access or replace a stored preference for this site.
function permissionPrompt(origin, names, sources) {
  const screen = names.includes(ONCE_ONLY);
  const choices = screen && sources?.length > 1
    ? sources.map((n, i) => ({ id: 'src:' + i, label: String(n || 'Window').slice(0, 80) }))
    : [{ id: 'once', label: screen ? 'Share once' : 'Allow in this tab' }];
  choices.push({ id: 'dismiss', label: 'Not now' });
  if (!screen) choices.push({ id: 'always', label: 'Always allow' });
  choices.push({ id: 'deny', label: 'Always block' });
  return { kind: 'permission', origin: new URL(origin).host, text: textFor(names), choices, safe: 'dismiss' };
}
// Per-document request metadata only: checks alone do not mean a site used a permission.
const used = new WeakMap();
const usedFor = (wc, origin) => { const entry = used.get(wc); return entry?.origin === origin ? [...entry.names] : []; };
/** sources: names of the screens and windows a screen request may share (§187); more than one makes the card a picker
 * and the answer that source's index (or false). */
async function request(ctx, st, { origin, names, wc, sources }) {
  if (wc && !wc.isDestroyed()) {
    if (!used.has(wc)) wc.once('did-navigate', () => used.delete(wc));
    if (used.get(wc)?.origin !== origin) used.set(wc, { origin, names: new Set() });
    for (const name of names) used.get(wc).names.add(name);
    if (names.includes('camera') || names.includes('microphone')) require('./visualizer').mediaPolicyChanged();
  }
  const verdict = decide(st.origins.get(origin), names);
  if (verdict !== 'ask') return verdict === 'allow';
  const screen = names.includes(ONCE_ONLY);
  if (!screen && hasOnce(wc, origin, names)) return true;
  if (!wc || wc.isDestroyed()) return false; // nobody left to answer for
  const ctrl = new AbortController(), abort = () => ctrl.abort();
  const nav = (e, url, inPlace, isMainFrame) => { // details object on Electron 45, positional args before that
    const main = e && e.isMainFrame !== undefined ? e.isMainFrame : isMainFrame, same = e && e.isSameDocument !== undefined ? e.isSameDocument : inPlace;
    if (main && !same) abort();
  };
  // The card does not steal focus from the requesting page. Bind Escape to
  // that page only while this card is first in its window's queue.
  const escape = (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape' || input.isComposing || input.isAutoRepeat ||
        input.meta || input.control || input.alt || input.shift) return;
    event.preventDefault();
    abort();
  };
  let timer = null; // runs once the card is on screen (cards queue in the bar)
  wc.once('destroyed', abort);
  wc.on('did-start-navigation', nav);
  try {
    const choice = await ctx.prompt(permissionPrompt(origin, names, sources), {
      signal: ctrl.signal, timeoutMs: ASK_MS + 5000, onShow: () => {
        timer = setTimeout(abort, ASK_MS);
        if (!wc.isDestroyed()) wc.on('before-input-event', escape);
      }
    });
    if (ctrl.signal.aborted) return false;
    if (choice === 'always' && !screen && !st.remember(origin, names, 'allow')) {
      if (!wc || wc.isDestroyed()) return false;
      grantOnce(wc, origin, names);
      ctx.notice?.('Couldn’t save access · Allowed in this tab only');
    }
    if (choice === 'deny' && !st.remember(origin, names, 'deny')) ctx.notice?.('Blocked until Epoch quits · Retry saving in Settings');
    if (choice === 'once' && !screen && !wc.isDestroyed()) grantOnce(wc, origin, names);
    if (screen && /^src:\d+$/.test(choice)) return Number(choice.slice(4));
    return choice === 'once' || (choice === 'always' && !screen);
  } finally {
    clearTimeout(timer);
    if (!wc.isDestroyed()) {
      wc.removeListener('destroyed', abort); wc.removeListener('did-start-navigation', nav);
      wc.removeListener('before-input-event', escape);
    }
  }
}

// Internal media is separate from website grants. An arm belongs to one current main document, never an origin.
const micArms = new WeakMap(), micEpoch = new WeakMap();
let mediaContext = { isTest: true, isInternal: () => false };
const MIC_HELP = 'Allow Epoch in System Settings › Privacy & Security › Microphone';
const media = {
  configure(context) { mediaContext = context; },
  isInternal(wc) { return !!mediaContext.isInternal(wc); },
  disarmMic(wc) { micArms.delete(wc); micEpoch.set(wc, (micEpoch.get(wc) || 0) + 1); },
  async armMic(wc, ms = 5000) {
    if (!media.isInternal(wc)) return { ok: false, error: 'bad-input', message: 'Open an Epoch page first' };
    if (mediaContext.isTest) return { ok: true, fake: true }; // never ask macOS or grant real audio in a test
    const url = wc.getURL(), epoch = micEpoch.get(wc) || 0;
    try {
      if (process.platform === 'darwin' && !await (mediaContext.askMicrophone ? mediaContext.askMicrophone() : require('electron').systemPreferences.askForMediaAccess('microphone'))) return { ok: false, error: 'denied', message: MIC_HELP };
    } catch { return { ok: false, error: 'denied', message: MIC_HELP }; }
    if (wc.isDestroyed() || wc.getURL() !== url || (micEpoch.get(wc) || 0) !== epoch || !media.isInternal(wc)) return { ok: false, error: 'aborted', message: 'Try the microphone again' };
    const arm = { url, until: Date.now() + Math.min(5000, Math.max(0, Number(ms) || 0)) };
    micArms.set(wc, arm);
    const clear = () => { if (micArms.get(wc) === arm) micArms.delete(wc); };
    wc.once('destroyed', clear); wc.once('did-navigate', clear);
    const timer = setTimeout(() => { clear(); if (!wc.isDestroyed()) { wc.removeListener('destroyed', clear); wc.removeListener('did-navigate', clear); } }, 5000); timer.unref?.();
    return { ok: true };
  },
  allowed(wc, details = {}, check = false) {
    const arm = wc && micArms.get(wc), types = check ? [details.mediaType] : details.mediaTypes;
    return !mediaContext.isTest && media.isInternal(wc) && details.isMainFrame !== false && !!arm && arm.until > Date.now() && arm.url === wc.getURL() && Array.isArray(types) && types.length === 1 && types[0] === 'audio';
  },
  install(ses) {
    const silent = new Set(['fullscreen', 'clipboard-sanitized-write']);
    ses.setPermissionRequestHandler((wc, permission, cb, details = {}) => cb(permission === 'media' ? media.allowed(wc, details) : silent.has(permission)));
    ses.setPermissionCheckHandler((wc, permission, _origin, details = {}) => permission === 'media' ? media.allowed(wc, details, true) : silent.has(permission));
  }
};

const isGhost = wc => { try { return !!require('./ghost').ownerOf(wc); } catch { return false; } };

/** Origin of the top page in wc, or null. */
function topOrigin(wc) { try { return wc && !wc.isDestroyed() ? new URL(wc.getURL()).origin : null; } catch { return null; } }

/** Session hook (request, check and display-media handlers, each bound to its profile's decisions and window), IPC
 * (settings): permissions:list, permissions:revoke on the sender's profile. */
function register(ctx) {
  looseDir = ctx.userData || null;
  const pc = (P, wc) => {
    if (!P || !ctx.windowsOf || !ctx.promptInWindow) return P && ctx.forProfile ? ctx.forProfile(P) : ctx;
    const owner = () => ctx.windowsOf(P).find(w => w.tabs?.idOf(wc) != null ||
      [...w.panels?.values() || []].some(v => v.webContents === wc));
    const window = owner();
    return { notice(text) {
      const shell = window?.shellView?.webContents;
      if (shell && !shell.isDestroyed() && !wc.isDestroyed() && owner() === window) shell.send('ui:echo', { text });
    }, async prompt(card, options) {
      if (!window) return card.safe;
      const answer = await ctx.promptInWindow(window, card, options);
      return !wc.isDestroyed() && owner() === window ? answer : card.safe;
    } };
  };
  // A display-capture request that the request handler just allowed is not asked again by the display-media handler.
  const displayOk = new Map(); // webContents id -> { origin, until }

  require('./spaces').onSession((ses, _space, P) => {
    const mine = () => st(P);
    ses.setPermissionRequestHandler((wc, permission, callback, details = {}) => {
      if (permission === 'media' && media.isInternal(wc)) return callback(media.allowed(wc, details));
      if(permission==='notifications'&&require('./focus').muted(P))return callback(false);
      if (isGhost(wc)) return callback(false); // an AI's hidden ghost tab never gets a permission, not even an "always" one
      if (permission === 'display-capture' && details.securityOrigin === 'file:///' &&
          details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio') {
        // Electron attributes tab capture to the source WebContents and the listener's file origin.
        return callback(require('./visualizer').allowCapture(wc, details));
      }
      if (SILENT.has(permission)) return callback(true);
      const names = namesFor(permission, details.mediaTypes);
      let origin = null;
      try { origin = askableOrigin(details.securityOrigin || details.requestingUrl || wc.getURL()); } catch {}
      if (!names.length || !origin) return callback(false);
      if (details.isMainFrame === false && origin !== topOrigin(wc)) return callback(false); // cross-origin iframe
      request(pc(P, wc), mine(), { origin, names, wc }).then(ok => {
        if (ok && names.includes('display-capture') && wc && !wc.isDestroyed()) displayOk.set(wc.id, { origin, until: Date.now() + 10000 });
        callback(ok);
      }, () => callback(false));
    });

    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details = {}) => {
      if (permission === 'media' && media.isInternal(wc)) return media.allowed(wc, details, true);
      if(permission==='notifications'&&(require('./focus').muted(P)||require('./presentation').onFor(P)))return false; // §199: none while presenting
      if (isGhost(wc)) return false;
      if (SILENT.has(permission)) return true;
      const names = namesFor(permission, details.mediaType ? [details.mediaType] : []);
      const origin = askableOrigin(details.securityOrigin || requestingOrigin || '');
      if (!names.length || !origin) return false;
      if (details.isMainFrame === false && details.embeddingOrigin && askableOrigin(details.embeddingOrigin) !== origin) return false;
      const verdict = decide(mine().origins.get(origin), names);
      if (verdict !== 'ask') return verdict === 'allow';
      return hasOnce(wc, origin, names) || names.every(n => ASK_FIRST.has(n));
    });

    // getDisplayMedia: the owner picks a screen or window in the bar's card (§187), never the system picker (it would skip
    // this per-site decision and the ghost check).
    ses.setDisplayMediaRequestHandler((req, callback) => {
      const deny = () => { try { callback(null); } catch {} };
      const frame = req.frame;
      const origin = askableOrigin(req.securityOrigin || (frame && frame.url) || '');
      if (!frame || !origin) return deny();
      let wc = null;
      try { wc = require('electron').webContents.fromFrame(frame); } catch {}
      if (isGhost(wc)) return deny();
      if (frame.top && frame !== frame.top && askableOrigin(frame.top.url) !== origin) return deny(); // cross-origin iframe
      const pre = wc && displayOk.get(wc.id);
      if (wc) displayOk.delete(wc.id);
      const allowed = pre && pre.origin === origin && pre.until > Date.now();
      if (!allowed && decide(mine().origins.get(origin), ['display-capture']) === 'deny') return deny(); // before listing: no screen-recording ask for a refused site
      require('electron').desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } }).then(async sources => {
        if (!sources.length) return deny();
        const picked = allowed && sources.length === 1 ? 0 : await request(pc(P, wc), mine(), { origin, names: ['display-capture'], wc, sources: sources.map(s => s.name) });
        const i = picked === true ? 0 : picked;
        if (!Number.isInteger(i) || !sources[i]) return deny();
        try { callback({ video: sources[i] }); require('./presentation').sharing(wc); } catch {} // §199: presenting until this tab leaves the page
      }).catch(deny);
    });
  });

  ctx.handle('permissions:list', (_p, { profile } = {}) => {
    const { origins, pending } = st(profile);
    return { ok:true, origins:Object.fromEntries([...origins].map(([o,d])=>[o,{...d}])), pending:[...pending] };
  }, 'settings');
  ctx.handle('permissions:retry', ({ origin }, { profile } = {}) => retry(profile, origin), 'settings');
  ctx.handle('permissions:revoke', ({ origin, permission }, { profile } = {}) => {
    const { origins, remember } = st(profile);
    const o = typeof origin === 'string' && origin.length <= 300 ? askableOrigin(origin.trim()) : null;
    if (!o || (permission !== undefined && !NAMES.includes(permission))) return { ok: false, error: 'bad-input' };
    const d = origins.get(o);
    if (!d || (permission !== undefined && !(permission in d))) return { ok: false, error: 'not-found', message: 'that is gone' };
    const names = permission === undefined ? Object.keys(d) : [permission];
    const saved = remember(o, names, 'ask');
    clearOnce(profile, o, names);
    return saved ? { ok:true } : unsaved();
  }, 'settings');
}

// A caller without a profile (plain-Node checks): one loose store, in the folder register's ctx named.
let looseStore = null, looseDir = null;
const loose = () => looseStore || (looseStore = create({ userData: looseDir }));
const st = P => (P ? of(P) : loose());

/** Owner-only site shield edits; screen sharing can only be Ask or Deny. Revoke transient grants too. */
function setForSite(P, wc, origin, permission, value) {
  if (askableOrigin(origin) !== origin || !NAMES.includes(permission) || !['ask', 'allow', 'deny'].includes(value) || (permission === ONCE_ONLY && value === 'allow')) return { ok: false, error: 'bad-input' };
  const saved = of(P).remember(origin, [permission], value);
  if (!saved && value === 'allow') return { ok:false, error:'save', message:'Couldn’t save. No new access granted.' };
  clearOnce(P, origin, [permission]);
  return saved ? { ok:true } : unsaved();
}
function clearOnce(P, origin, names) {
  if (!P) return;
  for (const [key, granted] of onceGrants) {
    if (onceProfiles.get(key) === P.id && key.endsWith(' ' + origin)) for (const name of names) granted.delete(name);
  }
}
function unsaved() {
  return { ok:false, error:'save', pending:true, message:'Changes apply until Epoch quits. Retry saving.' };
}
function retry(P, origin) {
  if (P?.incognito) return { ok:false, error:'incognito' }; // the private session has no permission file
  const local = st(P);
  if (!local.pending.has(origin)) return { ok:false, error:'expired' };
  return local.save() ? { ok:true } : unsaved();
}

module.exports = { media, usedFor, NAMES, ONCE_ONLY, hasOnce, setForSite, of, create, decide, namesFor, askableOrigin, textFor, permissionPrompt, retry, register };

// `node permissions.js`: assert-based self-check in a temp dir (no Electron).
if (require.main === module) {
  const assert = require('node:assert');
  const fs = require('node:fs'), os = require('node:os');
  // decide
  assert.strictEqual(decide(undefined, ['camera']), 'ask');
  assert.strictEqual(decide({ camera: 'allow' }, ['camera']), 'allow');
  assert.strictEqual(decide({ camera: 'allow' }, ['camera', 'microphone']), 'ask');
  assert.strictEqual(decide({ camera: 'allow', microphone: 'deny' }, ['camera', 'microphone']), 'deny');
  assert.strictEqual(decide({ camera: 'allow', microphone: 'allow' }, ['camera', 'microphone']), 'allow');
  assert.strictEqual(decide({ camera: 'allow' }, []), 'deny');
  // names: prompted ones map, everything else is denied without asking
  assert.deepStrictEqual(namesFor('media', ['video', 'audio']), ['camera', 'microphone']);
  assert.deepStrictEqual(namesFor('media', ['audio']), ['microphone']);
  assert.deepStrictEqual(namesFor('media', []), []);
  assert.deepStrictEqual(namesFor('media'), []);
  for (const p of ['geolocation', 'notifications', 'clipboard-read', 'midi', 'display-capture']) assert.deepStrictEqual(namesFor(p), [p]);
  assert.deepStrictEqual(namesFor('midiSysex'), ['midi']); // what requestMIDIAccess() arrives as now
  for (const p of ['pointerLock', 'keyboardLock', 'openExternal', 'hid', 'usb', 'serial', 'storage-access', 'idle-detection',
    'window-management', 'local-fonts', 'fullscreen', 'unknown', 'fileSystem', '__proto__', 'constructor']) assert.deepStrictEqual(namesFor(p), [], p);
  // origins: https, or http on loopback only
  assert.strictEqual(askableOrigin('https://Meet.Example/room?x=1'), 'https://meet.example');
  assert.strictEqual(askableOrigin('https://meet.example/'), 'https://meet.example');
  for (const u of ['http://localhost:3000/a', 'http://127.0.0.1/', 'http://[::1]:8080/']) assert.ok(askableOrigin(u), u);
  for (const u of ['http://example.com/', 'http://192.168.1.2/', 'file:///x/road.html', 'data:text/html,x', 'null', '', 'chrome://gpu']) assert.strictEqual(askableOrigin(u), null, u);
  assert.strictEqual(textFor(['camera', 'microphone']), 'wants to use your camera and microphone');
  assert.strictEqual(textFor(['microphone']), 'wants to use your microphone');
  assert.strictEqual(textFor(['geolocation']), 'wants to know your location');

  (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-perm-'));
    try {
      const f = path.join(dir, 'permissions.json');
      fs.writeFileSync(f, JSON.stringify({ v: 1, origins: {
        'https://ok.example': { camera: 'allow', bogus: 'allow', microphone: 'maybe', 'display-capture': 'allow' },
        'http://plain.example': { camera: 'allow' }, 'https://x.example/': { camera: 'allow' }, 'https://empty.example': {}
      } }));
      // fake ctx and session: drive the real handlers
      const h = {}, asked = [];
      let answer = 'deny';
      const ctx = { userData: dir, handle: (ch, fn) => { h[ch] = fn; },
        prompt: async req => { asked.push(req); return answer; } };
      const ses = {};
      for (const k of ['setPermissionRequestHandler', 'setPermissionCheckHandler', 'setDisplayMediaRequestHandler']) ses[k] = fn => { ses[k] = fn; };
      require('./spaces').onSession = fn => fn(ses, 'home');
      register(ctx);
      assert.deepStrictEqual(h['permissions:list']({}).origins, { 'https://ok.example': { camera: 'allow' } }); // bad shapes dropped
      const req = ses.setPermissionRequestHandler, check = ses.setPermissionCheckHandler;
      const wc = Object.assign(new (require('node:events').EventEmitter)(), { id: 7, isDestroyed: () => false, getURL: () => 'https://meet.example/room' });
      const ask = (perm, details) => new Promise(r => req(wc, perm, r, details));
      // silent, unlisted, non-https and cross-origin-iframe requests never ask
      assert.strictEqual(await ask('fullscreen', {}), true);
      assert.strictEqual(await ask('mediaKeySystem', {}), true); // DRM plays like Chrome (30); a ghost's isGhost check comes first
      assert.strictEqual(await ask('hid', { requestingUrl: 'https://meet.example/' }), false);
      assert.strictEqual(await ask('geolocation', { requestingUrl: 'http://meet.example/' }), false);
      assert.strictEqual(await ask('geolocation', { requestingUrl: 'https://ads.example/', isMainFrame: false }), false);
      assert.strictEqual(asked.length, 0);
      // deny is remembered and then answered without asking
      assert.strictEqual(await ask('media', { mediaTypes: ['video', 'audio'], securityOrigin: 'https://meet.example/', isMainFrame: true }), false);
      assert.deepStrictEqual(asked.map(a => [a.kind, a.origin, a.text, a.safe, a.choices.map(c => c.id).join()]),
        [['permission', 'meet.example', 'wants to use your camera and microphone', 'dismiss', 'once,dismiss,always,deny']]);
      assert.strictEqual(await ask('media', { mediaTypes: ['video'], securityOrigin: 'https://meet.example/', isMainFrame: true }), false);
      assert.strictEqual(asked.length, 1);
      answer = asked[0].safe;
      for (let i = 0; i < 2; i++) {
        assert.strictEqual(await ask('media', { mediaTypes: ['video', 'audio'], securityOrigin: 'https://ok.example/', isMainFrame: true }), false);
        assert.deepEqual(h['permissions:list']({}).origins['https://ok.example'], { camera: 'allow' }, 'dismiss preserves earlier decisions for a combined request');
      }
      assert.strictEqual(asked.length, 3, 'a dismissed request can ask again');
      assert.deepEqual(usedFor(wc, 'https://maps.example'), [], 'checks alone do not count as use');
      // before any decision: notifications read "no"; camera, microphone and location read "yes" (still asked on request)
      assert.strictEqual(check(wc, 'notifications', 'https://news2.example', { isMainFrame: true }), false);
      assert.strictEqual(check(wc, 'media', 'https://cam.example', { mediaType: 'video', isMainFrame: true }), true);
      assert.strictEqual(check(wc, 'geolocation', 'https://maps.example', { isMainFrame: true }), true);
      assert.strictEqual(check(wc, 'media', 'https://meet.example', { mediaType: 'video', isMainFrame: true }), false, 'a stored deny reads no');
      // once allows and stores nothing, but holds for that tab on that origin until it leaves it
      answer = 'once';
      assert.strictEqual(await ask('notifications', { requestingUrl: 'https://maps.example/', isMainFrame: true }), true);
      assert.strictEqual(h['permissions:list']({}).origins['https://maps.example'], undefined);
      assert.deepEqual(usedFor(wc, 'https://maps.example'), ['notifications']);
      assert.deepEqual(usedFor(wc, 'https://other.example'), []);
      assert.strictEqual(check(wc, 'notifications', 'https://maps.example', { isMainFrame: true }), true);
      assert.strictEqual(check({ ...wc, id: 8 }, 'notifications', 'https://maps.example', { isMainFrame: true }), false, 'another tab');
      const n1 = asked.length;
      assert.strictEqual(await ask('notifications', { requestingUrl: 'https://maps.example/', isMainFrame: true }), true);
      assert.strictEqual(asked.length, n1, 'not asked again in the same tab');
      wc.emit('did-navigate', {}, 'https://maps.example/other');
      assert.deepEqual(usedFor(wc, 'https://maps.example'), [], 'navigation clears document permission metadata');
      assert.strictEqual(check(wc, 'notifications', 'https://maps.example', { isMainFrame: true }), true, 'same origin keeps it');
      wc.emit('did-navigate', {}, 'https://elsewhere.example/');
      assert.strictEqual(check(wc, 'notifications', 'https://maps.example', { isMainFrame: true }), false, 'leaving the origin ends it');
      // Screen grants are always one use, even when the site already has another grant.
      const sh = () => ask('display-capture', { requestingUrl: 'https://ok.example/', isMainFrame: true });
      assert.strictEqual(await sh(), true);
      assert.strictEqual(asked.at(-1).choices.map(c => c.id).join(), 'once,dismiss,deny');
      assert.strictEqual(await sh(), true); assert.strictEqual(asked.length, n1 + 2, 'asked again');
      answer = 'always';
      assert.strictEqual(await sh(), false, 'always is not on offer for the screen');
      assert.ok(!('display-capture' in h['permissions:list']({}).origins['https://ok.example']));
      assert.strictEqual(await ask('geolocation', { requestingUrl: 'https://maps.example/', isMainFrame: true }), true);
      assert.strictEqual(check(wc, 'geolocation', 'https://maps.example', { isMainFrame: true }), true);
      assert.strictEqual(check(wc, 'geolocation', 'https://maps.example', { isMainFrame: false, embeddingOrigin: 'https://evil.example' }), false);
      assert.strictEqual(check(wc, 'media', 'https://ok.example', { mediaType: 'video', isMainFrame: true }), true);
      assert.strictEqual(check(wc, 'media', 'https://ok.example', { mediaType: 'audio', isMainFrame: true }), true); // undecided: asked on request
      assert.strictEqual(check(null, 'clipboard-sanitized-write', '', {}), true);
      assert.strictEqual(check(null, 'hid', 'https://ok.example', {}), false);
      // persisted 0600; a fresh load sees the same decisions
      assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).origins['https://meet.example'], { camera: 'deny', microphone: 'deny' });
      looseStore = null;
      assert.strictEqual(decide(loose().origins.get('https://maps.example'), ['geolocation']), 'allow');
      // a closed tab is never asked; a timeout, a navigation or a closed tab during the card denies once and stores nothing
      const n = asked.length;
      const dead = { ...wc, isDestroyed: () => true };
      assert.strictEqual(await new Promise(r => req(dead, 'notifications', r, { requestingUrl: 'https://news.example/', isMainFrame: true })), false);
      assert.strictEqual(asked.length, n);
      const ears = {};
      const leaving = { ...wc, once: (ev, fn) => { ears[ev] = fn; }, on: (ev, fn) => { ears[ev] = fn; } };
      ctx.prompt = (r, { signal }) => new Promise(res => { asked.push(r); signal.addEventListener('abort', () => res(r.safe)); });
      const pending = new Promise(r => req(leaving, 'notifications', r, { requestingUrl: 'https://news.example/', isMainFrame: true }));
      ears['did-start-navigation']({ isMainFrame: true, isSameDocument: true }); // pushState: the card stays
      ears['did-start-navigation']({ isMainFrame: false, isSameDocument: false }); // an iframe: the card stays
      assert.strictEqual(asked.length, n + 1);
      ears['did-start-navigation']({ isMainFrame: true, isSameDocument: false });
      assert.strictEqual(await pending, false);
      assert.strictEqual(h['permissions:list']({}).origins['https://news.example'], undefined);
      // revoke one decision, then the whole origin; bad input and unknown origins
      assert.deepStrictEqual(h['permissions:revoke']({ origin: 'https://meet.example', permission: 'camera' }), { ok: true });
      assert.deepStrictEqual(h['permissions:list']({}).origins['https://meet.example'], { microphone: 'deny' });
      assert.deepStrictEqual(h['permissions:revoke']({ origin: 'https://meet.example/' }), { ok: true });
      assert.strictEqual(h['permissions:list']({}).origins['https://meet.example'], undefined);
      assert.strictEqual(h['permissions:revoke']({ origin: 'https://meet.example' }).error, 'not-found');
      for (const p of [{}, { origin: 3 }, { origin: 'http://plain.example' }, { origin: 'https://ok.example', permission: 'usb' }]) {
        assert.strictEqual(h['permissions:revoke'](p).error, 'bad-input', JSON.stringify(p));
      }
      // A file that cannot accept changes must never collect a future grant.
      const refused = 'https://refused.example', notices = [];
      const write = store.writePrivate, mock = { prompt:async()=>answer, notice:s=>notices.push(s) };
      loose().remember(refused, ['camera'], 'allow');
      try {
        store.writePrivate = () => false;
        answer = 'always';
        assert.ok(await request(mock, loose(), { origin:refused, names:['microphone'], wc }));
        assert.ok(hasOnce(wc, refused, ['microphone']) && notices.at(-1).includes('this tab only'));
        assert.equal(loose().origins.get(refused).microphone, undefined);
        assert.equal(h['permissions:revoke']({origin:refused,permission:'camera'}).error, 'save');
        assert.equal(loose().origins.has(refused),false);
        assert.equal(create({userData:dir}).origins.get(refused).camera,'allow');
        store.writePrivate = () => { throw Object.assign(Error(), {code:'ENOSPC'}); };
        answer = 'deny';
        assert.equal(await request(mock, loose(), { origin:refused, names:['notifications'], wc }),false);
        assert.equal(loose().origins.get(refused).notifications,'deny');
        assert.ok(notices.at(-1).includes('Blocked'));
        assert.deepEqual(h['permissions:list']({}).pending,[refused]);
        assert.equal(h['permissions:retry']({origin:'https://another.example'}).error,'expired');
        assert.equal(h['permissions:retry']({origin:refused}).error,'save');
      } finally { store.writePrivate=write; }
      assert.equal(h['permissions:retry']({origin:refused}).ok,true);
      assert.deepEqual(h['permissions:list']({}).pending,[]);
      assert.deepEqual(create({userData:dir}).origins.get(refused),{notifications:'deny'});
      wc.emit('did-navigate', {}, 'https://elsewhere.example/');
      assert.equal(hasOnce(wc, refused, ['microphone']),false);
      // the cap drops the oldest origin
      for (let i = 0; i < MAX_ORIGINS + 3; i++) loose().remember(`https://o${i}.example`, ['midi'], 'deny');
      assert.strictEqual(loose().origins.size, MAX_ORIGINS);
      assert.ok(!loose().origins.has('https://o2.example') && loose().origins.has('https://o3.example'));
      // a corrupt file is moved aside and the store starts empty
      fs.writeFileSync(f, '{nope');
      looseStore = null;
      assert.strictEqual(loose().origins.size, 0); assert.ok(fs.existsSync(f + '.bad'));
      // per profile (17.9): two profiles' folders never share a decision
      const dA = path.join(dir, 'A'), dB = path.join(dir, 'B'); fs.mkdirSync(dA); fs.mkdirSync(dB);
      create({ userData: dA }).remember('https://a.example', ['camera'], 'deny');
      assert.ok(create({ userData: dA }).origins.has('https://a.example') && !create({ userData: dB }).origins.has('https://a.example'));
      { // §187: a screen request with several sources is a picker; the answer is the source's index
        const wc = { isDestroyed: () => false, once() {}, on() {}, removeListener() {} }, st = { origins: new Map(), remember: () => assert.fail('a pick is never stored') };
        let seen = null; const pick = choice => ({ prompt: async req => { seen = req; return choice; } });
        assert.strictEqual(await request(pick('src:1'), st, { origin: 'https://ok.example', names: ['display-capture'], wc, sources: ['Entire screen', 'Notes — List'] }), 1);
        assert.deepStrictEqual(seen.choices.map(c => c.id), ['src:0', 'src:1', 'dismiss', 'deny']);
        assert.strictEqual(await request(pick(seen.safe), st, { origin: 'https://ok.example', names: ['display-capture'], wc, sources: ['Screen', 'Notes'] }), false);
        assert.strictEqual(await request(pick('once'), st, { origin: 'https://ok.example', names: ['display-capture'], wc, sources: ['Entire screen'] }), true, 'one source: allow once as before');
      }
      console.log('permissions self-check ok');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
