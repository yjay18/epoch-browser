// Downloads live beside the spend meter; the bar consent card remains unchanged.
'use strict';
(async () => {
  if (isRail && !sideTabs()) return; // §451: with side tabs the rail has the button, the bar's view its panel
  const button = document.getElementById('dl'); if (!button) return;
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'downloads-panel.css'; document.head.append(css);
  for (const src of ['../downloads-attention.js', '../pages/downloads-format.js', '../pages/downloads-rows.js']) await new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = reject; document.head.append(s);
  });
  const make = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls || ''; if (text) n.textContent = text; return n; };
  button.className = 'icon downloads-button'; button.type = 'button'; button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-controls', 'downloadsPanel'); button.setAttribute('aria-expanded', 'false');
  const ring = make('span', 'downloads-ring'), mark = make('span', 'downloads-glyph'), count = make('span', 'downloads-count'); count.hidden = true; button.replaceChildren(ring, mark, count);
  const panel = make('section', 'downloads-panel epoch-floating'); panel.id = 'downloadsPanel'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Downloads');
  const head = make('header', 'epoch-card-header'), title = make('strong', '', 'Downloads');
  head.append(title); const rows = make('ol', 'downloads-rows'), empty = make('p', 'download-empty', 'No downloads yet'), status = make('p', 'download-message'); status.setAttribute('role', 'status');
  const foot = make('footer'); panel.append(head, rows, empty, status, foot); document.body.append(panel);
  const tracker = EpochDownloadsRows.listTracker();
  let items = [], fixture = false, animationTimer, entering = false;
  let attention = { unseen: [], recentUntil: 0, revision: -1 }, fixtureState, recentTimer;
  const report = text => { status.textContent = text; };
  function setAttention(next) {
    if (!next || next.revision < attention.revision) return;
    attention = next; paintButton();
    if (!panel.hidden && attention.unseen.length) acknowledge();
  }
  async function acknowledge() {
    if (fixture) { fixtureState.acknowledge(items.length > 0); return; }
    const r = await epoch.downloads.acknowledge();
    if (!fixture && r.ok) setAttention(r.attention);
  }
  function paintButton(now = Date.now()) {
    clearTimeout(recentTimer);
    if (now >= attention.recentUntil) attention.recentUntil = 0;
    button.dataset.downloadState = attention.unseen.length ? 'attention' : attention.recentUntil ? 'recent' : 'rest';
    if (!attention.unseen.length && attention.recentUntil) recentTimer = setTimeout(paintButton, attention.recentUntil - now);
  }
  function paint(now = Date.now()) {
    paintButton(now);
    const live = items.filter(EpochDownloadsFormat.running), total = live.reduce((n, d) => n + Math.max(d.total, d.received), 0), received = live.reduce((n, d) => n + d.received, 0);
    button.hidden = !items.length && panel.hidden; button.classList.toggle('downloading', !!live.length); count.hidden = live.length < 2; count.textContent = live.length;
    const unknown = live.some(d => !(d.total > 0));
    const pct = total ? Math.min(100, Math.floor(received / total * 100)) : 0;
    ring.style.setProperty('--download-progress', (unknown ? 26 : pct) + '%'); ring.hidden = !live.length;
    ring.classList.toggle('unknown', unknown && live.some(d => d.state === 'progressing'));
    ring.setAttribute('role', 'progressbar'); ring.setAttribute('aria-label', 'Total download progress');
    ring.setAttribute('aria-valuemin', '0'); ring.setAttribute('aria-valuemax', '100');
    if (unknown) ring.removeAttribute('aria-valuenow'); else ring.setAttribute('aria-valuenow', pct);
    const amount = unknown ? EpochDownloadsFormat.size(received) : pct + '%';
    const label = 'Downloads' + (live.length ? ' · ' + live.length + ' active · ' + amount : ' · ' + items.length + ' recent');
    button.title = label + '  ' + (window.EpochShortcuts?.label('/downloads', window.epochWave2?.shortcuts() || {}, epoch.platform) || '⌘⇧J');
    button.setAttribute('aria-label', label);
    if (!panel.hidden) { EpochDownloadsRows.render(rows, items.slice(0, 30), epoch.downloads, report); empty.hidden = !!items.length; if (entering && items.length) { entering = false; [...rows.children].slice(0, 8).forEach((row, i) => { row.classList.add('download-enter'); row.style.setProperty('--download-delay', i); }); } }
  }
  async function refresh() {
    if (fixture) return; const r = await tracker.read(() => call(epoch.downloads.list())); if (!r) return;
    epochPanelPresets.addMasks(r.symbols); mark.innerHTML = epochPanelPresets.symbol('downloads', 'currentColor'); items = r.items; setAttention(r.attention); paint();
  }
  function anchor() {
    if (sideTabs()) return panel.removeAttribute('style'); // beside the rail (downloads-panel.css)
    const b = (button.hidden ? document.getElementById('spend') : button).getBoundingClientRect(), bar = document.querySelector('.bar').getBoundingClientRect(), bottom = document.documentElement.classList.contains('bar-bottom');
    panel.style.right = Math.max(8, innerWidth - b.right) + 'px'; panel.style.top = bottom ? 'auto' : Math.max(b.bottom, bar.bottom) + 8 + 'px'; panel.style.bottom = bottom ? innerHeight - Math.min(b.top, bar.top) + 8 + 'px' : 'auto';
    panel.style.transformOrigin = bottom ? 'right bottom' : 'right top';
  }
  function hide(focus = false) { panel.hidden = true; button.setAttribute('aria-expanded', 'false'); paint(); syncOverlay(); if (focus) button.focus(); }
  async function show() {
    closeMenu(); closeList(); closeSuggest(); closeProfileMenu(); closeStartPanel(); closeShield(); closeTabSearch(); closeCommands();
    entering = true; panel.hidden = false;
    status.textContent = ''; button.setAttribute('aria-expanded', 'true'); paint(); anchor(); syncOverlay(); await acknowledge(); await refresh();
    if (!panel.hidden) (rows.querySelector('.download-row') || foot.querySelector('button')).focus();
  }
  button.onclick = () => panel.hidden ? show() : hide(true);
  for (const [label, method] of [['Open Downloads folder', 'folder'], ['Show all', 'showAll']]) {
    const b = make('button', '', label); b.type = 'button'; b.dataset.action = method; b.onclick = async () => { const r = await epoch.downloads[method](); if (!r.ok) report(r.message || 'Action unavailable'); if (method === 'showAll' && r.ok) hide(); }; foot.append(b);
  }
  EpochDownloadsRows.keys(rows);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); e.stopImmediatePropagation(); hide(true); } }, true);
  document.addEventListener('pointerdown', e => { if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) hide(true); });
  addEventListener('resize', anchor);
  if (!isRail) epoch.on('ui:focus', d => { if (d.target === 'downloads') show(); });
  epoch.on('downloads:changed', refresh);
  epoch.on('downloads:attention', state => { if (!fixture) setAttention(state); });
  epoch.on('shortcuts:update', () => paint());
  const say = isRail ? () => {} : echo; // the bar's view says it, once
  epoch.on('downloads:update', d => {
    if (fixture) return;
    tracker.update(d);
    const old = items.find(x => x.id === d.id);
    if (d.state === 'completed' && old?.state !== 'completed') {
      say('✓ saved “' + String(d.filename || 'download') + '”', 3200); button.classList.remove('download-finished'); void button.offsetWidth; button.classList.add('download-finished'); clearTimeout(animationTimer); animationTimer = setTimeout(() => button.classList.remove('download-finished'), motionDuration('--t-slow')); }
    if (d.state === 'interrupted' && old?.state !== 'interrupted') say('Download failed · ' + String(d.error || 'interrupted'), 4000);
    items = [d, ...items.filter(x => x.id !== d.id)].sort((a, b) => b.id - a.id); paint();
  });
  window.epochDownloadsPanel = { show, hide, refresh, fixture: async (data, now = Date.now()) => {
    const r = await epoch.downloads.list(); if (!r.isTest) return; fixture = !!data; tracker.cancel();
    if (data) {
      if (!fixtureState) {
        attention = { unseen: [], recentUntil: 0, revision: -1 };
        fixtureState = window.EpochDownloadsAttention.create(setAttention);
        fixtureState.replace([]);
      }
      epochPanelPresets.addMasks(r.symbols); mark.innerHTML = epochPanelPresets.symbol('downloads', 'currentColor');
      items = data; fixtureState.replace(data); paint(now);
    } else { fixtureState = null; attention = { unseen: [], recentUntil: 0, revision: -1 }; items = []; await refresh(); }
  } };
  await refresh();
})();
