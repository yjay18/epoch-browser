// Main process entry. OWNER: INTEGRATOR (pre-wired by the pass-3 architect). Contract: ARCHITECTURE.md (section 14).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BaseWindow, WebContentsView, ipcMain, Menu, session } = require('electron');
const tabs = require('./tabs');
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
const privacy = require('./privacy');
// pass 4 modules (ARCHITECTURE.md 16): each exports register(ctx); pre-wired here so builders never edit main.js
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

const BAR_H = 89;                // row 1 (40) + row 2 (48) + hairline (1); must equal --bar-h in shell/shell.css
const BOOKMARKS_H = 28;           // the optional bookmarks bar (row 3): --bar-h is 117px under :root.bmbar
const DOCK_W = 400;               // the chat side panel (16.9), right of the tab area
const SMOKE = process.argv.includes('--smoke');
const SHOT_AT = process.argv.indexOf('--shot');
const SHOT = SHOT_AT > -1;
const SHOT_ARG = SHOT ? process.argv[SHOT_AT + 1] : undefined;
const SHOT_DIR = SHOT_ARG && !SHOT_ARG.startsWith('-') ? path.resolve(process.cwd(), SHOT_ARG) : null;
// --profile=<id>: open that profile's window (17.3.3; tests use it). Read now; the integrator opens it.
const PROFILE_ARG = (process.argv.find(a => a.startsWith('--profile=')) || '').slice('--profile='.length) || null;
const SMOKE_TIMEOUT_MS = 15000;
const SHOT_TIMEOUT_MS = 90000;
// --shot renders every view offscreen at 2x: capturePage then needs no visible window, and also works where the
// window server is out of reach (a real but invisible window fails there with "display surface not available").
const OFFSCREEN = SHOT ? { offscreen: { deviceScaleFactor: 2 } } : {};
const CONFIRM_TIMEOUT_MS = 60000; // unanswered agent:confirm counts as "no"
const MAX_STR = 4000;
const PROMPT_TIMEOUT_MS = 60000;  // unanswered prompt:ask counts as its safe choice
const CODES = new Set(['forbidden', 'bad-input', 'command', 'blocked-url', 'no-tab', 'no-home', 'unknown-command',
  'timeout', 'no-key', 'busy', 'api', 'refused', 'step-limit', 'unknown-id', 'internal', 'stopped', 'no-keychain', 'key-in-text',
  'no-page', 'no-model', 'cancelled', 'not-found',
  'quota', 'paused', 'not-approved', 'expired', // pass 4 (ARCHITECTURE.md 16)
  'locked', 'no-touch-id', 'no-window', 'hidden-command']); // pass 4.5 (17.11)
const KEYISH = history.KEYISH; // sk-ant-…, sk-proj-…, sk-or-v1-…, gsk_…, xai-…, AIza…, pplx-…, fw_…, hf_…
const KEY_GUARDED = new Set(['nav:go', 'tabs:new', 'agent:ask', 'agent:do', 'omni:suggest', 'chat:send', 'takeover:hand-back']); // a pasted key must not become a search, a prompt or a note
const KEY_IN_TEXT = { ok: false, error: 'key-in-text', message: 'that looks like an API key · use /key' };

// Test modes never touch the real session, keys or cookies: a throwaway profile, set before the app is ready.
if (SMOKE || SHOT) {
  const given = process.env.DOT_TEST_USER_DATA; // e2e's relaunch check reuses its own throwaway folder; the caller removes it
  const tmp = given || fs.mkdtempSync(path.join(os.tmpdir(), 'dot-test-'));
  app.setPath('userData', tmp);
  // and never the real Downloads folder: the default download folder is inside the throwaway profile
  fs.mkdirSync(path.join(tmp, 'downloads'), { recursive: true });
  app.setPath('downloads', path.join(tmp, 'downloads'));
  // and never the real Keychain: safeStorage (keys.bin) and cookie encryption use Chromium's fixed test key instead
  app.commandLine.appendSwitch('use-mock-keychain');
  if (!given) process.on('exit', () => {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    // Chromium writes profile files while it shuts down, after this runs: a detached shell removes the folder once we are gone
    try { require('node:child_process').spawn('/bin/sh', ['-c', 'sleep 2; rm -rf "$0"', tmp], { detached: true, stdio: 'ignore' }).unref(); } catch {}
  });
}

// Web tabs present themselves as the Chrome they are: sites (Google sign-in among them) refuse browsers that say "Electron".
app.userAgentFallback = app.userAgentFallback.replace(/ Electron\/\S+/, '').replace(/\(KHTML, like Gecko\) .*?Chrome\//, '(KHTML, like Gecko) Chrome/');

let win = null;        // BaseWindow
let shellView = null;  // WebContentsView running shell/index.html
let overlayOpen = false;
let shellReady = null; // resolves on the shell's first did-finish-load
let barH = BAR_H;      // BAR_H, or BAR_H + BOOKMARKS_H while the bookmarks-bar setting is on
let dock = null;       // WebContentsView running pages/chat.html?dock=1, made on first open
let dockOpen = false;
let ctx = null;        // the app-wide module context (set in whenReady; handlers read it at call time)
let winProfile = null; // pass 4.5 stub: the one window's profile (the integrator keeps a window record per profile, 17.3.1)
const wantBarH = () => { try { return (settings.get('bookmarks') || {}).bar ? BAR_H + BOOKMARKS_H : BAR_H; } catch { return BAR_H; } };

function createWindow(P) {
  winProfile = P;
  win = new BaseWindow({
    width: 1280, height: 820, minWidth: 760, minHeight: 480,
    backgroundColor: '#09090a', show: !SMOKE && !SHOT, title: 'dot',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 14 } } : {})
  });

  shellView = new WebContentsView({
    webPreferences: { ...OFFSCREEN, preload: path.join(__dirname, 'preload-shell.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  shellView.setBackgroundColor('#00000000'); // the page paints only the bar; the rest is see-through for the overlay
  win.contentView.addChildView(shellView);
  const swc = shellView.webContents;
  profiles.tag(swc, P); // 17.3.2: every IPC resolves its profile from the sender
  profiles.bindWindow(P, { profile: P, win, shellView });
  win.on('focus', () => profiles.setLast(P));
  swc.on('will-navigate', e => e.preventDefault());
  swc.on('will-redirect', e => e.preventDefault());
  swc.setWindowOpenHandler(() => ({ action: 'deny' }));
  shellReady = new Promise(resolve => swc.on('did-finish-load', () => {
    send('tabs:update', tabs.list());
    send('tab:active', { id: tabs.activeId() });
    for (const p of prompts.values()) send('prompt:ask', p.ask); // a reloaded bar shows what still waits
    resolve();
  }));
  // The bar's renderer died: a dead full-window overlay would block every click, so shrink it and bring the bar back.
  swc.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || !win || win.isDestroyed()) return;
    overlayOpen = false;
    layout();
    setImmediate(() => { if (!swc.isDestroyed()) swc.reload(); });
  });
  swc.loadFile(path.join(__dirname, 'shell', 'index.html')).catch(e => process.stderr.write(`shell load failed: ${e.message}\n`));

  barH = wantBarH();
  tabs.init({
    win, barHeight: barH, viewPrefs: OFFSCREEN, profile: P,
    spaceNames: spaces.NAMES, sessionFor: spaces.sessionFor,
    onChange: s => { send('tabs:update', s); saveSoon(); },
    onActive: id => {
      send('tab:active', { id });
      if (dockOpen && tabs.list().tabs.some(t => t.id === id && t.internal === 'chat')) setDock(false); // expanded: the chat tab replaces the panel
    },
    raiseShell: () => win.contentView.addChildView(shellView), // re-adding moves it to the top
    onSlash: () => focusShell('command', '/'),
    onVisit: v => history.add(v),
    onTitle: v => history.title(v),
    // autofill watches for sign-in forms; takeover's See mode records navigations and re-injects its recorder (17.6.6)
    onNavigated: (id, url) => { navExtras.onNavigated(id, url, P); autofill.onNavigated(id, url, P); takeover.onNavigated(id, url, P); },
    onHomeReady: id => startPage.apply(P, id), // 17.8.3: the profile's start-page prefs on every home load
    onContextMenu: (id, params) => navExtras.onContextMenu(id, params, P),
    onClosed: c => navExtras.onClosed(c, P)
  });
  win.on('resize', layout);
  // 'close' fires for the red button and for Cmd+Q while the tabs are still alive
  win.on('close', () => {
    clearTimeout(saveTimer); saveTimer = null;
    saveSession();
    try { history.flush(); } catch (e) { process.stderr.write(`history not saved: ${e.code || e.message}\n`); }
  });
  layout();
  // Per-space restore (14.6): each space gets its saved tabs and active tab, then the saved current space is shown.
  const saved = tabSession.loadAll(app.getPath('userData'));
  for (const [space, list] of Object.entries(saved.spaces)) {
    if (!spaces.isSpace(space) || !list.length) continue;
    const ids = list.map(t => tabs.create({ url: t.url, activate: false, space, lazy: true })); // each loads when first shown
    tabs.activate(ids[Math.max(0, list.findIndex(t => t.active))]);
  }
  if (tabs.activeId() == null) tabs.create();
  else tabs.setSpace(spaces.isSpace(saved.current) ? saved.current : spaces.NAMES[0]);
}

// Tabs are saved shortly after every change, not only on close, so a crash or a force quit keeps them.
const SAVE_MS = 1500;
let saveTimer = null;
function saveSession() {
  try { tabSession.saveAll(app.getPath('userData'), tabs.listAll()); }
  catch (e) { process.stderr.write(`session not saved: ${e.code || e.message}\n`); }
}
function saveSoon() {
  if (saveTimer || !win || win.isDestroyed()) return;
  saveTimer = setTimeout(() => { saveTimer = null; if (win && !win.isDestroyed()) saveSession(); }, SAVE_MS);
}

function layout() {
  if (!win || win.isDestroyed()) return;
  const [width, height] = win.getContentSize();
  const right = dockOpen ? Math.min(DOCK_W, Math.floor(width / 2)) : 0;
  shellView.setBounds({ x: 0, y: 0, width, height: overlayOpen ? height : barH });
  tabs.setFrame({ barHeight: barH, right });
  tabs.layout();
  if (dock) dock.setBounds({ x: width - right, y: barH, width: right, height: Math.max(0, height - barH) });
}

/** The chat side panel beside the current page: the same chat page, docked (?dock=1), with the chat preload. */
function setDock(open) {
  if (open && !dock && win && !win.isDestroyed()) {
    dock = new WebContentsView({ webPreferences: { ...OFFSCREEN, preload: path.join(__dirname, 'pages', 'preload-chat.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    const wc = dock.webContents;
    profiles.tag(wc, winProfile);
    tabs.dockView('chat', wc); // its main frame passes the 'chat' sender check; ctx.sendTo('chat') reaches it
    wc.on('will-navigate', e => e.preventDefault());
    wc.on('will-redirect', e => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' })); // links in replies open through chat:open-link
    wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') setImmediate(() => { if (!wc.isDestroyed()) wc.reload(); }); });
    dock.setBackgroundColor('#09090a');
    dock.setVisible(false);
    win.contentView.addChildView(dock);
    raiseShell();
    dockOpen = true;
    layout(); // sized before the first load: an offscreen view (--shot) keeps the size it first rendered at
    wc.loadURL(tabs.CHAT_URL + '?dock=1').catch(e => process.stderr.write(`chat panel load failed: ${e.message}\n`));
  }
  dockOpen = !!open && !!dock;
  if (dock) dock.setVisible(dockOpen);
  layout();
  if (dockOpen) dock.webContents.focus();
  send('chat:update', { open: dockOpen });
  return dockOpen;
}

function send(channel, data) {
  if (shellView && !shellView.webContents.isDestroyed()) shellView.webContents.send(channel, data);
}

/** main -> every open settings page (preload-internal events). */
function sendInternal(channel, data) {
  for (const wc of tabs.settingsContents()) wc.send(channel, data);
}

/** main -> every open internal page of one kind ('settings'|'chat'|'import'|'ghosts'); for chat/ghost/import events. */
function sendTo(name, channel, data) {
  for (const wc of tabs.internalContents(name)) if (!wc.isDestroyed()) wc.send(channel, data);
}

/** A macOS notification (cap reached, key expiring, …). Tests never raise real notifications: they are only recorded. */
const notified = [];
function notify({ title, body } = {}) {
  if (SMOKE || SHOT) { notified.push({ title: String(title || 'Dot'), body: String(body || '') }); return; }
  try { const { Notification } = require('electron'); if (Notification.isSupported()) new Notification({ title: String(title || 'Dot'), body: String(body || '') }).show(); }
  catch (e) { process.stderr.write(`notify failed: ${e.message}\n`); }
}

/** Keep the shell view the topmost child (pass-4 ghost peek re-adds a ghost view, so it must raise the bar again). */
function raiseShell() { if (win && !win.isDestroyed() && shellView) win.contentView.addChildView(shellView); }

function focusShell(target, text) {
  if (!shellView || shellView.webContents.isDestroyed()) return;
  shellView.webContents.focus();
  send('ui:focus', text ? { target, text } : { target });
}

/**
 * Every handler: sender must be allowed; payload validated by fn; resolves { ok, ... } and never throws.
 * from: 'shell' (the bar), 'settings' (the main frame of a settings tab, tabs.isSettingsSender) or 'both'.
 * fn(payload, { from: 'shell'|'settings' }).
 */
function handle(channel, fn, from = 'shell') {
  // from: 'shell' | 'settings' | 'chat' | 'import' | 'ghosts' | 'both' (= shell+settings) | an array of those.
  const froms = Array.isArray(from) ? from : from === 'both' ? ['shell', 'settings'] : [from];
  ipcMain.handle(channel, async (e, payload) => {
    // pass 4.5 (17.3.2): the sender's profile first; the from-check then runs against that profile's window
    // (stub: one window, so against the only shell view and tab manager). fn gets meta {from, profile, ctx: pctx}.
    const profile = profiles.ofSender(e);
    if (!profile) return { ok: false, error: 'forbidden' };
    let via = null;
    for (const f of froms) {
      if (f === 'shell') { if (shellView && e.sender === shellView.webContents) { via = 'shell'; break; } }
      else if (tabs.isInternalSender(e, f)) { via = f; break; } // 'settings'|'chat'|'import'|'ghosts'
    }
    if (!via) return { ok: false, error: 'forbidden' };
    const p = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    if (KEY_GUARDED.has(channel) && Object.values(p).some(v => typeof v === 'string' && KEYISH.test(v))) return KEY_IN_TEXT;
    try { return await fn(p, { from: via, profile, ctx: ctx ? ctx.forProfile(profile) : null }); }
    catch (err) { return { ok: false, error: CODES.has(err && err.code) ? err.code : 'internal', message: String(err && err.message || err) }; }
  });
}

// ---- prompts in the bar (14.2): downloads and permissions ask through here ----
let promptSeq = 0;
const prompts = new Map(); // id -> { ids: string[], finish(choice) }
/**
 * Shows a prompt card in the bar and resolves to the chosen choice id. Never rejects. Resolves to req.safe after
 * PROMPT_TIMEOUT_MS (or opts.timeoutMs) on screen, or when opts.signal aborts. The bar shows the oldest card first, so a
 * card's time starts when it reaches the screen; opts.onShow() runs then. timeoutMs 0 = no timeout (pass 4.5: the
 * takeover-request card waits for the owner, 17.6.2).
 * @param {{kind:'download'|'permission', origin:string, text:string, choices:{id:string,label:string}[], safe:string}} req
 * @param {{signal?:AbortSignal, timeoutMs?:number, onShow?:()=>void}} [opts]
 * @returns {Promise<string>}
 */
function prompt(req, { signal, timeoutMs = PROMPT_TIMEOUT_MS, onShow } = {}) {
  return new Promise(resolve => {
    const id = 'p' + (++promptSeq);
    const onAbort = () => finish(req.safe);
    let timer = null, started = false;
    function finish(choice) {
      if (!prompts.has(id)) return;
      prompts.delete(id); clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      send('prompt:settled', { id, choice });
      resolve(choice);
      startPromptClock();
    }
    const ask = { id, kind: req.kind, origin: String(req.origin), text: String(req.text),
      choices: req.choices.map(c => ({ id: String(c.id), label: String(c.label) })), safe: String(req.safe) };
    // the bar shows one card at a time, oldest first: each card's time runs only while it is the one on screen
    prompts.set(id, { ids: req.choices.map(c => c.id), finish, ask, start() {
      if (started) return;
      started = true;
      if (timeoutMs > 0) timer = setTimeout(onAbort, timeoutMs);
      if (onShow) onShow();
    } });
    if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    send('prompt:ask', ask);
    startPromptClock();
  });
}
/** Starts the timeout of the card the bar shows now (the oldest one waiting). */
function startPromptClock() { const head = prompts.values().next().value; if (head) head.start(); }

const BAD = { ok: false, error: 'bad-input' };
const str = v => (typeof v === 'string' ? v.trim().slice(0, MAX_STR) : null);
const posInt = v => (Number.isInteger(v) && v > 0 ? v : null);
const normCmd = s => s.trim().toLowerCase().replace(/\s+/g, ' ');

// ---- agent wiring ----
let runSeq = 0;
const pending = new Map(); // confirm id -> resolve(boolean)
const live = new Set();    // AbortController per running ask/do

/** args: already-validated fields for the agent function (question, others, goal). */
async function agentCall(fn, args) {
  await keys.ready;
  const runId = ++runSeq;
  let n = 0;
  const log = e => send('agent:log', { runId, at: Date.now(), kind: e.kind, text: String(e.text ?? '') });
  const runTab = tabs.activeId(); // the run stays bound to the tab active at the start, even if the user switches
  const confirm = req => new Promise(resolve => {
    const id = `${runId}:${++n}`;
    const timer = setTimeout(() => { pending.delete(id); resolve(false); }, CONFIRM_TIMEOUT_MS);
    pending.set(id, ok => { clearTimeout(timer); pending.delete(id); resolve(ok); });
    // asked while another tab (or space) is on screen: name the tab the answer is for
    const t = runTab !== tabs.activeId() && tabs.listAll().spaces[tabs.spaceOf(runTab)]?.tabs.find(x => x.id === runTab);
    const where = t ? `in ${t.space} · ${String(t.title).slice(0, 60)} · ` : '';
    send('agent:confirm', { id, runId, action: req.action, target: String(req.target ?? ''), reason: where + String(req.reason ?? '') });
  });
  const page = tabs.pageFor(runTab);
  const ctrl = new AbortController();
  live.add(ctrl);
  const stopped = () => { log({ kind: 'info', text: 'stopped' }); return { ok: false, runId, error: 'stopped', message: 'stopped' }; };
  try {
    const r = await fn({ ...args, page, log, confirm, signal: ctrl.signal });
    // the log line goes out before the invoke resolves: the shell drops log lines after that
    return r && r.error === 'stopped' ? stopped() : { ...r, runId };
  } catch (err) {
    return ctrl.signal.aborted ? stopped() : { ok: false, runId, error: 'internal', message: String(err && err.message || err) };
  } finally { live.delete(ctrl); }
}

/** Aborts every running ask/do and answers every open confirm with "no". Does not stop page loads. */
function stopAgent() {
  const stopped = live.size > 0;
  for (const c of live) c.abort();
  for (const resolve of [...pending.values()]) resolve(false);
  return { ok: true, stopped };
}

// Key slots (14.8): 'anthropic' or 'openai-compatible@<origin>'; the environment key counts for anthropic only.
const keyFor = slot => (!slot || slot === 'anthropic' ? process.env.ANTHROPIC_API_KEY || keys.get('anthropic') : keys.get(slot)) || null;
const keySet = slot => !!keyFor(slot);
/** provider omitted = the current one; an unknown provider gives null. */
const slotFor = provider => (provider === undefined ? agent.keySlot() : typeof provider === 'string' ? (providers.slotOf(provider) || agent.keySlot(provider)) : null);
const BAD_KEY = { ok: false, error: 'bad-input', message: 'that does not look like an API key' };

function registerIpc() {
  handle('tabs:new', ({ url }) => {
    if (url == null) return { ok: true, id: tabs.create() };
    const input = str(url);
    if (input == null) return BAD;
    const n = tabs.normalizeInput(input);
    return n.ok ? { ok: true, id: tabs.create({ url: n.url }) } : n;
  });
  handle('tabs:close', ({ id }) => (posInt(id) ? (tabs.close(id) ? { ok: true } : { ok: false, error: 'no-tab' }) : BAD));
  handle('tabs:activate', ({ id }) => (posInt(id) ? (tabs.activate(id) ? { ok: true } : { ok: false, error: 'no-tab' }) : BAD));

  handle('nav:go', ({ input }) => {
    const s = str(input);
    if (s == null) return BAD;
    const n = tabs.normalizeInput(s);
    if (!n.ok) return n;
    if (!tabs.navigate(tabs.activeId(), n.url)) return { ok: false, error: 'no-tab' };
    const wc = tabs.wcOf(tabs.activeId());
    if (wc) wc.focus(); // the keyboard goes to the page (space, arrows, PageDown scroll it), as after a tab switch
    return { ok: true, url: n.home ? tabs.HOME_LABEL : n.url };
  });
  for (const [ch, fn] of [['nav:back', tabs.back], ['nav:forward', tabs.forward], ['nav:reload', tabs.reload]]) {
    handle(ch, () => (fn(tabs.activeId()) ? { ok: true } : { ok: false, error: 'no-tab' }));
  }

  handle('home:command', async ({ text }) => {
    const t = str(text);
    if (!t) return BAD;
    const space = normCmd(t).slice(1);
    if (space !== 'home' && spaces.isSpace(space)) tabs.setSpace(space); // /work, /personal, /studio also switch space (14.6)
    const tabId = tabs.homeTab({ create: true });
    tabs.activate(tabId);
    const match = (await tabs.homeState(tabId)).commands.find(c => normCmd(c.c) === normCmd(t));
    if (!match) return { ok: false, error: 'unknown-command' };
    await tabs.homeRun(tabId, match.c); // the page's own canonical spelling
    return { ok: true, tabId, state: await tabs.homeState(tabId) };
  });
  handle('home:state', async () => {
    const tabId = tabs.homeTab();
    if (tabId == null) return { ok: false, error: 'no-home' };
    return { ok: true, tabId, state: await tabs.homeState(tabId) };
  });

  // "@2" / "@github" pull other tabs of this space into /ask (14.8): at most 4, never the active one, never internal pages
  handle('agent:ask', ({ question }) => {
    const q = str(question);
    if (!q) return BAD;
    const m = agent.parseMentions(q), here = tabs.activeId();
    const ids = [...new Set(m.refs.map(tabs.resolveRef))].filter(id => id != null && id !== here).slice(0, 4);
    return agentCall(agent.ask, { question: m.question.trim() || q, others: ids.map(tabs.pageFor).filter(Boolean) });
  });
  handle('agent:do', ({ goal }) => { const g = str(goal); return g ? agentCall(agent.run, { goal: g }) : BAD; });
  handle('agent:tldr', () => agentCall(agent.tldr, {}));
  handle('agent:stop', () => stopAgent());
  handle('agent:confirm-reply', ({ id, ok }) => {
    if (!str(id) || typeof ok !== 'boolean') return BAD;
    const resolve = pending.get(id);
    if (!resolve) return { ok: false, error: 'unknown-id' };
    resolve(ok);
    return { ok: true };
  });

  // The shell and the settings page only ever learn whether a key is set; the key never comes back, not even in an error.
  handle('keys:status', async ({ provider }) => {
    await keys.ready;
    const slot = slotFor(provider);
    return slot ? { ok: true, set: keySet(slot), ...(keys.locked() ? { locked: true } : {}) } : BAD; // locked: the Keychain would not unlock keys.bin
  }, 'both');
  handle('keys:set', async ({ key, provider }) => {
    const k = typeof key === 'string' ? key.trim() : '';
    if (k.length < 20 || k.length > 512 || !/^[\x21-\x7e]+$/.test(k)) return BAD_KEY;
    const slot = slotFor(provider);
    if (!slot) return BAD;
    try { await keys.set(k, slot); }
    catch (e) {
      return e && e.code === 'no-keychain' ? { ok: false, error: 'no-keychain', message: 'the macOS Keychain is not available' }
        : e && e.code === 'locked' ? { ok: false, error: 'no-keychain', message: e.message }
          : { ok: false, error: 'internal', message: 'the key could not be saved' };
    }
    return { ok: true, set: true };
  }, 'both');
  handle('keys:clear', async ({ provider }) => {
    const slot = slotFor(provider);
    if (!slot) return BAD;
    try { await keys.clear(slot); }
    catch (e) { return e && e.code === 'locked' ? { ok: false, error: 'no-keychain', message: e.message } : { ok: false, error: 'internal', message: 'the stored key could not be removed' }; }
    return { ok: true, set: keySet(slot) };
  }, 'both');

  handle('prompt:reply', ({ id, choice }) => {
    const p = typeof id === 'string' ? prompts.get(id) : null;
    if (!p) return { ok: false, error: 'unknown-id' };
    if (!p.ids.includes(choice)) return BAD;
    p.finish(choice);
    return { ok: true };
  });
  handle('settings:open', () => ({ ok: true, id: tabs.openSettings() }));
  // pass 4 (ARCHITECTURE.md 16.9): /chat and the bar's chat icon open the side panel beside the page; its "expand"
  // (chat:expand) opens the full dot://chat tab, which then replaces the panel.
  handle('chat:open', () => ({ ok: true, open: setDock(true) }));
  handle('chat:toggle', () => ({ ok: true, open: setDock(!dockOpen) }));
  handle('import:open', () => ({ ok: true, id: tabs.openImport() }), ['shell', 'settings']);

  handle('ui:overlay', ({ open }) => {
    if (typeof open !== 'boolean') return BAD;
    overlayOpen = open;
    layout();
    return { ok: true };
  });
}

function buildMenu() {
  const onActive = fn => () => { const id = tabs.activeId(); if (id != null) fn(id); };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' }, // copy/paste need it on macOS
    {
      label: 'Tab',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => { if (win) { tabs.create(); focusShell('command'); } } },
        { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: () => navExtras.reopen() },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: onActive(tabs.close) },
        { label: 'Open Location', accelerator: 'CmdOrCtrl+L', click: () => focusShell('address') },
        { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: onActive(id => bookmarks.bookmarkActive(id)) }, // pass 4 (ARCHITECTURE.md 16)
        { label: 'Reload Page', accelerator: 'CmdOrCtrl+R', click: onActive(tabs.reload) } // not role:'reload', which reloads the shell
      ]
    },
    {
      label: 'Page',
      submenu: [
        { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: () => focusShell('find') },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => navExtras.zoom('in') },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', visible: false, acceleratorWorksWhenHidden: true, click: () => navExtras.zoom('in') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => navExtras.zoom('out') },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => navExtras.zoom('reset') },
        { type: 'separator' },
        { label: 'Developer Tools', accelerator: 'Alt+CmdOrCtrl+I', click: () => navExtras.devtools() },
        { type: 'separator' },
        { label: 'Settings', click: () => { if (win) tabs.openSettings(); } } // no accelerator: pass 3 adds only the listed shortcuts
      ]
    }
  ]));
}

let reported = false;
/** Test modes print exactly one stdout line, then exit. */
function report(obj) {
  if (reported) return;
  reported = true;
  process.stdout.write(JSON.stringify(obj) + '\n', () => app.exit(obj.ok ? 0 : 1)); // macOS pipes are async: flush before exit
}

function runSmoke() {
  const checks = { shell: false, preload: false, home: false, dotRun: false, barH: false };
  const finish = (ok, error) => report(ok ? { ok, checks } : { ok, checks, error });
  setTimeout(() => finish(false, 'timeout'), SMOKE_TIMEOUT_MS);
  (async () => {
    await shellReady;
    // did-finish-load alone passes even when shell.js throws; also require that it rendered a tab
    for (let i = 0; i < 40 && !checks.shell; i++) {
      checks.shell = await shellView.webContents.executeJavaScript("document.querySelectorAll('#tabs .tab').length > 0") === true;
      if (!checks.shell) await new Promise(r => setTimeout(r, 50));
    }
    checks.preload = await shellView.webContents.executeJavaScript("typeof window.dot?.nav?.go === 'function'") === true;
    // --bar-h matches BAR_H, and the command box sits in row 2: below the address field, inside the bar
    checks.barH = await shellView.webContents.executeJavaScript(`(() => {
      const c = document.querySelector('#cmd')?.getBoundingClientRect(), a = document.querySelector('#address')?.getBoundingClientRect();
      return getComputedStyle(document.documentElement).getPropertyValue('--bar-h').trim() === '${barH}px'
        && !!c && !!a && c.height > 0 && c.top >= a.bottom && c.bottom <= ${barH};
    })()`) === true;
    const state = await tabs.homeState(tabs.homeTab());
    checks.home = true;
    checks.dotRun = !!state && Array.isArray(state.commands) && state.commands.length > 0;
    finish(Object.values(checks).every(Boolean), 'check-failed');
  })().catch(e => { process.stderr.write(`smoke: ${e.message}\n`); finish(false, e.code || 'error'); });
}

function runShot() {
  const fail = e => report({ ok: false, error: String(e && e.message || e) });
  setTimeout(() => fail('timeout'), SHOT_TIMEOUT_MS);
  shellReady
    .then(() => require('./shot').run({ win, shellView, tabs, agent, layout, focusShell, stopAgent, barH: BAR_H, dir: SHOT_DIR,
      prompt, setDock, dockView: () => dock }))
    .then(({ scale, files }) => report({ ok: true, scale, files }), fail);
}

// A store file that could not be read was moved aside (<file>.bad) and started fresh: say so once, never silently.
const DATA_NAMES = { 'usage.json': 'spend counters', 'usage-caps.json': 'spending caps and plans', 'models.json': 'model lists and hand-set prices',
  'key-meta.json': 'key expiry dates', 'settings.json': 'settings', 'bookmarks.json': 'bookmarks', 'history.json': 'history',
  'permissions.json': 'site permissions', 'mcp-agents.json': 'outside-agent approvals',
  'profiles.json': 'profile list', 'profile.json': 'profile details', 'spaces.json': 'spaces', 'start-page.json': 'start-page settings' }; // pass 4.5
function reportDamaged() {
  providers.cache(); // models.json is read lazily: read it now, so a damaged one is told with the rest
  const lost = [...require('./store').readJson.damaged].map(f => DATA_NAMES[f] || f);
  if (!lost.length) return;
  const names = lost.length > 1 ? `${lost.slice(0, -1).join(', ')} and ${lost.at(-1)}` : lost[0];
  const what = `your saved ${names} could not be read, so ${lost.length > 1 ? 'they' : 'it'} started fresh · a copy was kept as .bad · check settings`;
  notify({ title: 'Dot · saved data', body: what[0].toUpperCase() + what.slice(1) });
  shellReady.then(() => prompt({ kind: 'data', origin: 'Dot', text: what,
    choices: [{ id: 'settings', label: 'open settings' }, { id: 'dismiss', label: 'dismiss' }], safe: 'dismiss' }))
    .then(c => { if (c === 'settings') tabs.openSettings(); }).catch(() => {});
}

app.whenReady().then(async () => {
  if (SHOT && !SHOT_DIR) return report({ ok: false, error: 'usage: electron . --shot <dir>' });
  const userData = app.getPath('userData');
  // pass 4.5 (17.5): the one-time, verified move of pass-3/4 data into the first profile, before any store reads a file.
  // A failed migration changed nothing: open no window and say so (tests get the one JSON line).
  const mig = await migrate.run(userData, { safe: require('electron').safeStorage, isTest: SMOKE || SHOT });
  if (!mig || mig.ok !== true) {
    const why = `migration: ${(mig && (mig.error || mig.message)) || 'failed'}`;
    if (SMOKE || SHOT) return report({ ok: false, error: why });
    require('electron').dialog.showErrorBox('Dot could not update its saved data', `Nothing was changed. Dot will quit; try again, and if it keeps failing keep this message: ${why}`);
    return app.exit(1);
  }
  profiles.init(userData);
  // stub: the one profile; the integrator opens PROFILE_ARG (if known) else profiles.lastUsed(), after Touch ID when locked
  const firstProfile = (PROFILE_ARG && profiles.get(PROFILE_ARG)) || profiles.lastUsed();
  // The default session holds only the shell and the settings page: nothing is allowed, nothing downloads.
  // Web tabs use their space's session (spaces.sessionFor), set up by the modules' onSession hooks.
  const allowed = new Set(['fullscreen', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => allowed.has(perm));
  session.defaultSession.on('will-download', e => e.preventDefault());
  agent.setKeySource(keyFor); // called with a slot; the environment wins for anthropic
  keys.load(userData); // not awaited; ask, do and keys:status wait for keys.ready
  settings.init(userData);
  tabs.setSearchTemplate(settings.searchTemplate());
  settings.onChange(key => {
    if (key === 'search') tabs.setSearchTemplate(settings.searchTemplate());
    if (key === 'bookmarks' && wantBarH() !== barH) { barH = wantBarH(); layout(); } // the bar re-reads bookmarks:list itself
    if (key === 'ai' || key === 'ai.mode') send('usage:update', { ...usage.report(), mode: providers.mode() }); // the bar's free/paid
  });
  registerIpc();
  // Every module registers before the first window: session hooks must exist before the first space session.
  // pass 4.5 (17.2): ctx.root is the userData root (shared stores); ctx.forProfile(P) is the profile-bound context
  // (userData = P.dir, send/prompt/… bound to P's window) that handlers get as meta.ctx. The unscoped send/prompt/… stay
  // for unconverted callers, bound to the fallback profile's window (deprecated).
  const pctxs = new Map();
  ctx = { app, userData, root: userData, isTest: SMOKE || SHOT, handle, send, sendInternal, sendTo, focusShell, prompt, notify, raiseShell,
    win: () => win, profiles,
    // stub: one window, so every profile-bound call goes to it; the integrator binds each to its profile's window record
    forProfile: P => { if (!pctxs.has(P.id)) pctxs.set(P.id, { ...ctx, profile: P, userData: P.dir, dir: P.dir }); return pctxs.get(P.id); } };
  for (const m of [profiles, spaces, permissions, downloads, blocker, history, navExtras, privacy, agent, settings,
    // pass 4 (ARCHITECTURE.md 16): registered after the pass-3 modules; mcpServer skips its socket in test mode.
    providers, usage, chatStore, ghost, vault, autofill, onepassword, bookmarks, agentsRegistry, importers, mcpServer,
    // pass 4.5 (17): takeover after ghost and mcpServer; the start page adds itself to the command sources
    takeover, commandSources, startPage]) m.register(ctx);
  buildMenu();
  createWindow(firstProfile);
  reportDamaged();
  if (SMOKE) runSmoke();
  else if (SHOT) runShot();
});

// A site asking for a client (identity) certificate never gets one: Electron's default would send the first match.
app.on('select-client-certificate', (e, _wc, _url, _list, callback) => { e.preventDefault(); callback(); });

app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', ev => ev.preventDefault()); // no <webview> anywhere
});

app.on('window-all-closed', () => app.quit());

module.exports = { prompt, notified, dockView: () => dock, dockOpen: () => dockOpen }; // for e2e; nothing else imports main.js
