// Only the installed app's own title bar gets this bridge.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if (trustedPage === 'shell/site-app.html') contextBridge.exposeInMainWorld('epochSiteApp', { action: op => ipcRenderer.invoke('site-app:action', { op }), onState: cb => ipcRenderer.on('site-app:state', (_e, state) => cb(state)) });
