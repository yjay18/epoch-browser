// Main decides preload trust from the exact installed app directory, never a page-name suffix.
'use strict';
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { APP_DIR, PAGES_DIR } = require('./paths');
const SHELL_DIR = path.join(APP_DIR, 'shell');
function pageOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:') return null;
    const file = fileURLToPath(u), dir = path.dirname(file), name = path.basename(file);
    const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b; // §283: Windows paths ignore case
    if (same(file, path.join(PAGES_DIR, 'visualizer', 'listener.html'))) return 'pages/visualizer/listener.html';
    if (!name.endsWith('.html')) return null;
    return same(dir, PAGES_DIR) ? 'pages/' + name : same(dir, SHELL_DIR) ? 'shell/' + name : null;
  } catch { return null; }
}
function senderPage(e) { return e?.senderFrame && e.senderFrame === e.sender?.mainFrame ? pageOf(e.senderFrame.url) : null; }
function register(ipcMain) { ipcMain.on('epoch:internal-page', e => { e.returnValue = senderPage(e); }); }
module.exports = { pageOf, senderPage, register };
