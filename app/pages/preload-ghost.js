// Preload for the ghost-panel internal page (pages/ghost.html) only. Web tabs never get a preload. OWNER: GHOST builder
// (pass 4). Contract: ARCHITECTURE.md 16. Main checks every call's sender too (tabs.isInternalSender(e, 'ghosts')).
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:' && /\/pages\/ghost\.html$/.test(location.pathname)) {
  const EVENTS = ['ghosts:update', 'ghosts:thumb']; // ghost list changes, and per-ghost live thumbnails
  const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
  contextBridge.exposeInMainWorld('dotGhost', {
    list: () => call('ghosts:list', {}),
    stop: id => call('ghosts:stop', { id }),
    takeOver: id => call('ghosts:take-over', { id }),
    peek: (id, on) => call('ghosts:peek', { id, on: on === true }),
    on(event, cb) {
      if (!EVENTS.includes(event)) throw new Error('dotGhost.on: unknown event ' + event);
      const handler = (_e, data) => cb(data);
      ipcRenderer.on(event, handler);
      return () => ipcRenderer.removeListener(event, handler);
    }
  });
}
