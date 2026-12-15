// epoch://downloads alone gets this id-only bridge. Main verifies the owning main frame again.
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'pages/downloads.html') {
  const call = (name, p = {}) => ipcRenderer.invoke('downloads:' + name, p);
  const api = { list: () => call('list'), clear: () => call('clear'), folder: () => call('folder'), showAll: () => call('show-all'),
    onChanged: fn => { const cb = (_event, data) => fn(data?.progress); ipcRenderer.on('downloads:changed', cb); return () => ipcRenderer.removeListener('downloads:changed', cb); } };
  for (const name of ['cancel', 'open', 'reveal', 'pause', 'resume', 'retry', 'remove', 'drag']) api[name] = id => call(name, { id });
  contextBridge.exposeInMainWorld('epochDownloads', api);
}
