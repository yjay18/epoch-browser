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
  try { fs.renameSync(file, file + '.bad'); } catch {}
  process.stderr.write(`${path.basename(file)} could not be read; moved to ${path.basename(file)}.bad\n`);
  return undefined;
}

module.exports = { writePrivate, readJson };
