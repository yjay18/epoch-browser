// Preload for the owner's autofill list (fill.html) only: one call (pick an entry) and one event (what to show). The list
// never holds a card number (main sends a title and a line: last 4 digits and expiry). Contract: ../ARCHITECTURE.md 42.
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'shell/fill.html') contextBridge.exposeInMainWorld('epochFill', {
  pick: i => ipcRenderer.invoke('fill:pick', { i: Number.isInteger(i) ? i : -1 }),
  on: cb => { ipcRenderer.on('fill:show', (_e, d) => cb(d)); }
});
