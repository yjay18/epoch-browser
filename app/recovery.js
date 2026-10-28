// A per-profile dirty marker. Logs contain process reasons only, never page data, and are opt-in.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { readJson, writePrivate } = require('./store');
const opened = new Set();
function begin(P) {
  if (P.incognito || opened.has(P.dir)) return false;
  opened.add(P.dir); const file = path.join(P.dir, 'running.json'), previous = readJson(file);
  writePrivate(file, JSON.stringify({ v: 1, pid: process.pid })); if (previous) log(P, 'unexpected-exit', 0); return !!previous;
}
function clean(P) { if (!P.incognito) { fs.rmSync(path.join(P.dir, 'running.json'), { force: true }); opened.delete(P.dir); } }
function log(P, reason, exitCode) {
  if (!P || P.incognito || !require('./settings-store').of(P).get('recovery').log) return;
  const file = path.join(P.dir, 'crashes.json'), rows = readJson(file, 128 * 1024)?.items || [];
  writePrivate(file, JSON.stringify({ v: 1, items: [...rows.slice(-99), { at: Date.now(), reason: String(reason).replace(/[^a-z-]/g, '').slice(0, 40), exitCode: Number.isInteger(exitCode) ? exitCode : 0 }] }));
}
module.exports = { begin, clean, log };
if (require.main === module) require('./test/phase-f').recovery().catch(e => { console.error(e); process.exitCode = 1; });
