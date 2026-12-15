// Only the registered internal captions main frame receives this bridge.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'pages/captions.html') {
const listenCall = (channel, payload = {}) => ipcRenderer.invoke(channel, payload);
contextBridge.exposeInMainWorld('epochListen', {
  state: () => listenCall('listen:state'), start: p => listenCall('listen:start', p), stop: () => listenCall('listen:stop'),
  confirmNotes: p => listenCall('listen:confirm-notes', p), options: p => listenCall('listen:options', p), copy: () => listenCall('listen:copy'),
  pcm: p => listenCall('listen:pcm', p), micReady: () => listenCall('listen:mic-ready'), micFailed: () => listenCall('listen:mic-failed'), micFlushed: () => listenCall('listen:mic-flushed'), chunk: p => listenCall('listen:chunk', p),
  openNotes: id => listenCall('notes:open', id ? { id } : {}),
  on: (event, fn) => { if (!['listen:update','listen:audio','listen:flush-mic'].includes(event)) return () => {}; const f = (_e, value) => fn(value); ipcRenderer.on(event, f); return () => ipcRenderer.removeListener(event, f); }
});

  contextBridge.exposeInMainWorld('epochMedia', {
    capabilities: () => ipcRenderer.invoke('media:capabilities', {}),
    armMic: () => ipcRenderer.invoke('listen:arm-mic', {}),
    stop: () => ipcRenderer.invoke('media:stop', {})
  });
}
