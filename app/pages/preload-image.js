// Only the two local image pages receive these fixed owner actions. Main validates main frame/profile again.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (['pages/art.html', 'pages/image-edit.html'].includes(trustedPage)) {
  const call = (channel, payload = {}) => ipcRenderer.invoke(channel, payload);
  contextBridge.exposeInMainWorld('epochImage', {
    config: () => call('image:config'), library: () => call('image:library'), read: id => call('image:read-art', { id }),
    generate: (prompt, size, background) => call('image:generate', { prompt, size, background }), saveLibrary: (png, title) => call('image:save-library', { png, title }),
    use: (id, target, dashboardId) => call('image:use-art', { id, target, dashboardId }), source: () => call('image:editor-source'),
    edit: value => call('image:edit', value), output: (png, action) => call('image:output', { png, action }), stop: () => call('image:stop'),
    onSource: cb => { const h = () => cb(); ipcRenderer.on('image:editor-source', h); return () => ipcRenderer.removeListener('image:editor-source', h); }
  });
}
