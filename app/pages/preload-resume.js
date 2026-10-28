const { contextBridge, ipcRenderer } = require('electron');
if (location.protocol === 'file:' && location.pathname.endsWith('/pages/resume.html')) contextBridge.exposeInMainWorld('dotResume', {
  list: () => ipcRenderer.invoke('resume:list', {}),
  apply: (id, mode, selected) => ipcRenderer.invoke('resume:apply', { id, mode, selected })
});
