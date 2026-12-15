// Bounded transcript metadata, shared by the store and the chat renderer.
'use strict';
(() => {
  const kinds = ['read', 'view', 'search', 'open', 'navigate', 'click', 'type', 'widget', 'refresh', 'skill', 'schedule', 'tool'];
  const host = value => { if (typeof value !== 'string' || !value.trim()) return ''; try { return new URL(/^[a-z][\w+.-]*:\/\//i.test(value) ? value : 'https://' + value).hostname; } catch { return ''; } };
  const text = value => typeof value === 'string' ? value.replace(/(?:[a-z][\w+.-]*:\/\/|www\.)[^\s<>“”]+|\b(?:[\w.-]+\.[a-z]{2,}|localhost|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?[/?#][^\s<>“”]*/gi, host).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  function clean(rows) {
    return (Array.isArray(rows) ? rows : []).slice(-50).filter(r => r && kinds.includes(r.kind)).map(r => ({
      kind: r.kind, title: text(r.title), host: typeof r.host === 'string' ? host(r.host) : '',
      ...(typeof r.detail === 'string' ? { detail: text(r.detail) } : {}),
      ...(Number.isInteger(r.count) && r.count >= 0 ? { count: Math.min(r.count, 1000000) } : {}),
      ...(r.tab === true ? { tab: true } : {}),
      state: r.state === 'error' ? 'error' : r.state === 'running' ? 'running' : 'done'
    }));
  }
  function fromCall(name, input = {}) {
    const developer = { devtools_console: 'Console', devtools_network: 'Network', devtools_inspect: 'Inspect', devtools_eval: 'Run code', devtools_cdp: 'DevTools' }[name];
    if (typeof developer === 'string') return { kind: 'tool', title: developer };
    if (name === 'remember') return null;
    if (name === 'skill_call') {
      if (input.skill === 'browsing') return fromCall(input.action, input.input || {});
      return { kind: 'skill', title: text(input.skill), detail: text(input.action) };
    }
    if (name === 'read_page' || name === 'view_page') return { kind: name === 'read_page' ? 'read' : 'view', title: 'page' };
    if (['navigate', 'new_tab', 'open_tab'].includes(name)) {
      const url = typeof input.url === 'string' ? input.url.trim() : '';
      const search = /\s/.test(url) || (!url.includes('.') && !/^(?:https?:|localhost)/i.test(url));
      return { kind: search ? 'search' : name === 'navigate' ? 'navigate' : 'open', title: search ? text(url) : '', host: search ? '' : host(url), ...(name !== 'navigate' ? { tab: true } : {}) };
    }
    if (name === 'recall_search') return { kind: 'search', title: text(input.query) };
    if (name === 'click') return { kind: 'click', title: text(input.text) };
    if (name === 'type') return { kind: 'type', title: text(input.into) }; // Never retain typed field values.
    if (name === 'test_widget' || name === 'refresh_widgets') return { kind: name === 'test_widget' ? 'widget' : 'refresh', title: text(input.widget) || 'widgets' };
    if (name === 'use_skill') return { kind: 'skill', title: text(input.name) };
    const schedules = { create_schedule: 'Drafted schedule', list_schedules: 'Listed schedules', pause_schedule: 'Requested pause', resume_schedule: 'Requested resume', delete_schedule: 'Requested deletion', run_schedule_now: 'Requested run' };
    if (schedules[name]) return { kind: 'schedule', title: schedules[name], detail: text(input.name) };
    if (name === 'set_widget_design') return { kind: 'tool', title: 'Designed widget' };
    if (name === 'set_dashboard_design') return { kind: 'tool', title: 'Designed dashboard' };
    if (name === 'switch_tab') return { kind: 'tool', title: 'Switched tab' };
    if (name === 'show_tabs') return { kind: 'tool', title: 'Showed tabs here' };
    return { kind: 'tool', title: text(name).replace(/_/g, ' ') };
  }
  function legacyWidgets(steps = []) {
    const rows = [];
    for (const step of steps) {
      const start = /^(Testing|Refreshing) “(.*?)”…$/.exec(step?.text || '');
      if (start) rows.push({ kind: start[1] === 'Testing' ? 'widget' : 'refresh', title: step.title || start[2] });
      else {
        const row = rows.at(-1), count = /^(?:Test|Refresh): (\d+) rows?$/.exec(step?.text || '');
        if (row) Object.assign(row, count ? { count: Number(count[1]) } : { state: 'error' });
        else rows.push({ kind: 'tool', title: step?.text });
      }
    }
    return rows;
  }
  function rows(message) {
    if (Array.isArray(message.toolSteps)) return clean(message.toolSteps);
    return clean([
      ...(message.pageReads || []).map(r => ({ kind: 'read', title: r?.title || 'page', host: r?.host })),
      ...legacyWidgets(message.widgetSteps)
    ]);
  }
  function label(r) {
    const where = r.host ? ' · ' + r.host : '';
    const value = r.title || 'page';
    const labels = {
      read: 'Read ' + value + where, view: 'Viewed ' + value + where,
      search: 'Searched ' + r.title, open: 'Opened ' + (r.host || 'tab'), navigate: 'Opened ' + (r.host || 'page'),
      click: 'Clicked ' + r.title, type: 'Typed in ' + (r.title || 'field'),
      widget: 'Tested “' + value + '”', refresh: 'Refreshed “' + value + '”',
      skill: 'Used ' + r.title + (r.detail ? ' · ' + r.detail : ''), schedule: r.title + (r.detail ? ' · ' + r.detail : ''), tool: r.title
    };
    return labels[r.kind] + (r.count !== undefined ? ': ' + r.count + (r.count === 1 ? ' row' : ' rows') : '') + (r.state === 'error' ? ' · Failed' : '');
  }
  function summary(steps) {
    const counts = new Map();
    for (const r of steps) {
      const kind = r.state === 'error' ? 'failed' : r.kind;
      counts.set(kind, (counts.get(kind) || 0) + 1);
      if (r.tab && r.kind === 'search' && r.state !== 'error') counts.set('open', (counts.get('open') || 0) + 1);
    }
    return [...counts].map(([kind, n]) => ({
      read: `Read ${n} ${n === 1 ? 'page' : 'pages'}`, view: `Viewed ${n} ${n === 1 ? 'page' : 'pages'}`,
      search: `${n} ${n === 1 ? 'search' : 'searches'}`, open: `Opened ${n} ${n === 1 ? 'tab' : 'tabs'}`,
      navigate: `${n} ${n === 1 ? 'navigation' : 'navigations'}`, click: `${n} ${n === 1 ? 'click' : 'clicks'}`,
      type: `${n} ${n === 1 ? 'field' : 'fields'}`, widget: `Tested ${n} ${n === 1 ? 'widget' : 'widgets'}`,
      refresh: `Refreshed ${n} ${n === 1 ? 'widget' : 'widgets'}`, skill: `${n} skill ${n === 1 ? 'call' : 'calls'}`,
      schedule: `${n} schedule ${n === 1 ? 'action' : 'actions'}`, tool: `${n} ${n === 1 ? 'step' : 'steps'}`, failed: `${n} failed`
    })[kind]).join(' · ');
  }
  function recorder(message, changed) {
    let active;
    const notify = () => changed(message.toolSteps);
    const add = row => { const step = clean([{ ...row, state: 'running' }])[0]; if (!step) return null; (message.toolSteps ||= []).push(step); message.toolSteps = message.toolSteps.slice(-50); notify(); return step; };
    const update = (step, values) => { if (step) { Object.assign(step, clean([{ ...step, ...values }])[0]); notify(); } };
    return {
      begin(name, input) { const row = fromCall(name, input); active = row ? add(row) : null; return active; },
      finish(step, failed) { if (step?.state === 'running') update(step, { state: failed ? 'error' : 'done' }); if (active?.state === 'running' && active !== step) update(active, { state: failed ? 'error' : 'done' }); },
      action(name, input) { const row = fromCall(name, input); if (row) update(active, row); },
      read(page) { const step = active && ['read', 'view'].includes(active.kind) ? active : add({ kind: 'read' }); update(step, { title: page.title || 'page', host: host(page.url) }); if (step !== active) update(step, { state: 'done' }); },
      widget(row) {
        if (row.phase === 'start') {
          if (!active || !['widget', 'refresh'].includes(active.kind) || active.state !== 'running') active = add({ kind: row.testing ? 'widget' : 'refresh', title: row.title });
          update(active, { title: row.title });
        } else update(active, { count: row.count, state: row.status === 'error' ? 'error' : 'done' });
      }
    };
  }
  const api = { host, text, clean, fromCall, rows, label, summary, recorder };
  if (typeof module === 'object') module.exports = api; else window.EpochToolSteps = api;
})();
