// Shared grouping for the owner's compact command menu. Unknown sources retain their own category.
'use strict';
(function (root) {
  // The catalog is for discovery. Its labels and keywords never become commands or arguments.
  const sections = {
    Tabs: 'tabs new temporary reopen previous next close pin unpin mute unmute duplicate group ungroup move split incognito collect',
    Page: 'home location back forward go search reload find copy zoom fullscreen print pdf sidebar outline capture tile present eyedropper ruler devtools open send',
    Library: 'history downloads bookmarks bookmark resume recall reading reader translate listen',
    AI: 'ask do rehearse chat tldr model key lab files ghosts pause see teach run memory schedules rewrite summarise restyle describe',
    'Notes & drawing': 'notes draw boards sketch art screenshot',
    'Audio & video': 'pip visualize captions meeting meetings talk read handsfree',
    Spaces: 'space work personal studio',
    Dashboards: 'dash widget watch undo',
    Settings: 'settings start usage block look plugins extensions import tasks',
    Help: 'tour shortcuts feedback'
  };
  const order = Object.keys(sections);
  const section = new Map(Object.entries(sections).flatMap(([name, words]) => words.split(' ').map(word => ['/' + word, name])));
  const places = [
    ['/tabs', 'Find tabs', 'search'], ['/bookmarks', 'Bookmarks', 'star'], ['/history', 'History', 'history'],
    ['/downloads', 'Downloads', 'download'], ['/visualize', 'Visualizer', 'wave'], ['/settings', 'Settings', 'dials'],
    ['/chat', 'Chat', 'chat'], ['/do', 'Run a task', 'play'], ['/ghosts', 'Ghost tabs', 'ghost']
  ];
  const keywords = {
    '/tabs': 'find tabs playing audio muted archived windows switch', '/reopen': 'restore recently closed undo',
    '/incognito': 'private browsing', '/settings': 'preferences options', '/bookmarks': 'saved favorites favourites folders',
    '/visualize': 'visualizer visualiser music lyrics songs effects designs', '/do': 'agent action automate',
    '/rehearse': 'agent preview plan', '/ghosts': 'background agent tasks watch steer take over resume',
    '/chat': 'assistant conversation messages steer', '/tldr': 'summary summarise', '/resume': 'restore windows past sessions interrupted recover crash',
    '/screenshot page': 'screenshots capture', '/tasks': 'memory performance', '/schedules': 'scheduled automation'
  };
  const builtin = row => !row.source || row.source === 'epoch' || row.source === 'dot';
  function quick(rows) {
    const buttons = [];
    for (const [c, label, icon] of places) {
      const row = rows.find(row => builtin(row) && row.c === c);
      if (row) buttons.push({ row, label, icon });
    }
    return buttons;
  }
  function first(rows) {
    const top = quick(rows).map(b => b.row);
    return [...top, ...rows.filter(r => !top.includes(r))];
  }
  function category(row) {
    if (row.category) return row.category;
    if (!builtin(row)) return row.source === 'start-page' ? 'Start page' : 'Plugins';
    if (row.c === '/new doc') return 'Notes & drawing';
    return section.get(row.c.split(' ', 1)[0]) || 'Other';
  }
  const clean = s => s.toLowerCase().replace(/^\/|[-_]/g, ' ').trim().replace(/\s+/g, ' ');
  function rank(row, q, terms) {
    const c = clean(row.c), d = clean(row.d || '');
    if (c === q) return 0;
    if (d === q || c.startsWith(q)) return 1;
    if (c.includes(q) || d.includes(q)) return 2;
    const text = c + ' ' + d + ' ' + clean(category(row)) + ' ' + (builtin(row) && keywords[row.c] || '');
    return terms.every(t => text.includes(t)) ? 3 : -1;
  }
  function groups(rows, filter = '', recent = []) {
    const on = typeof module !== 'undefined' ? require('./settings-store').aiOn() : document.documentElement.dataset.epochAi !== 'off';
    if (!on) rows = rows.filter(row => !row.ai && row.category !== 'AI' && !(typeof module !== 'undefined' ? require('./command-list') : EpochCommands).some(c => c.ai && (row.c === c.c || row.c.startsWith(c.c + ' '))));
    const q = clean(filter.trim()), out = new Map();
    if (q) {
      const terms = q.split(' ');
      rows = rows.map(row => ({ row, score: rank(row, q, terms) })).filter(x => x.score >= 0)
        .sort((a, b) => a.score - b.score || Number(builtin(b.row)) - Number(builtin(a.row))).map(x => x.row);
    }
    for (const row of rows) {
      const name = category(row); if (!out.has(name)) out.set(name, []); out.get(name).push(row);
    }
    const groups = [...out].map(([name, rows]) => ({ name, rows }));
    const position = name => order.includes(name) ? order.indexOf(name) : order.length;
    if (!q) groups.sort((a, b) => position(a.name) - position(b.name));
    const recents = recent.map(key => rows.find(row => row.c === key.c && (row.source || 'epoch') === (key.source === 'dot' ? 'epoch' : key.source))).filter(Boolean);
    if (!q && recents.length) groups.unshift({ name: 'Recent', rows: recents });
    return groups;
  }
  function shortcut(c, platform) {
    const key = { '/new': 'T', '/close': 'W', '/reload': 'R', '/reader': '⇧R', '/sidebar': '⇧S', '/print': 'P' }[c];
    return key ? (platform === 'darwin' ? '⌘' + key : 'Ctrl+' + key.replace('⇧', 'Shift+')) : '';
  }
  // Keep the visualizer's three launch modes together. The full design list remains searchable.
  function catalog(rows, query, recent, running) {
    const choices = running ? rows : rows.filter(r => !builtin(r) || !['/pause', '/see'].includes(r.c));
    const list = groups(choices, query, recent);
    if (!query.trim()) for (const group of list) {
      if (group.name !== 'Recent') group.rows = group.rows.filter(r => !builtin(r) || !r.visualizer || ['/visualize', '/visualize mic', '/visualize pip'].includes(r.c));
    }
    return list.filter(g => g.rows.length);
  }
  const api = { category, groups, shortcut, quick, first, catalog };
  if (typeof module !== 'undefined') module.exports = api; else root.EpochCommandMenu = api;
})(typeof window === 'undefined' ? globalThis : window);
