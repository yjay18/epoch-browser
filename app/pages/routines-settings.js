// The owner reviews the exact draft, tests it in watched ghosts, then saves that version.
'use strict';
(async () => {
  const api = window.epochInternal, $ = id => document.getElementById(id), editor = $('routineEditor');
  let current, prefs, availability;
  const node = (tag, text) => { const e = document.createElement(tag); if (text) e.textContent = text; return e; };
  const button = (text, fn) => { const b = node('button', text); b.type = 'button'; b.className = 'btn quiet'; b.onclick = fn; return b; };
  const message = r => { $('routineStatus').textContent = r.message || r.error || ''; };
  const lines = id => $(id).value.split('\n').map(x => x.trim()).filter(Boolean);
  const dirty = () => { $('routineSave').disabled = true; };
  function parameter(p = { name: '', default: '' }) {
    const row = node('div'); row.className = 'routine-parameter';
    for (const [k, label] of [['name', 'Parameter name'], ['default', 'Default value']]) { const input = node('input'); input.className = 'field'; input.value = p[k]; input.placeholder = label; input.setAttribute('aria-label', label); input.dataset.key = k; row.append(input); }
    row.append(button('Remove', () => { row.remove(); dirty(); })); $('routineParameters').append(row);
  }
  const trigger = t => window.EpochRoutineEditor.trigger($('routineTriggers'), prefs.zone, dirty, t);
  function value() {
    return { name: $('routineName').value, goal: $('routineGoal').value, steps: lines('routineSteps'), sites: lines('routineSites'), checks: lines('routineChecks'),
      parameters: [...$('routineParameters').children].map(row => Object.fromEntries([...row.querySelectorAll('input')].map(i => [i.dataset.key, i.value]))),
      triggers: window.EpochRoutineEditor.triggers(editor), runMode: window.EpochRoutineEditor.runMode(),
      budgets: window.EpochRoutineEditor.caps(editor), paused: $('routinePaused').checked };
  }
  function edit(r = {}, meta = r) {
    current = meta.id ? meta : null; editor.hidden = false; $('routineHeading').textContent = r.id ? r.name + ' · Version ' + r.version : 'Draft schedule';
    for (const [id, v] of [['Name', r.name || ''], ['Goal', r.goal || ''], ['Steps', (r.steps || []).join('\n')], ['Sites', (r.sites || []).join('\n')], ['Checks', (r.checks || []).join('\n')], ['MaxSteps', r.budgets?.steps ?? ''], ['MaxMinutes', r.budgets?.minutes ?? ''], ['MaxSpend', r.budgets?.spend ?? ''], ['DailySpend', r.budgets?.daily ?? '']]) $('routine' + id).value = v;
    window.EpochRoutineEditor.setRunMode(r, availability);
    $('routinePaused').checked = r.paused === true; $('routineParameters').replaceChildren(); (r.parameters || []).forEach(parameter);
    $('routineTriggers').replaceChildren(); (r.triggers || []).forEach(trigger);
    $('routineHistory').replaceChildren(...(meta.history || []).slice().reverse().map(h => { const li = node('li'); li.append(button('Version ' + h.version + ' · ' + new Date(h.at).toLocaleString(), () => edit(h.value, meta))); return li; }));
    dirty();
  }
  async function load() {
    const r = await api.routines.list(); if (!r.ok) return message(r);
    availability = r.availability;
    $('routineList').replaceChildren(...r.routines.map(r => {
      const li = node('li'); li.append(node('strong', r.name), node('p', (r.triggerText || 'Manual') + ' · ' + (r.paused ? 'Paused' : window.EpochRoutineEditor.delivery(r))));
      const actions = node('div'); actions.className = 'actions';
      actions.append(button('View and edit', () => edit(r)), button('Delete', async e => { if (session.busy()) return; const b = e.target; if (b.dataset.confirm !== r.id) { b.dataset.confirm = r.id; b.textContent = 'Delete schedule?'; return; } const answer = await api.routines.remove(r.id); if (answer.ok) { if (current?.id === r.id) editor.hidden = true; load(); } else message(answer); })); li.append(actions); return li;
    }));
  }
  $('scheduleRuns').onclick = () => api.routines.runs();
  $('routineNew').onclick = () => edit(); $('routineAddParameter').onclick = () => { parameter(); dirty(); }; $('routineAddTrigger').onclick = () => { trigger(); dirty(); };
  editor.addEventListener('input', dirty); editor.addEventListener('change', dirty);
  $('routineDiscard').onclick = async () => { if (session.busy()) return; await api.teach.discard(); editor.hidden = true; current = null; $('routineStatus').textContent = ''; };
  const session = window.EpochRoutineEditor.session({ root: editor, api: api.routines, value, current: () => current, status: $('routineStatus'), saved: async () => {
    editor.hidden = true; current = null; $('routineStatus').textContent = 'Schedule saved'; await load();
  } });
  const settings = await api.settings.get(); if (!settings.ok) return;
  prefs = settings.settings.schedules; $('routineZone').value = prefs.zone; $('routinePauseAll').checked = prefs.paused;
  async function preferences() { const r = await api.settings.set('schedules', { paused: $('routinePauseAll').checked, zone: $('routineZone').value }); if (r.ok) prefs = r.value; else message(r); }
  $('routineZone').onchange = $('routinePauseAll').onchange = preferences;
  api.on('routines:update', async () => { await load(); if (!session.busy() && editor.hidden) { const d = await api.teach.state(); if (d.draft) edit(d.draft); } });
  api.on('settings:changed', r => { if (r.key === 'schedules') { prefs = r.value; $('routinePauseAll').checked = prefs.paused; if (document.activeElement !== $('routineZone')) $('routineZone').value = prefs.zone; } });
  await load(); const draft = await api.teach.state(); if (draft.draft) edit(draft.draft); else if (draft.message) message(draft);
})();
