// Shared by Settings and main: ordered hostname rules, with no renderer or Electron authority.
(function (root) {
  'use strict';
  function domain(value) {
    if (typeof value !== 'string' || value.length > 253 || !value || /[\s/:?#@*%\\]/.test(value)) return null;
    try {
      const host = new URL('https://' + value).hostname.toLowerCase().replace(/\.$/, '');
      return !/^[0-9.]+$/.test(host) && host.length <= 253 && host.split('.').every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ? host : null;
    } catch { return null; }
  }
  function webUrl(value) {
    if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value)) return null;
    try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : null; } catch { return null; }
  }
  function rules(value) {
    if (!Array.isArray(value) || value.length > 100) return null;
    const out = [];
    for (const r of value) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
      const host = domain(r.domain), profile = r.profile ?? '', space = r.space ?? '', target = r.target ?? 'tab';
      if (!host || typeof profile !== 'string' || (profile && !/^(default|[a-z0-9]{8})$/.test(profile)) ||
          typeof space !== 'string' || (space && !/^[a-z0-9]{1,16}$/.test(space)) || !['tab', 'peek'].includes(target) || (!profile && !space && target !== 'peek')) return null;
      out.push({ domain: host, profile, space, target });
    }
    return out;
  }
  function match(value, list) {
    const url = webUrl(value);
    if (!url) return null;
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
    return list.find(r => host === r.domain || host.endsWith('.' + r.domain)) || null;
  }
  const api = { domain, webUrl, rules, match };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EpochLinkRules = api;
})(typeof window === 'object' ? window : globalThis);
