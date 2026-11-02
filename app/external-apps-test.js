// Installed before any test window: no OS protocol handler or Finder can run.
'use strict';
function install(shell, calls = []) {
  shell.openExternal = async (url, options) => { calls.push({ kind: 'external', url, options }); };
  shell.showItemInFolder = file => { calls.push({ kind: 'reveal', file }); };
  return calls;
}
module.exports = { install };
