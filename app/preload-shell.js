// Preload for the shell view (the top bar) only. Web tabs get no preload; the settings page has its own (pages/).
// This file is the shell<->main contract (ARCHITECTURE.md sections 5, 13.8 and 14.10). OWNER: architect; change it only with the contract.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// main -> shell events the shell may subscribe to; anything else is refused.
const EVENTS = ['tabs:update', 'tab:active', 'agent:log', 'agent:confirm', 'ui:focus',
  'find:result', 'prompt:ask', 'prompt:settled', 'downloads:update',
  // pass 4 (ARCHITECTURE.md 16): ghost tabs, chat spend, key expiry/rejection, spend counters, bookmarks bar
  'ghosts:update', 'chat:update', 'key:expiring', 'key:rejected', 'usage:update', 'bookmarks:update'];
// Every invoke resolves (never rejects) to { ok: true, ... } or { ok: false, error, message? }.
const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
const prov = p => (typeof p === 'string' ? { provider: p } : {}); // provider omitted = the current one
// A dropped File -> its absolute path (webUtils); never a path a page's text supplied. Guarded for older runtimes.
const pathOf = f => { try { return webUtils && f ? webUtils.getPathForFile(f) : ''; } catch { return ''; } };

contextBridge.exposeInMainWorld('dot', {
  platform: process.platform,
  tabs: {
    new: url => call('tabs:new', { url }),
    close: id => call('tabs:close', { id }),
    activate: id => call('tabs:activate', { id })
  },
  nav: {
    go: input => call('nav:go', { input }),
    back: () => call('nav:back', {}),
    forward: () => call('nav:forward', {}),
    reload: () => call('nav:reload', {})
  },
  home: {
    command: text => call('home:command', { text }),
    state: () => call('home:state', {})
  },
  agent: {
    ask: question => call('agent:ask', { question }),
    do: goal => call('agent:do', { goal }),
    tldr: () => call('agent:tldr', {}),
    confirmReply: (id, ok) => call('agent:confirm-reply', { id, ok: ok === true }),
    stop: () => call('agent:stop', {})
  },
  ai: {
    models: () => call('ai:models', {}),
    setModel: (provider, model, baseUrl) => call('ai:set-model', { provider, model, baseUrl }),
    // pass 4 (ARCHITECTURE.md 16): free/paid mode, the provider registry, and on-demand model-list refresh
    providers: () => call('ai:providers', {}),
    mode: m => call('ai:mode', typeof m === 'string' ? { mode: m } : {}),
    refreshModels: provider => call('ai:refresh-models', prov(provider))
  },
  // The key goes in once and never comes back: results only say whether a key is set.
  keys: {
    status: provider => call('keys:status', prov(provider)),
    set: (key, provider) => call('keys:set', { key: typeof key === 'string' ? key : '', ...prov(provider) }),
    clear: provider => call('keys:clear', prov(provider))
  },
  omni: { suggest: text => call('omni:suggest', { text }) },
  history: {
    search: (text, limit) => call('history:search', { text, limit }),
    delete: url => call('history:delete', { url })
  },
  find: {
    start: (text, { forward = true, findNext = false } = {}) => call('find:start', { text, forward: forward !== false, findNext: findNext === true }),
    stop: () => call('find:stop', {})
  },
  zoom: { set: dir => call('zoom:set', { dir }) },
  prompt: { reply: (id, choice) => call('prompt:reply', { id, choice }) },
  downloads: {
    list: () => call('downloads:list', {}),
    cancel: id => call('downloads:cancel', { id }),
    open: id => call('downloads:open', { id }),
    reveal: id => call('downloads:reveal', { id })
  },
  blocker: { toggleSite: () => call('blocker:toggle-site', {}) },
  spaces: {
    list: () => call('spaces:list', {}),
    switch: name => call('spaces:switch', { name })
  },
  settings: { open: () => call('settings:open', {}) },
  // pass 4 (ARCHITECTURE.md 16)
  chat: { open: () => call('chat:open', {}), toggle: () => call('chat:toggle', {}) },
  ghosts: { list: () => call('ghosts:list', {}), open: () => call('ghosts:open', {}) },
  bookmarks: {
    list: () => call('bookmarks:list', {}),
    add: (url, title) => call('bookmarks:add', { url, title }),
    remove: idOrUrl => call('bookmarks:remove', typeof idOrUrl === 'number' ? { id: idOrUrl } : { url: idOrUrl }),
    toggle: () => call('bookmarks:toggle', {})
  },
  usage: { get: () => call('usage:get', {}) },
  import: {
    open: () => call('import:open', {}),
    detect: () => call('import:detect', {}),
    // Dropped files: the preload turns File objects into paths (webUtils); main reads only the paths.
    files: files => call('import:files', { paths: (Array.isArray(files) ? files : []).map(pathOf).filter(Boolean) })
  },
  ui: {
    overlay: open => call('ui:overlay', { open: open === true })
  },
  // Returns an unsubscribe function. The raw IPC event object never reaches the page.
  on(event, cb) {
    if (!EVENTS.includes(event)) throw new Error('dot.on: unknown event ' + event);
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  }
});
