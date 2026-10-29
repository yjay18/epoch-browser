// Shared grouping for the owner's compact command menu. Unknown sources retain their own category.
'use strict';
(function (root) {
  const categories = [
    ['Navigation', /^\/(?:home|back|forward|reload|go|search|new)(?:\s|$)/],
    ['Tabs', /^\/(?:tabs|close|pin|unpin|mute|unmute|duplicate|group|ungroup|move|split|pip|incognito)(?:\s|$)/],
    ['Spaces', /^\/(?:space|work|personal|studio)(?:\s|$)/],
    ['AI', /^\/(?:ask|do|chat|model|key|lab|files|ghosts|pause|see|teach|run|memory)(?:\s|$)/],
    ['Dashboards', /^\/(?:dash|widget|watch|undo dashboard)(?:\s|$)/],
    ['Reading', /^\/(?:reader|translate|tldr|bookmarks|history|print|pdf|downloads|resume)(?:\s|$)/],
    ['Sidebar', /^\/sidebar(?:\s|$)/],
    ['Settings', /^\/(?:settings|start|usage|block|look|plugins|extensions|import)(?:\s|$)/]
  ];
  function category(row) {
    if (row.category) return row.category;
    if (row.source && row.source !== 'dot') return row.source === 'start-page' ? 'Start page' : 'Plugins';
    return categories.find(([, re]) => re.test(row.c))?.[0] || 'Other';
  }
  function groups(rows, filter = '') {
    const q = filter.trim().toLowerCase(), out = new Map();
    for (const row of rows) {
      if (q && !(row.c + ' ' + row.d + ' ' + category(row)).toLowerCase().includes(q)) continue;
      const name = category(row); if (!out.has(name)) out.set(name, []); out.get(name).push(row);
    }
    return [...out].map(([name, rows]) => ({ name, rows }));
  }
  const api = { category, groups };
  if (typeof module !== 'undefined') module.exports = api; else root.DotCommandMenu = api;
})(typeof window === 'undefined' ? globalThis : window);
