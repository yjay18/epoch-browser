// Tiny shared file helpers for everything under userData. Area: storage-import-recovery. Contract: ARCHITECTURE.md 14.2.
const fs = require('node:fs');
const path = require('node:path');
const { EPHEMERAL_ROOT } = require('./paths');

/** An incognito window's file (ARCHITECTURE.md 25.4): memory only, so it is never read, written or set aside. */
// Normalised first, so a Windows path joined with either separator still counts (§283).
// Windows paths also compare without case (§283).
const ephemeralIn = (p, root) => f => {
  if (typeof f !== 'string') return false;
  const fold = s => p === path.win32 ? s.toLowerCase() : s, n = fold(p.normalize(f)), r = fold(root);
  return n === r || n.startsWith(r + p.sep);
};
const isEphemeral = ephemeralIn(path, EPHEMERAL_ROOT);

/** Owner-only file, swapped in whole. False means an earlier read blocked this write (§366). */
function writePrivate(file, data) {
  if (isEphemeral(file)) return;
  // 155: a file that exists but could not be read this run is never replaced by the empty state loaded in its place
  if (unreadable.has(file)) { process.stderr.write(`${path.basename(file)} not saved: it could not be read earlier\n`); return false; }
  const tmp = file + '.tmp';
  fs.rmSync(tmp, { force: true }); // a leftover tmp would keep its old mode
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw e;
  }
  // Only a successful commit supersedes the queued AND in-flight writes.
  // A later flush must never be able to reinstall the previous snapshot.
  const s = soon.get(file);
  if (s) { s.done = ++gens; s.data = null; s.settled = null; }
}
/** writePrivate for a caller that then says "saved": a write it refuses is an error too (§457). Goes through the
 * export, so a check that replaces writePrivate to fake a full disk reaches these callers as well. */
function savePrivate(file, data) {
  if (module.exports.writePrivate(file, data) === false) throw Error(path.basename(file) + ' is not saved: it could not be read earlier');
}
// §220: write and sync frequent saves off the main thread. A synchronous
// rename commits only the latest data. Only that job reports a result.
const soon = new Map(); let gens = 0;
function writeSoon(file, data, settled) {
  if (isEphemeral(file)) return;
  let s = soon.get(file);
  if (!s) soon.set(file, s = { data: null, gen: 0, done: 0, flying: null });
  s.data = data; s.gen = ++gens; s.settled = settled;
  if (!s.flying) drain(file, s);
}
async function drain(file, s) {
  while (s.data !== null) {
    const { data, gen, settled } = s, tmp = file + '.' + gen + '.tmp';
    s.data = null; s.settled = null; s.flying = { data, gen, settled };
    try {
      const fh = await fs.promises.open(tmp, 'w', 0o600);
      try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
      if (gen === s.gen && gen > s.done && !unreadable.has(file)) { fs.renameSync(tmp, file); s.done = gen; }
    } catch (e) { process.stderr.write(path.basename(file) + ' not saved: ' + (e.code || 'error') + '\n'); }
    if (s.done !== gen) { try { fs.rmSync(tmp, { force: true }); } catch {} }
    // A superseded job must not schedule an old retry. An observer cannot stall I/O.
    if (gen === s.gen && gen >= s.done) { try { settled?.(gen === s.done); } catch {} }
  }
  s.flying = null;
  soon.delete(file);
}
/** Sync the latest waiting or in-flight save, optionally for just one profile file. */
function flushSoon(onlyFile) {
  let ok = true;
  for (const [file, s] of soon) {
    if (onlyFile !== undefined && file !== onlyFile) continue;
    const next = s.data !== null ? s : s.flying;
    if (!next || next.gen <= s.done) continue;
    const { data, settled } = next;
    try {
      if (writePrivate(file, data) === false) { ok = false; continue; }
      try { settled?.(true); } catch {}
    } catch (e) {
      ok = false;
      process.stderr.write(path.basename(file) + ' not saved: ' + (e.code || 'error') + '\n');
    }
  }
  return ok;
}
const unreadable = new Set(); // full paths readJson could not read for a reason other than damage (EACCES, EMFILE, EIO)

/**
 * Parsed JSON, or undefined when the file is missing, too big, damaged or unreadable.
 * A damaged (unparseable) or oversized file is moved aside to <file>.bad (one stderr line, no content), so the next write
 * starts clean. A file that only failed to read (permissions, descriptors, I/O) stays in place and writePrivate leaves it
 * alone for the rest of the run (155), as it does with a file of a newer Epoch's format (§457).
 */
function readJson(file, maxBytes = 16 * 1024 * 1024) {
  if (isEphemeral(file)) return undefined;
  let text;
  try {
    if (fs.statSync(file).size > maxBytes) throw new Error('too big');
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') { unreadable.delete(file); return undefined; }
    if (e.code) { unreadable.add(file); readJson.unreadable.add(path.basename(file)); process.stderr.write(`${path.basename(file)} could not be read (${e.code}); left in place\n`); return undefined; }
    text = null; // too big
  }
  unreadable.delete(file); // the latest read decides
  if (text != null) {
    let data; try { data = JSON.parse(text); } catch {}
    if (data !== undefined) { if (require('./data-format').isNewer(path.basename(file), data)) leaveAlone(file); return data; } // §457
  }
  if (setAside(file)) readJson.damaged.add(path.basename(file));
  return undefined;
}

readJson.damaged = new Set(); // basenames moved aside this run, so main can tell the owner once (nothing in them is shown)
readJson.unreadable = new Set(); // basenames left in place and not written this run (155)
readJson.protected = file => unreadable.has(file); // the exact path, unlike the notification summary
/** A file that parsed but is not this build's format (a newer version): writePrivate leaves it alone until it reads well. */
function leaveAlone(file) { if (!isEphemeral(file)) { unreadable.add(file); readJson.unreadable.add(path.basename(file)); } }

/** Move a damaged file aside to <file>.bad, never over an earlier .bad copy (that one may be the only good data). §457: false when it cannot be moved now (a virus scanner on Windows holds it); it then stays and is not written over. */
function setAside(file) {
  const bad = fs.existsSync(file + '.bad') ? `${file}.bad-${Date.now()}` : file + '.bad';
  try { fs.renameSync(file, bad); }
  catch (e) { if (e.code !== 'ENOENT') { leaveAlone(file); process.stderr.write(`${path.basename(file)} could not be read; left in place\n`); return false; } }
  unreadable.delete(file); // nothing stands there now, so saving works again
  process.stderr.write(`${path.basename(file)} could not be read; moved to ${path.basename(bad)}\n`);
  return true;
}

/**
 * Read a safeStorage-encrypted JSON file (keys.bin, vault.bin, chats.bin). Never rejects. One of:
 * {state:'none'} no file · {state:'ok', data} · {state:'locked'} the Keychain would not decrypt it now (file kept: the
 * caller must not overwrite it, and retries later) · {state:'reset'} the Keychain works but this file is damaged (moved
 * to <file>.bad, so nothing is lost and saving works again; 'locked' while it cannot be moved).
 */
async function readSealed(file, safe, maxBytes = 64 * 1024 * 1024) {
  if (isEphemeral(file)) return { state: 'none' };
  let buf = null;
  try { if (fs.statSync(file).size > maxBytes) throw new Error('too big'); buf = fs.readFileSync(file); unreadable.delete(file); }
  catch (e) { if (e.code === 'ENOENT') { unreadable.delete(file); return { state: 'none' }; } if (e.code) return { state: 'locked' }; } // 155: a failed read is not damage
  if (buf) { try { return { state: 'ok', data: JSON.parse((await safe.decryptStringAsync(buf)).result) }; } catch {} }
  let works = false; // a Keychain that round-trips now means the file itself is bad; one that does not is only locked
  try { works = !!(await safe.isAsyncEncryptionAvailable()) && (await safe.decryptStringAsync(await safe.encryptStringAsync('epoch'))).result === 'epoch'; } catch {}
  if (!works) return { state: 'locked' };
  return { state: setAside(file) ? 'reset' : 'locked' };
}

module.exports = { writePrivate, savePrivate, writeSoon, flushSoon, readJson, readSealed, setAside, isEphemeral, leaveAlone };

// node store.js : an incognito path is never touched on disk; an ordinary one round-trips.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-store-'));
  try {
    const f = path.join(EPHEMERAL_ROOT, 'incognito-abcdefgh', 'history.json');
    assert.ok(isEphemeral(f) && isEphemeral(EPHEMERAL_ROOT) && !isEphemeral(EPHEMERAL_ROOT + 'x/a') && !isEphemeral(path.join(tmp, 'a')));
    // Windows rules (§283): the root under Epoch Browser.exe matches joined paths with either separator and nothing beside it.
    const w = path.win32, winRoot = w.join('C:\\Users\\o\\AppData\\Local\\Programs\\Epoch Browser\\Epoch Browser.exe', 'epoch-incognito');
    const winEphemeral = ephemeralIn(w, winRoot);
    assert.ok(winEphemeral(w.join(winRoot, 'incognito-abcdefgh', 'history.json')) && winEphemeral(winRoot + '/incognito-abcdefgh/a.json') &&
      !winEphemeral(winRoot + 'x\\a') && !winEphemeral('C:\\dev\\null\\epoch-incognito\\a') && !winEphemeral(w.join('C:\\Users\\o', 'a')));
    assert.ok(!ephemeralIn(w, winRoot)('\\dev\\null\\epoch-incognito\\incognito-x\\history.json'), 'the old POSIX root is no longer special on Windows');
    assert.ok(winEphemeral(winRoot.toUpperCase() + '\\incognito-x\\a.json') && winEphemeral(winRoot.toLowerCase()), 'Windows paths compare without case');
    assert.ok(!ephemeralIn(path.posix, '/r/epoch-incognito')('/R/epoch-incognito/a'), 'POSIX paths keep their case');
    writePrivate(f, '{"v":1}'); // no throw, nothing written
    assert.equal(readJson(f), undefined);
    assert.equal(readJson.damaged.size, 0, 'an incognito path is never reported as damaged');
    assert.throws(() => fs.mkdirSync(path.dirname(f), { recursive: true }), e => e.code === 'ENOTDIR', 'raw fs fails closed under /dev/null');
    const g = path.join(tmp, 'a.json');
    writePrivate(g, '{"v":1}');
    assert.deepEqual(readJson(g), { v: 1 });
    assert.equal(fs.statSync(g).mode & 0o777, 0o600);
    // 155: a read error is not damage — the file stays, is not replaced this run, and a sealed one reads as locked
    if (process.getuid && process.getuid() !== 0) {
      const h = path.join(tmp, 'h.json'); writePrivate(h, '{"keep":1}'); fs.chmodSync(h, 0o000);
      assert.equal(readJson(h), undefined); assert.ok(readJson.unreadable.has('h.json') && !readJson.damaged.has('h.json') && !fs.existsSync(h + '.bad'));
      assert.strictEqual(writePrivate(h, '{}'), false); fs.chmodSync(h, 0o600); assert.equal(fs.readFileSync(h, 'utf8'), '{"keep":1}', 'an unreadable file is never overwritten');
      const b = path.join(tmp, 'b.bin'); fs.writeFileSync(b, 'x'); fs.chmodSync(b, 0o000);
      const sealed = readSealed(b, null); assert.ok(fs.existsSync(b) && !fs.existsSync(b + '.bad')); // its file work is synchronous
      sealed.then(r => assert.deepEqual(r, { state: 'locked' }));
    }
    const bad = path.join(tmp, 'bad.json'); fs.writeFileSync(bad, '{nope'); assert.equal(readJson(bad), undefined);
    assert.ok(readJson.damaged.has('bad.json') && fs.existsSync(bad + '.bad'), 'a parse failure is still set aside');
    // §457: damage that cannot be moved aside now stays, and nothing is written over it until it can
    const held = path.join(tmp, 'held.json'), move = fs.renameSync, hold = () => { fs.renameSync = (a, b) => { if (a.includes('held')) throw Object.assign(Error('held'), { code: 'EBUSY' }); return move(a, b); }; };
    fs.writeFileSync(held, '{nope'); hold();
    try { assert.equal(readJson(held), undefined); assert.equal(writePrivate(held, '{}'), false); assert.ok(readJson.unreadable.has('held.json') && !readJson.damaged.has('held.json')); } finally { fs.renameSync = move; }
    readJson(held); assert.notEqual(writePrivate(held, '{}'), false); assert.equal(fs.readFileSync(held + '.bad', 'utf8'), '{nope');
    const later = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-soon-')), hf = path.join(later, 'h.json');
    (async () => {
      const box = path.join(later, 'held.bin'), safe = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async s => Buffer.from(s), decryptStringAsync: async b => ({ result: String(b) }) };
      fs.writeFileSync(box, 'damaged'); hold();
      try { assert.deepEqual(await readSealed(box, safe), { state: 'locked' }); assert.equal(writePrivate(box, 'new'), false); } finally { fs.renameSync = move; }
      assert.deepEqual(await readSealed(box, safe), { state: 'reset' }); assert.notEqual(writePrivate(box, '{"a":1}'), false); assert.equal(fs.readFileSync(box + '.bad', 'utf8'), 'damaged');
      // one too big for its reader is held and let go the same way, also when it is simply gone by then
      const refused = async () => { hold(); try { assert.deepEqual(await readSealed(box, safe, 3), { state: 'locked' }); assert.throws(() => savePrivate(box, 'new'), /not saved/); } finally { fs.renameSync = move; } };
      await refused(); assert.deepEqual(await readSealed(box, safe, 3), { state: 'reset' }); savePrivate(box, '{"a":1}'); assert.equal(fs.readFileSync(box, 'utf8'), '{"a":1}');
      await refused(); fs.rmSync(box); assert.deepEqual(await readSealed(box, safe, 3), { state: 'none' }); savePrivate(box, '{"a":1}');
      for (const n of fs.readdirSync(later)) fs.rmSync(path.join(later, n));
      // §220: the latest of several background saves lands; flushSoon wins over one still on its way
      writeSoon(hf, '1'); writeSoon(hf, '2'); writeSoon(hf, '3');
      await new Promise(r => setTimeout(r, 200)); assert.equal(fs.readFileSync(hf, 'utf8'), '3');
      writeSoon(hf, '4'); flushSoon(); assert.equal(fs.readFileSync(hf, 'utf8'), '4', 'written at once');
      await new Promise(r => setTimeout(r, 200)); assert.equal(fs.readFileSync(hf, 'utf8'), '4');
      writeSoon(hf, '5'); writePrivate(hf, '6'); await new Promise(r => setTimeout(r, 200)); assert.equal(fs.readFileSync(hf, 'utf8'), '6', 'a direct save beats an older background one');
      assert.deepEqual(fs.readdirSync(later), ['h.json'], 'no temporary files left'); assert.equal((fs.statSync(hf).mode & 0o777), 0o600);
      // §373. Flush must not reinstall queued history after deletion.
      const outcomes = [], result = ok => outcomes.push(ok);
      writeSoon(hf, 'earlier', result); writeSoon(hf, 'queued', result);
      writePrivate(hf, 'cleared'); flushSoon();
      assert.equal(fs.readFileSync(hf, 'utf8'), 'cleared');
      while (soon.has(hf)) await new Promise(r => setTimeout(r, 10));
      assert.equal(fs.readFileSync(hf, 'utf8'), 'cleared');
      assert.deepEqual(outcomes, []);
      const other = path.join(later, 'other');
      writeSoon(hf, 'next', result); writeSoon(hf, 'latest', result); writeSoon(other, 'separate', result);
      assert.equal(flushSoon(hf), true);
      assert.equal(fs.readFileSync(hf, 'utf8'), 'latest');
      assert.equal(fs.existsSync(other), false, 'closing one profile does not flush a different one');
      while (soon.size) await new Promise(r => setTimeout(r, 10));
      assert.deepEqual(outcomes, [true, true], 'only the latest commit per file is reported');
      assert.equal(fs.readFileSync(other, 'utf8'), 'separate');
      // A failed temporary-file removal cannot strand this file's background writer.
      const open = fs.promises.open, rm = fs.rmSync;
      for (const stale of [false, true]) {
        const s = { data: 'failed', gen: ++gens, done: stale ? gens : 0, flying: null };
        soon.set(hf, s);
        fs.promises.open = async () => { if (!stale) throw Object.assign(Error('write failed'), { code: 'ENOSPC' }); return { async writeFile() {}, async sync() {}, async close() {} }; };
        fs.rmSync = () => { throw Object.assign(Error('unlink failed'), { code: 'EACCES' }); };
        try { await drain(hf, s); }
        finally { fs.promises.open = open; fs.rmSync = rm; }
        assert.equal(s.flying, null); assert.equal(soon.has(hf), false);
        writeSoon(hf, 'recovered');
        while (soon.has(hf)) await new Promise(r => setTimeout(r, 10));
        assert.equal(fs.readFileSync(hf, 'utf8'), 'recovered', 'later saves still land');
      }
      await readSealed(f, null).then(r => assert.deepEqual(r, { state: 'none' }));
      console.log('store self-check ok');
    })().finally(() => fs.rmSync(later, { recursive: true, force: true }));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
