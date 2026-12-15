// §209: how much the profile's capped stores use, for Settings › Privacy › Storage: agent replays, the Recall index and
// space snapshots, each beside the cap it is kept under (replays.js, recall.js, resume.js). Sizes only, never contents.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const RECALL_CAP = 200 * 1024 * 1024; // recall.js MAX_BYTES
/** Bytes under a folder (at most 20000 entries looked at). */
function dirBytes(dir, budget = { n: 20000 }) {
  let total = 0, names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of names) {
    if (--budget.n < 0) break;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) total += dirBytes(f, budget); else if (e.isFile()) { try { total += fs.statSync(f).size; } catch {} }
  }
  return total;
}
const fileBytes = f => { try { return fs.statSync(f).size; } catch { return 0; } };
function sizes(P) {
  if (!P || P.incognito || !P.dir) return [];
  return [
    { id: 'replays', label: 'Agent replays', bytes: dirBytes(path.join(P.dir, 'replays')), cap: require('./replays').TOTAL_CAP },
    { id: 'recall', label: 'Recall index', bytes: dirBytes(path.join(P.dir, 'recall')), cap: RECALL_CAP },
    { id: 'resume', label: 'Space snapshots', bytes: fileBytes(path.join(P.dir, 'resume.json')), cap: require('./resume').LIMIT }
  ];
}
function register(c) { c.handle('storage:sizes', (_p, { profile }) => ({ ok: true, rows: sizes(profile) }), 'settings'); }
module.exports = { sizes, dirBytes, register };

if (require.main === module) {
  const assert = require('node:assert/strict'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-storage-'));
  try {
    fs.mkdirSync(path.join(dir, 'replays', 'run'), { recursive: true }); fs.writeFileSync(path.join(dir, 'replays', 'run', 'run.bin'), Buffer.alloc(1500));
    fs.mkdirSync(path.join(dir, 'recall')); fs.writeFileSync(path.join(dir, 'recall', 'a.bin'), Buffer.alloc(700));
    const rows = sizes({ id: 'p', dir });
    assert.deepEqual(rows.map(r => [r.id, r.bytes]), [['replays', 1500], ['recall', 700], ['resume', 0]]);
    assert.ok(rows.every(r => r.cap > r.bytes)); assert.deepEqual(sizes({ id: 'q', incognito: true, dir }), [], 'a private window keeps none');
    console.log('storage-use self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
