// Owner sidebar editor on the same test/save contract as Settings.
'use strict';
(() => {
  const api = window.dot, E = window.DotRoutineEditor, F = window.DotScheduleFields, $ = id => document.getElementById(id);
  const node = (tag, text, cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
  const button = (text, fn) => { const b = node('button', text); b.type = 'button'; b.onclick = fn; return b; };
  let routines = [], runs = [], current = null, base = {}, zone = 'UTC', paused = false, view = 'list', confirmation = null, request = 0;
  const message = r => { $('scheduleStatus').textContent = r.ok ? '' : r.message || ({ paused: 'Schedules are paused', busy: 'This schedule is already running', skipped: 'Run skipped' })[r.error] || r.error; };
  function value() {
    return F.value(base, { name: $('routineName').value, goal: $('routineGoal').value, startUrl: $('scheduleStart').value, budgets: E.caps($('routineEditor')), triggers: E.triggers($('routineEditor')), paused: !$('scheduleEnabled').checked });
  }
  const session = E.session({ root: $('routineEditor'), api: api.routines, value, current: () => current, status: $('scheduleStatus'), saved: async r => { edit(r.routine); $('scheduleStatus').textContent = 'Schedule saved'; await refresh(); } });
  const addTrigger = t => E.trigger($('routineTriggers'), zone, session.dirty, t);
  function show(next) {
    if (session.busy()) return;
    cancel(); view = next;
    $('scheduleListView').hidden = next !== 'list'; $('scheduleRunsView').hidden = next !== 'runs'; $('scheduleDetail').hidden = next !== 'detail';
    for (const [id, active] of [['scheduleListTab', next !== 'runs'], ['scheduleRunsTab', next === 'runs']]) { $(id).setAttribute('aria-selected', String(active)); $(id).tabIndex = active ? 0 : -1; }
    $('scheduleStatus').textContent = ''; $('scheduleListTab').setAttribute('aria-controls', next === 'detail' ? 'scheduleDetail' : 'scheduleListView');
  }
  function edit(r = {}) {
    if (session.busy()) return;
    current = r.id ? structuredClone(r) : null; base = structuredClone(r); show('detail');
    $('scheduleHeading').textContent = r.id ? r.name : 'New schedule';
    for (const [id, v] of [['routineName', r.name || ''], ['routineGoal', r.goal || ''], ['scheduleStart', F.start(r)], ['routineMaxSpend', r.budgets?.spend ?? .5], ['routineDailySpend', r.budgets?.daily ?? 2], ['routineMaxSteps', r.budgets?.steps ?? 40], ['routineMaxMinutes', r.budgets?.minutes ?? 10]]) $(id).value = v;
    $('scheduleEnabled').checked = !r.paused; $('routineTriggers').replaceChildren();
    (r.triggers || [{ kind: 'daily', time: '09:00', zone }]).forEach(addTrigger);
    $('scheduleChatHint').hidden = !!r.id; $('scheduleActions').hidden = !r.id; $('scheduleRecent').hidden = !r.id;
    renderRuns($('scheduleRecentRuns'), runs.filter(run => run.routine === r.id)); session.dirty(); $('routineName').focus();
  }
  function renderList() {
    const focus = document.activeElement, id = focus?.closest('[data-id]')?.dataset.id, toggle = focus?.getAttribute('role') === 'switch';
    $('scheduleList').replaceChildren(...routines.map(r => {
      const li = node('li', null, 'schedule-row'); li.dataset.id = r.id;
      const open = button('', () => edit(r)); open.className = 'schedule-open';
      open.append(node('strong', r.name), node('small', r.triggerText || 'No trigger'), node('small', F.next(r, paused)));
      const last = runs.find(run => run.routine === r.id && !['waiting', 'running', 'Needs you'].includes(run.status));
      open.append(node('small', last ? F.status(last.status) + ' · ' + F.cost(last.cost) : 'No runs yet'));
      const sw = node('input'); sw.type = 'checkbox'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-label', 'Enable ' + r.name); sw.checked = !r.paused;
      sw.onchange = async () => { const focused = document.activeElement === sw; sw.disabled = true; try { const result = await api.schedules.pause(r.id, r.version, !sw.checked); await refresh(); if (focused && view === 'list' && document.activeElement === document.body) [...$('scheduleList').children].find(n => n.dataset.id === r.id)?.querySelector('input')?.focus({ preventScroll: true }); message(result); } catch { sw.checked = !r.paused; $('scheduleStatus').textContent = 'Could not update this schedule'; } finally { sw.disabled = false; } };
      li.append(open, sw); return li;
    }));
    if (!routines.length) $('scheduleList').append(node('li', 'No schedules yet', 'quiet'));
    if (id && view === 'list') [...$('scheduleList').children].find(n => n.dataset.id === id)?.querySelector(toggle ? 'input' : 'button')?.focus();
  }
  function renderRuns(container, items) {
    const focused = document.activeElement?.closest('.run-card'), selected = focused?.parentElement === container ? { id: focused.dataset.run, replay: document.activeElement.dataset.replay } : null;
    container.replaceChildren(...items.map(run => {
      const card = node('article', null, 'run-card'); card.tabIndex = 0; card.dataset.run = run.id;
      card.append(node('h4', run.name + ' · ' + F.status(run.status) + (run.test ? ' · Test run' : '')), node('small', new Date(run.at).toLocaleString() + ' · ' + F.cost(run.cost)), node('p', run.summary || (run.status === 'waiting' ? 'Waiting for your answer' : 'No summary')));
      for (const id of run.replays || []) { const link = node('a', 'Replay'); link.href = '#replay-' + encodeURIComponent(id); link.dataset.replay = id; link.onclick = async e => { e.preventDefault(); message(await api.schedules.replay(run.id, id)); }; card.append(link); }
      return card;
    }));
    if (!items.length) container.append(node('p', 'No runs yet', 'quiet'));
    if (selected) { const card = [...container.children].find(n => n.dataset.run === selected.id); (selected.replay ? [...card?.querySelectorAll('a') || []].find(n => n.dataset.replay === selected.replay) : card)?.focus({ preventScroll: true }); }
  }
  async function refresh() {
    const seq = ++request, [list, history] = await Promise.all([api.routines.list(), api.routines.runs()]);
    if (seq !== request) return;
    if (!list.ok || !history.ok) return message(!list.ok ? list : history);
    routines = list.routines; runs = history.runs; zone = list.zone; paused = list.paused; $('scheduleNew').disabled = false;
    renderList(); renderRuns($('scheduleRuns'), runs);
    if (current) renderRuns($('scheduleRecentRuns'), runs.filter(run => run.routine === current.id));
  }
  function cancel() {
    if (!confirmation) return;
    const trigger = confirmation.trigger; confirmation = null; $('scheduleConfirm').hidden = true;
    $('routineEditor').inert = false; $('scheduleActions').inert = false; trigger.focus();
  }
  function confirm(op, trigger) {
    if (session.busy() || !current) return;
    confirmation = { op, trigger, id: current.id, version: current.version };
    $('scheduleQuestion').textContent = (op === 'run' ? 'Run “' : 'Delete “') + current.name + '”?';
    $('scheduleConfirmNote').textContent = op === 'run' ? 'Uses the saved version. Dot asks again by notification before running.' : 'This removes the schedule. Recent runs stay in Runs.';
    $('scheduleAccept').disabled = false; $('scheduleAccept').textContent = op === 'run' ? 'Run now' : 'Delete'; $('scheduleConfirm').hidden = false;
    $('routineEditor').inert = true; $('scheduleActions').inert = true; $('scheduleCancel').focus();
  }
  $('scheduleAccept').onclick = async () => {
    const c = confirmation; if (!c) return; $('scheduleAccept').disabled = true;
    try {
      if (c.op === 'run') { cancel(); $('scheduleAccept').disabled = false; $('scheduleStatus').textContent = 'Run requested · check the notification'; }
      const r = c.op === 'run' ? await api.schedules.run(c.id, c.version, true) : await api.routines.remove(c.id, c.version, true);
      if (confirmation === c) cancel();
      if (r.ok && c.op === 'delete') { current = null; show('list'); $('scheduleNew').focus(); }
      await refresh(); message(r); if (r.ok && c.op === 'run') $('scheduleStatus').textContent = 'Run finished';
    } catch { if (confirmation === c) cancel(); $('scheduleStatus').textContent = 'Could not update this schedule'; }
    finally { if (!confirmation || confirmation === c) $('scheduleAccept').disabled = false; }
  };
  $('scheduleCancel').onclick = cancel;
  $('scheduleRunNow').onclick = () => confirm('run', $('scheduleRunNow')); $('scheduleDelete').onclick = () => confirm('delete', $('scheduleDelete'));
  $('scheduleNew').onclick = () => edit(); $('scheduleBack').onclick = () => { show('list'); $('scheduleListTab').focus(); };
  $('scheduleListTab').onclick = () => show('list'); $('scheduleRunsTab').onclick = () => show('runs');
  $('scheduleAddTrigger').onclick = () => { addTrigger(); session.dirty(); };
  $('scheduleChat').onclick = async () => message(await api.schedules.chat());
  document.addEventListener('keydown', e => {
    if (confirmation) {
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      else if (['Tab', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); (document.activeElement === $('scheduleCancel') ? $('scheduleAccept') : $('scheduleCancel')).focus(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); if (view === 'detail') { show('list'); $('scheduleListTab').focus(); } else api.sidebar.close(); }
    if (e.key === 'Enter' && e.target.getAttribute('role') === 'switch') { e.preventDefault(); e.target.click(); }
    const runList = e.target.closest('#scheduleRuns,#scheduleRecentRuns');
    if (runList && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
      const cards = [...runList.children].filter(n => n.classList.contains('run-card')), i = cards.indexOf(e.target.closest('.run-card'));
      e.preventDefault(); cards[e.key === 'Home' ? 0 : e.key === 'End' ? cards.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + cards.length) % cards.length]?.focus();
    }
    const tab = e.target.closest('[role="tab"]');
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); const next = e.key === 'Home' ? $('scheduleListTab') : e.key === 'End' ? $('scheduleRunsTab') : tab.id === 'scheduleListTab' ? $('scheduleRunsTab') : $('scheduleListTab'); next.click(); next.focus(); }
    if (e.target.closest('#scheduleList') && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
      const items = [...$('scheduleList').querySelectorAll('button,input')], i = items.indexOf(document.activeElement);
      e.preventDefault(); items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  });
  api.on('routines:update', refresh); api.on('schedules:view', ({ view }) => { show(view === 'runs' ? 'runs' : 'list'); (view === 'runs' ? $('scheduleRunsTab') : $('scheduleListTab')).focus(); refresh(); });
  setInterval(() => { if (view === 'list' && !confirmation) refresh(); }, 30000);
  refresh(); window.DotSchedules = { refresh, edit, show };
})();
