'use strict';
(() => {
  const api = window.epochDownloads, groups = document.getElementById('downloadGroups'), query = document.getElementById('downloadSearch'), status = document.getElementById('downloadsStatus');
  const tracker = EpochDownloadsRows.listTracker();
  let items = [];
  const report = text => { status.textContent = text; };
  const lists = new Map();
  for (const name of ['Today', 'Yesterday', 'Earlier']) {
    const section = document.createElement('section'); section.className = 'download-group';
    const title = document.createElement('h2'); title.textContent = name;
    const list = document.createElement('ol'); list.className = 'downloads-rows'; list.setAttribute('aria-label', name);
    section.append(title, list); groups.append(section); lists.set(name, list);
  }
  EpochDownloadsRows.keys(groups);
  function paint() {
    const text = query.value.trim().toLowerCase(), found = items.filter(d => (d.filename + ' ' + d.host).toLowerCase().includes(text));
    for (const [name, list] of lists) { const rows = found.filter(d => EpochDownloadsFormat.group(d.at) === name); list.parentElement.hidden = !rows.length; EpochDownloadsRows.render(list, rows, api, report); if (rows.length) window.EpochPageMotion?.rows(list); }
    document.getElementById('downloadsEmpty').hidden = !!found.length;
    document.getElementById('downloadsEmpty').textContent = text ? 'No matching downloads' : 'No downloads yet';
  }
  async function refresh() {
    const r = await tracker.read(() => api.list()); if (!r) return;
    epochPanelPresets.addMasks(r.symbols); document.getElementById('downloadsGlyph').innerHTML = epochPanelPresets.symbol('downloads'); items = r.items; paint();
  }
  query.oninput = paint; query.onkeydown = e => { if (e.key === 'Escape') { query.value = ''; paint(); query.blur(); } if (e.key === 'ArrowDown') { e.preventDefault(); groups.querySelector('.download-group:not([hidden]) .download-row')?.focus(); } };
  for (const [id, action] of [['downloadsFolder', 'folder'], ['downloadsClear', 'clear']]) document.getElementById(id).onclick = async () => {
    const r = await api[action]();
    report(r.ok ? '' : r.message || 'Action unavailable');
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); query.focus(); } });
  api.onChanged(progress => {
    if (!progress) return refresh();
    tracker.update(progress);
    const i = items.findIndex(d => d.id === progress.id);
    if (i !== -1) { items[i] = progress; paint(); }
  });
  window.addEventListener('focus', refresh); refresh();
})();
