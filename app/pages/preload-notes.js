// Minimal owner notes bridge; no media, agent or generic IPC access.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');
if(trustedPage === 'pages/notes.html')contextBridge.exposeInMainWorld('epochNotes',{
 list:()=>ipcRenderer.invoke('notes:list',{}),get:id=>ipcRenderer.invoke('notes:get',{id}),remove:id=>ipcRenderer.invoke('notes:delete',{id}),checklist:id=>ipcRenderer.invoke('notes:checklist',{id}),
 copy:text=>ipcRenderer.invoke('notes:copy',{text}), onChange:fn=>ipcRenderer.on('notes:changed',()=>fn())
});
