// Browser profiles (Chromium-style, one window per profile): the registry, folders, window binding, sender -> profile,
// create/rename/recolour/lock/delete and the Touch ID lock. Main process; Electron is required inside functions.
// Area: profiles-spaces. Contract: ARCHITECTURE.md 17.2-17.5. Self-check: node profiles.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson, writePrivate } = require('./store');
const { PROFILES_DIRNAME, EPHEMERAL_ROOT } = require('./paths');

const DEFAULT_ID = 'default';
const PALETTE = Object.freeze(['#ff6a2b', '#5aa9e6', '#7bc47f', '#c792ea', '#e6c35a', '#e06c75', '#ecebe6']);
const ID_RE = /^(default|[a-z0-9]{8})$/;
const REGISTRY = 'profiles.json', META = 'profile.json';
const MAX_NAME = 32;
const CTRL = /[\u0000-\u001f\u007f-\u009f]/;
// what profiles.json.trash may name: a partition folder of a deleted profile (17.3.6); anything else is ignored
const TRASHABLE = /^(Partitions\/(space-[a-z0-9]{1,16}|p-[a-z0-9]{8}-[a-z0-9]{1,16})|Profiles\/(default|[a-z0-9]{8})\/Deleted-space-[a-z0-9]{1,16}|Backup-4\.5-[a-z0-9-]{1,40}|Profiles\/\.default\.broken-[0-9-]{1,40}|Partitions\/panel-(default|[a-z0-9]{8})-[a-z0-9]{1,32}|Partitions\/site-app-(default|[a-z0-9]{8})-[a-f0-9]{32})$/;
// what deleting the first (migrated) profile also sends to the Trash: the migration's copies of its old data
const MIGRATION_LEFTOVERS = [['', /^Backup-4\.5-[a-z0-9-]{1,40}$/], [PROFILES_DIRNAME, /^\.default\.broken-[0-9-]{1,40}$/]];

let root = null;
let ctx = null;
const records = new Map();  // id -> Profile: the same object for the app's life (name/color/locked change in place)
let order = [];             // display order of ids
let recent = [];            // most recently used first (the launch fallback when the last one stays locked)
let trash = [];             // partition folders queued for the Trash at the next launch
let last = null;            // the most recently focused profile id
const tags = new Map();     // webContents id -> profile id
const windows = new Map();  // profile id -> the window record main.js binds (17.3.1)
const unlocked = new Set(); // locked profiles opened with Touch ID this run (until their window closes)
const unlockListeners = new Set(); // fn(P) whenever a locked profile unlocks
let touchId = null;         // test hook: async reason -> boolean
let trashFn = null;         // test hook: async absolutePath -> void (throws on failure)
let opener = null;          // main: async P -> void, opens (or focuses) P's window
const ephemerals = new Map(); // pass D1 (25.4): id -> an incognito pseudo-profile; resolvable by tag, never listed or saved

const codeErr = (code, message) => Object.assign(new Error(message), { code });
const fail = (error, message) => ({ ok: false, error, message });
const dirOf = id => path.join(root, PROFILES_DIRNAME, id);
const rawJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };

/** 1–32 characters, trimmed, no control characters; else null. */
function cleanName(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s && s.length <= MAX_NAME && !CTRL.test(s) ? s : null;
}
const nameTaken = (name, except) => [...records.values()].some(P => P !== except && P.name.toLowerCase() === name.toLowerCase());

/** profile.json, rewritten in place: fields this module does not own (migrated) are kept. */
function writeMeta(P) {
  const file = path.join(P.dir, META), cur = rawJson(file);
  writePrivate(file, JSON.stringify({ ...(cur && typeof cur === 'object' && !Array.isArray(cur) ? cur : {}),
    v: 1, id: P.id, name: P.name, color: P.color, locked: P.locked, createdAt: P.createdAt }));
}
function writeRegistry() { // locks: kept here too, so a damaged profile.json never quietly unlocks a profile
  writePrivate(path.join(root, REGISTRY), JSON.stringify({ v: 1, order, last, trash, recent, locks: list().filter(P => P.locked).map(P => P.id) }));
}

function readMeta(id) {
  const m = readJson(path.join(dirOf(id), META), 64 * 1024); // unreadable -> profile.json.bad, rebuilt below
  require('./data-format').assertReadable(META,m);
  if (!m || typeof m !== 'object' || m.id !== id) return null;
  return { id, name: cleanName(m.name) || (id === DEFAULT_ID ? 'main' : 'profile ' + id), color: PALETTE.includes(m.color) ? m.color : PALETTE[0],
    locked: m.locked === true, dir: dirOf(id), createdAt: Number.isFinite(m.createdAt) ? m.createdAt : 0 };
}

/**
 * Sync, before any store: the profile list from Profiles/<id>/profile.json (profiles.json only keeps the order, the
 * last-used one and the Trash queue, and is rebuilt when lost). A profile folder whose profile.json is missing or
 * unreadable keeps its data and gets a fresh profile.json. With no profile at all (plain-Node checks; in the app
 * migrate.js always leaves one) a fresh default is made. Returns a promise that settles once the Trash queue from an
 * earlier delete is emptied (never rejects; awaiting it is optional, those partitions are never used again).
 */
function init(r) {
  root = r;
  records.clear(); tags.clear(); windows.clear(); unlocked.clear(); ephemerals.clear();
  const reg = readJson(path.join(root, REGISTRY), 1024 * 1024);
  require('./data-format').assertReadable(REGISTRY,reg);
  const locks = reg && typeof reg === 'object' && Array.isArray(reg.locks) ? reg.locks : [];
  let ids = [];
  try { ids = fs.readdirSync(path.join(root, PROFILES_DIRNAME), { withFileTypes: true }).filter(d => d.isDirectory() && ID_RE.test(d.name)).map(d => d.name); } catch {}
  for (const id of ids) {
    let P = readMeta(id);
    if (!P) { P = { id, name: id === DEFAULT_ID ? 'main' : 'profile ' + id, color: PALETTE[0], locked: locks.includes(id), dir: dirOf(id), createdAt: 0 }; writeMeta(P); }
    else if (locks.includes(id) && !P.locked) { P.locked = true; writeMeta(P); } // fail closed: either file saying locked wins
    records.set(id, P);
  }
  if (!records.size) {
    const P = { id: DEFAULT_ID, name: 'main', color: PALETTE[0], locked: false, dir: dirOf(DEFAULT_ID), createdAt: Date.now() };
    fs.mkdirSync(P.dir, { recursive: true });
    writeMeta(P);
    writePrivate(path.join(P.dir, 'spaces.json'), JSON.stringify({ v: 1, spaces: [{ id: 'home', name: 'home' }] }));
    records.set(P.id, P);
  }
  for (const P of records.values()) for (const other of records.values()) // names stay unique even after a hand edit
    if (other !== P && other.createdAt <= P.createdAt && other.name.toLowerCase() === P.name.toLowerCase()) { P.name = (P.name.slice(0, MAX_NAME - 9) + ' ' + P.id).slice(0, MAX_NAME); break; }
  const ok = reg && reg.v === 1 && typeof reg === 'object';
  const listed = ok && Array.isArray(reg.order) ? reg.order.filter(id => records.has(id)) : [];
  const rest = [...records.values()].filter(P => !listed.includes(P.id)).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)).map(P => P.id);
  order = [...new Set([...listed, ...rest])];
  last = ok && records.has(reg.last) ? reg.last : order[0];
  recent = ok && Array.isArray(reg.recent) ? [...new Set(reg.recent.filter(id => records.has(id)))] : [];
  trash = ok && Array.isArray(reg.trash) ? [...new Set(reg.trash.filter(p => typeof p === 'string' && TRASHABLE.test(p)))] : [];
  if (!ok || JSON.stringify([reg.order, reg.last, locks]) !== JSON.stringify([order, last, list().filter(P => P.locked).map(P => P.id)])) writeRegistry();
  return emptyTrash();
}

/** Moves the queued partition folders of deleted profiles to the Trash. Failures stay queued for the next launch. */
async function emptyTrash() {
  if (!trash.length) return;
  const keep = [];
  for (const rel of trash) {
    const abs = path.join(root, ...rel.split('/'));
    if (!fs.existsSync(abs)) continue;
    try { await toTrash(abs); } catch { keep.push(rel); }
  }
  trash = keep;
  try { writeRegistry(); } catch {}
}

/** Queue a deleted space's metadata archive through the same next-launch Trash path. */
function trashSpace(P, id, data) {
  if (!root || P.incognito || get(P.id) !== P || !/^[a-z0-9]{1,16}$/.test(id)) throw new Error('invalid space trash');
  const archive = `Profiles/${P.id}/Deleted-space-${id}`;
  fs.mkdirSync(path.join(root, archive), { recursive: true, mode: 0o700 });
  writePrivate(path.join(root, archive, 'space.json'), JSON.stringify(data));
  const previous = trash;
  trash = [...new Set([...trash, archive])];
  try { writeRegistry(); } catch (e) { trash = previous; throw e; }
  return () => { trash = previous; writeRegistry(); };
}

/** The macOS Trash (shell.trashItem; never rm). Tests inject one; test modes without one move it inside userData. */
async function toTrash(abs) {
  if (trashFn) return trashFn(abs);
  if (ctx && ctx.isTest) {
    const bin = path.join(root, '.test-trash');
    fs.mkdirSync(bin, { recursive: true });
    return fs.renameSync(abs, path.join(bin, `${path.basename(abs)}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`));
  }
  return require('electron').shell.trashItem(abs);
}

/** @returns {object[]} every profile, in order */
function list() { return order.map(id => records.get(id)).filter(Boolean); }
/** @returns {object|null} */
function get(id) { return (typeof id === 'string' && records.get(id)) || null; }
/** The most recently focused profile (else the first): the deprecated unscoped ctx calls use its window. */
function fallback() { return records.get(last) || list()[0] || null; }
function lastUsed() { return fallback(); }
function recentList() { return [...new Set([last, ...recent, ...order])].map(id => records.get(id)).filter(Boolean); }
function setLast(P) {
  if (!P || records.get(P.id) !== P) return;
  const was = JSON.stringify([last, recent]);
  last = P.id;
  recent = [P.id, ...recent.filter(id => id !== P.id && records.has(id))];
  if (JSON.stringify([last, recent]) !== was && root) { try { writeRegistry(); } catch {} }
}

/** Tag a WebContents Epoch created with its profile (17.3.2); untagged again when it is destroyed. */
function tag(wc, P) {
  if (!wc || !P || typeof wc.id !== 'number') return;
  const id = wc.id;
  tags.set(id, P.id);
  if (typeof wc.once === 'function') wc.once('destroyed', () => { if (tags.get(id) === P.id) tags.delete(id); });
}
/** @returns {object|null} the profile a WebContents belongs to */
function ofWebContents(wc) {
  if (!wc || typeof wc.id !== 'number') return null;
  const id = tags.get(wc.id);
  return id ? get(id) || ephemerals.get(id) || null : null;
}

// ---- incognito pseudo-profiles (pass D1, ARCHITECTURE.md 25.4) ----
const rand36 = n => [...crypto.randomBytes(n)].map(b => (b % 36).toString(36)).join('');
/**
 * A new incognito pseudo-profile of `parent`: its folder is under EPHEMERAL_ROOT (memory only, see store.js), its
 * partition is in memory (no persist:). Its id fails ID_RE, so no profiles:* call can name it; it is never listed.
 */
function ephemeral(parent, partition = 'incognito-' + crypto.randomBytes(8).toString('hex')) {
  if (!parent || parent.incognito || records.get(parent.id) !== parent) throw new Error('an incognito window needs a saved profile');
  let id;
  do id = 'incognito-' + rand36(8); while (ephemerals.has(id));
  const Pi = { id, name: 'Incognito', color: parent.color, locked: false, dir: path.join(EPHEMERAL_ROOT, id), createdAt: Date.now(),
    incognito: true, parent, partition };
  ephemerals.set(id, Pi);
  return Pi;
}
/** The profile whose saved data P reads: an incognito window's parent, else P itself. */
function base(P) { return P && P.incognito ? P.parent : P; }
/** Forget an incognito pseudo-profile and drop every instance made for it (its memory stores go with them). */
function dropEphemeral(Pi) {
  if (!Pi || ephemerals.get(Pi.id) !== Pi) return;
  for (const of of scopes) of.drop(Pi.id);
  ephemerals.delete(Pi.id);
  tags.forEach((pid, wid) => { if (pid === Pi.id) tags.delete(wid); });
}
/** The sender's profile for an IPC event; null for an untagged sender (main answers 'forbidden'). */
function ofSender(e) { return (e && ofWebContents(e.sender)) || null; }

function bindWindow(P, w) { if (P) windows.set(P.id, w); }
/** Its window closed: a locked profile asks Touch ID again next time (17.3.5). */
function unbindWindow(P, { keepUnlocked = false } = {}) { if (!P) return; windows.delete(P.id); if (!keepUnlocked) unlocked.delete(P.id); }
/** @returns {object|null} the window record main bound for this profile */
function windowOf(P) { return (P && windows.get(P.id)) || null; }
/** main: async P -> void, opens P's window, or focuses it when it is open (17.3.3). */
function setOpener(fn) { opener = typeof fn === 'function' ? fn : null; }

/** False for a locked profile that has not been opened with Touch ID: none of its stores may be read. */
function isUnlocked(P) { return !!P && (!P.locked || unlocked.has(P.id)); }

/**
 * Per-profile instances (17.2): of(P) -> create(ctx.forProfile(P)), made once per profile and kept until it is
 * deleted (of.drop(id) calls the instance's dispose()). A locked profile's instance is never made before it is
 * unlocked (throws code 'locked'). Without a registered ctx (plain-Node self-checks) create gets a minimal
 * { profile, userData: P.dir, dir: P.dir, isTest: true }.
 * Incognito (pass D1, 25.4): opts.incognito 'memory' (default) makes the incognito window its own instance, whose
 * folder is memory only; 'base' hands it the parent's instance. opts.seed(mine, parents) fills a fresh memory instance.
 */
function scoped(create, { incognito = 'memory', seed = null } = {}) {
  const made = new Map();
  const of = P => {
    if (!P || typeof P.id !== 'string') throw new Error('a profile is required');
    if (P.incognito && incognito === 'base') return of(P.parent);
    // fail closed: a closed incognito window's stores are never made again (a late hook would recreate its staging folder)
    if (P.incognito && ephemerals.get(P.id) !== P) throw codeErr('incognito', 'that incognito window is closed');
    let inst = made.get(P.id);
    // shortcut: a cached instance outlives a re-lock (its window closed); late saves after the close need it. Callers that
    // look at a locked profile without a window check isUnlocked first (agentsRegistry.verifyAny). Upgrade when a
    // non-IPC caller reads stores of closed profiles.
    if (!inst) {
      if (!isUnlocked(P)) throw codeErr('locked', `the "${P.name}" profile is locked`);
      inst = create(ctx && ctx.forProfile ? ctx.forProfile(P) : { profile: P, userData: P.dir, dir: P.dir, isTest: true });
      made.set(P.id, inst);
      if (P.incognito && seed) seed(inst, of(P.parent));
    }
    return inst;
  };
  of.drop = id => { const inst = made.get(id); made.delete(id); if (inst && typeof inst.dispose === 'function') { try { inst.dispose(); } catch {} } };
  of.all = () => [...made.values()];
  of.has = id => made.has(id) || (incognito === 'base' && ephemerals.has(id) && made.has(ephemerals.get(id).parent.id));
  scopes.add(of);
  return of;
}
const scopes = new Set();

/** What a renderer may learn about a profile: never its folder. */
function view(P, current) {
  return { id: P.id, name: P.name, color: P.color, locked: !!P.locked, open: windows.has(P.id), current: !!current && current.id === P.id };
}

// ---- Touch ID (17.3.5): tests inject it; under ctx.isTest the real prompt is never called ----
function canTouch() {
  if (touchId) return true;
  if (ctx && ctx.isTest) return false;
  if (process.platform === 'win32') return false;
  try { return !!require('electron').systemPreferences.canPromptTouchID(); } catch { return false; }
}
async function touch(reason) {
  if (touchId) { try { return !!(await touchId(reason)); } catch { return false; } }
  if (!canTouch()) return false;
  try { await require('electron').systemPreferences.promptTouchID(reason); return true; } catch { return false; }
}
function _setTouchId(fn) { touchId = typeof fn === 'function' ? fn : null; }
function _setTrash(fn) { trashFn = typeof fn === 'function' ? fn : null; }

/** A one-off unlock (an import into a closed locked profile) is over: it asks Touch ID again next time. */
function relock(P) { if (P && !windows.has(P.id)) unlocked.delete(P.id); }

function onUnlock(fn) {
  if (typeof fn !== 'function') return () => {};
  unlockListeners.add(fn);
  return () => unlockListeners.delete(fn);
}
function emitUnlock(P) {
  for (const fn of [...unlockListeners]) { try { fn(P); } catch {} }
}

/** Touch ID before a locked profile opens (a profile already open stays open). @returns {Promise<boolean>} */
async function unlock(P) {
  if (!P) return false;
  if (isUnlocked(P)) return true;
  if (!(await touch(`open the "${P.name}" profile`))) return false;
  unlocked.add(P.id);
  emitUnlock(P);
  return true;
}

/** Opens or focuses P's window, after Touch ID when it is locked. @returns {Promise<Result>} */
async function open(id) {
  const P = get(id);
  if (!P) return fail('not-found', 'that profile is gone');
  const W = windows.get(P.id);
  if (W && !opener) { try { W.win.focus(); } catch {} return { ok: true }; }
  if (!opener) return fail('no-window', 'Epoch cannot open another window yet');
  if (!(await unlock(P))) return fail('locked', `the "${P.name}" profile stays locked · Touch ID was not confirmed`);
  await opener(P);
  return { ok: true };
}

/**
 * The profile to open at launch (17.3.3, 17.3.5): --profile=<id> when it exists, else the last used; when its Touch ID
 * is declined, the most recently used unlocked profile; null means none (Epoch quits). The one returned is unlocked.
 */
async function launchProfile(preferId) {
  const first = get(preferId) || fallback();
  if (first && await unlock(first)) return first;
  const rest = [...recent, ...order].map(get).filter(P => P && P !== first && !P.locked);
  return rest[0] || null;
}

function broadcast() {
  const tabs = require('./tabs');
  for (const [id, W] of windows) {
    const P = records.get(id);
    if (!P || !W) continue;
    const data = { current: P.id, profiles: list().map(x => view(x, P)) };
    const wcs = [];
    for (const v of [W.shellView, W.tabRail]) if (v && v.webContents) wcs.push(v.webContents);
    const m = W.tabs || tabs.of(P);
    if (m) wcs.push(...m.internalContents('settings'), ...m.internalContents('import'));
    for (const wc of wcs) { try { if (!wc.isDestroyed()) wc.send('profiles:update', data); } catch {} }
  }
}

// ---- managing profiles (17.3.6); each resolves a Result and never rejects for bad input ----

function newId() {
  for (;;) {
    const id = [...crypto.randomBytes(8)].map(b => (b % 36).toString(36)).join('');
    if (!records.has(id) && !fs.existsSync(dirOf(id)) && !trash.some(p => p.includes(`p-${id}-`))) return id;
  }
}

/** {name?, color?} -> {ok, id}: Profiles/<id>/ with profile.json and one space (home), built aside then renamed in. */
async function create({ name, color } = {}) {
  let n = name === undefined ? null : cleanName(name);
  if (name !== undefined && !n) return fail('bad-input', 'a profile name is 1–32 characters');
  if (n && nameTaken(n)) return fail('bad-input', 'another profile has that name');
  for (let i = records.size + 1; !n; i++) if (!nameTaken('profile ' + i)) n = 'profile ' + i;
  if (color !== undefined && !PALETTE.includes(color)) return fail('bad-input', 'pick one of the profile colours');
  const used = new Set([...records.values()].map(P => P.color));
  const c = color || PALETTE.find(x => !used.has(x)) || PALETTE[records.size % PALETTE.length];
  const id = newId(), staging = path.join(root, PROFILES_DIRNAME, `.${id}.staging`);
  const P = { id, name: n, color: c, locked: false, dir: dirOf(id), createdAt: Date.now() };
  fs.rmSync(staging, { recursive: true, force: true }); // only ever a half-built profile of this same id
  fs.mkdirSync(staging, { recursive: true });
  writeMeta({ ...P, dir: staging });
  writePrivate(path.join(staging, 'spaces.json'), JSON.stringify({ v: 1, spaces: [{ id: 'home', name: 'home' }] }));
  fs.renameSync(staging, P.dir);
  records.set(id, P);
  order.push(id);
  writeRegistry();
  broadcast();
  return { ok: true, id };
}

async function rename(id, name) {
  const P = get(id), n = cleanName(name);
  if (!P) return fail('not-found', 'that profile is gone');
  if (!n) return fail('bad-input', 'a profile name is 1–32 characters');
  if (nameTaken(n, P)) return fail('bad-input', 'another profile has that name');
  P.name = n;
  writeMeta(P);
  broadcast();
  return { ok: true };
}

async function recolour(id, color) {
  const P = get(id);
  if (!P) return fail('not-found', 'that profile is gone');
  if (!PALETTE.includes(color)) return fail('bad-input', 'pick one of the profile colours');
  P.color = color;
  writeMeta(P);
  broadcast();
  return { ok: true };
}

/** Turning the lock on or off asks Touch ID first. */
async function setLocked(id, on) {
  const P = get(id);
  if (!P) return fail('not-found', 'that profile is gone');
  if (typeof on !== 'boolean') return fail('bad-input', 'locked is on or off');
  if (P.locked === on) return { ok: true };
  if (!canTouch()) return fail('no-touch-id', 'Touch ID is not available on this Mac');
  if (!(await touch(`${on ? 'lock' : 'unlock'} the "${P.name}" profile`))) return fail('locked', 'Touch ID was not confirmed');
  P.locked = on;
  if (on && windows.has(P.id)) unlocked.add(P.id); // its open window keeps working; the next open asks
  if (!on) emitUnlock(P);
  writeMeta(P);
  writeRegistry();
  broadcast();
  return { ok: true };
}

/**
 * Refused for the last profile. Closes its window (opening another profile first when it is the only window), drops
 * its instances, moves Profiles/<id> to the Trash and queues its partition folders for the next launch, then clears
 * its live sessions. A failed Trash move leaves the profile in place and says so.
 */
async function remove(id) {
  const P = get(id);
  if (!P) return fail('not-found', 'that profile is gone');
  if (records.size < 2) return fail('bad-input', 'Epoch needs at least one profile');
  if (!(await unlock(P))) return fail('locked', `the "${P.name}" profile is locked · Touch ID was not confirmed`);
  try { await require('./incognito').closeFor(P); } catch {} // pass D1: its incognito window closes first
  const W = windows.get(P.id);
  if (W && windows.size === 1) { // closing the only window would quit Epoch: open another profile first
    const next = [...recent, ...order].map(get).find(x => x && x !== P && !x.locked) || list().find(x => x !== P);
    const r = await open(next.id);
    if (!r.ok) return r;
  }
  // every window of P (the tab pass: Move to new window makes more): main binds the next one as each closes
  for (let X = W, seen = new Set(); X && X.win && !X.win.isDestroyed() && !seen.has(X); X = windows.get(P.id)) {
    seen.add(X);
    await new Promise(resolve => { const t = setTimeout(resolve, 5000); X.win.once('closed', () => { clearTimeout(t); resolve(); }); X.quiet = true; X.win.close(); }); // the owner confirmed the delete: no page asks again
  }
  const still = windows.get(P.id); // §175: a window that refused to close (a note that could not save) stops the delete
  if (still?.win && !still.win.isDestroyed()) { still.quiet = false; return fail('busy', `a "${P.name}" window did not close · nothing was deleted`); }
  unbindWindow(P);
  const spaces = require('./spaces');
  let gone = { partitions: [], sessions: [] };
  try { gone = spaces.forget(P); } catch {}
  for (const of of scopes) of.drop(P.id);
  try { await toTrash(P.dir); }
  catch { return fail('internal', 'the profile folder could not be moved to the Trash · nothing was deleted'); }
  if (P.id === DEFAULT_ID) { // the migration's backup still holds its old passwords, chats and history: it goes too
    for (const [dir, re] of MIGRATION_LEFTOVERS) {
      let names = [];
      try { names = fs.readdirSync(path.join(root, dir), { withFileTypes: true }).filter(d => d.isDirectory() && re.test(d.name)).map(d => d.name); } catch {}
      for (const n of names) { const rel = dir ? `${dir}/${n}` : n; try { await toTrash(path.join(root, dir, n)); } catch { gone.partitions.push(rel); } } // retried at the next launch
    }
  }
  records.delete(P.id);
  order = order.filter(x => x !== P.id);
  recent = recent.filter(x => x !== P.id);
  if (last === P.id) last = recent[0] || order[0];
  trash = [...new Set([...trash, ...gone.partitions])];
  writeRegistry();
  for (const ses of gone.sessions) { try { await ses.clearStorageData(); await ses.clearCache(); } catch {} }
  broadcast();
  return { ok: true };
}

const BAD_ID = fail('bad-input', 'unknown profile');
const idOk = v => typeof v === 'string' && ID_RE.test(v);

/** IPC (17.11). Every result is about profiles' metadata only; never a folder. */
function register(c) {
  ctx = c;
  c.handle('profiles:list', (_p, { profile, from }) => ({
    ok: true, current: profile.id, profiles: list().map(P => view(P, profile)),
    ...(from === 'settings' ? { canLock: canTouch() } : {})
  }), ['shell', 'settings', 'import']);
  c.handle('profiles:open', ({ id }) => (idOk(id) ? open(id) : BAD_ID), ['shell', 'settings']);
  c.handle('profiles:create', async ({ name, color, open: openIt }) => {
    const r = await create({ ...(name !== undefined ? { name } : {}), ...(color !== undefined ? { color } : {}) });
    if (r.ok && openIt === true) await open(r.id); // a refused window still leaves the new profile listed
    return r;
  }, ['shell', 'settings']);
  c.handle('profiles:update', async ({ id, name, color, locked }, { profile }) => {
    if (!idOk(id)) return BAD_ID;
    if (!get(id)) return fail('not-found', 'that profile is gone');
    if (locked !== undefined && typeof locked !== 'boolean') return fail('bad-input', 'locked is on or off');
    if (color !== undefined && !PALETTE.includes(color)) return fail('bad-input', 'pick one of the profile colours');
    if (name !== undefined && !cleanName(name)) return fail('bad-input', 'a profile name is 1–32 characters');
    for (const r of [name !== undefined && await rename(id, name), color !== undefined && await recolour(id, color),
      locked !== undefined && await setLocked(id, locked)]) if (r && !r.ok) return r;
    return { ok: true, profile: view(get(id), profile) };
  }, 'settings');
  c.handle('profiles:delete', ({ id, confirmed }) => (!idOk(id) ? BAD_ID : confirmed !== true ? fail('bad-input', 'confirm first') : remove(id)), 'settings');
}

module.exports = { DEFAULT_ID, PALETTE, ID_RE, init, list, get, fallback, lastUsed, recentList, setLast, tag, ofWebContents, ofSender,
  bindWindow, unbindWindow, windowOf, setOpener, isUnlocked, scoped, view, unlock, relock, onUnlock, open, launchProfile, emptyTrash,
  ephemeral, base, dropEphemeral, // pass D1 (25.4): incognito pseudo-profiles
  create, rename, recolour, setLocked, remove, trashSpace, register, _setTouchId, _setTrash };

// node profiles.js : registry, management, lock, delete, tags and scoped instances, in temp dirs (no Electron).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-profiles-'));
  (async () => {
    try {
      // a fresh root gets one default profile with one space
      await init(tmp);
      const D = fallback();
      assert.equal(D.id, DEFAULT_ID); assert.equal(D.name, 'main'); assert.equal(D.dir, path.join(tmp, 'Profiles', 'default'));
      assert.deepEqual(rawJson(path.join(D.dir, 'spaces.json')), { v: 1, spaces: [{ id: 'home', name: 'home' }] });
      assert.equal(get('nope'), null); assert.equal(get(DEFAULT_ID), D);
      // IPC wiring with a fake ctx (handlers get meta.profile from main)
      const h = {}, sent = [];
      register({ isTest: true, handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
      assert.equal(h['profiles:update'].from, 'settings'); assert.equal(h['profiles:delete'].from, 'settings');
      // create: default names and colours, unique names, bad input, a folder built aside then renamed in
      let r = await h['profiles:create'].fn({ name: 'Work', color: '#5aa9e6' }, { profile: D });
      assert.ok(r.ok && /^[a-z0-9]{8}$/.test(r.id), JSON.stringify(r));
      const W = get(r.id);
      assert.deepEqual([W.name, W.color, W.locked], ['Work', '#5aa9e6', false]);
      assert.deepEqual(rawJson(path.join(W.dir, 'spaces.json')).spaces, [{ id: 'home', name: 'home' }]);
      assert.equal(rawJson(path.join(W.dir, 'profile.json')).id, W.id);
      assert.equal((fs.statSync(path.join(W.dir, 'profile.json')).mode & 0o777), 0o600);
      assert.ok(!fs.readdirSync(path.join(tmp, 'Profiles')).some(f => f.startsWith('.')), 'no staging left');
      r = await create({}); const X = get(r.id);
      assert.equal(X.name, 'profile 3'); assert.ok(PALETTE.includes(X.color) && X.color !== D.color && X.color !== W.color);
      for (const bad of [{ name: 'work' }, { name: ' ' }, { name: 'x'.repeat(33) }, { name: 'a\u0007b' }, { name: 42 }, { color: 'red' }]) {
        assert.equal((await create(bad)).error, 'bad-input', JSON.stringify(bad));
      }
      assert.deepEqual(list().map(P => P.id), [DEFAULT_ID, W.id, X.id]);
      // rename / recolour, persisted (and profile.json keeps fields it does not own)
      fs.writeFileSync(path.join(D.dir, 'profile.json'), JSON.stringify({ ...rawJson(path.join(D.dir, 'profile.json')), migrated: { at: 1, backup: 'Backup-4.5-x', files: [] } }));
      r = await h['profiles:update'].fn({ id: DEFAULT_ID, name: 'Personal', color: '#7bc47f' }, { profile: D });
      assert.ok(r.ok && r.profile.name === 'Personal' && r.profile.current && !('dir' in r.profile), JSON.stringify(r));
      assert.deepEqual(rawJson(path.join(D.dir, 'profile.json')).migrated, { at: 1, backup: 'Backup-4.5-x', files: [] });
      assert.equal((await rename(W.id, 'personal')).error, 'bad-input'); // taken, any case
      assert.ok((await rename(W.id, 'Work')).ok);                        // its own name is fine
      assert.equal((await h['profiles:update'].fn({ id: 'zzzzzzzz' }, { profile: D })).error, 'not-found');
      assert.equal((await h['profiles:update'].fn({ id: '../x' }, { profile: D })).error, 'bad-input');
      assert.equal((await h['profiles:update'].fn({ id: W.id, locked: 'yes' }, { profile: D })).error, 'bad-input');
      // the registry survives a relaunch: same order, last used, names and colours; a lost profiles.json is rebuilt
      setLast(W);
      await init(tmp); register({ isTest: true, handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
      assert.deepEqual(list().map(P => [P.id, P.name, P.color]), [[DEFAULT_ID, 'Personal', '#7bc47f'], [W.id, 'Work', '#5aa9e6'], [X.id, 'profile 3', X.color]]);
      assert.equal(fallback().id, W.id);
      fs.rmSync(path.join(tmp, 'profiles.json'));
      await init(tmp);
      assert.equal(list().length, 3); assert.ok(fs.existsSync(path.join(tmp, 'profiles.json')));
      // a damaged profile.json: the profile and its data stay, with a rebuilt profile.json
      fs.writeFileSync(path.join(dirOf(X.id), 'profile.json'), '{nope'); fs.writeFileSync(path.join(dirOf(X.id), 'history.json'), '{}');
      const err = process.stderr.write; process.stderr.write = () => true;
      try { await init(tmp); } finally { process.stderr.write = err; }
      assert.ok(get(X.id) && fs.existsSync(path.join(dirOf(X.id), 'history.json')) && rawJson(path.join(dirOf(X.id), 'profile.json')).id === X.id);
      register({ isTest: true, handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
      const Dp = get(DEFAULT_ID), Wp = get(W.id);
      // tags: a tagged WebContents resolves; destroyed untags it; an untagged sender has no profile
      const ev = {}; const wc = { id: 7, once: (n, fn) => { ev[n] = fn; } };
      tag(wc, Wp); assert.equal(ofWebContents(wc), Wp); assert.equal(ofSender({ sender: wc }), Wp);
      ev.destroyed(); assert.equal(ofWebContents(wc), null); assert.equal(ofSender({ sender: wc }), null);
      assert.equal(ofSender(null), null); assert.equal(ofSender({ sender: { id: 99 } }), null);
      // scoped: one instance per profile, separate per profile, dropped with dispose()
      let made = 0, disposed = 0;
      const of = scoped(c => { made++; return { dir: c.userData, dispose: () => disposed++ }; });
      assert.equal(of(Dp), of(Dp)); assert.equal(made, 1); assert.equal(of(Dp).dir, Dp.dir); assert.notEqual(of(Wp), of(Dp));
      of.drop(Dp.id); assert.equal(disposed, 1); assert.ok(!of.has(Dp.id));
      assert.throws(() => of(null), /profile is required/);
      // the Touch ID lock: no Touch ID -> no-touch-id; declined -> locked; a locked profile's stores stay closed until unlocked
      assert.equal((await setLocked(Wp.id, true)).error, 'no-touch-id');
      let answer = false; const asked = [];
      _setTouchId(async reason => { asked.push(reason); return answer; });
      assert.equal((await h['profiles:update'].fn({ id: Wp.id, locked: true }, { profile: Dp })).error, 'locked');
      answer = true;
      assert.ok((await h['profiles:update'].fn({ id: Wp.id, locked: true }, { profile: Dp })).ok && Wp.locked);
      assert.equal(rawJson(path.join(Wp.dir, 'profile.json')).locked, true);
      of.drop(Wp.id);
      assert.throws(() => of(Wp), e => e.code === 'locked');
      answer = false; assert.equal(await unlock(Wp), false); assert.throws(() => of(Wp), e => e.code === 'locked');
      const unlockedIds = []; const offUnlock = onUnlock(P => unlockedIds.push(P.id));
      answer = true; assert.equal(await unlock(Wp), true); assert.ok(of(Wp));
      assert.deepEqual(unlockedIds, [Wp.id], 'onUnlock fires when a locked profile unlocks');
      offUnlock();
      unbindWindow(Wp); assert.ok(!isUnlocked(Wp), 'locks again when its window closes');
      assert.ok(asked.every(s => /profile/.test(s)));
      // opening: no window opener yet -> no-window; with one, a locked profile asks first
      assert.equal((await h['profiles:open'].fn({ id: Wp.id }, { profile: Dp })).error, 'no-window');
      const opened = []; setOpener(async P => { opened.push(P.id); bindWindow(P, { profile: P, win: null }); });
      answer = false; assert.equal((await open(Wp.id)).error, 'locked'); assert.deepEqual(opened, []);
      answer = true; assert.ok((await open(Wp.id)).ok); assert.deepEqual(opened, [Wp.id]);
      assert.ok(view(Wp, Dp).open && !view(Wp, Dp).current);
      // the launch pick: a declined unlock falls back to the most recently used unlocked profile
      unbindWindow(Wp); setLast(get(X.id)); setLast(Wp); answer = false;
      assert.equal((await launchProfile(Wp.id)).id, X.id);
      answer = true; assert.equal((await launchProfile(Wp.id)).id, Wp.id);
      // delete: confirm first; last profile refused; folder to the (fake) Trash; partitions queued; a failed Trash keeps everything
      assert.equal((await h['profiles:delete'].fn({ id: X.id }, { profile: Dp })).error, 'bad-input');
      const binned = [];
      _setTrash(async abs => { throw new Error('no trash ' + abs.length); });
      assert.equal((await h['profiles:delete'].fn({ id: X.id, confirmed: true }, { profile: Dp })).error, 'internal');
      assert.ok(get(X.id) && fs.existsSync(dirOf(X.id)));
      _setTrash(async abs => { binned.push(path.relative(tmp, abs)); fs.renameSync(abs, path.join(os.tmpdir(), path.basename(tmp) + '-bin-' + binned.length)); });
      const xid = X.id;
      assert.ok((await h['profiles:delete'].fn({ id: xid, confirmed: true }, { profile: Dp })).ok);
      assert.equal(get(xid), null); assert.ok(!fs.existsSync(dirOf(xid))); assert.deepEqual(binned, [path.join('Profiles', xid)]);
      assert.deepEqual(rawJson(path.join(tmp, 'profiles.json')).trash, [`Partitions/p-${xid}-home`]);
      assert.ok(!list().some(P => P.id === xid));
      // the queued partition goes to the Trash at the next launch; a name outside Partitions/ is never touched
      fs.mkdirSync(path.join(tmp, 'Partitions', `p-${xid}-home`), { recursive: true });
      const reg = rawJson(path.join(tmp, 'profiles.json')); reg.trash.push('../../etc', 'Profiles/default');
      fs.writeFileSync(path.join(tmp, 'profiles.json'), JSON.stringify(reg));
      await init(tmp);
      assert.deepEqual(binned.slice(1), [path.join('Partitions', `p-${xid}-home`)]);
      assert.deepEqual(rawJson(path.join(tmp, 'profiles.json')).trash, []);
      assert.ok(fs.existsSync(dirOf(DEFAULT_ID)));
      // a damaged profile.json never quietly unlocks a profile: profiles.json keeps the lock too (fail closed)
      assert.equal(get(W.id).locked, true);
      assert.deepEqual(rawJson(path.join(tmp, 'profiles.json')).locks, [W.id]);
      fs.writeFileSync(path.join(dirOf(W.id), 'profile.json'), '{nope');
      process.stderr.write = () => true;
      try { await init(tmp); } finally { process.stderr.write = err; }
      assert.equal(get(W.id).locked, true); assert.equal(rawJson(path.join(dirOf(W.id), 'profile.json')).locked, true);
      // an import's one-off unlock of a closed profile ends with the import
      _setTouchId(async () => true);
      assert.ok(await unlock(get(W.id))); relock(get(W.id)); assert.ok(!isUnlocked(get(W.id)), 'relocked');
      // the last profile cannot go
      register({ isTest: true, handle: (ch, fn, from) => { h[ch] = { fn, from }; } });
      _setTouchId(async () => true);
      assert.ok((await remove(W.id)).ok);
      assert.equal((await remove(DEFAULT_ID)).error, 'bad-input');
      // deleting the first (migrated) profile also bins the migration's backups and set-aside copies (its old passwords)
      const yid = (await create({ name: 'Y' })).id;
      for (const d of ['Backup-4.5-20260101-000000', 'Backup-4.5-late-20260102-000000', path.join('Profiles', '.default.broken-20260101-000000')]) fs.mkdirSync(path.join(tmp, d), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'Backup-4.5-notes.txt'), 'a file, never ours');
      const n0 = binned.length;
      assert.ok((await remove(DEFAULT_ID)).ok);
      assert.deepEqual(binned.slice(n0).sort(), [path.join('Backup-4.5-20260101-000000'), 'Backup-4.5-late-20260102-000000', path.join('Profiles', '.default.broken-20260101-000000'), path.join('Profiles', 'default')]);
      assert.ok(fs.existsSync(path.join(tmp, 'Backup-4.5-notes.txt')) && get(yid));
      for (const f of fs.readdirSync(os.tmpdir()).filter(f => f.startsWith(path.basename(tmp) + '-bin-'))) fs.rmSync(path.join(os.tmpdir(), f), { recursive: true, force: true });
      // pass D1 (25.4): an incognito pseudo-profile resolves by tag, is never listed, and scoped stores follow their mode
      const Y = get(yid), Pi = ephemeral(Y);
      assert.ok(Pi.incognito && Pi.parent === Y && !ID_RE.test(Pi.id) && !list().includes(Pi) && get(Pi.id) === null);
      assert.ok(base(Pi) === Y && base(Y) === Y && Pi.dir.startsWith(EPHEMERAL_ROOT + path.sep) && !Pi.partition.startsWith('persist:'));
      assert.throws(() => ephemeral(Pi), /saved profile/);
      const wcI = { id: 990001, once() {} };
      tag(wcI, Pi);
      assert.equal(ofSender({ sender: wcI }), Pi);
      setLast(Pi);
      assert.notEqual(lastUsed().id, Pi.id, 'an incognito window is never the last-used profile');
      const mem = scoped(c => ({ dir: c.userData })), bas = scoped(c => ({ dir: c.userData }), { incognito: 'base' });
      const sd = scoped(() => ({ v: 0 }), { seed: (mine, parents) => { mine.v = parents.v + 1; } });
      assert.ok(mem(Pi).dir === Pi.dir && mem(Pi) !== mem(Y), 'memory: its own instance on the memory-only folder');
      assert.ok(bas(Pi) === bas(Y) && bas.has(Pi.id), 'base: the parent\'s instance');
      sd(Y).v = 5;
      assert.equal(sd(Pi).v, 6, 'seed: made from the parent\'s instance');
      dropEphemeral(Pi);
      assert.ok(ofSender({ sender: wcI }) === null && !mem.has(Pi.id) && bas.has(Y.id), 'dropping it leaves the parent alone');
      void sent;
      console.log('profiles self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
