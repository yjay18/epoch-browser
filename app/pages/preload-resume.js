const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'pages/resume.html') contextBridge.exposeInMainWorld('epochResume', {
  list: recent => ipcRenderer.invoke('resume:list', recent === true ? {recent:true} : {}),
  apply: (id, mode, selected, review) => ipcRenderer.invoke('resume:apply', { id, mode, selected, review }),
  onChanged: fn => { ipcRenderer.on('resume:changed', (_, event) => fn(event?.cleared === true, event?.recent === true)); }
});
