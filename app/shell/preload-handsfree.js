// Only this small floating hands-free control receives state and confirmation actions for its own window.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'shell/handsfree.html') {
  contextBridge.exposeInMainWorld('epochHandsFree', {
    state: () => ipcRenderer.invoke('voice:handsfree-state', {}),
    confirm: (token, allow) => ipcRenderer.invoke('voice:handsfree-confirm', { token, allow }),
    end: () => ipcRenderer.invoke('voice:handsfree-end', {}),
    onState: cb => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('voice:handsfree-state', handler);
      return () => ipcRenderer.removeListener('voice:handsfree-state', handler);
    },
    onLook: cb => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('looks:update', handler);
      return () => ipcRenderer.removeListener('looks:update', handler);
    }
  });
}
