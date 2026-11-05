// Exercise the workspace's production handlers without starting Electron.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
module.exports = async (panel = false) => {
  let document; const closeEvents = [];
  class Node {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.dataset = {}; this.props = {}; this.value = ''; this.className = ''; this.hidden = false; this.style = { setProperty: (k, v) => this.props[k] = v, getPropertyValue: k => this.props[k] }; this.classList = { add: name => { this.className += ' ' + name; }, remove: name => { this.className = this.className.split(' ').filter(x => x !== name).join(' '); }, toggle: (name, on) => { this.classList.remove(name); if (on) this.classList.add(name); }, contains: name => this.className.split(' ').includes(name) }; }
    append(...nodes) { for (const n of nodes) { n.remove(); n.parent = this; this.children.push(n); } }
    replaceChildren(...nodes) { for (const n of this.children) n.parent = null; this.children = []; this.append(...nodes); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); this.parent = null; }
    get isConnected() { return this === root || !!this.parent?.isConnected; }
    get firstChild() { return this.children[0]; }
    get textContent() { return this.text || this.children.map(n => n.textContent).join(''); } set textContent(text) { this.text = text; this.children = []; }
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? null; }
    contains(n) { return n === this || this.children.some(c => c.contains(n)); }
    focus() { document.activeElement = this; this.onfocus?.(); } select() {} addEventListener() {}
    matches(selector) { return selector === ':focus-within' ? this.contains(document.activeElement) : selector.startsWith('.') && this.classList.contains(selector.slice(1)); }
    querySelector(selector) { return all(this).find(n => n !== this && n.matches(selector)) || null; }
    getBoundingClientRect() { return { left: 12, bottom: 45 }; }
    showModal() { this.open = true; } close() { if (this.open) { this.open = false; closeEvents.push(() => this.onclose?.()); } } showPopover() { this.open = true; } hidePopover() { this.open = false; }
  }
  const all = n => [n, ...n.children.flatMap(all)], root = new Node('main'); root.id = 'docsPage'; if (panel) root.className = 'docs-page notes-panel';
  document = { activeElement: null, title: 'Notes', createElement: tag => new Node(tag), getElementById: id => id === 'docsPage' ? root : null, querySelector: selector => root.querySelector(selector.split(' ').at(-1)) };
  const store = require('../docs').create({ incognito: true }), folder = store.folderAdd({ name: '<Research>' }), doc = store.add({ title: 'Selected', markdown: 'Saved', folderId: folder.id }), unsorted = store.add({ title: 'Unsorted doc', markdown: '' });
  let changed, suggestionResult, openedTab, allowSave = true, disposed = 0, mode = false, loaded;
  const ok = fn => async (...args) => { try { return { ok: true, ...fn(...args) }; } catch (e) { return { ok: false, message: e.message }; } };
  const api = { open: async id => openedTab = id, list: ok(() => ({ docs: store.list() })), workspace: ok(() => store.workspace()), preferences: ok(p => store.preferences(p)), folderCreate: ok(p => ({ folder: store.folderAdd(p) })), folderUpdate: ok(p => { const { id, expectedPlacement, ...fields } = p; return { folder: store.folderUpdate(id, fields, expectedPlacement) }; }), folderDelete: ok(id => ({ undo: store.folderDelete(id) })), create: ok(p => ({ doc: store.add(p) })), move: ok(p => ({ doc: store.move(p.id, p.folderId, 'owner', p.order, undefined, p.expectedPlacement) })), order: ok(p => ({ doc: store.order(p.id, p.order) })), reorder: ok(p => store.reorder(p.kind, p.parentId, p.ids)), get: ok(id => ({ doc: store.get(id) })), update: ok(p => ({ doc: store.update(p.id, { title: p.title }, 'owner', p.expected) })), remove: ok(id => ({ undo: store.remove(id) })), undo: ok(token => store.undo(token)), onChange: fn => { changed = fn; }, onSuggestionResult: fn => { suggestionResult = fn; }, dismissSuggestion: ok((id, path) => ({ doc: store.dismissSuggestion(id, path) })), meetings() {} };
  const location = { href: 'file:///test/docs.html?id=' + doc.id }, history = { replaceState: (_state, _title, url) => location.href = url };
  const window = { dotDocs: api, DotDocs: { guard: host => window.guard = host, mount: host => ({ load: async id => { loaded = id; const title = new Node('input'); title.className = 'doc-title'; title.value = store.get(id).title; host.append(title); return true; }, flush: async () => allowSave, dispose: async () => { if (!allowSave) return false; disposed++; host.remove(); return true; }, mode: async value => mode = value }) } };
  const context = vm.createContext({ window, document, location, history, URL, innerWidth: 1100, innerHeight: 800, setTimeout: () => 1, clearTimeout() {} });
  await vm.runInContext(fs.readFileSync(require.resolve('../pages/docs-workspace'), 'utf8'), context);
  const find = cls => all(root).find(n => n.classList.contains(cls)), rows = () => find('notes-tree').children, item = id => rows().find(n => n.dataset.id === id), tick = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
  a.equal(loaded, doc.id); a.equal(item(doc.id).getAttribute('aria-selected'), 'true'); a.equal(rows()[0].textContent, '◫Unsorted1'); a.equal(item(folder.id).children[1].textContent, '<Research>');
  const event = (target, extra = {}) => ({ currentTarget: target, target, type: 'click', preventDefault() {}, stopPropagation() {}, ...extra });
  item(folder.id).onclick(); await tick(); a.equal(item(folder.id).getAttribute('aria-expanded'), 'false'); a.ok(!item(doc.id));
  item(folder.id).onkeydown(event(item(folder.id), { key: 'ArrowRight' })); await tick(); a.ok(item(doc.id));
  item(folder.id).onkeydown(event(item(folder.id), { key: 'ArrowRight' })); a.equal(document.activeElement, item(doc.id));
  item(doc.id).onkeydown(event(item(doc.id), { key: 'ArrowLeft' })); a.equal(document.activeElement, item(folder.id));
  const search = find('notes-search'); search.value = 'Unsorted doc'; search.oninput(); a.ok(!item(doc.id)); a.ok(item(unsorted.id)); search.value = ''; search.oninput();
  allowSave = false; item(unsorted.id).onclick(); await tick(); a.equal(loaded, doc.id); a.equal(disposed, 0); allowSave = true; item(unsorted.id).onclick(); await tick(); a.equal(loaded, unsorted.id); a.equal(disposed, 1); a.match(location.href, new RegExp(unsorted.id));
  const more = all(root).find(n => n.getAttribute('aria-label') === 'Notes menu'); more.onclick(event(more));
  const popup = find('notes-menu'); a.ok(popup.children.some(n => n.textContent === 'Auto-sort new docs')); a.ok(!popup.textContent.includes('Sort unsorted'));
  await popup.children.find(n => n.textContent === 'Auto-sort new docs').onclick(); await tick(); a.equal(store.workspace().preferences.autoSort, false);
  const from = item(unsorted.id), to = item(folder.id), data = {}; const dataTransfer = { setData: (key, value) => data[key] = value, getData: key => data[key], types: ['application/x-dot-note'] };
  from.ondragstart(event(from, { dataTransfer })); await to.ondrop(event(to, { dataTransfer })); a.equal(store.get(unsorted.id).folderId, folder.id);
  await changed({ id: unsorted.id, filed: folder.id, folder: '<Research>', previous: null, placementVersion: store.get(unsorted.id).placementVersion }); a.match(find('notes-toast').textContent, /Filed in <Research>/);
  const toast = find('notes-toast'); await toast.children[1].onclick(); a.equal(store.get(unsorted.id).folderId, null);
  more.onclick(event(more)); await find('notes-menu').children.find(n => n.textContent === 'New folder').onclick();
  const creation = find('notes-dialog'); all(creation).find(n => n.tagName === 'INPUT').value = 'Created before rename';
  await all(creation).find(n => n.tagName === 'FORM').onsubmit(event(creation));
  a.equal(creation.isConnected, false, 'successful forms leave the DOM before the queued close event');
  item(folder.id).onkeydown(event(item(folder.id), { key: 'F2' })); const dialog = find('notes-dialog'), input = all(dialog).find(n => n.tagName === 'INPUT'); input.value = 'Renamed'; await all(dialog).find(n => n.tagName === 'FORM').onsubmit(event(dialog)); a.equal(store.workspace().folders[0].name, 'Renamed');
  a.equal(dialog.isConnected, false); search.focus(); for (const dispatch of closeEvents.splice(0)) dispatch();
  a.equal(document.activeElement, search, 'a delayed close event cannot steal focus from the next action');
  a.equal(store.workspace().folders.length, 2, 'rename never submits the previous New folder form');
  store.preferences({ autoSort: true });
  const suggested = store.add({ title: 'Suggested doc', markdown: 'Retained', ...store.aiPlacement('', 'Renamed/<Browsers>') }, 'ai');
  await changed({ id: suggested.id }); a.ok(item(suggested.id).children.some(n => n.classList.contains('notes-suggestion-marker')));
  item(suggested.id).onclick(); await tick(); const suggestion = find('notes-suggestion');
  a.equal(suggestion.hidden, false); a.equal(suggestion.children[0].textContent, 'Suggested folder: Renamed/<Browsers>');
  const create = suggestion.children[1]; a.equal(create.textContent, 'Create and move'); a.equal(create.onclick, null); a.equal(create.dataset.id, suggested.id); a.equal(create.dataset.suggestion, 'Renamed/<Browsers>');
  // Disabling auto-sort immediately hides both the action and the sidebar hint.
  more.onclick(event(more)); await find('notes-menu').children.find(n => n.textContent === 'Auto-sort new docs').onclick(); await tick();
  a.equal(suggestion.hidden, true); a.equal(suggestion.children.length, 0); a.ok(!item(suggested.id).textContent.includes('•'));
  item(doc.id).onclick(); await tick(); item(suggested.id).onclick(); await tick(); a.equal(suggestion.hidden, true);
  more.onclick(event(more)); await find('notes-menu').children.find(n => n.textContent === 'Auto-sort new docs').onclick(); await tick(); a.equal(suggestion.hidden, false);
  // A manual reorder preserves the untouched suggestion and both placement versions.
  store.preferences({ sort: 'manual' }); await changed({});
  let batches = 0, lists = 0, workspaces = 0, notifications = 0;
  const reorder = api.reorder, list = api.list, workspace = api.workspace;
  api.reorder = p => { batches++; return reorder(p); }; api.list = (...args) => { lists++; return list(...args); }; api.workspace = () => { workspaces++; return workspace(); };
  const stopSync = store.onChange((id, event) => { notifications++; changed({ id, ...event }); });
  const placement = store.get(suggested.id).placementVersion, otherPlacement = store.get(unsorted.id).placementVersion;
  item(unsorted.id).ondragstart(event(item(unsorted.id), { dataTransfer })); await item(suggested.id).ondrop(event(item(suggested.id), { dataTransfer }));
  a.equal(store.get(suggested.id).folderSuggestion, 'Renamed/<Browsers>'); a.equal(store.get(suggested.id).placementVersion, placement); a.equal(store.get(unsorted.id).placementVersion, otherPlacement);
  a.ok(store.get(unsorted.id).order < store.get(suggested.id).order);
  a.equal(batches, 1); a.equal(notifications, 1); a.equal(lists, 1); a.equal(workspaces, 1);
  // Cross-folder drag still files the source while preserving the target's suggestion.
  item(doc.id).ondragstart(event(item(doc.id), { dataTransfer })); await item(suggested.id).ondrop(event(item(suggested.id), { dataTransfer }));
  a.equal(store.get(doc.id).folderId, null); a.equal(store.get(suggested.id).folderSuggestion, 'Renamed/<Browsers>');
  a.equal(batches, 2); a.equal(notifications, 2); a.equal(lists, 2); a.equal(workspaces, 2); stopSync();
  store.move(doc.id, folder.id); await changed({});
  store.approveSuggestion(suggested.id, create.dataset.suggestion); await suggestionResult({ ok: true }); await tick(); a.equal(suggestion.hidden, true); a.equal(item(suggested.id).children.some(n => n.classList.contains('notes-suggestion-marker')), false);
  const dismissed = store.add({ title: 'Dismissed doc', markdown: '', ...store.aiPlacement('', 'Dismissed') }, 'ai'); await changed({ id: dismissed.id }); item(dismissed.id).onclick(); await tick();
  await suggestion.children[2].onclick(); await tick(); a.equal(suggestion.hidden, true); a.equal(store.get(dismissed.id).folderSuggestion, undefined); a.ok(!store.workspace().folders.some(f => f.name === 'Dismissed'));
  // Folder move Undo carries main's version, so a second window wins even after a round trip.
  const A = store.folderAdd({ name: 'A' }), B = store.folderAdd({ name: 'B' }), C = store.folderAdd({ name: 'C' }); await changed({});
  item(A.id).ondragstart(event(item(A.id), { dataTransfer })); await item(B.id).ondrop(event(item(B.id), { dataTransfer }));
  const staleUndo = find('notes-toast').children[1].onclick;
  store.folderUpdate(A.id, { parentId: C.id }); await staleUndo();
  a.equal(store.workspace().folders.find(f => f.id === A.id).parentId, C.id); a.match(find('notes-toast').textContent, /Folder changed/);
  store.folderUpdate(A.id, { parentId: B.id }); await staleUndo(); a.equal(store.workspace().folders.find(f => f.id === A.id).parentId, B.id);
  // Both document Undo toasts keep the captured placement version across a round trip.
  const moving = store.add({ title: 'Round trip', markdown: '', folderId: B.id }); await changed({});
  item(moving.id).ondragstart(event(item(moving.id), { dataTransfer })); await item(C.id).ondrop(event(item(C.id), { dataTransfer }));
  const manualUndo = find('notes-toast').children[1].onclick;
  store.move(moving.id, B.id); store.move(moving.id, C.id); await manualUndo();
  a.equal(store.get(moving.id).folderId, C.id); a.match(find('notes-toast').textContent, /Doc changed/);
  const filed = store.add({ title: 'Auto-filed', markdown: '', folderId: B.id }, 'ai');
  await changed({ id: filed.id, filed: B.id, folder: 'B', previous: null, placementVersion: filed.placementVersion });
  const autoUndo = find('notes-toast').children[1].onclick;
  store.move(filed.id, C.id); store.move(filed.id, B.id); await autoUndo();
  a.equal(store.get(filed.id).folderId, B.id); a.match(find('notes-toast').textContent, /Doc changed/);
  // Folder reorder also crosses the bridge once and refreshes once.
  await changed({}); batches = lists = workspaces = notifications = 0;
  const off = store.onChange((id, event) => { notifications++; changed({ id, ...event }); });
  item(C.id).ondragstart(event(item(C.id), { dataTransfer })); await item(B.id).ondrop(event(item(B.id), { dataTransfer, shiftKey: true }));
  off(); a.equal(batches, 1); a.equal(notifications, 1); a.equal(lists, 1); a.equal(workspaces, 1);
  a.ok(store.workspace().folders.find(f => f.id === C.id).order < store.workspace().folders.find(f => f.id === B.id).order);
  // Empty matching folders remain reachable through every unmatched, collapsed ancestor.
  const parent = store.folderAdd({ name: 'Parent' }), middle = store.folderAdd({ name: 'Middle', parentId: parent.id }), needle = store.folderAdd({ name: 'Needle', parentId: middle.id });
  store.preferences({ collapsed: [parent.id, middle.id] }); await changed({}); search.value = 'Needle'; search.oninput();
  a.ok(item(parent.id)); a.ok(item(middle.id)); a.ok(item(needle.id)); a.equal(item(needle.id).dataset.parent, 'folder:' + middle.id); a.ok(!item(folder.id));
  search.value = ''; search.oninput();
  if (panel) {
    a.equal(find('notes-sidebar').hidden, true); a.equal(root.classList.contains('notes-reading'), true);
    await find('notes-open-tab').onclick(); a.equal(openedTab, dismissed.id);
    allowSave = false; await find('notes-back').onclick(); a.equal(root.classList.contains('notes-reading'), true);
    allowSave = true; await find('notes-back').onclick(); a.equal(root.classList.contains('notes-reading'), false); a.equal(find('notes-sidebar').hidden, false);
    item(doc.id).onclick(); await tick(); a.equal(root.classList.contains('notes-reading'), true); a.equal(find('notes-sidebar').hidden, true);
  }
  const separator = find('notes-resize'); separator.onkeydown(event(separator, { key: 'End' })); await tick(); a.equal(store.workspace().preferences.width, 420);
  const toggle = all(root).find(n => n.getAttribute('aria-label') === 'Toggle sidebar'); if (!panel) { await toggle.onclick(); a.equal(store.workspace().preferences.sidebarHidden, true); a.equal(find('notes-sidebar').hidden, true); } else a.equal(toggle.hidden, true);
  window.guard.freeze(true); a.equal(root.inert, true); a.equal(await window.guard.flush(), true); window.guard.freeze(false); a.equal(root.inert, false);
  a.equal(mode, false);
};
