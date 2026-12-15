// Only this small trusted player can read the session text and highlight it. No browser, keys or model endpoints.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'shell/read-player.html') {
  contextBridge.exposeInMainWorld('epochRead', {
    data: () => ipcRenderer.invoke('read-aloud:data', {}), highlight: value => ipcRenderer.invoke('read-aloud:highlight', value), close: () => ipcRenderer.invoke('read-aloud:stop', {}), finished: () => ipcRenderer.invoke('read-aloud:finished', {}),
    onJump: cb => ipcRenderer.on('read-aloud:jump', (_e, p) => cb(p)),
    onLook: cb => ipcRenderer.on('looks:update', (_e, p) => cb(p))
  });
  contextBridge.exposeInMainWorld('epochMedia', {
    capabilities: () => ipcRenderer.invoke('media:capabilities', {}), speak: value => ipcRenderer.invoke('media:speak', value),
    confirm: operation => ipcRenderer.invoke('media:confirm', { operation }), stop: () => ipcRenderer.invoke('media:stop', {})
  });
}
