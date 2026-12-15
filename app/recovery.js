// A per-profile dirty marker. Logs contain process reasons only, never page data, and are opt-in.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { readJson, writePrivate } = require('./store');
const opened = new Set();
// Prepare before any migration or profile opens. An interrupted restore must
// either finish rolling back or stop the launch with its journal still available.
function prepare(root, version) {
  let result;
  try { result = require('./backup').applyPending(root); }
  catch (cause) {
    if (cause?.code==='NEWER_DATA') throw cause;
    throw Object.assign(new Error('Restore needs attention',{cause}), {code:'RESTORE_BLOCKED'});
  }
  require('./data-format').checkTree(root);
  if (version != null) require('./launch-guard').start(root,version);
  return result;
}
function startupMessage(error) {
  if (error?.code==='NEWER_DATA') return {
    error:'newer-data', title:'This data needs a newer version of Epoch',
    body:'Reopen the version of Epoch you last used, or install a newer version. Keep this data folder in place.'
  };
  const full = ['ENOSPC','EDQUOT'].includes(error?.cause?.code || error?.code);
  if (error?.code==='RESTORE_BLOCKED') return {
    error:'restore-pending', title:'Epoch couldn’t finish restoring your data',
    body:(full ? 'Free some disk space, then reopen Epoch.' : 'Make sure Epoch can write to its data folder, then reopen it.') +
      ' Keep the .restore folder and your safety backup until the restore is resolved.'
  };
  if (full) return { error:'disk-full', title:'Epoch needs more disk space', body:'Free some space on the drive that holds this folder, then reopen Epoch.' };
  if (['EACCES','EPERM','EROFS','ENOTDIR'].includes(error?.code)) return {
    error:'data-unwritable', title:'Epoch can’t access its data folder', body:'Check that this folder is available and writable, then reopen Epoch.'
  };
  return { error:'startup-failed', title:'Epoch couldn’t start', body:'Try opening Epoch again. Keep a copy of this folder if the problem continues.' };
}
function begin(P) {
  if (P.incognito || opened.has(P.dir)) return false;
  opened.add(P.dir); const file = path.join(P.dir, 'running.json'), previous = readJson(file);
  writePrivate(file, JSON.stringify({ v: 1, pid: process.pid })); if (previous) log(P, 'unexpected-exit', 0); return !!previous;
}
function clean(P) { if (!P.incognito) { fs.rmSync(path.join(P.dir, 'running.json'), { force: true }); opened.delete(P.dir); } }
function log(P, reason, exitCode) {
  if (!P || P.incognito || !require('./settings-store').of(P).get('recovery').log) return;
  const file = path.join(P.dir, 'crashes.json'), rows = readJson(file, 128 * 1024)?.items || [];
  writePrivate(file, JSON.stringify({ v: 1, items: [...rows.slice(-99), { at: Date.now(), reason: String(reason).replace(/[^a-z-]/g, '').slice(0, 40), exitCode: Number.isInteger(exitCode) ? exitCode : 0 }] }));
}
module.exports = { begin, clean, log, prepare, startupMessage };
if (require.main === module) require('./test/phase-f').recovery().catch(e => { console.error(e); process.exitCode = 1; });
