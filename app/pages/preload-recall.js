// 70: epoch://recall only. Main checks every call's sender (tabs.isInternalSender 'recall') and refuses private windows.
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'pages/recall.html') contextBridge.exposeInMainWorld('epochRecall', {
  state: () => ipcRenderer.invoke('recall:state', {}),
  search: text => ipcRenderer.invoke('recall:search', { text: typeof text === 'string' ? text : '' }),
  open: (kind, id) => ipcRenderer.invoke('recall:open', { kind, id }),
  settings: () => ipcRenderer.invoke('recall:settings', {})
});
