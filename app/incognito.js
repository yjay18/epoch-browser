// Incognito windows: one per saved profile, an in-memory session, nothing written to disk, AI and agents off until the
// owner turns them on for that window, the session wiped when it closes.
// Area: profiles-spaces. Contract: ARCHITECTURE.md 25.4. Main process; Electron is required inside uiSession
// only (the window is main's opener; the web sessions come from spaces.forget). Self-check: node incognito.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** Refused in an incognito window unless the owner turned AI on for it. An entry ending in ':' is a prefix. */
const AI_CHANNELS = Object.freeze(['agent:', 'chat:', 'sketch:', 'selection:', 'ghosts:', 'takeover:', 'widget:generate',
  'widget:refresh', 'widget:estimate', 'dashboard:generate', 'dashboard:chat', 'watch:', 'ai:refresh-models', 'commands:result', 'media:transcribe', 'media:speak', 'media:see', 'media:arm-mic', 'media:confirm', 'listen:start', 'listen:mic-ready', 'listen:arm-mic', 'listen:chunk', 'listen:pcm', 'media:stt-start', 'media:stt-audio', 'media:stt-commit', 'image:screenshot', 'image:card-action', 'media:realtime-connect', 'media:realtime-audio', 'media:realtime-state', 'media:realtime-tool', 'media:realtime-tool-confirm', 'media:realtime-transcript', 'voice:prepare', 'voice:execute', 'read-aloud:start', 'read-aloud:reader-request']);
/**
 * Always refused in an incognito window: each would write outside the window's memory (bookmarks excepted, 25.4).
 * looks:change is here, not with AI: its edit lands in the parent profile's saved look.
 */
const OFF_CHANNELS = Object.freeze(['welcome:choose', 'viz:lyrics', 'visualizer:lyrics-status', 'visualizer:lyrics-key', 'storage:sizes', 'tabs:focus-result', 'tabs:collect', 'tabs:unroute', 'tile:', 'reading-list:listen', 'dashboards:layout', 'dashboards:gallery', 'dashboards:refresh', 'dashboards:defaults', 'dashboards:default', 'archived:', 'navigation:hover', 'reading-list:', 'routines:', 'teach:', 'bookmarks:add', 'bookmarks:remove', 'bookmarks:toggle', 'memory:', 'resume:', 'backup:', 'updates:', 'lab:', 'widget-types:', 'keys:set', 'keys:clear', 'keys:import', 'import:', 'profiles:create',
  'profiles:update', 'profiles:delete', 'spaces:create', 'spaces:rename', 'spaces:delete', 'vault:', 'onepassword:', 'signin:', 'mcp:', 'skills:approve',
  'capture:', 'commands:owner-run', 'permissions:retry', 'privacy:clear', 'history:delete', 'startpage:set', 'sources:set', 'plugins:load', 'plugins:reload', 'plugins:remove',
  'plugins:set', 'plugins:configure', 'plugins:patch', 'plugins:resolve', 'plugins:restore', 'plugins:undo',
  'plugins:restore-look', 'plugins:preview', 'plugins:preview-resolve', 'plugins:close-preview', 'plugins:review-skill',
  'plugins:command', 'ai:set-price', 'ai:key-expiry', 'settings:pick-downloads-dir', 'usage:caps', 'usage:plans', 'looks:change',
  'site-app:', 'site-apps:', 'phone:send', 'extensions:', 'epoch:store-call', 'wallet:', 'sidebar:toggle', 'sidebar:open', 'sidebar:menu', 'sidebar:configure', 'sidebar:resize', 'sidebar:action', 'sidebar:edit', 'sidebar:save', 'sidebar:cancel-edit', 'replays:', 'passwords:', 'recall:', 'write-ai:', 'accounts:', 'media:generate-image', 'media:edit-image', 'image:open-art', 'image:library', 'image:read-art', 'image:generate', 'image:save-library', 'image:use-art', 'image:edit', 'image:describe-page', 'external-apps:remove', 'ai:recommended', 'schedules:', 'widget:action', 'lab-workspaces:', 'google-signin:import', 'voice:handsfree-toggle', 'voice:handsfree-state', 'voice:handsfree-confirm', 'voice:handsfree-end']); // 70: recall stores page text; AI where you type is never offered in private windows // 42: saved cards and addresses are the parent's (settings only); 31: Electron cannot load an extension into an in-memory session, and an install writes the parent's list; 34's page channel refuses incognito itself // §311: incognito stays single-window (no tear-off/meld)
/** Stopping never calls a model, so it works with AI off (the owner may turn AI off while a run goes on). */
const STOPS = new Set(['agent:stop', 'chat:stop', 'ghosts:stop', 'takeover:stop']);
const STAGING = 'downloads-staging-incognito'; // <B.dir>/<STAGING>/<Pi.id>/ holds the window's .part files (downloads.js)
const listed = (list, ch) => list.some(e => (e.endsWith(':') ? ch.startsWith(e) : ch === e));

const ai = new Set();       // incognito pseudo-profile ids whose owner turned AI on for that window (memory only)
const open_ = new Map();    // parent profile id -> its open incognito pseudo-profile (one per parent)
const parents = new Map();  // incognito id -> parent id, kept for the app's life: a late spend row still names the parent
const wiping = new Map();   // incognito id -> the wipe in progress
const ui = new Map();       // incognito id -> the in-memory session of its internal pages (uiSession)
let opener = null;          // main: P => openWindow(P)
const profiles = () => require('./profiles');

/** main.handle, after the sender check: a Result to refuse with, or null. P is the sender's profile. */
function refuse(channel, P) {
  if (!P || !P.incognito) return null;
  if (listed(OFF_CHANNELS, channel)) return { ok: false, error: 'incognito', message: 'not in an incognito window' };
  if (listed(AI_CHANNELS, channel) && !STOPS.has(channel) && !ai.has(P.id)) return { ok: false, error: 'incognito', message: 'AI is off in this window' };
  return null;
}
function aiOn(P) { return !!P && ai.has(P.id); }
function setAi(P, on) { if (!P || !P.incognito) return false; if (on) ai.add(P.id); else ai.delete(P.id); return true; }
/** B's open incognito pseudo-profile, or null. */
function childOf(B) { return (B && !B.incognito && open_.get(B.id)) || null; }
/** The parent id of an incognito id (open or closed this run), else null: usage counts its spend as the parent's. */
function parentId(id) { return parents.get(id) || null; }
const view = P => ({ incognito: !!(P && P.incognito), ai: aiOn(P),
  parent: P && P.incognito ? { id: P.parent.id, name: P.parent.name, color: P.parent.color } : null });

/**
 * The session for the internal pages of Pi's window (settings, dashboards, chat…), in memory and wiped with the window:
 * never the default session, which is saved to disk and shared by every profile (a dashboard image would leave its
 * cookie and cache entry there). Locked like main's default session: no permission but fullscreen and clipboard writes,
 * no downloads.
 */
function uiSession(Pi) {
  if (!Pi || !Pi.incognito) return null;
  if (!ui.has(Pi.id)) {
    const ses = require('electron').session.fromPartition(`${Pi.partition}-ui`); // 'incognito-<hex>-ui': no persist:
    require('./permissions').media.install(ses);
    ses.on('will-download', e => e.preventDefault());
    ui.set(Pi.id, ses);
  }
  return ui.get(Pi.id);
}

/** Opens B's incognito window, or focuses it when it is open. @returns {Promise<object>} Result */
async function open(B) {
  const pr = profiles();
  if (!B || B.incognito || pr.get(B.id) !== B) return { ok: false, error: 'bad-input', message: 'an incognito window needs a saved profile' };
  if (!pr.isUnlocked(B)) return { ok: false, error: 'locked', message: `the "${B.name}" profile is locked` };
  if (!opener) return { ok: false, error: 'no-window', message: 'Epoch cannot open another window yet' };
  let Pi = open_.get(B.id);
  if (!Pi) {
    try { fs.rmSync(path.join(B.dir, STAGING), { recursive: true, force: true }); } catch {} // leftovers of a run that ended mid-download
    Pi = pr.ephemeral(B);
    open_.set(B.id, Pi); parents.set(Pi.id, B.id);
  }
  try { await opener(Pi); } catch (e) {
    if (!pr.windowOf(Pi)) await closed(Pi);
    return { ok: false, error: 'internal', message: 'the incognito window could not open' };
  }
  return { ok: true };
}

/**
 * main closeWindow: the incognito window Pi closed. Its in-progress downloads are cancelled and its staging folder goes,
 * every session of its partition is cleared, then every memory store made for it is dropped. Never rejects.
 */
function closed(Pi) {
  if (!Pi || !Pi.incognito) return Promise.resolve();
  if (wiping.has(Pi.id)) return wiping.get(Pi.id);
  ai.delete(Pi.id);
  if (open_.get(Pi.parent.id) === Pi) open_.delete(Pi.parent.id);
  const run = (async () => {
    try { require('./downloads').of.drop(Pi.id); } catch {} // dispose cancels what is still in progress; finished files stay
    const stage = path.join(Pi.parent.dir, STAGING);
    try { fs.rmSync(path.join(stage, Pi.id), { recursive: true, force: true }); fs.rmdirSync(stage); } catch {} // the parent folder only when empty
    let sessions = [];
    try { sessions = require('./spaces').forget(Pi).sessions; } catch {}
    if (ui.has(Pi.id)) { sessions = [...sessions, ui.get(Pi.id)]; ui.delete(Pi.id); }
    for (const ses of sessions) {
      for (const m of ['clearStorageData', 'clearCache', 'clearAuthCache', 'clearHostResolverCache', 'closeAllConnections']) {
        try { await ses[m](); } catch (e) { process.stderr.write(`incognito wipe: ${m} failed\n`); }
      }
    }
    require('./docs').of.drop(Pi.id);
    require('./trail').forgetProfile(Pi);
    profiles().dropEphemeral(Pi);
  })().finally(() => wiping.delete(Pi.id));
  wiping.set(Pi.id, run);
  return run;
}

/** Closes Pi's window (main's closed handler then wipes it), else wipes it at once. @returns {Promise<void>} */
async function closeWindowOf(Pi) {
  const W = profiles().windowOf(Pi), win = W && W.win;
  // quiet: a locked or deleted profile takes its private window along; no page or download there may keep it open
  if (win && !win.isDestroyed()) { const gone = new Promise(r => win.once('closed', r)); W.quiet = true; win.close(); await gone; }
  await closed(Pi);
}
/** main closeWindow: a saved profile's window closed. Its incognito window stays open, unless B locks again (Touch ID). */
function parentClosed(B) { const Pi = childOf(B); if (Pi && B.locked) closeWindowOf(Pi).catch(() => {}); }
/** profiles.remove: close B's incognito window (and wipe it) before B goes. */
async function closeFor(B) { const Pi = childOf(B); if (Pi) await closeWindowOf(Pi); }
function setOpener(fn) { opener = typeof fn === 'function' ? fn : null; }

/** IPC: incognito:open (shell, settings), incognito:state and incognito:set-ai (shell); incognito:update to that window. */
function register(ctx) {
  // a run that ended mid-download (a crash, a force quit) left .part files of an incognito download: no window is open yet
  for (const B of profiles().list()) if (!open_.has(B.id)) { try { fs.rmSync(path.join(B.dir, STAGING), { recursive: true, force: true }); } catch {} }
  ctx.handle('incognito:open', (_p, { profile }) => open(profiles().base(profile)), ['shell', 'settings']);
  ctx.handle('incognito:state', (_p, { profile }) => ({ ok: true, ...view(profile) }));
  ctx.handle('incognito:set-ai', ({ on }, { profile, ctx: pc }) => {
    if (typeof on !== 'boolean' || !profile.incognito) return { ok: false, error: 'bad-input', message: 'not an incognito window' };
    setAi(profile, on);
    if (pc && pc.send) pc.send('incognito:update', view(profile));
    return { ok: true, ai: aiOn(profile) };
  });
}

module.exports = { AI_CHANNELS, OFF_CHANNELS, register, refuse, aiOn, setAi, open, closed, parentClosed, closeFor, setOpener,
  childOf, parentId, uiSession, _opener: () => opener };

// node incognito.js : the gate (every registered channel classified), the AI flag, nothing on disk, the seeded settings
// copy, base stores, one window per profile and the wipe, in a temp dir (no Electron).
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const B0 = { id: 'default', name: 'main', color: '#ff6a2b' }, P0 = { id: 'incognito-abcd1234', incognito: true, parent: B0 };
  assert.equal(refuse('agent:do', B0), null, 'a saved profile is never gated');
  assert.equal(refuse('agent:do', P0).message, 'AI is off in this window');
  assert.equal(refuse('lab:run', P0).error, 'incognito');
  assert.equal(refuse('keys:set', P0).message, 'not in an incognito window');
  assert.equal(refuse('looks:change', P0).message, 'not in an incognito window', 'a look edit would change the parent\'s saved look');
  for (const ch of ['nav:go', 'files:open', 'nav:stop', 'tabs:new', 'bookmarks:list', 'settings:set', 'blocker:toggle-site', 'pip:toggle', 'split:new', ...STOPS]) assert.equal(refuse(ch, P0), null, ch);
  for (const ch of ['bookmarks:add', 'bookmarks:remove', 'bookmarks:toggle']) assert.equal(refuse(ch, P0).error, 'incognito', ch);
  assert.ok(setAi(P0, true) && refuse('chat:send', P0) === null && refuse('lab:run', P0) !== null, 'AI on still keeps lab off');
  assert.ok(!setAi(B0, true));
  ai.delete(P0.id);

  // every channel any module registers is either gated or known to stay inside the window (a new channel must be placed)
  const ALLOWED = new Set(('tabs:drag-move tabs:drag-end tabs:drag-cancel files:open files:pick ai:mode ai:models ai:providers ai:set-model bar:mode blocker:status blocker:toggle-site blocker:update ' +
    'feedback:status feedback:visible feedback:prepare feedback:send welcome:visible tour:open tour:done tour:route shortcuts:get shortcuts:run tasks:open tasks:list tasks:end bookmarks:list dashboard:link dashboards:configure dashboards:current ' +
    'dashboards:home dashboards:list dashboards:new dashboards:open dashboards:undo dashboards:accept dashboards:discard downloads:cancel ' +
    'downloads:list downloads:acknowledge downloads:open downloads:reveal find:start find:stop history:search home:command home:state ' +
    'themes:get themes:set incognito:open incognito:set-ai incognito:state keys:status looks:get nav:back nav:forward nav:go nav:reload nav:stop omni:suggest ' +
    'safe-browsing:status permissions:list permissions:revoke pip:toggle plugins:list plugins:read print:pdf print:print profiles:list profiles:open ' +
    'commands:menu prompt:list prompt:reply settings:get settings:open settings:public-doc settings:sections settings:set skills:list sources:list spaces:list spaces:switch ' +
    'split:close split:drag split:new split:ratio split:swap startpage:get tabs:activate tabs:close tabs:menu tabs:new ' +
    'navigation:close navigation:promote navigation:hide-hover groups:menu groups:update tabs:act tabs:all tabs:search tabs:move tabs:move-many tabs:close-many tabs:move-group windows:new ' + // the tab pass (27.11) & §311: memory only here; windows:new opens a window of the base profile
    'site-styles:state site-styles:resolve site-styles:list site-styles:edit reading:state reading:reader reading:translate reading:configure site:get site:set limiter:status limiter:action sidebar:state sidebar:close sidebar:quick sidebar:notes sidebar:notes-open ' + // site edits stay in the incognito session; panel writes/open are refused above
    'media:state media:action tabs:audio-result visualizer:open visualizer:placements viz:capture-id ' +
    'fill:pick image:page trail:get trail:go ' + // trail: §182, memory only
    '' + // image:page: §178, a private capture asks first and keeps AI behind its own confirm // 42: the autofill list's pick (filling saved entries is allowed; incognito never saves)
    'transition:skip ui:bar-reveal ui:bar-hold ui:say ui:rail-reveal ui:rail-collapse ui:focus-bar tabs:volume page:outline presentation:set sources:jump ui:overlay usage:get weather:find weather:get widget:configure widget:interact widget:edit local-widget:interact zoom:set media:capabilities media:stop listen:state listen:stop listen:options listen:copy listen:confirm-notes listen:mic-flushed listen:mic-failed notes:list notes:get notes:delete notes:open notes:copy notes:checklist image:config image:editor-source image:output image:stop voice:state voice:dictation voice:engine read-aloud:data read-aloud:highlight read-aloud:stop read-aloud:finished media:realtime-hangup media:stt-stop media:realtime-visible media:realtime-usage media:realtime-heartbeat downloads:pause downloads:resume downloads:retry downloads:remove downloads:clear downloads:folder downloads:show-all downloads:drag external-apps:state external-apps:reply external-apps:list google-signin:state epoch:ai-image-check').split(' '));
  const found = new Set();
  for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && !/^(e2e|shot)\b/.test(f))) {
    const t = fs.readFileSync(path.join(__dirname, f), 'utf8');
    for (const m of t.matchAll(/\b(?:handle|H)\(\s*['"]([a-z-]+:[a-z-]+)['"]/g)) found.add(m[1]);
    for (const m of t.matchAll(/\[\s*'([a-z-]+:[a-z-]+)',\s*'[a-z]+'\s*\]/g)) found.add(m[1]);  // main's [channel, method] loops
    for (const m of t.matchAll(/for \(const ch of \[([^\]]+)\]\)\s*ctx\.handle/g)) for (const c of m[1].matchAll(/'([a-z-]+:[a-z-]+)'/g)) found.add(c[1]);
    if (f === 'plugins.js') for (const m of t.matchAll(/\bipc\(\s*'([a-z-]+)'/g)) found.add('plugins:' + m[1]);
    // §176: channels whose names are built in code: Notes' H(...), drawings' D(...) and verb loops such as 'dashboards:'+verb
    if (f === 'docs.js') { for (const m of t.matchAll(/^\s*H\('([a-z-]+)'/gm)) found.add('docs:' + m[1]); for (const m of t.matchAll(/^\s*D\('([a-z-]+)'/gm)) found.add('draw:' + m[1]); }
    for (const m of t.matchAll(/for\s*\(const \w+ of \[([^\]]+)\]\)\s*c\.handle\('([a-z-]+):'\s*\+/g)) for (const c of m[1].matchAll(/'([a-z-]+)'/g)) found.add(m[2] + ':' + c[1]);
  }
  assert.ok(found.size > 150 && found.has('chat:send') && found.has('plugins:command') && found.has('nav:back') && found.has('commands:result') && found.has('safe-browsing:status'), 'the scan sees every module');
  const MEMORY = ['docs:', 'draw:']; // §176: Notes and drawings keep a private window's work in memory only (docs.js, drawings.js)
  for (const ch of found) assert.ok(listed(OFF_CHANNELS, ch) || listed(AI_CHANNELS, ch) || listed(MEMORY, ch) || ALLOWED.has(ch), `${ch}: add it to AI_CHANNELS, OFF_CHANNELS or the allowed list`);
  for (const e of [...AI_CHANNELS, ...OFF_CHANNELS, ...MEMORY, ...ALLOWED]) assert.ok(e.endsWith(':') ? [...found].some(c => c.startsWith(e)) : found.has(e), `${e} is not registered anywhere`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-incognito-'));
  const tree = d => fs.readdirSync(d, { recursive: true }).sort().join('\n');
  const errWrite = process.stderr.write.bind(process.stderr);
  (async () => {
    const pr = profiles();
    await pr.init(tmp);
    const B = pr.fallback(), settings = require('./settings-store'), history = require('./history'), bookmarks = require('./bookmarks');
    const spaces = require('./spaces'), permissions = require('./permissions'), navExtras = require('./nav-extras');
    const downloads = require('./downloads'), chats = require('./chat-store'), sources = require('./command-sources');
    settings.of(B).set('pip', { auto: false });
    bookmarks.of(B).add({ url: 'https://example.com/', title: 'x', space: 'home' });
    const before = tree(tmp);
    assert.ok(before.includes('settings.json') && before.includes('bookmarks.json'), 'the parent\'s own files are on disk');

    // a run that ended mid-download left a staging folder: the next start removes it, before any window opens
    fs.mkdirSync(path.join(B.dir, STAGING, 'incognito-stale0'), { recursive: true }); fs.writeFileSync(path.join(B.dir, STAGING, 'incognito-stale0', '1.part'), 'x');
    register({ handle() {} });
    assert.ok(!fs.existsSync(path.join(B.dir, STAGING)), 'leftover incognito downloads are swept at startup');

    // one window per profile: a second open focuses the first; a pseudo-profile or an unknown object is refused
    const opened = [];
    setOpener(async P => { opened.push(P); });
    assert.deepEqual(await open(B), { ok: true });
    assert.deepEqual(await open(B), { ok: true });
    const Pi = opened[0];
    assert.ok(Pi.incognito && opened[1] === Pi && childOf(B) === Pi && parentId(Pi.id) === B.id && pr.base(Pi) === B);
    assert.equal((await open(Pi)).error, 'bad-input'); assert.equal((await open({ ...B })).error, 'bad-input');

    const themes = require('./home-themes');
    themes.of(Pi).configure({ pinned: 'nebula', shuffle: false });
    assert.equal(themes.of(B).state.pinned, null);
    assert.equal(themes.of(Pi).state.pinned, 'nebula');
    assert.equal(tree(tmp), before, 'private theme choices never write the parent or disk');
    assert.equal(refuse('themes:set', Pi), null);
    // memory stores: a seeded settings copy that never writes, nor touches the shared keys
    assert.deepEqual(settings.of(Pi).get('pip'), { auto: false }, 'the copy starts from the parent');
    assert.ok(settings.of(Pi).set('pip', { auto: true }).ok);
    assert.deepEqual([settings.of(Pi).get('pip'), settings.of(B).get('pip')], [{ auto: true }, { auto: false }]);
    assert.equal(settings.of(Pi).set('downloads', { dir: tmp }).error, 'incognito', 'the shared downloads folder is not changed from here');
    spaces.of(Pi).create('reading');
    permissions.of(Pi).remember('https://a.example', ['camera'], 'allow');
    assert.equal(permissions.of(Pi).pending.size, 0, 'private decisions stay in memory');
    assert.equal(refuse('permissions:retry', Pi).error, 'incognito', 'no saved decision to retry in a private window');
    assert.equal(permissions.retry(Pi, 'https://a.example').error, 'incognito', 'the site sheet follows the same rule as Settings');
    assert.equal(refuse('permissions:retry', B), null);
    navExtras.of(Pi).remember('a.example', 1.25); navExtras.of(Pi).saveZoom();
    assert.equal(sources.barMode(Pi, 'ask').mode, 'search', 'the bar mode is read and written nowhere');
    await chats.of(Pi).ready;
    // base stores: the parent's own instance, read and (bookmarks) written as Chrome does
    assert.ok(history.of(Pi) === history.of(B) && bookmarks.of(Pi) === bookmarks.of(B));
    assert.equal(bookmarks.of(Pi).list('home').length, 1);
    // downloads wait in the parent's folder, removed when the window closes
    downloads.of(Pi);
    assert.ok(fs.existsSync(path.join(B.dir, STAGING, Pi.id)));
    // AI flag and state
    const h = {}, sent = [];
    register({ handle: (ch, fn) => { h[ch] = fn; } });
    assert.ok(fs.existsSync(path.join(B.dir, STAGING, Pi.id)), 'never the staging folder of an open window');
    assert.deepEqual(h['incognito:state']({}, { profile: B }), { ok: true, incognito: false, ai: false, parent: null });
    assert.equal(h['incognito:set-ai']({ on: true }, { profile: B }).error, 'bad-input');
    assert.deepEqual(h['incognito:set-ai']({ on: true }, { profile: Pi, ctx: { send: (ch, d) => sent.push([ch, d]) } }), { ok: true, ai: true });
    assert.deepEqual(sent, [['incognito:update', { incognito: true, ai: true, parent: { id: B.id, name: B.name, color: B.color } }]]);

    // the wipe, in order, against fake sessions: downloads and staging, every session cleared, then the stores dropped
    const calls = [], fake = n => Object.fromEntries(['clearStorageData', 'clearCache', 'clearAuthCache', 'clearHostResolverCache', 'closeAllConnections']
      .map(m => [m, async () => { calls.push(n + '.' + m); }]));
    const realForget = spaces.forget;
    spaces.forget = P => { assert.equal(P, Pi); realForget(P); return { partitions: [], sessions: [fake('a'), fake('b')] }; };
    const wc = { id: 990002, once() {} };
    pr.tag(wc, Pi);
    const trail = require('./trail');
    trail.sync(Pi, 7, { entries: [{ url: 'https://private-trail.test/', title: 'Secret' }], index: 0 });
    assert.equal(trail.view(Pi, 7).rows.length, 1);
    ui.set(Pi.id, fake('ui')); // its internal pages' session (uiSession needs Electron)
    process.stderr.write = () => true;
    await Promise.all([closed(Pi), closed(Pi)]); // a second call joins the first
    process.stderr.write = errWrite;
    spaces.forget = realForget;
    assert.deepEqual(trail.view(Pi, 7).rows, [], 'private window trail is wiped on close');
    assert.deepEqual(calls, ['a', 'b', 'ui'].flatMap(n => ['clearStorageData', 'clearCache', 'clearAuthCache', 'clearHostResolverCache', 'closeAllConnections'].map(m => n + '.' + m)));
    assert.ok(!aiOn(Pi) && !ui.has(Pi.id) && childOf(B) === null && parentId(Pi.id) === B.id && pr.ofSender({ sender: wc }) === null);
    assert.throws(() => settings.of(Pi), e => e.code === 'incognito', 'a closed window\'s stores are never made again');
    assert.equal(tree(tmp), before, 'nothing of the incognito window is left on disk, and nothing was written');
    assert.deepEqual(settings.of(B).get('pip'), { auto: false });

    // a new window gets a new pseudo-profile; a locked parent's closing takes it along; deleting the parent closes it first
    await open(B);
    const Pj = opened.at(-1);
    assert.ok(Pj !== Pi && Pj.partition !== Pi.partition);
    const ons = {}, win = { isDestroyed: () => false, once: (ev, fn) => { ons[ev] = fn; }, close() { closed(Pj); ons.closed(); } };
    const Wj = { win }; pr.bindWindow(Pj, Wj);
    parentClosed(B); assert.equal(childOf(B), Pj, 'an unlocked parent leaves its incognito window open');
    await closeFor(B); assert.equal(childOf(B), null); assert.equal(Wj.quiet, true, 'nothing in it may hold it open');
    assert.equal(tree(tmp), before);
    console.log('incognito self-check ok');
  })().catch(e => { process.stderr.write = errWrite; console.error(e); process.exitCode = 1; })
    .finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
}
