// The Settings and sidebar editors share trigger fields, caps and the exact-test save flow.
'use strict';
(() => {
  const node = (tag, text) => { const e = document.createElement(tag); if (text) e.textContent = text; return e; };
  const button = (text, fn) => { const b = node('button', text); b.type = 'button'; b.className = 'btn quiet'; b.onclick = fn; return b; };
  // The default trigger runs daily at the next round half hour in the default zone.
  // shortcut: rounds in UTC, so zones with a 15- or 45-minute offset get a quarter hour; fine for a default.
  const soon = (zone, now = Date.now()) => ({ kind: 'daily', zone, time: new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Math.floor(now / 1800000) * 1800000 + 1800000) });
  function trigger(container, zone, dirty, t = soon(zone)) {
    const row = node('div'); row.className = 'routine-trigger';
    const kind = node('select'); kind.className = 'field'; kind.setAttribute('aria-label', 'Trigger');
    for (const [v, label] of [['daily', 'Daily'], ['weekday', 'Weekdays'], ['weekly', 'Day of the week'], ['hours', 'Every N hours'], ['open', 'When Epoch opens'], ['change', 'When this page changes']]) { const o = node('option', label); o.value = v; kind.append(o); }
    kind.value = t.kind; row.append(kind); const fields = node('div'); fields.className = 'trigger-fields'; row.append(fields);
    const add = (key, label, type, value) => { const l = node('label'), i = node('input'); l.className = 'k-' + key; l.append(node('span', label), i); i.className = 'field'; i.type = type; i.value = value; i.dataset.key = key; i.setAttribute('aria-label', label); if (type === 'number') { i.min = key === 'minutes' ? '5' : key === 'day' ? '0' : '1'; i.max = key === 'minutes' ? '1440' : key === 'day' ? '6' : '168'; } fields.append(l); return i; };
    const draw = () => {
      fields.replaceChildren(); const k = kind.value;
      if (k === 'weekly') {
        const l = node('label'), select = node('select'); l.className = 'k-day'; l.append(node('span', 'Day')); select.dataset.key = 'day'; select.className = 'field'; select.setAttribute('aria-label', 'Day');
        ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].forEach((text, day) => { const o = node('option', text); o.value = day; select.append(o); }); select.value = t.day ?? 1; l.append(select); fields.append(l);
      }
      if (['daily', 'weekday', 'weekly'].includes(k)) {
        add('time', 'Time', 'time', t.time || soon(zone).time);
        // The zone reads as plain text until the owner chooses to change it.
        const z = add('zone', 'Time zone', 'text', t.zone || zone), shown = button(z.value, () => { shown.hidden = true; z.parentNode.hidden = false; z.focus(); });
        shown.className = 'zone-text'; shown.setAttribute('aria-label', 'Time zone ' + z.value); z.parentNode.hidden = true; fields.append(shown);
      }
      if (k === 'hours') add('hours', 'Hours', 'number', t.hours || 3);
      if (k === 'change') { add('url', 'Page URL', 'url', t.url || ''); add('selector', 'Element selector', 'text', t.selector || ''); add('minutes', 'Check every · minutes', 'number', t.minutes || 30); }
    };
    const remove = button('Remove', () => { row.remove(); dirty(); }); remove.className += ' trigger-remove';
    kind.onchange = () => { draw(); dirty(); }; draw(); row.append(remove); container.append(row);
  }
  const caps = root => Object.fromEntries([['steps', 'MaxSteps'], ['minutes', 'MaxMinutes'], ['spend', 'MaxSpend'], ['daily', 'DailySpend']].map(([key, id]) => [key, root.querySelector('#routine' + id).value.trim() === '' ? null : Number(root.querySelector('#routine' + id).value)]));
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
  window.EpochRoutineEditor = { trigger, soon, caps, triggers, session };
})();
