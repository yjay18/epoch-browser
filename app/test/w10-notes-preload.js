// The bridge never exposes folder approval; only the isolated preload's trusted click sends it.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
module.exports = async () => {
  const source = fs.readFileSync(require.resolve('../pages/preload-docs'), 'utf8');
  let api, click, result; const calls = [];
  const ipcRenderer = { sendSync: () => 'pages/docs.html', invoke: async (...args) => { calls.push(args); return { ok: true }; } };
  vm.runInNewContext(source, { require: () => ({ ipcRenderer, contextBridge: { exposeInMainWorld: (_name, value) => api = value } }), document: { addEventListener: (type, fn) => { a.equal(type, 'click'); click = fn; } } });
  a.equal(api.approveSuggestion, undefined); a.equal(api.call, undefined);
  api.onSuggestionResult(r => result = r);
  const button = { dataset: { id: 'a'.repeat(16), suggestion: 'Research/Browsers' } }, target = { closest: selector => selector === '.notes-suggestion-create' ? button : null };
  await click({ target, isTrusted: false, button: 0 }); a.equal(calls.length, 0);
  await click({ target, isTrusted: true, button: 2 }); a.equal(calls.length, 0);
  button.disabled = true; await click({ target, isTrusted: true, button: 0 }); a.equal(calls.length, 0); button.disabled = false;
  await click({ target, isTrusted: true, button: 0 }); a.equal(calls.length, 1); a.equal(calls[0][0], 'docs:suggestion-approve'); a.equal(calls[0][1].suggestion, 'Research/Browsers'); a.equal(result.ok, true); a.equal(button.disabled, false);
  await api.order({ id: button.dataset.id, order: 3 }); a.equal(calls[1][0], 'docs:order'); a.deepEqual(calls[1][1], { id: button.dataset.id, order: 3 });
  const batch = { kind: 'doc', parentId: null, ids: [button.dataset.id] };
  await api.reorder(batch); a.equal(calls[2][0], 'docs:reorder'); a.deepEqual(calls[2][1], batch);
  let panelAPI;
  vm.runInNewContext(source, { require: () => ({ ipcRenderer: { ...ipcRenderer, sendSync: () => 'pages/notes-panel.html' }, contextBridge: { exposeInMainWorld: (name, value) => { a.equal(name, 'epochDocs'); panelAPI = value; } } }), document: { addEventListener() {} } });
  a.equal(typeof panelAPI.update, 'function'); a.equal(typeof panelAPI.open, 'function'); a.equal(panelAPI.approveSuggestion, undefined); a.equal(panelAPI.sidebar, undefined);
  let exposed = false;
  vm.runInNewContext(source, { require: () => ({ ipcRenderer: { sendSync: () => 'pages/chat.html' }, contextBridge: { exposeInMainWorld: () => exposed = true } }), document: { addEventListener: () => { throw Error('Untrusted page listener'); } } });
  a.equal(exposed, false);
};
