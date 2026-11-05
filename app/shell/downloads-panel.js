// Downloads live beside the spend meter; the bar consent card remains unchanged.
'use strict';
(async () => {
  if (new URLSearchParams(location.search).has('rail')) return;
  const button = document.getElementById('dl'); if (!button) return;
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'downloads-panel.css'; document.head.append(css);
  for (const src of ['../pages/downloads-format.js', '../pages/downloads-rows.js']) await new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = reject; document.head.append(s);
  });
  const make = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls || ''; if (text) n.textContent = text; return n; };
  button.className = 'icon downloads-button'; button.type = 'button'; button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-controls', 'downloadsPanel'); button.setAttribute('aria-expanded', 'false');
  const ring = make('span', 'downloads-ring'), mark = make('span', 'downloads-glyph'), count = make('span', 'downloads-count'); count.hidden = true; button.replaceChildren(ring, mark, count);
  const panel = make('section', 'downloads-panel dot-floating'); panel.id = 'downloadsPanel'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Downloads');
  const head = make('header', 'dot-card-header'), title = make('strong', '', 'Downloads');
  head.append(title); const rows = make('ol', 'downloads-rows'), empty = make('p', 'download-empty', 'No downloads yet'), status = make('p', 'download-message'); status.setAttribute('role', 'status');
  const foot = make('footer'); panel.append(head, rows, empty, status, foot); document.body.append(panel);
  let items = [], turn = 0, fixture = false, animationTimer, entering = false;
  const unseen = new Set();
  let initialized = false, recentUntil = 0, recentTimer;
  const report = text => { status.textContent = text; };
  function replaceItems(next, baseline = false) {
    const previous = new Map(items.map(d => [d.id, d]));
    for (const d of next) {
      const old = previous.get(d.id);
      const activity = !old || old.state !== d.state || old.received !== d.received || old.total !== d.total;
      // Restored history is quiet; live transfers and events arriving in this window need acknowledgement.
      if (baseline ? DotDownloadsFormat.running(d) || !panel.hidden : activity) {
        if (panel.hidden && (!old || old.state !== d.state && !DotDownloadsFormat.running(d))) unseen.add(d.id);
        recentUntil = Date.now() + 30000;
      }
    }
    items = next; initialized = true;
    const ids = new Set(items.map(d => d.id));
    for (const id of unseen) if (!ids.has(id)) unseen.delete(id);
    if (!panel.hidden) unseen.clear();
    if (!items.length) recentUntil = 0;
  }
  function paintButton(now = Date.now()) {
    clearTimeout(recentTimer);
    if (now >= recentUntil) recentUntil = 0;
    button.dataset.downloadState = unseen.size ? 'attention' : recentUntil ? 'recent' : 'rest';
    if (!unseen.size && recentUntil) recentTimer = setTimeout(paintButton, recentUntil - now);
  }
  function paint(now = Date.now()) {
    paintButton(now);
    const live = items.filter(DotDownloadsFormat.running), total = live.reduce((n, d) => n + Math.max(d.total, d.received), 0), received = live.reduce((n, d) => n + d.received, 0);
    button.hidden = !items.length && panel.hidden; button.classList.toggle('downloading', !!live.length); count.hidden = live.length < 2; count.textContent = live.length;
    const pct = total ? Math.min(100, Math.floor(received / total * 100)) : 0;
    ring.style.setProperty('--download-progress', pct + '%'); ring.hidden = !live.length; ring.setAttribute('role', 'progressbar'); ring.setAttribute('aria-label', 'Total download progress'); ring.setAttribute('aria-valuemin', '0'); ring.setAttribute('aria-valuemax', '100'); ring.setAttribute('aria-valuenow', pct);
    const label = 'Downloads' + (live.length ? ' · ' + live.length + ' active · ' + pct + '%' : ' · ' + items.length + ' recent'); button.title = label + '  ' + (window.DotShortcuts?.label('/downloads', window.dotWave2?.shortcuts() || {}, dot.platform) || '⌘⇧J'); button.setAttribute('aria-label', label);
    if (!panel.hidden) { DotDownloadsRows.render(rows, items.slice(0, 30), dot.downloads, report); empty.hidden = !!items.length; if (entering && items.length) { entering = false; [...rows.children].slice(0, 8).forEach((row, i) => { row.classList.add('download-enter'); row.style.setProperty('--download-delay', i); }); } }
  }
  async function refresh() {
    if (fixture) return; const ticket = ++turn, r = await call(dot.downloads.list()); if (ticket !== turn || !r.ok) return;
    dotPanelPresets.addMasks(r.symbols); mark.innerHTML = dotPanelPresets.symbol('downloads', 'currentColor'); replaceItems(r.items, !initialized); paint();
  }
  function anchor() {
    const b = (button.hidden ? document.getElementById('spend') : button).getBoundingClientRect(), bar = document.querySelector('.bar').getBoundingClientRect(), bottom = document.documentElement.classList.contains('bar-bottom');
    panel.style.right = Math.max(8, innerWidth - b.right) + 'px'; panel.style.top = bottom ? 'auto' : Math.max(b.bottom, bar.bottom) + 8 + 'px'; panel.style.bottom = bottom ? innerHeight - Math.min(b.top, bar.top) + 8 + 'px' : 'auto';
    panel.style.transformOrigin = bottom ? 'right bottom' : 'right top';
  }
  function hide(focus = false) { panel.hidden = true; button.setAttribute('aria-expanded', 'false'); paint(); syncOverlay(); if (focus) button.focus(); }
  async function show() {
    closeMenu(); closeList(); closeSuggest(); closeProfileMenu(); closeStartPanel(); closeShield(); closeTabSearch(); closeCommands();
    entering = true; panel.hidden = false; unseen.clear(); recentUntil = items.length ? Date.now() + 30000 : 0;
    status.textContent = ''; button.setAttribute('aria-expanded', 'true'); paint(); anchor(); syncOverlay(); await refresh();
    if (!panel.hidden) (rows.querySelector('.download-row') || foot.querySelector('button')).focus();
  }
  button.onclick = () => panel.hidden ? show() : hide(true);
  for (const [label, method] of [['Open Downloads folder', 'folder'], ['Show all', 'showAll']]) {
    const b = make('button', '', label); b.type = 'button'; b.dataset.action = method; b.onclick = async () => { const r = await dot.downloads[method](); if (!r.ok) report(r.message || 'Action unavailable'); if (method === 'showAll' && r.ok) hide(); }; foot.append(b);
  }
  DotDownloadsRows.keys(rows);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); e.stopImmediatePropagation(); hide(true); } }, true);
  document.addEventListener('pointerdown', e => { if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) hide(true); });
  addEventListener('resize', anchor);
  dot.on('ui:focus', d => { if (d.target === 'downloads') show(); });
  dot.on('downloads:changed', refresh);
  dot.on('shortcuts:update', () => paint());
  dot.on('downloads:update', d => {
    const old = items.find(x => x.id === d.id);
    if (d.state === 'completed' && old?.state !== 'completed') {
      echo('✓ saved “' + String(d.filename || 'download') + '”', 3200); button.classList.remove('download-finished'); void button.offsetWidth; button.classList.add('download-finished'); clearTimeout(animationTimer); animationTimer = setTimeout(() => button.classList.remove('download-finished'), motionDuration('--t-slow')); }
    if (d.state === 'interrupted' && old?.state !== 'interrupted') echo('Download failed · ' + String(d.error || 'interrupted'), 4000);
    replaceItems([d, ...items.filter(x => x.id !== d.id)].sort((a, b) => b.id - a.id)); paint();
  });
  window.dotDownloadsPanel = { show, hide, refresh, fixture: async (data, now = Date.now()) => {
    const r = await dot.downloads.list(); if (!r.isTest) return; fixture = !!data; turn++;
    if (data) { dotPanelPresets.addMasks(r.symbols); mark.innerHTML = dotPanelPresets.symbol('downloads', 'currentColor'); replaceItems(data); paint(now); }
    else { unseen.clear(); recentUntil = 0; initialized = false; items = []; await refresh(); }
  } };
  await refresh();
})();
