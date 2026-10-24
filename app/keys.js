// Stored API keys, one per slot, encrypted with the OS keychain (Electron safeStorage). Main process only.
// OWNER: AI builder (pass 3). Contract: ARCHITECTURE.md 13.5 and 14.8.
// Slots: 'anthropic' and 'openai-compatible@<origin>' (agent.keySlot), so a key is only ever sent to the origin it was
// saved for. keys.bin = encrypted JSON {slot: key}; a pass-2 file ({"anthropic": …}) reads as-is.
// The key never goes to a log, a result, stdout/stderr or any file other than the encrypted keys.bin.
// Self-check (fake safeStorage, temp dir, no Keychain): node keys.js
const fs = require('node:fs');
const path = require('node:path');
const { writePrivate } = require('./store');

const FILE = 'keys.bin';
const SLOT = /^(anthropic|openai-compatible@https?:\/\/[a-z0-9.:[\]-]+)$/;
const safe = () => require('electron').safeStorage; // looked up per call, so the self-check can swap in a fake
let dir = null;
let keys = Object.create(null); // slot -> key, in memory only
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
  try {
    let buf;
    try { buf = fs.readFileSync(path.join(dir, FILE)); } catch { return; } // no file: no keys
    try {
      const obj = JSON.parse((await safe().decryptStringAsync(buf)).result);
      for (const [slot, k] of Object.entries(obj)) if (valid(slot) && typeof k === 'string' && k) keys[slot] = k;
    } catch { process.stderr.write('stored key could not be read\n'); } // Keychain denied or corrupt: no keys, file kept
  } finally { settle(); }
}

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
    const next = { ...keys, [slot]: k };
    await save(next);
    keys = Object.assign(Object.create(null), next);
  });
}

/** Forget one slot (file rewritten, or removed when it was the last). */
function clear(slot = 'anthropic') {
  if (!valid(slot)) return Promise.reject(badSlot());
  return serial(async () => {
    const next = { ...keys };
    delete next[slot];
    await save(next);
    keys = Object.assign(Object.create(null), next);
  });
}

module.exports = { load, ready, get, set, clear };

// ---------------------------------------------------------------------------------------------
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  // Plain node: 'electron' is only the binary's path, so stand in a reversible fake safeStorage. Never the Keychain.
  let available = true;
  const fake = {
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async s => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
    decryptStringAsync: async b => {
      const s = b.toString();
      if (!s.startsWith('ENC:')) throw new Error('bad');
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
      // an unreadable file: no keys, file kept, one stderr line without key material
      fs.writeFileSync(file, 'garbage');
      const write = process.stderr.write; let said = '';
      process.stderr.write = s => { said += s; return true; };
      try { await load(tmp); } finally { process.stderr.write = write; }
      assert.equal(said, 'stored key could not be read\n'); assert.equal(get(), null); assert.ok(fs.existsSync(file));
      console.log('keys self-check ok');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })().catch(e => { console.error(e); process.exit(1); });
}
