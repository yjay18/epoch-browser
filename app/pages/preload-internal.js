// Preload for two internal pages: pages/settings.html and pages/import.html. Web tabs never get a preload.
// OWNER: SETTINGS builder. Contract: ARCHITECTURE.md 14.7 and 16.8. Main checks every call's sender too (tabs.isInternalSender).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Defense in depth: expose nothing unless this document is one of the two pages, and each page only its own calls.
const page = location.protocol === 'file:' && (/\/pages\/(settings|import)\.html$/.exec(location.pathname) || [])[1];
if (page) {
  const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
  const prov = p => (typeof p === 'string' ? { provider: p } : {});
  const strs = o => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string')); // omitted stays omitted
  const plain = o => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  // A dropped File -> its absolute path (webUtils); never a path the page's own text supplied.
  const pathOf = f => { try { return f ? webUtils.getPathForFile(f) : ''; } catch { return ''; } };

  const api = page === 'import' ? {
    // dot://import (IMPORT builder's page): detect browsers, preview, apply ticked items, dropped files.
    import: {
      detect: () => call('import:detect', {}),
      preview: opts => call('import:preview', plain(opts)),
      apply: opts => call('import:apply', plain(opts)),
      files: files => call('import:files', { paths: Array.from(files || []).map(pathOf).filter(Boolean) })
    }
  } : {
    settings: {
      get: () => call('settings:get', {}),
      set: (key, value) => call('settings:set', { key, value }),
      pickDownloadsDir: () => call('settings:pick-downloads-dir', {})
    },
    permissions: {
      list: () => call('permissions:list', {}),
      revoke: (origin, permission) => call('permissions:revoke', { origin, ...(typeof permission === 'string' ? { permission } : {}) })
    },
    ai: {
      models: () => call('ai:models', {}),
      setModel: (provider, model, baseUrl) => call('ai:set-model', strs({ provider, model, baseUrl })),
      providers: () => call('ai:providers', {}),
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
      status: provider => call('keys:status', prov(provider)),
      set: (key, provider) => call('keys:set', { key: typeof key === 'string' ? key : '', ...prov(provider) }),
      clear: provider => call('keys:clear', prov(provider))
    },
    usage: {
      get: () => call('usage:get', {}),
      caps: next => call('usage:caps', next && typeof next === 'object' ? { caps: next } : {}),
      plans: (next, rate) => call('usage:plans', { ...(next && typeof next === 'object' ? { plans: next } : {}), ...(num(rate) !== undefined ? { rate } : {}) })
    },
    // Logins: never a password, except reveal (main asks Touch ID first) whose value goes only to this page.
    vault: {
      list: () => call('vault:list', {}),
      delete: id => call('vault:delete', { id }),
      reveal: id => call('vault:reveal', { id })
    },
    mcp: {
      list: () => call('mcp:list', {}),
      revoke: id => call('mcp:revoke', { id })
    },
    import: { open: () => call('import:open', {}) },
    // The page asks "are you sure?" first and only then passes confirmed: true.
    privacy: { clear: opts => call('privacy:clear', plain(opts)) }
  };
  const EVENTS = page === 'import' ? ['import:update'] : ['settings:changed', 'usage:update', 'key:expiring', 'key:rejected', 'mcp:update'];
  api.on = (event, cb) => {
    if (!EVENTS.includes(event)) throw new Error('dotInternal.on: unknown event ' + event);
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  };
  contextBridge.exposeInMainWorld('dotInternal', api);
}
