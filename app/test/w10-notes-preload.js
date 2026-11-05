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
  let exposed = false;
  vm.runInNewContext(source, { require: () => ({ ipcRenderer: { sendSync: () => 'pages/chat.html' }, contextBridge: { exposeInMainWorld: () => exposed = true } }), document: { addEventListener: () => { throw Error('Untrusted page listener'); } } });
  a.equal(exposed, false);
};
