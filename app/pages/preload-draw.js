// The whiteboard's narrow bridge (§159); main checks the exact page, main frame and profile again on every call.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
if (ipcRenderer.sendSync('epoch:internal-page') === 'pages/draw.html') {
  const call = (name, p) => ipcRenderer.invoke('draw:' + name, p);
  contextBridge.exposeInMainWorld('epochDraw', {
    fresh: () => call('fresh', {}), get: id => call('get', { id }), save: (id, scene, expected, preview) => call('save', preview === undefined ? { id, scene, expected } : { id, scene, expected, preview }),
    rename: (id, title) => call('rename', { id, title }), draft: (id, what) => call('draft', { id, what }), imageAdd: (id, bytes) => call('image-add', { id, bytes }), imageRead: reference => call('image-read', { reference }),
    copy: data => call('copy', { data }), library: () => call('library', {}), boardList: () => call('card-sources',{drawings:true}), switchBoard: open => call('card-sources',{open}), cardSources: () => call('card-sources', {}), cardAdd: (kind, ref) => call('card-add', { kind, ref }), cardOpen: card => call('card-open', { card }), sketchDashboard: boxes => call('sketch-dashboard', { boxes }), saveLibrary: list => call('library-save', { library: list }), export: (id, format, extra = {}) => call('export', { id, format, ...extra }),
    aiAction: (action, ids) => call('ai-action', {action,ids}),
    onCardDrop(fn) { const cb = (_e, msg) => fn(msg); ipcRenderer.on('draw:card-drop', cb); return () => ipcRenderer.removeListener('draw:card-drop', cb); },
    onChange(fn) { const cb = (_e, p) => fn(p); ipcRenderer.on('draw:changed', cb); return () => ipcRenderer.removeListener('draw:changed', cb); },
    onZoom(fn) { const cb = (_e, dir) => fn(dir); ipcRenderer.on('draw:zoom', cb); return () => ipcRenderer.removeListener('draw:zoom', cb); }
  });
}
