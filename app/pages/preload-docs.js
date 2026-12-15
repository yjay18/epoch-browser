// Narrow owner editor API; exact document and main-frame membership are checked again in main.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
if (['pages/docs.html', 'pages/notes-panel.html'].includes(ipcRenderer.sendSync('epoch:internal-page'))) {
  const call = (name, p) => ipcRenderer.invoke('docs:' + name, p);
  const suggestionResults = new Set();
  // Approval is deliberately absent from the bridge: only an actual Notes button click can invoke it.
  document.addEventListener('click', async e => {
    if (!e.isTrusted || e.button !== 0) return;
    const button = e.target.closest?.('.notes-suggestion-create');
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      const r = await call('suggestion-approve', { id: button.dataset.id, suggestion: button.dataset.suggestion });
      for (const fn of suggestionResults) fn(r);
    } catch {
      for (const fn of suggestionResults) fn({ ok: false, message: 'Doc could not be saved' });
    } finally { button.disabled = false; }
  }, true);
  contextBridge.exposeInMainWorld('epochDocs', {
    dismissSuggestion: (id, suggestion) => call('suggestion-dismiss', { id, suggestion }), onSuggestionResult: fn => { suggestionResults.add(fn); return () => suggestionResults.delete(fn); },
    pin: (id, pinned) => call('pin', { id, pinned }), tags: () => call('tags', {}), linkedFrom: id => call('linked-from', { id }),
    trash: () => call('trash', {}), trashRestore: id => call('trash-restore', { id }), hardDelete: id => call('hard-delete', { id, confirmed: true }), emptyTrash: () => call('empty-trash', { confirmed: true }),
    templates: () => call('templates', {}), templateSave: (id, title) => call('template-save', { id, title }), templateRename: (id, title) => call('template-rename', { id, title }), templateDelete: id => call('template-delete', { id, confirmed: true }), templateCreate: (id, folderId) => call('template-create', { id, folderId }),
    drawingCreate: () => call('drawing-create', {}), drawingNew: folderId => call('drawing-new', folderId ? { folderId } : {}), drawingOpen: id => call('drawing-open', { id }), drawingRead: id => call('drawing-preview', { id }),
    imageAdd: (id, bytes) => call('image-add', { id, bytes }), imageRead: reference => call('image-read', { reference }), export: p => call('export', p),
    workspace: () => call('workspace', {}), preferences: p => call('preferences', p), folderCreate: p => call('folder-create', p), folderUpdate: p => call('folder-update', p), folderDelete: id => call('folder-delete', { id }), move: p => call('move', p), order: p => call('order', p), reorder: p => call('reorder', p), undo: token => call('undo', { token }), meetings: () => call('meetings', {}),
    list: query => call('list', query === undefined ? {} : { query }), get: id => call('get', { id }), create: p => call('create', p), update: p => call('update', p),
    lock: (id, dirty) => call('lock', { id, dirty }), restore: (id, index, expected) => call('restore', { id, index, expected }), remove: id => call('delete', { id }),
    copy: (id, markdown) => call('copy', { id, markdown }), save: (id, title, markdown) => call('save', { id, title, markdown }), open: id => call('open', id === undefined ? {} : { id }), link: url => call('link', { url }),
    onChange(fn) { const cb = (_e, p) => fn(p); ipcRenderer.on('docs:changed', cb); return () => ipcRenderer.removeListener('docs:changed', cb); }
  });
}
