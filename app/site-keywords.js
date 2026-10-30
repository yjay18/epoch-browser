// Site search is shared by navigation and suggestions; slash commands always win.
'use strict';
(function (root) {
const BUILTINS = Object.freeze([
  ['yt', 'YouTube', 'https://www.youtube.com/results?search_query=%s'],
  ['gh', 'GitHub', 'https://github.com/search?q=%s'],
  ['w', 'Wikipedia', 'https://en.wikipedia.org/w/index.php?search=%s'],
  ['maps', 'Google Maps', 'https://www.google.com/maps/search/%s'],
  ['amz', 'Amazon', 'https://www.amazon.com/s?k=%s'],
  ['r', 'Reddit', 'https://www.reddit.com/search/?q=%s'],
  ['npm', 'npm', 'https://www.npmjs.com/search?q=%s'],
  ['mdn', 'MDN', 'https://developer.mozilla.org/en-US/search?q=%s']
].map(([keyword, name, template]) => ({ keyword, name, template })));
function validate(rows) {
  if (!Array.isArray(rows) || rows.length > 64) throw new Error('Use up to 64 site keywords');
  const used = new Set();
  return rows.map(row => {
    if (!row || typeof row.keyword !== 'string' || typeof row.template !== 'string') throw new Error('Enter a keyword and URL');
    const keyword = row.keyword.trim().toLowerCase(), template = row.template.trim();
    if (!/^[a-z][a-z0-9-]{0,23}$/.test(keyword) || used.has(keyword)) throw new Error('Use a unique keyword');
    used.add(keyword);
    if (template.length > 512 || template.split('%s').length !== 2 || /[\x00-\x20]/.test(template)) throw new Error('Use an HTTPS URL with one %s');
    const u = new URL(template.replace('%s', 'words'));
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname || u.origin !== new URL(template.replace('%s', 'other')).origin) throw new Error('Use an HTTPS URL with %s in its path or query');
    return { keyword, template };
  });
}
function resolve(input, rows) {
  if (typeof input !== 'string' || input.length > 2048 || input.trim().startsWith('/')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(input.trim()) || /^\S+\.[a-z]{2,}[/?:#]/i.test(input.trim())) return null;
  const words = input.trim().split(/\s+/), table = new Map(rows.map(r => [r.keyword, r]));
  let row, at = words.findIndex(w => /^![a-z][a-z0-9-]*$/i.test(w) && table.has(w.slice(1).toLowerCase()));
  if (at >= 0) row = table.get(words.splice(at, 1)[0].slice(1).toLowerCase());
  else if (words.length > 1 && table.has(words[0].toLowerCase())) row = table.get(words.shift().toLowerCase());
  const query = words.join(' ');
  if (!row || !query) return null;
  const url = row.template.replace('%s', () => encodeURIComponent(query));
  const builtin = BUILTINS.find(b => b.keyword === row.keyword && b.template === row.template);
  return { url, query, title: 'Search ' + (builtin?.name || new URL(url).hostname.replace(/^www\./, '')) + ' for ' + query };
}
const api = { BUILTINS, validate, resolve };
if (typeof module !== 'undefined') module.exports = api; else root.DotKeywords = api;
})(typeof window === 'undefined' ? globalThis : window);
