// Preload for two internal pages: pages/settings.html and pages/import.html. Web tabs never get a preload.
// Area: internal-pages-docs. Contract: ARCHITECTURE.md 14.7, 16.8 and 17.10. Main checks every call's sender and
// its profile too (tabs.isInternalSender, profiles.ofSender): a page only ever reaches its own window's profile.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');

// Defense in depth: expose nothing unless this document is one of the two pages, and each page only its own calls.
const page = (['pages/settings.html', 'pages/import.html'].includes(trustedPage) ? trustedPage.slice(6, -5) : null);
if (page) {
  const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
  const prov = p => (typeof p === 'string' ? { provider: p } : {});
  const strs = o => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string')); // omitted stays omitted
  const plain = o => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  // A dropped File -> its absolute path (webUtils); never a path the page's own text supplied.
  const pathOf = f => { try { return f ? webUtils.getPathForFile(f) : ''; } catch { return ''; } };
  // a key's scope (17.9): 'shared' (every profile) or 'profile' (this profile's own); anything else = main's default
  const scoped = s => (s === 'shared' || s === 'profile' ? { scope: s } : {});
  const str = v => (typeof v === 'string' ? v : '');
  const profilesList = () => call('profiles:list', {});
  const tour = () => call('tour:open', {});

  const api = page === 'import' ? {
    // epoch://import: detect browsers, preview, apply ticked items, dropped files.
    profiles: { list: profilesList }
  } : {
    tour,
    platform: process.platform,
    visualizer: {
      placements: reduceMotion => call('visualizer:placements', { reduceMotion }),
      lyricsStatus: () => call('visualizer:lyrics-status', {}),
      saveKey: key => call('visualizer:lyrics-key', { key: str(key) })
    },
    imageArt: () => call('image:open-art', {}),
    accounts: {list:()=>call('accounts:list',{}),add:account=>call('accounts:add',plain(account)),edit:(id,patch)=>call('accounts:edit',{id:str(id),patch:plain(patch)}),remove:id=>call('accounts:remove',{id:str(id)})},
    siteStyles: { list: () => call('site-styles:list', {}), edit: (host, op) => call('site-styles:edit', { host, op }) },
    recall: { status: () => call('recall:status', {}), clear: () => call('recall:clear', { confirmed: true }) }, // 70
    memory: { list: () => call('memory:list', {}), save: (text, id) => call('memory:save', { text, id }), remove: id => call('memory:delete', { id }) },
    backup: { weekly: enabled => call('backup:weekly', { enabled }), status: () => call('backup:status', {}), folder: () => call('backup:folder', {}), now: opts => call('backup:now', plain(opts)), preview: password => call('backup:preview', { password }), restore: id => call('backup:restore', { id }), export: kind => call('backup:export', { kind }) },
    updates: { status: () => call('updates:status', {}), check: () => call('updates:check', {}), install: () => call('updates:install', {}), move: () => call('updates:move', {}), early: enabled => call('updates:early', { enabled: enabled === true }) },
    routines: { list: () => call('routines:list', {}), test: value => call('routines:test', { value }), save: (value, id, version) => call('routines:save', { value, id, version }), remove: id => call('routines:delete', { id }), runs: () => call('schedules:open', { view: 'runs' }) },
    teach: { state: () => call('teach:state', {}), discard: () => call('teach:discard', {}) },
    skills:{list:()=>call('skills:list',{}),approve:(id,apis)=>call('skills:approve',{id,apis})},
    widgetTypes:{list:()=>call('widget-types:list',{}),add:type=>call('widget-types:add',{type}),remove:id=>call('widget-types:delete',{id})},
    dashboards: { defaults: () => call('dashboards:defaults', {}), setDefault: (space,id) => call('dashboards:default', {space,id}), list: () => call('dashboards:list', {}), configure: patch => call('dashboards:configure', { patch }), widget: (id, patch) => call('widget:configure', { id, patch }), refresh: id => call('widget:refresh', { id }), estimate: id => call('widget:estimate', { id }) },
    looks: { get: () => call('looks:get', {}), change: (request, id) => call('looks:change', { request, id }) },
    plugins: {
      list: () => call('plugins:list', {}), restoreLook: version => call('plugins:restore-look', { version }), read: id => call('plugins:read', { id }), configure: patch => call('plugins:configure', { patch }),
      set: (id, patch) => call('plugins:set', { id, patch }), load: () => call('plugins:load', {}), reload: id => call('plugins:reload', { id }),
      patch: (id, patch) => call('plugins:patch', { id, patch }), resolve: (id, apply) => call('plugins:resolve', { id, apply }),
      reviewSkill:id=>call('plugins:review-skill',{id}),preview: id => call('plugins:preview', { id }), closePreview: () => call('plugins:close-preview', {}),
      undo: id => call('plugins:undo', { id }), restore: (id, version) => call('plugins:restore', { id, version }), remove: id => call('plugins:remove', { id, confirmed: true })
    },
    sidebar: { configure: (key, value) => call('sidebar:configure', { key, value }) },
    safeBrowsing: { status: () => call('safe-browsing:status', {}) },
    blocker: { status: () => call('blocker:status', {}), update: () => call('blocker:update', {}) }, // pass D1 (25.8): filter lists
    // 31: this profile's Chrome extensions; remove() only after the page's own two-step confirm
    extensions: {
      list: () => call('extensions:list', {}),
      browse: () => call('extensions:browse', {}),
      set: (id, patch) => call('extensions:set', { id: str(id), ...(typeof plain(patch).enabled === 'boolean' ? { enabled: patch.enabled } : {}),
        ...(typeof plain(patch).pinned === 'boolean' ? { pinned: patch.pinned } : {}) }),
      options: id => call('extensions:options', { id: str(id) }),
      remove: id => call('extensions:remove', { id: str(id), confirmed: true }),
      loadUnpacked: () => call('extensions:load-unpacked', {})
    },
    settings: {
      publicDoc: name => call('settings:public-doc', { name: str(name) }),
      sections: open => call('settings:sections', { open }),
      recordShortcut: recording => call('settings:sections', { recording }),
      get: () => call('settings:get', {}),
      set: (key, value) => call('settings:set', { key, value }),
      pickDownloadsDir: () => call('settings:pick-downloads-dir', {})
    },
    permissions: {
      list: () => call('permissions:list', {}),
      retry: origin => call('permissions:retry', { origin }),
      revoke: (origin, permission) => call('permissions:revoke', { origin, ...(typeof permission === 'string' ? { permission } : {}) })
    },
    ai: {
      recommended: (provider, model, starred) => call('ai:recommended', { provider, model, starred }),
      resetRecommended: provider => call('ai:recommended', { provider, reset: true }),
      models: () => call('ai:models', {}),
      setModel: (provider, model, baseUrl) => call('ai:set-model', strs({ provider, model, baseUrl })),
      providers: (all = false) => call('ai:providers', all === true ? { all: true } : {}),
      agentDefault: () => call('ai:providers', { only: 'agent' }),
      mode: m => call('ai:mode', typeof m === 'string' ? { mode: m } : {}),
      // the live /models fetch, then the pricing-page lookup in a ghost tab for models still unpriced
      refreshModels: provider => call('ai:refresh-models', prov(provider)),
      // a key's optional expiry date ('YYYY-MM-DD', or '' to remove) and/or the global warn-days; nothing = read both
      keyExpiry: (provider, { expires, warnDays } = {}) => call('ai:key-expiry', { ...prov(provider),
        ...(typeof expires === 'string' ? { expires } : {}), ...(num(warnDays) !== undefined ? { warnDays } : {}) }),
      // a hand-set price / free flag (priceSource 'manual'); price null = drop the override
      setPrice: (provider, model, price) => {
        if (!price) return call('ai:set-price', { provider, model, clear: true });
        const p = { provider, model, free: price.free === true };
        for (const k of ['inPrice', 'outPrice']) if (num(price[k]) !== undefined) p[k] = price[k];
        return call('ai:set-price', p);
      }
    },
    // The key goes in once and never comes back: results only say whether a key is set.
    keys: {
      status: (provider, scope) => call('keys:status', { ...prov(provider), ...scoped(scope) }),
      set: (key, provider, scope) => call('keys:set', { key: typeof key === 'string' ? key : '', ...prov(provider), ...scoped(scope) }),
      clear: (provider, scope) => call('keys:clear', { ...prov(provider), ...scoped(scope) }),
      // a .env file the owner picks in main's own file dialog; only provider names ever come back
      importFile: () => call('keys:import', {})
    },
    // Profiles (17.3.6): metadata only, never a folder. remove() is called only after the page's own two-step confirm.
    profiles: {
      list: profilesList,
      create: ({ name, color } = {}) => call('profiles:create', strs({ name, color })),
      update: (id, { name, color, locked } = {}) => call('profiles:update', { id: str(id), ...strs({ name, color }),
        ...(typeof locked === 'boolean' ? { locked } : {}) }),
      remove: id => call('profiles:delete', { id: str(id), confirmed: true }),
      open: id => call('profiles:open', { id: str(id) })
    },
    // This profile's spaces (17.3.7): ids stay fixed, labels change
    spaces: {
      list: () => call('spaces:list', {}),
      create: name => call('spaces:create', { name: str(name) }),
      rename: (id, label) => call('spaces:rename', { name: str(id), label: str(label) })
    },
    sources: {
      list: () => call('sources:list', {}),
      set: (id, on) => call('sources:set', { id: str(id), showInBar: on === true })
    },
    // The start page's own settings (17.8.3): main checks every value against the options it read from a home tab
  themes: { get: () => call('themes:get', {}), set: patch => call('themes:set', { patch }) },
    startPage: {
      get: () => call('startpage:get', {}),
      set: (key, value) => call('startpage:set', { key: str(key),
        value: value === null || ['string', 'number', 'boolean'].includes(typeof value) ? value : null })
    },
    // Settings › Start page: the weather's city (main looks it up on Open-Meteo) and what the scenes show now
    weather: { get: fresh => call('weather:get', { fresh: fresh === true }), find: city => call('weather:find', { city: str(city) }) },
    usage: {
      get: () => call('usage:get', {}),
      caps: next => call('usage:caps', next && typeof next === 'object' ? { caps: next } : {}),
      plans: (next, rate) => call('usage:plans', { ...(next && typeof next === 'object' ? { plans: next } : {}), ...(num(rate) !== undefined ? { rate } : {}) })
    },
    // Logins: never a password, except reveal (main asks Touch ID first) whose value goes only to this page.
    vault: {
      list: () => call('vault:list', {}),
      save: login => call('vault:save', plain(login)),
      generate: () => call('vault:generate', {}),
      delete: id => call('vault:delete', { id }),
      reveal: id => call('vault:reveal', { id }),
      grant: (site, revoke, away) => call('vault:grant', { site, revoke, away }),
      totpSave: (id, value) => call('vault:totp-save', { id, value }),
      totpView: id => call('vault:totp-view', { id })
    },
    onepassword: {
      status: (fetchVaults = false) => call('onepassword:status', { fetchVaults: !!fetchVaults }),
      progress: cancel => call('onepassword:progress', { cancel: cancel === true }),
      transfer: vaultId => call('onepassword:transfer', vaultId ? { vaultId } : {}),
      clearTransferred: () => call('onepassword:clear-transferred', {}),
      exportCsv: () => call('onepassword:export-csv', {})
    },
    // 69: password health; results name a login's site and username only, never a password
    passwords: {
      health: () => call('passwords:health', {}),
      check: () => call('passwords:check', {}),
      dismiss: id => call('passwords:dismiss', { id: str(id) }),
      change: id => call('passwords:change', { id: str(id) }),
      weekly: enabled => call('passwords:weekly', { enabled: enabled === true })
    },
    // Addresses and cards (42): a card comes back as its last 4 digits and expiry only; a number goes in, never out
    wallet: {
      list: () => call('wallet:list', {}),
      saveAddress: address => call('wallet:save-address', { address: plain(address) }),
      saveCard: card => call('wallet:save-card', { card: plain(card) }),
      delete: id => call('wallet:delete', { id })
    },
    storage: { sizes: () => call('storage:sizes', {}) }, // §209
    mcp: {
      list: () => call('mcp:list', {}),
      removeFolder: (id, removeFolder) => call('mcp:set', { id, removeFolder }), revoke: id => call('mcp:revoke', { id }), set: (id, isolated) => call('mcp:set', { id, isolated }) // §204
    },
    import: { open: () => call('import:open', {}) },
    // The page asks "are you sure?" first and only then passes confirmed: true.
    privacy: { clear: opts => call('privacy:clear', plain(opts)) },
    labWorkspaces: { list: () => call('lab-workspaces:list', {}), remove: name => call('lab-workspaces:delete', { name, confirmed: true }) }
  };
  const EVENTS = page === 'import' ? ['import:update', 'profiles:update']
    : ['looks:update', 'settings:section', 'routines:update', 'settings:changed', 'usage:update', 'key:expiring', 'key:rejected', 'keys:update', 'mcp:update', 'profiles:update', 'sources:update', 'startpage:update', 'themes:update', 'plugins:update', 'dashboards:update', 'extensions:update', 'accounts:update', 'updates:ready', 'updates:changed', 'backup:changed', 'onepassword:copy-progress'];
  api.on = (event, cb) => {
    if (!EVENTS.includes(event)) throw new Error('epochInternal.on: unknown event ' + event);
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  };
  contextBridge.exposeInMainWorld('epochInternal', api);
}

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

if (page === 'settings') contextBridge.exposeInMainWorld('epochExternalApps', {
  list: () => ipcRenderer.invoke('external-apps:list', {}),
  remove: (origin, scheme) => ipcRenderer.invoke('external-apps:remove', { origin, scheme })
});
