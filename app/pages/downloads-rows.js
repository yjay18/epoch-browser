// One row implementation for the bar popover and the full downloads page.
'use strict';
(() => {
  const F = window.EpochDownloadsFormat, make = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls || ''; if (text != null) n.textContent = text; return n; };
  const symbol = id => window.epochPanelPresets.symbol(id);
  // A list may still be waiting for icons when a more recent progress event
  // arrives. Merge only matching ids, and let a later list supersede the read.
  function listTracker() {
    let pending = null;
    return {
      update(d) { pending?.set(d.id, d); },
      cancel() { pending = null; },
      async read(getList) {
        const updates = pending = new Map();
        try {
          const r = await getList();
          if (updates !== pending || !r?.ok) return null;
          return updates.size ? { ...r, items: r.items.map(d => updates.get(d.id) || d) } : r;
        } finally { if (pending === updates) pending = null; }
      }
    };
  }
  const parts = new WeakMap();
  function updateRow(row, d, state, status) {
    const { progress, meta, age } = state;
    if (meta.title !== status) {
      meta.title = status;
      if (age) age.textContent = ' · ' + F.ago(d.endedAt || d.at);
      else meta.textContent = status;
      row.setAttribute('aria-label', d.filename + ' · ' + status);
    }
    if (!progress) return;
    if (d.total > 0) {
      const percent = Math.min(100, d.received / d.total * 100);
      if (state.percent !== percent) progress.value = percent;
      state.percent = percent;
    } else if (state.percent != null) {
      progress.removeAttribute('value');
      state.percent = null;
    }
  }
  function render(box, items, api, report) {
    const old = new Map([...box.children].map(n => [n.dataset.id, n]));
    const focus = box.contains(document.activeElement) ? document.activeElement.closest?.('.download-row') : null;
    const focusId = focus?.dataset.id, action = document.activeElement.dataset.action;
    const nodes = items.map(d => {
      const key = String(d.id), previous = old.get(key), state = parts.get(previous);
      old.delete(key);
      const running = F.running(d), status = F.status(d);
      const signature = JSON.stringify([d.filename, d.state, !!d.missing, !!d.canRetry, d.state !== 'progressing' && !!d.canResume,
        d.host, running ? null : d.total || d.received]);
      if (state && state.signature === signature && d.icon === state.icon) {
        updateRow(previous, d, state, status);
        return previous;
      }
      const row = make('li', 'download-row'); row.dataset.id = key; row.tabIndex = 0;
      row.setAttribute('aria-label', d.filename + ' · ' + status);
      const icon = make('span', 'download-file-icon'); icon.innerHTML = symbol('file');
      if (/^data:image\/png;base64,/.test(d.icon || '')) { const img = make('img'); img.alt = ''; img.src = d.icon; img.onerror = () => { icon.innerHTML = symbol('file'); }; icon.replaceChildren(img); }
      const body = make('div', 'download-body'), title = make('div', 'download-name', F.middle(d.filename)); title.title = d.filename;
      const dot = d.filename.lastIndexOf('.');
      if (dot > 0 && d.filename.length - dot < 18) { const full = F.middle(d.filename), ext = d.filename.slice(dot); title.replaceChildren(make('span', 'download-stem', full.slice(0, -ext.length)), make('span', 'download-ext', ext)); }
      const meta = make('div', 'download-meta', status); meta.title = status;
      const detail = { signature, icon: d.icon, meta };
      if (d.state === 'completed' && !d.missing && d.host) {
        meta.classList.add('download-meta-parts');
        detail.age = make('span', '', ' · ' + F.ago(d.endedAt || d.at));
        meta.replaceChildren(make('span', '', F.size(d.total || d.received) + ' · '), make('span', 'download-host', d.host), detail.age);
      }
      body.append(title, meta);
      parts.set(row, detail);
      if (running) {
        const progress = detail.progress = make('progress');
        progress.max = 100; progress.setAttribute('aria-label', 'Download progress'); body.append(progress);
        updateRow(row, d, detail, status);
      }
      const actions = make('div', 'download-actions');
      const run = async method => { const r = await api[method](d.id); report(r.ok ? '' : r.message || 'Action unavailable'); };
      function button(method, label, glyph) {
        const b = make('button', method === 'remove' ? 'download-remove' : '', glyph ? null : label); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.dataset.action = method;
        if (glyph) b.innerHTML = symbol(glyph); b.onclick = e => { e.stopPropagation(); run(method); }; actions.append(b);
      }
      if (F.running(d)) { if (d.state === 'progressing') button('pause', 'Pause'); else if (d.canResume) button('resume', 'Resume'); button('cancel', 'Cancel'); }
      else { if (d.canResume) button('resume', 'Resume'); if (d.canRetry) button('retry', 'Retry'); if (d.state === 'completed' && !d.missing) button('reveal', 'Show in folder', 'reveal'); button('remove', 'Remove from list', 'remove'); }
      row.append(icon, body, actions);
      row.onclick = e => { if (!e.target.closest('button') && d.state === 'completed') run('open'); };
      row.onkeydown = e => { if (e.target !== row) return; if (e.key === 'Enter' && d.state === 'completed') { e.preventDefault(); run('open'); } if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); if (!F.running(d)) run('remove'); } };
      row.draggable = d.state === 'completed' && !d.missing;
      row.ondragstart = e => { e.preventDefault(); if (row.draggable) run('drag'); };
      previous?.replaceWith(row);
      return row;
    });
    for (const obsolete of old.values()) obsolete.remove();
    nodes.forEach((row, i) => {
      const current = box.children[i];
      if (current !== row) box.insertBefore(row, current || null);
    });
    if (focusId && (!nodes.includes(focus) || !box.contains(document.activeElement))) {
      const row = nodes.find(n => n.dataset.id === focusId) || nodes[0];
      const fallback = box.closest('.downloads-panel')?.querySelector('footer button') || box.closest('#downloadsPage')?.querySelector('input');
      const replacement = action === 'pause' ? 'resume' : action === 'resume' ? 'pause' : '';
      (row?.dataset.id === focusId && action && (row.querySelector('[data-action="' + action + '"]') ||
        replacement && row.querySelector('[data-action="' + replacement + '"]')) || row || fallback)?.focus({ preventScroll: true });
    }
  }
  function keys(box) {
    box.addEventListener('keydown', e => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const rows = [...box.querySelectorAll('.download-row')], i = rows.indexOf(e.target.closest('.download-row'));
      e.preventDefault(); const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length;
      rows[next]?.focus();
    });
  }
  window.EpochDownloadsRows = { render, keys, listTracker };
})();
