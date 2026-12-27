// Stored API keys, one per slot, encrypted with the OS keychain (Electron safeStorage). Main process only.
// Area: providers-spend. Contract: ARCHITECTURE.md 13.5, 14.8 and 17.9.
// Slots: 'anthropic' and 'openai-compatible@<origin>' (agent.keySlot), so a key is only ever sent to the origin it was
// saved for. keys.bin = encrypted JSON {slot: key}; a pass-2 file ({"anthropic": …}) reads as-is.
// The key never goes to a log, a result, stdout/stderr or any file other than an encrypted keys.bin.
// Pass 4: key-meta.json (plain, not secret) holds per slot an optional expiry date, when it was added and whether the
// provider rejected it: {v:1, warnDays, slots:{slot:{expires:'YYYY-MM-DD', addedAt, rejected?:{at, message}}}}.
// Pass 4.5: the SHARED keys stay at the userData root (load(root), where pass 4 put them; every profile uses them), and
// a profile may OVERRIDE a slot with its own key in Profiles/<id>/keys.bin + key-meta.json (loadProfile(P)). For P a
// slot's key is P's override, else the shared key; `scope` says which ('profile' | 'shared' | null).
// Connected-account UUID slots: ics/github/linear/imap/17track:<id>; accounts.js writes these only in the owning profile.
// Self-check (fake safeStorage, temp dirs, no Keychain): node keys.js
const fs = require('node:fs');
const path = require('node:path');
const { writePrivate, savePrivate, readJson, readSealed } = require('./store');
const WIN = process.platform === 'win32', NO_STORE = WIN ? 'Windows could not protect your saved keys' : 'the macOS Keychain is not available'; // §283
const profiles = require('./profiles');

const FILE = 'keys.bin';
const META = 'key-meta.json';
const DAY = 86400000;
const SLOT = /^(anthropic|elevenlabs|google-safe-browsing|(?:ics|github|linear|imap|17track):[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|openai-compatible@https?:\/\/[a-z0-9.:[\]-]+)$/;
const RETIRED_SLOTS = new Set(['github-updates']);
const safe = () => require('electron').safeStorage; // looked up per call, so the self-check can swap in a fake
const listeners = new Set();

const badSlot = () => Object.assign(new Error('unknown key slot'), { code: 'bad-input' });
const valid = slot => typeof slot === 'string' && SLOT.test(slot);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = s => typeof s === 'string' && DATE.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
function emit(slot, isSet, P, inline = false) { for (const fn of [...listeners]) { try { fn(slot, isSet, P || null, inline); } catch (e) { process.stderr.write(`keys listener failed: ${e.message}\n`); } } }

/** One folder's key map (keys.bin) and its meta (key-meta.json). owner: the profile for an override, null when shared. */
function makeStore(owner) {
  let dir = null;
  let keys = Object.create(null); // slot -> key, in memory only
  let state = 'ok'; // 'locked': keys.bin exists but the Keychain would not decrypt it, so no write may replace it (retried per write)
  let meta = { v: 1, warnDays: 7, slots: {} }; // not secret: expiry dates, added/rejected marks
  let retiredFound = new Set(); // retired slots present on disk, cleared once on start (§247)
  let settle;
  /** Settles when load() finishes, also on failure. */
  const ready = new Promise(resolve => { settle = resolve; });
  let queue = ready; // set/clear run one at a time, so two saves never drop each other's slot
  const serial = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

  /** Not awaited by callers that must not wait on a Keychain prompt. Never rejects. */
  async function load(d) {
    dir = d || null;
    keys = Object.create(null);
    retiredFound = new Set();
    loadMeta();
    try { if (dir) await read(); } finally { settle(); }
  }
  async function read(quiet) {
    const r = await readSealed(path.join(dir, FILE), safe(), 1024 * 1024);
    state = r.state === 'locked' ? 'locked' : 'ok';
    keys = Object.create(null);
    if (r.state === 'ok' && r.data && typeof r.data === 'object') {
      for (const [slot, k] of Object.entries(r.data)) {
        if (valid(slot) && typeof k === 'string' && k) keys[slot] = k;
        else if (RETIRED_SLOTS.has(slot)) retiredFound.add(slot);
      }
    }
    if (r.state === 'locked' && !quiet) process.stderr.write('stored key could not be read\n'); // Keychain denied: none in memory, file kept
  }
  // Before a write: keys.bin that the Keychain would not unlock is read again; still locked -> nothing is written over it.
  async function unlocked() {
    if (state === 'locked') await read(true);
    if (state === 'locked') throw Object.assign(new Error(`${WIN ? 'Windows' : 'the macOS Keychain'} did not unlock your saved keys · nothing was changed · try again`), { code: 'locked' });
  }
  const get = slot => (valid(slot) && keys[slot]) || null;

  // Writes the whole map; an empty map removes the file.
  async function save(next) {
    if (!dir) throw Object.assign(new Error('keys are not loaded'), { code: 'internal' });
    const file = path.join(dir, FILE);
    if (!Object.keys(next).length) { fs.rmSync(file, { force: true }); return; }
    if (!await safe().isAsyncEncryptionAvailable()) throw Object.assign(new Error(NO_STORE), { code: 'no-keychain' });
    savePrivate(file, await safe().encryptStringAsync(JSON.stringify(next)));
  }
  function set(k, slot, inline = false) {
    if (!valid(slot)) return Promise.reject(badSlot());
    return serial(async () => { // after ready: a late load() must not overwrite the new key with the old one
      await unlocked();
      const next = { ...keys, [slot]: k };
      await save(next);
      keys = Object.assign(Object.create(null), next);
      const m = slotMeta(slot);
      m.addedAt = Date.now(); delete m.rejected; // a new key starts clean
      saveMeta();
      emit(slot, true, owner, inline);
    });
  }
  function clear(slot) {
    if (!valid(slot)) return Promise.reject(badSlot());
    return serial(async () => {
      await unlocked();
      const next = { ...keys };
      delete next[slot];
      await save(next);
      keys = Object.assign(Object.create(null), next);
      if (meta.slots[slot]) { delete meta.slots[slot]; saveMeta(); }
      emit(slot, false, owner);
    });
  }

  // ---- key-meta.json: expiry, added, rejected (never the key) ----
  function loadMeta() {
    meta = { v: 1, warnDays: 7, slots: {} };
    const m = dir && readJson(path.join(dir, META), 256 * 1024);
    if (!m || m.v !== 1 || !m.slots || typeof m.slots !== 'object') return;
    if (Number.isInteger(m.warnDays) && m.warnDays >= 0 && m.warnDays <= 90) meta.warnDays = m.warnDays;
    for (const [slot, v] of Object.entries(m.slots)) {
      if (RETIRED_SLOTS.has(slot)) { retiredFound.add(slot); continue; }
      if (!valid(slot) || !v || typeof v !== 'object') continue;
      const o = {};
      if (validDate(v.expires)) o.expires = v.expires;
      if (Number.isFinite(v.addedAt)) o.addedAt = v.addedAt;
      if (v.rejected && Number.isFinite(v.rejected.at)) o.rejected = { at: v.rejected.at, message: String(v.rejected.message || '').slice(0, 200) };
      meta.slots[slot] = o;
    }
  }
  function purgeRetired(slot) {
    if (!RETIRED_SLOTS.has(slot)) return Promise.reject(badSlot());
    return serial(async () => {
      if (state === 'locked') return 'locked';
      if (!retiredFound.has(slot)) return 'clean';
      await save({ ...keys });
      if (dir && fs.existsSync(path.join(dir, META))) saveMeta();
      retiredFound.delete(slot);
      return 'purged';
    });
  }
  function saveMeta() { if (dir) writePrivate(path.join(dir, META), JSON.stringify(meta)); }
  const slotMeta = slot => (meta.slots[slot] ||= {});
  function setExpiry(slot, date) {
    if (!valid(slot)) throw badSlot();
    if (date != null && !validDate(date)) throw Object.assign(new Error('the expiry must be a date like 2026-12-31'), { code: 'bad-input' });
    if (date == null) { if (meta.slots[slot]) delete meta.slots[slot].expires; }
    else slotMeta(slot).expires = date;
    saveMeta();
  }
  const expiry = slot => (valid(slot) && meta.slots[slot] && meta.slots[slot].expires) || null;
  function warnDays(n) {
    if (n !== undefined) {
      if (!Number.isInteger(n) || n < 0 || n > 90) throw Object.assign(new Error('warn days: 0 to 90'), { code: 'bad-input' });
      meta.warnDays = n; saveMeta();
    }
    return meta.warnDays;
  }
  function expiringSoon(days, now) {
    const today = Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z');
    const out = [];
    for (const [slot, m] of Object.entries(meta.slots)) {
      if (!m.expires) continue;
      const left = Math.round((Date.parse(m.expires + 'T00:00:00Z') - today) / DAY);
      if (left <= days) out.push({ slot, expires: m.expires, days: left });
    }
    return out;
  }
  function flagRejected(slot, message) {
    if (!valid(slot)) return;
    slotMeta(slot).rejected = { at: Date.now(), message: String(message || '').slice(0, 200) };
    saveMeta();
  }
  function clearRejected(slot) {
    if (!valid(slot) || !meta.slots[slot] || !meta.slots[slot].rejected) return false;
    delete meta.slots[slot].rejected; saveMeta();
    return true;
  }
  function info(slot) { const m = (valid(slot) && meta.slots[slot]) || {}; return { expires: m.expires || null, addedAt: m.addedAt || null, rejected: m.rejected || null }; }
  return { ready, load, dir: () => dir, locked: () => state === 'locked', has: slot => !!get(slot), get, set, clear, purgeRetired,
    setExpiry, expiry, warnDays, expiringSoon, flagRejected, clearRejected, info, dispose() {} };
}

// ---- the shared keys (the userData root) ----
const shared = makeStore(null);
/** At startup, not awaited (a Keychain prompt must not hold the window). Never rejects. d: the userData root. */
function load(d) { return shared.load(d); }
/** Settles when the shared keys' load() finishes, also on failure. */
const ready = shared.ready;

// ---- per-profile overrides: Profiles/<id>/keys.bin (made by loadProfile when the profile's window opens) ----
const overrides = profiles.scoped(c => {
  const s = makeStore(c.profile);
  const own = c.userData && (!shared.dir() || path.resolve(c.userData) !== path.resolve(shared.dir())) ? c.userData : null;
  s.own = !!own; // false while a profile still lives at the root (the pass-4 layout): its keys ARE the shared ones
  s.load(own);
  return s;
}, { incognito: 'base' }); // pass D1: an incognito window uses its parent's keys (AI only when the owner turns it on there)
const overrideOf = P => (P && overrides.has(P.id) ? overrides(P) : null);
/** Start reading P's own keys (when its window opens). @returns {Promise<void>} settles when read, also on failure */
function loadProfile(P) { try { return overrides(P).ready; } catch { return Promise.resolve(); } } // a locked profile: none yet
/** Settles when the shared keys and P's own are read. */
function readyFor(P) { return P ? Promise.all([ready, loadProfile(P)]).then(() => {}) : ready; }
/** The store P's key for `slot` comes from: P's override when it has that slot, else the shared one. */
const storeFor = (slot, P) => { const o = overrideOf(P); return o && o.has(slot) ? o : shared; };

/** @returns {'profile'|'shared'|null} where P's key for this slot comes from (null: none stored) */
function scopeOf(slot, P) { const o = overrideOf(P); return o && o.has(slot) ? 'profile' : shared.has(slot) ? 'shared' : null; }
/** true while a keys.bin P uses exists but could not be decrypted (settings says so). */
function locked(P) { const o = overrideOf(P); return shared.locked() || !!(o && o.locked()); }
/** @param {string} [slot] @param {object} [P] @returns {string|null} P's override, else the shared key */
function get(slot = 'anthropic', P) { return storeFor(slot, P).get(slot); }
/** The key a call for P uses: the environment's ANTHROPIC_API_KEY wins for anthropic (main's key source, 17.9). */
function keyFor(slot, P) { return (!slot || slot === 'anthropic' ? process.env.ANTHROPIC_API_KEY || get('anthropic', P) : get(slot, P)) || null; }

const noOwn = () => Object.assign(new Error('this profile cannot keep its own keys yet'), { code: 'bad-input' });
/** Store (or replace) the key for one slot; the other slots are kept. opts.profile: P's own override, else the shared key. */
function set(k, slot = 'anthropic', { profile, inline = false } = {}) {
  if (!profile) return shared.set(k, slot, inline);
  if (!valid(slot)) return Promise.reject(badSlot());
  let o; try { o = overrides(profile); } catch (e) { return Promise.reject(e); }
  return o.own ? o.set(k, slot, inline) : Promise.reject(noOwn());
}
/** Forget one slot (file rewritten, or removed when it was the last). opts.profile: P's override, else the shared key. */
function clear(slot = 'anthropic', { profile } = {}) {
  if (!profile) return shared.clear(slot);
  if (!valid(slot)) return Promise.reject(badSlot());
  let o; try { o = overrides(profile); } catch (e) { return Promise.reject(e); }
  return o.own ? o.clear(slot) : Promise.resolve(); // nothing of its own to clear
}
/** §247: remove a retired slot (github-updates) from disk without re-enabling it. */
function purgeRetired(slot, P) {
  if (!RETIRED_SLOTS.has(slot)) return Promise.reject(badSlot());
  if (!P) return shared.purgeRetired(slot);
  const o = overrideOf(P);
  return o && o.own ? o.purgeRetired(slot) : Promise.resolve('clean');
}

/** fn(slot, isSet, P|null) after every successful set/clear (P: a profile's override; null: the shared key). @returns unsubscribe */
function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Optional expiry for a slot ('YYYY-MM-DD', or null to remove it), on the key P uses. Throws bad-input on a bad slot or date. */
function setExpiry(slot, date, P) { storeFor(slot, P).setExpiry(slot, date); }
/** @returns {string|null} 'YYYY-MM-DD' */
function expiry(slot, P) { return storeFor(slot, P).expiry(slot); }
/** Days before expiry to warn (owner-editable, default 7; browser-wide). */
function warnDays(n) { return shared.warnDays(n); }
/** Slots whose expiry is within `days` (or already past): the shared keys, or the keys P uses. @returns {{slot, expires, days}[]} */
function expiringSoon(days = shared.warnDays(), now = Date.now(), P) {
  const o = overrideOf(P);
  return [...shared.expiringSoon(days, now).filter(k => !(o && o.has(k.slot))), ...(o ? o.expiringSoon(days, now) : [])];
}
/** The provider said this key is invalid or expired (a 401/403). Kept until the key is replaced. */
function flagRejected(slot, message, P) { storeFor(slot, P).flagRejected(slot, message); }
/** A later success with this key: the rejected mark goes. @returns {boolean} whether there was one */
function clearRejected(slot, P) { return storeFor(slot, P).clearRejected(slot); }
/** Public meta for one slot as P sees it (no key): {expires, addedAt, rejected, scope}. */
function info(slot, P) { return { ...storeFor(slot, P).info(slot), scope: scopeOf(slot, P) }; }

// ---- one-time import from the owner's own .env file (Settings › AI or --import-keys <path>) ----
// Names -> provider presets. Unknown names are ignored; a value is never logged, echoed, returned or written anywhere else.
const ENV_NAMES = Object.freeze({ ANTHROPIC_API_KEY: 'anthropic', OPENCODE_API_KEY: 'opencode', COMMANDCODE_API_KEY: 'commandcode',
  COMMAND_CODE_API_KEY: 'commandcode', OPENAI_API_KEY: 'openai', OPENROUTER_API_KEY: 'openrouter', DEEPSEEK_API_KEY: 'deepseek',
  MISTRAL_API_KEY: 'mistral', GROQ_API_KEY: 'groq', GEMINI_API_KEY: 'gemini', GOOGLE_API_KEY: 'gemini', CEREBRAS_API_KEY: 'cerebras',
  ELEVENLABS_API_KEY: 'elevenlabs', XI_API_KEY: 'elevenlabs' });
const ENV_MAX = 64 * 1024;
const keyLooksOk = k => k.length >= 20 && k.length <= 512 && /^[\x21-\x7e]+$/.test(k); // the same rule as keys:set
const envFail = message => ({ ok: false, error: 'bad-input', message });
/**
 * .env text -> { ok, found: [{preset, key}] (one per preset, the last line wins), skipped: [preset] (a value that is not a key) }.
 * Lines: blank, # comments, [export ]NAME=value with optional '…' or "…" quotes. Anything else means this is not a keys file.
 */
function parseEnv(text) {
  if (typeof text !== 'string' || text.length > ENV_MAX || /[\u0000-\u0008\u000e-\u001f\u007f]/.test(text)) return envFail('that is not a text keys file');
  const keys = new Map(), bad = new Set();
  for (const raw of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) return envFail('that file is not in .env format (NAME=value lines)');
    const preset = Object.hasOwn(ENV_NAMES, m[1]) ? ENV_NAMES[m[1]] : null;
    if (!preset) continue;
    let v = m[2];
    const q = /^(["'])(.*)\1\s*(?:#.*)?$/.exec(v);
    v = q ? q[2] : v.replace(/\s+#.*$/, '').trim();
    if (!v) continue; // NAME= with nothing: a placeholder, not a key
    if (keyLooksOk(v)) { keys.set(preset, v); bad.delete(preset); } else if (!keys.has(preset)) bad.add(preset);
  }
  return { ok: true, found: [...keys].map(([preset, key]) => ({ preset, key })), skipped: [...bad] };
}
/** Reads the owner-picked file: a regular file of at most 64 KB, valid UTF-8. Never says what is inside. */
function readEnvFile(file) {
  let st;
  try { st = fs.statSync(file); } catch { return { ok: false, error: 'not-found', message: 'that file could not be read' }; }
  if (!st.isFile()) return envFail('that is not a file');
  if (st.size > ENV_MAX) return envFail('that file is over 64 KB · a keys file is a few lines');
  let buf;
  try { buf = fs.readFileSync(file); } catch { return { ok: false, error: 'not-found', message: 'that file could not be read' }; }
  if (buf.length > ENV_MAX) return envFail('that file is over 64 KB · a keys file is a few lines');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return envFail('that is not a text keys file'); }
  finally { buf.fill(0); }
  return parseEnv(text);
}
/** Saves parsed keys exactly like typing each one into Settings: the shared key unless P already has its own for that slot. */
async function importKeys(found, P, slotFor) {
  await readyFor(P);
  const done = [];
  for (const { preset, key } of found) {
    const slot = slotFor(preset, P);
    if (!slot) continue;
    await set(key, slot, scopeOf(slot, P) === 'profile' ? { profile: P } : {}); // a throw (no Keychain, locked) stops here; earlier ones stay saved
    done.push(preset);
  }
  return done;
}

/**
 * keys:status, keys:set, keys:clear (shell and settings), on the sender's profile (17.9). main passes its slotFor
 * (provider -> slot) and drops its own three handlers. scope?: 'shared' | 'profile'. set's default writes the shared key
 * unless P already has its own for that slot; clear's default clears the scope in use. The key never comes back.
 */
function register(ctx, slotFor) {
  const BAD = { ok: false, error: 'bad-input' };
  const BAD_KEY = { ok: false, error: 'bad-input', message: 'that does not look like an API key' };
  const scopeArg = s => (s === undefined || s === 'shared' || s === 'profile' ? s : null);
  const fails = (e, what) => (e && e.code === 'no-keychain' ? { ok: false, error: 'no-keychain', message: NO_STORE }
    : e && e.code === 'locked' && /Keychain|Windows/.test(e.message) ? { ok: false, error: 'no-keychain', message: e.message }
      : e && (e.code === 'bad-input' || e.code === 'locked') ? { ok: false, error: e.code, message: e.message }
        : { ok: false, error: 'internal', message: what });
  ctx.handle('keys:status', async ({ provider, scope }, { profile } = {}) => {
    const sc = scopeArg(scope), slot = slotFor(provider, profile);
    if (sc === null || !slot) return BAD;
    await readyFor(profile);
    const o = overrideOf(profile);
    const isSet = sc === 'profile' ? !!(o && o.has(slot)) : sc === 'shared' ? shared.has(slot) || (slot === 'anthropic' && !!process.env.ANTHROPIC_API_KEY) : !!keyFor(slot, profile);
    return { ok: true, set: isSet, scope: scopeOf(slot, profile), ...(locked(profile) ? { locked: true } : {}) }; // locked: the Keychain would not unlock a keys.bin
  }, 'both');
  ctx.handle('keys:set', async ({ key, provider, scope, welcome }, { profile, W, sender, from } = {}) => {
    if (welcome !== undefined && typeof welcome !== 'boolean') return BAD;
    const welcomeGuard = () => welcome === true ? !require('./settings-store').aiOn() ? require('./settings-store').AI_OFF
      : from !== 'shell' || sender !== W?.shellView?.webContents || !W?.welcomeModal ? { ok: false, error: 'forbidden' } : null : null;
    if (welcomeGuard()) return welcomeGuard();
    const k = typeof key === 'string' ? key.trim() : '';
    if (k.length < 20 || k.length > 512 || !/^[\x21-\x7e]+$/.test(k)) return BAD_KEY;
    const sc = scopeArg(scope), slot = slotFor(provider, profile);
    if (sc === null || !slot) return BAD;
    await readyFor(profile);
    if (welcomeGuard()) return welcomeGuard();
    const own = sc === 'profile' || (sc === undefined && scopeOf(slot, profile) === 'profile');
    try { await set(k, slot, { ...(own ? { profile } : {}), inline: welcome === true }); }
    catch (e) { return fails(e, 'the key could not be saved'); }
    ctx.keysChanged?.(profile);
    return { ok: true, set: true, scope: own ? 'profile' : 'shared' };
  }, 'both');
  ctx.handle('keys:clear', async ({ provider, scope }, { profile } = {}) => {
    const sc = scopeArg(scope), slot = slotFor(provider, profile);
    if (sc === null || !slot) return BAD;
    await readyFor(profile);
    const own = sc === 'profile' || (sc === undefined && scopeOf(slot, profile) === 'profile');
    try { await clear(slot, own ? { profile } : {}); }
    catch (e) { return fails(e, 'the stored key could not be removed'); }
    ctx.keysChanged?.(profile);
    return { ok: true, set: !!keyFor(slot, profile), scope: scopeOf(slot, profile) };
  }, 'both');
}

module.exports = { load, ready, loadProfile, readyFor, locked, get, keyFor, scopeOf, set, clear, purgeRetired, onChange, setExpiry, expiry,
  expiringSoon, warnDays, flagRejected, clearRejected, info, register, ENV_NAMES, ENV_MAX, parseEnv, readEnvFile, importKeys };

// ---------------------------------------------------------------------------------------------
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  // Plain node: 'electron' is only the binary's path, so stand in a reversible fake safeStorage. Never the Keychain.
  let available = true, deny = false;
  const fake = {
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async s => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
    decryptStringAsync: async b => {
      const s = b.toString();
      if (deny || !s.startsWith('ENC:')) throw new Error('bad');
      return { result: Buffer.from(s.slice(4), 'base64').toString(), shouldReEncrypt: false };
    }
  };
  require('electron');
  require.cache[require.resolve('electron')].exports = { safeStorage: fake };
  (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-keys-'));
    try {
      const file = path.join(tmp, FILE);
      const A = 'sk-ant-test-' + 'a'.repeat(28), R = 'sk-or-v1-test-' + 'r'.repeat(26), O = 'sk-proj-test-' + 'o'.repeat(27);
      const OR = 'openai-compatible@https://openrouter.ai', OAI = 'openai-compatible@https://api.openai.com';
      // a pass-2 file reads as-is
      fs.writeFileSync(file, await fake.encryptStringAsync(JSON.stringify({ anthropic: A, 'bogus slot': 'x' })));
      await load(tmp); await ready;
      assert.equal(get(), A); assert.equal(get('anthropic'), A); assert.equal(get('bogus slot'), null);
      // a second slot keeps the first; concurrent saves never drop each other
      await Promise.all([set(R, OR), set(O, OAI)]);
      assert.equal(get(OR), R); assert.equal(get(OAI), O); assert.equal(get('openai-compatible@https://evil.test'), null);
      const raw = fs.readFileSync(file, 'utf8');
      assert.ok(!raw.includes(A) && !raw.includes(R) && !raw.includes('sk-'), 'keys.bin holds no plaintext key');
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.deepEqual(JSON.parse((await fake.decryptStringAsync(fs.readFileSync(file))).result), { anthropic: A, [OR]: R, [OAI]: O });
      // a reload sees every slot
      await load(tmp);
      assert.equal(get(OR), R);
      // clearing one slot keeps the others; clearing the last removes the file
      await clear(OR);
      assert.equal(get(OR), null); assert.equal(get('anthropic'), A); assert.ok(fs.existsSync(file));
      await clear('anthropic'); await clear(OAI);
      assert.ok(!fs.existsSync(file));
      await clear('anthropic'); // missing is fine
      // bad slots and no Keychain
      await assert.rejects(set(A, 'openai'), e => e.code === 'bad-input');
      await assert.rejects(clear('openai-compatible@javascript:x'), e => e.code === 'bad-input');
      available = false;
      await assert.rejects(set(A), e => e.code === 'no-keychain');
      assert.equal(get(), null, 'a failed save keeps nothing in memory');
      available = true;
      // a Keychain "Deny": no keys in memory, the file is kept and no write may replace it until it unlocks again
      await set(A); await set(R, OR);
      const sealed = fs.readFileSync(file);
      deny = true;
      const write = process.stderr.write; let said = '';
      process.stderr.write = s => { said += s; return true; };
      try { await load(tmp); } finally { process.stderr.write = write; }
      assert.equal(said, 'stored key could not be read\n'); assert.equal(get(), null); assert.ok(locked());
      await assert.rejects(set(O, OAI), e => e.code === 'locked');
      await assert.rejects(clear(OR), e => e.code === 'locked');
      assert.deepEqual(fs.readFileSync(file), sealed, 'a locked keys.bin is never overwritten');
      deny = false; // unlocked later: the next write reads the old keys first and keeps them
      await set(O, OAI);
      assert.ok(!locked()); assert.equal(get(), A); assert.equal(get(OR), R); assert.equal(get(OAI), O);
      const kept = fs.readFileSync(file); require('./store').leaveAlone(file); process.stderr.write = () => true; // §457: a file that may not be written is an error, never "saved"
      try { await assert.rejects(set(R, OAI), /not saved/); await assert.rejects(clear(OR), /not saved/); } finally { process.stderr.write = write; }
      assert.equal(get(OAI), O); assert.equal(get(OR), R); assert.deepEqual(fs.readFileSync(file), kept); await load(tmp); await set(R, OAI); assert.equal(get(OAI), R);
      // a damaged file (the Keychain works): moved to keys.bin.bad, saving works again
      fs.writeFileSync(file, 'garbage');
      process.stderr.write = () => true;
      try { await load(tmp); } finally { process.stderr.write = write; }
      assert.equal(get(), null); assert.ok(!locked()); assert.ok(fs.existsSync(file + '.bad') && !fs.existsSync(file));
      await set(A); assert.equal(get(), A);
      await clear('anthropic');

      // pass 4: expiry + rejected marks in key-meta.json (plain, never the key), change hooks
      fs.rmSync(file, { force: true });
      await load(tmp);
      const changes = [];
      const off = onChange((slot, isSet) => changes.push([slot, isSet]));
      await set(R, OR);
      assert.deepEqual(changes, [[OR, true]]);
      assert.equal(expiry(OR), null);
      setExpiry(OR, '2026-11-01');
      assert.throws(() => setExpiry(OR, '2026-02-30'), e => e.code === 'bad-input');
      assert.throws(() => setExpiry('nope', '2026-11-01'), e => e.code === 'bad-input');
      const now = Date.parse('2026-10-26T15:00:00Z');
      assert.deepEqual(expiringSoon(7, now), [{ slot: OR, expires: '2026-11-01', days: 6 }]);
      assert.deepEqual(expiringSoon(5, now), []);
      assert.deepEqual(expiringSoon(0, Date.parse('2026-11-03T00:00:00Z')), [{ slot: OR, expires: '2026-11-01', days: -2 }], 'past expiry still listed');
      flagRejected(OR, 'key expired');
      assert.equal(info(OR).rejected.message, 'key expired');
      assert.ok(clearRejected(OR) && info(OR).rejected === null && !clearRejected(OR), 'a later success clears the mark');
      flagRejected(OR, 'key expired');
      const metaFile = path.join(tmp, 'key-meta.json');
      assert.equal(fs.statSync(metaFile).mode & 0o777, 0o600);
      assert.ok(!fs.readFileSync(metaFile, 'utf8').includes('sk-'), 'key-meta holds no key');
      await load(tmp); // meta survives a reload
      assert.equal(expiry(OR), '2026-11-01'); assert.ok(info(OR).rejected);
      await set(R, OR); // a new key clears the rejected mark, keeps the expiry
      assert.equal(info(OR).rejected, null); assert.equal(expiry(OR), '2026-11-01');
      assert.equal(warnDays(), 7); warnDays(3); assert.equal(warnDays(), 3); assert.throws(() => warnDays(-1));
      await clear(OR); // clearing forgets the meta too
      assert.equal(expiry(OR), null); assert.deepEqual(changes.at(-1), [OR, false]);

      // pass 4.5: shared keys at the root, a profile's own override in its folder; B never sees A's override
      const PA = { id: 'a', dir: path.join(tmp, 'A') }, PB = { id: 'b', dir: path.join(tmp, 'B') }, PR = { id: 'r', dir: tmp };
      fs.mkdirSync(PA.dir); fs.mkdirSync(PB.dir);
      const A2 = 'sk-ant-test-' + 'z'.repeat(28);
      await set(A); // the shared anthropic key
      await Promise.all([readyFor(PA), readyFor(PB), readyFor(PR)]);
      assert.equal(get('anthropic', PA), A); assert.equal(scopeOf('anthropic', PA), 'shared');
      const who = []; const offWho = onChange((slot, isSet, P) => who.push([slot, isSet, P]));
      await set(A2, 'anthropic', { profile: PA });
      assert.deepEqual(who, [['anthropic', true, PA]], 'the change names the profile');
      offWho();
      let inlineNotice; const offInline = onChange((_slot, _set, _profile, inline) => { inlineNotice = inline; });
      await set(A2, 'anthropic', { profile: PA, inline: true });
      assert.equal(inlineNotice, true, 'welcome save tells model listeners to leave the check to its inline caller'); offInline();
      assert.equal(get('anthropic', PA), A2, 'A uses its own'); assert.equal(get('anthropic', PB), A, 'B the shared one');
      assert.equal(get('anthropic'), A, 'no profile: the shared key');
      assert.equal(info('anthropic', PA).scope, 'profile'); assert.equal(info('anthropic', PB).scope, 'shared');
      assert.equal(scopeOf(OR, PA), null);
      const own = path.join(PA.dir, FILE);
      assert.ok(fs.existsSync(own) && !fs.readFileSync(own, 'utf8').includes('sk-'), 'the override is encrypted, in A\'s folder');
      assert.equal(JSON.parse((await fake.decryptStringAsync(fs.readFileSync(file))).result).anthropic, A, 'the shared file is untouched');
      assert.ok(!fs.existsSync(path.join(PB.dir, FILE)));
      // expiry and rejected marks follow the key in use
      setExpiry('anthropic', '2026-11-02', PA);
      assert.equal(expiry('anthropic', PA), '2026-11-02'); assert.equal(expiry('anthropic', PB), null);
      assert.deepEqual(expiringSoon(30, now, PA), [{ slot: 'anthropic', expires: '2026-11-02', days: 7 }]);
      assert.deepEqual(expiringSoon(30, now, PB), []);
      flagRejected('anthropic', 'nope', PA); assert.ok(info('anthropic', PA).rejected && !info('anthropic', PB).rejected);
      // a restart reads the override back
      overrides.drop(PA.id);
      assert.equal(get('anthropic', PA), A, 'not read yet: the shared key');
      await readyFor(PA);
      assert.equal(get('anthropic', PA), A2); assert.equal(expiry('anthropic', PA), '2026-11-02');
      // a profile still at the root (pass-4 layout) has no keys of its own: its keys are the shared ones
      await assert.rejects(set(A2, 'anthropic', { profile: PR }), e => e.code === 'bad-input');
      assert.equal(scopeOf('anthropic', PR), 'shared');

      // IPC: scope defaults (set: the shared key unless the profile overrides that slot; clear: the scope in use)
      const h = {};
      register({ handle: (ch, fn, from) => { assert.equal(from, 'both'); h[ch] = fn; } }, p => (p === undefined || p === 'anthropic' ? 'anthropic' : p === 'or' ? OR : null));
      const call = (ch, p, P) => h[ch](p, { profile: P });
      assert.deepEqual(await call('keys:status', {}, PA), { ok: true, set: true, scope: 'profile' });
      assert.deepEqual(await call('keys:status', { scope: 'shared' }, PA), { ok: true, set: true, scope: 'profile' });
      assert.deepEqual(await call('keys:status', { provider: 'or' }, PB), { ok: true, set: false, scope: null });
      assert.deepEqual(await call('keys:status', { scope: 'mine' }, PB), { ok: false, error: 'bad-input' });
      assert.deepEqual(await call('keys:set', { key: R, provider: 'or' }, PA), { ok: true, set: true, scope: 'shared' }, 'no override for that slot: shared');
      assert.equal(get(OR, PB), R);
      const A3 = 'sk-ant-test-' + 'y'.repeat(28);
      assert.deepEqual(await call('keys:set', { key: A3 }, PA), { ok: true, set: true, scope: 'profile' }, 'A already overrides anthropic: its own');
      assert.equal(get('anthropic', PA), A3); assert.equal(get('anthropic', PB), A);
      assert.deepEqual(await call('keys:set', { key: A3, provider: 'or', scope: 'profile' }, PB), { ok: true, set: true, scope: 'profile' });
      assert.equal(get(OR, PB), A3); assert.equal(get(OR, PA), R);
      assert.deepEqual(await call('keys:set', { key: 'short' }, PA), { ok: false, error: 'bad-input', message: 'that does not look like an API key' });
      assert.deepEqual(await call('keys:clear', {}, PA), { ok: true, set: true, scope: 'shared' }, '"use the shared key": the override goes');
      assert.equal(get('anthropic', PA), A); assert.ok(fs.existsSync(file), 'the shared key stays');
      assert.deepEqual(await call('keys:clear', { provider: 'or', scope: 'profile' }, PB), { ok: true, set: true, scope: 'shared' });
      const results = JSON.stringify(Object.values(h).length) + JSON.stringify(await call('keys:status', {}, PB));
      assert.ok(![A, A2, A3, R].some(k => results.includes(k)), 'no key in any result');
      off();

      // one-time import from a .env file: fixtures in the temp dir only; values never in a result or a message
      const KA = 'sk-ant-api03-' + 'q'.repeat(30), KO = 'oc-test-' + 'o'.repeat(24), KC = 'cc_test_' + 'c'.repeat(24), KG = 'AIza' + 'g'.repeat(35);
      const env = ['# my keys', '', `ANTHROPIC_API_KEY=${KA}`, `export OPENCODE_API_KEY="${KO}"`, `COMMANDCODE_API_KEY='${KC}'  # work`,
        'SOMETHING_ELSE=sk-ant-api03-not-a-provider-of-ours-000', 'GROQ_API_KEY=', 'MISTRAL_API_KEY=changeme', `GEMINI_API_KEY=${KG} # free`].join('\r\n');
      let pr = parseEnv(env);
      assert.deepEqual(pr.found.map(x => x.preset), ['anthropic', 'opencode', 'commandcode', 'gemini']);
      assert.deepEqual(pr.found.map(x => x.key), [KA, KO, KC, KG], 'quotes, export and inline comments are stripped');
      assert.deepEqual(pr.skipped, ['mistral'], 'a value that is not a key is skipped and named; an empty one is ignored');
      assert.deepEqual(parseEnv(`GOOGLE_API_KEY=${KG}\nGEMINI_API_KEY=${'AIza' + 'h'.repeat(35)}`).found, [{ preset: 'gemini', key: 'AIza' + 'h'.repeat(35) }], 'the last line wins');
      for (const name of ['ELEVENLABS_API_KEY', 'XI_API_KEY']) {
        assert.deepEqual(parseEnv(`${name}=${KG}`).found, [{ preset: 'elevenlabs', key: KG }]);
      }
      assert.deepEqual(parseEnv(`ELEVENLABS_API_KEY=${KA}\nXI_API_KEY=${KG}`).found, [{ preset: 'elevenlabs', key: KG }]);
      for (const junk of ['{"ANTHROPIC_API_KEY":"' + KA + '"}', '-----BEGIN PRIVATE KEY-----\nMIIE', `ANTHROPIC_API_KEY=${KA}\u0000`, 'x'.repeat(ENV_MAX + 1)]) {
        const j = parseEnv(junk);
        assert.equal(j.ok, false); assert.ok(!JSON.stringify(j).includes(KA), 'a refusal never repeats the file');
      }
      const ef = path.join(tmp, 'fixture.env'), big = path.join(tmp, 'big.env'), bin = path.join(tmp, 'bin.env');
      fs.writeFileSync(ef, env); fs.writeFileSync(big, `ANTHROPIC_API_KEY=${KA}\n` + '#'.repeat(ENV_MAX)); fs.writeFileSync(bin, Buffer.from([0xff, 0xfe, 0x41, 0x3d]));
      assert.equal(readEnvFile(ef).found.length, 4);
      assert.match(readEnvFile(big).message, /64 KB/);
      assert.equal(readEnvFile(bin).ok, false);
      assert.equal(readEnvFile(tmp).message, 'that is not a file');
      assert.equal(readEnvFile(path.join(tmp, 'missing.env')).error, 'not-found');
      const before = fs.readFileSync(ef);
      const slots = { anthropic: 'anthropic', opencode: 'openai-compatible@https://opencode.ai', commandcode: 'openai-compatible@https://api.commandcode.ai', gemini: 'openai-compatible@https://generativelanguage.googleapis.com' };
      const PI = { id: 'imp', dir: path.join(tmp, 'IMP') }; fs.mkdirSync(PI.dir);
      await set('sk-ant-test-' + 'w'.repeat(28), 'anthropic', { profile: PI }); // this profile already has its own anthropic key
      const saved = await importKeys(readEnvFile(ef).found, PI, id => slots[id] || null);
      assert.deepEqual(saved, ['anthropic', 'opencode', 'commandcode', 'gemini']);
      assert.equal(get('anthropic', PI), KA, 'its own key is replaced, like typing it in Settings'); assert.equal(get('anthropic'), A, 'the shared one is untouched');
      assert.equal(get(slots.opencode, PB), KO, 'no override: shared by every profile'); assert.equal(get(slots.gemini), KG);
      assert.deepEqual(fs.readFileSync(ef), before, 'the file is left as it was');
      assert.ok(![KA, KO, KC, KG].some(k => fs.readFileSync(file, 'utf8').includes(k)), 'stored encrypted');
      await set(KG, 'google-safe-browsing');
      await load(tmp); assert.equal(get('google-safe-browsing'), KG);
      assert.ok(!fs.readFileSync(file, 'utf8').includes(KG));
      await clear('google-safe-browsing'); assert.equal(get('google-safe-browsing'), null);
      // §247: github-updates slot is retired and purged cleanly from legacy keys.bin / key-meta.json
      await assert.rejects(set('ghp_legacy_token_0123456789', 'github-updates'), e => e.code === 'bad-input');
      fs.writeFileSync(file, await fake.encryptStringAsync(JSON.stringify({ anthropic: A, 'github-updates': 'ghp_legacy_token_0123456789' })));
      fs.writeFileSync(metaFile, JSON.stringify({ v: 1, warnDays: 7, slots: { 'github-updates': { addedAt: 1 } } }));
      await load(tmp); assert.equal(get('github-updates'), null); assert.equal(get('anthropic'), A);
      assert.equal(await purgeRetired('github-updates'), 'purged');
      assert.deepEqual(JSON.parse((await fake.decryptStringAsync(fs.readFileSync(file))).result), { anthropic: A });
      assert.equal(JSON.parse(fs.readFileSync(metaFile, 'utf8')).slots['github-updates'], undefined);
      assert.equal(await purgeRetired('github-updates'), 'clean');
      console.log('keys self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
