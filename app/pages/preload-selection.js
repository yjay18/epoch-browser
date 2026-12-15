const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'pages/selection.html') {
  contextBridge.exposeInMainWorld('epochSelection', {
    pick: p => ipcRenderer.invoke('selection:pick', p),
    onShow: cb => ipcRenderer.on('selection:show', (_e, p) => cb(p))
  });
}
