'use strict';
module.exports = P => {
  const W = require('../lab-workspace'), D = require('../dashboards').of(P), C = require('../lab-cleanup'), S = require('../settings-store').of(P);
  const fs = require('node:fs'), path = require('node:path'), file = path.join(P.dir, 'dashboards.json'), savedBoards = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const saved = S.get('lab'); S.set('lab', { retention: 'never' });
  const used = 'w7-daily-totals', unused = 'w7-old-notes', code = 'return {value: 42, label: "Total"};';
  W.write(W.folder(P, used), 'totals.js', code); W.write(W.folder(P, unused), 'notes.txt', 'Old notes');
  C.touch(P, used, Date.now() - 86400e3); C.touch(P, unused, Date.now() - 15 * 86400e3);
  const d = D.create('Lab cleanup fixture');
  D.add(d.id, { type: 'stat', title: 'Daily totals', data: { value: 42, label: 'Total' }, computed: { workspace: used, script: 'totals.js', layer: 'javascript', digest: require('node:crypto').createHash('sha256').update(code).digest('hex') }, schedule: 0 });
  return { used, unused, dispose() { if (savedBoards) fs.writeFileSync(file, savedBoards); else fs.rmSync(file, { force: true }); require('../dashboards').of.drop(P.id); for (const n of [used, unused]) if (require('node:fs').existsSync(require('node:path').join(P.dir, 'Workspaces', n))) C.remove(P, n); S.set('lab', saved); } };
};
