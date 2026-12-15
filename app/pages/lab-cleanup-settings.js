// The settings bridge is the only renderer allowed to list or remove workspaces.
'use strict';
(async () => {
  const api = window.epochInternal, $ = id => document.getElementById(id), section = $('s-lab');
  if (!api || !section) return;
  const node = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const button = (text, fn) => { const b = node('button', 'btn quiet small', text); b.type = 'button'; b.onclick = fn; return b; };
  const status = text => { $('labWorkspaceStatus').textContent = text; };
  let generation = 0;
  function row(w) {
    const li = node('li', 'lab-workspace'); li.dataset.workspace = w.name;
    const info = node('div', 'lab-workspace-values');
    info.append(node('strong', '', w.name));
    const values = node('dl');
    const size = w.size === null ? 'Unavailable' : w.size < 1024 ? w.size + ' B' : w.size < 1024 * 1024 ? (w.size / 1024).toFixed(1) + ' KB' : (w.size / (1024 * 1024)).toFixed(1) + ' MB';
    for (const [label, value] of [['Size', size], ['Last used', w.lastUsed === null ? 'Unavailable' : new Date(w.lastUsed).toLocaleString()], ['Used by', w.uses.length ? w.uses.join(', ') : 'None']]) values.append(node('dt', '', label), node('dd', '', value));
    info.append(values); li.append(info);
    if (!w.uses.length) {
      const actions = node('div', 'lab-workspace-actions'), confirm = node('div', 'confirm');
      confirm.hidden = true; confirm.setAttribute('role', 'group'); confirm.setAttribute('aria-label', 'Delete ' + w.name);
      const close = () => { confirm.hidden = true; remove.hidden = false; remove.focus(); };
      const remove = button('Delete', () => { remove.hidden = true; confirm.hidden = false; cancel.focus(); });
      remove.setAttribute('aria-label', 'Delete ' + w.name);
      const cancel = button('Cancel', close), yes = button('Delete now', async () => {
        yes.disabled = true;
        try { const r = await api.labWorkspaces.remove(w.name); if (!r.ok) status(r.message || 'Could not delete workspace'); else status('Deleted ' + w.name); await load(); $('labRetention').focus(); }
        catch { status('Could not delete workspace'); }
        finally { yes.disabled = false; }
      });
      yes.classList.add('danger'); confirm.append(cancel, yes);
      confirm.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
      actions.append(remove, confirm); li.append(actions);
    }
    return li;
  }
  async function load() {
    const run = ++generation;
    try {
      const r = await api.labWorkspaces.list(); if (run !== generation) return;
      if (!r.ok) { status(r.message || 'Could not list workspaces'); return; }
      $('labWorkspaces').replaceChildren(...r.workspaces.map(row));
      window.EpochPageMotion?.rows($('labWorkspaces'));
    } catch { status('Could not list workspaces'); }
  }
  const initial = await api.settings.get();
  if (!initial.ok) return;
  if (initial.profile?.incognito || initial.profile?.id?.startsWith('incognito-')) {
    section.dataset.unavailable = 'true'; $('settingsSearch').dispatchEvent(new Event('input')); return;
  }
  $('labRetention').value = initial.settings.lab.retention;
  $('labRetention').onchange = async e => {
    const r = await api.settings.set('lab', { retention: e.target.value });
    if (!r.ok) { status(r.message || 'Could not save retention'); $('labRetention').value = (await api.settings.get()).settings.lab.retention; }
    await load();
  };
  $('labWorkspaces').addEventListener('keydown', e => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...$('labWorkspaces').querySelectorAll('button')].filter(b => !b.hidden && !b.closest('.confirm[hidden]'));
    const i = buttons.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault(); buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  });
  api.on('settings:changed', ({ key, value }) => { if (key === 'lab') { $('labRetention').value = value.retention; load(); } });
  for (const event of ['dashboards:update', 'routines:update']) api.on(event, load);
  api.on('settings:section', ({ section }) => { if (section === 'lab') load(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  await load();
})();
