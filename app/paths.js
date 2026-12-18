// Where things live, in development and inside the packaged app. No Electron import (node tabs.js uses it).
// OWNER: PACKAGING builder (pass 3); PROFILES-CORE in pass 4.5. Contract: ARCHITECTURE.md 14.9 and 17.4.
const path = require('node:path');

// `electron .` and `electron e2e.js` set process.defaultApp; plain node has no resourcesPath.
const PACKAGED = !!process.resourcesPath && !process.defaultApp;
const APP_DIR = __dirname;                                  // app code (inside app.asar when packaged)
const SITE_DIR = PACKAGED ? path.join(process.resourcesPath, 'site') : path.resolve(__dirname, '..'); // road.html, cars/
const PAGES_DIR = path.join(APP_DIR, 'pages');              // internal pages: settings, error

module.exports = {
  PACKAGED, APP_DIR, SITE_DIR, PAGES_DIR,
  HOME_FILE: path.join(SITE_DIR, 'road.html'),
  RESUME_FILE: path.join(PAGES_DIR, 'resume.html'),
  PRELOAD_RESUME: path.join(PAGES_DIR, 'preload-resume.js'),
  SETTINGS_FILE: path.join(PAGES_DIR, 'settings.html'),
  LAB_FILE: path.join(PAGES_DIR,'lab.html'),
  PRELOAD_LAB: path.join(PAGES_DIR,'preload-lab.js'),
  DASHBOARD_FILE: path.join(PAGES_DIR, 'dashboard.html'),
  PRELOAD_DASHBOARD: path.join(PAGES_DIR, 'preload-dashboard.js'),
  ERROR_FILE: path.join(PAGES_DIR, 'error.html'),
  // pass 4 internal pages (ARCHITECTURE.md 16): chat, import, ghost panel
  CHAT_FILE: path.join(PAGES_DIR, 'chat.html'),
  IMPORT_FILE: path.join(PAGES_DIR, 'import.html'),
  GHOSTS_FILE: path.join(PAGES_DIR, 'ghost.html'),
  PRELOAD_INTERNAL: path.join(PAGES_DIR, 'preload-internal.js'),
  PRELOAD_CHAT: path.join(PAGES_DIR, 'preload-chat.js'),
  PRELOAD_GHOST: path.join(PAGES_DIR, 'preload-ghost.js'),
  BLOCKLIST_FILE: path.join(APP_DIR, 'data', 'blocklist.txt'),
  AI_SITES_FILE: path.join(APP_DIR, 'data', 'ai-sites.txt'),
  // pass 4.5 (ARCHITECTURE.md 17.4): folder names under userData (profiles.js and migrate.js build the paths)
  PROFILES_DIRNAME: 'Profiles', SHARED_DIRNAME: 'Shared', PLUGINS_DIRNAME: 'plugins',
  // pass D1 (ARCHITECTURE.md 25.4): an incognito window's folder. Under /dev/null nothing can ever be created, and
  // store.js treats every path below it as memory only, so an incognito store reads nothing and writes nothing.
  // Windows (§283) has no /dev/null: \\dev\\null would be an ordinary C:\\dev\\null folder, so the root sits under the
  // running executable, a file, where nothing can be created either.
  EPHEMERAL_ROOT: process.platform === 'win32' ? path.join(process.execPath, 'epoch-incognito') : '/dev/null/epoch-incognito'
};
