const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('dot:internal-page');
if (trustedPage === 'pages/resume.html') contextBridge.exposeInMainWorld('dotResume', {
  list: () => ipcRenderer.invoke('resume:list', {}),
  apply: (id, mode, selected) => ipcRenderer.invoke('resume:apply', { id, mode, selected })
});
