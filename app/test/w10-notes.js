// Pure Node checks use throwaway directories and memory profiles only.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), { EventEmitter } = require('node:events');
const docs = require('../docs'), folders = require('../docs-folders'), tools = require('../docs-tools'), store = require('../store');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w10-')), P = { id: 'w10', dir }, s = docs.create(P), chatId = 'a'.repeat(16);
  try {
    const root = s.folderAdd({ name: 'Research' }), child = s.folderAdd({ name: '<Browsers>', parentId: root.id }), nested = s.folderAdd({ name: 'Engines', parentId: child.id });
    const d = s.add({ title: 'Report', markdown: 'Evidence', folderId: child.id });
    a.equal(s.get(d.id).folderId, child.id); a.equal(folders.folderPath(s.workspace().folders, nested.id), 'Research/<Browsers>/Engines');
    a.equal(fs.statSync(path.join(dir, 'docs/folders.json')).mode & 0o777, 0o600); a.equal(fs.statSync(path.join(dir, 'docs')).mode & 0o777, 0o700);
    for (const name of ['', ' ', 'x'.repeat(101), 'a/b', 'a\\b', 'bad\nname', '.', '..', 7, null]) a.throws(() => s.folderAdd({ name }));
    for (const p of [{ name: 'New', extra: true }, { name: 'New', parentId: 'f'.repeat(16) }, { name: ' research ' }]) a.throws(() => s.folderAdd(p));
    for (const p of [{ parentId: child.id }, { parentId: root.id }, { name: '' }, { order: -1 }, { order: 0.5 }, { other: 1 }]) a.throws(() => s.folderUpdate(root.id, p));
    a.throws(() => s.folderUpdate(null, { name: 'bad' })); a.throws(() => s.folderDelete(null));
    for (const folderId of [undefined, 'missing', 5, {}, [root.id]]) a.throws(() => s.move(d.id, folderId));
    a.throws(() => s.add({ title: 'Bad', markdown: '', folderId: 'f'.repeat(16) }));
    const token = s.folderDelete(child.id); a.equal(s.get(d.id).folderId, root.id); a.equal(s.workspace().folders.find(f => f.id === nested.id).parentId, root.id);
    s.update(d.id, { markdown: 'Newer evidence' }); s.undo(token); a.equal(s.get(d.id).folderId, child.id); a.equal(s.get(d.id).markdown, 'Newer evidence'); a.equal(s.workspace().folders.find(f => f.id === nested.id).parentId, child.id); a.throws(() => s.undo(token));
    // A document's placement version catches an intervening move out and back.
    const placementStore = docs.create({ incognito: true }), A = placementStore.folderAdd({ name: 'A' }), B = placementStore.folderAdd({ name: 'B' }), movedDoc = placementStore.add({ title: 'Moved', markdown: '', folderId: A.id });
    const staleDelete = placementStore.folderDelete(A.id), afterDelete = placementStore.get(movedDoc.id).placementVersion;
    placementStore.update(movedDoc.id, { append: 'New content' }); a.equal(placementStore.get(movedDoc.id).placementVersion, afterDelete);
    placementStore.move(movedDoc.id, B.id); placementStore.move(movedDoc.id, null);
    a.throws(() => placementStore.undo(staleDelete), /Folder changed/); a.equal(placementStore.get(movedDoc.id).folderId, null); a.ok(!placementStore.workspace().folders.some(f => f.id === A.id)); a.equal(placementStore.get(movedDoc.id).markdown, 'New content');
    const validDelete = placementStore.folderDelete(B.id); placementStore.undo(validDelete); a.ok(placementStore.workspace().folders.some(f => f.id === B.id));
    const deletion = s.remove(d.id); s.undo(deletion); a.equal(s.get(d.id).markdown, 'Newer evidence');
    const same = s.folderAdd({ name: 'Engines', parentId: root.id }); const collision = s.folderDelete(child.id); a.equal(s.workspace().folders.find(f => f.id === nested.id).name, 'Engines (2)'); s.undo(collision); a.equal(s.workspace().folders.find(f => f.id === nested.id).name, 'Engines'); a.ok(s.workspace().folders.some(f => f.id === same.id));
    let parentId = null; const deep = docs.create({ incognito: true });
    for (let i = 0; i < 8; i++) parentId = deep.folderAdd({ name: 'Level ' + i, parentId }).id;
    a.throws(() => deep.folderAdd({ name: 'Too deep', parentId }), /depth/);
    const extra = deep.folderAdd({ name: 'Extra' }); a.throws(() => deep.folderUpdate(extra.id, { parentId }), /depth/);
    a.equal(folders.lookup(deep.workspace().folders, 'Level 0/Level 1').id, deep.workspace().folders[1].id);
    a.throws(() => folders.lookup(deep.workspace().folders, '1/2/3/4/5/6/7/8/9')); a.throws(() => folders.lookup(deep.workspace().folders, 'A//B')); a.throws(() => folders.lookup(deep.workspace().folders, '../A'));
    const cap = docs.create({ incognito: true }); for (let i = 0; i < 500; i++) cap.folderAdd({ name: 'Folder ' + i });
    a.throws(() => cap.folderAdd({ name: 'Overflow' })); a.throws(() => folders.lookup(cap.workspace().folders, 'New/Child')); a.equal(cap.workspace().folders.length, 500);
    const full = docs.create({ incognito: true }), first = full.add({ title: 'First', markdown: '' }), deleted = full.remove(first.id); for (let i = 0; i < docs.MAX_DOCS; i++) full.add({ title: 'Doc ' + i, markdown: '' }); a.throws(() => full.undo(deleted), e => e.message === docs.FULL);
    const max = folders.lookup(cap.workspace().folders, 'Folder 0'); a.ok(max); a.equal(cap.workspace().folders.length, 500);
    s.preferences({ collapsed: [root.id], sidebarHidden: true, width: 310, sort: 'manual' });
    const reloaded = docs.create(P); a.deepEqual(reloaded.workspace(), s.workspace()); a.equal(reloaded.get(d.id).folderId, child.id);
    a.equal(reloaded.get(d.id).placementVersion, s.get(d.id).placementVersion);
    for (const p of [{ width: 199 }, { width: 421 }, { width: 200.5 }, { autoSort: 1 }, { collapsed: ['bad'] }, { sort: 'bad' }, { sidebarHidden: null }, { arbitrary: true }]) a.throws(() => s.preferences(p));
    const old = { ...d }; delete old.folderId; delete old.order; delete old.placementVersion; fs.writeFileSync(path.join(dir, 'docs', old.id + '.json'), JSON.stringify(old));
    a.equal(docs.create(P).get(old.id).folderId, null); a.equal(docs.validate(old).order, 0);
    a.equal(docs.validate(old).placementVersion, 0);
    const legacyFolder = { ...root }; delete legacyFolder.placementVersion; a.equal(folders.validate([legacyFolder])[0].placementVersion, 0);
    for (const placementVersion of [-1, null, '1', 0.5]) { a.throws(() => docs.validate({ ...old, placementVersion })); a.throws(() => folders.validate([{ ...legacyFolder, placementVersion }])); }
    const originalWrite = store.writePrivate; let attempts = 0;
    store.writePrivate = () => { attempts++; throw Error('Disk failed'); };
    try { a.throws(() => s.folderAdd({ name: 'Unsaved' })); a.throws(() => s.preferences({ autoSort: false })); a.throws(() => s.move(d.id, null)); } finally { store.writePrivate = originalWrite; }
    a.equal(attempts, 3); a.ok(!s.workspace().folders.some(f => f.name === 'Unsaved')); a.equal(s.workspace().preferences.autoSort, true); a.equal(s.get(d.id).folderId, child.id);
    const events = []; s.onChange((id, p) => events.push({ id, ...p })); const calls = [], consent = { ask: async (...args) => { calls.push(args); return true; } }, call = tools.session({ profile: P, chatId, store: s, consent });
    const existing = s.folderAdd({ name: 'Browsers', parentId: root.id });
    const made = await call('doc_create', { title: 'AI report', markdown: 'Research', folder: 'Research/Browsers' }); a.equal(folders.folderPath(s.workspace().folders, s.get(made.id).folderId), 'Research/Browsers'); a.equal(calls.length, 0); a.ok(events.some(e => e.id === made.id && e.folder === 'Research/Browsers' && e.previous === null));
    const listed = await call('doc_list', {}), inventory = JSON.parse(listed.slice(listed.indexOf('\n') + 1)); a.equal(inventory.autoSort, true); a.ok(inventory.folders.some(f => f.path === 'Research/Browsers')); a.ok(inventory.folders.every(f => Object.keys(f).join(',') === 'name,path')); a.ok(inventory.docs.every(d => !Object.hasOwn(d, 'markdown')));
    const beforeFolders = s.workspace().folders;
    const proposed = await call('doc_create', { title: 'Suggestion', markdown: '', folder: 'New topic/Subtopic' });
    a.equal(s.get(proposed.id).folderId, null); a.equal(s.get(proposed.id).folderSuggestion, 'New topic/Subtopic'); a.deepEqual(s.workspace().folders, beforeFolders);
    a.equal(s.list().find(d => d.id === proposed.id).folderSuggestion, 'New topic/Subtopic'); a.equal(docs.create(P).get(proposed.id).folderSuggestion, 'New topic/Subtopic');
    s.update(proposed.id, { append: 'Kept' }); a.equal(s.get(proposed.id).folderSuggestion, 'New topic/Subtopic');
    s.preferences({ autoSort: false }); a.equal(s.get(proposed.id).folderSuggestion, 'New topic/Subtopic'); s.preferences({ autoSort: true });
    s.dismissSuggestion(proposed.id, 'New topic/Subtopic'); a.equal(s.get(proposed.id).folderSuggestion, undefined); a.throws(() => s.approveSuggestion(proposed.id, 'New topic/Subtopic'));
    const explicit = await call('doc_create', { title: 'Explicit suggestion', markdown: '', suggest_folder: ' research / New child ' });
    a.equal(s.get(explicit.id).folderSuggestion, 'Research/New child'); a.deepEqual(s.workspace().folders, beforeFolders);
    s.move(explicit.id, root.id); a.equal(s.get(explicit.id).folderSuggestion, undefined);
    s.preferences({ autoSort: false }); const off = await call('doc_create', { title: 'One off', markdown: '', folder: '../ignored/unsafe', suggest_folder: 'New suggestion' }); a.equal(s.get(off.id).folderId, null); a.equal(s.get(off.id).folderSuggestion, undefined); a.deepEqual(s.workspace().folders, beforeFolders);
    await call('doc_move', { id: made.id, folder: 'Research/Browsers', suggest_folder: 'Ignored' }); a.equal(s.get(made.id).folderId, null); a.equal(s.get(made.id).folderSuggestion, undefined);
    const plain = await call('doc_create', { title: 'Plain', markdown: '' }); a.equal(s.get(plain.id).folderId, null);
    s.preferences({ autoSort: true }); const fallback = await call('doc_create', { title: 'Fallback', markdown: '' }); a.equal(s.get(fallback.id).folderId, null); a.equal(s.get(fallback.id).folderSuggestion, undefined);
    for (const invalid of ['A//B', '../A', 'A/..', 'x'.repeat(101), 'a\\b', 'bad\nname', '1/2/3/4/5/6/7/8/9']) {
      await a.rejects(call('doc_create', { title: 'Bad', markdown: '', folder: invalid }));
      await a.rejects(call('doc_create', { title: 'Bad', markdown: '', suggest_folder: invalid }));
      await a.rejects(call('doc_move', { id: made.id, folder: '', suggest_folder: invalid }));
    }
    const capped = tools.session({ profile: P, chatId, store: cap }); await a.rejects(capped('doc_create', { title: 'Overflow', markdown: '', suggest_folder: 'New' })); a.equal(cap.workspace().folders.length, 500); a.equal(cap.list().length, 0);
    await call('doc_move', { id: made.id, folder: 'Projects/Epoch' }); a.equal(calls.length, 0); a.equal(s.get(made.id).folderId, null); a.equal(s.get(made.id).folderSuggestion, 'Projects/Epoch'); a.deepEqual(s.workspace().folders, beforeFolders);
    await call('doc_move', { id: made.id, folder: '', suggest_folder: 'Research/New child' }); a.equal(s.get(made.id).folderSuggestion, 'Research/New child'); a.deepEqual(s.workspace().folders, beforeFolders);
    await call('doc_move', { id: made.id, folder: 'research/browsers', suggest_folder: 'Ignored' }); a.equal(s.get(made.id).folderId, existing.id); a.equal(s.get(made.id).folderSuggestion, undefined); a.deepEqual(s.workspace().folders, beforeFolders);
    for (const name of ['folder_create', 'suggestion-approve', 'doc_approve']) await a.rejects(call(name, { id: made.id }), /Invalid/);
    await a.rejects(call('doc_create', { title: 'Sneaky', markdown: '', approve: 'yes' }), /Invalid/);
    await call('doc_move', { id: d.id, folder: '' }); a.equal(calls.length, 1); a.equal(calls[0][0], 'doc_edit'); a.equal(s.get(d.id).folderId, null);
    const other = tools.session({ profile: P, chatId: 'b'.repeat(16), store: s }); await a.rejects(other('doc_move', { id: made.id, folder: 'No permission' }), /declined/); a.ok(!s.workspace().folders.some(f => f.name === 'No permission'));
    s.lock(made.id, 'owner', true); await a.rejects(call('doc_move', { id: made.id, folder: 'Locked' }), /owner is editing/); a.ok(!s.workspace().folders.some(f => f.name === 'Locked')); s.release('owner');
    let settle; const pending = tools.session({ profile: P, chatId, store: s, consent: { ask: () => new Promise(r => settle = r) } })('doc_move', { id: d.id, folder: 'After wait' }); s.lock(d.id, 'owner', true); settle(true); await a.rejects(pending, /owner is editing/); s.release('owner');
    let reads = 0, writes = 0; const read = store.readJson, write = store.writePrivate, exists = fs.existsSync;
    store.readJson = () => { reads++; throw Error('Private read'); }; store.writePrivate = () => { writes++; throw Error('Private write'); }; fs.existsSync = () => { reads++; throw Error('Private stat'); };
    try { const privateStore = docs.create({ incognito: true, dir: '/unusable' }), f = privateStore.folderAdd({ name: 'Private' }); privateStore.preferences({ autoSort: false }); const doc = privateStore.add({ title: 'Private', markdown: '', folderId: f.id }); privateStore.move(doc.id, null); privateStore.folderDelete(f.id); a.equal(reads, 0); a.equal(writes, 0); } finally { store.readJson = read; store.writePrivate = write; fs.existsSync = exists; }
    // Notes authority is captured from the sending dock's own main-process surfaces only.
    const notesP = { id: 'w11-notes-grant', incognito: true, get dir() { throw Error('Private disk path'); } }, notesStore = docs.of(notesP);
    const note = notesStore.add({ title: 'Open note', markdown: 'Before' }), otherNote = notesStore.add({ title: 'Other note', markdown: 'Other before' });
    const { pathToFileURL } = require('node:url');
    const nativeURL = name => pathToFileURL(path.resolve(__dirname, '../pages/' + name)).href;
    let activeId = 1, url = nativeURL('docs.html') + '?id=' + note.id, panelURL = nativeURL('notes-panel.html') + '?id=' + otherNote.id;
    const dock = { isDestroyed: () => false }, contents = { isDestroyed: () => false, getURL: () => url };
    const notesW = { profile: notesP, dock: { webContents: dock }, dockOpen: true, tabs: {
      list: () => ({ activeId, tabs: [{ id: 1, internal: 'docs' }, { id: 2, url: 'https://fixture.test/' }, { id: 3, internal: 'notes' }] }), wcOf: () => contents
    }, notesView: { getVisible: () => true, webContents: { isDestroyed: () => false, getURL: () => panelURL } } };
    const capture = () => tools.atSend(notesP, notesW, dock);
    const grant = capture(); a.equal(grant.reason, 'notes-workspace'); a.deepEqual(grant.doc, { id: note.id, title: note.title, markdown: 'Before' });
    activeId = 2; a.equal(capture(), null); // switching away does not revoke the captured turn
    const noCards = { ask: async () => { throw Error('Unexpected Yes card'); } }, overNotes = tools.session({ profile: notesP, chatId, notesGrant: grant.reason, consent: noCards });
    a.match(await overNotes('doc_read', { id: otherNote.id }), /Other before/);
    await overNotes('doc_update', { id: note.id, markdown: 'After' }); await overNotes('doc_update', { id: otherNote.id, append: ' after' });
    a.equal(notesStore.get(note.id).revisions.at(-1).markdown, 'Before'); a.equal(notesStore.get(otherNote.id).revisions.at(-1).markdown, 'Other before');
    a.equal(grant.doc.markdown, 'Before', 'open note is a Send-time snapshot');
    notesStore.lock(otherNote.id, 'owner', true); await a.rejects(overNotes('doc_update', { id: otherNote.id, append: ' blocked' }), /owner is editing/); await a.rejects(overNotes('doc_move', { id: otherNote.id, folder: '' }), /owner is editing/); notesStore.release('owner');
    a.ok(!tools.TOOLS.some(t => t.name === 'doc_delete')); await a.rejects(overNotes('doc_delete', { id: note.id }), /Invalid doc tool/); a.ok(notesStore.has(note.id));
    await overNotes('doc_move', { id: note.id, folder: 'Suggested only' }); a.equal(notesStore.workspace().folders.length, 0);
    for (const notesGrant of [undefined, true, 'notes', 'notes-workspace-forged']) {
      const asked = [], elsewhere = tools.session({ profile: notesP, chatId, notesGrant, consent: { ask: async action => { asked.push(action); return false; } } });
      await a.rejects(elsewhere('doc_read', { id: note.id }), /declined/i); await a.rejects(elsewhere('doc_update', { id: note.id, append: ' blocked' }), /declined/i); a.deepEqual(asked, ['doc_read', 'doc_edit']);
    }
    activeId = 3; a.equal(capture(), null, 'Meeting notes is not the Notes workspace');
    activeId = 1; notesW.dockOpen = false; a.equal(capture(), null); notesW.dockOpen = true;
    a.equal(tools.atSend(notesP, notesW, {}), null, 'full chat or forged dock is refused'); a.equal(tools.atSend({ id: notesP.id }, notesW, dock), null, 'profile objects must match');
    for (const fake of ['https://evil.test/docs.html', 'file:///tmp/docs.html']) { url = fake; a.equal(capture(), null); }
    url = nativeURL('docs.html'); a.equal(capture().doc, null, 'Notes tree without an open doc still grants access');
    activeId = 2; notesW.panelId = '$notes'; notesW.panelShowing = true;
    const panelGrant = capture(); a.equal(panelGrant.reason, 'notes-panel'); a.equal(panelGrant.doc.id, otherNote.id);
    await tools.session({ profile: notesP, chatId, notesGrant: panelGrant.reason, consent: noCards })('doc_update', { id: note.id, append: ' from panel' });
    notesW.panelShowing = false; a.equal(capture(), null, 'retained hidden panel grants nothing'); notesW.panelShowing = true;
    panelURL = nativeURL('docs.html'); a.equal(capture(), null, 'panel must be its exact installed page');
    activeId = 1; a.equal(capture().reason, 'notes-workspace', 'a loading panel does not hide a valid Notes tab grant');
    panelURL = nativeURL('notes-panel.html') + '?id=' + otherNote.id; a.equal(capture().doc.id, otherNote.id, 'visible panel wins when both Notes surfaces are open');
    docs.of.drop(notesP.id);
    const handlers = new Map(); docs.register({ handle: (name, fn, from) => handlers.set(name, { fn, from }), windows: () => [] });
    const meta = { profile: { id: 'w10-ipc', incognito: true }, sender: new EventEmitter() };
    for (const name of ['workspace', 'preferences', 'folder-create', 'folder-update', 'folder-delete', 'move', 'order', 'reorder', 'undo', 'meetings', 'suggestion-approve', 'suggestion-dismiss']) { const h = handlers.get('docs:' + name); a.deepEqual(h.from, ['docs', 'notes-panel']); a.equal((await h.fn({ extra: true }, meta)).ok, false); }
    const ipc = (name, p) => handlers.get('docs:' + name).fn(p, meta); a.equal((await ipc('workspace', {})).canMeetings, false);
    a.equal((await ipc('folder-create', { name: ['bad'] })).ok, false); a.equal((await ipc('preferences', { width: null })).ok, false); a.equal((await ipc('move', { id: d.id, folderId: null })).ok, false);
    const F = (await ipc('folder-create', { name: 'IPC' })).folder, D = (await ipc('create', { title: 'Owner', markdown: '', folderId: F.id })).doc; a.equal(D.folderId, F.id);
    const removed = await ipc('folder-delete', { id: F.id }); a.ok(removed.undo); a.equal((await ipc('get', { id: D.id })).doc.folderId, null); a.equal((await ipc('undo', { token: removed.undo })).ok, true);
    const ipcStore = docs.of(meta.profile), aiIPC = tools.session({ profile: meta.profile, chatId, store: ipcStore });
    const suggestionDoc = await aiIPC('doc_create', { title: 'Pending owner click', markdown: 'Keep content', suggest_folder: 'IPC/Child' });
    const approval = { id: suggestionDoc.id, suggestion: 'IPC/Child' };
    // Even a trusted owner click cannot approve an old suggestion while auto-sort is off.
    await ipc('preferences', { autoSort: false }); const beforeOff = ipcStore.workspace().folders;
    meta.sender.emit('input-event', {}, { type: 'mouseDown', button: 'left' }); a.equal((await ipc('suggestion-approve', approval)).message, 'Auto-sort is off');
    a.deepEqual(ipcStore.workspace().folders, beforeOff); a.equal(ipcStore.get(suggestionDoc.id).folderId, null); a.equal(ipcStore.get(suggestionDoc.id).folderSuggestion, 'IPC/Child');
    await ipc('preferences', { autoSort: true });
    const beforeOrder = ipcStore.get(suggestionDoc.id);
    a.equal((await ipc('order', { id: suggestionDoc.id, order: 0 })).ok, true); a.equal(ipcStore.get(suggestionDoc.id).folderSuggestion, beforeOrder.folderSuggestion); a.equal(ipcStore.get(suggestionDoc.id).placementVersion, beforeOrder.placementVersion);
    for (const order of [-1, 0.5, null, '1']) a.equal((await ipc('order', { id: suggestionDoc.id, order })).ok, false);
    a.equal((await ipc('suggestion-approve', approval)).error, 'forbidden'); a.equal(ipcStore.workspace().folders.length, 1);
    meta.sender.emit('input-event', {}, { type: 'mouseDown', button: 'left' }); meta.sender.emit('did-start-loading'); a.equal((await ipc('suggestion-approve', approval)).error, 'forbidden');
    meta.sender.emit('input-event', {}, { type: 'mouseDown', button: 'left' }); const now = Date.now; Date.now = () => now() + 2000;
    try { a.equal((await ipc('suggestion-approve', approval)).error, 'forbidden'); } finally { Date.now = now; }

    meta.sender.emit('input-event', {}, { type: 'mouseDown', button: 'left', isTrusted: false }); a.equal((await ipc('suggestion-approve', approval)).error, 'forbidden');
    meta.sender.emit('input-event', {}, { type: 'mouseDown', button: 'left' }); a.equal((await ipc('suggestion-approve', { ...approval, suggestion: 'Forged' })).ok, false); a.equal(ipcStore.workspace().folders.length, 1);
    meta.sender.emit('input-event', {}, { type: 'mouseDown', button: 'left' }); a.equal((await ipc('suggestion-approve', approval)).ok, true);
    a.equal(folders.folderPath(ipcStore.workspace().folders, ipcStore.get(suggestionDoc.id).folderId), 'IPC/Child'); a.equal(ipcStore.get(suggestionDoc.id).folderSuggestion, undefined); a.equal(ipcStore.get(suggestionDoc.id).markdown, 'Keep content');
    a.equal((await ipc('suggestion-approve', approval)).error, 'forbidden');
    meta.sender.emit('before-input-event', {}, { type: 'keyDown', key: 'Enter' }); a.equal((await ipc('suggestion-approve', approval)).ok, false); a.equal(ipcStore.workspace().folders.length, 2);
    const dismissDoc = await aiIPC('doc_create', { title: 'Dismiss me', markdown: '', suggest_folder: 'Dismissed' });
    a.equal((await ipc('suggestion-dismiss', { id: dismissDoc.id, suggestion: 'Dismissed' })).ok, true); a.equal(ipcStore.get(dismissDoc.id).folderSuggestion, undefined); a.ok(!ipcStore.workspace().folders.some(f => f.name === 'Dismissed'));
    const manualDoc = await aiIPC('doc_create', { title: 'Move me', markdown: '', suggest_folder: 'Manual' });
    a.equal((await ipc('move', { id: manualDoc.id, folderId: F.id })).ok, true); a.equal(ipcStore.get(manualDoc.id).folderSuggestion, undefined);
    const failure = await call('doc_create', { title: 'Write failure', markdown: '', suggest_folder: 'Rollback/Child' });
    const beforeFailure = s.workspace().folders;
    store.writePrivate = (file, value) => { if (file.endsWith(failure.id + '.json')) throw Error('Disk failed'); originalWrite(file, value); };
    try { a.throws(() => s.approveSuggestion(failure.id, 'Rollback/Child')); } finally { store.writePrivate = originalWrite; }
    a.deepEqual(s.workspace().folders, beforeFailure); a.equal(s.get(failure.id).folderSuggestion, 'Rollback/Child'); a.deepEqual(docs.create(P).workspace().folders, beforeFailure);
    const raceStore = docs.create({ incognito: true }), raceCall = tools.session({ profile: P, chatId, store: raceStore });
    const raceDoc = await raceCall('doc_create', { title: 'Cap changed', markdown: '', suggest_folder: 'Pending/Child' });
    for (let i = 0; i < 499; i++) raceStore.folderAdd({ name: 'Existing ' + i });
    a.throws(() => raceStore.approveSuggestion(raceDoc.id, 'Pending/Child')); a.equal(raceStore.workspace().folders.length, 499); a.equal(raceStore.get(raceDoc.id).folderId, null); a.equal(raceStore.get(raceDoc.id).folderSuggestion, 'Pending/Child');
    const keyboardDoc = await aiIPC('doc_create', { title: 'Keyboard approval', markdown: '', suggest_folder: 'Keyboard' });
    meta.sender.emit('before-input-event', {}, { type: 'keyDown', key: 'Enter' }); a.equal((await ipc('suggestion-approve', { id: keyboardDoc.id, suggestion: 'Keyboard' })).ok, true);
    // Main validates stale folder Undo, including moves that return to the expected parent.
    const ipcA = (await ipc('folder-create', { name: 'A' })).folder, ipcB = (await ipc('folder-create', { name: 'B' })).folder, ipcC = (await ipc('folder-create', { name: 'C' })).folder;
    const firstMove = await ipc('folder-update', { id: ipcA.id, parentId: ipcB.id });
    const undoMove = { id: ipcA.id, parentId: null, expectedPlacement: firstMove.folder.placementVersion };
    await ipc('folder-update', { id: ipcA.id, parentId: ipcC.id }); a.equal((await ipc('folder-update', undoMove)).message, 'Folder changed');
    await ipc('folder-update', { id: ipcA.id, parentId: ipcB.id }); a.equal((await ipc('folder-update', undoMove)).message, 'Folder changed');
    a.equal(ipcStore.workspace().folders.find(f => f.id === ipcA.id).parentId, ipcB.id);
    const currentPlacement = ipcStore.workspace().folders.find(f => f.id === ipcA.id).placementVersion;
    await ipc('folder-update', { id: ipcA.id, name: 'Renamed A', order: 0 });
    a.equal((await ipc('folder-update', { ...undoMove, expectedPlacement: currentPlacement })).ok, true);
    for (const expectedPlacement of [-1, null, '1']) a.equal((await ipc('folder-update', { ...undoMove, expectedPlacement })).ok, false);
    await require('./w10-notes-round2')();
    await require('./w10-notes-preload')();
    const commands = require('../command-list'); a.ok(commands.some(c => c.c === '/notes' && c.d === 'Notes')); a.ok(commands.some(c => c.c === '/meetings' && c.d === 'Meeting notes'));
    const shell = fs.readFileSync(require.resolve('../shell/shell'), 'utf8'), source = shell.slice(shell.indexOf("  '/notes':"), shell.indexOf("  '/screenshot ask':")); const routed = [];
    const handlersUI = vm.runInNewContext('({' + source + '})', { window: { epoch: { docs: { workspace: () => routed.push('workspace') } }, epochListen: { openNotes: () => routed.push('meetings') } } }); handlersUI['/notes'](); handlersUI['/meetings'](); a.deepEqual(routed, ['workspace', 'meetings']);
    let active; const W = { profile: { incognito: true }, tabs: { list: () => ({ tabs: [{ id: 7, url: 'epoch://docs/' + 'a'.repeat(16) }] }), activate: id => active = id } }; a.equal(docs.workspace(W).tabId, 7); a.equal(active, 7);
    const workspace = fs.readFileSync(require.resolve('../pages/docs-workspace'), 'utf8'); a.match(workspace, /document.getElementById\('docsPage'\)/); a.ok(!fs.readFileSync(require.resolve('../pages/chat.html'), 'utf8').includes('docs-workspace.js'));
    await require('./w10-notes-workspace')();
    console.log('w10 notes self-check ok · folders, limits, undo, persistence, private memory, AI filing, consent, IPC and commands');
  } finally { docs.of.drop('w10-ipc'); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
