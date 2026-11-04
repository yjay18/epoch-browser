// Narrow owner editor API; exact document and main-frame membership are checked again in main.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
if (location.protocol === 'file:' && location.pathname.endsWith('/pages/docs.html')) {
  const call = (name, p) => ipcRenderer.invoke('docs:' + name, p);
  contextBridge.exposeInMainWorld('dotDocs', {
    list: query => call('list', query === undefined ? {} : { query }), get: id => call('get', { id }), create: p => call('create', p), update: p => call('update', p),
    lock: (id, dirty) => call('lock', { id, dirty }), restore: (id, index, expected) => call('restore', { id, index, expected }), remove: id => call('delete', { id }),
    copy: (id, markdown) => call('copy', { id, markdown }), save: (id, title, markdown) => call('save', { id, title, markdown }), open: id => call('open', id === undefined ? {} : { id }), link: url => call('link', { url }),
    onChange(fn) { const cb = (_e, p) => fn(p); ipcRenderer.on('docs:changed', cb); return () => ipcRenderer.removeListener('docs:changed', cb); }
  });
}
