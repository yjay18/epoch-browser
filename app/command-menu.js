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
  function groups(rows, filter = '', recent = []) {
    const on = typeof module !== 'undefined' ? require('./settings-store').aiOn() : document.documentElement.dataset.dotAi !== 'off';
    if (!on) rows = rows.filter(row => !row.ai && row.category !== 'AI' && !(typeof module !== 'undefined' ? require('./command-list') : DotCommands).some(c => c.ai && (row.c === c.c || row.c.startsWith(c.c + ' '))));
    const q = filter.trim().toLowerCase(), out = new Map();
    for (const row of rows) {
      if (q && !(row.c + ' ' + row.d + ' ' + category(row)).toLowerCase().includes(q)) continue;
      const name = category(row); if (!out.has(name)) out.set(name, []); out.get(name).push(row);
    }
    const groups = [...out].map(([name, rows]) => ({ name, rows }));
    const recents = recent.map(key => rows.find(row => row.c === key.c && (row.source || 'dot') === key.source)).filter(Boolean);
    if (!q && recents.length) groups.unshift({ name: 'Recent', rows: recents });
    return groups;
  }
  function shortcut(c, platform) {
    const key = { '/new': 'T', '/close': 'W', '/reload': 'R', '/reader': '⇧R', '/sidebar': '⇧S', '/print': 'P' }[c];
    return key ? (platform === 'darwin' ? '⌘' + key : 'Ctrl+' + key.replace('⇧', 'Shift+')) : '';
  }
  const api = { category, groups, shortcut };
  if (typeof module !== 'undefined') module.exports = api; else root.DotCommandMenu = api;
})(typeof window === 'undefined' ? globalThis : window);
