// Preload for internal pages (only pages/settings.html in pass 3). Web tabs never get a preload.
// OWNER: SETTINGS builder. Contract: ARCHITECTURE.md 14.7. Main checks every call's sender too (tabs.isSettingsSender).
const { contextBridge, ipcRenderer } = require('electron');

// Defense in depth: expose nothing unless this document is the settings page itself.
if (location.protocol === 'file:' && /\/pages\/settings\.html$/.test(location.pathname)) {
  const EVENTS = ['settings:changed'];
  const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
  const prov = p => (typeof p === 'string' ? { provider: p } : {});
  const strs = o => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string')); // omitted stays omitted
  contextBridge.exposeInMainWorld('dotInternal', {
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
      setModel: (provider, model, baseUrl) => call('ai:set-model', strs({ provider, model, baseUrl }))
    },
    // The key goes in once and never comes back: results only say whether a key is set.
    keys: {
      status: provider => call('keys:status', prov(provider)),
      set: (key, provider) => call('keys:set', { key: typeof key === 'string' ? key : '', ...prov(provider) }),
      clear: provider => call('keys:clear', prov(provider))
    },
    // The page asks "are you sure?" first and only then passes confirmed: true.
    privacy: { clear: opts => call('privacy:clear', opts && typeof opts === 'object' ? opts : {}) },
    on(event, cb) {
      if (!EVENTS.includes(event)) throw new Error('dotInternal.on: unknown event ' + event);
      const handler = (_e, data) => cb(data);
      ipcRenderer.on(event, handler);
      return () => ipcRenderer.removeListener(event, handler);
    }
  });
}
