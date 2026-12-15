// Notes organisation, derived syntax, recovery and authority checks use disposable profiles only.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const docs = require('../docs'), syntax = require('../pages/notes-syntax'), tools = require('../docs-tools'), disk = require('../store');
async function workspaceRegression(panel) {
  const { document, window } = require('./docs-dom-fixture')();
  let root;
  const create = document.createElement;
  document.createElement = tag => {
    const n = create(tag); n.value = ''; n.style.setProperty = () => {};
    n.dispatchEvent = e => n['on' + e.type]?.(e); n.click = () => { n.onclick?.({ currentTarget: n, preventDefault() {} }); };
    const classes = n.classList;
    classes.remove = c => { n.className = n.className.split(' ').filter(x => x !== c).join(' '); };
    classes.toggle = (c, on) => { classes.remove(c); if (on) classes.add(c); };
    Object.defineProperty(n, 'classList', { value: classes });
    Object.defineProperty(n, 'isConnected', { get: () => root.contains(n) });
    return n;
  };
  root = document.createElement('main'); root.className = panel ? 'docs-page notes-panel' : 'docs-page';
  document.getElementById = id => id === 'docsPage' ? root : null;
  document.querySelector = s => s === '#docsPage' ? root : s.startsWith('.notes-tree ') ? root.querySelector('.notes-tree').querySelector(s.slice(12)) : root.querySelector(s);
  document.querySelectorAll = s => root.querySelectorAll(s);
  window.addEventListener = window.removeEventListener = () => {};
  window.EpochNotesSyntax = syntax;
  window.EpochChatMarkdown = { render: (md, options) => require('../pages/chat-markdown').render(md, { ...options, document }) };
  const store = docs.create({ incognito: true });
  try {
    const note = store.add({ title: 'Selection fixture', markdown: '#tag [[Target]]' });
    const ok = fn => async (...args) => ({ ok: true, ...fn(...args) });
    let delayId, release, organising; const exports = [];
    const loading = new Promise(resolve => { release = resolve; });
    window.epochDocs = { export: async p => { exports.push(p); return { ok: true }; }, pin: ok((id, pinned) => ({ doc: store.pin(id, pinned) })), templateSave: ok(id => ({ template: store.templates.add(store.get(id).title, store.get(id).markdown) })), list: ok(() => ({ docs: store.list() })), workspace: ok(() => store.workspace()), tags: ok(() => ({ tags: store.tags() })), linkedFrom: ok(id => ({ docs: store.linkedFrom(id) })), get: async id => { if (id === delayId) await loading; return { ok: true, doc: store.get(id), canSave: !panel }; }, create: ok(p => { const doc = store.add(p); delayId = doc.id; return { doc }; }), lock: async () => {}, onChange: fn => store.onChange((id, event) => fn({ id, ...event })), onSuggestionResult() {} };
    const location = { href: 'file:///test/docs.html' }, history = { replaceState: (_s, _t, url) => { location.href = url; } };
    const context = vm.createContext({ window, document, location, history, URL, Event: class { constructor(type) { this.type = type; } }, structuredClone, innerWidth: 1000, innerHeight: 800, setTimeout: () => 1, clearTimeout() {} });
    for (const file of ['notes-organise', 'docs-block-editor', 'docs', 'docs-workspace']) {
      await vm.runInContext(fs.readFileSync(require.resolve('../pages/' + file), 'utf8'), context);
      if (file === 'notes-organise') { const editor = window.EpochNotesOrganise.editor; window.EpochNotesOrganise.editor = options => (organising = editor(options)); }
    }
    const tick = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
    root.querySelectorAll('.notes-tree-row').find(n => n.dataset.id === note.id).onclick();
    a.equal(await window.EpochDocs.leave(), true);
    a.equal(new URL(location.href).searchParams.get('id'), note.id, 'production workspace selects the clicked note');
    a.equal(root.querySelector('.doc-title').value, note.title);
    a.ok(window.docsEditor);
    window.EpochDocs.resume();
    const moreButtons = root.querySelector('.docs-actions').children.filter(n => n.textContent === 'More');
    a.equal(moreButtons.length, 1, 'editor tools and organisation share one More button');
    const more = moreButtons[0], menu = root.querySelector('.doc-more-menu');
    more.getBoundingClientRect = () => ({ left: 20, bottom: 40 }); menu.offsetWidth = 160; menu.offsetHeight = 120;
    menu.showPopover = menu.hidePopover = () => {};
    more.onclick(); a.deepEqual(Array.from(menu.children, n => n.textContent), ['Focus mode', 'Pin', 'Save as template', ...(!panel ? ['Export as PDF', 'Export as Markdown'] : [])]);
    menu.firstChild.onclick(); a.ok(root.classList.contains('notes-focus')); a.equal(document.activeElement, root.querySelector('.doc-editor'));
    more.onclick(); menu.firstChild.onclick(); a.equal(root.classList.contains('notes-focus'), false);
    more.onclick(); await menu.children[1].onclick(); await tick(); a.equal(store.get(note.id).pinned, true);
    more.onclick(); a.equal(menu.children[1].textContent, 'Unpin'); await menu.children[2].onclick(); a.ok(store.templates.list().some(t => !t.builtin && t.title === note.title));
    if (!panel) { more.onclick(); await menu.children[3].onclick(); a.deepEqual(structuredClone(exports[0]), { id: note.id, title: note.title, markdown: note.markdown, format: 'pdf', folder: false }); }
    document.documentElement = { dataset: { epochTheme: 'dot-light' } };
    document.activeElement = null;
    const { renderer, releasePanel, selectPanelNote } = require('./notes-harness'), wc = { isDestroyed: () => false, executeJavaScript: async code => vm.runInContext(code, context) };
    const run = renderer(wc);
    a.equal(await run('false'), false); a.equal(await run('1; 2'), 2);
    await a.rejects(run("throw Error('Renderer fixture failure')"), /Renderer fixture failure/);
    if (panel) {
      await releasePanel(wc); a.equal(root.inert, false); a.equal(window.docsEditor, null, 'cleanup leaves a reusable tree');
      await selectPanelNote(wc, note.id, async (label, fn) => { await tick(); a.ok(await fn(), label); });
      a.equal(new URL(location.href).searchParams.get('id'), note.id, 'a later suite can select a note after cleanup');
      a.equal(root.querySelector('.doc-title').value, note.title);
    }
    store.add({ title: 'Target', markdown: '' }); const target = store.add({ title: 'TARGET', markdown: '' }); store.update(target.id, { markdown: 'Newest' }); await tick();
    await organising.link('target'); await tick();
    a.equal(new URL(location.href).searchParams.get('id'), target.id, 'production link navigation uses the duplicate-title winner');
    // Native .click() returns before its async handler finishes opening a newly created note.
    await organising.link('Missing');
    const creating = root.querySelector('.notes-organise-body').firstChild.onclick(); await tick();
    a.ok(store.list().some(d => d.id === delayId), 'created metadata is visible while the editor is loading');
    a.equal(new URL(location.href).searchParams.get('id'), target.id, 'metadata is not a selection readiness signal');
    root.querySelectorAll('.notes-tree-row').find(n => n.dataset.id === note.id).onclick(); await tick();
    release(); await creating;
    a.equal(new URL(location.href).searchParams.get('id'), delayId, 'an early tree click is ignored during the in-flight switch');
    root.querySelectorAll('.notes-tree-row').find(n => n.dataset.id === note.id).onclick(); await tick();
    a.equal(new URL(location.href).searchParams.get('id'), note.id, 'tree selection works after creation navigation settles');
    await window.docsEditor.dispose();
  } finally { store.dispose(); }
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w16-b-')), instances = [], make = p => { const s = docs.create(p); instances.push(s); return s; };
  try {
    await workspaceRegression(false); await workspaceRegression(true);
    const P = { id: 'w16-b', dir }, s = make(P), f = s.folderAdd({ name: 'Projects' });
    const d = s.add({ title: 'Plan', markdown: '# Heading #work\n\n#Project/a_2 #work #2026', folderId: f.id });
    const file = path.join(dir, 'docs', d.id + '.json'), legacy = JSON.parse(fs.readFileSync(file)); delete legacy.pinned; fs.writeFileSync(file, JSON.stringify(legacy));
    a.equal(make(P).get(d.id).pinned, false); a.equal(s.pin(d.id, true).pinned, true); a.equal(make(P).get(d.id).pinned, true); a.throws(() => s.pin(d.id, 1));
    a.deepEqual(s.tags(), [{ tag: '2026', count: 1 }, { tag: 'project/a_2', count: 1 }, { tag: 'work', count: 1 }]); a.equal(s.list('#PROJECT/a_2')[0].id, d.id);
    const raw = '# Heading #yes\n`#code [[No]]` [#label [[No]]](https://site.test/#url) ![#image](x) [#ref][id]\nhttps://x.test/#url www.x.test/#no <https://x/#no> epoch://docs/#no\n\\#escaped ##no\n    #indented [[No]]\n~~~js\n#fenced [[No]]\n~~~\n[[Plan]] [[pLaN]] #one-two/a_b #café\n[id]: https://x/#no';
    const tokens = syntax.scan(raw); a.deepEqual(tokens.filter(t => t.type === 'tag').map(t => t.value), ['yes', 'one-two/a_b', 'café']); a.deepEqual(tokens.filter(t => t.type === 'link').map(t => t.value), ['Plan', 'pLaN']);
    a.deepEqual(syntax.scan('`multi\n#hidden`\n> ```js\n> #hidden\n> ```\n#visible').filter(t => t.type === 'tag').map(t => t.value), ['visible']);
    a.deepEqual(syntax.scan('mailto:#hidden data:text/plain,#hidden #𐐀tag').filter(t => t.type === 'tag').map(t => t.value), ['𐐀tag'.toLowerCase()]);
    a.equal(syntax.scan('a.'.repeat(100000) + ' #last').at(-1).value, 'last');
    a.deepEqual(syntax.scan('[#bracket] [#linked](https://x.test)').filter(t => t.type === 'tag').map(t => t.value), ['bracket']);
    // Review P1: list-contained code never enters the derived index or a rename batch.
    const codeStore = make({ incognito: true }), codeTarget = codeStore.add({ title: 'Plan', markdown: '' });
    for (const fence of ['~~~', '```']) for (const [opening, indent] of [['- ', '  '], ['+ ', '  '], ['* ', '  '], ['12. ', '    '], ['- - ', '    '], ['> - ', '>   '], ['- Parent\n  1. ', '     ']]) {
      const code = opening + fence + 'js\r\n' + indent + '[[Plan]] #hidden\r\n' + indent + fence + '\r\n';
      const markdown = code + '[[Plan]] #visible', tokens = syntax.scan(markdown);
      a.deepEqual(tokens.map(t => t.value), ['Plan', 'visible'], opening + fence);
      a.equal(tokens[0].start, code.length, 'offsets remain in the original CRLF source');
      a.equal(syntax.rename(markdown, 'Plan', 'Other'), code + '[[Other]] #visible');
      const sample = codeStore.add({ title: 'Code sample', markdown: code });
      a.equal(codeStore.linkedFrom(codeTarget.id).length, 0);
      codeStore.update(codeTarget.id, { title: 'Other' });
      a.equal(codeStore.get(sample.id).markdown, code); a.equal(codeStore.get(sample.id).revisions.length, 0);
      codeStore.update(codeTarget.id, { title: 'Plan' });
    }
    a.deepEqual(codeStore.tags(), []);
    a.deepEqual(syntax.scan('- ~~~\n  [[Plan]] #hidden\n\n  still code\n[[Plan]] #outside').map(t => t.value), ['Plan', 'outside'], 'dedenting ends an unclosed list fence');
    // Review P2: navigation, backlinks and rename use the same duplicate-title winner.
    const duplicates = make({ incognito: true }), first = duplicates.add({ title: 'Plan', markdown: '' }), second = duplicates.add({ title: 'pLaN', markdown: '' });
    duplicates.update(second.id, { markdown: 'Newest' });
    const duplicateRef = duplicates.add({ title: 'Reference', markdown: '[[PLAN]] `[[Plan]]`' });
    a.equal(syntax.resolveTitle(duplicates.list(), 'Plan').id, second.id);
    a.deepEqual(duplicates.linkedFrom(first.id), []); a.equal(duplicates.linkedFrom(second.id)[0].id, duplicateRef.id);
    duplicates.lock(duplicateRef.id, 'other surface', true);
    duplicates.update(first.id, { title: 'Other' }, 'ai');
    a.equal(duplicates.get(duplicateRef.id).markdown, duplicateRef.markdown); a.equal(duplicates.get(duplicateRef.id).revisions.length, 0);
    a.equal(syntax.resolveTitle(duplicates.list(), 'Plan').id, second.id);
    duplicates.release('other surface'); duplicates.update(second.id, { title: 'Current' });
    a.equal(duplicates.get(duplicateRef.id).markdown, '[[Current]] `[[Plan]]`'); a.equal(duplicates.get(duplicateRef.id).revisions.at(-1).markdown, duplicateRef.markdown);
    const ties = [{ id: 'first', title: 'Tie', updatedAt: 1 }, { id: 'second', title: 'tie', updatedAt: 1 }];
    a.equal(syntax.resolveTitle(ties, 'TIE').id, 'first'); a.equal(syntax.resolveTitle([{ ...ties[0], deletedAt: 2 }, ties[1]], 'Tie').id, 'second');
    const ref = s.add({ title: 'References', markdown: raw }), revision = s.get(ref.id);
    a.equal(s.linkedFrom(d.id)[0].id, ref.id);
    s.lock(ref.id, 'other surface', true); a.throws(() => s.update(d.id, { title: 'Next' }), /editing/); a.equal(s.get(d.id).title, 'Plan'); s.release('other surface');
    const renamed = s.update(d.id, { title: 'Next' }); a.equal(renamed.title, 'Next'); a.equal(s.get(ref.id).revisions.at(-1).markdown, revision.markdown); a.ok(s.get(ref.id).markdown.includes('[[Next]] [[Next]]')); a.ok(s.get(ref.id).markdown.includes('`#code [[No]]`'));
    s.update(d.id, { title: 'NEXT' }); a.ok(s.get(ref.id).markdown.includes('[[NEXT]]'));
    const beforeRename = s.get(d.id), beforeRef = s.get(ref.id), originalWrite = disk.writePrivate; let writes = 0;
    disk.writePrivate = (...args) => { if (++writes === 2) throw Error('Synthetic write failure'); return originalWrite(...args); };
    try { a.throws(() => s.update(d.id, { title: 'Failed rename' })); a.deepEqual(s.get(d.id), beforeRename); a.deepEqual(s.get(ref.id), beforeRef); } finally { disk.writePrivate = originalWrite; }
    const token = s.remove(d.id); a.equal(s.has(d.id), false); a.throws(() => s.get(d.id), /not found/); a.equal(s.list('#work').length, 0); a.equal(s.tags().some(t => t.tag === 'work'), false); a.equal(s.trash()[0].id, d.id); a.equal(make(P).has(d.id), false);
    const call = tools.session({ profile: P, store: s, notesGrant: 'notes-workspace' }); for (const name of ['doc_read', 'doc_update', 'doc_move']) await a.rejects(call(name, { id: d.id, ...(name === 'doc_update' ? { append: 'No' } : name === 'doc_move' ? { folder: '' } : {}) }), /not found/);
    const listed = await call('doc_list', {}); a.ok(!listed.includes('one-two/a_b')); a.ok(!(await call('doc_list', { query: '#yes' })).includes(ref.id)); a.ok(!listed.includes('"id":"' + d.id + '"'));
    s.folderDelete(f.id); s.undo(token); a.equal(s.get(d.id).folderId, null); a.equal(s.get(d.id).pinned, true);
    const chat = { profile: P, dockOpen: true }, sender = { isDestroyed: () => false }; chat.dock = { webContents: sender }; chat.tabs = { list: () => ({ activeId: 1, tabs: [{ id: 1, internal: 'docs' }] }), wcOf: () => ({ isDestroyed: () => false, getURL: () => require('node:url').pathToFileURL(path.resolve(__dirname, '../pages/docs.html')).href + '?id=' + d.id }) };
    const registered = docs.of(P), contextDoc = registered.add({ title: 'Deleted context', markdown: 'Hidden' }); registered.remove(contextDoc.id); chat.tabs.wcOf = () => ({ isDestroyed: () => false, getURL: () => require('node:url').pathToFileURL(path.resolve(__dirname, '../pages/docs.html')).href + '?id=' + contextDoc.id }); a.equal(tools.atSend(P, chat, sender).doc, null);
    a.deepEqual(s.templates.list().map(t => t.id), ['meeting', 'checklist']); a.ok(!s.templates.fill('meeting').markdown.includes('{{date}}'));
    const t = s.templates.add('Own', 'Day {{date}} at {{time}} {{other}}'); a.ok(make(P).templates.list().some(r => r.id === t.id)); s.templates.rename(t.id, 'Renamed'); a.equal(s.templates.list().find(r => r.id === t.id).title, 'Renamed'); const fill = s.templates.fill(t.id, new Date(2026, 10, 6, 9, 5)); a.ok(!/\{\{(?:date|time)\}\}/.test(fill.markdown)); a.ok(fill.markdown.includes('{{other}}')); a.throws(() => s.templates.rename('meeting', 'No')); a.throws(() => s.templates.remove('checklist')); a.throws(() => s.templates.add('', 'x')); a.throws(() => s.templates.add('Bad', '\0')); s.templates.remove(t.id);
    let cleanups = 0; const off = docs.onHardDelete((profile, record) => { a.equal(profile, P); a.ok(record.deletedAt !== undefined); cleanups++; }); s.remove(d.id); s.hardDelete(d.id); off(); a.equal(cleanups, 1); a.equal(fs.existsSync(file), false); a.throws(() => s.hardDelete(ref.id));
    const expired = s.add({ title: 'Expired', markdown: '' }); s.remove(expired.id); const expiredPath = path.join(dir, 'docs', expired.id + '.json'), record = JSON.parse(fs.readFileSync(expiredPath)); record.deletedAt = Date.now() - docs.TRASH_AGE; fs.writeFileSync(expiredPath, JSON.stringify(record)); a.equal(make(P).trash().some(r => r.id === expired.id), false); a.equal(fs.existsSync(expiredPath), false);
    const cleanupFailure = s.add({ title: 'Cleanup retry', markdown: '' }); s.remove(cleanupFailure.id); const refuseCleanup = docs.onHardDelete(() => { throw Error('Synthetic cleanup failure'); });
    a.throws(() => s.hardDelete(cleanupFailure.id), /cleanup failure/); a.ok(s.trash().some(d => d.id === cleanupFailure.id)); a.ok(fs.existsSync(path.join(dir, 'docs', cleanupFailure.id + '.json'))); refuseCleanup(); s.hardDelete(cleanupFailure.id);
    const slow = s.add({ title: 'Slow purge', markdown: '' }); s.remove(slow.id); s.purgeTrash(Date.now() + docs.TRASH_AGE + 1); a.equal(s.trash().length, 0);
    for (const field of [{ pinned: 'yes' }, { deletedAt: -1 }, { deletedAt: '1' }]) a.throws(() => docs.validate({ ...s.get(ref.id), ...field }));
    const privateDir = path.join(dir, 'never-created'), privateStore = make({ incognito: true, dir: privateDir }); privateStore.templates.add('Private', 'Local'); const privateDoc = privateStore.add({ title: 'Private', markdown: '#private' }); privateStore.pin(privateDoc.id, true); privateStore.remove(privateDoc.id); a.equal(fs.existsSync(privateDir), false);
    const nativeInterval = global.setInterval, nativeClear = global.clearInterval, nativeNow = Date.now; let tick;
    try {
      global.setInterval = (fn, ms) => { a.equal(ms, 60 * 60 * 1000); tick = fn; return { unref() {} }; }; global.clearInterval = () => {};
      const timed = make({ incognito: true }), timedDoc = timed.add({ title: 'Timer', markdown: '' }); timed.remove(timedDoc.id); const future = Date.now() + docs.TRASH_AGE + 1; Date.now = () => future; tick(); a.equal(timed.trash().length, 0); timed.dispose();
    } finally { global.setInterval = nativeInterval; global.clearInterval = nativeClear; Date.now = nativeNow; }
    const templateBudget = make({ incognito: true }), multilingual = '界'.repeat(Math.floor(docs.MAX_MARKDOWN / 3)); for (let i = 0; i < 19; i++) templateBudget.templates.add('Budget ' + i, multilingual); a.throws(() => templateBudget.templates.add('Overflow', multilingual), /storage is full/); a.equal(templateBudget.templates.list().filter(t => !t.builtin).length, 19);
    const handlers = new Map(); docs.register({ handle: (name, fn, from) => handlers.set(name, { fn, from }), windows: () => [] }); const profile = { id: 'w16-b-ipc', incognito: true }, meta = { profile, sender: new (require('node:events').EventEmitter)() };
    const invoke = (name, p) => handlers.get('docs:' + name).fn(p, meta), ipcDoc = (await invoke('create', { title: 'IPC', markdown: '#tag' })).doc;
    for (const name of ['pin', 'tags', 'trash', 'trash-restore', 'hard-delete', 'empty-trash', 'templates', 'template-save', 'template-rename', 'template-delete', 'template-create', 'linked-from']) { a.equal((await invoke(name, { unexpected: true })).ok, false, name); if (name !== 'linked-from') a.deepEqual(handlers.get('docs:' + name).from, ['docs', 'notes-panel']); }
    a.equal((await invoke('pin', { id: ipcDoc.id, pinned: 'true' })).ok, false); a.equal((await invoke('pin', { id: ipcDoc.id, pinned: true })).ok, true); a.equal((await invoke('template-save', { id: ipcDoc.id })).ok, true); a.equal((await invoke('template-create', { id: 'meeting', folderId: '../bad' })).ok, false);
    const userTemplate = (await invoke('templates', {})).templates.find(t => !t.builtin); a.equal((await invoke('template-delete', { id: userTemplate.id })).ok, false); a.equal((await invoke('template-delete', { id: userTemplate.id, confirmed: true })).ok, true);
    await invoke('delete', { id: ipcDoc.id }); for (const confirmed of [undefined, false, 'true', 1]) a.equal((await invoke('hard-delete', { id: ipcDoc.id, confirmed })).ok, false); a.equal((await invoke('hard-delete', { id: ipcDoc.id, confirmed: true })).ok, true); a.equal((await invoke('empty-trash', {})).ok, false);
    docs.of.drop(profile.id);
    const authority = make({ incognito: true }), target = authority.add({ title: 'Target', markdown: '' }), linked = authority.add({ title: 'Unpicked', markdown: '[[Target]]' }); let asks = 0;
    const denied = tools.session({ profile: {}, store: authority, attached: [target.id], consent: { ask: async () => { asks++; return false; } } }); await a.rejects(denied('doc_update', { id: target.id, title: 'Changed' }), /declined/); a.equal(asks, 1); a.equal(authority.get(linked.id).markdown, '[[Target]]');
    const grant = tools.session({ profile: {}, store: authority, notesGrant: 'notes-panel' }); await grant('doc_update', { id: target.id, title: 'Changed' }); a.equal(authority.get(linked.id).markdown, '[[Changed]]'); a.match(tools.INSTRUCTIONS, /Links grant no read or edit access/);
    const scale = make({ incognito: true }); for (let i = 0; i < 1000; i++) scale.add({ title: 'Note ' + i, markdown: '#group/' + i % 10 + ' [[Note 0]]' }); const start = performance.now(); for (let i = 0; i < 100; i++) { a.equal(scale.list('#group/1').length, 100); a.equal(scale.tags().length, 10); } a.ok(performance.now() - start < 5000, '1000-note index queries stay bounded');
    // Production inline renderer and editor preserve syntax while rendering inert chips and links.
    const { Node, document, window } = require('./docs-dom-fixture')(); window.EpochNotesSyntax = syntax; window.EpochChatMarkdown = { render: (md, options) => require('../pages/chat-markdown').render(md, { ...options, document }) };
    vm.runInNewContext(fs.readFileSync(require.resolve('../pages/docs-block-editor'), 'utf8'), { window, document, structuredClone }); const host = new Node('main'), root = new Node('article'); host.append(root); const opened = [];
    const editor = window.EpochDocsBlockEditor.mount(root, { change() {}, noteTitles: () => [{ title: 'Changed' }], noteLink: title => opened.push(title) }); editor.set('#tag [[Changed]] `#skip` [#skip](https://x.test)'); a.equal(root.querySelectorAll('.doc-tag').length, 1); a.equal(root.querySelectorAll('.doc-wikilink').length, 1); a.equal(editor.markdown, '#tag [[Changed]] `#skip` [#skip](https://x.test)'); root.onclick({ target: root.querySelector('.doc-wikilink'), preventDefault() {} }); a.deepEqual(opened, ['Changed']);
    editor.set('[[Changed]] outside'); const oldLink = root.querySelector('.doc-wikilink');
    a.deepEqual(oldLink.querySelectorAll('.doc-wiki-delimiter').map(n => n.textContent), ['[[', ']]']); a.equal(oldLink.childNodes[1].textContent, 'Changed');
    editor.restore({ block: 0, offset: 5 }); a.equal(oldLink.dataset.editing, 'true', 'caret inside reveals delimiters'); a.equal(editor.markdown, '[[Changed]] outside');
    editor.restore({ block: 0, offset: 14 }); a.equal(oldLink.dataset.editing, 'false', 'caret outside hides delimiters');
    editor.restore({ block: 0, offset: 5 }); root.onblur(); a.equal(oldLink.dataset.editing, 'false', 'blur hides delimiters');
    oldLink.childNodes[1].textContent = 'Other'; window.getSelection().setBaseAndExtent(oldLink.childNodes[1], 5, oldLink.childNodes[1], 5); root.oninput(); a.equal(root.querySelector('.doc-wikilink').dataset.noteTitle, 'Other'); a.equal(editor.markdown, '[[Other]] outside');
    editor.set('#tag'); const chip = root.querySelector('.doc-tag'); chip.firstChild.textContent = 'plain'; window.getSelection().setBaseAndExtent(chip.firstChild, 5, chip.firstChild, 5); root.oninput(); a.equal(root.querySelector('.doc-tag'), null); a.equal(editor.markdown, 'plain');
    const combined = '  ## Keep heading ##\r\n\r\nAn _untouched_ #target [[target]] `target` ==target==.\r\n';
    editor.set(combined); a.ok(root.querySelector('mark')); a.ok(root.querySelector('.doc-wikilink'));
    const editorTools = require('../pages/docs-editor-tools'); editor.replaceMatches(editorTools.find(editor.entries(), 'target'), 'next');
    a.equal(editor.markdown, combined.replaceAll('target', 'next'), 'find replacements preserve note syntax, marks and original Markdown bytes together');
    a.equal(root.querySelector('.doc-wikilink').dataset.noteTitle, 'next'); a.equal(root.querySelector('.doc-tag').textContent, '#next'); a.equal(root.querySelector('mark').textContent, 'next');
    editor.set(''); editor.restore({ block: 0, offset: 0 }); const p = root.firstChild; p.textContent = '[['; window.getSelection().setBaseAndExtent(p.firstChild, 2, p.firstChild, 2); root.oninput(); a.equal(host.querySelector('.doc-slash').hidden, false); root.onkeydown({ key: 'Enter', target: root, preventDefault() {}, stopPropagation() {} }); a.equal(editor.markdown, '[[Changed]]'); editor.dispose();
    console.log('w16 notes B: pins, syntax, tags, links, rename revisions/consent/rollback, Trash, templates, migration, IPC, private storage and 1000-note queries passed');
  } finally { docs.of.drop('w16-b'); for (const s of instances) s.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
