// Round-2 regressions: stale placement, retryable restore and batched reorder.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { EventEmitter } = require('node:events');
const docs = require('../docs'), disk = require('../store');
module.exports = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w10-round2-')), P = { id: 'w10-round2', dir }, originalWrite = disk.writePrivate;
  try {
    const handlers = new Map(); docs.register({ handle: (name, fn, from) => handlers.set(name, { fn, from }), windows: () => [] });
    const meta = { profile: P, sender: new EventEmitter() }, other = { profile: P, sender: new EventEmitter() };
    const ipc = (name, p, m = meta) => handlers.get('docs:' + name).fn(p, m), s = docs.of(P);
    const A = s.folderAdd({ name: 'A' }), B = s.folderAdd({ name: 'B' }), C = s.folderAdd({ name: 'C' });
    const d = s.add({ title: 'Placement', markdown: '', folderId: A.id });
    const moved = await ipc('move', { id: d.id, folderId: B.id });
    const undo = { id: d.id, folderId: A.id, expectedFolder: B.id, expectedPlacement: moved.doc.placementVersion };
    await ipc('move', { id: d.id, folderId: C.id }, other); await ipc('move', { id: d.id, folderId: B.id }, other);
    a.equal(s.get(d.id).placementVersion, 3); a.equal((await ipc('move', undo)).message, 'Doc changed'); a.equal(s.get(d.id).folderId, B.id);
    a.equal((await ipc('move', { id: d.id, folderId: A.id, expectedFolder: B.id })).message, 'Doc changed');
    for (const expectedPlacement of [-1, null, '3', 0.5]) a.equal((await ipc('move', { ...undo, expectedPlacement })).ok, false);
    s.update(d.id, { markdown: 'New content' });
    a.equal((await ipc('move', { ...undo, expectedPlacement: 3 })).ok, true); a.equal(s.get(d.id).markdown, 'New content');
    const events = []; const stop = s.onChange((id, event) => events.push({ id, ...event }));
    const auto = s.add({ title: 'Auto-filed', markdown: '', folderId: B.id }, 'ai');
    a.equal(events.at(-1).placementVersion, auto.placementVersion); a.equal(events.at(-1).filed, B.id);
    const child = s.folderAdd({ name: 'Child', parentId: A.id }), second = s.add({ title: 'Second', markdown: '', folderId: A.id });
    s.preferences({ collapsed: [A.id, child.id] });
    const token = s.folderDelete(A.id); s.update(d.id, { append: ' retained during Undo' });
    const before = s.workspace(), records = [s.get(d.id), s.get(second.id)]; events.length = 0;
    disk.writePrivate = (file, value) => { if (file.endsWith(second.id + '.json')) throw Error('Second doc failed'); originalWrite(file, value); };
    a.throws(() => s.undo(token), /Second doc failed/);
    disk.writePrivate = originalWrite;
    a.deepEqual(s.workspace(), before); a.deepEqual(records.map(r => s.get(r.id)), records); a.equal(events.length, 0);
    const reloaded = docs.create(P); a.deepEqual(reloaded.workspace(), before); a.deepEqual(records.map(r => reloaded.get(r.id)), records);
    const snapshots = []; const observe = s.onChange(() => snapshots.push({ workspace: s.workspace(), records: records.map(r => s.get(r.id)) }));
    s.undo(token); observe();
    a.equal(events.length, 1); a.equal(snapshots.length, 1); a.ok(snapshots[0].records.every(r => r.folderId === A.id));
    a.equal(snapshots[0].workspace.folders.find(f => f.id === child.id).parentId, A.id);
    a.equal(s.get(d.id).markdown, 'New content retained during Undo'); a.throws(() => s.undo(token), /Undo unavailable/);
    const gone = s.folderDelete(A.id); s.remove(second.id); a.throws(() => s.undo(gone), /Folder changed/); a.equal(s.has(second.id), false);
    stop();

    // Use the review's workspace size, with a small drag that changes only two rows.
    const largeP = { dir: path.join(dir, 'large') }, large = docs.create(largeP), noteIds = [];
    for (let i = 0; i < 500; i++) large.folderAdd({ name: 'Folder ' + i });
    for (let i = 0; i < 1000; i++) noteIds.push(large.add({ title: 'Doc ' + i, markdown: '' }).id);
    let writes = [], changes = 0;
    disk.writePrivate = (file, value) => { writes.push(file); originalWrite(file, value); };
    large.onChange(() => { changes++; });
    const reordered = noteIds.slice(); [reordered[0], reordered[1]] = [reordered[1], reordered[0]];
    large.reorder('doc', null, reordered);
    a.deepEqual(writes.map(file => path.basename(file)).sort(), noteIds.slice(0, 2).map(id => id + '.json').sort()); a.equal(changes, 1);
    a.deepEqual(large.list().sort((x, y) => x.order - y.order).map(d => d.id), reordered);
    a.ok(noteIds.every(id => large.get(id).placementVersion === 0));
    writes = []; large.reorder('doc', null, reordered); a.equal(writes.length, 0); a.equal(changes, 1);
    const far = reordered.slice(); far.splice(998, 0, far.shift());
    large.reorder('doc', null, far); a.equal(writes.length, 999); a.equal(changes, 2);
    a.deepEqual(docs.create(largeP).list().sort((x, y) => x.order - y.order).map(d => d.id), far);
    // A batch failure restores already written rows and publishes nothing.
    writes = []; const reversed = far.slice(); [reversed[0], reversed[1]] = [reversed[1], reversed[0]];
    const failId = noteIds.filter(id => reversed.indexOf(id) !== far.indexOf(id))[1];
    disk.writePrivate = (file, value) => { if (file.endsWith(failId + '.json')) throw Error('Reorder failed'); originalWrite(file, value); };
    a.throws(() => large.reorder('doc', null, reversed), /Reorder failed/); a.equal(changes, 2);
    a.deepEqual(large.list().sort((x, y) => x.order - y.order).map(d => d.id), far);
    a.deepEqual(docs.create(largeP).list().sort((x, y) => x.order - y.order).map(d => d.id), far);
    disk.writePrivate = (file, value) => { writes.push(file); originalWrite(file, value); };
    const folderRows = large.workspace().folders, folderIds = folderRows.map(f => f.id); [folderIds[0], folderIds[1]] = [folderIds[1], folderIds[0]];
    large.reorder('folder', null, folderIds); a.equal(writes.length, 1); a.equal(path.basename(writes[0]), 'folders.json'); a.equal(changes, 3);
    a.deepEqual(large.workspace().folders.slice(2), folderRows.slice(2)); a.ok(large.workspace().folders.every(f => f.placementVersion === 0));
    writes = []; large.reorder('folder', null, folderIds); a.equal(writes.length, 0); a.equal(changes, 3);
    for (const args of [['bad', null, noteIds], ['doc', null, []], ['doc', null, [noteIds[0], noteIds[0]]], ['doc', null, [noteIds[0]]], ['doc', null, ['bad']], ['doc', null, [...noteIds.slice(1), 'f'.repeat(16)]], ['folder', folderIds[0], folderIds]]) a.throws(() => large.reorder(...args));
    a.equal(writes.length, 0); a.equal(changes, 3);
    a.deepEqual(handlers.get('docs:reorder').from, ['docs', 'notes-panel']);
    a.equal((await ipc('reorder', { kind: 'doc', parentId: null, ids: [auto.id] })).ok, false);
    const currentIds = s.list().filter(d => d.folderId === null).map(d => d.id);
    a.equal((await ipc('reorder', { kind: 'doc', parentId: null, ids: currentIds })).ok, true);
    console.log('w10 round-2 self-check ok · placement Undo, restore rollback/retry and one-notification reorder');
  } finally { disk.writePrivate = originalWrite; docs.of.drop(P.id); fs.rmSync(dir, { recursive: true, force: true }); }
};
if (require.main === module) module.exports().catch(e => { console.error(e); process.exitCode = 1; });
