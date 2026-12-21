// Owner sidebar editor on the same test/save contract as Settings.
'use strict';
(() => {
  const api = window.epoch, E = window.EpochRoutineEditor, F = window.EpochScheduleFields, $ = id => document.getElementById(id);
  const node = (tag, text, cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
  const button = (text, fn, cls) => { const b = node('button', text, cls); b.type = 'button'; b.onclick = fn; return b; };
  let availability, routines = [], runs = [], current = null, base = {}, zone = 'UTC', paused = false, view = 'list', confirmation = null, menu = null, request = 0;
  const message = r => { $('scheduleStatus').textContent = r.ok ? '' : r.message || ({ paused: 'Schedules are paused', busy: 'This schedule is already running', skipped: 'Run skipped' })[r.error] || r.error; };
  const others = () => routines.filter(r => r.id !== current?.id).map(r => r.name);
  const derived = () => F.name($('routineGoal').value, others());
  const hint = () => { $('routineName').placeholder = current || !$('routineGoal').value.trim() ? '' : derived(); };
  function value() {
    return F.value(base, { name: $('routineName').value.trim() || derived(), goal: $('routineGoal').value, startUrl: $('scheduleStart').value, budgets: E.caps($('routineEditor')), triggers: E.triggers($('routineEditor')), runMode: E.runMode(), paused: base.paused === true });
  }
  const session = E.session({ root: $('routineEditor'), api: api.routines, value, current: () => current, status: $('scheduleStatus'), saved: async r => { edit(r.routine); $('scheduleStatus').textContent = 'Schedule saved'; await refresh(); } });
  const addTrigger = t => E.trigger($('routineTriggers'), zone, session.dirty, t);
  const limitsText = () => { $('scheduleLimitsText').textContent = F.limits(E.caps($('routineEditor'))); };
  function show(next) {
    if (session.busy()) return;
    closeMenu(); cancel(); view = next;
    $('scheduleListView').hidden = next !== 'list'; $('scheduleRunsView').hidden = next !== 'runs'; $('scheduleDetail').hidden = next !== 'detail'; $('scheduleNew').hidden = next === 'detail';
    for (const [id, active] of [['scheduleListTab', next !== 'runs'], ['scheduleRunsTab', next === 'runs']]) { $(id).setAttribute('aria-selected', String(active)); $(id).tabIndex = active ? 0 : -1; }
    $('scheduleStatus').textContent = ''; $('scheduleListTab').setAttribute('aria-controls', next === 'detail' ? 'scheduleDetail' : 'scheduleListView');
    window.scrollTo?.(0, 0); // each view starts at its top; the document is the only scroller
  }
  function edit(r = {}) {
    if (session.busy()) return;
    current = r.id ? structuredClone(r) : null; base = structuredClone(r); show('detail');
    $('scheduleHeading').textContent = r.id ? r.name : 'New schedule';
    for (const [id, v] of [['routineName', r.name || ''], ['routineGoal', r.goal || ''], ['scheduleStart', F.start(r)], ['routineMaxSpend', r.budgets?.spend ?? ''], ['routineDailySpend', r.budgets?.daily ?? ''], ['routineMaxSteps', r.budgets?.steps ?? ''], ['routineMaxMinutes', r.budgets?.minutes ?? '']]) $(id).value = v;
    E.setRunMode(r, availability);
    $('scheduleLimits').open = false; limitsText(); hint(); $('routineTriggers').replaceChildren();
    if (r.triggers) r.triggers.forEach(t => addTrigger(t)); else addTrigger();
    $('scheduleChatHint').hidden = !!r.id; $('scheduleRecent').hidden = !r.id;
    renderRuns($('scheduleRecentRuns'), runs.filter(run => run.routine === r.id), false); session.dirty(); $('routineGoal').focus({ preventScroll: true });
  }
  function meta(r) {
    const last = runs.find(run => run.routine === r.id), next = F.next(r, paused);
    return [next.charAt(0).toUpperCase() + next.slice(1), last ? F.status(last.status) : ''].filter(Boolean).join(' · ');
  }
  function renderList() {
    const focus = document.activeElement, id = focus?.closest?.('[data-id]')?.dataset.id, part = focus?.className;
    $('scheduleList').replaceChildren(...routines.map(r => {
      const li = node('li', null, 'schedule-row'); li.dataset.id = r.id;
      const open = button('', () => edit(r), 'schedule-open');
      open.append(node('strong', r.name), node('span', r.triggerText || 'Manual', 'cadence'), node('small', meta(r) + ' · ' + E.delivery(r)));
      const sw = node('input'); sw.type = 'checkbox'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-label', 'Enable ' + r.name); sw.checked = !r.paused; sw.className = 'schedule-switch';
      sw.onchange = async () => { const focused = document.activeElement === sw; sw.disabled = true; try { const result = await api.schedules.pause(r.id, r.version, !sw.checked); await refresh(); if (focused && view === 'list' && document.activeElement === document.body) [...$('scheduleList').children].find(n => n.dataset.id === r.id)?.querySelector('input')?.focus({ preventScroll: true }); message(result); } catch { sw.checked = !r.paused; $('scheduleStatus').textContent = 'Could not update this schedule'; } finally { sw.disabled = false; } };
      const more = button('', () => openMenu(r, more), 'schedule-more'); more.setAttribute('aria-label', 'More for ' + r.name); more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false');
      more.append(node('span', '⋯')); more.children[0]?.setAttribute?.('aria-hidden', 'true');
      li.append(open, sw, more); return li;
    }));
    if (!routines.length) $('scheduleList').append(node('li', 'No schedules yet', 'quiet empty'));
    // A refresh never moves the scroll position: the old focus returns without scrolling.
    if (id && view === 'list') [...$('scheduleList').children].find(n => n.dataset.id === id)?.querySelector(part === 'schedule-switch' ? 'input' : part === 'schedule-more' ? '.schedule-more' : 'button')?.focus({ preventScroll: true });
  }
  function renderRuns(container, items, names = true) {
    const focused = document.activeElement?.closest?.('.run-card'), selected = focused?.parentElement === container ? { id: focused.dataset.run, replay: document.activeElement.dataset.replay } : null;
    const expanded = new Set([...container.children].filter(n => n.querySelector?.('.run-open')?.getAttribute('aria-expanded') === 'true').map(n => n.dataset.run));
    container.replaceChildren(...items.map(run => {
      const card = node('li', null, 'run-card'); card.dataset.run = run.id;
      const open = button('', null, 'run-open'), detail = node('div', null, 'run-detail'), id = 'run-' + run.id;
      const what = node('span', null, 'run-what'); what.append(node('time', F.when(run.at)), ...(names ? [node('span', run.name, 'run-name')] : []));
      open.append(what, node('span', F.status(run.status) + (run.test ? ' · Test' : ''), 'run-status run-' + String(run.status).replace(/\s/g, '-').toLowerCase()), node('span', F.cost(run.cost), 'run-cost'));
      detail.id = id; open.setAttribute('aria-controls', id);
      const toggle = on => { open.setAttribute('aria-expanded', String(on)); detail.hidden = !on; };
      toggle(expanded.has(run.id)); open.onclick = () => toggle(detail.hidden);
      detail.append(node('p', run.summary || (run.status === 'waiting' ? 'Waiting for your answer' : 'No summary')), node('small', new Date(run.at).toLocaleString()));
      for (const replay of run.replays || []) { const link = node('a', 'Replay'); link.href = '#replay-' + encodeURIComponent(replay); link.dataset.replay = replay; link.onclick = async e => { e.preventDefault(); message(await api.schedules.replay(run.id, replay)); }; detail.append(link); }
      card.append(open, detail); return card;
    }));
    if (!items.length) container.append(node('li', 'No runs yet', 'quiet empty'));
    if (selected) { const card = [...container.children].find(n => n.dataset.run === selected.id); (selected.replay ? [...card?.querySelectorAll('a') || []].find(n => n.dataset.replay === selected.replay) : card?.querySelector('.run-open'))?.focus({ preventScroll: true }); }
  }
  async function refresh() {
    const seq = ++request, [list, history] = await Promise.all([api.routines.list(), api.routines.runs()]);
    if (seq !== request) return;
    if (!list.ok || !history.ok) return message(!list.ok ? list : history);
    availability = list.availability;
    routines = list.routines; runs = history.runs; zone = list.zone; paused = list.paused; $('scheduleNew').disabled = false;
    if (!menu) renderList(); renderRuns($('scheduleRuns'), runs);
    if (current) renderRuns($('scheduleRecentRuns'), runs.filter(run => run.routine === current.id), false);
  }
  function openMenu(r, trigger) {
    if (session.busy() || confirmation) return;
    const again = menu?.id === r.id; closeMenu(); if (again) return;
    menu = { id: r.id, trigger }; trigger.setAttribute('aria-expanded', 'true');
    const box = $('scheduleMenu'), zero = { top: 0, bottom: 0, right: 0 }, at = trigger.getBoundingClientRect?.() || zero, host = $('schedulesPanel').getBoundingClientRect?.() || zero;
    box.hidden = false; box.style.top = (at.bottom - host.top + 4) + 'px'; box.style.right = (host.right - at.right) + 'px';
    $('scheduleRunNow').focus({ preventScroll: true });
  }
  function closeMenu(restore = false) {
    if (!menu) return null;
    const m = menu; menu = null; $('scheduleMenu').hidden = true; m.trigger.setAttribute('aria-expanded', 'false');
    if (restore) m.trigger.focus({ preventScroll: true });
    return m;
  }
  const target = () => menu ? routines.find(r => r.id === menu.id) : current;
  function cancel() {
    if (!confirmation) return;
    const trigger = confirmation.trigger; confirmation = null; $('scheduleConfirm').hidden = true;
    for (const id of ['scheduleListView', 'scheduleRunsView', 'scheduleDetail']) $(id).inert = false;
    document.querySelector?.('.schedule-head')?.removeAttribute?.('inert');
    if (trigger?.isConnected !== false) trigger?.focus({ preventScroll: true });
  }
  function confirm(op) {
    const r = target(), m = closeMenu(); if (session.busy() || !r) return;
    confirmation = { op, trigger: m?.trigger || (view === 'detail' ? $('scheduleBack') : null), id: r.id, version: r.version };
    $('scheduleQuestion').textContent = (op === 'run' ? 'Run “' : 'Delete “') + r.name + '”?';
    $('scheduleAccept').disabled = false; $('scheduleAccept').textContent = op === 'run' ? 'Run now' : 'Delete'; $('scheduleConfirm').hidden = false;
    for (const id of ['scheduleListView', 'scheduleRunsView', 'scheduleDetail']) $(id).inert = true;
    document.querySelector?.('.schedule-head')?.setAttribute?.('inert', '');
    $('scheduleCancel').focus({ preventScroll: true });
  }
  $('scheduleAccept').onclick = async () => {
    const c = confirmation; if (!c) return; $('scheduleAccept').disabled = true;
    try {
      if (c.op === 'run') { cancel(); $('scheduleAccept').disabled = false; $('scheduleStatus').textContent = 'Run requested · check the notification'; }
      const r = c.op === 'run' ? await api.schedules.run(c.id, c.version, true) : await api.routines.remove(c.id, c.version, true);
      if (confirmation === c) cancel();
      if (r.ok && c.op === 'delete') { if (current?.id === c.id || view === 'detail') { current = null; show('list'); } $('scheduleNew').focus(); }
      await refresh(); message(r); if (r.ok && c.op === 'run') $('scheduleStatus').textContent = 'Run finished';
    } catch { if (confirmation === c) cancel(); $('scheduleStatus').textContent = 'Could not update this schedule'; }
    finally { if (!confirmation || confirmation === c) $('scheduleAccept').disabled = false; }
  };
  $('scheduleCancel').onclick = cancel;
  $('scheduleRunNow').onclick = () => confirm('run'); $('scheduleDelete').onclick = () => confirm('delete');
  $('scheduleEdit').onclick = () => { const r = target(); closeMenu(); if (r) edit(r); };
  $('scheduleNew').onclick = () => edit(); $('scheduleBack').onclick = () => { show('list'); $('scheduleListTab').focus(); };
  $('scheduleListTab').onclick = () => show('list'); $('scheduleRunsTab').onclick = () => show('runs');
  $('scheduleAddTrigger').onclick = () => { addTrigger(); session.dirty(); };
  $('scheduleChat').onclick = async () => message(await api.schedules.chat());
  $('routineEditor').addEventListener('input', e => { if (e?.target?.id === 'routineGoal') hint(); if (e?.target?.closest?.('#scheduleLimits')) limitsText(); });
  // Arrow keys move between rows; past the first or last row they scroll the page as usual.
  function step(e, rows, from) { const next = rows[rows.indexOf(from) + (e.key === 'ArrowDown' ? 1 : -1)]; if (next) { e.preventDefault(); next.focus(); } }
  document.addEventListener('pointerdown', e => { if (menu && !e.target.closest?.('#scheduleMenu,.schedule-more')) closeMenu(); });
  document.addEventListener('keydown', e => {
    if (confirmation) {
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      else if (['Tab', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); (document.activeElement === $('scheduleCancel') ? $('scheduleAccept') : $('scheduleCancel')).focus(); }
      return;
    }
    if (menu) {
      const items = [$('scheduleRunNow'), $('scheduleEdit'), $('scheduleDelete')], i = items.indexOf(document.activeElement);
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(true); }
      else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) { e.preventDefault(); items[e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (i + (e.key === 'ArrowDown' ? 1 : -1) + 3) % 3].focus(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); if (view === 'detail') { show('list'); $('scheduleListTab').focus(); } else api.sidebar.close(); }
    if (e.key === 'Enter' && e.target.getAttribute?.('role') === 'switch') { e.preventDefault(); e.target.click(); }
    const runList = e.target.closest?.('#scheduleRuns,#scheduleRecentRuns');
    if (runList && e.target.classList?.contains('run-open') && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
      step(e, [...runList.querySelectorAll('.run-open')], e.target);
    }
    const tab = e.target.closest?.('[role="tab"]');
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); const next = e.key === 'Home' ? $('scheduleListTab') : e.key === 'End' ? $('scheduleRunsTab') : tab.id === 'scheduleListTab' ? $('scheduleRunsTab') : $('scheduleListTab'); next.click(); next.focus(); }
    if (e.target.closest?.('#scheduleList') && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
      step(e, [...$('scheduleList').querySelectorAll('.schedule-open')], e.target.closest('.schedule-row')?.querySelector('.schedule-open'));
    }
  });
  api.on('routines:update', refresh); api.on('schedules:view', ({ view }) => { show(view === 'runs' ? 'runs' : 'list'); (view === 'runs' ? $('scheduleRunsTab') : $('scheduleListTab')).focus(); refresh(); });
  setInterval(() => { if (view === 'list' && !confirmation && !menu) refresh(); }, 30000);
  refresh(); window.EpochSchedules = { refresh, edit, show };
})();
