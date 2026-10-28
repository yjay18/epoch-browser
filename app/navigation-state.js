// Persist URLs and titles only: Chromium's serialized page state may contain form values.
'use strict';
const web = s => { try { const u = new URL(s); return typeof s === 'string' && s.length <= 2048 && /^https?:$/.test(u.protocol) && !u.username && !u.password && !require('./history').KEYISH.test(decodeURI(s)); } catch { return false; } };
function clean(h) {
  if (!h || !Array.isArray(h.entries) || !Number.isInteger(h.index) || !h.entries[h.index]) return undefined;
  const original = h.entries.map(e => { const error = typeof e?.url === 'string' && require('./tabs').errorOf(e.url); return error ? { url: error.url, title: e.title } : e; });
  if (!web(original[h.index]?.url)) return undefined;
  const start = Math.max(0, h.index - 49), entries = [], source = original.slice(start, start + 100);
  let index = -1;
  source.forEach((e, i) => { if (web(e?.url)) { if (entries.at(-1)?.url !== e.url) entries.push({ url: e.url, title: String(e.title || '').slice(0, 300) }); if (i + start === h.index) index = entries.length - 1; } });
  return index < 0 ? undefined : { entries, index };
}
function metadata(t) {
  const history = clean(t.history), title = typeof t.title === 'string' ? t.title.slice(0, 300) : '', favicon = typeof t.favicon === 'string' && /^data:image\/(png|x-icon|vnd.microsoft.icon);base64,[a-z0-9+/=]+$/i.test(t.favicon) && t.favicon.length < 16384 ? t.favicon : '';
  return { ...(history ? { history } : {}), ...(title ? { title } : {}), ...(favicon ? { favicon } : {}) };
}
module.exports = { clean, metadata, web };
