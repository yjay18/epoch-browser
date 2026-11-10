// The whiteboard's narrow bridge (§159); main checks the exact page, main frame and profile again on every call.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
if (ipcRenderer.sendSync('dot:internal-page') === 'pages/draw.html') {
  const call = (name, p) => ipcRenderer.invoke('draw:' + name, p);
  contextBridge.exposeInMainWorld('dotDraw', {
    fresh: () => call('fresh', {}), get: id => call('get', { id }), save: (id, scene, expected, preview) => call('save', preview === undefined ? { id, scene, expected } : { id, scene, expected, preview }),
    rename: (id, title) => call('rename', { id, title }), imageAdd: (id, bytes) => call('image-add', { id, bytes }), imageRead: reference => call('image-read', { reference }),
    copy: data => call('copy', { data }), export: (id, format, data) => call('export', data === undefined ? { id, format } : { id, format, data }),
    onChange(fn) { const cb = (_e, p) => fn(p); ipcRenderer.on('draw:changed', cb); return () => ipcRenderer.removeListener('draw:changed', cb); }
  });
}
