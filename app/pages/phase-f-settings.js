'use strict';
(async () => {
  const api = window.epochInternal, $ = id => document.getElementById(id);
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
  // Only a successful write (including a change from another window)
  // replaces the last confirmed value used to restore a failed control.
  const choices = new Map();
  function choice(id, key, field, area, message) {
    const input = $(id), prop = input.type === 'checkbox' ? 'checked' : 'value';
    let confirmed;
    const apply = value => { confirmed = value[field]; input[prop] = confirmed; };
    choices.set(key, { apply, init(value) { if (confirmed === undefined) apply(value); input.disabled = false; } });
    input.disabled = true;
    input.onchange = async () => {
      const focused = document.activeElement === input;
      input.disabled = true;
      const value = prop === 'value' ? Number(input.value) : input.checked;
      const r = await run(area, () => api.settings.set(key, { [field]: value }), message);
      if (r.ok) apply(r.value);
      else input[prop] = confirmed;
      input.disabled = false;
      if (focused && document.activeElement === document.body) input.focus({ preventScroll: true });
    };
  }
  choice('memoryEnabled', 'memory', 'enabled', 'memory', 'Memory updated');
  choice('resumeDays', 'resume', 'days', 'memory', 'Session history updated');
  choice('crashLog', 'recovery', 'log', 'memory', 'Crash log updated');
  choice('updateAuto', 'updates', 'automatic', 'update', 'Updates changed');
  api.on('settings:changed', ({ key, value }) => choices.get(key)?.apply(value));
  const weekly = $('backupWeekly'), secrets = $('backupSecrets'), now = $('backupNow');
  let schedule = null, writing = false, revision = 0, draft = false;
  const date = value => new Date(value).toLocaleString(undefined, { dateStyle:'medium', timeStyle:'short' });
  function backupControls() {
    const starts = weekly.checked && !schedule?.weekly;
    for (const button of [$('backupFolder'), now, weekly, secrets]) button.disabled = writing || !schedule;
    $('backupNext').textContent = starts ? 'Saves password on this device' : !schedule?.weekly ? '' :
      schedule.problem ? 'Needs attention' : !schedule.next || schedule.next <= Date.now() ? 'Due now' : 'Next ' + date(schedule.next);
    now.textContent = starts ? 'Back up & start weekly' : weekly.checked ? 'Back up & update weekly' : 'Back up now';
  }
  async function backupStatus() {
    const rev = ++revision;
    const r = await api.backup.status().catch(() => ({ ok:false }));
    if (rev !== revision) return;
    if (!r.ok) {
      schedule = null;
      $('backupLast').textContent = 'Status unavailable';
      $('backupIssue').textContent = r.message || 'Could not read backup settings';
      $('backupIssue').hidden = false;
      backupControls();
      return;
    }
    if (!draft || !schedule || schedule.weekly !== r.weekly) {
      weekly.checked = r.weekly;
      secrets.checked = r.weekly && r.secrets;
      draft = false;
    }
    schedule = r;
    $('backupPath').textContent = r.folder || 'No folder selected';
    $('backupLast').textContent = r.last ? 'Last saved ' + date(r.last) : 'No backup yet';
    $('backupIssue').textContent = r.detail;
    $('backupIssue').hidden = !r.problem;
    backupControls();
  }
  async function writeBackup(work, text, reset=false) {
    if (writing) return;
    writing = true; revision++;
    backupControls();
    try {
      const r = await work();
      if (reset && r.ok) draft = false;
      if (r.error !== 'cancelled') say('backup',r,text);
    } catch { say('backup',{ok:false}); }
    finally {
      await backupStatus();
      writing = false;
      backupControls();
    }
  }
  backupControls();
  api.on('backup:changed', () => { if (!writing) backupStatus(); });
  weekly.onchange = () => {
    // Starting the schedule needs a successful archive and a saved password.
    // Stopping it takes effect immediately, even without that password.
    if (schedule?.weekly && !weekly.checked) {
      draft = false;
      return writeBackup(() => api.backup.weekly(false), 'Weekly backups off');
    }
    draft = true;
    $('backupStatus').textContent = '';
    backupControls();
  };
  secrets.onchange = () => { draft = true; };
  $('backupFolder').onclick = () => writeBackup(() => api.backup.folder());
  const password = () => { const p = $('backupPassword').value; $('backupPassword').value = ''; return p; };
  now.onclick = () => {
    if (!schedule?.folder) { $('backupStatus').textContent = 'Choose a backup folder'; $('backupFolder').focus(); return; }
    if ($('backupPassword').value.length < 10) { $('backupStatus').textContent = 'Use at least 10 characters'; $('backupPassword').focus(); return; }
    const options = { password:password(), secrets:secrets.checked, weekly:weekly.checked, folder:schedule.folder };
    $('backupStatus').textContent = 'Backing up…';
    return writeBackup(() => api.backup.now(options), options.weekly ? 'Backup saved · weekly backups on' : 'Backup saved', true);
  };
  let preview;
  $('backupPreview').onclick = async () => {
    $('backupRestore').hidden = $('backupChanges').hidden = true; preview = null;
    const p = password(), r = await run('backup', () => api.backup.preview(p));
    if (r.ok) { preview = r.id; $('backupChanges').textContent = r.files.map(f => f.action + ' · ' + f.name).join('\n') + '\nOther files stay. A safety backup is saved before restoring.'; $('backupRestore').hidden = $('backupChanges').hidden = false; }
  };
  $('backupRestore').onclick = async () => { $('backupRestore').disabled = true; await run('backup', () => api.backup.restore(preview), 'Restore ready · restarting'); $('backupRestore').disabled = false; };
  $('exportBookmarks').onclick = () => run('export', () => api.backup.export('bookmarks'), 'Bookmarks exported');
  $('exportHistory').onclick = () => run('export', () => api.backup.export('history'), 'History exported');
  function formatTime(at) {
    try { return new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch { return ''; }
  }
  let historyKey;
  function renderHistory(items) {
    const key = JSON.stringify(items);
    if (historyKey === key) return;
    historyKey = key;
    const list = $('updateHistory');
    list.replaceChildren();
    if (!Array.isArray(items) || !items.length) { list.hidden = true; return; }
    for (const h of items) {
      const li = document.createElement('li');
      const res = document.createElement('span'); res.className = 'uh-result';
      res.textContent = /^ready \d+\.\d+\.\d+$/.test(h.result) ? 'ready ' + window.EpochCopy.versionLabel(h.result.slice(6)) : h.result;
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
  const early = $('updateEarly'), check = $('updateCheck'), move = $('updateMove'), install = $('updateInstall');
  let updateBusy = false, updateRevision = 0;
  async function updates(keepStatus = false) {
    if (updateBusy) return;
    const request = ++updateRevision;
    const r = await api.updates.status().catch(() => null);
    if (request !== updateRevision) return;
    if (!r?.ok) {
      $('aboutChannel').textContent = 'Unavailable';
      $('updatesBody').hidden = false;
      $('updateStatus').textContent = 'Could not load update status';
      check.disabled = false;
      return;
    }
    const feed = r.source === 'feed';
    $('aboutChannel').textContent = feed ? (r.early ? 'Regular and early' : 'Regular') : 'Manual';
    $('updatesBody').hidden = !feed && r.status !== 'move-needed' && !r.history?.length;
    $('updateAutoRow').hidden = $('updateEarlyRow').hidden = !feed;
    early.checked = !!r.early;
    early.disabled = r.status === 'installing';
    check.hidden = !feed || r.status === 'ready' || r.status === 'installing';
    check.disabled = !r.source || r.status === 'checking';
    check.textContent = r.status === 'error' ? 'Check again' : 'Check for updates';
    move.hidden = r.status !== 'move-needed';
    install.hidden = r.status !== 'ready';
    move.disabled = install.disabled = false;
    if (!keepStatus) {
      $('updateStatus').textContent = r.status === 'ready' ? 'Version ' + window.EpochCopy.versionLabel(r.version) + ' is ready · restart when you choose'
        : r.status === 'move-needed' ? 'Move Epoch to Applications to update'
        : r.status === 'not-writable' ? "Epoch can't update itself here"
        : r.status === 'current' ? 'Epoch is up to date'
        : r.status === 'checking' ? 'Checking for updates'
        : r.status === 'error' ? 'Could not update'
        : r.status === 'installing' ? 'Restarting' : '';
    }
    $('updateNotes').textContent = r.notes || '';
    $('updateNotes').hidden = !r.notes;
    renderHistory(r.history);
  }
  async function updateAction(button, work, progress, success) {
    if (updateBusy) return;
    const focused = document.activeElement === button;
    updateBusy = true; ++updateRevision;
    early.disabled = check.disabled = move.disabled = install.disabled = true;
    $('updateStatus').textContent = progress;
    const result = await run('update', work, success);
    updateBusy = false;
    await updates(!result.ok || !!success);
    if (!focused || document.activeElement !== document.body) return;
    const target = [button, install, move, check].find(b => !b.hidden && !b.disabled);
    target?.focus({preventScroll:true});
  }
  early.onchange = () => updateAction(early, () => api.updates.early(early.checked), 'Saving…');
  check.onclick = () => updateAction(check, () => api.updates.check(), 'Checking for updates');
  move.onclick = () => updateAction(move, () => api.updates.move(), 'Moving to Applications', 'Moving to Applications');
  install.onclick = () => updateAction(install, () => api.updates.install(), 'Verifying update', 'Restarting');
  api.on('updates:changed', () => updates());
  const r = await api.settings.get();
  if (r.ok) {
    for (const [key, choice] of choices) choice.init(r.settings[key]);
  }
  await Promise.all([memories(), backupStatus(), updates()]);
})();
