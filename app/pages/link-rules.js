// Shared by Settings, the bar and main: ordered hostname rules and what counts as an address, with no renderer or Electron authority.
(function (root) {
  'use strict';
  const MAX_URL = 32768; // sign-in, filter and tracking links run to many thousand characters
  const TAIL = '(?::\\d{1,5})?(?:[/?#]\\S*)?$';
  const NUMERIC = new RegExp('^(?:localhost|\\d{1,3}(?:\\.\\d{1,3}){3}|\\[[\\da-f:.]+\\])' + TAIL, 'i');
  const NAMED = new RegExp('^[^\\s/:?#.@]+(?:\\.[^\\s/:?#.@]+)*\\.(?:[\\p{L}\\p{M}]{2,}|xn--[a-z\\d-]+)' + TAIL, 'iu');
  const FILE = /^[^/:?#]*\.(?:[jt]sx?|mjs|css|html?|json|txt|pdf|png|jpe?g|gif|webp|exe|dmg|php|cpp|csv|xml|ya?ml|docx?|xlsx?|pptx?)$/i; // node.js, report.pdf: none of these is a top-level domain
  const PORT = /^(?=[^:]*[a-z])[a-z\d](?:[a-z\d-]*[a-z\d])?:\d{2,5}(?:[/?#]\S*)?$/i;
  const SCHEME = /^(?:[a-z][a-z\d+.-]*:\/\/|(?:javascript|vbscript|data|blob|file|about|chrome|chrome-extension|devtools|view-source|filesystem|wss?|mailto|tel|sms|magnet):(?!\s|$)|[^\s/?#:@]+:[^\s/?#@]+@)/i;
  // Another app's link without // (org.example.app:/callback?code=…), C:\… and a password with a slash in it. The words a
  // search engine reads before a colon are left out: site:medium.com/@name, cache:example.com/a?b=c.
  const SECRET = /^(?!(?:site|url|link|cache|related|info|source|feed|(?:all)?in(?:url|text|title|anchor)):)(?:[a-z][a-z\d+.-]*:(?!\d{1,5}(?:[/?#]|$))(?:[\\/]|\S*[?#]\S*=)\S*$|[^\s/?#:@]+:[^\s@]+@[^\s/@])/i;
  /** What typed text is (§447): 'url', a 'web' name, a 'local' one (plain http), a 'scheme' the bar never opens, or null: words. */
  function typed(s) {
    if (/^https?:\S/i.test(s)) return 'url';
    if (NUMERIC.test(s)) return 'local';
    if (NAMED.test(s)) return FILE.test(s) ? null : 'web';
    if (SCHEME.test(s) || SECRET.test(s)) return 'scheme'; // user:password@host too: a search must not carry it
    return PORT.test(s) ? 'local' : null;  // raspberrypi:8080; site:, define: and std::vector are searches
  }
  function domain(value) {
    if (typeof value !== 'string' || value.length > 253 || !value || /[\s/:?#@*%\\]/.test(value)) return null;
    try {
      const host = new URL('https://' + value).hostname.toLowerCase().replace(/\.$/, '');
      return !/^[0-9.]+$/.test(host) && host.length <= 253 && host.split('.').every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ? host : null;
    } catch { return null; }
  }
  function webUrl(value) {
    if (typeof value !== 'string' || value.length > MAX_URL || /[\u0000-\u0020\u007f]/.test(value)) return null;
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
  const api = { MAX_URL, typed, domain, webUrl, rules, match };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EpochLinkRules = api;
})(typeof window === 'object' ? window : globalThis);
