// Tiny shared file helpers for everything under userData. OWNER: architect (frozen). Contract: ARCHITECTURE.md 14.2.
const fs = require('node:fs');
const path = require('node:path');
const { EPHEMERAL_ROOT } = require('./paths');

/** An incognito window's file (ARCHITECTURE.md 25.4): memory only, so it is never read, written or set aside. */
const isEphemeral = f => typeof f === 'string' && (f === EPHEMERAL_ROOT || f.startsWith(EPHEMERAL_ROOT + '/'));

/** Owner-only file, swapped in whole so a crash never leaves half a file. */
function writePrivate(file, data) {
  if (isEphemeral(file)) return;
  const tmp = file + '.tmp';
  fs.rmSync(tmp, { force: true }); // a leftover tmp would keep its old mode
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * Parsed JSON, or undefined when the file is missing, too big or unreadable.
 * An unreadable or oversized file is moved aside to <file>.bad (one stderr line, no content), so the next write starts clean.
 */
function readJson(file, maxBytes = 16 * 1024 * 1024) {
  if (isEphemeral(file)) return undefined;
  let text;
  try {
    if (fs.statSync(file).size > maxBytes) throw new Error('too big');
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    text = null;
  }
  if (text != null) { try { return JSON.parse(text); } catch {} }
  setAside(file);
  readJson.damaged.add(path.basename(file));
  return undefined;
}

readJson.damaged = new Set(); // basenames moved aside this run, so main can tell the owner once (nothing in them is shown)

/** Move a damaged file aside to <file>.bad, never over an earlier .bad copy (that one may be the only good data). */
function setAside(file) {
  const bad = fs.existsSync(file + '.bad') ? `${file}.bad-${Date.now()}` : file + '.bad';
  try { fs.renameSync(file, bad); } catch {}
  process.stderr.write(`${path.basename(file)} could not be read; moved to ${path.basename(bad)}\n`);
}

/**
 * Read a safeStorage-encrypted JSON file (keys.bin, vault.bin, chats.bin). Never rejects. One of:
 * {state:'none'} no file · {state:'ok', data} · {state:'locked'} the Keychain would not decrypt it now (file kept: the
 * caller must not overwrite it, and retries later) · {state:'reset'} the Keychain works but this file is damaged (moved
 * to <file>.bad, so nothing is lost and saving works again).
 */
async function readSealed(file, safe, maxBytes = 64 * 1024 * 1024) {
  if (isEphemeral(file)) return { state: 'none' };
  let buf = null;
  try { if (fs.statSync(file).size > maxBytes) throw new Error('too big'); buf = fs.readFileSync(file); }
  catch (e) { if (e.code === 'ENOENT') return { state: 'none' }; }
  if (buf) { try { return { state: 'ok', data: JSON.parse((await safe.decryptStringAsync(buf)).result) }; } catch {} }
  let works = false; // a Keychain that round-trips now means the file itself is bad; one that does not is only locked
  try { works = !!(await safe.isAsyncEncryptionAvailable()) && (await safe.decryptStringAsync(await safe.encryptStringAsync('dot'))).result === 'dot'; } catch {}
  if (!works) return { state: 'locked' };
  setAside(file);
  return { state: 'reset' };
}

module.exports = { writePrivate, readJson, readSealed, setAside, isEphemeral };

// node store.js : an incognito path is never touched on disk; an ordinary one round-trips.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-store-'));
  try {
    const f = path.join(EPHEMERAL_ROOT, 'incognito-abcdefgh', 'history.json');
    assert.ok(isEphemeral(f) && isEphemeral(EPHEMERAL_ROOT) && !isEphemeral(EPHEMERAL_ROOT + 'x/a') && !isEphemeral(path.join(tmp, 'a')));
    writePrivate(f, '{"v":1}'); // no throw, nothing written
    assert.equal(readJson(f), undefined);
    assert.equal(readJson.damaged.size, 0, 'an incognito path is never reported as damaged');
    assert.throws(() => fs.mkdirSync(path.dirname(f), { recursive: true }), e => e.code === 'ENOTDIR', 'raw fs fails closed under /dev/null');
    const g = path.join(tmp, 'a.json');
    writePrivate(g, '{"v":1}');
    assert.deepEqual(readJson(g), { v: 1 });
    assert.equal(fs.statSync(g).mode & 0o777, 0o600);
    readSealed(f, null).then(r => { assert.deepEqual(r, { state: 'none' }); console.log('store self-check ok'); });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
