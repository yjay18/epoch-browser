// The Settings and welcome key editor share the same clear-before-save path. Keys never come back.
'use strict';
(function (root) {
  async function save(api, provider, input, scope) {
    const key = input.value;
    input.value = '';
    if (!key.trim()) return { ok: false, error: 'bad-input', message: 'Paste a key first' };
    try { return await api.keys.set(key, provider, scope); }
    catch { return { ok: false, error: 'internal', message: 'Could not save the key' }; }
  }
  const model = { save };
  if (typeof module !== 'undefined') module.exports = model;
  else root.EpochProviderKey = model;
})(typeof window === 'undefined' ? globalThis : window);
