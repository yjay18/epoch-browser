'use strict';
(async () => {
  const api = window.dotInternal, $ = id => document.getElementById(id);
  const say = (area, r, text) => { $(area + 'Status').textContent = r.ok ? text || '' : r.message || 'Could not complete'; };
  async function run(area, work, text) { try { const r = await work(); say(area, r, text); return r; } catch { say(area, { ok: false }, ''); return { ok: false }; } }
  async function memories() {
    const r = await api.memory.list(); if (!r.ok) { say('memory', r); return; }
    $('memoryEnabled').checked = r.enabled; $('memoryItems').replaceChildren();
    for (const m of r.items) {
      const li = document.createElement('li'); li.className = 'memory-row';
      const input = document.createElement('input'); input.className = 'field memory-edit'; input.value = m.text; input.maxLength = 240; input.setAttribute('aria-label', 'Memory');
      for (const [text, action] of [['Save', () => api.memory.save(input.value, m.id)], ['Delete', () => api.memory.remove(m.id)]]) {
        const b = document.createElement('button'); b.textContent = text; b.className = 'btn quiet'; b.onclick = async () => { if ((await run('memory', action, 'Memory updated')).ok) memories(); }; li.append(b);
      }
      li.prepend(input); $('memoryItems').append(li);
    }
  }
  $('memoryAdd').onsubmit = async e => { e.preventDefault(); if ((await run('memory', () => api.memory.save($('memoryText').value), 'Saved to memory')).ok) { $('memoryText').value = ''; memories(); } };
  $('memoryEnabled').onchange = () => run('memory', () => api.settings.set('memory', { enabled: $('memoryEnabled').checked }), 'Memory updated');
  $('resumeDays').onchange = () => run('memory', () => api.settings.set('resume', { days: Number($('resumeDays').value) }), 'Session history updated');
  $('crashLog').onchange = () => run('memory', () => api.settings.set('recovery', { log: $('crashLog').checked }), 'Crash log updated');
  async function backupStatus() { const r = await api.backup.status(); if (r.ok) { $('backupPath').textContent = r.folder || 'No folder selected'; $('backupWeekly').checked = r.weekly; } }
  $('backupWeekly').onchange = () => run('backup', () => api.backup.weekly($('backupWeekly').checked), 'Weekly backup updated');
  $('backupFolder').onclick = async () => { await run('backup', () => api.backup.folder()); backupStatus(); };
  const password = () => { const p = $('backupPassword').value; $('backupPassword').value = ''; return p; };
  $('backupNow').onclick = async () => { const p = password(); await run('backup', () => api.backup.now({ password: p, secrets: $('backupSecrets').checked, weekly: $('backupWeekly').checked }), 'Backup saved'); backupStatus(); };
  let preview;
  $('backupPreview').onclick = async () => {
    $('backupRestore').hidden = $('backupChanges').hidden = true; preview = null;
    const p = password(), r = await run('backup', () => api.backup.preview(p));
    if (r.ok) { preview = r.id; $('backupChanges').textContent = r.files.map(f => f.action + ' · ' + f.name).join('\n') + '\nOther files stay. A safety backup is saved before restoring.'; $('backupRestore').hidden = $('backupChanges').hidden = false; }
  };
  $('backupRestore').onclick = async () => { $('backupRestore').disabled = true; await run('backup', () => api.backup.restore(preview), 'Restore ready · restarting'); $('backupRestore').disabled = false; };
  $('exportBookmarks').onclick = () => run('backup', () => api.backup.export('bookmarks'), 'Bookmarks exported');
  $('exportHistory').onclick = () => run('backup', () => api.backup.export('history'), 'History exported');
  $('updateAuto').onchange = () => run('update', () => api.settings.set('updates', { automatic: $('updateAuto').checked }), 'Updates changed');
  $('updateEarly').onchange = async () => { const r = await run('update', () => api.updates.early($('updateEarly').checked), 'Updates changed'); if (r.ok) updates(true); };
  function formatTime(at) {
    try { return new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch { return ''; }
  }
  function renderHistory(items) {
    const list = $('updateHistory');
    list.replaceChildren();
    if (!Array.isArray(items) || !items.length) { list.hidden = true; return; }
    for (const h of items) {
      const li = document.createElement('li');
      const res = document.createElement('span'); res.className = 'uh-result'; res.textContent = h.result;
      li.append(res);
      if (h.channel === 'early') {
        const badge = document.createElement('span'); badge.className = 'badge'; badge.textContent = 'Early';
        li.append(badge);
      }
      const when = document.createElement('span'); when.className = 'uh-time'; when.textContent = formatTime(h.at);
      li.append(when);
      list.append(li);
    }
    list.hidden = false;
  }
  async function updates(keepStatus = false) {
    const r = await api.updates.status();
    if (!r.ok) return;
    $('updateEarlyRow').hidden = r.source !== 'feed';
    $('updateEarly').checked = !!r.early;
    $('updateCheck').disabled = !r.source;
    $('updateMove').hidden = r.status !== 'move-needed';
    $('updateInstall').hidden = r.status !== 'ready';
    if (!keepStatus) {
      $('updateStatus').textContent = r.status === 'ready' ? 'Version ' + r.version + ' is ready · restart when you choose'
        : r.status === 'move-needed' ? 'Move Dot to Applications to update'
        : r.status === 'not-writable' ? "Dot can't update itself here"
        : r.status === 'current' ? 'Dot is up to date'
        : r.status === 'checking' ? 'Checking for updates'
        : r.status === 'error' ? 'Could not update · Check again'
        : r.status === 'installing' ? 'Restarting' : '';
    }
    $('updateNotes').textContent = r.notes || '';
    $('updateNotes').hidden = !r.notes;
    renderHistory(r.history);
  }
  $('updateCheck').onclick = async () => { $('updateCheck').disabled = true; const r = await run('update', () => api.updates.check()); await updates(!r.ok); };
  $('updateMove').onclick = async () => { $('updateMove').disabled = true; const r = await run('update', () => api.updates.move(), 'Moving to Applications'); await updates(!r.ok); if (!r.ok) $('updateMove').disabled = false; };
  $('updateInstall').onclick = () => run('update', () => api.updates.install(), 'Restarting');
  api.on('updates:ready', () => updates());
  const r = await api.settings.get(); if (r.ok) { $('resumeDays').value = r.settings.resume.days; $('crashLog').checked = r.settings.recovery.log; $('updateAuto').checked = r.settings.updates.automatic; }
  await Promise.all([memories(), backupStatus(), updates()]);
  setInterval(updates, 5000);
})();
