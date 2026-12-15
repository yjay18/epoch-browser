// Preload for pages/tile-pick.html only (§198): show the page picture, send back the chosen box or a cancel.
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'pages/tile-pick.html') {
  contextBridge.exposeInMainWorld('epochTile', {
    done: p => ipcRenderer.invoke('tile:done', p),
    onShow: cb => ipcRenderer.on('tile:show', (_e, p) => cb(p))
  });
}
