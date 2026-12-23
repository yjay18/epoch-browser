// Main process entry. Area: shell-ipc. Contract: ARCHITECTURE.md (sections 14, 16 and 17).
// Pass 4.5: one window per open profile (17.3.1). Each window record W holds that profile's bar, tab manager, chat
// panel, prompt queue and agent runs; every IPC call resolves its profile from the sender and acts in that window only.
// The tab pass (27.3): a profile may have several windows (Move to new window); windows.get(P.id) is its current one.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BaseWindow, WebContentsView, ipcMain, Menu, session } = require('electron');
app.commandLine.appendSwitch('disable-component-update');
const SMOKE = process.argv.includes('--smoke');
const SHOT_AT = process.argv.indexOf('--shot');
const SHOT = SHOT_AT > -1;
const wakeFlag = require('./schedule-wake').FLAG;
const wakeLaunch = app.isPackaged && !SMOKE && !SHOT && process.argv.includes(wakeFlag);
// Serialise first launch before loading any store. A refused port must never reach normal quit-time writers.
const SOLE = SMOKE || SHOT || app.requestSingleInstanceLock();
if (!SOLE) return app.quit();
const portDot = require('./port-dot'), portIssue = portDot.startup(app, SMOKE || SHOT || !!process.env.EPOCH_TEST_USER_DATA);
if (portIssue) {
  app.whenReady().then(() => {
    try {
      const buttons = ['Quit', ...(portDot.canSkip(app, portIssue) ? ["Start without Dot's data"] : [])];
      if (require('electron').dialog.showMessageBoxSync({ type: 'warning', message: portIssue, buttons, defaultId: 0, cancelId: 0 }) === 1) {
        portDot.skip(app);
        app.relaunch();
      }
    } finally { app.exit(1); }
  });
  return;
}
if (process.platform === 'win32') require('./feedback').installErrorRing(app);
const tabs = require('./tabs');
const internalPages = require('./internal-pages');
const localFiles = require('./local-files');
internalPages.register(ipcMain);
if (process.platform !== 'win32') require('./feedback').installErrorRing(app);
const navigation = require('./navigation');
const motion = require('./motion');
const agent = require('./agent');
const keys = require('./keys');
const tabSession = require('./session');
// pass 3 modules (14.1): each exports register(ctx), called once before the first window
const settings = require('./settings-store');
const spaces = require('./spaces');
const history = require('./history');
const navExtras = require('./nav-extras');
const downloads = require('./downloads');
const permissions = require('./permissions');
const blocker = require('./blocker');
const sidebar = require('./sidebar');
const reading = require('./reading');
const limiter = require('./limiter');
const safeBrowsing = require('./safe-browsing');
const privacy = require('./privacy');
// pass 4 modules (ARCHITECTURE.md 16)
const providers = require('./providers');
const usage = require('./usage');
const chatStore = require('./chat-store');
const ghost = require('./ghost');
const vault = require('./vault');
const autofill = require('./autofill');
const onepassword = require('./onepassword');
const bookmarks = require('./bookmarks');
const agentsRegistry = require('./agents-registry');
const importers = require('./importers');
const mcpServer = require('./mcp-server');
// pass 4.5 (ARCHITECTURE.md 17): profiles + the one-time migration, agent takeover, command sources and the start-page panel
const profiles = require('./profiles');
const migrate = require('./migrate');
const takeover = require('./takeover');
const commandSources = require('./command-sources');
const startPage = require('./start-page');
const dashboards = require('./dashboards'), widgetService = require('./widget-service');
const plugins = require('./plugins'), pluginHost = require('./plugin-host'), looks = require('./looks');
// pass D1 (ARCHITECTURE.md 25): incognito windows, picture in picture, split view, print/PDF/spellcheck (ad blocking is blocker.js)
const incognito = require('./incognito'), pip = require('./pip'), split = require('./split'), print = require('./print');
// the tab pass (ARCHITECTURE.md 27): the tab model's IPC (drag, groups, tab search) and the tab actions and menus
const tabGroups = require('./tab-groups'), tabActions = require('./tab-actions');
// Chrome client hints and session policy remain active with component updates off.
const streaming = require('./streaming');
// Chrome extensions (ARCHITECTURE.md 31): per profile, in its space sessions; the bar's action buttons and the store's Add to Epoch
const extensions = require('./extensions');
// pass D3 (ARCHITECTURE.md 42): the owner's saved addresses and cards, and the suggestion list that fills them
const wallet = require('./wallet'), ownerFill = require('./owner-fill');
require('electron').protocol.registerSchemesAsPrivileged([{ scheme:'dot-lab', privileges:{standard:true,secure:true,supportFetchAPI:true} }, { scheme: 'dot-plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const BAR_H = 81;                // row 1 (38) + row 2 (42) + hairline (1); must equal --bar-h in shell/shell.css
const BOOKMARKS_H = 28;           // the optional bookmarks bar (row 3): --bar-h is 109px under :root.bmbar
const DOCK_W = 400;               // the chat side panel (16.9), right of the tab area
if (SMOKE || SHOT) Object.assign(require('electron').shell, { openExternal: async () => {}, showItemInFolder: () => {} });
const SHOT_ARG = SHOT ? process.argv[SHOT_AT + 1] : undefined;
const SHOT_DIR = SHOT_ARG && !SHOT_ARG.startsWith('-') ? path.resolve(process.cwd(), SHOT_ARG) : null;
/** --profile=<id>: open that profile's window (17.3.3; tests use it). */
// §283: Epoch's own flags come before a `--`; after it (Windows link and file associations) every argument is a link or a file.
const flagArgs = argv => { const i = argv.indexOf('--'); return i < 0 ? argv : argv.slice(0, i); };
const profileArg = argv => (flagArgs(argv).find(a => typeof a === 'string' && a.startsWith('--profile=')) || '').slice('--profile='.length) || null;
const PROFILE_ARG = profileArg(process.argv);
/** --import-keys <path> (or =<path>): the owner's own .env file to import once. Chromium may reorder a second instance's argv,
    so the path is the last plain argument after the flag. '' = the flag without a path; null = no flag. */
function importArg(argv, cwd) {
  argv = flagArgs(argv);
  const i = argv.findIndex(a => a === '--import-keys' || (typeof a === 'string' && a.startsWith('--import-keys=')));
  if (i < 0) return null;
  let f = argv[i].startsWith('--import-keys=') ? argv[i].slice('--import-keys='.length)
    : argv.slice(i + 1).filter(a => typeof a === 'string' && a && !a.startsWith('-')).pop();
  if (!f) return '';
  if (f === '~' || f.startsWith('~/')) f = path.join(os.homedir(), f.slice(1)); // a quoted ~ the shell did not expand
  return path.resolve(cwd || process.cwd(), f);
}
const IMPORT_ARG = importArg(process.argv);
const SMOKE_TIMEOUT_MS = app.runningUnderARM64Translation ? 300000 : 15000; // §337: under Rosetta and load, the shell can take over a minute
const SHOT_TIMEOUT_MS = process.argv.includes('--motion') ? 1800000 : 900000; // 269 scenes on a loaded 16 GB machine
// --shot renders every view offscreen at 2x: capturePage then needs no visible window, and also works where the
// window server is out of reach (a real but invisible window fails there with "display surface not available").
const OFFSCREEN = SHOT ? { offscreen: { deviceScaleFactor: 2 } } : {};
const CONFIRM_TIMEOUT_MS = 60000; // unanswered agent:confirm counts as "no"
const MAX_STR = 4000;
const PROMPT_TIMEOUT_MS = 60000;  // unanswered prompt:ask counts as its safe choice
// cards the chat (and lab) page shows too and may answer: lab consent, "Work in background tabs?", "Keep these tabs"
const MIRRORED = kind => kind.startsWith('lab') || kind === 'background' || kind === 'ghosts' || kind === 'tab-edits' || kind === 'action';
const CODES = new Set(['forbidden', 'bad-input', 'command', 'blocked-url', 'no-tab', 'no-home', 'unknown-command',
  'timeout', 'no-key', 'busy', 'api', 'refused', 'step-limit', 'unknown-id', 'internal', 'stopped', 'no-keychain', 'key-in-text',
  'no-page', 'no-model', 'cancelled', 'not-found',
  'quota', 'paused', 'not-approved', 'expired', // pass 4 (ARCHITECTURE.md 16)
  'locked', 'no-touch-id', 'no-window', 'hidden-command', // pass 4.5 (17.11)
  'incognito']); // pass D1 (25.2): refused in an incognito window
const KEYISH = history.KEYISH; // sk-ant-…, sk-proj-…, sk-or-v1-…, gsk_…, xai-…, AIza…, pplx-…, fw_…, hf_…
const KEY_GUARDED = new Set(['nav:go', 'tabs:new', 'agent:ask', 'agent:do', 'agent:steer', 'omni:suggest', 'chat:send', 'chat:steer', 'chat:bar', 'ghosts:steer', 'takeover:hand-back', 'looks:change', 'widget:generate', 'dashboard:generate', 'watch:pick', 'tabs:act', 'groups:update', 'recall:search', 'recall:suggest', 'write-ai:rewrite', 'write-ai:space', 'media:transcribe', 'media:speak', 'media:see', 'media:generate-image', 'media:edit-image', 'image:generate', 'image:edit', 'image:save-library', 'image:card-action', 'notes:copy']); // a pasted key must not become a search, a prompt or a note
const KEY_IN_TEXT = { ok: false, error: 'key-in-text', message: 'that looks like an API key · use /key' };
const FORBIDDEN = { ok: false, error: 'forbidden' };
const SECTIONS = new Set(['profiles', 'links', 'search', 'shortcuts', 'looks', 'plugins', 'startpage', 'downloads', 'browsing', 'blocking', 'permissions', 'sidebar', 'apps', 'ai', 'spending', 'usage', 'chat', 'ghost', 'vault', 'wallet', 'import', 'agents', 'privacy', 'clear', 'widgets', 'skills', 'routines', 'extensions', 'memory', 'recall', 'backup', 'about', 'accounts', 'media', 'lab', 'visualizer']); // settings:open {section}: the settings page scrolls there (#hash)
// pass FS (ARCHITECTURE.md 28): cards that cannot wait behind a page in full screen (it ends first); every other card waits
const URGENT = new Set(['action', 'cap', 'steps', 'takeover']);
const FS_WORLD = 1008; // isolated world for the one constant full-screen snippet (1001 agent … 1007 picture in picture, 1010 watch)
const FS_EXIT = 'document.fullscreenElement && void document.exitFullscreen().catch(() => {}); true';

// Test modes never touch the real session, keys or cookies: a throwaway profile, set before the app is ready.
if (SMOKE || SHOT) {
  const external = require('electron').shell;
  external.openExternal = async () => {}; external.showItemInFolder = () => {}; external.openPath = async () => '';
  const given = process.env.EPOCH_TEST_USER_DATA; // e2e's relaunch check reuses its own throwaway folder; the caller removes it
  const tmp = given || fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-test-'));
  app.setPath('userData', tmp);
  // and never the real Downloads folder: the default download folder is inside the throwaway profile
  fs.mkdirSync(path.join(tmp, 'downloads'), { recursive: true });
  app.setPath('downloads', path.join(tmp, 'downloads'));
  // and never the real Keychain: safeStorage (keys.bin) and cookie encryption use Chromium's fixed test key instead
  app.commandLine.appendSwitch('use-mock-keychain');
  // a main-process error is written out, never a modal "JavaScript error" box that would hang a hidden test run
  process.on('uncaughtException', e => process.stderr.write(`uncaught: ${(e && e.stack) || e}\n`));
  if (!given) process.on('exit', () => {
    // The test runner's immediate exit skips the normal window-close flush.
    // Settle the last visit before its disposable directory goes away.
    history.flushAll();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    // Chromium writes profile files while it shuts down, after this runs: a detached shell removes the folder once we are gone
    try { require('node:child_process').spawn('/bin/sh', ['-c', 'sleep 2; rm -rf "$0"', tmp], { detached: true, stdio: 'ignore' }).unref(); } catch {}
  });
}

// One Epoch per userData (17.3.3): a second launch hands its --profile to the running app, which opens or focuses it.
// Test modes skip the lock: e2e's relaunch child reuses the folder of a harness that is still running.
const pendingLinks = [];
let started = false; // startup has opened its first window or site app: links go straight to the router
app.on('open-url', (e, url) => {
  e.preventDefault();
  if (!require('./pages/link-rules').webUrl(url)) return;
  if (started) navigation.external(profiles.lastUsed(), url).catch(() => {});
  else if (pendingLinks.length < 32) pendingLinks.push(url);
});
// §185: macOS lists Epoch as a possible default browser only because it also opens web pages; one opened from Finder lands in a tab
const pendingFiles = [];
const WINDOWS = process.platform === 'win32';
const windowsFiles = (argv, cwd = process.cwd()) => WINDOWS ? argv.slice(1)
  .filter(arg => !arg.startsWith('-') && !/^[a-z][a-z0-9+.-]*:\/\//i.test(arg) && /\.(?:html?|xhtml)$/i.test(arg))
  .map(arg => path.resolve(cwd, arg)).slice(0, 32) : [];
const winOverlay = P => {
  const { nativeTheme } = require('electron');
  const { tokens, layout } = plugins.look(P, new Date(), nativeTheme.shouldUseDarkColors);
  return { color: tokens.bg || '#09090a', symbolColor: tokens.fg || '#ecebe6', height: layout.verticalTabs ? 44 : layout.compact ? 34 : 38 };
};
app.on('open-file', (e, file) => {
  e.preventDefault();
  if (typeof file !== 'string' || !/\.(?:html?|xhtml)$/i.test(file)) return;
  if (started) lastWindow().then(W => { if (W) openFiles(W, [file]); }).catch(() => {});
  else if (pendingFiles.length < 32) pendingFiles.push(file);
});
// §283: a second launch (on Windows, every clicked link or file) waits until startup can route it, instead of being dropped
let secondInstance = null;
const pendingInstances = [];
app.on('second-instance', (_e, argv, cwd) => { if (argv.includes(wakeFlag)) return; if (secondInstance) secondInstance(argv, cwd); else if (pendingInstances.length < 8) pendingInstances.push([argv, cwd]); });

// Web tabs present themselves as the Chrome they are: sites (Google sign-in among them) refuse browsers that say "Electron".
// Like Chrome since its user-agent reduction, the version is the major only (Chrome/156.0.0.0): castLabs' build is a pre-branch 156.
app.userAgentFallback = require('./google-signin').chromeUserAgent(app.userAgentFallback);
app.commandLine.appendSwitch('disable-blink-features', [app.commandLine.getSwitchValue('disable-blink-features'), 'AutomationControlled'].filter(Boolean).join(','));

let ctx = null;            // the app-wide module context (set in whenReady; handlers read it at call time)
const pctxs = new Map();   // profile id -> its profile-bound context (17.2); an incognito one goes when its window closes
let first = null;          // the launch window's record (smoke, shot and e2e drive it)
const windows = new Map(); // profile id -> its CURRENT W (27.3): { profile, win, shellView, tabs, dock, dockOpen, overlayOpen, barH, prompts, … }
const allW = new Set();    // every open window record, in open order (a profile may have several, 27.3)
const winOrder = [];       // frontmost at end; updated on open, focus, setCurrent and close (§311)
const MAX_WINDOWS = 8;     // windows of one profile
const Wof = P => (P && windows.get(P.id)) || null;
/** P's open windows, in open order. */
const windowsOf = P => (P ? [...allW].filter(W => W.profile.id === P.id) : []);
function refreshTabSearch(source, includeSource = false) {
  // Send an invalidation, never tab data. Only a bar with search open reads the results.
  for (const W of allW) if ((includeSource || W !== source) && W.tabSearchResults && W.profile === source.profile) send(W, 'tabs:search-changed', {});
}
const bumpOrder = W => { if (!W || !allW.has(W)) return; const i = winOrder.indexOf(W); if (i >= 0) winOrder.splice(i, 1); winOrder.push(W); };
/** W is its profile's current window: profiles.windowOf, tabs.of, Wof and every pctx call name it (27.3). */
function setCurrent(W) {
  const P = W.profile, was = windows.get(P.id);
  windows.set(P.id, W);
  bumpOrder(W);
  if (W.tabs) tabs.setCurrent(W.tabs);
  profiles.bindWindow(P, W);
  if (menuProfile !== P.id && Menu.getApplicationMenu()) buildMenu(W);
  if (was && was !== W && W.tabs) { try { looks.refresh(P); } catch {} } // the profile's look, applied to the window now in use
}
function focusWindow(W) {
  if (!alive(W)) return;
  if (allW.has(W) && W.tabs) setCurrent(W);
  bumpOrder(W);
  if (!SMOKE && !SHOT) { if (W.win.isMinimized()) W.win.restore(); W.win.focus(); }
}
let quitting = false;      // before-quit: each profile's windows are saved once, all of them (27.3)
let quitReady = false;     // nothing is left to ask or stop: the quit goes through (§447)
const quitSaved = new Set();
/** The window the deprecated unscoped ctx calls use: the most recently focused profile's, else any open one. */
const fallbackW = () => Wof(profiles.fallback()) || windows.values().next().value || null;
const siteAppWindow = f => !!f && [...require('./site-apps').live.values()].some(r => r.win === f);
/** Menu accelerators act on the focused window, else on the last-used profile's. */
function focusedW() {
  const f = BaseWindow.getFocusedWindow();
  for (const W of allW) if (W.win === f) return W;
  if (siteAppWindow(f)) return null; // 68: a focused site app never steers a hidden browser window
  return Wof(profiles.lastUsed()) || fallbackW();
}
const alive = W => !!W && !!W.win && !W.win.isDestroyed();
const wantBarH = P => { try { const l = plugins.look(P, new Date(), require('electron').nativeTheme.shouldUseDarkColors); return (l.layout.verticalTabs ? 45 : l.layout.compact ? 72 : Math.max(BAR_H, parseInt(l.tokens['bar-height']) || BAR_H)) + ((settings.of(P).get('bookmarks') || {}).bar && !require('./presentation').onFor(P) ? BOOKMARKS_H : 0); } catch { return BAR_H; } }; // §199: no bookmarks row while presenting

/** Opens P's window, or focuses its current one when it is open. profiles.open unlocks first. */
function openWindow(P) {
  const W = Wof(P);
  if (alive(W)) { if (!SMOKE && !SHOT) W.win.focus(); return W; }
  return createWindow(P);
}

/**
 * The tab pass (27.3) / §311: another window of P, with no session restore; fill(m) puts tabs in its TabManager (tab-actions moves
 * them there), a home tab when it put none. The new window becomes P's current one. Never for incognito. opts.bounds sets exact frame.
 */
function newWindow(P, fill, opts = {}) {
  if (!P || P.incognito) return { ok: false, error: 'incognito', message: 'not in an incognito window' };
  if (!windowsOf(P).length) return { ok: false, error: 'no-window', message: 'open this profile first' };
  if (windowsOf(P).length >= MAX_WINDOWS) return { ok: false, error: 'bad-input', message: `a profile has at most ${MAX_WINDOWS} windows` };
  if (typeof fill !== 'function') return { ok: false, error: 'bad-input' };
  const W = createWindow(P, { fill, bounds: opts?.bounds });
  setCurrent(W);
  if (!SMOKE && !SHOT) W.win.focus();
  return { ok: true };
}
/** §311: Open a fresh Epoch window for P (or its base profile when invoked from incognito). */
function openNewWindow(P) {
  const target = P?.incognito ? profiles.base(P) : P;
  if (!target) return { ok: false, error: 'no-window', message: 'open a profile first' };
  if (!windowsOf(target).length) { openWindow(target); return { ok: true }; }
  return newWindow(target, () => {});
}

const WINDOW_FILE = 'window.json'; // §447: where a profile's last closed window was
/** A window's place on a screen that is there, never smaller than Epoch's least size. */
function onScreen({ x, y, width, height }) {
  const area = require('electron').screen.getDisplayMatching({ x, y, width, height }).workArea;
  const w = Math.min(Math.max(760, width), area.width), h = Math.min(Math.max(480, height), area.height);
  return { width: w, height: h, x: Math.max(area.x, Math.min(area.x + area.width - w, x)), y: Math.max(area.y, Math.min(area.y + area.height - h, y)) };
}
/** Beside the front window, else where this profile's last one closed; null: the first window ever. */
function usualFrame(P, W) {
  const front = winOrder.filter(x => x !== W && alive(x)).at(-1);
  if (front) { const b = front.win.getNormalBounds(); return onScreen({ ...b, x: b.x + 28, y: b.y + 28 }); }
  const b = require('./store').readJson(path.join(profiles.base(P).dir, WINDOW_FILE), 4096);
  return b && [b.x, b.y, b.width, b.height].every(Number.isSafeInteger) ? { ...onScreen(b), maximized: b.maximized === true } : null;
}
/** Asks before running downloads are lost. @returns {boolean} true: go on without them */
function dropDownloads(n, verb, win) {
  const o = { type: 'question', buttons: [verb, 'Keep downloading'], defaultId: 1, cancelId: 1, message: `${verb} and cancel ${n} ${n === 1 ? 'download' : 'downloads'}?` };
  const { dialog } = require('electron');
  return !n || (win ? dialog.showMessageBoxSync(win, o) : dialog.showMessageBoxSync(o)) === 0;
}
/** What a closing window leaves on disk: its profile's tabs, lists and the window's place. */
function saveOnClose(W) {
  const P = W.profile;
  clearTimeout(W.saveTimer); W.saveTimer = null;
  if (P.incognito) return; // pass D1 (25.4): nothing of an incognito window is saved
  // 27.3: quitting saves every window of P once; closing one of several leaves its tabs out
  if (quitting) { if (!quitSaved.has(P.id)) { quitSaved.add(P.id); saveSession(P); } }
  else saveSession(P, W);
  for (const mod of [history, bookmarks]) {
    try { if (mod.of.has(P.id)) { const s = mod.of(P); if (s.flush) s.flush(); } } catch (e) { process.stderr.write(`not saved: ${e.code || e.message}\n`); }
  }
  try { require('./store').writePrivate(path.join(P.dir, WINDOW_FILE), JSON.stringify({ v: 1, ...W.win.getNormalBounds(), maximized: W.win.isMaximized() })); } catch {} // a full disk costs only the place
}

/** opts.fill(m): a new window's tabs (newWindow); opts.body: a saved window's tabs (27.4); neither: P's session file. */
function createWindow(P, { fill, body, bounds } = {}) {
  const W = { profile: P, win: null, shellView: null, tabs: null, dock: null, dockOpen: false, ghostView: null, ghostsOpen: false, overlayOpen: false, barH: BAR_H,
    memory: require('./w6-memory'), viewPrefs: OFFSCREEN, barRevealed: false, railRevealed: false, barHeld: false, barNote: false, barRow: false, sideTabs: false, prompts: new Map(), shellReady: null, saveTimer: null, live: new Set(), pending: new Map(),
    agentTabs: new Set(), winFs: false, fsTarget: null, fsOwned: false }; // pass FS (28): macOS full screen now, what Epoch asked for, entered for a page; per window
  const firstOfP = !windowsOf(P).length;
  const crashed = firstOfP && require('./recovery').begin(P);
  W.safeMode = firstOfP && require('./launch-guard').safe(); // §207: two launches in a row never finished starting
  W.recoveryPending = (crashed || W.safeMode) && !SMOKE && !SHOT;
  allW.add(W);
  bumpOrder(W);
  const hasBounds = bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y);
  const { maximized = false, ...frame } = hasBounds
    ? { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.max(760, Math.round(bounds.width || 1280)), height: Math.max(480, Math.round(bounds.height || 820)) }
    : usualFrame(P, W) || { width: 1280, height: 820 };
  const win = W.win = new BaseWindow({
    ...frame, minWidth: 760, minHeight: 480,
    backgroundColor: '#09090a', show: !SMOKE && !SHOT, title: titleOf(P), fullscreenable: !SMOKE && !SHOT, // a test never fullscreens a real window
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 13 } } : WINDOWS ? { titleBarStyle: 'hidden', titleBarOverlay: winOverlay(P), autoHideMenuBar: true } : {})
  });

  if (maximized && !SMOKE && !SHOT) win.maximize();

  const shellView = W.shellView = new WebContentsView({
    webPreferences: { ...OFFSCREEN, preload: path.join(__dirname, 'preload-shell.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  shellView.setBackgroundColor('#00000000'); // the page paints only the bar; the rest is see-through for the overlay
  win.contentView.addChildView(shellView);
  const swc = shellView.webContents;
  profiles.tag(swc, P);
  looks.attach(swc, P, 'shell'); // 17.3.2: every IPC resolves its profile from the sender
  win.on('blur', () => require('./phone').invalidate(W));
  win.on('focus', () => { require('./phone').update(W, true); if (allW.has(W) && W.tabs) setCurrent(W); bumpOrder(W); profiles.setLast(P); syncMenu(); });
  // pass FS: macOS full screen (the green button, View › Enter full screen, ⌃⌘F, or Epoch for a page's full screen)
  win.on('enter-full-screen', () => { W.winFs = true; if (W.fsTarget === true) W.fsTarget = null; layout(W); syncMenu(); });
  win.on('leave-full-screen', () => {
    W.winFs = false;
    if (W.fsTarget !== true) { // (true: Epoch asked to enter again meanwhile, and macOS runs that next)
      const asked = W.fsTarget === false;
      W.fsTarget = null; W.fsOwned = false;
      if (!asked) endPageFs(W); // the owner left full screen during a page's full screen: the page leaves it too
    }
    layout(W); syncMenu();
  });
  swc.on('will-navigate', e => e.preventDefault());
  swc.on('will-redirect', e => e.preventDefault());
  swc.setWindowOpenHandler(() => ({ action: 'deny' }));
  W.shellReady = new Promise(resolve => swc.on('did-finish-load', () => {
    send(W, 'tabs:update', W.tabs.list());
    send(W, 'tab:active', { id: W.tabs.activeId() });
    send(W, 'ghosts:view', { open: W.ghostsOpen });
    layout(W); // restore persisted layout after the renderer's event listeners are ready
    for (const p of W.prompts.values()) send(W, 'prompt:ask', p.ask); // a reloaded bar shows what still waits
    resolve();
  }));
  if (!SMOKE && !SHOT) require('./launch-guard').watch(swc, () => alive(W));
  // The bar's renderer died: a dead full-window overlay would block every click, so shrink it and bring the bar back.
  swc.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || !alive(W)) return;
    require('./welcome-example').end(W);
    require('./feedback').closeWindow(W);
    W.overlayOpen = false; W.welcomeModal = false; swc.setIgnoreMenuShortcuts(false);
    layout(W);
    setImmediate(() => { if (!swc.isDestroyed()) swc.reload(); });
  });
  swc.loadFile(path.join(__dirname, 'shell', 'index.html')).catch(e => process.stderr.write(`shell load failed: ${e.message}\n`));

  W.barH = wantBarH(P);
  W.phasePrefs = OFFSCREEN;
  const m = W.tabs = tabs.createManager({
    win, barHeight: W.barH, viewPrefs: OFFSCREEN, profile: P, spaces: spaces.of(P),
    onChange: s => { visualizer.muteChanged(W); visualizer.sync(W, s); W.readAloudLayout?.(); send(W, 'tabs:update', s); refreshTabSearch(W); require('./home-themes').soundChanged(W); require('./phone').update(W); require('./media-player').refresh(W); saveSoon(W); if (!P.incognito && W.tabs) require('./resume').of(P).schedule(() => resumeSnapshot(P)); setImmediate(() => { if (alive(W)) dashboards.syncBackground(P); }); require('./recall').seen(W); require('./captions').layout(W); },
    onActive: id => {
      require('./google-signin').activeChanged(W, id);
      visualizer.depart(W);
      W.chatViewerLayout?.();
      navigation.changed(W);
      if (W.ghostsOpen) setGhosts(W, false);
      send(W, 'tab:active', { id }); require('./phone').update(W); require('./media-player').refresh(W);
      if (m.list().tabs.some(t => t.id === id && tabs.SHELL_PAGES.includes(t.internal))) setImmediate(() => {
        if (alive(W) && m.activeId() === id) focusShell(W, 'internal-page');
      });
      ownerFill.close(win); // 42: the suggestion list belongs to the tab that was showing
      try { pip.arrive(P, id); } catch {} // pass D1: back on a tab whose video popped out by itself
      try { extensions.activated(P, m, id); } catch {} // 31: chrome.tabs.onActivated and the bar's badges
      setImmediate(() => { if (alive(W)) { dashboards.syncBackground(P); pluginHost.refresh(P); ghost.paint(); } }); // a start page that was hidden or shown hears it; ghosts paint only under their panel
      if (W.dockOpen && m.list().tabs.some(t => t.id === id && t.internal === 'chat')) setDock(W, false); // expanded: the chat tab replaces the panel
    },
    raiseShell: () => raiseShell(W), // re-adding moves it to the top
    onSlash: () => focusShell(W, 'command', '/'),
    onDashboardDefault: id => { const d=dashboards.of(P).get(id);if(d){W.dashboardId=d.id;W.dashboardName=d.slug;} },
    onVisit: v => { if (!P.incognito) history.of(P).add(v); if (v.url !== 'about:blank') require('./trail').sync(P, v.tabId, m.stepsOf(v.tabId)); }, // trail: §182, memory only; a tab passes through about:blank on its way to Home or a file   // pass D1: an incognito window records nothing
    onTitle: v => { if (!P.incognito) history.of(P).title(v); },
    titleOf: (space, url) => (P.incognito ? '' : history.of(P).titleOf(space, url)), // a restored tab's title before it loads
    // pass D1 (25.2): picture in picture and cosmetic filtering watch each tab; auto PiP when one stops showing; the shield's state
    // the disposers run in tabs.detach (a surfaced ghost going back to being a ghost): no scriptlets (33), no chrome.tabs (31)
    onWebContents: (id, wc, { tour = false } = {}) => { if (tour) return blocker.watch(P, id, wc); if (require('./local-file-session').isSession(wc.session)) return; const stopVisualizer = visualizer.watch(W, id, wc); const readVoice = require('./read-aloud').watch(W, id, wc); const media = require('./media-player').watch(W, wc, { tabId: id }); const n = navigation.watch(W, id, wc), r = reading.watch(P, id, wc, (ch, data) => send(W, ch, data)), styles = require('./site-styles').watch(P, id, wc, (ch, data) => send(W, ch, data), W.tabs); pip.watch(P, id, wc); safeBrowsing.watch(P, wc); const x = extensions.watch(P, id, wc, win), b = blocker.watch(P, id, wc), sw = require('./site-switches').watch(P, wc), pr = require('./presentation').watch(W, wc); return () => { stopVisualizer(); readVoice(); media(); n.dispose(); r(); styles(); x(); sw(); pr(); if (typeof b === 'function') b(); }; },
    onDeactivate: id => { navigation.capture(W, id); pip.leave(P, id, visualizer.pictureFor); },
    onOpenLink: (id, url, disposition) => navigation.popup(W, id, url, disposition),
    onExternalApp: (t, url, frame) => require('./external-apps').request(W, t, url, frame).catch(() => {}),
    onVisibility: () => limiter.throttle(),
    blockingOf: url => blocker.blockingFor(P, url),
    blockingPaused: (wc, url) => blocker.pausedFor(P, wc, url),
    onSplit: state => { send(W, 'split:update', { split: state || null }); ghost.paint(); }, // ghosts under the panel follow its pane
    onFullscreen: (id, on) => pageFullscreen(W, id, on), // pass FS (28)
    onFullscreenEnd: () => endPageFs(W),
    // autofill watches for sign-in forms; takeover's See mode records navigations and re-injects its recorder (17.6.6)
    onNavigated: (id, url) => { if (require('./local-file-session').isSession(m.wcOf(id)?.session)) return; navExtras.onNavigated(id, url, P); require('./highlights').onNavigated(id, url, P, m); autofill.onNavigated(id, url, P); takeover.onNavigated(id, url, P); },
    // only native clicks/keys in the task's visible page pause it; the same input opens the owner's autofill list (42)
    onInput: (id, i) => { takeover.onOwnerInput(id, i, P, m); if (require('./local-file-session').isSession(m.wcOf(id)?.session)) return; autofill.onOwnerInput(id, i, P); ownerFill.onInput(id, i, { P, tabs: m, win, prefs: OFFSCREEN }); },
    onHomeReady: id => { startPage.apply(P, id); visualizer.sync(W); },
    onSpaceChange: (from, to) => { if (!require('./home-themes').usesHost(P)) pluginHost.startTransition(P, from, to); },
    onDashboard: (from, to) => pluginHost.startTransition(P, from, to), // 17.8.3: the profile's start-page prefs on every home load
    onContextMenu: (id, params) => { navExtras.onContextMenu(id, params, P).catch(() => {}); },
    onCrashed: d => require('./recovery').log(P, d.reason, d.exitCode),
    onHung: async id => { const choice = await prompt(W, { kind: 'hung', origin: 'Epoch', text: 'This tab is not responding', choices: [{ id: 'wait', label: 'Wait' }, { id: 'reload', label: 'Reload' }], safe: 'wait' }); if (choice === 'reload') m.reload(id); },
    onClosed: c => { if (c?.id != null) require('./trail').forget(P, c.id); navExtras.onClosed(c, P); }
  });
  require('./home-themes').bindWindow(P, win);
  m.setSearchTemplate(settings.of(P).searchTemplate()); // each window searches with its own profile's engine
  if (firstOfP) setCurrent(W); // a further window becomes current when it is focused or used (27.3)
  swc.on('before-input-event', (e, i) => {
    if (i.type === 'keyDown' && i.key === 'Escape' && pluginHost.endTransition(P, 'skip', W)) e.preventDefault();
  });
  win.on('resize', () => layout(W));
  // 'close' fires for the red button and for Cmd+Q while the tabs are still alive
  visualizer.bind(W);
  win.on('close', e => {
    visualizer.close(W, false);
    const editors = [...m.internalContents('docs'), ...m.internalContents('draw'), ...m.internalContents('chat'), ...[W.notesView?.webContents].filter(wc => wc && !wc.isDestroyed() && !wc.isCrashed())];
    // §447: closing the last private window loses what it is still downloading. W.quiet: Epoch closes it (its profile
    // locked, or is being deleted), and nothing may hold it open.
    if (P.incognito && !quitting && !W.quiet && !W.downloadsDropped && windowsOf(P).length === 1 && downloads.of.has(P.id)) {
      if (!dropDownloads(downloads.of(P).running(), 'Close', win)) { e.preventDefault(); return; }
      W.downloadsDropped = true;
    }
    if (!W.docsSaved && (editors.length || m.mayLeavePages())) {
      e.preventDefault();
      // the web pages first, for the owner may stay; then the notes and drawings save
      W.docsLeaving ||= (async () => {
        const left = W.quiet || await m.leavePages(undefined, () => focusWindow(W)) || W.quiet, ok = left && await require('./docs').beforeLeave(editors);
        W.docsLeaving = null;
        if (ok) { if (!win.isDestroyed()) { W.docsSaved = true; win.close(); } return; }
        W.downloadsDropped = false; // it stays, so the next close asks about its downloads again
        if (quitting) app.emit('quit-cancelled');
        quitting = quitReady = false; quitSaved.clear(); // §175: the next quit saves every window again
        if (left && !SMOKE && !SHOT && !win.isDestroyed()) require('electron').dialog.showMessageBox(win, { type: 'warning', message: 'A note could not be saved', buttons: ['OK'] });
      })();
      return;
    }
    // 155: a reply's encrypted save still in flight finishes first (once per window, at most five seconds), or its last message is lost
    if (!W.chatsFlushed && !P.incognito && chatStore.of.has(P.id) && chatStore.of(P).saving?.()) {
      e.preventDefault(); W.chatsFlushed = true;
      chatStore.of(P).flush().then(() => { if (!win.isDestroyed()) win.close(); });
      return;
    }
    require('./welcome-example').end(W);
    saveOnClose(W);
  });
  // §447: Windows is signing out or shutting down and waits for no answer: save as a quit would, so the next launch is no crash
  if (WINDOWS) win.on('session-end', () => { quitting = true; require('./launch-guard').quitting(); saveOnClose(W); require('./recovery').clean(P); });
  win.on('closed', () => closeWindow(W));
  layout(W);
  let later = [];
  if (fill) { try { fill(m); } catch (e) { process.stderr.write(`new window: ${e.message}\n`); } if (m.activeId() == null) m.create(); }
  else if (body) restore(m, body);
  else {
    const saved = tabSession.loadAll(P.dir, m.spaces.ids());
    if (W.recoveryPending) {
      offerRecovery(W, saved);
    } else { restore(m, saved); later = Array.isArray(saved.windows) ? saved.windows : []; }
  }
  if (firstOfP) {
    require('./routines').opened(P);
    clearScheduleTray();
    // what pass 4 read at launch, per profile now: its own keys, vault, chats and downloads list (each loads itself)
    keys.loadProfile(P);
    for (const mod of [vault, chatStore, downloads]) { try { mod.of(P); } catch (e) { process.stderr.write(`profile store not opened: ${e.code || e.message}\n`); } }
  }
  // 27.4: the profile's other saved windows come back too; the first one stays in front
  for (const b of later.slice(0, MAX_WINDOWS - 1)) { try { createWindow(P, { body: b }); } catch (e) { process.stderr.write(`window not restored: ${e.message}\n`); } }
  if (later.length && !SMOKE && !SHOT) win.focus();
  return W;
}

/** The fixed Home is the landing page. Any other tab belongs to the owner, even while the question is open. */
async function offerRecovery(W, saved) {
  const P = W.profile, m = W.tabs;
  W.recoveryPending = true;
  m.create();
  await W.shellReady;
  if (!alive(W)) return;
  const bodies = [saved, ...(saved.windows || [])];
  const count = bodies.reduce((n, b) => n + Object.values(b.spaces || {}).reduce((k, a) => k + a.length, 0), 0);
  const title = W.safeMode ? 'Safe mode · Extensions off' : 'Epoch quit unexpectedly';
  if (!count) {
    W.recoveryPending = false;
    if (W.safeMode) send(W, 'ui:echo', { text: title });
    saveSoon(W);
    return;
  }
  const choices = [
    { id: 'restore', label: count === 1 ? 'Restore tab' : 'Restore ' + count.toLocaleString() + ' tabs' },
    ...(count > 1 ? [{ id: 'review', label: 'Choose tabs…' }] : []),
    { id: 'skip', label: 'Save in Resume' }
  ];
  const names = Object.fromEntries(m.spaces.list().map(s => [s.id, s.name]));
  const choice = await prompt(W, { kind:'recovery', origin:'Session recovery', text:title, choices, safe:'skip' }, { timeoutMs:0 });
  if (!alive(W)) {
    // The last window leaves the original session file in place. If another
    // remains open, its next save needs the same protection as choosing Later.
    if (!quitting && choice === 'skip' && windowsOf(P).length) require('./resume').of(P).defer(saved, names);
    return;
  }
  W.recoveryPending = false;
  if (choice === 'restore' && windowsOf(P).length + bodies.length - 1 <= MAX_WINDOWS) {
    restore(m, saved);
    for (const body of bodies.slice(1)) createWindow(P, { body });
  } else if (choice !== 'cleared') {
    // Defer before scheduling a new session write. If the owner opened other
    // windows while deciding, never exceed the limit or drop the remainder.
    const store = require('./resume').of(P);
    const ok = store.defer(saved, names);
    if (choice !== 'skip') m.openInternal('resume');
    if (!ok) send(W, 'ui:echo', { text:'Previous session kept · Check disk space to save new tabs' });
    else if (choice === 'restore') send(W, 'ui:echo', { text:'Window limit reached · Choose tabs in Resume' });
    else if (choice === 'skip') send(W, 'ui:echo', { text:'Previous tabs saved in Resume' });
    for (const w of windowsOf(P)) sendTo(w, 'resume', 'resume:changed', {});
  }
  saveSoon(W);
}

/**
 * Per-space restore (14.6, 17.3.7, 25.5, 27.4): each space's saved tabs in order (each loads when first shown), its pinned
 * tabs and groups, its active tab and split pairs, then the saved current space.
 */
function restore(m, body = {}) {
  const { HOME_LABEL, isHomeUrl } = require('./tabs');
  const activity = [];
  for (const [space, list] of Object.entries(body.spaces || {})) {
    if (!m.spaces.has(space) || !Array.isArray(list) || !list.length) continue;
    const ids = list.map(t => t.url === HOME_LABEL || isHomeUrl(t.url) ? null : m.create({ url: t.url, owner: false, fileRoots: require('./local-file-session').restoreRoots(t.fileRoots, t.url), history: t.history, lastUsedAt: t.lastUsedAt, lastActiveAt: t.lastActiveAt, activate: false, space, lazy: true }));
    list.forEach((t, i) => activity.push({ id: ids[i], lastUsedAt: t.lastUsedAt, lastActiveAt: t.lastActiveAt }));
    list.forEach((t, i) => { if (ids[i] != null && t.pinned === true) m.pin(ids[i], true); });
    ((body.groups && body.groups[space]) || []).forEach((g, gi) => {
      const mine = ids.filter((id, i) => id != null && list[i].group === gi);
      if (mine.length) m.group(mine, { name: g.name, color: g.color, collapsed: g.collapsed === true });
    });
    const selected = list.findIndex(t => t.active);
    m.restoreActive(space, selected >= 0 ? ids[selected] : null);
    for (const p of (body.splits && body.splits[space]) || []) if (ids[p.a] != null && ids[p.b] != null) m.split(ids[p.a], ids[p.b], { ratio: p.ratio, activate: false });
  }
  m.setSpace(m.spaces.has(body.current) ? body.current : m.spaces.defaultId(), { restore: true });
  m.restoreActivity(activity);
}

/** P's window is gone: its runs, cards, ghosts and tasks end, its pages close, and a locked profile locks again. */
function closeWindow(W) {
  visualizer.close(W, false);
  require('./welcome-example').end(W, false);
  require('./feedback').closeWindow(W);
  const P = W.profile;
  require('./chat-viewer').closeWindow(W);
  navigation.dispose(W);
  require('./phone').invalidate(W);
  require('./media-player').dispose(W);
  require('./captions').closeWindow(W);
  require('./read-aloud').dispose?.(W);
  sidebar.dispose(W);
  if (!P.incognito && windowsOf(P).length === 1) require('./recovery').clean(P);
  ghost.panelClosed(W.tabs);
  require('./image-actions').close(W);
  require('./page-selection').closeWindow(W); require('./sketch-page').closeWindow(W); require('./live-tile').closeWindow(W);
  if (dragTarget === W) clearDragPreview();
  allW.delete(W);
  refreshTabSearch(W);
  { const oi = winOrder.indexOf(W); if (oi >= 0) winOrder.splice(oi, 1); }
  const rest = windowsOf(P).filter(x => x.tabs);
  if (windows.get(P.id) === W) { if (rest.length) setCurrent(rest[rest.length - 1]); else windows.delete(P.id); }
  for (const c of W.live) c.abort();
  for (const resolve of [...W.pending.values()]) resolve(false);
  for (const p of [...W.prompts.values()]) p.finish(p.ask.safe);
  if (rest.length) { // 27.3: P keeps another window, so only this one goes; its stores, ghosts, tasks and lock stay
    try { pluginHost.endTransition(P, 'closed', W); pluginHost.closePreview(P); dashboards.closeBackground(P); } catch {}
    try { W.tabs.dispose(); } catch {}
    for (const v of [W.shellView, W.dock, W.ghostView, W.tabRail]) { try { if (v && !v.webContents.isDestroyed()) v.webContents.close(); } catch {} }
    return;
  }
  try { require('./lab').close(P); widgetService.close(P); dashboards.closeBackground(P); } catch {}
  try { pluginHost.closeProfile(P); } catch {}
  const scheduled = quitting ? null : require('./routines').profileClosed(P);
  try { ghost.closeAll(P, scheduled?.ghosts); } catch {}
  try { takeover.endProfile(P, scheduled?.tasks); } catch {}
  try { W.tabs.dispose(); } catch {}
  for (const v of [W.shellView, W.dock, W.ghostView, W.tabRail]) { try { if (v && !v.webContents.isDestroyed()) v.webContents.close(); } catch {} }
  require('./media-ai').abortProfile(P);
  profiles.unbindWindow(P, { keepUnlocked: require('./site-apps').has(P) });
  // pass D1 (25.4): an incognito window's session and memory stores are wiped; a locked parent takes its incognito window along
  try { if (P.incognito) { pctxs.delete(P.id); incognito.closed(P); } else incognito.parentClosed(P); } catch (e) { process.stderr.write(`incognito close: ${e.message}\n`); }
}
const titleOf = P => (P.incognito ? 'Epoch Browser · incognito' : 'Epoch Browser · ' + P.name);

// Tabs are saved shortly after every change, not only on close, so a crash or a force quit keeps them.
const SAVE_MS = 1500;
function resumeSnapshot(P) {
  const spaces = {};
  for (const W of windowsOf(P)) if (W.tabs && !W.recoveryPending) {
    const state = W.tabs.sessionSnapshot();
    for (const [name, s] of Object.entries(state.spaces)) {
      if (!spaces[name]) spaces[name] = { tabs: [], groups: [], activeId: s.activeId };
      spaces[name].tabs.push(...s.tabs); spaces[name].groups.push(...s.groups);
      if (W === Wof(P)) spaces[name].activeId = s.activeId;
    }
  }
  return { spaces, names: Object.fromEntries(require('./spaces').of(P).list().map(s => [s.id, s.name])) };
}
const sessionNotice = new WeakMap();
/** Every window of P in one file (27.4): the first window's spaces, then windows: the others. closing: a window that goes
 *  while P keeps another one, left out (its tabs close with it). */
function saveSession(P, closing = null) {
  const open = windowsOf(P).filter(x => x.tabs && x !== closing), list = open.length ? open : closing && closing.tabs ? [closing] : [];
  if (!list.length || P.incognito || closing?.recoveryPending || list.some(W => W.recoveryPending)) return;
  const [head, ...rest] = list;
  try { require('./resume').of(P).capture(resumeSnapshot(P)); } catch (e) { process.stderr.write('session history not saved\n'); }
  let text;
  try {
    if (require('./resume').of.has(P.id) && !require('./resume').of(P).flushDeferred()) throw new Error('Pending recovery');
    const result = tabSession.saveAll(P.dir, { ...head.tabs.sessionSnapshot(), windows: rest.map(x => x.tabs.sessionSnapshot()) }, head.tabs.spaces.ids());
    if (result.limited) text = 'Only 500 tabs per space can reopen · bookmark any extras before quitting';
  } catch (e) {
    process.stderr.write(`session not saved: ${e.code || 'error'}\n`);
    text = e.code === 'SESSION_TOO_LARGE'
      ? 'Session too large to save · bookmark and close some tabs to retry'
      : 'Could not save open tabs · check disk space and permissions';
  }
  if (!text) sessionNotice.delete(P);
  else if (!quitting && text !== sessionNotice.get(P)) {
    sessionNotice.set(P, text);
    for (const w of list) send(w, 'ui:echo', { text });
  }
}
function saveSoon(W) {
  if (W.saveTimer || !alive(W) || W.profile.incognito) return; // pass D1: an incognito window saves nothing
  W.saveTimer = setTimeout(() => { W.saveTimer = null; if (alive(W) && !quitting) saveSession(W.profile); }, SAVE_MS);
}

const visualizer = require('./visualizer');

function layout(W) {
  if (!alive(W)) return;
  motion.snap(W.win);
  W.layoutVersion = (W.layoutVersion || 0) + 1;
  const relayout = () => { const version = W.layoutVersion; queueMicrotask(() => { if (version === W.layoutVersion) layout(W); }); };
  W.leftEntering = false;
  const [width, height] = W.win.getContentSize();
  let options; try { options = plugins.of(W.profile).data.layout; } catch { options = { position: 'top' }; }
  W.barH = wantBarH(W.profile);
  // A page's full screen hides Epoch; macOS window full screen keeps the bar and tabs in their normal layout.
  const page = W.tabs.fullscreenId() != null, autoHide = !WINDOWS && !!options.autoHide && !W.winFs;
  // §451: with side tabs the Mac keeps nothing on top. The bar takes a row only while something in it needs the owner;
  // otherwise just the bookmarks bar, if it is on. Windows keeps the row, because its window buttons live there.
  const side = W.sideTabs = !WINDOWS && !!options.verticalTabs;
  const shown = side ? W.barHeld : W.barRevealed || W.overlayOpen || W.ghostsOpen || W.prompts.size > 0 || W.live.size > 0;
  const rest = side && (!autoHide || W.barRevealed) ? W.barH - 45 : 0;
  W.barRow = shown && (W.barRow || !W.overlayOpen); // a bar that comes up under an open list floats, so a quick /ask never moves the page
  const visibleH = shown || !autoHide && !side ? W.barH : Math.max(4, rest), top = side ? W.barRow ? W.barH : rest : visibleH;
  // §191: under auto-hide the tab rail is a 4 px edge too; revealed, it lies over the page (the page keeps its width)
  const railShown = !autoHide || W.railRevealed || W.overlayOpen;
  const railCollapsed = !!settings.of(W.profile).get('tabRail')?.collapsed;
  const railWidth = side ? railCollapsed ? 72 : 232 : railCollapsed ? 48 : 184;
  const bottom = W.barBottom = !WINDOWS && options.position === 'bottom', rail = options.verticalTabs ? (autoHide ? 4 : railWidth) : 0;
  const right = W.dockOpen ? Math.min(DOCK_W, Math.floor((width - rail - (sidebar.state(W).enabled ? sidebar.STRIP : 0)) / 2)) : 0;
  const bg = motion.color(W.profile);
  if (WINDOWS) {
    const overlay = winOverlay(W.profile);
    const key = JSON.stringify(overlay);
    if (W.overlayKey !== key) { W.win.setTitleBarOverlay(overlay); W.overlayKey = key; }
  }
  const railTop = side ? 0 : top; // the rail, the panels beside it and the chat then have the window's whole height
  const { strip } = sidebar.layout(W, { width, height, top: railTop, barTop: top, bottom, page, at: side ? rail : 0, bg });
  for (const v of [W.dock, W.ghostView, W.tabRail]) if (v) v.setBackgroundColor(bg);
  const left = rail + strip;
  const oldLeft = W.nativeLeft ?? left; W.nativeLeft = left;
  W.leftEntering = left > oldLeft && motion.enabled();
  const finishLeft = () => { if (W.leftEntering) { W.leftEntering = false; relayout(); } };
  // Vertical tabs live in a second trusted shell view so the content keeps its own pointer routing.
  if (options.verticalTabs && !W.tabRail) {
    W.tabRail = new WebContentsView({ webPreferences: { ...OFFSCREEN, preload: path.join(__dirname, 'preload-shell.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    W.tabRail.setBackgroundColor(motion.color(W.profile));
    const wc = W.tabRail.webContents; profiles.tag(wc, W.profile); looks.attach(wc, W.profile, 'shell');
    wc.on('will-navigate', e => e.preventDefault()); wc.on('will-redirect', e => e.preventDefault()); wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('before-mouse-event', (_e, mouse) => railPress(W, mouse));
    wc.on('did-finish-load', () => { wc.send('tabs:update', W.tabs.list()); wc.send('ghosts:view', { open: W.ghostsOpen }); wc.send('chat:update', { open: W.dockOpen }); wc.send('presentation:update', { on: require('./presentation').on(W) }); wc.send('looks:update', { ...plugins.look(W.profile, new Date(), require('electron').nativeTheme.shouldUseDarkColors), rail: true }); layout(W); });
    W.win.contentView.addChildView(W.tabRail); wc.loadFile(path.join(__dirname, 'shell', 'index.html'), { query: { rail: '1' } }).catch(() => {});
  }
  if (W.tabRail) {
    motion.place(W.win, W.tabRail, { x: side ? 0 : strip, y: bottom ? 0 : railTop, width: railShown ? railWidth : 4, height: Math.max(0, height - railTop) }, !!options.verticalTabs && !page, { x: -railWidth }, finishLeft);
    if (autoHide && railShown && options.verticalTabs && !page) W.win.contentView.addChildView(W.tabRail); // over the page
  }
  W.shellView.setVisible(!page);
  const note = side && !shown && W.barNote ? 60 : 0, noteW = note && !rest ? Math.min(420, width - left - right) : width; // a short message floats over the page
  const away = side && !shown && !rest && !note && !(autoHide && W.barH > 45) ? 4 : 0; // nothing to show or reveal: just outside the window
  W.shellView.setBounds(W.overlayOpen ? { x: 0, y: 0, width, height }
    : { x: noteW < width ? left + Math.floor((width - left - right - noteW) / 2) : 0, y: bottom ? height - visibleH - note + away : -away, width: noteW, height: visibleH + note });
  // in macOS full screen the window buttons are macOS's own (they show with its menu bar): never hidden or moved there
  if (process.platform === 'darwin') { const y = options.compact ? 11 : 13; if (!W.winFs) W.win.setWindowButtonPosition({x:side&&railCollapsed?6:14,y:side?15:bottom?Math.max(y,height-W.barH+y):y}); W.win.setWindowButtonVisibility(W.winFs || (side ? railShown : visibleH>4)); }
  if (W.leftEntering) motion.settled().then(finishLeft);
  W.tabs.setFrame({ barHeight: top, right: W.dockEntering ? 0 : right, left: W.leftEntering ? oldLeft : left, bottom });
  W.tabs.layout();
  if (W.dock) motion.place(W.win, W.dock, { x: width - right, y: bottom ? 0 : railTop, width: right, height: Math.max(0, height - railTop) }, W.dockOpen && !page, { x: right || DOCK_W }, () => {
    if (W.dockEntering) { W.dockEntering = false; relayout(); }
  });
  if (W.ghostView) {
    motion.place(W.win, W.ghostView, { x: left, y: bottom ? 0 : top, width: Math.max(0, width - left - right), height: Math.max(0, height - top) }, W.ghostsOpen && !page);
  }
  W.chatViewerLayout?.();
  navigation.layout(W);
  W.listenLayout?.();
  W.readAloudLayout?.();
  W.handsFreeLayout?.();
  raiseShell(W);
  send(W, 'layout:update', { ...options, railCollapsed, autoHide, fullscreen: W.winFs, pageLeft: left, pageRight: right, railRight: side ? railShown ? railWidth : rail : 0, barHeight: side && !shown ? rest : W.barH, bookmarks: !!settings.of(W.profile).get('bookmarks')?.bar && !require('./presentation').onFor(W.profile), revealed: side ? shown : visibleH > 4 });
  pluginHost.layout(W.profile);
  dashboards.syncBackground(W.profile);
  W.memory?.track(W);
  if (!options.verticalTabs && W.tabRail) motion.settled().then(() => { if (!W.tabRail?.getVisible()) W.memory?.release(W, 'tabRail'); });
}

function showTaskReplay(W, result) {
  const ids = W && require('./replays').recordings(result, W.profile);
  if (!ids?.length || !setGhosts(W, true, ids)) {
    return { ok: false, error: 'unavailable', message: 'Recording expired or unavailable' };
  }
  return { ok: true };
}
/** The ghost list covers this window's tab area without becoming a tab or changing the active page. */
function setGhosts(W, open, recordings = null) {
  if (!alive(W)) return false;
  open = !!open && settings.aiOn() && !(W.profile.incognito && !incognito.aiOn(W.profile));
  // Send the requested scope with the first open event so a cold load
  // never requests an unrelated frame before receiving the task link.
  const notify = () => {
    const wc = W.ghostView?.webContents;
    if (wc && !wc.isDestroyed()) wc.send('ghosts:view', { open: W.ghostsOpen, recordings: W.ghostRecordings });
    W.ghostRecordings = null;
  };
  if (open && !W.ghostView) {
    const view = W.ghostView = new WebContentsView({ webPreferences: { ...OFFSCREEN,
      ...(W.profile.incognito ? { session: incognito.uiSession(W.profile) } : {}),
      preload: path.join(__dirname, 'pages', 'preload-ghost.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    const wc = view.webContents;
    profiles.tag(wc, W.profile); looks.attach(wc, W.profile, 'ghosts');
    W.tabs.dockView('ghosts', wc);
    W.ghostReady = false;
    wc.on('did-finish-load', () => {
      if (W.ghostView !== view) return;
      W.ghostReady = true; notify();
    });
    wc.on('will-navigate', e => e.preventDefault()); wc.on('will-redirect', e => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('render-process-gone', (_e, d) => {
      if (W.ghostView !== view || d.reason === 'clean-exit') return;
      W.ghostReady = false; setGhosts(W, false);
      setImmediate(() => { if (!wc.isDestroyed() && W.ghostView === view) wc.reload(); });
    });
    view.setBackgroundColor(motion.color(W.profile)); view.setVisible(false);
    W.win.contentView.addChildView(view);
    W.ghostNeedsLoad = true;
  }
  // AI-off cleanup runs in every window, even ones without a Ghost viewer.
  // Never send the next keystroke behind an active shell prompt.
  const restorePageFocus = W.ghostsOpen && !W.welcomeModal && !W.feedbackModal && !W.overlayOpen;
  W.ghostsOpen = open;
  W.ghostReplayOnly = !!(open && recordings?.length);
  W.ghostRecordings = open ? recordings : null;
  // A replay replaces Watch in this window. A live page must never cover
  // the masked recording or keep receiving input behind its controls.
  if (!open || recordings) ghost.panelClosed(W.tabs);
  if (open) { endPageFs(W); ownerFill.close(W.win); }
  layout(W);
  const loading = open && W.ghostNeedsLoad;
  if (loading) {
    W.ghostNeedsLoad = false;
    const view = W.ghostView;
    view.webContents.loadURL(tabs.GHOSTS_URL).catch(() => { if (W.ghostView === view) { W.ghostNeedsLoad = true; setGhosts(W, false); } });
  }
  ghost.paint();
  if (open) W.ghostView.webContents.focus();
  else if (restorePageFocus) W.tabs.wcOf(W.tabs.activeId())?.focus();
  send(W, 'ghosts:view', { open });
  if (!loading && W.ghostReady && W.ghostView) notify();
  return open;
}

function ensureDock(W) {
  if (!alive(W) || !settings.aiOn() || (W.profile.incognito && !incognito.aiOn(W.profile))) return null;
  if (!W.dock) {
    const dock = W.dock = new WebContentsView({ webPreferences: { ...OFFSCREEN,
      ...(W.profile.incognito ? { session: incognito.uiSession(W.profile) } : {}),
      preload: path.join(__dirname, 'pages', 'preload-chat.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    const wc = dock.webContents;
    looks.attach(wc, W.profile, 'chat');
    profiles.tag(wc, W.profile);
    W.tabs.dockView('chat', wc); // its main frame passes the 'chat' sender check; ctx.sendTo('chat') reaches it
    wc.on('will-navigate', e => e.preventDefault());
    wc.on('will-redirect', e => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' })); // links in replies open through chat:open-link
    wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') setImmediate(() => { if (!wc.isDestroyed()) wc.reload(); }); });
    dock.setBackgroundColor(motion.color(W.profile));
    dock.setVisible(false);
    W.win.contentView.addChildView(dock);
    raiseShell(W);
    W.dockNeedsLoad = true;
  }
  return W.dock;
}

/** The chat side panel beside the current page: the same chat page, docked (?dock=1), with the chat preload. */
function setDock(W, open) {
  open = !!open && settings.aiOn() && !(W.profile.incognito && !incognito.aiOn(W.profile));
  motion.snap(W.win);
  if (open && alive(W)) ensureDock(W);
  W.dockEntering = !!open && !W.dockOpen && motion.enabled();
  W.dockOpen = !!open && !!W.dock;
  if (!open && !require('./voice-realtime').handsFreeActive(W)) { W.dock?.webContents.send?.('voice:closed', {}); W.dock?.webContents.emit?.('epoch-chat-closed'); }
  layout(W);
  if (W.dockNeedsLoad) { W.dockNeedsLoad = false; W.dock.webContents.loadURL(tabs.CHAT_URL + '?dock=1').catch(e => process.stderr.write(`chat panel load failed: ${e.message}\n`)); }
  if (W.dockOpen) W.dock.webContents.focus();
  send(W, 'chat:update', { open: W.dockOpen });
  return W.dockOpen;
}

// ---- full screen (pass FS, ARCHITECTURE.md 28) ----
/** macOS full screen on or off. Tests never reach the real one (their windows are hidden): the window's own events are faked. */
function setWinFs(W, on) {
  if (!alive(W) || on === (W.fsTarget ?? W.winFs)) return;
  W.fsTarget = on;
  if (!SMOKE && !SHOT) return W.win.setFullScreen(on);
  setImmediate(() => { if (alive(W) && W.fsTarget === on) W.win.emit(on ? 'enter-full-screen' : 'leave-full-screen'); });
}
/** tabs' hook: tab id's page entered or left full screen (enter/leave-html-full-screen). */
function pageFullscreen(W, id, on) {
  const m = W.tabs, P = W.profile;
  if (on) {
    if (!m.setFullscreen(id)) { const wc = m.wcOf(id); if (wc) wc.executeJavaScriptInIsolatedWorld(FS_WORLD, [{ code: FS_EXIT }]).catch(() => {}); return; } // not on screen: never
    if (!(W.fsTarget ?? W.winFs)) { W.fsOwned = true; setWinFs(W, true); } // left again when the page leaves, unless the owner was in full screen already
    // Full-screen requests may come from the page or the agent; only the native page input hook starts an owner pause.
    try { pip.fullscreen(P, id); } catch {}    // the page's own video comes back from picture in picture
  } else {
    if (m.fullscreenId() !== id) return;
    m.setFullscreen(null);
    if (W.fsOwned) { W.fsOwned = false; setWinFs(W, false); }
    startPromptClock(W); // a card that waited behind the page starts its time now
  }
  layout(W);
}
/** Epoch ends a page's full screen (a tab switch, an urgent card, ⌘L, macOS leaving full screen): the layout comes back at once,
 *  then the page hears it through a constant snippet (Esc does the same through Chromium). */
function endPageFs(W) {
  const id = alive(W) && W.tabs ? W.tabs.fullscreenId() : null;
  if (id == null) return;
  const wc = W.tabs.wcOf(id);
  pageFullscreen(W, id, false);
  if (wc && !wc.isDestroyed()) wc.executeJavaScriptInIsolatedWorld(FS_WORLD, [{ code: FS_EXIT }]).catch(() => {});
}
/** View › Enter full screen (⌃⌘F): the window; during a page's full screen it ends that first. */
function toggleFullScreen(W) {
  if (W.tabs.fullscreenId() != null) return endPageFs(W);
  setWinFs(W, !(W.fsTarget ?? W.winFs));
}
let shortcutWindow = null;
let menuProfile = null;
let menuFs = null; // the View menu's label follows the focused window
function syncMenu() { const W = focusedW(), fs = !!W && !!(W.fsTarget ?? W.winFs); if (fs !== menuFs || menuProfile !== W?.profile.id) buildMenu(); }

// ---- main -> one window (W); the profile-bound ctx (17.2) uses these with its own window ----
// §451: what the tab rail shows, beside the bar. Never a channel that asks, runs or focuses something: those stay the bar's.
const RAIL_CHANNELS = new Set(['tabs:update', 'tab:active', 'looks:update', 'layout:update', 'split:update', 'incognito:update', 'tabs:edit-group', 'ghosts:update', 'ghosts:view', 'chat:update',
  'usage:update', 'key:expiring', 'key:rejected', 'reading:update', 'extensions:update', 'downloads:changed', 'downloads:update', 'downloads:attention', 'routines:update']);
const RAIL_BUTTONS = ['space', 'blocked', 'profile', 'commandButton', 'dl', 'spend', 'trail']; // the rail's buttons whose list opens in the bar's view, by element id
function send(W, channel, data) {
  // 27.6: a rename types into the rail with vertical tabs, else the bar. Reveal an auto-hidden bar before focusing it.
  const v = channel === 'tabs:edit-group' && alive(W) ? (W.tabRail?.getVisible() ? W.tabRail : W.shellView) : null;
  if (v && v === W.tabRail) {
    if (v.getBounds().width === 4) W.railRevealed = true;
    if (settings.of(W.profile).get('tabRail').collapsed) settings.of(W.profile).set('tabRail', { collapsed: false });
    layout(W);
  }
  if (v && v === W.shellView && v.getBounds().height === 4) { W.barRevealed = true; layout(W); }
  if (W && W.shellView && !W.shellView.webContents.isDestroyed()) W.shellView.webContents.send(channel, data);
  if (W?.tabRail && !W.tabRail.webContents.isDestroyed() && RAIL_CHANNELS.has(channel)) W.tabRail.webContents.send(channel, data);
  if (channel === 'routines:update') for (const X of W ? windowsOf(W.profile) : []) if (X.schedulesView && !X.schedulesView.webContents.isDestroyed()) X.schedulesView.webContents.send(channel, data);
  if (v && !v.webContents.isDestroyed()) v.webContents.focus();
}
/** main -> every open internal page of one kind ('settings'|'chat'|'import'|'ghosts') of W. */
function sendTo(W, name, channel, data) {
  if (W && W.tabs) for (const wc of W.tabs.internalContents(name)) if (!wc.isDestroyed()) wc.send(channel, data);
}
/** Keep the shell view the topmost child (a ghost peek re-adds a ghost view, so it must raise the bar again). */
function raiseShell(W) {
  if (!alive(W) || !W.shellView) return;
  if (W.ghostsOpen && W.ghostView) { W.win.contentView.addChildView(W.ghostView); ghost.raisePeek(W.tabs); }
  W.listenRaise?.();
  W.handsFreeRaise?.();
  sidebar.raise(W);
  W.win.contentView.addChildView(W.shellView);
  if (W.overlayOpen ? W.pageOnly : W.sideTabs) {
    const over = v => { if (v?.getVisible()) W.win.contentView.addChildView(v); };
    for (const v of [W.tabRail, W.sidebarView, W.dock]) over(v);
    if (W.overlayOpen) sidebar.raise(W); // else an open panel starts below the bar's row, and a short message floats over it
    if (W.sideTabs) over(W.tabRail); // revealed under auto-hide it lies over the panels too
  }
  navigation.raise(W);
  if (W.welcomeModal || W.feedbackModal) { W.win.contentView.addChildView(W.shellView); visualizer.sync(W); return; }
  const f = W.tabs && W.tabs.fullscreenId(); if (f != null) W.win.contentView.addChildView(W.tabs.viewOf(f)); // a page in full screen stays above the regular chrome
  visualizer.raise(W);
  visualizer.sync(W);
}
/**
 * §456: Back is held in the rail, and its map opens in the bar's view. macOS sends a press's moves and its release to the
 * view it began in, so they are passed on until the button is up: letting go over a page opens it, as from the top row.
 */
function railPress(W, { type, x, y }) {
  if (type === 'mouseDown') W.railPress = 'down';
  else if (W.railPress === 'hold' && ['mouseMove', 'mouseUp'].includes(type) && !W.shellView.webContents.isDestroyed()) {
    const a = W.tabRail.getBounds(), b = W.shellView.getBounds();
    W.shellView.webContents.sendInputEvent({ type, x: x + a.x - b.x, y: y + a.y - b.y, button: type === 'mouseUp' ? 'left' : undefined, clickCount: 1 });
  }
  if (type === 'mouseUp') W.railPress = '';
}
async function focusShell(W, target, text) {
  if (W && target === 'find') {
    const focused = require('electron').webContents.getFocusedWebContents();
    const notes = [...W.tabs.internalContents('docs'), ...W.tabs.internalContents('chat'), W.notesView?.webContents];
    if (focused && notes.includes(focused) && !focused.isDestroyed()) {
      try { if (await focused.executeJavaScript('window.EpochDocs?.findFocused() === true')) return; } catch {}
      if (!focused.isFocused()) return;
    }
  }
  if (!W || !W.shellView || W.shellView.webContents.isDestroyed()) return;
  // A command or search takes over the keyboard immediately. Otherwise the
  // transition can steal the first Escape or focus the page as typing starts.
  if (target !== 'internal-page') pluginHost.endTransition(W.profile, 'bar', W);
  endPageFs(W); // ⌘L, ⌘F, ⌘T during a page's full screen: the bar comes back first, as in Chrome
  if (!W.sideTabs) W.barRevealed = true; // §451: with side tabs the field and the lists float over the page
  layout(W);
  W.shellView.webContents.focus();
  send(W, 'ui:focus', text ? { target, text } : { target });
}

// ---- one-time key import (Settings › AI "Import keys from a file…", or --import-keys <path>) ----
// The file is the owner's own; its values go straight into keys.js (encrypted) and nowhere else: not a log, a result, a card.
const importing = new Set(); // one import card per window at a time
const andList = l => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] || '');
async function importKeysFrom(W, file) {
  if (!alive(W)) return { ok: false, error: 'no-window' };
  if (typeof file !== 'string' || !file || file.length > 4096) return { ok: false, error: 'bad-input', message: 'no keys file was given' };
  if (importing.has(W)) return { ok: false, error: 'busy', message: 'an import is already waiting for an answer' };
  importing.add(W);
  let r = null;
  try {
    r = keys.readEnvFile(file);
    if (!r.ok) return r;
    const label = id => id === 'elevenlabs' ? 'ElevenLabs' : (providers.preset(id) || {}).label || id;
    const skipped = r.skipped.map(label);
    if (!r.found.length) return { ok: false, error: 'bad-input', message: skipped.length ? `no usable key in that file · ${andList(skipped)} did not look like a key` : 'no known API keys in that file' };
    await W.shellReady;
    const choice = await prompt(W, { kind: 'key', origin: path.basename(file), text: `import keys for ${andList(r.found.map(x => label(x.preset)))}? They are encrypted ${WINDOWS ? 'by Windows' : "with your Mac's keychain"}`,
      choices: [{ id: 'import', label: 'Import' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' });
    if (choice !== 'import') return { ok: false, error: 'cancelled', message: 'nothing was imported' };
    let saved;
    try { saved = await keys.importKeys(r.found, W.profile, (id, P) => id === 'elevenlabs' ? id : slotFor(id, P)); }
    catch (e) { return { ok: false, error: e && (e.code === 'no-keychain' || e.code === 'locked') ? 'no-keychain' : 'internal', message: e && /Keychain|Windows/.test(e.message) ? e.message : 'the keys could not be saved' }; }
    for (const X of allW) { sendTo(X, 'settings', 'keys:update', {}); sendTo(X, 'chat', 'chat:update', { kind: 'models' }); } // keys are shared
    return { ok: true, imported: saved.map(label), skipped };
  } finally { if (r && r.found) r.found.length = 0; importing.delete(W); }
}
/** --import-keys: the same card, then one short card saying what happened (there is no page to say it on). */
async function importFromFlag(W, file) {
  const r = file ? await importKeysFrom(W, file) : { ok: false, error: 'bad-input', message: 'add the path of a .env file after --import-keys' };
  if (r.error === 'cancelled' || r.error === 'no-window') return r;
  const text = r.ok ? `✓ keys saved for ${andList(r.imported)}${r.skipped.length ? ` · skipped ${andList(r.skipped)}` : ''} · the file was left as it was`
    : `keys not imported · ${r.message || r.error}`;
  prompt(W, { kind: 'key', origin: 'Epoch', text, choices: [{ id: 'ok', label: 'OK' }], safe: 'ok' }).catch(() => {});
  return r;
}

/** A macOS notification (cap reached, key expiring, …). Tests never raise real notifications: they are only recorded. */
const notified = [];
function notify({ title, body } = {}) {
  if (require('./presentation').anyOn()) return; // §199: nothing pops up while the screen is shown to others
  if (SMOKE || SHOT) { notified.push({ title: String(title || 'Epoch'), body: String(body || '') }); return; }
  try { const { Notification } = require('electron'); if (Notification.isSupported()) new Notification({ title: String(title || 'Epoch'), body: String(body || '') }).show(); }
  catch (e) { process.stderr.write(`notify failed: ${e.message}\n`); }
}

let notificationFixture = null;
const testNotification = () => SMOKE || SHOT ? notificationFixture : require('electron').Notification;

/**
 * Every handler: the sender's profile first (17.3.2): none, or locked and not unlocked -> forbidden. The from-check then
 * runs against THAT profile's window only: 'shell' = its bar; an internal kind = its tabs' (and dock's) main frame of that
 * page. from: 'shell' | 'settings' | 'chat' | 'import' | 'ghosts' | 'both' (= shell+settings) | an array of those.
 * 'schedules' and 'notes-panel' identify only their own registered built-in panel's main frame.
 * fn(payload, { from, profile, ctx: pctx, W }) resolves a Result and never throws (W: the sender's window).
 */
// the pointer at a background window's bar edge, or its bar losing focus to another window of the profile: these never make
// the sender's window current (27.3), or ⌘⇧T, zoom and the agent's cards would go to the window just left (pass FS, 28.2)
const PASSIVE = new Set(['resume:list', 'tabs:search', 'bookmarks:list', 'history:search', 'ui:overlay', 'ui:bar-reveal', 'ui:bar-hold', 'ui:say', 'limiter:status', 'reading:state', 'tasks:list', 'shortcuts:get', 'reading-list:list', 'teach:state', 'routines:list', 'routines:runs', 'navigation:hover', 'navigation:hide-hover', 'google-signin:state', 'tabs:drag-move', 'tabs:drag-cancel',
  'replays:list', 'replays:frame', 'takeover:list', 'takeover:focus', 'ghosts:list', 'backup:status', 'chat:cancel-selection', 'chat:attach-image',
  'extensions:bar', 'extensions:list', 'sidebar:state', 'external-apps:state', 'feedback:status', 'commands:menu',
  'trail:get', 'voice:state', 'voice:handsfree-state', 'downloads:list', 'settings:get', 'incognito:state', 'ai:providers', 'ai:models',
  'docs:lock', 'docs:update', 'docs:get', 'docs:list', 'draw:save', 'draw:get',
  'plugins:list', 'themes:get', 'looks:get', 'updates:status', 'profiles:list', 'sources:list', 'dashboards:list', 'dashboards:current', 'usage:get', 'home:state',
  'site:get', 'blocker:status', 'media:state', 'site-styles:state']);
function handle(channel, fn, from = 'shell') {
  const froms = Array.isArray(from) ? from : from === 'both' ? ['shell', 'settings'] : [from];
  ipcMain.handle(channel, async (e, payload) => {
    const P = profiles.ofSender(e);
    if (!P || !profiles.isUnlocked(P)) return FORBIDDEN;
    // 27.3: the sender's own window among P's windows; it becomes P's current one, so tabs.of(P) is the sender's window
    let W = null, via = null;
    for (const X of windowsOf(P)) {
      if (!X.tabs) continue;
      for (const f of froms) {
        // the bar, the vertical tab rail and the split divider (pass D1) are this window's trusted shell views
        if (f === 'shell') { if ((e.sender === X.navigationView?.webContents || e.sender === X.shellView.webContents || e.sender === X.tabRail?.webContents || e.sender === X.sidebarView?.webContents || e.sender === X.panelBar?.webContents || e.sender === X.panelDivider?.webContents || e.sender === X.performanceView?.webContents || e.sender === X.panelFrame?.webContents || X.tabs.isSplitter(e.sender)) && e.senderFrame === e.sender.mainFrame && internalPages.senderPage(e)?.startsWith('shell/')) { via = 'shell'; break; } }
        else if (f === 'notes-panel') { if (sidebar.isNotesSender(X, e)) { via = f; break; } }
        else if (f === 'schedules') { if (e.sender === X.schedulesView?.webContents && internalPages.senderPage(e) === 'pages/schedules-panel.html') { via = f; break; } }
        else if (f === 'handsfree') { if (e.sender === X.handsFreeView?.webContents && e.senderFrame === e.sender.mainFrame && internalPages.senderPage(e) === 'shell/handsfree.html') { via = f; break; } }
        else if (f === 'read-player' ? e.sender === X.readAloudView?.webContents && internalPages.senderPage(e) === 'shell/read-player.html' : X.tabs.isInternalSender(e, f)) { via = f; break; }
      }
      if (via) { W = X; break; }
    }
    if (!via) return FORBIDDEN;
    if (!settings.aiOn() && (/^(schedules:(?:open|run-now|chat|replay)|agent:|chat:|ghost|voice:|dictation:|media:(?:transcribe|speak|realtime|stream|stt-start|arm-mic|generate-image|edit-image|see|text)|listen:(?:.*(?:start|begin)|confirm-notes|arm-mic)|captions:.*(?:start|begin)|meeting-notes:.*(?:start|begin)|write-ai:|image:(?:open-art|screenshot|ask|describe|generate|edit)|teach:|routines:(?:run|test)|lab:(?:open|widget|run|exec)|skills:|memory:|providers:|ai:|pricing:|reading:translate|looks:change|sketch:start|takeover:(?:hand-back|show|watch|focus)|watch:refind|widget:(?:generate|refind)|dashboards?:(?:generate|chat))/.test(channel) || channel === 'image:card-action' && ['ask', 'ocr', 'chat'].includes(payload?.action))) return settings.AI_OFF;
    const localAttachment = channel === 'chat:selection-action' && ['remove', 'preview'].includes(payload?.action);
    const handsBack = channel === 'ui:focus-bar' && payload?.target === 'page'; // a bar that is done, maybe after the owner went to another window
    if (windows.get(P.id) !== W && !PASSIVE.has(channel) && !localAttachment && !handsBack && !(channel === 'ai:mode' && payload?.mode === undefined)) setCurrent(W);
    if (P.incognito && !sidebar.privateAllowed(W, channel)) { const no = incognito.refuse(channel, P); if (no) return no; } // pass D1 (25.4): AI off, nothing persisted
    const p = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    if (KEY_GUARDED.has(channel) && Object.values(p).some(v => typeof v === 'string' && KEYISH.test(v))) return KEY_IN_TEXT;
    try { return await fn(p, { from: via, profile: P, ctx: ctx.forProfile(P), W, sender: e.sender }); }
    catch (err) { return { ok: false, error: CODES.has(err && err.code) ? err.code : 'internal', message: String(err && err.message || err) }; }
    finally { if (channel.startsWith('profiles:')) for (const x of allW) if (alive(x)) x.win.setTitle(titleOf(x.profile)); }
  });
}

// ---- prompts in the bar (14.2): downloads, permissions, caps, logins and takeover requests ask through here ----
let promptSeq = 0;
/**
 * Shows a prompt card in W's bar and resolves to the chosen choice id. Never rejects. Resolves to req.safe after
 * PROMPT_TIMEOUT_MS (or opts.timeoutMs) on screen, when opts.signal aborts, or at once when W is gone. The bar shows the
 * oldest card first, so a card's time starts when it reaches the screen; opts.onShow() runs then. timeoutMs 0 = no
 * timeout (the takeover-request card waits for the owner, 17.6.2).
 * @param {{kind:string, origin:string, text:string, choices:{id:string,label:string}[], safe:string, gone?:string}} req
 * @param {{signal?:AbortSignal, timeoutMs?:number, onShow?:()=>void}} [opts]
 * @returns {Promise<string>}
 */
function prompt(W, req, { signal, timeoutMs = PROMPT_TIMEOUT_MS, onShow, onValues } = {}) {
  const yielding = kind => kind === 'checkin' || kind === 'visualizer';
  if (!alive(W)) return Promise.resolve(req.gone ?? req.safe); // gone: the answer when there is no window to ask in
  if (req.kind === 'visualizer' && W.prompts.size) return Promise.resolve(req.safe);
  return new Promise(resolve => {
    const id = 'p' + (++promptSeq);
    const onAbort = () => finish(req.safe);
    let timer = null, started = false, decision = null;
    function finish(choice) {
      if (!W.prompts.has(id)) return;
      W.prompts.delete(id); clearTimeout(timer); decision?.close();
      if (signal) signal.removeEventListener('abort', onAbort);
      send(W, 'prompt:settled', { id, choice }); if(MIRRORED(req.kind)){sendTo(W,'chat','prompt:settled',{id,choice});sendTo(W,'lab','prompt:settled',{id,choice});}
      resolve(choice);
      startPromptClock(W);
    }
    const ask = { id, kind: req.kind, origin: String(req.origin), text: String(req.text),
      choices: req.choices.map(c => ({ id: String(c.id), label: String(c.label) })), safe: String(req.safe) };
    if (req.kind === 'extension') {
      ask.symbols = require('./data/consent-symbols.json');
      if (typeof req.icon === 'string' && req.icon.length <= 256 * 1024 && /^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(req.icon)) ask.icon = req.icon;
    }
    // the bar shows one card at a time, oldest first: each card's time runs only while it is the one on screen
    if (req.kind === 'http-auth') ask.fields = true; // §187: the card asks for a user name and password
    W.prompts.set(id, { ids: req.choices.map(c => c.id), finish, ask, onValues, start() {
      if (started) return;
      started = true;
      if (timeoutMs > 0) timer = setTimeout(onAbort, timeoutMs);
      if (req.kind === 'action') decision = require('./agent-confirm').question({ win: W.win, Notification: testNotification(), body: req.text,
        focus: () => { W.win.restore(); W.win.show(); W.win.focus(); focusShell(W, 'prompt'); },
        settle: yes => finish(yes ? 'yes' : 'no'), timeoutMs: 0 });
      if (req.kind === 'action' && W.win.isFocused()) W.shellView.webContents.focus();
      if (onShow) onShow();
    } });
    if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    // a check-in never pauses anything, so it never sits in front of a card that asks something (18.3): it goes
    if (!yielding(req.kind)) for (const p of [...W.prompts.values()]) if (yielding(p.ask.kind)) p.finish(p.ask.safe);
    if (URGENT.has(req.kind)) endPageFs(W); // pass FS: an agent's question, a cap or a takeover request ends a page's full screen first
    send(W, 'prompt:ask', ask); if(MIRRORED(req.kind)){sendTo(W,'chat','prompt:ask',ask);sendTo(W,'lab','prompt:ask',ask);}
    startPromptClock(W);
  });
}
/** Starts the timeout of the card W's bar shows now (the oldest one waiting). */
function startPromptClock(W) {
  const head = W.prompts.values().next().value;
  if (head && !(W.tabs && W.tabs.fullscreenId() != null && !URGENT.has(head.ask.kind))) head.start(); // pass FS: it waits, unseen, without its clock
}

function showMinimalStart(W) {
  return require('./welcome').show(W);
}

const BAD = { ok: false, error: 'bad-input' };
const str = (v, max = MAX_STR) => (typeof v === 'string' ? v.trim().slice(0, max) : null);
const address = v => str(v, require('./pages/link-rules').MAX_URL + 1); // one too long is refused, never cut
const posInt = v => (Number.isInteger(v) && v > 0 ? v : null);
const normCmd = s => s.trim().toLowerCase().replace(/\s+/g, ' ');

async function homeCommand(P, text, model = false) {
  if (model && normCmd(text) === '/tweak') return commandSources.inShell(P, '/tweak');
  const m = tabs.of(P),
    t = str(text);
  if (!t) return BAD;
  const dash = dashboards.of(P).get(normCmd(t).slice(1));
  if (dash) return dashboards.open(P, dash.id);
  if(normCmd(t)==='/home' && require('./home-themes').usesHost(P)) return dashboards.home(P);
  if(normCmd(t)==='/home'){const id=require('./dashboard-defaults').chosen(P,m.currentSpace());if(id)return dashboards.open(P,id);}
  // no home tab yet: one is opened in the background to read the page's commands, and closed again when nothing runs
  const had = m.homeTab({startPage:true}),
    probe = had ?? m.create({ activate: false, homeDefault: false });
  const refuse = r => {
    if (had == null) m.close(probe, { quiet: true });
    return r;
  };
  let known;
  try {
    known = await m.homeState(probe);
  } catch (e) {
    refuse(null);
    throw e;
  }
  const match = known.commands.find(c => normCmd(c.c) === normCmd(t));
  if (!match) return refuse({ ok: false, error: 'unknown-command' });
  if (!model && !startPage.isCore(match.c) && !commandSources.showInBar(P, startPage.SOURCE_ID))
    return refuse({ ok: false, error: 'hidden-command', message: startPage.HINT });
  // /work, /personal, /studio first switch to the profile's space of that id or name, if there is one (17.3.7)
  const word = normCmd(match.c).slice(1),
    space = startPage.isCore(match.c) && word !== 'home' ? m.spaces.resolve(word) : null;
  if (space) m.setSpace(space);
  const tabId = m.homeTab({ create: true, startPage: true });
  m.activate(tabId);
  const before = known.dashboard || 'home';
  await m.homeRun(tabId, match.c);
  if (startPage.isCore(match.c) && !space) pluginHost.startTransition(P, before, word); // the page's own canonical spelling
  return { ok: true, tabId, state: await m.homeState(tabId) };
}
async function homeCommands(P) {
  const m = tabs.of(P),
    had = m.homeTab({startPage:true}),
    probe = had ?? m.create({ activate: false, homeDefault: false });
  try {
    return (await m.homeState(probe)).commands.map(row => ({
      ...row,
      changes: !startPage.isCore(row.c) && row.c !== '/tweak'
    }));
  } catch {
    return [];
  } finally {
    // An unavailable background must not hide the browser's other commands.
    if (had == null) m.close(probe, { quiet: true });
  }
}

// ---- agent wiring (one request at a time per profile: agent.js; runs, confirms and stop per window) ----
let runSeq = 0;

/** args: already-validated fields for the agent function (question, others, goal). The run is P's, in W. */
async function agentCall(W, P, fn, args, turn) {
  await keys.readyFor(P);
  const runId = ++runSeq, m = W.tabs;
  let n = 0;
  // §203: a /do run's receipt, from its own log and cards: sites it went to, fields it typed into, sign-ins, cards answered
  const receipt = fn === agent.run ? { sites: new Set(), typed: 0, signedIn: new Set(), allowed: 0, declined: 0 } : null;
  const hostOf = u => { try { return new URL(String(u).trim().split(/\s/)[0]).host; } catch { return ''; } };
  const note = e => {
    const m = receipt && e.kind === 'tool' && /^(navigate|new_tab|type|login|search) · (.*)$/.exec(String(e.text || ''));
    if (!m) return;
    if (m[1] === 'navigate' || m[1] === 'new_tab') { const h = hostOf(m[2]); if (h) receipt.sites.add(h); }
    else if (m[1] === 'type') receipt.typed++;
    else if (m[1] === 'login') receipt.signedIn.add(String(m[2]).slice(0, 80));
  };
  const log = e => { note(e); send(W, 'agent:log', { runId, at: Date.now(), kind: e.kind, text: String(e.text ?? '') }); };
  const runTab = receipt && args.prior?.length && m.has(W.panelTab) ? W.panelTab : agent.frontId(m); // the run stays bound to the tab active at the start (a split's page beside an Epoch page), even if the user switches
  const focusRun = () => {
    if (!alive(W) || W.feedbackModal || W.welcomeModal || W.prompts.size || W.panelRun !== panelRun ||
        W.shellView.webContents.isDestroyed() || W.shellView.webContents.isCrashed()) return false;
    if (W.ghostsOpen) setGhosts(W, false);
    endPageFs(W);
    focusWindow(W);
    W.shellView.webContents.focus();
    return true;
  };
  const confirm = req => new Promise(resolve => {
    const id = `${runId}:${++n}`;
    let decision, releaseReview;
    const finish = ok => {
      W.pending.delete(id);
      releaseReview?.();
      send(W, 'agent:confirm', { id, settled: true });
      if (receipt) { if (ok) receipt.allowed++; else receipt.declined++; }
      resolve(ok);
    };
    W.pending.set(id, ok => decision?.answer(ok));
    releaseReview = panelRun.task?.offerReview('bar', () => {
      if (!W.pending.has(id) || !focusRun()) return false;
      send(W, 'agent:confirm', { id, focus: true });
      return true;
    });
    // asked while another tab (or space) is on screen: name the tab the answer is for
    const t = runTab !== m.activeId() && m.listAll().spaces[m.spaceOf(runTab)]?.tabs.find(x => x.id === runTab);
    const where = t ? `in ${m.spaces.labelOf(t.space) || t.space} · “${agent.safeLabel(t.title)}” · ` : '';
    endPageFs(W); // pass FS: never asked behind a page in full screen
    send(W, 'agent:confirm', { id, runId, action: req.action, target: String(req.target ?? ''), reason: where + String(req.reason ?? ''), question: req.question });
    if (!W.ghostsOpen && W.win.isFocused()) W.shellView.webContents.focus();
    decision = require('./agent-confirm').question({ win: W.win, Notification: testNotification(), body: req.question || 'Allow this action?',
      focus: () => { W.win.restore(); W.win.show(); W.win.focus(); W.shellView.webContents.focus(); send(W, 'agent:confirm', { id, focus: true }); },
      settle: finish, timeoutMs: CONFIRM_TIMEOUT_MS, signal: req.signal });
  });
  const notes = [];
  let count = 0;
  const panelRun = { steer(text, target) {
    if (target !== turn || ctrl.signal.aborted) return { ok: false, error: 'not-running' };
    if (count >= 20) return { ok: false, error: 'limit', message: 'Note limit reached' };
    count++;
    notes.push(text);
    for (const [id, answer] of W.pending) if (id.startsWith(runId + ':')) answer(false);
    return { ok: true };
  } };
  if (receipt && W.panelRun) return { ok: false, error: 'busy' };
  const replay = receipt && { runId };
  if (receipt) { W.panelRun = panelRun; W.panelReplay = replay; }
  const page = m.pageFor(runTab);
  const ctrl = new AbortController();
  W.live.add(ctrl); W.agentTabs.add(runTab);
  const runWc = receipt ? m.wcOf(runTab) : null, visited = (_e, url) => { const h = hostOf(url); if (h) receipt.sites.add(h); };
  runWc?.on('did-navigate', visited);
  const sealed = () => {
    if (!receipt) return;
    const recordedTabs = require('./replays').recordings(replay, P).length;
    return { ...(recordedTabs ? { recordedTabs } : {}), sites: [...receipt.sites].slice(0, 12),
      moreSites: Math.max(0, receipt.sites.size - 12), typed: receipt.typed, signedIn: [...receipt.signedIn].slice(0, 6),
      allowed: receipt.allowed, declined: receipt.declined };
  };
  const stopped = () => { log({ kind: 'info', text: 'stopped' }); return { ok: false, runId, error: 'stopped', message: 'stopped' }; };
  const remaining = () => notes.length ? { unread: notes.splice(0) } : {};
  try {
    let resultTab = runTab;
    const r = await fn({ ...args, notes, page, log, confirm, signal: ctrl.signal, profile: P, tabId: runTab,
      onGhost: receipt ? g => require('./replays').associate(P, replay, g) : undefined,
      onTask: receipt && turn ? task => {
        panelRun.task = task;
        send(W, 'agent:log', { kind: 'task', runId, turn, taskId: task.id });
        task.linkComposer('bar', () => {
          if (ctrl.signal.aborted || W.pending.size || !focusRun()) return false;
          send(W, 'agent:log', { kind: 'focus', runId, turn, taskId: task.id });
          return true;
        });
      } : undefined,
      onSteer: receipt && turn ? text => {
        if (W.panelRun !== panelRun) return { ok: false, error: 'not-running' };
        if ([...W.pending.keys()].some(id => id.startsWith(runId + ':')))
          return { ok: false, error: 'approval', message: 'Review the task request first' };
        const result = panelRun.steer(text, turn);
        if (result.ok) log({ kind: 'info', text: 'Steered from Ghost tabs' });
        return result;
      } : undefined,
      onResultTab: id => { if (Number.isInteger(id)) resultTab = id; } });
    if (receipt && r.ok) W.panelTab = r.tabId ?? resultTab;
    // the log line goes out before the invoke resolves: the shell drops log lines after that
    const result = r?.error === 'stopped' ? stopped() : { ...r, runId };
    return { ...result, ...remaining(), ...(receipt ? { receipt: sealed() } : {}) };
  } catch (err) {
    const result = ctrl.signal.aborted ? stopped() : { ok: false, runId, error: 'internal', message: String(err && err.message || err) };
    return { ...result, ...remaining(), ...(receipt ? { receipt: sealed() } : {}) };
  } finally { if (W.panelRun === panelRun) delete W.panelRun; W.live.delete(ctrl); W.agentTabs.delete(runTab); if (runWc && !runWc.isDestroyed()) runWc.removeListener('did-navigate', visited); }
}

/** Aborts every running ask/do of W and answers its open confirms with "no". Does not stop page loads. */
function stopAgent(W) {
  const stopped = W.live.size > 0;
  for (const c of W.live) c.abort();
  for (const resolve of [...W.pending.values()]) resolve(false);
  return { ok: true, stopped };
}

/** provider omitted = P's current one; an unknown provider gives null. Key slots: 'anthropic' or 'openai-compatible@<origin>'. */
const slotFor = (provider, P) => (provider === 'google-safe-browsing' ? safeBrowsing.SLOT : provider === undefined ? agent.keySlot(undefined, P)
  : typeof provider === 'string' ? (providers.slotOf(provider) || agent.keySlot(provider, P)) : null);

function openFiles(W, paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 32) return BAD;
  const urls = paths.map(p => typeof p === 'string' && p.length <= 2048 && path.isAbsolute(p) ? localFiles.fileUrl(p) : null);
  if (urls.some(u => !u || internalPages.pageOf(u) || tabs.isHomeUrl(u))) return BAD;
  const ids = urls.map(url => W.tabs.create({ url }));
  return { ok: true, ids };
}
async function openFile(W) {
  const r = await require('electron').dialog.showOpenDialog(W.win, { title: 'Open file', properties: ['openFile', 'multiSelections'] });
  if (!r.canceled && alive(W)) return openFiles(W, r.filePaths);
}

// A New Tab gesture in the vertical layout edits a destination first. The
// tabs:new API, /new and callers opening a particular URL still create tabs.
function requestNewTab(W) {
  if (plugins.of(W.profile).data.layout.verticalTabs) return focusShell(W, 'new-tab');
  newTab(W);
}
function newTab(W) {
  require('./home-themes').arrival(W.profile, 'newtab');
  const id = W.tabs.create({ regular: true });
  W.dashboardName = 'home'; dashboards.syncBackground(W.profile);
  // In a vertical layout Enter on an empty picker has already confirmed Home.
  if (!plugins.of(W.profile).data.layout.verticalTabs) focusShell(W, 'address');
  return id;
}

/** Pass D1 (25.4): Settings always open in the parent profile's window, from a Private window's bar, menu or card alike. */
async function openSettingsFor(P) {
  const B = profiles.base(P);
  if (B !== P) { const r = await profiles.open(B.id); if (!r.ok) return r; }
  const m = Wof(B)?.tabs;
  return m ? { ok: true, m, id: m.openSettings() } : BAD;
}

function registerIpc() {
  require('./welcome').register({ handle, settings, reveal: W => { endPageFs(W); W.overlayOpen = true; W.pageOnly = false; layout(W); } });
  require('./feedback').register(
    { handle, reveal: W => { endPageFs(W); W.overlayOpen = true; W.pageOnly = false; layout(W); raiseShell(W); } },
    { channel: () => require('./updates').channel() }
  );
  const M = ({ profile }) => Wof(profile).tabs; // the sender's window's tab manager (handle() made sure it exists)
  handle('files:open', ({ paths }, { W }) => openFiles(W, paths));
  handle('files:pick', async (_r, { W }) => (await openFile(W)) || { ok: true }); // §283: the bar's /open file (Windows has no File menu)
  ipcMain.on('files:drop', (e, paths) => {
    if (e.senderFrame !== e.sender.mainFrame) return;
    const W = [...allW].find(W => W.tabs.idOf(e.sender) != null && !tabs.isInternalUrl(e.senderFrame.url));
    if (W && profiles.isUnlocked(W.profile)) openFiles(W, paths);
  });
  handle('tabs:new', ({ url, temporary }, meta) => {
    const m = M(meta);
    if (temporary === true) { // §189: a temporary tab, its cookies and storage thrown away when it closes
      if (meta.profile.incognito) return { ok: false, error: 'refused', message: 'Private windows are temporary already' };
      const id = m.create({ url: 'about:blank', temporary: true }); focusShell(Wof(meta.profile), 'address'); return { ok: true, id };
    }
    if (url == null) return { ok: true, id: newTab(meta.W) };
    const input = address(url);
    if (input == null) return BAD;
    const n = m.normalizeInput(input);
    if (!n.ok) return n;
    const id = m.create({ url: n.url });
    return id == null ? (settings.aiOn() ? { ok: false, error: 'no-tab' } : { ...settings.AI_OFF }) : { ok: true, id };
  });
  handle('tabs:volume', ({ id, value }, meta) => (posInt(id) && Number.isInteger(value) && value >= 0 && value <= 100 ? (M(meta).setVolume(id, value / 100) ? { ok: true } : { ok: false, error: 'no-tab' }) : BAD)); // §195
  handle('tabs:close', ({ id }, meta) => (posInt(id) ? (M(meta).close(id) ? { ok: true } : { ok: false, error: 'no-tab' }) : BAD));
  handle('tabs:activate', ({ id }, meta) => (posInt(id) ? (M(meta).list().tabs.find(t => t.id === id)?.homeItem ? dashboards.home(meta.profile, { startPage: true }) : M(meta).activate(id) ? { ok: true } : { ok: false, error: 'no-tab' }) : BAD));
  // §311: multi-window launch + cross-window tab tear-off and melding
  handle('windows:new', (_p, { profile }) => openNewWindow(profile));
  handle('tabs:drag-move', ({ ids, gid, x, y, pinned, heartbeat, startX, startY }, { W }) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return BAD;
    if (heartbeat) {
      if (dragSession?.W === W) trackTabDrag(W);
      return { ok: true };
    }
    const info = dragInfo(W, ids, gid);
    trackTabDrag(W);
    const drawing = drawingDrop(W, ids, x, y);
    setDrawingHover(drawing);
    if (drawing) { clearDragPreview(); showDragGhost(x, y, info, W, ids, gid, true); dragGhost.update("document.querySelector('header').dataset.add='+'"); return { ok:true, mode:'add' }; }
    if (dragGhost) dragGhost.update("delete document.querySelector('header').dataset.add");
    if (W.profile.incognito) return { ok: false, error: 'incognito', message: 'not in an incognito window' };
    const sole = W.tabs.has(ids?.[0]) && tabActions.remainingNonHome(W.tabs) === 1;
    if (sole && W.win.isFullScreen()) return { ok: true, mode: 'reposition', movingWindow: true };
    if (sole) {
      const bounds = clampDropBounds(W, x, y);
      const origin = dragSession.origin;
      if (Number.isFinite(startX) && Number.isFinite(startY)) {
        W.win.setPosition(Math.round(origin.x + x - startX), Math.round(origin.y + y - startY));
      } else W.win.setPosition(bounds.x, bounds.y);
    }
    const hit = hitTargetWindow(W, x, y);
    if (dragTarget && dragTarget !== hit?.W) clearDragPreview();
    if (hit) {
      if (!sole) showDragGhost(x, y, info, W, ids, gid, true);
      dragTarget = hit.W;
      try {
        hit.view.webContents.send('tabs:drag-preview', { active: true, x: hit.localX, y: hit.localY, pinned: pinned === true, isGroup: Number.isInteger(gid) && gid > 0, count: info.count, title: info.title, color: info.color });
      } catch {}
      return { ok: true, mode: 'meld', movingWindow: sole };
    }
    clearDragPreview();
    if (!sole) showDragGhost(x, y, info, W, ids, gid, false);
    return { ok: true, mode: 'detach', movingWindow: sole };
  });
  handle('tabs:drag-cancel', (_args, { W }) => { if (dragSession?.W === W) stopTabDrag(); return { ok: true }; });
  handle('tabs:drag-end', ({ ids, gid, x, y, pinned }, { W }) => finishTabDrag(W, { ids, gid, x, y, pinned }));

  handle('nav:go', ({ input }, meta) => {
    const m = M(meta), s = address(input);
    if (s == null) return BAD;
    const n = m.normalizeInput(s);
    if (!n.ok) return n;
    if (!meta.profile.incognito) history.of(meta.profile).markTyped(m.activeId()); // typed or picked in the bar: weighs more in the bar's suggestions
    const r = m.navigate(m.activeId(), n.url);
    if (!r) return { ok: false, error: 'no-tab' };
    if (typeof r === 'object' && r.ok === false) return r;
    const wc = m.wcOf(m.activeId());
    if (wc) wc.focus(); // the keyboard goes to the page (space, arrows, PageDown scroll it), as after a tab switch
    return { ok: true, url: n.home ? tabs.HOME_LABEL : n.url };
  });
  for (const [ch, name] of [['nav:back', 'back'], ['nav:forward', 'forward'], ['nav:reload', 'reload'], ['nav:stop', 'stop']]) {
    handle(ch, (_p, meta) => { const m = M(meta); return m[name](m.activeId()) ? { ok: true } : { ok: false, error: 'no-tab' }; });
  }

  // The start page's commands (17.8.2): a hidden one (not a dashboard, Show in bar off) is refused, nothing driven.
  handle('home:command', ({text}, {profile}) => homeCommand(profile,text));
  handle('home:state', async (_p, meta) => {
    const m = meta.W.tabs, tabId = m.homeTab({startPage:true});
    if (tabId == null) return { ok: false, error: 'no-home' };
    return { ok: true, tabId, state: await m.homeState(tabId) };
  });

  // "@2" / "@github" pull other tabs of this space into /ask (14.8): at most 4, never the active one, never internal pages
  const panelPrior = prior => prior === undefined ? [] : Array.isArray(prior) && prior.length <= 4 && prior.every(x => x && typeof x.q === 'string' && typeof x.a === 'string' && x.q.length <= 2000 && x.a.length <= 12000) ? prior.map(x => ({ q: x.q, a: x.a })) : null;
  handle('agent:ask', ({ question, prior }, meta) => {
    const m = M(meta), q = str(question);
    if (!q) return BAD;
    // the panel's follow-up field: at most four earlier exchanges, bounded text, never a key
    const earlier = panelPrior(prior);
    if (!earlier) return BAD;
    if (earlier.some(x => KEYISH.test(x.q))) return KEY_IN_TEXT;
    const mt = agent.parseMentions(q), here = m.activeId();
    const ids = [...new Set(mt.refs.map(m.resolveRef))].filter(id => id != null && id !== here).slice(0, 4);
    return agentCall(Wof(meta.profile), meta.profile, agent.ask, { question: mt.question.trim() || q, others: ids.map(m.pageFor).filter(Boolean), prior: earlier });
  });
  handle('agent:steer', ({ text, turn }, meta) => {
    const owner = meta.W, value = typeof text === 'string' && text.trim();
    if (!value || value.length > 2000) return BAD;
    return owner.panelRun?.steer(value, turn) || { ok: false, error: 'not-running' };
  });
  handle('agent:replay', ({ runId }, { W }) =>
    showTaskReplay(W, Number.isSafeInteger(runId) && W.panelReplay?.runId === runId && !W.panelRun ? W.panelReplay : null));
  handle('agent:do', ({ goal, lab, background, prior, turn }, meta) => {
    const g = str(goal), earlier = panelPrior(prior);
    if (!g || !earlier || (turn !== undefined && (!Number.isSafeInteger(turn) || turn < 1))) return BAD;
    if (earlier.some(x => KEYISH.test(x.q) || KEYISH.test(x.a))) return KEY_IN_TEXT;
    return agentCall(meta.W, meta.profile, agent.run, { goal: g, lab: lab === true, background: background === true, prior: earlier }, turn);
  });
  handle('agent:tldr', (_p, meta) => agentCall(Wof(meta.profile), meta.profile, agent.tldr, {}));
  handle('agent:plan', ({ goal }, meta) => { const g = str(goal); return g ? agentCall(Wof(meta.profile), meta.profile, agent.plan, { goal: g }) : BAD; }); // §206
  handle('agent:stop', (_p, meta) => stopAgent(Wof(meta.profile)));
  handle('agent:confirm-reply', ({ id, ok }, meta) => {
    if (!str(id) || typeof ok !== 'boolean') return BAD;
    const resolve = Wof(meta.profile).pending.get(id);
    if (!resolve) return { ok: false, error: 'unknown-id' };
    resolve(ok);
    return { ok: true };
  });

  handle('prompt:list',(_,{profile})=>({ok:true,prompts:[...Wof(profile).prompts.values()].map(p=>p.ask).filter(p=>MIRRORED(p.kind))}),['chat','lab']);
  handle('prompt:reply', ({ id, choice, values }, meta) => {
    const p = typeof id === 'string' ? Wof(meta.profile).prompts.get(id) : null;
    if (!p) return { ok: false, error: 'unknown-id' };
    if(meta.from!=='shell'&&!MIRRORED(p.ask.kind))return FORBIDDEN;
    if (!p.ids.includes(choice)) return BAD;
    if (p.ask.fields && choice !== p.ask.safe) { // §187: typed in the shell's own card only, handed to the waiting request
      if (meta.from !== 'shell' || !values || typeof values.user !== 'string' || typeof values.pass !== 'string' || values.user.length > 512 || values.pass.length > 1024) return BAD;
      p.onValues?.({ user: values.user, pass: values.pass });
    }
    p.finish(choice);
    return { ok: true };
  }, ['shell','chat','lab']);
  handle('shortcuts:get', (_p, { profile: P }) => ({ ok: true, value: settings.of(P).get('shortcuts'), siteKeywords: settings.of(P).get('siteKeywords') }));
  handle('shortcuts:run', ({ id }, { W }) => {
    if (W.welcomeModal || W.feedbackModal) return { ok: false, error: 'busy' };
    if (!require('./shortcuts').rows.some(row => row.id === id)) return BAD;
    if (menuProfile !== W.profile.id) buildMenu(W);
    const item = Menu.getApplicationMenu()?.getMenuItemById('shortcut:' + id);
    if (!item) return BAD;
    shortcutWindow = W;
    try { item.click(item, W.win); return { ok: true }; } finally { shortcutWindow = null; }
  });
  // Settings keeps its open groups in this window only.
  handle('settings:sections', ({ open, recording }, { W, sender }) => {
    if (recording !== undefined && typeof recording !== 'boolean') return BAD;
    if (open !== undefined && (!Array.isArray(open) || open.length > SECTIONS.size || open.some(s => !SECTIONS.has(s)))) return BAD;
    if (recording !== undefined) require('./tab-keys').recording(sender, recording);
    if (open !== undefined) W.settingsSections = [...new Set(open)];
    return { ok: true, open: W.settingsSections || [] };
  }, 'settings');
  handle('settings:public-doc', ({ name }, { W }) => {
    const file = { privacy: 'PRIVACY.md', credits: 'THIRD-PARTY-NOTICES.md' }[name];
    if (typeof name !== 'string' || !file) return { ok: false, error: 'bad-input' };
    W.tabs.create({ url: 'https://github.com/yjay18/epoch-browser/blob/main/' + file });
    return { ok: true };
  }, 'settings');
  handle('settings:open', async ({ section }, meta) => {
    if (section !== undefined && !SECTIONS.has(section)) return BAD;
    const r = await openSettingsFor(meta.profile);
    if (!r.ok) return r;
    const { m, id } = r;
    if (section) {
      const wc = m.wcOf(id);
      if (wc) {
        const go = () => { wc.send('settings:section', { section }); wc.executeJavaScript(`location.hash = ${JSON.stringify('#' + section)}`).catch(() => {}); };
        if (wc.isLoading() || !wc.getURL()) wc.once('did-finish-load', go); else go();
      }
    }
    return { ok: true, id };
  }, ['shell', 'chat']);
  // pass 4 (16.9): /chat and the bar's chat icon open the side panel beside the page; its "expand" (chat:expand) opens
  // the full epoch://chat tab, which then replaces the panel.
  handle('chat:open', (_p, meta) => ({ ok: true, open: setDock(Wof(meta.profile), true) }));
  handle('dashboard:chat', async ({id,kind}, {profile}) => {
    if(typeof id!=='string'||id.length>80)return BAD;
    const request=kind===undefined?undefined:require('./dashboard-gallery').prefill(kind,dashboards.sourceRegistry);
    const d = require('./dashboards').of(profile).get(id);
    if (!d) return {ok:false,error:'not-found'};
    const W = Wof(profile);
    setDock(W, true);
    const wc = W.dock.webContents;
    if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve));
    wc.send('chat:update', {kind:'dashboard-context',id:d.id,name:d.name,request});
    return {ok:true};
  }, ['dashboard']);
  handle('chat:bar', async ({text},{profile}) => {
    if(typeof text!=='string'||!text.trim()||text.length>16000)return BAD;
    const W=Wof(profile);
    if(!setDock(W,true)||!W.dock)return settings.AI_OFF;
    const wc=W.dock.webContents;
    if(wc.isLoading())await new Promise(resolve=>wc.once('did-finish-load',resolve));
    return chatStore.of(profile).barSend(text, W.tabs);
  });
  handle('chat:toggle', (_p, meta) => { const W = Wof(meta.profile); return { ok: true, open: setDock(W, !W.dockOpen) }; });
  handle('import:open', (_p, meta) => ({ ok: true, id: M(meta).openImport() }), ['shell', 'settings']);

  // Settings › AI: the native picker chooses the file (never a path the page supplies), then the confirm card in the bar
  handle('keys:import', async (_p, { profile }) => {
    const W = Wof(profile);
    if (importing.has(W)) return { ok: false, error: 'busy', message: 'an import is already waiting for an answer' };
    const { dialog } = require('electron');
    const r = await dialog.showOpenDialog(W.win, { title: 'Import API keys', buttonLabel: 'Choose', properties: ['openFile', 'showHiddenFiles'] });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, error: 'cancelled' };
    return importKeysFrom(W, r.filePaths[0]);
  }, 'settings');
  handle('ui:focus-bar', ({ target, text }, { W, sender }) => {
    if (text !== undefined && (typeof text !== 'string' || text.length > 200)) return BAD;
    if (target === 'page') {
      if (W.shellView.webContents.isFocused() && !W.welcomeModal && !W.feedbackModal)
        W.tabs.wcOf(W.tabs.activeId())?.focus();
    } else if (target === 'new-tab') {
      if (!W.welcomeModal && !W.feedbackModal) requestNewTab(W);
    } else if (['address','command','find','tabs',...RAIL_BUTTONS].includes(target)) {
      if (target === 'trail' && text === 'hold') { // the button may be up by now
        if (W.railPress && sender === W.tabRail?.webContents) W.railPress = 'hold'; else text = '';
      }
      focusShell(W, target, text);
    } else return BAD;
    return { ok: true };
  });
  handle('ui:rail-collapse', ({ collapsed }, { W }) =>
    typeof collapsed === 'boolean' ? settings.of(W.profile).set('tabRail', { collapsed }) : BAD);
  handle('ui:rail-reveal', ({ open }, { W }) => { // §191: the auto-hidden tab rail's edge; the sender's window
    if (typeof open !== 'boolean') return BAD;
    if (W.railRevealed !== open) { W.railRevealed = open; layout(W); }
    return { ok: true };
  });
  handle('ui:bar-reveal', ({ open }, { W }) => { // Ordinary auto-hide; the sender's window (PASSIVE).
    if (typeof open !== 'boolean') return BAD;
    W.barRevealed = open; layout(W); return { ok: true };
  });
  handle('ui:bar-hold', ({ held, note }, { W }) => { // §451: the bar needs its row, or has a short message to float
    if (typeof held !== 'boolean' || typeof note !== 'boolean') return BAD;
    if (W.barHeld !== held || W.barNote !== note) { W.barHeld = held; W.barNote = note; if (W.sideTabs) layout(W); }
    return { ok: true };
  });
  handle('ui:say', ({ text, ms }, { W }) => { // §451: the tab rail has no room for a message, so the bar shows it
    if (typeof text !== 'string' || !text || text.length > 200 || !(ms > 0 && ms <= 10000)) return BAD;
    send(W, 'ui:echo', { text, ms }); return { ok: true };
  });
  handle('ui:overlay', ({ open, page }, { W }) => {
    if (typeof open !== 'boolean' || (page !== undefined && typeof page !== 'boolean')) return BAD;
    // A close animation or a background refresh can finish after focus moved elsewhere.
    W.overlayOpen = open;
    W.pageOnly = open && page === true && W.tabs.list().tabs.some(t => t.id === W.tabs.activeId() && tabs.SHELL_PAGES.includes(t.internal));
    layout(W);
    return { ok: true };
  });
}

const reloadPage = (W, id) => (sidebar.focused(W) ? sidebar.action(W, 'reload') : W.tabs.reload(id));
function buildMenu(target = focusedW()) {
  const on = fn => () => { const W = shortcutWindow || focusedW(); if (W && !W.welcomeModal && !W.feedbackModal) fn(W, W.profile); }, fsW = target;
  const onActive = fn => on(W => { const id = W.tabs.activeId(); if (id != null) fn(W, id); });
  // §447: with every window closed these open one; `then` runs in it
  const orOpen = (fn, then = () => {}) => () => { if (shortcutWindow || focusedW()) on(fn)(); else lastWindow().then(W => { if (W) return then(W); }).catch(() => {}); };
  const shortcuts = require('./shortcuts'), saved = fsW ? settings.of(fsW.profile).get('shortcuts') : {};
  // a fixed key gives way to a command the owner put there
  const spare = key => !Object.values(saved).includes(key) && { accelerator: key, visible: false, acceleratorWorksWhenHidden: true };
  const binding = id => ({ id: 'shortcut:' + id, visible: settings.aiOn() || !require('./command-list').find(c => c.c === id)?.ai, accelerator: !settings.aiOn() && require('./command-list').find(c => c.c === id)?.ai ? undefined : shortcuts.effective(id, saved) || undefined });
  menuProfile = fsW?.profile.id;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'New window', ...binding('/new window'), click: orOpen((_W, P) => openNewWindow(P)) },
      { label: 'New incognito window', click: on((_W, P) => incognito.open(profiles.base(P))) },
      { type: 'separator' },
      { label: 'Open file…', accelerator: 'CmdOrCtrl+O', click: orOpen(openFile, openFile) }
    ] },
    { role: 'editMenu' }, // copy/paste need it on macOS
    { label: 'Help', submenu: [{ label: 'Take the tour', click: on(W => require('./welcome').tour(W)) }, ...(require('./feedback').configured() ? [{ label: 'Send feedback…', click: on(W => { require('./feedback').open(W).catch(() => {}); }) }] : [])] },
    // pass FS: macOS full screen with its standard shortcut (⌃⌘F); the label follows the focused window
    { label: 'View', submenu: [{ label: (menuFs = !!fsW && !!(fsW.fsTarget ?? fsW.winFs)) ? 'Exit full screen' : 'Enter full screen',
      ...binding('/fullscreen'), click: on(W => toggleFullScreen(W)) },
      { label: 'Visualizer', ...binding('/visualize'), click: on(W => visualizer.toggle(W)) },
      { label: 'Reader mode', ...binding('/reader'), click: on(W => reading.reader(W.profile, {}, W.tabs).catch(() => {})) },
      { label: 'Sidebar', ...binding('/sidebar'), click: on(W => { if (!W.profile.incognito) settings.of(W.profile).set('sidebar', { ...settings.of(W.profile).get('sidebar'), enabled: !settings.of(W.profile).get('sidebar').enabled }); }) }] },
    {
      label: 'Tab',
      submenu: [
        { label: 'New tab', ...binding('/new'), click: orOpen(requestNewTab) },
        { label: 'New incognito window', click: on(W => incognito.open(profiles.base(W.profile))) }, // pass D1: no shortcut
        { label: "Copy this page's link", ...binding('/copy link'), click: on(W => require('./tab-keys').copy(W)) },
        { label: 'Previous recent tab', ...binding('/previous tab'), click: on(W => W.tabs.cycleRecent(1)) },
        { label: 'Next recent tab', ...binding('/next tab'), click: on(W => W.tabs.cycleRecent(-1)) },
        { label: 'Reopen closed tab', ...binding('/reopen'), click: on((_W, P) => navExtras.reopen(P)) },
        { label: 'Close tab', ...binding('/close'), click: (...a) => { const f = BaseWindow.getFocusedWindow(); if (siteAppWindow(f)) f.close(); else onActive((W, id) => W.tabs.close(id))(...a); } },
        { label: 'Open location', ...binding('/location'), click: on(W => focusShell(W, 'address')) },
        { label: 'Bookmark this page', ...binding('/bookmark'), click: onActive((W, id) => {
          const r = bookmarks.of(W.profile).bookmarkActive(id);
          if (r.choose) send(W, 'bookmarks:update', { choose: r.choose });
        }) },
        { label: 'Back', ...binding('/back'), click: onActive((W, id) => W.tabs.back(id)) },
        { label: 'Forward', ...binding('/forward'), click: onActive((W, id) => W.tabs.forward(id)) },
        { label: 'Reload page', ...binding('/reload'), click: onActive(reloadPage) }, // not role:'reload', which reloads the shell
        ...(process.platform !== 'darwin' && spare('F5') ? [{ label: 'Reload page', ...spare('F5'), click: onActive(reloadPage) }] : []),
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(n => (spare('CmdOrCtrl+' + n) ? [{ label: n === 9 ? 'Last tab' : 'Tab ' + n, ...spare('CmdOrCtrl+' + n), click: on(W => W.tabs.activateAt(n)) }] : []))
      ]
    },
    {
      label: 'Page',
      submenu: [
        { label: 'Find…', ...binding('/find'), click: on(W => focusShell(W, 'find')) },
        { type: 'separator' },
        { label: 'Zoom in', ...binding('/zoom in'), click: on((W, P) => sidebar.focused(W) ? sidebar.action(W, 'in') : navExtras.zoom('in', P)) },
        { label: 'Zoom in', accelerator: shortcuts.effective('/zoom in', saved) === 'CmdOrCtrl+Plus' ? 'CmdOrCtrl+=' : undefined, visible: false, acceleratorWorksWhenHidden: true, click: on((W, P) => sidebar.focused(W) ? sidebar.action(W, 'in') : navExtras.zoom('in', P)) },
        { label: 'Zoom out', ...binding('/zoom out'), click: on((W, P) => sidebar.focused(W) ? sidebar.action(W, 'out') : navExtras.zoom('out', P)) },
        { label: 'Actual size', ...binding('/zoom reset'), click: on((W, P) => sidebar.focused(W) ? sidebar.action(W, 'reset') : navExtras.zoom('reset', P)) },
        { type: 'separator' },
        // pass D1 (25.6): ⌘P is the one new shortcut (the standard macOS print)
        // through the bar's own /print and /pdf, so a refusal (the start page, an Epoch page) shows there too
        { label: 'Print…', ...binding('/print'), click: on(W => { W.shellView.webContents.executeJavaScript('printPage(false)').catch(() => {}); }) },
        { label: 'Save as PDF…', click: on(W => { W.shellView.webContents.executeJavaScript('printPage(true)').catch(() => {}); }) },
        { type: 'separator' },
        { label: 'Developer tools', ...binding('/devtools'), click: on((_W, P) => navExtras.devtools(P)) },
        { type: 'separator' },
        { label: 'Rewrite with AI', ...binding('/rewrite'), click: on(W => { require('./write-ai').open(W.profile, W.tabs).catch(() => {}); }) }, // 70
        { label: 'Save to reading list', ...binding('/reading save'), click: on(W => { send(W, 'ui:focus', { target: 'reading-save' }); }) },
        { label: 'Reading list', enabled: !fsW?.profile.incognito, click: on(W => W.tabs.openInternal('reading-list')) },
        { label: 'Task manager', click: on(W => W.tabs.openInternal('tasks')) },
        { label: 'Keyboard shortcuts', ...binding('/shortcuts'), click: on(W => focusShell(W, 'shortcuts')) },
        { label: 'Settings', ...binding('/settings'), click: on(W => { openSettingsFor(W.profile).catch(() => {}); }) },
        { label: 'Screenshot and ask', ...binding('/screenshot ask'), click: on(W => { require('./image-actions').screenshot(W).catch(() => {}); }) },
        { label: 'Make art', visible: settings.aiOn(), enabled: !fsW?.profile.incognito, click: on(W => require('./art').open(W)) },
        { label: 'Describe images on this page', visible: settings.aiOn(), enabled: !fsW?.profile.incognito, click: on(W => { require('./image-actions').describe(W).catch(() => {}); }) },
        { label: 'Live captions', ...binding('/captions'), click: on(W => { require('./captions').begin(W, 'captions').then(r => { if (!r.ok) send(W, 'listen:error', r); }); }) },
        { label: 'Notes', click: on(W => require('./docs').workspace(W)) },
        { label: 'New doc', click: on(W => { const r = require('./docs').newDoc(W); if (!r.ok) prompt(W, { kind: 'docs', origin: 'Notes', text: r.message, choices: [{ id: 'ok', label: 'OK' }], safe: 'ok' }); }) },
        { label: 'Take meeting notes', ...binding('/meeting notes'), click: on(W => { require('./captions').begin(W, 'sheet').then(r => { if (!r.ok) send(W, 'listen:error', r); }); }) },
        { label: 'Talk to Epoch', visible: settings.aiOn(), id: 'shortcut:/talk', click: on(W => send(W, 'voice:push', { toggle: true })) },
        { label: 'Hands-free', ...binding('/handsfree'), ...((settings.aiOn() && !fsW?.profile.incognito && !!(fsW && require('./media-ai').capabilities(fsW.profile).realtime)) ? {} : { visible: false, accelerator: undefined }), click: on(W => { require('./voice-realtime').toggleHandsFree(W).catch(() => {}); }) },
        { label: 'Read aloud', ...binding('/read aloud'), click: on(W => require('./read-aloud').start(W).catch(() => {})) },
        { label: 'Downloads', ...binding('/downloads'), click: on(W => focusShell(W, 'downloads')) }
      ]
    },
    ...(process.platform === 'darwin' ? [{ role: 'windowMenu' }] : []) // ⌘M; on Windows its Close would take Ctrl+W from tabs
  ]));
}

let reported = false;
/** Test modes print exactly one stdout line, then exit. */
function report(obj) {
  if (reported) return;
  reported = true;
  process.stdout.write(JSON.stringify(obj) + '\n', () => app.exit(obj.ok ? 0 : 1)); // macOS pipes are async: flush before exit
}

function runSmoke(W) {
  const checks = { shell: false, preload: false, home: false, homeRun: false, barH: false };
  const finish = (ok, error) => report(ok ? { ok, checks } : { ok, checks, error });
  setTimeout(() => finish(false, 'timeout'), SMOKE_TIMEOUT_MS);
  const S = js => W.shellView.webContents.executeJavaScript(js);
  (async () => {
    await W.shellReady;
    // did-finish-load alone passes even when shell.js throws; also require that it rendered a tab
    for (let i = 0; i < 40 && !checks.shell; i++) {
      checks.shell = await S("document.querySelectorAll('#tabs .tab').length > 0") === true;
      if (!checks.shell) await new Promise(r => setTimeout(r, 50));
    }
    checks.preload = await S("typeof window.epoch?.nav?.go === 'function'") === true;
    // --bar-h matches the bar, and the one bar (address, search, Ask, commands) sits in row 2, below the tabs, inside the bar
    checks.barH = await S(`(() => {
      const c = document.querySelector('#cmd')?.getBoundingClientRect(), a = document.querySelector('.row1')?.getBoundingClientRect();
      return getComputedStyle(document.documentElement).getPropertyValue('--bar-h').trim() === '${W.barH}px' && !document.querySelector('#address')
        && !!c && !!a && c.height > 0 && c.top >= a.bottom && c.bottom <= ${W.barH};
    })()`) === true;
    const home = W.tabs.homeTab(), row = W.tabs.list().tabs.find(t => t.id === home);
    checks.home = !!row?.homeItem;
    // A deliberately lazy background Home has no document to inspect yet.
    if (row?.lazy) checks.homeRun = true;
    else if (row?.internal === 'dashboard') checks.homeRun = await W.tabs.wcOf(home).executeJavaScript("typeof epochDashboard?.current==='function'");
    else {
      const state = await W.tabs.homeState(home);
      checks.homeRun = !!state && Array.isArray(state.commands) && state.commands.length > 0;
    }
    finish(Object.values(checks).every(Boolean), 'check-failed');
  })().catch(e => { process.stderr.write(`smoke: ${e.message}\n`); finish(false, e.code || 'error'); });
}

function runShot(W) {
  const fail = e => { if (e?.stack) process.stderr.write(e.stack + '\n'); report({ ok: false, error: String(e && e.message || e) }); };
  setTimeout(() => fail('timeout'), SHOT_TIMEOUT_MS);
  W.shellReady
    .then(() => require('./shot').run({ win: W.win, shellView: W.shellView, tabs: W.tabs, agent, layout: () => layout(W),
      focusShell: (t, x) => focusShell(W, t, x), stopAgent: () => stopAgent(W), barH: BAR_H, dir: SHOT_DIR,
      prompt: (req, o) => prompt(W, req, o), setDock: open => setDock(W, open), dockView: () => W.dock, profile: W.profile,
      importKeys: file => importKeysFrom(W, file), toggleFullScreen: () => toggleFullScreen(W), setGhosts: open => setGhosts(W, open), ghostView: () => W.ghostView }))
    .then(({ scale, files }) => report({ ok: true, scale, files }), fail);
}

// A store file that could not be read was moved aside (<file>.bad) and started fresh: say so once, never silently.
const DATA_NAMES = { 'archived-tabs.json': 'archived tabs', 'usage.json': 'spend counters', 'usage-caps.json': 'spending caps and plans', 'models.json': 'model lists and hand-set prices',
  'key-meta.json': 'key expiry dates', 'settings.json': 'settings', 'bookmarks.json': 'bookmarks', 'history.json': 'history', 'session.json': 'open tabs',
  'permissions.json': 'site permissions', 'mcp-agents.json': 'outside-agent approvals',
  'profiles.json': 'profile list', 'profile.json': 'profile details', 'spaces.json': 'spaces', 'start-page.json': 'start-page settings' }; // pass 4.5
function reportDamaged(W) {
  providers.cache(); // models.json is read lazily: read it now, so a damaged one is told with the rest
  const lost = [...require('./store').readJson.damaged].map(f => DATA_NAMES[f] || f);
  if (!lost.length) return;
  const names = lost.length > 1 ? `${lost.slice(0, -1).join(', ')} and ${lost.at(-1)}` : lost[0];
  const what = `your saved ${names} could not be read, so ${lost.length > 1 ? 'they' : 'it'} started fresh · a copy was kept as .bad · check settings`;
  notify({ title: 'Epoch · saved data', body: what[0].toUpperCase() + what.slice(1) });
  W.shellReady.then(() => prompt(W, { kind: 'data', origin: 'Epoch', text: what,
    choices: [{ id: 'settings', label: 'open settings' }, { id: 'dismiss', label: 'dismiss' }], safe: 'dismiss' }))
    .then(c => { if (c === 'settings' && alive(W)) return openSettingsFor(W.profile); }).catch(() => {});
}

/** What the migration (17.5) wants the owner to know, once, as a card in the first window: never a failure. */
function reportMigration(W, mig) {
  const n = mig && mig.notes;
  if (!n || typeof n !== 'object') return;
  const names = a => { const l = (Array.isArray(a) ? a : []).map(f => DATA_NAMES[f] || String(f)); return l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] || ''; };
  const bits = [];
  if (n.late) bits.push(`an older Epoch saved ${names(n.late)} here after the update · kept in the ${n.lateDir} folder in Epoch's data folder, not merged`);
  if (n.conflict) bits.push(`your ${names(n.conflict)} changed in both versions · this one is kept, the older Epoch's copy is in the backup folder`);
  if (n.adopted) bits.push(`your ${names(n.adopted)} from an older Epoch were carried over`);
  if (n.unreadable) bits.push(`your saved ${names(n.unreadable)} could not be read (file permissions), so ${n.unreadable.length > 1 ? 'they' : 'it'} started fresh · the old file is still in Epoch's data folder`);
  for (const k of ['pending', 'shared', 'registry', 'error']) if (n[k]) process.stderr.write(`migration: ${k} ${JSON.stringify(n[k]).slice(0, 300)}\n`); // retried at the next launch
  if (!bits.length) return;
  const what = bits.join(' · ');
  notify({ title: 'Epoch · saved data', body: what[0].toUpperCase() + what.slice(1) });
  W.shellReady.then(() => prompt(W, { kind: 'data', origin: 'Epoch', text: what, choices: [{ id: 'dismiss', label: 'dismiss' }], safe: 'dismiss' })).catch(() => {});
}

app.whenReady().then(async () => {
  require('./http').install(); // main-process fetch goes through Chromium's network stack (55): proxies, VPNs, hardened runtime
  if ((SMOKE || SHOT) && app.dock) { try { app.dock.hide(); } catch {} } // test runs never show a Dock icon or take focus
  importers.startup();
  if (SMOKE && process.argv.includes('--net-probe')) { // diagnose a packaged build's main-process networking: no key is sent
    const r = await fetch('https://api.anthropic.com/v1/models').then(x => ({ ok: true, status: x.status }), e => ({ ok: false, error: String(e && e.message), cause: String(e && e.cause && (e.cause.code || e.cause.message)) }));
    process.stdout.write(JSON.stringify(r) + '\n'); return app.exit(0);
  }
  if (SHOT && !SHOT_DIR) return report({ ok: false, error: 'usage: electron . --shot <dir>' });
  const userData = app.getPath('userData');
  const freshInstall = require('./minimal-start').isFreshInstall(userData);
  const restoreResult = require('./recovery').prepare(userData, SMOKE || SHOT ? null : app.getVersion());
  // pass 4.5 (17.5): the one-time, verified move of pass-3/4 data into the first profile, before any store reads a file.
  // A failed migration changed nothing: open no window and say so (tests get the one JSON line).
  const mig = await migrate.run(userData, { safe: require('electron').safeStorage, isTest: SMOKE || SHOT });
  if (!mig || mig.ok !== true) {
    const why = `migration: ${(mig && (mig.error || mig.message)) || 'failed'}`;
    if (SMOKE || SHOT) return report({ ok: false, error: why });
    require('electron').dialog.showErrorBox('Epoch could not update its saved data', `Nothing was changed. Epoch will quit; try again, and if it keeps failing keep this message: ${why}`);
    return app.exit(1);
  }
  // The default session holds only the shells and internal pages: nothing is allowed, nothing downloads.
  // Web tabs use their profile's space sessions (spaces.of(P).sessionFor), set up by the modules' onSession hooks.
  require('./permissions').media.install(session.defaultSession);
  session.defaultSession.on('will-download', e => e.preventDefault());

  // The module context (17.2). ctx.root is the userData root (shared stores); ctx.forProfile(P) is the profile-bound
  // context (userData = P.dir; send/prompt/… bound to P's window, no-ops while it is closed) that handlers get as
  // meta.ctx. The unscoped send/prompt/… are deprecated: they go to the fallback profile's window.
  if (SMOKE || SHOT) require('./external-apps-test').install(require('electron').shell);
  if (SMOKE || SHOT) require('./https-only').setPortal(null); // §188: tests never ask Apple's check page
  ctx = { layout: W => layout(W), windowsOf, saveSessions: () => { for (const P of profiles.list()) saveSession(P); }, promptInWindow: (W, req, o) => prompt(W, req, o), homeCommands, homeCommand:(P,text)=>homeCommand(P,text,true), app, windows: () => [...allW], userData, root: userData, isTest: SMOKE || SHOT, handle, notify, profiles,
    extensionsChanged: (P, target) => {
      for (const W of windowsOf(P)) {
        if (target === 'bar') send(W, 'extensions:update', {});
        else sendTo(W, 'settings', 'extensions:update', {ok:true});
      }
    },
    ghostUpdate: (P, state) => { for (const W of windowsOf(P)) { const s = state(W); send(W, 'ghosts:update', s); sendTo(W, 'ghosts', 'ghosts:update', s); } },
    historyChanged: (P, cleared, resumeCleared = cleared) => {
      for (const W of windowsOf(P)) {
        send(W, 'history:changed', { cleared });
        if (cleared && resumeCleared) {
          for (const p of W.prompts.values()) if (p.ask.kind === 'recovery') p.finish('cleared');
          sendTo(W, 'resume', 'resume:changed', {cleared:true});
        }
      }
    },
    audioChanged: W => refreshTabSearch(W, true),
    bookmarksChanged: (P, data) => {
      for (const W of windowsOf(P)) send(W, 'bookmarks:update', W.tabs?.currentSpace() === data.space ? data : {});
    },
    ghostWindow: P => windowsOf(P).find(W => W.ghostsOpen && !W.ghostReplayOnly),
    showTaskReplay,
    toggleGhosts: W => ({ ok: true, open: setGhosts(W, !W.ghostsOpen) }),
    layoutWindow: W => layout(W),
    openBrowser: P => openWindow(P),
    openVoiceChat: async W => { if (!setDock(W, true) || !W.dock) return; const wc = W.dock.webContents; if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve)); },
    ensureDock: async W => {
      const dock = ensureDock(W);
      if (!dock) return null;
      const wc = dock.webContents;
      if (W.dockNeedsLoad) {
        W.dockNeedsLoad = false;
        await wc.loadURL(tabs.CHAT_URL + '?dock=1').catch(e => process.stderr.write(`chat panel load failed: ${e.message}\n`));
      } else if (wc.isLoading()) {
        await new Promise(resolve => wc.once('did-finish-load', resolve));
      }
      if (wc.isDestroyed()) return null;
      for (let i = 0; i < 40 && !wc.isDestroyed(); i++) {
        if (await wc.executeJavaScript('!!window.epochVoiceChat', true).catch(() => false)) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      await wc.executeJavaScript('window.epochVoiceChat?.ready || null', true).catch(() => {});
      return wc.isDestroyed() ? null : wc;
    },
    keysChanged: P => {
      if (focusedW()?.profile === P) buildMenu();
      const realtime = !!require('./media-ai').capabilities(P).realtime;
      for (const W of windowsOf(P)) send(W, 'voice:caps', { realtime });
    },
    // §184: a sketch goes to chat beside its page, as the bar's /restyle does, with the sketch picture attached
    chatWith: async (W, text, extra) => { if (!setDock(W, true) || !W.dock) return settings.AI_OFF; const wc = W.dock.webContents; if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve)); return chatStore.of(W.profile).barSend(text, W.tabs, extra); }, // §201
    sketchToChat: async (W, text, selectionId) => { if (!setDock(W, true) || !W.dock) return settings.AI_OFF; const wc = W.dock.webContents; if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve)); return chatStore.of(W.profile).barSend(text, W.tabs, { selectionId }); },
    openDock: W => ctx.openVoiceChat(W), // §121: the full chat tab goes back to the side panel
    focusChatTurn(W, wc, request) {
      if (!alive(W) || W.feedbackModal || W.welcomeModal || W.prompts.size || !wc || wc.isDestroyed() || wc.isCrashed()) return false;
      const dock = W.dock?.webContents === wc, tab = W.tabs.idOf(wc);
      if (!dock && (tab == null || !W.tabs.internalContents('chat').includes(wc))) return false;
      if (W.ghostsOpen) setGhosts(W, false);
      if (dock) {
        if (!W.dockOpen && !setDock(W, true)) return false;
      } else {
        W.tabs.activate(tab);
        if (W.tabs.activeId() !== tab) return false;
      }
      endPageFs(W);
      focusWindow(W);
      wc.focus();
      wc.send('chat:update', { kind: request.cardId ? 'review' : 'focus-turn', ...request });
      return true;
    },
    runVoiceAgent: (W, goal, voiceTainted) => agentCall(W, W.profile, agent.run, { goal, voiceTainted }),
    newWindow, // 27.3: another window of a profile (Move to new window)
    focusWindow, // §311: cross-window tab meld target activation
    closeWindowLater: (W, when) => setImmediate(() => { if (alive(W) && (!when || when())) { try { W.win.close(); } catch {} } }),
    // a task's commands go to the window it started in (skills.session keeps it): false when that window is gone
    useWindow: (P, W) => { if (!P || !W || !allW.has(W) || W.profile.id !== P.id || !W.tabs || !alive(W)) return false; if (windows.get(P.id) !== W) setCurrent(W); return true; },
    send: (ch, d) => send(fallbackW(), ch, d),
    sendInternal: (ch, d) => sendTo(fallbackW(), 'settings', ch, d),
    sendTo: (name, ch, d) => sendTo(fallbackW(), name, ch, d),
    focusShell: (t, x) => focusShell(fallbackW(), t, x),
    prompt: (req, o) => prompt(fallbackW(), req, o),
    raiseShell: () => raiseShell(fallbackW()),
    win: () => { const W = fallbackW(); return alive(W) ? W.win : null; },
    forProfile: P => {
      if (!pctxs.has(P.id)) {
        const W = () => Wof(P);
        pctxs.set(P.id, { ...ctx, profile: P, userData: P.dir, dir: P.dir,
          send: (ch, d) => { const w = W(); if (ch === 'incognito:update' && !d.ai) { if (w?.ghostsOpen) setGhosts(w, false); if (w?.dockOpen) setDock(w, false); } send(w, ch, d); },
          sendInternal: (ch, d) => sendTo(W(), 'settings', ch, d),
          sendTo: (name, ch, d) => sendTo(W(), name, ch, d),
          sendToAll: (name, ch, d) => { for(const X of windowsOf(P))sendTo(X,name,ch,d); },
          focusShell: (t, x) => focusShell(W(), t, x),
          prompt: (req, o) => prompt(W(), req, o),
          raiseShell: () => raiseShell(W()),
          applyLookLayout: () => { const w = W(); if (w) layout(w); },
          win: () => { const w = W(); return alive(w) ? w.win : null; } });
      }
      return pctxs.get(P.id);
    } };
  // profiles first: it knows test mode (its Trash is a folder inside userData) before init empties the Trash queue
  profiles.register(ctx);
  await profiles.init(userData);
  profiles.setOpener(async P => { await require('./space-merge').run(P, { root: userData }); require('./site-apps').clean(P); openWindow(P); });
  incognito.setOpener(P => openWindow(P)); // pass D1: an incognito pseudo-profile's window (25.4)
  agent.setKeySource((slot, P) => keys.keyFor(slot, P)); // P's own key, else the shared one; the environment wins for anthropic
  keys.load(userData); // the shared keys, not awaited; ask, do and keys:status wait for keys.readyFor(P)
  settings.onAnyChange((P, key) => {
    if (key === 'aiFeatures') { require('./looks').refresh(P); buildMenu(); }
    for (const W of windowsOf(P)) { // 27.3: every window of the profile
      if (!W.tabs) continue;
      if (key === 'tabRail') layout(W);
      if (key === 'aiFeatures' && !settings.aiOn()) {
        stopAgent(W); setDock(W, false); setGhosts(W, false);
        if (W.panelId === '$schedules') sidebar.close(W);
        layout(W);
        for (const t of W.tabs.list().tabs) if (['chat', 'ghosts', 'lab', 'art', 'captions'].includes(t.internal)) W.tabs.close(t.id, { quiet: true });
        require('./media-ai').abortProfile(P); require('./widget-service').close(P); require('./ghost').closeAll(P);
        require('./captions').stop(W);
        for (const wc of W.tabs.internalContents('chat')) require('./voice-realtime').stopSender(wc);
        if (W.dock) require('./voice-realtime').stopSender(W.dock.webContents); require('./voice-realtime').stopSender(W.shellView.webContents);
        require('./voice-realtime').stopHandsFree(W).catch(() => {});
        require('./write-ai').close(P); require('./teach').pause(P);
      }
      if (key === 'shortcuts' || key === 'siteKeywords') { send(W, 'shortcuts:update', { value: settings.of(P).get('shortcuts'), siteKeywords: settings.of(P).get('siteKeywords') }); if (focusedW()?.profile === P) buildMenu(); }
      if (key === 'sidebar') layout(W);
      if (key === 'schedules') send(W, 'routines:update', {});
      if (key === 'fadeSleepingTabs') W.tabs.refresh();
      if (key === 'search') W.tabs.setSearchTemplate(settings.of(P).searchTemplate());
      if (key === 'bookmarks' && wantBarH(P) !== W.barH) { W.barH = wantBarH(P); layout(W); } // the bar re-reads bookmarks:list itself
      if (key === 'ai') send(W, 'usage:update', { ...usage.report(P), mode: providers.mode(P) }); // the bar's free/paid
    }
  });
  commandSources.setCore({
    commands:P=>[...require('./command-list').available(settings.aiOn()),...dashboards.of(P).list().dashboards.map(d=>({c:'/'+d.slug,d:'Open '+d.name}))],
    run:(P,text)=>commandSources.inShell(P,text),
    preview:(P,text)=>tabActions.preview(P,text) // the tab pass (27.10): the card says how many tabs close
  });
  registerIpc();
  // Every module registers before the first window: session hooks must exist before the first space session.
  for (const m of [navigation, spaces, permissions, downloads, safeBrowsing, blocker, history, navExtras, privacy, agent, settings,
    providers, usage, chatStore, ghost, require('./page-selection'), require('./replays'), vault, autofill, require('./trusted-signin'), require('./passkeys'), require('./twofactor'), onepassword, bookmarks, agentsRegistry, importers, mcpServer,
    takeover, commandSources, startPage, plugins, pluginHost, looks, require('./home-themes'), require('./look-editor'), dashboards, widgetService, require('./skills'), require('./lab'), require('./scene-info'),
    incognito, pip, split, print, tabGroups, tabActions, streaming, extensions, wallet, ownerFill, require('./site-shield'), require('./site-styles'), require('./site-apps'), require('./phone'), require('./media-player'), sidebar, limiter, reading, require('./reading-list'), require('./task-manager'), require('./memories'), require('./resume'), require('./backup'), require('./updates'), require('./routines'), require('./teach'), require('./privacy-guard'), require('./secure-dns'), require('./password-health'), require('./recall'), require('./write-ai'), require('./accounts'), require('./lab-cleanup'), require('./google-signin'), require('./ai-marked')]) m.register(ctx); // pass D1 then the tab pass last: their session hooks see every space session
  require('./dictation').register(ctx);
  require('./media-ipc').register(ctx);
  visualizer.register(ctx);
  require('./captions').register(ctx); require('./meeting-notes').register(ctx); require('./docs').register(ctx); require('./trail').register(ctx); require('./sketch-page').register(ctx); require('./snooze').register(ctx); require('./page-outline').register(ctx); require('./listen-queue').register(ctx); require('./live-tile').register(ctx); require('./presentation').register(ctx); require('./inspector').register(ctx); require('./tab-collect').register(ctx); require('./source-jump').register(ctx); require('./storage-use').register(ctx);
  require('./art').register(ctx); require('./image-actions').register(ctx);
  require('./voice-command').register(ctx); require('./read-aloud').register(ctx); require('./voice-realtime').register(ctx);
  require('./source-local').register(ctx);require('./focus').register(ctx);require('./site-time').register(ctx);
  require('./space-sleep').register(ctx);
  require('./external-apps').register(ctx);
  require('./w6-memory').register(ctx);
  require('./chat-layout').register(ctx);
  require('./chat-viewer').register({ ...ctx, raise: raiseShell });
  keys.register(ctx, slotFor); // keys:status / keys:set / keys:clear on the sender's profile, shared or its own (17.9)
  buildMenu();
  if (process.platform === 'darwin' && app.dock && !SMOKE && !SHOT) {
    app.dock.setMenu(Menu.buildFromTemplate([
      { label: 'New Window', click: () => { const P = profiles.lastUsed(); if (P) profiles.unlock(P).then(ok => { if (ok) openNewWindow(P); }).catch(() => {}); } },
      { label: 'New Incognito Window', click: () => { const P = profiles.lastUsed(); if (P) profiles.unlock(P).then(ok => { if (ok) incognito.open(profiles.base(P)); }).catch(() => {}); } }
    ]));
  }
  secondInstance = (argv, cwd) => {
    const P = profiles.get(profileArg(argv)) || profiles.lastUsed(), file = importArg(argv, cwd);
    const siteId = require('./site-apps').fromArgv(argv);
    if (P && siteId) { profiles.unlock(P).then(ok => { if (ok) { return require('./space-merge').run(P, { root: userData }).then(() => { require('./site-apps').clean(P); require('./site-apps').open(P, siteId); }); } }).catch(() => {}); return; }
    const files = windowsFiles(argv, cwd);
    if (P && files.length) profiles.open(P.id).then(() => { if (Wof(P)) openFiles(Wof(P), files); }).catch(() => {});
    const urls = navigation.externalUrls(argv);
    if (urls.length) { (async () => { for (const url of urls) await navigation.external(P, url); })().catch(() => {}); return; }
    const wantNew = Array.isArray(argv) && (argv.includes('--new-window') || (!files.length && file === null && !profileArg(argv)));
    if (P && wantNew && windowsOf(P).length) { openNewWindow(P); return; }
    if (P && !(files.length && file === null)) profiles.open(P.id).then(() => { if (file !== null && Wof(P)) return importFromFlag(Wof(P), file); }).catch(() => {});
  };
  if (wakeLaunch && !pendingInstances.length && !pendingLinks.length && !pendingFiles.length && !allW.size) {
    // No launch-profile selection, Touch ID prompt, session restore or first window.
    started = true;
    return require('./routines').wake();
  }
  for (const [argv, cwd] of pendingInstances.splice(0)) secondInstance(argv, cwd);
  // --profile=<id> when it exists, else the last used; a declined Touch ID falls back to another unlocked profile
  if (profiles.list().some(p => p.locked)) require('./launch-guard').asking();
  const P = await profiles.launchProfile(PROFILE_ARG);
  if (!P) {
    if (SMOKE || SHOT) return report({ ok: false, error: 'locked' });
    return app.quit();
  }
  await require('./space-merge').run(P, { root: userData });
  require('./site-apps').clean(P);
  const siteId = require('./site-apps').fromArgv(process.argv);
  const siteOnly = !!siteId && !SMOKE && !SHOT && require('./site-apps').open(P, siteId).ok;
  if (!siteOnly) first = openWindow(P);
  if (freshInstall && !settings.shared.get('tour').seen && !SMOKE && !SHOT && first) showMinimalStart(first).catch(() => {});
  started = true;
  // a link whose rule waits for Touch ID never holds up the rest of startup
  const links = [...pendingLinks.splice(0), ...navigation.externalUrls(process.argv)];
  (async () => { for (const url of links) await navigation.external(P, url); })().catch(() => {});
  if (siteOnly) return;
  pendingFiles.push(...windowsFiles(process.argv));
  if (pendingFiles.length && first) openFiles(first, pendingFiles.splice(0));
  reportDamaged(first);
  reportMigration(first, mig);
  if (restoreResult?.rolledBack) first.shellReady.then(() => prompt(first, {
    kind:'data', origin:'Epoch', text:'The restore didn’t finish. Your previous data is still in place.',
    choices:[{id:'dismiss',label:'Dismiss'}], safe:'dismiss'
  })).catch(()=>{});
  require('./updates').onLaunch(first);
  if (IMPORT_ARG !== null) importFromFlag(first, IMPORT_ARG).catch(() => {});
  if (SMOKE) runSmoke(first);
  else if (SHOT) runShot(first);
}).catch(error => {
  const issue = require('./recovery').startupMessage(error);
  if (SMOKE || SHOT) return report({ok:false,error:issue.error});
  process.stderr.write('Epoch startup: ' + issue.error + '\n');
  require('electron').dialog.showErrorBox(issue.title,issue.body + '\n\n' + app.getPath('userData'));
  app.exit(1); // never run normal quit-time writers against a partial launch
});

// Sign-in and certificate cards wait for the owner without a clock, so a tab shows one of each kind at a time: the same
// asker shares its answer, any other is turned away, and leaving the page takes the card down.
const tabCards = new WeakMap(); // webContents -> Map(kind -> { asker, answer })
function tabCard(wc, kind, asker, ask) {
  const up = tabCards.get(wc) || tabCards.set(wc, new Map()).get(wc), now = up.get(kind);
  if (now) return now.asker === asker ? now.answer : Promise.resolve(null);
  const gone = new AbortController(), abort = () => gone.abort();
  const leave = d => { if (d.isMainFrame && !d.isSameDocument) abort(); };
  wc.once('destroyed', abort); wc.on('did-start-navigation', leave);
  const answer = ask(gone.signal).finally(() => {
    up.delete(kind);
    if (!wc.isDestroyed()) { wc.removeListener('destroyed', abort); wc.removeListener('did-start-navigation', leave); }
  });
  up.set(kind, { asker, answer });
  return answer;
}
// A site asking for a client (identity) certificate never gets one: Electron's default would send the first match.
// §217: a site asking for a client certificate (work and government sign-ins) asks in its tab's window which one to send, or
// none. Only the certificates' names reach the bar; Chromium remembers the answer for that site until Epoch quits.
app.on('select-client-certificate', (e, wc, url, list, callback) => {
  e.preventDefault();
  const answer = cert => { try { callback(cert); } catch {} };
  if (!wc || wc.isDestroyed() || !Array.isArray(list) || !list.length) return answer();
  const P = require('./profiles').ofWebContents(wc), m = tabs.managerOf(wc), W = P && windowsOf(P).find(x => x.tabs === m);
  if (!W || !alive(W) || tabs.idOf(wc) == null) return answer();
  let host = ''; try { host = new URL(url).host; } catch {}
  const certs = list.slice(0, 20), name = c => [c.subjectName || c.subject?.commonName || 'Certificate', c.issuerName || c.issuer?.commonName].filter(Boolean).map(String).join(' · ').slice(0, 120);
  tabCard(wc, 'client-cert', host, signal => prompt(W, { kind: 'client-cert', origin: host.slice(0, 200), text: 'Choose a certificate to sign in',
    choices: [...certs.map((c, i) => ({ id: 'cert:' + i, label: name(c) })), { id: 'none', label: 'Don’t use one' }], safe: 'none' },
  { signal, timeoutMs: 0 }).then(choice => (/^cert:\d+$/.test(choice) ? certs[Number(choice.slice(5))] : undefined))).then(cert => answer(cert || undefined));
});
// §187: a site or proxy asking for HTTP authentication (basic or digest) asks in the bar of its tab's window. The user
// name and password go from that card to Chromium only: never stored, logged, or shown to chat or agents. Pages outside
// the owner's tabs (ghosts, Epoch's own views) are refused, as before.
app.on('login', (e, wc, details, info, callback) => {
  e.preventDefault();
  if (!wc || wc.isDestroyed()) return callback();
  const P = require('./profiles').ofWebContents(wc), m = tabs.managerOf(wc), W = windowsOf(P).find(x => x.tabs === m);
  if (!W || !alive(W) || tabs.idOf(wc) == null) return callback();
  let host = String(info?.host || ''), from = ''; try { const u = new URL(details?.url || ''); host = u.host || host; from = u.protocol; } catch {}
  if (info?.isProxy) { host = String(info.host || 'proxy') + (info.port ? ':' + info.port : ''); from = 'proxy'; }
  // a password typed for one part of a site (its realm), or for https, never answers another part, http or the proxy
  tabCard(wc, 'http-auth', JSON.stringify([from, host, info?.scheme, info?.realm]), signal => {
    let given = null;
    return prompt(W, { kind: 'http-auth', origin: host.slice(0, 200), text: info?.isProxy ? 'Sign in to the proxy' : 'Sign in to this site',
      choices: [{ id: 'signin', label: 'Sign in' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' },
    { signal, timeoutMs: 0, onValues: v => { given = v; } }).then(choice => (choice === 'signin' ? given : null));
  }).then(given => { try { if (given) callback(given.user, given.pass); else callback(); } catch {} });
});

app.on('web-contents-created', (_e, wc) => {
  require('./temp-tabs').track(wc); // §189
  wc.setWebRTCIPHandlingPolicy('default_public_interface_only'); // §216: calls use the one address the connection already shows, never other networks' (a VPN's real address stays hidden)
  require('./google-signin').guardDebugger(wc);
  wc.on('will-attach-webview', ev => ev.preventDefault()); // no <webview> anywhere
  wc.on('before-mouse-event', (_e, input) => {
    if (input.type !== 'mouseDown') return;
    const P = profiles.ofWebContents(wc);
    const W = P && windowsOf(P).find(w => w.tabs.idOf(wc) != null || w.dock?.webContents === wc || (w.pageOnly && w.shellView?.webContents === wc && (w.barBottom ? input.y < w.win.getContentSize()[1] - w.barH : input.y >= w.barH)));
    if (W) sidebar.close(W, true);
  });
  wc.on('before-input-event', (e, i) => {
    const P=profiles.ofWebContents(wc);
    const owner = P && windowsOf(P).find(w => [w.shellView, w.tabRail, w.sidebarView, w.panelBar, w.panelDivider, w.performanceView, w.schedulesView, w.notesView, w.readAloudView, w.handsFreeView, w.dock, ...w.panels?.values() || []].some(v => v?.webContents === wc) || w.tabs.idOf(wc) != null);
    if (owner?.welcomeModal || owner?.feedbackModal) {
      // Keep native text editing, including paste into password fields, while other shortcuts pause.
      wc.setIgnoreMenuShortcuts(!((i.meta || i.control) && ['a', 'c', 'v', 'x', 'z'].includes(String(i.key).toLowerCase())));
      return;
    }
    // Keep the native, rebindable CmdOrCtrl accelerator. Also accept Super
    // where the desktop passes that chord through to the focused window.
    if (owner && process.platform !== 'darwin' && i.type === 'keyDown' && i.meta && !i.control && !i.alt && !i.shift &&
        String(i.key).toLowerCase() === 't' && plugins.of(P).data.layout.verticalTabs &&
        require('./shortcuts').effective('/new', settings.of(P).get('shortcuts')) === 'CmdOrCtrl+T') {
      e.preventDefault();
      if (!i.isAutoRepeat) requestNewTab(owner);
      return;
    }
    if (owner && visualizer.input(owner, e, i)) return;
    if (owner && require('./tab-keys').input(owner, wc, e, i)) return;
    if (owner) { require('./voice-command').input(owner, e, i); sidebar.input(owner, wc, e, i); }
    const W = P && windowsOf(P).find(w => w.ghostsOpen && [w.shellView, w.tabRail, w.ghostView].some(v => v?.webContents === wc));
    // Inside the panel, Escape dismisses the active editor, menu or
    // preview before the panel itself. Shell focus still closes directly.
    if (W && i.type === 'keyDown' && i.key === 'Escape') {
      if (W.ghostView?.webContents !== wc) { e.preventDefault(); setGhosts(W, false); }
      return;
    }
    if (owner && i.type === 'keyDown' && i.key === 'Escape' && require('./voice-realtime').handsFreeActive(owner) && wc === owner.handsFreeView?.webContents) {
      e.preventDefault(); require('./voice-realtime').stopHandsFree(owner).catch(() => {}); return;
    }
    if (owner && i.type === 'keyDown' && i.key === 'Escape' && pluginHost.endTransition(P, 'skip', owner)) e.preventDefault();
  });
});

// ---- §311: cross-window tab tear-off & melding coordinator ----
let dragTarget = null, dragGhost = null;
function clearDragPreview() {
  if (!dragTarget) return;
  const T = dragTarget; dragTarget = null;
  for (const v of [T.shellView, T.tabRail]) {
    try { if (v && !v.webContents.isDestroyed()) v.webContents.send('tabs:drag-preview', { active: false }); } catch {}
  }
}
let dragSession = null;
function trackTabDrag(W) {
  if (dragSession?.W !== W) {
    stopTabDrag();
    const events = [[W.win, 'blur'], [W.win, 'closed'], ...[W.shellView, W.tabRail].filter(Boolean).map(v => [v.webContents, 'render-process-gone'])];
    dragSession = { W, events, origin: W.win.getBounds() };
    for (const [emitter, event] of events) emitter.once(event, abortTabDrag);
  }
  clearTimeout(dragSession.timer);
  dragSession.timer = setTimeout(abortTabDrag, 1000);
}
function abortTabDrag() {
  const W = dragSession?.W;
  stopTabDrag();
  for (const view of [W?.shellView, W?.tabRail]) {
    if (view && !view.webContents.isDestroyed()) view.webContents.send('tabs:drag-preview', { cancelled: true });
  }
}
let drawingHover = null;
function setDrawingHover(hit) {
  const wc = hit?.wc || null;
  if (wc === drawingHover) return;
  if (drawingHover && !drawingHover.isDestroyed()) drawingHover.send('draw:card-drop', { hover: false });
  drawingHover = wc;
  if (wc) wc.send('draw:card-drop', { hover: true });
}
function drawingDrop(W, ids, x, y) {
  if (!Array.isArray(ids) || !ids.length) return null;
  const rows = W.tabs.list().tabs;
  for (const peer of [...winOrder].reverse()) {
    if (!alive(peer) || peer.win.isMinimized() || !(SMOKE || SHOT || peer.win.isVisible())) continue;
    const b = peer.win.getContentBounds(), px = x-b.x, py = y-b.y;
    if (px<0 || py<0 || px>=b.width || py>=b.height) continue;
    if (peer.profile !== W.profile || peer !== W && peer.win.isFullScreen()) return null;
    const view = [...peer.win.contentView.children].reverse().find(v => {
      if (v === peer.shellView && peer === W) return false;
      const r = v.getBounds();
      return v.getVisible() && px>=r.x && py>=r.y && px<r.x+r.width && py<r.y+r.height;
    });
    const target = peer.tabs.list().tabs.find(t => peer.tabs.viewOf(t.id) === view && /^epoch:\/\/draw\/[a-f0-9]{16}$/.test(t.url));
    if (!target) return null;
    const refs = [];
    for (const tid of new Set(ids)) {
      const t = rows.find(row => row.id === tid);
      if (!t || t.url === target.url) continue;
      const item = /^epoch:\/\/(docs|draw)\/([a-f0-9]{16})$/.exec(t.url);
      if (item) refs.push([item[1] === 'docs' ? 'note' : 'draw', item[2]]);
      else if (/^https?:\/\//i.test(t.url)) refs.push(['tab', String(tid)]);
    }
    const r = view.getBounds();
    return refs.length ? { wc: view.webContents, id: target.url.slice(-16), refs, x:px-r.x, y:py-r.y } : null;
  }
  return null;
}
function stopTabDrag() {
  setDrawingHover(null);
  if (dragSession) {
    clearTimeout(dragSession.timer);
    for (const [emitter, event] of dragSession.events) emitter.removeListener(event, abortTabDrag);
    dragSession = null;
  }
  clearDragPreview();
  destroyDragGhost();
}
function destroyDragGhost() {
  if (!dragGhost) return;
  const { win, view } = dragGhost;
  dragGhost = null;
  if (!win.isDestroyed()) win.destroy();
  if (!view.webContents.isDestroyed()) view.webContents.close();
}
function showDragGhost(x, y, info, W, ids, gid, pill) {
  if (!dragGhost) {
    const win = new BaseWindow({ type: 'panel', fullscreenable: false, width: 300, height: 210, frame: false, transparent: true, alwaysOnTop: true, focusable: false, skipTaskbar: true, hasShadow: false, resizable: false, show: false });
    win.setIgnoreMouseEvents(true);
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    const view = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
    view.setBackgroundColor('#00000000');
    win.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 300, height: 210 });
    const card = dragGhost = { win, view, pill };
    const id = ids?.[0] || W.tabs.groupOf(gid)?.tabs[0];
    const row = W.tabs.list().tabs.find(t => t.id === id);
    const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>*{box-sizing:border-box}body{margin:8px;font:500 13px system-ui;color:white}article{overflow:hidden;border-radius:12px;background:#28282e;box-shadow:0 3px 7px #0006;transition:width .14s;width:280px;animation:lift .14s ease-out}header{height:36px;padding:8px 12px;display:flex;align-items:center;gap:8px}span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}header img{width:16px}header[data-add]:after{content:attr(data-add);margin-left:auto}#thumb{display:block;width:100%;height:auto;max-height:150px;object-fit:cover;object-position:top;transition:max-height .14s}.pill{width:160px}.pill #thumb{max-height:0}img:not([src]){display:none!important}.stack{box-shadow:2px 3px #646470,4px 6px #44444c}@keyframes lift{from{opacity:0;transform:scale(.92)}}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}</style><article><header><img id=icon><span></span></header><img id=thumb></article>`;
    const wc = view.webContents;
    card.ready = wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const update = script => card.ready.then(() => dragGhost === card && wc.executeJavaScript(script)).catch(() => {});
    card.update = update;
    update(`document.querySelector('span').textContent=${JSON.stringify(info.count > 1 ? info.title + ' · ' + info.count : info.title)}; document.querySelector('article').classList.toggle('stack', ${info.count > 1})`);
    if (row?.favicon?.startsWith('data:image/png;base64,')) update('icon.src=' + JSON.stringify(row.favicon));
    const page = W.profile.incognito ? null : W.tabs.wcOf(id);
    page?.capturePage(undefined, { stayHidden: true, stayAwake: true }).catch(async () => {
      // Occluded views can lack a display surface. Read the compositor viewport instead.
      if (dragGhost !== card || page.isDestroyed()) return null;
      const attached = page.debugger.isAttached();
      if (!attached) page.debugger.attach();
      try {
        const { cssVisualViewport: v } = await page.debugger.sendCommand('Page.getLayoutMetrics');
        const { data } = await page.debugger.sendCommand('Page.captureScreenshot', { captureBeyondViewport: true,
          clip: { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale: Math.min(1, 280 / v.clientWidth) } });
        return require('electron').nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
      } finally { if (!attached && !page.isDestroyed()) page.debugger.detach(); }
    }).then(image => {
      if (dragGhost === card && image && !image.isEmpty()) update('thumb.src=' + JSON.stringify(image.resize({ width: 280 }).toDataURL()));
    }).catch(() => {});
    card.pill = null;
  }
  if (dragGhost.pill !== pill) {
    dragGhost.pill = pill;
    dragGhost.update(`document.querySelector('article').classList.toggle('pill', ${pill})`);
  }
  dragGhost.win.setPosition(Math.round(x + 10), Math.round(y + 8));
  if (!SMOKE && !SHOT && !dragGhost.win.isVisible()) dragGhost.win.showInactive();
}
function dragInfo(W, ids, gid) {
  const m = W.tabs;
  if (Number.isInteger(gid) && gid > 0) {
    const g = m.groupOf(gid);
    if (g) return { title: g.name || 'Group', count: g.tabs.length, color: g.color };
  }
  const rows = m.list().tabs, list = Array.isArray(ids) ? ids.map(id => rows.find(t => t.id === id)).filter(Boolean) : [];
  return { title: list[0]?.title || 'Tab', count: Math.max(1, list.length), color: '' };
}
function hitTargetWindow(srcW, screenX, screenY) {
  if (!srcW || srcW.win.isFullScreen() || srcW.profile?.incognito) return null;
  for (let i = winOrder.length - 1; i >= 0; i--) {
    const W = winOrder[i];
    if (W === srcW || !alive(W) || !W.tabs || W.profile.id !== srcW.profile.id || W.profile.incognito) continue;
    if (W.win.isFullScreen() || W.win.isMinimized() || !(SMOKE || SHOT || W.win.isVisible())) continue;
    const b = W.win.getBounds();
    const rail = !!(W.tabRail && !W.tabRail.webContents.isDestroyed() && W.tabRail.getVisible());
    if (rail) {
      const rb = W.tabRail.getBounds();
      const ox = b.x + rb.x, oy = b.y + rb.y;
      if (screenX >= ox - 16 && screenX <= ox + rb.width + 28 && screenY >= oy - 12 && screenY <= oy + rb.height + 12) {
        return { W, view: W.tabRail, localX: screenX - ox, localY: screenY - oy, rail: true };
      }
    } else {
      const barH = W.barH || BAR_H, catchH = Math.max(barH, 84);
      const oy = W.barBottom ? b.y + b.height - barH : b.y;
      const dropY = W.barBottom ? b.y + b.height - catchH - 16 : b.y - 16;
      if (screenX >= b.x - 16 && screenX <= b.x + b.width + 16 && screenY >= dropY && screenY <= dropY + catchH + 32) {
        return { W, view: W.shellView, localX: screenX - b.x, localY: screenY - oy, rail: false };
      }
    }
  }
  return null;
}
function clampDropBounds(srcW, screenX, screenY) {
  const { screen } = require('electron'), sb = srcW.win.getBounds();
  const area = screen.getDisplayNearestPoint({ x: Math.round(screenX), y: Math.round(screenY) }).workArea;
  const width = Math.min(sb.width, area.width), height = Math.min(sb.height, area.height);
  const x = Math.max(area.x, Math.min(area.x + area.width - width, Math.round(screenX - Math.min(220, width * 0.25))));
  const y = Math.max(area.y, Math.min(area.y + area.height - height, Math.round(screenY - 22)));
  return { x, y, width, height };
}
async function finishTabDrag(W, { ids, gid, x, y, pinned } = {}) {
  const movedLive = dragSession?.W === W && tabActions.remainingNonHome(W.tabs) === 1;
  const origin = movedLive && dragSession.origin;
  stopTabDrag();
  if (!alive(W) || !W.tabs || !Number.isFinite(x) || !Number.isFinite(y)) return BAD;
  const drawing = drawingDrop(W, ids, x, y);
  if (drawing) {
    if (origin && !W.win.isFullScreen()) { const position = W.win.getBounds(); if (position.x !== origin.x || position.y !== origin.y) W.win.setPosition(origin.x, origin.y); }
    const cards = [];
    for (const [kind, ref] of drawing.refs) try { cards.push(await require('./docs').cardFor(W, kind, ref)); } catch {}
    if (!drawing.wc.isDestroyed()) drawing.wc.send('draw:card-drop', { id:drawing.id, x:drawing.x, y:drawing.y, cards });
    return { ok: true, mode:'add' };
  }
  if (W.profile.incognito) return { ok: false, error: 'incognito', message: 'not in an incognito window' };
  const g = Number.isInteger(gid) && gid > 0 ? W.tabs.groupOf(gid) : null;
  if (Number.isInteger(gid) && gid > 0 && !g) return { ok: false, error: 'not-found', message: 'no such group here' };
  const rawIds = g ? g.tabs : (Array.isArray(ids) ? ids.filter(id => Number.isInteger(id) && W.tabs.has(id)) : []);
  const moveIds = [...new Set(rawIds.flatMap(id => tabActions.unitOf(W.tabs, id)))].filter(id => {
    const t = W.tabs.list().tabs.find(row => row.id === id);
    return t && !t.homeItem && !t.tour;
  });
  if (!moveIds.length) return { ok: false, error: 'no-tab', message: 'no such tab here' };
  const hit = hitTargetWindow(W, x, y);
  if (hit) {
    let slot = null;
    try { slot = await hit.view.webContents.executeJavaScript(`window.__epochDropSlot?.(${Math.round(hit.localX)}, ${Math.round(hit.localY)}, ${pinned === true}, ${!!g})`); } catch {}
    const res = tabActions.moveToWindow(W.profile, W, hit.W, moveIds, {
      group: g,
      ...(Number.isInteger(slot?.index) ? { index: slot.index } : {}),
      ...(slot && (slot.join === null || Number.isInteger(slot.join)) ? { joinGroup: slot.join } : {})
    });
    return { ...res, mode: 'meld' };
  }
  const bounds = clampDropBounds(W, x, y);
  const total = tabActions.remainingNonHome(W.tabs);
  if (moveIds.length >= total) {
    try { if (!movedLive && !W.win.isFullScreen()) W.win.setPosition(bounds.x, bounds.y); } catch {}
    focusWindow(W);
    return { ok: true, mode: 'reposition' };
  }
  const refused = tabActions.refuseMove(W.profile, W.tabs, moveIds, total, g ? 'group' : 'tab');
  if (refused) return refused;
  const res = tabActions.moveOut(W.profile, W.tabs, moveIds, ctx.forProfile(W.profile), g, { bounds });
  return { ...res, mode: 'detach' };
}

/** §447: running downloads, then every window's pages that object, may each keep Epoch open before anything closes. */
async function mayQuit() {
  if (!dropDownloads(downloads.running(), 'Quit')) return false;
  for (const W of [...allW]) if (alive(W) && W.tabs && !await W.tabs.leavePages(undefined, () => focusWindow(W))) return false;
  return require('./site-apps').mayLeave();
}
let quitAsking = false;
app.on('before-quit', e => {
  if (quitReady) return; // 27.3: each profile's windows are saved once, all of them, as they close
  e.preventDefault();
  if (quitAsking) return;
  quitAsking = true;
  mayQuit().catch(() => true).then(async ok => {
    if (!ok) { app.emit('quit-cancelled'); if (!allW.size) reopenForSchedules(); return; } // the last window had closed already
    quitting = true; destroyDragGhost(); require('./launch-guard').quitting(); // §207: the owner quit; not a failed start
    await importers.shutdown().catch(() => process.stderr.write('Import cleanup failed\n')); // a failed cleanup must not block quitting; startup removes stale copies
    quitReady = true; app.quit();
  }).finally(() => { quitAsking = false; });
});
let scheduleTray;
function clearScheduleTray() { scheduleTray?.destroy(); scheduleTray = null; }
/** The last-used profile's window, opened first when every window is closed (§447: macOS keeps Epoch running then). */
async function lastWindow() {
  const P = profiles.lastUsed();
  if (P && !Wof(P)) await profiles.open(P.id);
  return Wof(P);
}
function reopenForSchedules() {
  const P = profiles.lastUsed();
  if (started && !allW.size && P) profiles.open(P.id).catch(() => {});
}
app.on('will-quit', clearScheduleTray);
app.on('window-all-closed', async () => {
  if (quitting || !require('./routines').keepAlive()) return app.quit();
  // On macOS the Dock already provides Reopen and Quit.
  if (process.platform === 'darwin' || scheduleTray) return;
  try {
    const icon = await app.getFileIcon(process.execPath, { size: 'small' });
    if (quitting || allW.size || scheduleTray) return;
    scheduleTray = new (require('electron').Tray)(icon);
    scheduleTray.setToolTip('Epoch Browser · Schedules running');
    scheduleTray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Epoch Browser', click: reopenForSchedules },
      { type: 'separator' }, { label: 'Quit Epoch Browser', click: () => app.quit() }
    ]));
    scheduleTray.on('click', reopenForSchedules);
  } catch { if (!allW.size) app.quit(); }
});
// 68: Epoch launched as a site app has no browser window yet; the Dock icon opens one
app.on('activate', reopenForSchedules);

// for e2e and shot; nothing else imports main.js
module.exports = { refreshTestMenu: () => { if (SMOKE || SHOT) buildMenu(); }, showMinimalStart: W => SMOKE || SHOT ? showMinimalStart(W || first) : Promise.resolve(), setTestNotification: value => { if (SMOKE || SHOT) notificationFixture = value; }, prompt: (req, o) => prompt(fallbackW(), req, o), promptIn: (P, req, o) => prompt(Wof(P), req, o), notified,
  ...(SMOKE || SHOT ? { offerRecovery } : {}),
  importKeys: (P, file) => importFromFlag(Wof(P), file), importArg,
  windowOf: P => Wof(P), windowsOf, newWindow, openNewWindow, finishTabDrag, testDragGhost: () => SMOKE || SHOT ? dragGhost : null, firstWindow: () => first, dockView: () => { const W = fallbackW(); return W && W.dock; },
  dockOpen: () => { const W = fallbackW(); return !!W && W.dockOpen; },
  toggleFullScreen: P => toggleFullScreen(Wof(P)) }; // pass FS (28): View › Enter full screen, for e2e
