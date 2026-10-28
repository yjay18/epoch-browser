const { contextBridge, ipcRenderer } = require('electron');
if (location.protocol === 'file:' && /\/pages\/selection\.html$/.test(location.pathname)) {
  contextBridge.exposeInMainWorld('dotSelection', {
    pick: p => ipcRenderer.invoke('selection:pick', p),
    onShow: cb => ipcRenderer.on('selection:show', (_e, p) => cb(p))
  });
}
