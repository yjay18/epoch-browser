// The owner reviews the exact draft, tests it in watched ghosts, then saves that version.
'use strict';
(async () => {
  const api = window.dotInternal, $ = id => document.getElementById(id), editor = $('routineEditor');
  let current, prefs, working = false;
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
  function trigger(t = { kind: 'daily', time: '09:00', zone: prefs.zone }) {
    const row = node('div'); row.className = 'routine-trigger';
    const kind = node('select'); kind.className = 'field'; kind.setAttribute('aria-label', 'Trigger');
    for (const [v, label] of [['daily', 'Daily'], ['weekday', 'Weekdays'], ['weekly', 'Day of the week'], ['hours', 'Every N hours'], ['open', 'When Dot opens'], ['change', 'When this page changes']]) { const o = node('option', label); o.value = v; kind.append(o); }
    kind.value = t.kind; row.append(kind); const fields = node('div'); row.append(fields);
    const add = (key, label, type, value) => { const l = node('label', label), i = node('input'); i.className = 'field'; i.type = type; i.value = value; i.dataset.key = key; i.setAttribute('aria-label', label); if (type === 'number') { i.min = key === 'minutes' ? '5' : key === 'day' ? '0' : '1'; i.max = key === 'minutes' ? '1440' : key === 'day' ? '6' : '168'; } l.append(i); fields.append(l); };
    const draw = () => {
      fields.replaceChildren(); const k = kind.value;
      if (['daily', 'weekday', 'weekly'].includes(k)) { add('time', 'Time', 'time', t.time || '09:00'); add('zone', 'Time zone', 'text', t.zone || prefs.zone); }
      if (k === 'weekly') {
        const l = node('label', 'Day'), select = node('select'); select.dataset.key = 'day'; select.className = 'field'; select.setAttribute('aria-label', 'Day');
        ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].forEach((text, day) => { const o = node('option', text); o.value = day; select.append(o); }); select.value = t.day ?? 1; l.append(select); fields.append(l);
      }
      if (k === 'hours') add('hours', 'Hours', 'number', t.hours || 3);
      if (k === 'change') { add('url', 'Page URL', 'url', t.url || ''); add('selector', 'Element selector', 'text', t.selector || ''); add('minutes', 'Check every · minutes', 'number', t.minutes || 30); }
    };
    kind.onchange = () => { draw(); dirty(); }; draw(); row.append(button('Remove', () => { row.remove(); dirty(); })); $('routineTriggers').append(row);
  }
  function value() {
    return { name: $('routineName').value, goal: $('routineGoal').value, steps: lines('routineSteps'), sites: lines('routineSites'), checks: lines('routineChecks'),
      parameters: [...$('routineParameters').children].map(row => Object.fromEntries([...row.querySelectorAll('input')].map(i => [i.dataset.key, i.value]))),
      triggers: [...$('routineTriggers').children].map(row => ({ kind: row.querySelector('select').value, ...Object.fromEntries([...row.querySelectorAll('[data-key]')].map(i => [i.dataset.key, ['hours', 'day', 'minutes'].includes(i.dataset.key) ? Number(i.value) : i.value])) })),
      budgets: { steps: Number($('routineMaxSteps').value), minutes: Number($('routineMaxMinutes').value), spend: Number($('routineMaxSpend').value), daily: Number($('routineDailySpend').value) }, paused: $('routinePaused').checked };
  }
  function edit(r = {}, meta = r) {
    current = meta.id ? meta : null; editor.hidden = false; $('routineHeading').textContent = r.id ? r.name + ' · Version ' + r.version : 'Draft schedule';
    for (const [id, v] of [['Name', r.name || ''], ['Goal', r.goal || ''], ['Steps', (r.steps || []).join('\n')], ['Sites', (r.sites || []).join('\n')], ['Checks', (r.checks || []).join('\n')], ['MaxSteps', r.budgets?.steps ?? 40], ['MaxMinutes', r.budgets?.minutes ?? 10], ['MaxSpend', r.budgets?.spend ?? 0.5], ['DailySpend', r.budgets?.daily ?? 2]]) $('routine' + id).value = v;
    $('routinePaused').checked = r.paused === true; $('routineParameters').replaceChildren(); (r.parameters || []).forEach(parameter);
    $('routineTriggers').replaceChildren(); (r.triggers || []).forEach(trigger);
    $('routineHistory').replaceChildren(...(meta.history || []).slice().reverse().map(h => { const li = node('li'); li.append(button('Version ' + h.version + ' · ' + new Date(h.at).toLocaleString(), () => edit(h.value, meta))); return li; }));
    dirty();
  }
  async function load() {
    const r = await api.routines.list(); if (!r.ok) return message(r);
    $('routineList').replaceChildren(...r.routines.map(r => {
      const li = node('li'); li.append(node('strong', r.name), node('p', 'Version ' + r.version + (r.paused ? ' · Paused' : '') + ' · ' + r.triggers.length + ' triggers'));
      const actions = node('div'); actions.className = 'actions';
      actions.append(button('View and edit', () => edit(r)), button('Delete', async e => { if (working) return; const b = e.target; if (b.dataset.confirm !== r.id) { b.dataset.confirm = r.id; b.textContent = 'Delete schedule?'; return; } const answer = await api.routines.remove(r.id); if (answer.ok) { if (current?.id === r.id) editor.hidden = true; load(); } else message(answer); })); li.append(actions); return li;
    }));
  }
  $('scheduleRuns').onclick = () => api.routines.runs();
  $('routineNew').onclick = () => edit(); $('routineAddParameter').onclick = () => { parameter(); dirty(); }; $('routineAddTrigger').onclick = () => { trigger(); dirty(); };
  editor.addEventListener('input', dirty); editor.addEventListener('change', dirty);
  $('routineDiscard').onclick = async () => { if (working) return; await api.teach.discard(); editor.hidden = true; current = null; $('routineStatus').textContent = ''; };
  $('routineTest').onclick = async () => {
    if (working || !editor.reportValidity()) return;
    working = true; const v = value(), before = JSON.stringify(v); $('routineTest').disabled = true; dirty(); $('routineStatus').textContent = 'Testing in a watched ghost tab…';
    try { const r = await api.routines.test(v); $('routineStatus').textContent = r.ok ? 'Test finished · ready to save' : r.message || r.error; $('routineSave').disabled = !r.ok || before !== JSON.stringify(value()); }
    finally { working = false; $('routineTest').disabled = false; }
  };
  editor.onsubmit = async e => {
    e.preventDefault(); if (working || $('routineSave').disabled) return;
    const r = await api.routines.save(value(), current?.id, current?.version);
    if (!r.ok) return message(r); editor.hidden = true; current = null; $('routineStatus').textContent = 'Schedule saved'; load();
  };
  const settings = await api.settings.get(); if (!settings.ok) return;
  prefs = settings.settings.schedules; $('routineZone').value = prefs.zone; $('routinePauseAll').checked = prefs.paused;
  async function preferences() { const r = await api.settings.set('schedules', { paused: $('routinePauseAll').checked, zone: $('routineZone').value }); if (r.ok) prefs = r.value; else message(r); }
  $('routineZone').onchange = $('routinePauseAll').onchange = preferences;
  api.on('routines:update', async () => { await load(); if (!working && editor.hidden) { const d = await api.teach.state(); if (d.draft) edit(d.draft); } });
  api.on('settings:changed', r => { if (r.key === 'schedules') { prefs = r.value; $('routinePauseAll').checked = prefs.paused; if (document.activeElement !== $('routineZone')) $('routineZone').value = prefs.zone; } });
  await load(); const draft = await api.teach.state(); if (draft.draft) edit(draft.draft); else if (draft.message) message(draft);
})();
