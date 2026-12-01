// §237: owner keyboard actions, shared by native menus and all window input surfaces.
'use strict';
const path = require('node:path'), { fileURLToPath } = require('node:url');
const recordings = new WeakMap();
function recording(wc, on) {
  const prior = recordings.get(wc);
  if (on && !prior) {
    const stop = () => recording(wc, false);
    recordings.set(wc, stop);
    wc.once('did-start-navigation', stop); wc.once('destroyed', stop);
  } else if (!on && prior) {
    recordings.delete(wc);
    wc.removeListener('did-start-navigation', prior); wc.removeListener('destroyed', prior);
  }
  if (!wc.isDestroyed()) wc.setIgnoreMenuShortcuts(on);
}
function link(manager) {
  const id = manager.activeId(), row = manager.list().tabs.find(t => t.id === id);
  if (!row || row.internal || row.isHome || row.homeItem) return null;
  const wc = manager.wcOf(id);
  if (!wc || wc.isDestroyed() || require('./safe-browsing').warningOf(wc)) return null;
  const raw = wc.getURL();
  try {
    const tabs = require('./tabs');
    const url = new URL(raw);
    if (url.protocol === 'file:') {
      const appDir = require('./paths').APP_DIR, file = fileURLToPath(url);
      const relative = ['darwin', 'win32'].includes(process.platform) ? path.relative(appDir.toLowerCase(), file.toLowerCase()) : path.relative(appDir, file); // §283: Windows paths ignore case too
      if (!relative || relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) return null;
    }
    if (!['http:', 'https:', 'file:'].includes(url.protocol) || tabs.isHomeUrl(raw) || tabs.isInternalUrl(raw) || tabs.errorOf(raw)) return null;
  }
  catch { return null; }
  return raw;
}
async function copy(W) {
  if (W.welcomeModal || W.feedbackModal) return false;
  const url = link(W.tabs);
  if (!url) return false;
  try {
    await require('electron').clipboard.writeText(url);
    W.shellView.webContents.send('ui:echo', { text: '✓ Copied link' });
    return true;
  } catch { return false; }
}
function input(W, wc, event, i) {
  if (W.welcomeModal || W.feedbackModal) return false;
  if (i.type === 'keyUp' && (i.key === 'Control' || !i.control)) W.tabs.endRecentCycle();
  if (i.type !== 'keyDown' || recordings.has(wc)) return false;
  const id = require('./shortcuts').match({ key: i.key, code: i.code, metaKey: i.meta, ctrlKey: i.control, altKey: i.alt, shiftKey: i.shift }, require('./settings-store').of(W.profile).get('shortcuts'), process.platform);
  if (!['/copy link', '/previous tab', '/next tab'].includes(id)) return false;
  event.preventDefault();
  if (id === '/copy link') copy(W);
  else W.tabs.cycleRecent(id === '/previous tab' ? 1 : -1, !!i.control);
  return true;
}
module.exports = { link, copy, input, recording };
