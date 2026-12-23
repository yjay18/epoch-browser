// Preload for the shell view (the top bar) only. Web tabs get no preload; the settings page has its own (pages/).
// This file is the shell<->main contract (ARCHITECTURE.md sections 5, 13.8, 14.10, 16.1, 17.12, 25.10 and 27.11). Area: shell-ipc. Change it only with the contract.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');

// main -> shell events the shell may subscribe to; anything else is refused.
const EVENTS = ['viz:bar', 'navigation:update', 'tabs:update', 'tabs:search-changed', 'tabs:routed', 'presentation:update', 'ui:echo', 'tab:active', 'agent:log', 'agent:confirm', 'ui:focus',
  'import:update', 'import:progress', 'find:result', 'prompt:ask', 'prompt:settled', 'downloads:update', 'downloads:attention',
  // pass 4 (ARCHITECTURE.md 16): ghost tabs, chat spend, key expiry/rejection, spend counters, bookmarks bar
  'routines:update', 'ghosts:update', 'chat:update', 'key:expiring', 'key:rejected', 'usage:update', 'bookmarks:update', 'history:changed',
  // pass 4.5 (ARCHITECTURE.md 17.12): takeover state, the profile list, command sources, the start-page panel
  'docs:clipped', 'takeover:update', 'ghosts:view', 'profiles:update', 'sources:update', 'startpage:update', 'themes:update', 'plugins:update', 'looks:update', 'layout:update', 'transition:update', 'plugin:preview', 'dashboards:update', 'watch:picked', 'commands:execute',
  // pass D1 (ARCHITECTURE.md 25.10): split view and the incognito window's state
  'split:update', 'incognito:update',
  // the tab pass (ARCHITECTURE.md 27.11): rename this group's label (from the group menu, or a new group); §311 cross-window drop preview
  'tabs:edit-group', 'tabs:drag-preview',
  // Chrome extensions (ARCHITECTURE.md 31): the bar's action buttons, badges and the store's Add to Epoch
  'site-apps:edit', 'media:update', 'extensions:update', 'sidebar:update', 'sidebar:resize', 'sidebar:quick', 'sidebar:edit', 'reading:update', 'site-styles:update', 'shortcuts:update',
  'write-ai:show', 'listen:error', 'image:card', 'voice:push', 'voice:caps', 'downloads:changed', 'external-apps:update', 'schedules:view']; // 70: AI where you type opens its card
// Every invoke resolves (never rejects) to { ok: true, ... } or { ok: false, error, message? }.
const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
const prov = p => (typeof p === 'string' ? { provider: p } : {}); // provider omitted = the current one
const opt = (k, v) => (typeof v === 'string' ? { [k]: v } : {});   // a string field, or nothing
const int = (k, v) => (Number.isInteger(v) ? { [k]: v } : {});      // an integer field, or nothing
const box = r => (r && typeof r === 'object' ? { x: +r.x, y: +r.y, width: +r.width, height: +r.height } : null); // a DOMRect, as plain numbers
// A dropped File -> its absolute path (webUtils); never a path a page's text supplied. Guarded for older runtimes.
const pathOf = f => { try { return webUtils && f ? webUtils.getPathForFile(f) : ''; } catch { return ''; } };

if (trustedPage?.startsWith('shell/') || trustedPage === 'pages/schedules-panel.html') contextBridge.exposeInMainWorld('epoch', {
  visualize: command => call('visualizer:open', { command }),
  visualizerVisibility: hidden => ipcRenderer.send('viz:visibility', hidden === true),
  docs: { workspace: () => ipcRenderer.invoke('docs:workspace-open', {}), new: () => ipcRenderer.invoke('docs:new', {}), draw: () => ipcRenderer.invoke('draw:new', {}), boards: () => ipcRenderer.invoke('draw:boards', {}), open: id => ipcRenderer.invoke('docs:open', id === undefined ? {} : { id }) },
  platform: process.platform,
  feedback: { status: () => call('feedback:status', {}), prepare: () => call('feedback:prepare', {}), capture: (report, capture) => call('feedback:prepare', { report, capture }), visible: open => call('feedback:visible', { open }), send: (input = {}) => { const p = { note: input.note, screenshot: input.screenshot, address: input.address }; if (input.replyTo !== undefined) p.replyTo = input.replyTo; if (input.errors !== undefined) p.errors = input.errors; if (input.boxes !== undefined) p.boxes = input.boxes; return call('feedback:send', p); } },
  welcome: { key: (key, provider) => call('keys:set', { key: typeof key === 'string' ? key : '', ...prov(provider), welcome: true }), check: provider => call('ai:refresh-models', { ...prov(provider), lookup: false, welcome: true }), visible: open => call('welcome:visible', { open: open === true }), choose: choice => call('welcome:choose', { choice }), done: () => call('tour:done', {}), tour: () => call('tour:open', {}), route: (route, navigate = false) => call('tour:route', { route, navigate }) },
  files: { open: files => call('files:open', { paths: Array.from(files || []).slice(0, 32).map(pathOf).filter(Boolean) }), pick: () => call('files:pick') },
  trail: { get: () => call('trail:get', {}), go: (tab, id) => call('trail:go', { tab, id }) },
  sketch: { start: () => call('sketch:start', {}) },
  tile: { start: mode => call('tile:start', mode === 'ruler' ? { mode } : {}) }, // §198; §200 the ruler
  presentation: { set: on => call('presentation:set', { on: on === true }) }, // §199
  page: { outline: () => call('page:outline', {}) }, // §194
  cite: { jump: (url, quote) => call('sources:jump', { url, quote }) }, // §205 (sources: is the data sources' key)
  readingListen: () => call('reading-list:listen', {}), // §197
  image: { screenshot: () => call('image:screenshot', {}), page: () => call('image:page', {}), describe: () => call('image:describe-page', {}), art: () => call('image:open-art', {}), action: (token, action, question) => call('image:card-action', { token, action, question }) },
  voice: { prepare: text => call('voice:prepare', { text }), execute: (token, tapped) => call('voice:execute', { token, tapped }), state: () => call('voice:state', {}), dictation: () => call('voice:dictation', {}), handsFree: () => call('voice:handsfree-toggle', {}) },
  readAloud: { start: () => call('read-aloud:start', {}), stop: () => call('read-aloud:stop', {}) },
  navigation: { close: () => call('navigation:close', {}), promote: () => call('navigation:promote', {}), hover: (id, rect) => call('navigation:hover', { id, rect: box(rect) }), hideHover: () => call('navigation:hide-hover', {}) },
  archived: { list: text => call('archived:list', { text }), reopen: id => call('archived:reopen', { id }) },
  shortcuts: { get: () => call('shortcuts:get', {}), run: id => call('shortcuts:run', { id }) },
  // 70: local recall and AI where you type
  recall: { open: text => call('recall:open-page', opt('text', text)), suggest: text => call('recall:suggest', { text }), pick: (kind, id) => call('recall:open', { kind, id }), settings: () => call('recall:settings', {}) },
  writeAi: {
    open: () => call('write-ai:open', {}), close: () => call('write-ai:close', {}),
    rewrite: (token, { preset, instruction } = {}) => call('write-ai:rewrite', { token, ...opt('preset', preset), ...opt('instruction', instruction) }),
    accept: token => call('write-ai:accept', { token }), discard: token => call('write-ai:discard', { token }),
    space: question => call('write-ai:space', { question }), video: () => call('write-ai:video', {}), seek: (token, t) => call('write-ai:seek', { token, t: +t })
  },
  readingList: { open: () => call('reading-list:open', {}), save: target => call('reading-list:save', target || {}), list: () => call('reading-list:list', {}), get: id => call('reading-list:get', { id }), update: (id, patch) => call('reading-list:update', { id, patch }), remove: id => call('reading-list:remove', { id }) },
  taskManager: { open: () => call('tasks:open', {}), list: () => call('tasks:list', {}), end: id => call('tasks:end', { id }) },
  site: { get: target => call('site:get', target), set: (target, patch) => call('site:set', { ...target, ...patch }) },
  siteStyles: { state: target => call('site-styles:state', target), resolve: (target, op, draftId) => call('site-styles:resolve', { ...target, op, ...opt('draftId', draftId) }) },
  siteApps: { edit: target => call('site-apps:edit', target), install: value => call('site-apps:install', value), cancel: () => call('site-apps:cancel', {}) },
  phone: { send: target => call('phone:send', target) },
  media: { state: () => call('media:state', {}), action: (target, op) => call('media:action', { ...target, op }) },
  sidebar: {
    notes: enabled => call('sidebar:notes', { enabled }), notesOpen: () => call('sidebar:notes-open', {}),
    state: () => call('sidebar:state', {}), toggle: () => call('sidebar:toggle', {}), open: id => call('sidebar:open', { id }),
    action: op => call('sidebar:action', { op }),
    resize: (width, active) => call('sidebar:resize', { width, active }),
    close: () => call('sidebar:close', {}), quick: () => call('sidebar:quick', {}), menu: id => call('sidebar:menu', { id }),
    edit: target => call('sidebar:edit', target), save: value => call('sidebar:save', value), cancelEdit: () => call('sidebar:cancel-edit', {}),
    configure: (key, value) => call('sidebar:configure', { key, value })
  },
  reading: {
    state: target => call('reading:state', target || {}), reader: target => call('reading:reader', target || {}),
    translate: (language, target) => call('reading:translate', { ...target, ...opt('language', language) }),
    configure: value => call('reading:configure', { value })
  },
  limiter: { status: () => call('limiter:status', {}), action: (id, op) => call('limiter:action', { id, op }) },
  capture: {page:()=>call('capture:page',{})},
  routines: { list: () => call('routines:list', {}), run: id => call('routines:run', { id }), test: value => call('routines:test', { value }), save: (value, id, version) => call('routines:save', { value, id, version }), remove: (id, version, confirmed) => call('routines:delete', { id, version, confirmed }), runs: () => call('routines:runs', {}) },
  schedules: { open: view => call('schedules:open', { view: view || 'list' }), pause: (id, version, paused) => call('schedules:pause', { id, version, paused }), run: (id, version, confirmed) => call('schedules:run-now', { id, version, confirmed }), replay: (run, id) => call('schedules:replay', { run, id }), chat: () => call('schedules:chat', {}) },
  teach: { state: () => call('teach:state', {}), toggle: () => call('teach:toggle', {}) },
  commands:{mode:mode=>call('bar:mode',{mode}),result:(id,result)=>call('commands:result',{id,result})},
  dashboards: { undo: () => call('dashboards:undo', {}), home: fixed => call('dashboards:home', fixed === true ? { fixed: true } : {}), list: () => call('dashboards:list', {}), open: id => call('dashboards:open', { id }), create: name => call('dashboards:new', { name }), generate: goal => call('dashboard:generate', { goal }) },
  widgets: { generate: request => call('widget:generate', { request }), pick: note => call('watch:pick', { note }) },
  tabs: {
    new: url => call('tabs:new', { url }),
    temporary: () => call('tabs:new', { temporary: true }), // §189
    unroute: token => call('tabs:unroute', { token }), // §192
    collect: () => call('tabs:collect', {}), // §201
    volume: (id, value) => call('tabs:volume', { id, value }), // §195
    close: id => call('tabs:close', { id }),
    activate: id => call('tabs:activate', { id }),
    audioMenu: id => call('tabs:menu', { id, audio: true }),
    menu: (id, ids) => call('tabs:menu', { id, ...(Array.isArray(ids) ? { ids } : {}) }), // §190: ids: the picked tabs  // pass D1: the tab's native context menu (the tab pass: 27.7's whole menu)
    // the tab pass (27.11): a drag's drop (group: a number joins, null leaves, omitted keeps), a group label's drop,
    // every tab of this window for tab search, and one tab action (id omitted = the active tab)
    move: (id, index, group) => call('tabs:move', { id, index, ...(group === null || Number.isInteger(group) ? { group } : {}) }),
    moveMany: (ids, index, group) => call('tabs:move-many', { ids, index, ...(group === null || Number.isInteger(group) ? { group } : {}) }),
    closeMany: ids => call('tabs:close-many', { ids }),
    moveGroup: (group, index) => call('tabs:move-group', { group, index }),
    dragMove: ({ ids, gid, screenX, screenY, pinned, heartbeat, startX, startY } = {}) => call('tabs:drag-move', { heartbeat: heartbeat === true, startX, startY, ...(Array.isArray(ids) ? { ids } : {}), ...int('gid', gid), x: Number(screenX), y: Number(screenY), ...(pinned ? { pinned: true } : {}) }),
    dragEnd: ({ ids, gid, screenX, screenY, pinned } = {}) => call('tabs:drag-end', { ...(Array.isArray(ids) ? { ids } : {}), ...int('gid', gid), x: Number(screenX), y: Number(screenY), ...(pinned ? { pinned: true } : {}) }),
    dragCancel: () => call('tabs:drag-cancel', {}),
    all: () => call('tabs:all', {}),
    search: open => call('tabs:search', { open }),
    focusResult: id => call('tabs:focus-result', { id }),
    audioResult: (id, key, op) => call('tabs:audio-result', { id, key, op }),
    act: (op, { id, text } = {}) => call('tabs:act', { op, ...int('id', id), ...opt('text', text) })
  },
  windows: {
    new: () => call('windows:new', {})
  },
  groups: {   // the tab pass (27.11): a group label's edits (name, colour, collapsed) and its native menu
    update: (group, { name, color, collapsed } = {}) => call('groups:update', { group, ...opt('name', name), ...opt('color', color),
      ...(typeof collapsed === 'boolean' ? { collapsed } : {}) }),
    menu: group => call('groups:menu', { group })
  },
  // pass D1 (ARCHITECTURE.md 25.10): picture in picture, incognito windows, split view, print and PDF
  pip: { toggle: () => call('pip:toggle', {}) },
  // 31: rect = the button's box in this view's pixels (numbers only); the pop-up hangs under it
  extensions: {
    bar: () => call('extensions:bar', {}),
    activate: (id, rect) => call('extensions:activate', { id, rect: box(rect) }),
    menu: rect => call('extensions:menu', { rect: box(rect) }),
    install: id => call('extensions:install', { id })
  },
  incognito: {
    open: () => call('incognito:open', {}),
    state: () => call('incognito:state', {}),
    setAi: on => call('incognito:set-ai', { on: on === true })
  },
  split: {
    new: (withId, ref) => call('split:new', { ...(Number.isInteger(withId) ? { with: withId } : {}), ...opt('ref', ref) }),
    close: id => call('split:close', Number.isInteger(id) ? { id } : {}),
    swap: () => call('split:swap', {}),
    ratio: r => call('split:ratio', { ratio: Number(r) }),
    drag: active => call('split:drag', { active: active === true })
  },
  print: { print: () => call('print:print', {}), pdf: () => call('print:pdf', {}) },
  nav: {
    go: input => call('nav:go', { input }),
    back: () => call('nav:back', {}),
    forward: () => call('nav:forward', {}),
    reload: () => call('nav:reload', {}),
    stop: () => call('nav:stop', {})
  },
  home: {
    command: text => call('home:command', { text }),
    state: () => call('home:state', {})
  },
  lab: {open:()=>call('lab:open',{}),list:()=>call('lab:list',{}),stop:id=>call('lab:stop',{id})},
  agent: {
    ask: (question, prior) => call('agent:ask', prior?.length ? { question, prior } : { question }),
    steer: (text, turn) => call('agent:steer', { text, turn }),
    replay: runId => call('agent:replay', { runId }),
    do: (goal,lab=false,background=false,prior=[],turn) => call('agent:do', { goal,lab:lab===true,background:background===true,prior,turn }), // background: ghost tabs (front screen otherwise)
    tldr: () => call('agent:tldr', {}),
    plan: goal => call('agent:plan', { goal }), // §206
    confirmReply: (id, ok) => call('agent:confirm-reply', { id, ok: ok === true }),
    stop: () => call('agent:stop', {})
  },
  ai: {
    models: () => call('ai:models', {}),
    setModel: (provider, model, baseUrl) => call('ai:set-model', { provider, model, baseUrl }),
    // pass 4 (ARCHITECTURE.md 16): free/paid mode, the provider registry, and on-demand model-list refresh
    providers: () => call('ai:providers', {}),
    mode: () => call('ai:mode', {}), // read only: Free/Paid is switched in Settings › AI
    refreshModels: (provider, lookup = true) => call('ai:refresh-models', { ...prov(provider), lookup })
  },
  // The key goes in once and never comes back: results only say whether a key is set.
  keys: {
    status: provider => call('keys:status', prov(provider)),
    set: (key, provider) => call('keys:set', { key: typeof key === 'string' ? key : '', ...prov(provider) }),
    clear: provider => call('keys:clear', prov(provider))
  },
  omni: { suggest: text => call('omni:suggest', { text }) },
  history: {
    search: (text, limit, offset) => call('history:search', { text, limit, offset }),
    delete: url => call('history:delete', { url })
  },
  find: {
    start: (text, { forward = true, findNext = false } = {}) => call('find:start', { text, forward: forward !== false, findNext: findNext === true }),
    stop: () => call('find:stop', {})
  },
  zoom: { set: dir => call('zoom:set', { dir }) },
  prompt: { reply: (id, choice, values) => call('prompt:reply', { id, choice, ...(values ? { values } : {}) }) },
  downloads: {
    list: () => call('downloads:list', {}),
    acknowledge: () => call('downloads:acknowledge', {}),
    cancel: id => call('downloads:cancel', { id }),
    open: id => call('downloads:open', { id }),
    reveal: id => call('downloads:reveal', { id }),
    pause: id => call('downloads:pause', { id }),
    resume: id => call('downloads:resume', { id }),
    retry: id => call('downloads:retry', { id }),
    remove: id => call('downloads:remove', { id }),
    drag: id => call('downloads:drag', { id }),
    clear: () => call('downloads:clear', {}),
    folder: () => call('downloads:folder', {}),
    showAll: () => call('downloads:show-all', {})
  },
  signin: { site: () => call('signin:site', {}), revoke: () => call('signin:revoke', {}) },
  blocker: { toggleSite: () => call('blocker:toggle-site', {}), status: () => call('blocker:status', {}) }, // status: pass D1 (25.8)
  resume: { open: () => call('resume:open', {}) },
  spaces: {
    list: () => call('spaces:list', {}),
    switch: name => call('spaces:switch', { name }),
    // pass 4.5 (17.3.7): this profile's own spaces; name/label = what the owner sees, id = the space's stable id
    create: name => call('spaces:create', { name }),
    rename: (id, label) => call('spaces:rename', { name: id, label }),
    delete: name => call('spaces:delete', { name })
  },
  // section (pass 4.5): 'profiles' | 'startpage' opens settings scrolled there
  settings: { open: section => call('settings:open', typeof section === 'string' ? { section } : {}) },
  // pass 4 (ARCHITECTURE.md 16)
  chat: { ask:text=>call('chat:bar',{text}), open: () => call('chat:open', {}), toggle: () => call('chat:toggle', {}) },
  ghosts: { list: () => call('ghosts:list', {}), open: () => call('ghosts:open', {}) },
  bookmarks: {
    list: () => call('bookmarks:list', {}),
    add: (url, title, folder) => call('bookmarks:add', { url, title, ...opt('folder', folder) }),
    remove: idOrUrl => call('bookmarks:remove', typeof idOrUrl === 'number' ? { id: idOrUrl } : { url: idOrUrl }),
    toggle: () => call('bookmarks:toggle', {})
  },
  usage: { get: () => call('usage:get', {}) },
  import: {
    open: () => call('import:open', {}),
    detect: () => call('import:detect', {}),
    preview: opts => call('import:preview', opts), apply: opts => call('import:apply', opts),
    copyReport: counts => call('import:copy-report', counts), trashCsv: fileId => call('import:trash-csv', { fileId }), safariAccess: () => call('import:safari-access', {}),
    // Dropped files: the preload turns File objects into paths (webUtils); main reads only the paths.
    files: files => call('import:files', { paths: (Array.isArray(files) ? files : []).map(pathOf).filter(Boolean) })
  },
  // pass 4.5 (ARCHITECTURE.md 17.6, 17.8, 17.12): agent takeover, profiles, command sources, the start-page panel
  takeover: {
    list: () => call('takeover:list', {}),
    pause: (mode, taskId) => call('takeover:pause', { mode: mode === 'see' ? 'see' : 'pause', ...opt('taskId', taskId) }),
    handBack: ({ note, keepTab, taskId } = {}) => call('takeover:hand-back', { note: typeof note === 'string' ? note : '', keepTab: keepTab === true, ...opt('taskId', taskId) }),
    show: taskId => call('takeover:show', opt('taskId', taskId)),
    focus: (taskId, review) => call('takeover:focus', { taskId, review }),
    end: taskId => call('takeover:end', opt('taskId', taskId)),   // keep this tab, end the task
    stop: taskId => call('takeover:stop', opt('taskId', taskId)),
    watch: (taskId, on) => call('takeover:watch', on === false ? { on: false } : { on: true, ...opt('taskId', taskId) }) // a background task's tab, live, never paused
  },
  profiles: {
    list: () => call('profiles:list', {}),
    open: id => call('profiles:open', { id }),
    create: ({ name, color } = {}) => call('profiles:create', { ...opt('name', name), ...opt('color', color), open: true })
  },
  sources: {
    commands: () => call('commands:menu', {}),
    run: (source, command) => call('commands:owner-run', { source, command }),
    list: () => call('sources:list', {}),
    set: (id, on) => call('sources:set', { id, showInBar: on === true })
  },
  themes: { get: () => call('themes:get', {}), set: patch => call('themes:set', { patch }) },
  startPage: {
    get: () => call('startpage:get', {}),
    set: (key, value) => call('startpage:set', { key, value })
  },
  looks: { get: () => call('looks:get', {}), change: request => call('looks:change', { request }) },
  plugins: { list: () => call('plugins:list', {}), command: (id, command) => call('plugins:command', { id, command }), resolvePreview: apply => call('plugins:preview-resolve', { apply: apply === true }) },
  transition: { skip: () => call('transition:skip', {}) },
  ui: {
    focus: (target,text) => call('ui:focus-bar',{target,text}),
    revealBar: open => call('ui:bar-reveal', { open: open === true }),
    holdBar: (held, note) => call('ui:bar-hold', { held: held === true, note: note === true }), // §451
    say: (text, ms) => call('ui:say', { text: String(text).slice(0, 200), ms }),
    collapseRail: collapsed => call('ui:rail-collapse', { collapsed }),
    revealRail: open => call('ui:rail-reveal', { open: open === true }), // §191
    overlay: (open, page) => call('ui:overlay', { open: open === true, page: page === true })
  },
  // Returns an unsubscribe function. The raw IPC event object never reaches the page.
  on(event, cb) {
    if (!EVENTS.includes(event)) throw new Error('epoch.on: unknown event ' + event);
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
  googleSignIn: { state: () => call('google-signin:state', {}), import: tabId => call('google-signin:import', { tabId }) }
});

// Wave 5 media bridge: fixed channels only; main validates the exact sender and every payload.
if ((trustedPage?.startsWith('shell/') || ['pages/settings.html', 'pages/chat.html', 'pages/dashboard.html'].includes(trustedPage))) {
  contextBridge.exposeInMainWorld('epochMedia', {
    sttStart: p => ipcRenderer.invoke('media:stt-start', p),
    sttAudio: p => ipcRenderer.invoke('media:stt-audio', p),
    sttCommit: (id, drain = false) => ipcRenderer.invoke('media:stt-commit', { id, drain }),
    sttStop: id => ipcRenderer.invoke('media:stt-stop', { id }),
    onSTT: fn => { const cb = (_e, p) => fn(p); ipcRenderer.on('media:stt', cb); return () => ipcRenderer.removeListener('media:stt', cb); },
    capabilities: () => ipcRenderer.invoke('media:capabilities', {}),
    transcribe: value => ipcRenderer.invoke('media:transcribe', value),
    speak: value => ipcRenderer.invoke('media:speak', value),
    see: value => ipcRenderer.invoke('media:see', value),
    generateImage: value => ipcRenderer.invoke('media:generate-image', value),
    editImage: value => ipcRenderer.invoke('media:edit-image', value),
    armMic: confirmationToken => ipcRenderer.invoke('media:arm-mic', { confirmationToken }),
    confirm: operation => ipcRenderer.invoke('media:confirm', { operation }),
    stop: () => ipcRenderer.invoke('media:stop', {})
  });
}

// Wave 5: owner-only listening surfaces.
if (trustedPage?.startsWith('shell/')) {
const listenCall = (channel, payload = {}) => ipcRenderer.invoke(channel, payload);
contextBridge.exposeInMainWorld('epochListen', {
  state: () => listenCall('listen:state'), start: p => listenCall('listen:start', p), stop: () => listenCall('listen:stop'),
  confirmNotes: p => listenCall('listen:confirm-notes', p), options: p => listenCall('listen:options', p), copy: () => listenCall('listen:copy'),
  micReady: () => listenCall('listen:mic-ready'), micFailed: () => listenCall('listen:mic-failed'), micFlushed: () => listenCall('listen:mic-flushed'), chunk: p => listenCall('listen:chunk', p),
  openNotes: id => listenCall('notes:open', id ? { id } : {}),
  on: (event, fn) => { if (!['listen:update','listen:audio','listen:flush-mic'].includes(event)) return () => {}; const f = (_e, value) => fn(value); ipcRenderer.on(event, f); return () => ipcRenderer.removeListener(event, f); }
});
}

// Owner consent bridge; web and extension preloads never expose it.
if (trustedPage?.startsWith('shell/')) contextBridge.exposeInMainWorld('epochExternalApps', {
  state: () => call('external-apps:state', {}),
  reply: (token, open, remember = false) => call('external-apps:reply', { token, open, remember })
});
