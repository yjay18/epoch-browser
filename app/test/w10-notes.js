// Pure Node checks use throwaway directories and memory profiles only.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), { EventEmitter } = require('node:events');
const docs = require('../docs'), folders = require('../docs-folders'), tools = require('../docs-tools'), store = require('../store');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-w10-')), P = { id: 'w10', dir }, s = docs.create(P), chatId = 'a'.repeat(16);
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
    const deletion = s.remove(d.id); s.undo(deletion); a.equal(s.get(d.id).markdown, 'Newer evidence');
    const same = s.folderAdd({ name: 'Engines', parentId: root.id }); const collision = s.folderDelete(child.id); a.equal(s.workspace().folders.find(f => f.id === nested.id).name, 'Engines (2)'); s.undo(collision); a.equal(s.workspace().folders.find(f => f.id === nested.id).name, 'Engines'); a.ok(s.workspace().folders.some(f => f.id === same.id));
    let parentId = null; const deep = docs.create({ incognito: true });
    for (let i = 0; i < 8; i++) parentId = deep.folderAdd({ name: 'Level ' + i, parentId }).id;
    a.throws(() => deep.folderAdd({ name: 'Too deep', parentId }), /depth/);
    const extra = deep.folderAdd({ name: 'Extra' }); a.throws(() => deep.folderUpdate(extra.id, { parentId }), /depth/);
    a.equal(deep.ensureFolder('Level 0/Level 1'), deep.workspace().folders[1].id);
    a.throws(() => deep.ensureFolder('1/2/3/4/5/6/7/8/9')); a.throws(() => deep.ensureFolder('A//B')); a.throws(() => deep.ensureFolder('../A'));
    const cap = docs.create({ incognito: true }); for (let i = 0; i < 500; i++) cap.folderAdd({ name: 'Folder ' + i });
    a.throws(() => cap.folderAdd({ name: 'Overflow' })); a.throws(() => cap.ensureFolder('New/Child')); a.equal(cap.workspace().folders.length, 500);
    const full = docs.create({ incognito: true }), first = full.add({ title: 'First', markdown: '' }), deleted = full.remove(first.id); for (let i = 0; i < docs.MAX_DOCS; i++) full.add({ title: 'Doc ' + i, markdown: '' }); a.throws(() => full.undo(deleted), e => e.message === docs.FULL);
    const max = cap.ensureFolder('Folder 0'); a.ok(max); a.equal(cap.workspace().folders.length, 500);
    s.preferences({ collapsed: [root.id], sidebarHidden: true, width: 310, sort: 'manual' });
    const reloaded = docs.create(P); a.deepEqual(reloaded.workspace(), s.workspace()); a.equal(reloaded.get(d.id).folderId, child.id);
    for (const p of [{ width: 199 }, { width: 421 }, { width: 200.5 }, { autoSort: 1 }, { collapsed: ['bad'] }, { sort: 'bad' }, { sidebarHidden: null }, { arbitrary: true }]) a.throws(() => s.preferences(p));
    const old = { ...d }; delete old.folderId; delete old.order; fs.writeFileSync(path.join(dir, 'docs', old.id + '.json'), JSON.stringify(old));
    a.equal(docs.create(P).get(old.id).folderId, null); a.equal(docs.validate(old).order, 0);
    const originalWrite = store.writePrivate; let attempts = 0;
    store.writePrivate = () => { attempts++; throw Error('Disk failed'); };
    try { a.throws(() => s.folderAdd({ name: 'Unsaved' })); a.throws(() => s.preferences({ autoSort: false })); a.throws(() => s.move(d.id, null)); } finally { store.writePrivate = originalWrite; }
    a.equal(attempts, 3); a.ok(!s.workspace().folders.some(f => f.name === 'Unsaved')); a.equal(s.workspace().preferences.autoSort, true); a.equal(s.get(d.id).folderId, child.id);
    const events = []; s.onChange((id, p) => events.push({ id, ...p })); const calls = [], consent = { ask: async (...args) => { calls.push(args); return true; } }, call = tools.session({ profile: P, chatId, store: s, consent });
    const made = await call('doc_create', { title: 'AI report', markdown: 'Research', folder: 'Research/Browsers' }); a.equal(folders.folderPath(s.workspace().folders, s.get(made.id).folderId), 'Research/Browsers'); a.equal(calls.length, 0); a.ok(events.some(e => e.id === made.id && e.folder === 'Research/Browsers' && e.previous === null));
    const listed = await call('doc_list', {}), inventory = JSON.parse(listed.slice(listed.indexOf('\n') + 1)); a.equal(inventory.autoSort, true); a.ok(inventory.folders.some(f => f.path === 'Research/Browsers')); a.ok(inventory.folders.every(f => Object.keys(f).join(',') === 'name,path')); a.ok(inventory.docs.every(d => !Object.hasOwn(d, 'markdown')));
    s.preferences({ autoSort: false }); const off = await call('doc_create', { title: 'One off', markdown: '', folder: '../ignored/unsafe' }); a.equal(s.get(off.id).folderId, null); a.ok(!s.workspace().folders.some(f => f.name === 'ignored'));
    const plain = await call('doc_create', { title: 'Plain', markdown: '' }); a.equal(s.get(plain.id).folderId, null);
    s.preferences({ autoSort: true }); const fallback = await call('doc_create', { title: 'Fallback', markdown: '' }); a.equal(s.get(fallback.id).folderId, root.id);
    await a.rejects(call('doc_create', { title: 'Bad', markdown: '', folder: 'A//B' }));
    await call('doc_move', { id: made.id, folder: 'Projects/Dot' }); a.equal(calls.length, 0); a.equal(folders.folderPath(s.workspace().folders, s.get(made.id).folderId), 'Projects/Dot');
    await call('doc_move', { id: d.id, folder: '' }); a.equal(calls.length, 1); a.equal(calls[0][0], 'doc_edit'); a.equal(s.get(d.id).folderId, null);
    const other = tools.session({ profile: P, chatId: 'b'.repeat(16), store: s }); await a.rejects(other('doc_move', { id: made.id, folder: 'No permission' }), /declined/); a.ok(!s.workspace().folders.some(f => f.name === 'No permission'));
    s.lock(made.id, 'owner', true); await a.rejects(call('doc_move', { id: made.id, folder: 'Locked' }), /owner is editing/); a.ok(!s.workspace().folders.some(f => f.name === 'Locked')); s.release('owner');
    let settle; const pending = tools.session({ profile: P, chatId, store: s, consent: { ask: () => new Promise(r => settle = r) } })('doc_move', { id: d.id, folder: 'After wait' }); s.lock(d.id, 'owner', true); settle(true); await a.rejects(pending, /owner is editing/); s.release('owner');
    let reads = 0, writes = 0; const read = store.readJson, write = store.writePrivate, exists = fs.existsSync;
    store.readJson = () => { reads++; throw Error('Private read'); }; store.writePrivate = () => { writes++; throw Error('Private write'); }; fs.existsSync = () => { reads++; throw Error('Private stat'); };
    try { const privateStore = docs.create({ incognito: true, dir: '/unusable' }), f = privateStore.folderAdd({ name: 'Private' }); privateStore.preferences({ autoSort: false }); const doc = privateStore.add({ title: 'Private', markdown: '', folderId: f.id }); privateStore.move(doc.id, null); privateStore.folderDelete(f.id); a.equal(reads, 0); a.equal(writes, 0); } finally { store.readJson = read; store.writePrivate = write; fs.existsSync = exists; }
    const handlers = new Map(); docs.register({ handle: (name, fn, from) => handlers.set(name, { fn, from }), windows: () => [] });
    const meta = { profile: { id: 'w10-ipc', incognito: true }, sender: new EventEmitter() };
    for (const name of ['workspace', 'preferences', 'folder-create', 'folder-update', 'folder-delete', 'move', 'undo', 'meetings']) { const h = handlers.get('docs:' + name); a.deepEqual(h.from, ['docs']); a.equal((await h.fn({ extra: true }, meta)).ok, false); }
    const ipc = (name, p) => handlers.get('docs:' + name).fn(p, meta); a.equal((await ipc('workspace', {})).canMeetings, false);
    a.equal((await ipc('folder-create', { name: ['bad'] })).ok, false); a.equal((await ipc('preferences', { width: null })).ok, false); a.equal((await ipc('move', { id: d.id, folderId: null })).ok, false);
    const F = (await ipc('folder-create', { name: 'IPC' })).folder, D = (await ipc('create', { title: 'Owner', markdown: '', folderId: F.id })).doc; a.equal(D.folderId, F.id);
    const removed = await ipc('folder-delete', { id: F.id }); a.ok(removed.undo); a.equal((await ipc('get', { id: D.id })).doc.folderId, null); a.equal((await ipc('undo', { token: removed.undo })).ok, true);
    const commands = require('../command-list'); a.ok(commands.some(c => c.c === '/notes' && c.d === 'Notes')); a.ok(commands.some(c => c.c === '/meetings' && c.d === 'Meeting notes'));
    const shell = fs.readFileSync(require.resolve('../shell/shell'), 'utf8'), source = shell.slice(shell.indexOf("  '/notes':"), shell.indexOf("  '/screenshot ask':")); const routed = [];
    const handlersUI = vm.runInNewContext('({' + source + '})', { window: { dot: { docs: { workspace: () => routed.push('workspace') } }, dotListen: { openNotes: () => routed.push('meetings') } } }); handlersUI['/notes'](); handlersUI['/meetings'](); a.deepEqual(routed, ['workspace', 'meetings']);
    let active; const W = { profile: { incognito: true }, tabs: { list: () => ({ tabs: [{ id: 7, url: 'dot://docs/' + 'a'.repeat(16) }] }), activate: id => active = id } }; a.equal(docs.workspace(W).tabId, 7); a.equal(active, 7);
    const workspace = fs.readFileSync(require.resolve('../pages/docs-workspace'), 'utf8'); a.match(workspace, /document.getElementById\('docsPage'\)/); a.ok(!fs.readFileSync(require.resolve('../pages/chat.html'), 'utf8').includes('docs-workspace.js'));
    await require('./w10-notes-workspace')();
    console.log('w10 notes self-check ok · folders, limits, undo, persistence, private memory, AI filing, consent, IPC and commands');
  } finally { docs.of.drop('w10-ipc'); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
