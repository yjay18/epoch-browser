// Stored API keys, one per slot, encrypted with the OS keychain (Electron safeStorage). Main process only.
// OWNER: AI builder (pass 3). Contract: ARCHITECTURE.md 13.5 and 14.8.
// Slots: 'anthropic' and 'openai-compatible@<origin>' (agent.keySlot), so a key is only ever sent to the origin it was
// saved for. keys.bin = encrypted JSON {slot: key}; a pass-2 file ({"anthropic": …}) reads as-is.
// The key never goes to a log, a result, stdout/stderr or any file other than the encrypted keys.bin.
// Pass 4: key-meta.json (plain, not secret) holds per slot an optional expiry date, when it was added and whether the
// provider rejected it: {v:1, warnDays, slots:{slot:{expires:'YYYY-MM-DD', addedAt, rejected?:{at, message}}}}.
// Self-check (fake safeStorage, temp dir, no Keychain): node keys.js
const fs = require('node:fs');
const path = require('node:path');
const { writePrivate, readJson, readSealed } = require('./store');

const FILE = 'keys.bin';
const META = 'key-meta.json';
const DAY = 86400000;
const SLOT = /^(anthropic|openai-compatible@https?:\/\/[a-z0-9.:[\]-]+)$/;
const safe = () => require('electron').safeStorage; // looked up per call, so the self-check can swap in a fake
let dir = null;
let keys = Object.create(null); // slot -> key, in memory only
let state = 'ok'; // 'locked': keys.bin exists but the Keychain would not decrypt it, so no write may replace it (retried per write)
let meta = { v: 1, warnDays: 7, slots: {} }; // not secret: expiry dates, added/rejected marks
const listeners = new Set();
let settle;
/** Settles when load() finishes, also on failure. */
const ready = new Promise(resolve => { settle = resolve; });
let queue = ready; // set/clear run one at a time, so two saves never drop each other's slot

const badSlot = () => Object.assign(new Error('unknown key slot'), { code: 'bad-input' });
const valid = slot => typeof slot === 'string' && SLOT.test(slot);
const serial = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

/** At startup, not awaited (a Keychain prompt must not hold the window). Never rejects. */
async function load(d) {
  dir = d;
  keys = Object.create(null);
  loadMeta();
  try { await read(); } finally { settle(); }
}
async function read(quiet) {
  const r = await readSealed(path.join(dir, FILE), safe(), 1024 * 1024);
  state = r.state === 'locked' ? 'locked' : 'ok';
  keys = Object.create(null);
  if (r.state === 'ok' && r.data && typeof r.data === 'object') for (const [slot, k] of Object.entries(r.data)) if (valid(slot) && typeof k === 'string' && k) keys[slot] = k;
  if (r.state === 'locked' && !quiet) process.stderr.write('stored key could not be read\n'); // Keychain denied: none in memory, file kept
}
// Before a write: keys.bin that the Keychain would not unlock is read again; still locked -> nothing is written over it.
async function unlocked() {
  if (state === 'locked') await read(true);
  if (state === 'locked') throw Object.assign(new Error('the macOS Keychain did not unlock your saved keys · nothing was changed · try again'), { code: 'locked' });
}
/** true while keys.bin exists but could not be decrypted (settings says so). */
const locked = () => state === 'locked';

/** @param {string} [slot] @returns {string|null} */
function get(slot = 'anthropic') { return (valid(slot) && keys[slot]) || null; }

// Writes the whole map; an empty map removes the file.
async function save(next) {
  const file = path.join(dir, FILE);
  if (!Object.keys(next).length) { fs.rmSync(file, { force: true }); return; }
  if (!await safe().isAsyncEncryptionAvailable()) throw Object.assign(new Error('the macOS Keychain is not available'), { code: 'no-keychain' });
  writePrivate(file, await safe().encryptStringAsync(JSON.stringify(next)));
}

/** Store (or replace) the key for one slot; the other slots are kept. */
function set(k, slot = 'anthropic') {
  if (!valid(slot)) return Promise.reject(badSlot());
  return serial(async () => { // after ready: a late load() must not overwrite the new key with the old one
    await unlocked();
    const next = { ...keys, [slot]: k };
    await save(next);
    keys = Object.assign(Object.create(null), next);
    const m = slotMeta(slot);
    m.addedAt = Date.now(); delete m.rejected; // a new key starts clean
    saveMeta();
    emit(slot, true);
  });
}

/** Forget one slot (file rewritten, or removed when it was the last). */
function clear(slot = 'anthropic') {
  if (!valid(slot)) return Promise.reject(badSlot());
  return serial(async () => {
    await unlocked();
    const next = { ...keys };
    delete next[slot];
    await save(next);
    keys = Object.assign(Object.create(null), next);
    if (meta.slots[slot]) { delete meta.slots[slot]; saveMeta(); }
    emit(slot, false);
  });
}

// ---- key-meta.json: expiry, added, rejected (never the key) ----
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = s => typeof s === 'string' && DATE.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
function loadMeta() {
  meta = { v: 1, warnDays: 7, slots: {} };
  const m = dir && readJson(path.join(dir, META), 256 * 1024);
  if (!m || m.v !== 1 || !m.slots || typeof m.slots !== 'object') return;
  if (Number.isInteger(m.warnDays) && m.warnDays >= 0 && m.warnDays <= 90) meta.warnDays = m.warnDays;
  for (const [slot, v] of Object.entries(m.slots)) {
    if (!valid(slot) || !v || typeof v !== 'object') continue;
    const o = {};
    if (validDate(v.expires)) o.expires = v.expires;
    if (Number.isFinite(v.addedAt)) o.addedAt = v.addedAt;
    if (v.rejected && Number.isFinite(v.rejected.at)) o.rejected = { at: v.rejected.at, message: String(v.rejected.message || '').slice(0, 200) };
    meta.slots[slot] = o;
  }
}
function saveMeta() { if (dir) writePrivate(path.join(dir, META), JSON.stringify(meta)); }
const slotMeta = slot => (meta.slots[slot] ||= {});
function emit(slot, isSet) { for (const fn of [...listeners]) { try { fn(slot, isSet); } catch (e) { process.stderr.write(`keys listener failed: ${e.message}\n`); } } }

/** fn(slot, isSet) after every successful set/clear. @returns unsubscribe */
function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Optional expiry for a slot: 'YYYY-MM-DD', or null to remove it. Throws bad-input on a bad slot or date. */
function setExpiry(slot, date) {
  if (!valid(slot)) throw badSlot();
  if (date != null && !validDate(date)) throw Object.assign(new Error('the expiry must be a date like 2026-12-31'), { code: 'bad-input' });
  if (date == null) { if (meta.slots[slot]) delete meta.slots[slot].expires; }
  else slotMeta(slot).expires = date;
  saveMeta();
}
/** @returns {string|null} 'YYYY-MM-DD' */
function expiry(slot) { return (valid(slot) && meta.slots[slot] && meta.slots[slot].expires) || null; }
/** Days before expiry to warn (owner-editable, default 7). */
function warnDays(n) {
  if (n !== undefined) {
    if (!Number.isInteger(n) || n < 0 || n > 90) throw Object.assign(new Error('warn days: 0 to 90'), { code: 'bad-input' });
    meta.warnDays = n; saveMeta();
  }
  return meta.warnDays;
}
/** Slots whose expiry is within `days` (or already past). @returns {{slot:string, expires:string, days:number}[]} */
function expiringSoon(days = meta.warnDays, now = Date.now()) {
  const today = Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z');
  const out = [];
  for (const [slot, m] of Object.entries(meta.slots)) {
    if (!m.expires) continue;
    const left = Math.round((Date.parse(m.expires + 'T00:00:00Z') - today) / DAY);
    if (left <= days) out.push({ slot, expires: m.expires, days: left });
  }
  return out;
}
/** The provider said this key is invalid or expired (a 401/403). Kept until the key is replaced. */
function flagRejected(slot, message) {
  if (!valid(slot)) return;
  slotMeta(slot).rejected = { at: Date.now(), message: String(message || '').slice(0, 200) };
  saveMeta();
}
/** A later success with this key: the rejected mark goes. @returns {boolean} whether there was one */
function clearRejected(slot) {
  if (!valid(slot) || !meta.slots[slot] || !meta.slots[slot].rejected) return false;
  delete meta.slots[slot].rejected; saveMeta();
  return true;
}
/** Public meta for one slot (no key): {expires, addedAt, rejected}. */
function info(slot) { const m = (valid(slot) && meta.slots[slot]) || {}; return { expires: m.expires || null, addedAt: m.addedAt || null, rejected: m.rejected || null }; }

module.exports = { load, ready, locked, get, set, clear, onChange, setExpiry, expiry, expiringSoon, warnDays, flagRejected, clearRejected, info };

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
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-keys-'));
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
      off();
      console.log('keys self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
