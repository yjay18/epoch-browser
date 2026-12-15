// Preload for pages/sketch.html only (§184): show the page picture, send back the finished sketch or a cancel.
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'pages/sketch.html') {
  contextBridge.exposeInMainWorld('epochSketch', {
    done: p => ipcRenderer.invoke('sketch:done', p),
    onShow: cb => ipcRenderer.on('sketch:show', (_e, p) => cb(p))
  });
}
