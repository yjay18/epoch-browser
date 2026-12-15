// Preview formatting is shared with the reader so duplicates are removed before the five-row limit.
'use strict';
(() => {
  const host = value => { try { return new URL(value).hostname; } catch { return ''; } };
  function distinct(rows) {
    const urls = new Set(), pages = new Set();
    return rows.filter(row => {
      const page = [String(row.title || '').trim().toLowerCase(), host(row.url)].join('\0');
      if (urls.has(row.url) || pages.has(page)) return false;
      urls.add(row.url); pages.add(page); return true;
    });
  }
  function describe(cat, s) {
    const where = host(s.url || s.origin || s.template);
    if (cat === 'cards') return { title: '•••• ' + String(s.last4 || '').replace(/\D/g, '').slice(-4), detail: [s.brand, s.expMonth && s.expYear ? String(s.expMonth).padStart(2, '0') + '/' + s.expYear : ''].filter(Boolean).join(' · ') };
    if (cat === 'extensions') return { title: s.name, detail: 'Source state', badge: s.enabled ? 'On' : 'Off' };
    if (cat === 'searchEngines') return { title: s.keyword, detail: where };
    if (cat === 'logins') return { title: s.username || '(no username)', detail: where };
    return { title: s.title && !/^https?:\/\//i.test(s.title) ? s.title : where, detail: [cat === 'bookmarks' && s.folder, where].filter(Boolean).join(' · ') };
  }
  const api = { host, distinct, describe };
  if (typeof module === 'object') module.exports = api; else window.EpochImportSamples = api;
})();
