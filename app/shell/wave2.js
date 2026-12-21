// These pages are painted by the shell. Their backing tabs have no preload, page adapter or IPC.
'use strict';
(() => {
  const surface = new URLSearchParams(location.search).get('surface');
  if (surface === 'performance') {
    const b = el('button', 'btn', 'Task manager'); b.id = 'performanceTasks'; b.onclick = () => call(epoch.taskManager.open()); $('#performanceMessage').before(b); return;
  }
  if (surface || isRail || isSplit) return;
  const css = el('link'); css.rel = 'stylesheet'; css.href = 'wave2.css'; document.head.append(css);
  const page = el('main', 'wave2-page'); page.id = 'wave2Page'; page.hidden = true; page.tabIndex = -1; document.body.append(page);
  const cheat = el('section', 'wave2-cheat'); cheat.id = 'shortcutSheet'; cheat.hidden = true; cheat.setAttribute('role', 'dialog'); cheat.setAttribute('aria-modal', 'true'); cheat.setAttribute('aria-label', 'Keyboard shortcuts');
  const cheatHead = el('header'), filter = el('input', 'field'), cheatRows = el('div', 'cheat-rows');
  filter.id = 'shortcutSearch'; filter.type = 'search'; filter.placeholder = 'Search shortcuts'; filter.setAttribute('aria-label', 'Search shortcuts');
  const button = (text, fn, cls = 'btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
  const close = button('×', () => closeCheat(), 'close-button'); close.setAttribute('aria-label', 'Close'); close.title = 'Close (Esc)';
  cheatHead.append(el('h1', '', 'Keyboard shortcuts'), close); cheat.append(cheatHead, filter, cheatRows); document.body.append(cheat);
  let bindings = {}, siteKeywords = window.EpochKeywords.BUILTINS, route = '', request = 0, taskTimer = null, taskRows = [], sort = 'memory', ascending = false, priorFocus;
  const views = new Map(); let currentView = null, scrollTimer;
  const message = (r, fallback) => r.message || (r.error === 'incognito' ? 'Unavailable in private windows' : fallback);
  const saveButton = button('Save to reading list', save), shieldSave = button('Save to reading list', save);
  saveButton.id = 'quickReadingSave'; shieldSave.id = 'shieldReadingSave';
  $('#quickBrowser').append(saveButton, button('Reading list', () => { window.epochPhaseA.closeQuick(); call(epoch.readingList.open()); }));
  $('#siteTools').append(shieldSave);
  function paintCheat() {
    const q = filter.value.trim().toLowerCase(), groups = new Map();
    for (const row of window.EpochShortcuts.rows) {
      if (row.id === '/handsfree' && !window.epochVoiceAvailable?.()) continue;
      if (q && !(row.title + ' ' + row.group + ' ' + window.EpochShortcuts.label(row.id, bindings, epoch.platform)).toLowerCase().includes(q)) continue;
      if (!groups.has(row.group)) groups.set(row.group, []); groups.get(row.group).push(row);
    }
    cheatRows.replaceChildren(...[...groups].map(([name, rows]) => {
      const section = el('section'); section.append(el('h2', '', name));
      for (const row of rows) { const n = el('div', 'cheat-row'); n.append(el('span', '', row.title), el('kbd', '', window.EpochShortcuts.label(row.id, bindings, epoch.platform))); section.append(n); }
      return section;
    }));
    if (!groups.size) cheatRows.append(el('p', 'muted', 'No matching shortcuts'));
  }
  function showCheat() { priorFocus = document.activeElement; closeMenu(); closeSuggest(); cheat.hidden = false; filter.value = ''; paintCheat(); syncOverlay(); filter.focus(); }
  function closeCheat() { if (cheat.hidden) return false; cheat.hidden = true; syncOverlay(); priorFocus?.focus(); return true; }
  filter.oninput = paintCheat;
  cheat.onkeydown = e => {
    if (e.key !== 'Tab') return;
    const nodes = [...cheat.querySelectorAll('button,input')], i = nodes.indexOf(document.activeElement);
    e.preventDefault(); nodes[(i + (e.shiftKey ? nodes.length - 1 : 1)) % nodes.length].focus();
  };
  async function save() {
    const t = active(); if (!t || incog.on || t.internal || t.isHome) return echo(incog.on ? 'Unavailable in private windows' : 'Choose a web page');
    const r = await call(epoch.readingList.save({ tabId: t.id, url: t.url }));
    echo(r.ok ? 'Saved to reading list' : message(r, 'Could not save article')); return r;
  }
  function saveScroll() {
    clearTimeout(scrollTimer);
    if (!currentView?.item || page.hidden) return;
    const scroll = Math.round(page.scrollTop), id = currentView.item.id;
    currentView.scroll = scroll; call(epoch.readingList.update(id, { scroll }));
  }
  page.addEventListener('scroll', () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(saveScroll, 300); }, { passive: true });
  function heading(title) { const h = el('header', 'wave2-heading'); h.append(el('div', 'wave2-mark'), el('h1', '', title)); return h; }
  function status(text) { const p = el('p', 'muted', text); p.setAttribute('role', 'status'); page.append(p); }
  async function readingList() {
    const token = ++request, view = currentView, r = await call(epoch.readingList.list());
    if (token !== request || route !== 'reading-list' || view !== currentView) return;
    page.replaceChildren(heading('Reading list'));
    if (!r.ok) return status(message(r, 'Could not open reading list'));
    const controls = el('nav', 'wave2-controls'); controls.setAttribute('aria-label', 'Reading list filter');
    for (const [id, title] of [['unread', 'Unread'], ['all', 'All']]) {
      const b = button(title, () => { view.filter = id; readingList(); }); b.setAttribute('aria-pressed', String(view.filter === id)); controls.append(b);
    }
    page.append(controls); const rows = el('div', 'reading-rows'); rows.id = 'readingItems';
    for (const row of r.items.filter(x => view.filter === 'all' || !x.read)) {
      const item = el('article', 'reading-row'); item.dataset.id = row.id;
      const open = button(row.title, () => openItem(row.id), 'reading-title');
      const copy = el('div'); copy.append(open, el('p', 'muted', new URL(row.url).hostname + ' · ' + (row.read ? 'Read' : 'Unread')), el('p', 'reading-excerpt', row.excerpt.length >= 180 ? row.excerpt.replace(/\s+\S*$/, '') + '…' : row.excerpt));
      item.append(copy, button(row.read ? 'Mark unread' : 'Mark read', async () => { await call(epoch.readingList.update(row.id, { read: !row.read })); readingList(); }), button('Remove', async () => { const result = await call(epoch.readingList.remove(row.id)); if (result.ok) readingList(); else echo(message(result, 'Could not remove article')); })); rows.append(item);
    }
    page.append(rows); if (!rows.children.length) status(view.filter === 'all' ? 'No saved articles' : 'Nothing unread');
  }
  async function openItem(id) {
    const token = ++request, view = currentView, r = await call(epoch.readingList.get(id));
    if (token !== request || route !== 'reading-list' || view !== currentView) return;
    if (!r.ok) { view.item = null; return readingList(); }
    view.item = r.item; view.scroll = r.item.scroll;
    await call(epoch.readingList.update(id, { read: true }));
    if (token !== request || view !== currentView || route !== 'reading-list') return;
    renderItem(view);
  }
  function renderItem(view) {
    const item = view.item, controls = el('nav', 'wave2-controls');
    controls.append(button('Reading list', () => { saveScroll(); view.item = null; readingList(); }));
    const live = el('a', 'btn', 'Open live page'); live.href = item.url; live.onclick = e => { e.preventDefault(); call(epoch.tabs.new(item.url)); }; controls.append(live, el('span', 'muted', 'Saved offline'));
    const article = el('article', 'saved-article'); article.id = 'savedArticle';
    article.append(el('h1', '', item.title));
    for (const text of item.text.split(/\n\s*\n/)) article.append(el('p', '', text));
    page.replaceChildren(controls, article); page.scrollTop = view.scroll || 0;
  }
  function renderTasks() {
    if (window.EpochMemoryUI) return window.EpochMemoryUI.tasks(page, taskRows, { sort, ascending, sortBy(key) { if (sort === key) ascending = !ascending; else { sort = key; ascending = key === 'title' || key === 'kind'; } renderTasks(); }, async end(id) { const r = await call(epoch.taskManager.end(id)); if (!r.ok) echo(message(r, 'This process is gone')); await refreshTasks(); } });
    const focus = page.querySelector('button:focus')?.dataset.task;
    const table = el('table', 'task-table'), head = el('thead'), tr = el('tr');
    for (const [key, label] of [['title', 'Title'], ['kind', 'Type'], ['memory', 'Memory'], ['cpu', 'CPU %']]) {
      const th = el('th'), b = button(label + (sort === key ? ascending ? ' ↑' : ' ↓' : ''), () => { if (sort === key) ascending = !ascending; else { sort = key; ascending = key === 'title' || key === 'kind'; } renderTasks(); });
      th.setAttribute('aria-sort', sort === key ? ascending ? 'ascending' : 'descending' : 'none'); th.append(b); tr.append(th);
    }
    tr.append(el('th', '', '')); head.append(tr); table.append(head);
    const body = el('tbody');
    const items = [...taskRows].sort((a, b) => {
      const av = a[sort], bv = b[sort]; if (av == null) return bv == null ? 0 : 1; if (bv == null) return -1;
      return (typeof av === 'string' ? av.localeCompare(bv) : av - bv) * (ascending ? 1 : -1) || a.id.localeCompare(b.id);
    });
    for (const row of items) {
      const n = el('tr'); n.dataset.id = row.id;
      for (const text of [row.title, row.kind, row.memory == null ? '—' : row.memory.toFixed(1) + ' MB' + (row.shared ? ' · shared' : ''), row.cpu == null ? '—' : row.cpu.toFixed(1)]) n.append(el('td', '', text));
      const cell = el('td'), end = button('End', async () => { end.disabled = true; const r = await call(epoch.taskManager.end(row.id)); if (!r.ok) echo(message(r, 'This process is gone')); await refreshTasks(); });
      end.dataset.task = row.id; end.disabled = !row.canEnd; end.setAttribute('aria-label', 'End ' + row.title); cell.append(end); n.append(cell); body.append(n);
    }
    table.append(body); page.replaceChildren(heading('Task manager'), table);
    if (focus) [...page.querySelectorAll('button[data-task]')].find(b => b.dataset.task === focus)?.focus();
  }
  async function refreshTasks() {
    const token = ++request, r = await call(epoch.taskManager.list());
    if (token !== request || route !== 'tasks') return;
    if (!r.ok) { page.replaceChildren(heading('Task manager')); return status(message(r, 'Could not read processes')); }
    taskRows = r.items; renderTasks();
  }
  function sync() {
    const t = active(), next = ['reading-list', 'tasks'].includes(t?.internal) ? t.internal : '';
    saveButton.disabled = shieldSave.disabled = incog.on || !t || t.isHome || !!t.internal || !!t.error;
    const key = next ? t.id + ':' + next : '';
    if (key === page.dataset.route) return;
    saveScroll(); ++request; clearInterval(taskTimer); taskTimer = null;
    page.dataset.route = key; route = next; page.hidden = !next;
    if (next) {
      if (!views.has(t.id)) views.set(t.id, { filter: 'unread', item: null, scroll: 0 });
      currentView = views.get(t.id); page.scrollTop = 0;
      if (next === 'tasks') { refreshTasks(); taskTimer = setInterval(refreshTasks, 2000); }
      else if (currentView.item) renderItem(currentView); else readingList();
    } else currentView = null;
    for (const id of views.keys()) if (!tabs.some(t => t.id === id)) views.delete(id);
    syncOverlay();
  }
  window.epochWave2 = { save, cheat: showCheat, closeCheat, overlay: () => !page.hidden || !cheat.hidden, pageOpen: () => !page.hidden, sheetOpen: () => !cheat.hidden, shortcuts: () => bindings, siteSearch: text => window.EpochKeywords.resolve(text, siteKeywords), sync, openItem, refreshTasks, polling: () => !!taskTimer };
  epoch.on('layout:update', d => {
    for (const [key, value] of [['left', d.pageLeft], ['right', d.pageRight]]) if (Number.isInteger(value) && value >= 0) page.style.setProperty('--wave2-' + key, value + 'px');
  });
  epoch.on('tabs:update', sync); epoch.on('tab:active', sync); epoch.on('incognito:update', sync);
  epoch.on('shortcuts:update', ({ value, siteKeywords: keywords }) => { bindings = value; if (keywords) siteKeywords = keywords; if (!cheat.hidden) paintCheat(); });
  epoch.on('ui:focus', d => { if (d.target === 'internal-page' && !page.hidden) page.focus({ preventScroll: true }); if (d.target === 'shortcuts') showCheat(); if (d.target === 'reading-save') save(); });
  call(epoch.shortcuts.get()).then(r => { if (r.ok) { bindings = r.value; siteKeywords = r.siteKeywords; } });
  addEventListener('keydown', e => {
    if (window.epochWelcome?.active() || window.epochFeedback?.active() || e.defaultPrevented || e.isComposing || e.repeat) return;
    const id = window.EpochShortcuts.match(e, bindings, epoch.platform); if (!id) return;
    e.preventDefault(); e.stopImmediatePropagation(); call(epoch.shortcuts.run(id));
  }, true);
  addEventListener('pagehide', () => { saveScroll(); ++request; clearInterval(taskTimer); });
  sync();
})();
