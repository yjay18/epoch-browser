// The Settings and sidebar editors share trigger fields, caps and the exact-test save flow.
'use strict';
(() => {
  const node = (tag, text) => { const e = document.createElement(tag); if (text) e.textContent = text; return e; };
  const button = (text, fn) => { const b = node('button', text); b.type = 'button'; b.className = 'btn quiet'; b.onclick = fn; return b; };
  function trigger(container, zone, dirty, t = { kind: 'daily', time: '09:00', zone }) {
    const row = node('div'); row.className = 'routine-trigger';
    const kind = node('select'); kind.className = 'field'; kind.setAttribute('aria-label', 'Trigger');
    for (const [v, label] of [['daily', 'Daily'], ['weekday', 'Weekdays'], ['weekly', 'Day of the week'], ['hours', 'Every N hours'], ['open', 'When Dot opens'], ['change', 'When this page changes']]) { const o = node('option', label); o.value = v; kind.append(o); }
    kind.value = t.kind; row.append(kind); const fields = node('div'); row.append(fields);
    const add = (key, label, type, value) => { const l = node('label', label), i = node('input'); i.className = 'field'; i.type = type; i.value = value; i.dataset.key = key; i.setAttribute('aria-label', label); if (type === 'number') { i.min = key === 'minutes' ? '5' : key === 'day' ? '0' : '1'; i.max = key === 'minutes' ? '1440' : key === 'day' ? '6' : '168'; } l.append(i); fields.append(l); };
    const draw = () => {
      fields.replaceChildren(); const k = kind.value;
      if (['daily', 'weekday', 'weekly'].includes(k)) { add('time', 'Time', 'time', t.time || '09:00'); add('zone', 'Time zone', 'text', t.zone || zone); }
      if (k === 'weekly') {
        const l = node('label', 'Day'), select = node('select'); select.dataset.key = 'day'; select.className = 'field'; select.setAttribute('aria-label', 'Day');
        ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].forEach((text, day) => { const o = node('option', text); o.value = day; select.append(o); }); select.value = t.day ?? 1; l.append(select); fields.append(l);
      }
      if (k === 'hours') add('hours', 'Hours', 'number', t.hours || 3);
      if (k === 'change') { add('url', 'Page URL', 'url', t.url || ''); add('selector', 'Element selector', 'text', t.selector || ''); add('minutes', 'Check every · minutes', 'number', t.minutes || 30); }
    };
    kind.onchange = () => { draw(); dirty(); }; draw(); row.append(button('Remove', () => { row.remove(); dirty(); })); container.append(row);
  }
  const caps = root => Object.fromEntries([['steps', 'MaxSteps'], ['minutes', 'MaxMinutes'], ['spend', 'MaxSpend'], ['daily', 'DailySpend']].map(([key, id]) => [key, Number(root.querySelector('#routine' + id).value)]));
  const triggers = root => [...root.querySelector('#routineTriggers').children].map(row => ({ kind: row.querySelector('select').value, ...Object.fromEntries([...row.querySelectorAll('[data-key]')].map(i => [i.dataset.key, ['hours', 'day', 'minutes'].includes(i.dataset.key) ? Number(i.value) : i.value])) }));
  function session({ root, api, value, current, status, saved }) {
    const test = root.querySelector('#routineTest'), save = root.querySelector('#routineSave');
    let working = false;
    const dirty = () => { save.disabled = true; };
    root.addEventListener('input', dirty); root.addEventListener('change', dirty);
    test.onclick = async () => {
      if (working || !root.reportValidity()) return;
      working = true; test.disabled = true; dirty();
      status.textContent = 'Testing in a watched ghost tab…';
      try { const v = value(), before = JSON.stringify(v); const r = await api.test(v); status.textContent = r.ok ? 'Test finished · ready to save' : r.message || r.error; save.disabled = !r.ok || before !== JSON.stringify(value()); }
      catch { status.textContent = 'Could not test this schedule'; }
      finally { working = false; test.disabled = false; }
    };
    root.onsubmit = async e => {
      e.preventDefault(); if (working || save.disabled || !root.reportValidity()) return;
      working = true; save.disabled = true;
      let result;
      try { result = await api.save(value(), current()?.id, current()?.version); if (!result.ok) status.textContent = result.message || result.error; }
      catch { status.textContent = 'Could not save this schedule'; }
      finally { working = false; }
      if (result?.ok) await saved(result);
    };
    return { dirty, busy: () => working };
  }
  window.DotRoutineEditor = { trigger, caps, triggers, session };
})();
