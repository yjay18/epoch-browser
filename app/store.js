// Tiny shared file helpers for everything under userData. OWNER: architect (frozen). Contract: ARCHITECTURE.md 14.2.
const fs = require('node:fs');
const path = require('node:path');

/** Owner-only file, swapped in whole so a crash never leaves half a file. */
function writePrivate(file, data) {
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

module.exports = { writePrivate, readJson, readSealed, setAside };
