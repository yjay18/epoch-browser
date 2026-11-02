// Segmented owner controls, shared with plain-Node checks. Settings writes stay in phase-a.js.
'use strict';
(() => {
  const cpu = [[1, 'Low'], [2, 'Medium'], [3, 'High']];
  const sleep = [[5, '5 min'], [15, '15 min'], [60, '1 hour'], [240, '4 hours'], [1440, '1 day']];
  const warning = 'Below what Dot uses now · tabs will sleep';
  function ramChoices(totalGB) {
    return [...new Set([1 / 8, 1 / 4, 1 / 2, 3 / 4].map(f => Math.max(1, Math.round(totalGB * f))))]
      .filter(n => n < totalGB).map(n => [n, n + ' GB']);
  }
  function nearest(choices, value) {
    return choices.reduce((best, c) => Math.abs(c[0] - value) < Math.abs(best[0] - value) ? c : best)[0];
  }
  function bind($, save) {
    let usageGB = 0;
    $('#ramLimitWarning').textContent = warning;
    const rows = [
      ['ramLimit', 'ramEnabled', 'ramGB', 2, 'Turn on Limit RAM to choose a budget'],
      ['cpuLimit', 'cpuEnabled', 'cpu', 2, 'Turn on Limit background CPU to choose a strength'],
      ['performanceSleep', 'sleepEnabled', 'sleepMinutes', 15, 'Turn on Sleep unused tabs to choose a time']
    ].map(([id, toggle, key, value, reason]) => ({ group: $('#' + id), toggle: $('#' + toggle), key, value, reason, choices: [], enabled: false }));
    function paint(row) {
      const selected = nearest(row.choices, row.value);
      row.group.setAttribute('aria-disabled', String(!row.enabled));
      row.group.title = row.enabled ? '' : row.reason;
      for (const b of row.group.children) {
        const checked = Number(b.dataset.value) === selected;
        b.setAttribute('aria-checked', String(checked));
        b.disabled = !row.enabled; b.tabIndex = row.enabled && checked ? 0 : -1;
        b.title = !row.enabled ? row.reason : row.key === 'ramGB' && Number(b.dataset.value) < usageGB ? warning : '';
      }
      row.toggle.checked = row.enabled;
      if (row.key === 'ramGB') {
        const below = row.enabled && selected < usageGB;
        $('#ramLimitWarning').hidden = !below;
        row.group.setAttribute('aria-describedby', below ? 'ramLimitWarning' : '');
      }
    }
    function choose(row, value) {
      if (!row.enabled) return;
      row.value = value; paint(row); save(row.key, value);
    }
    function setChoices(row, choices) {
      if (JSON.stringify(row.choices) === JSON.stringify(choices)) return;
      row.choices = choices;
      row.group.replaceChildren(...choices.map(([value, label]) => {
        const b = row.group.ownerDocument.createElement('button');
        b.type = 'button'; b.textContent = label; b.dataset.value = String(value); b.setAttribute('role', 'radio');
        b.onclick = () => choose(row, value);
        b.onkeydown = e => {
          if (!row.enabled) return;
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
          if (!step && e.key !== 'Home' && e.key !== 'End') return;
          e.preventDefault();
          const index = choices.findIndex(c => c[0] === value);
          const next = e.key === 'Home' ? 0 : e.key === 'End' ? choices.length - 1 : (index + step + choices.length) % choices.length;
          choose(row, choices[next][0]); row.group.children[next].focus();
        };
        return b;
      }));
    }
    for (const row of rows) {
      setChoices(row, row.key === 'ramGB' ? ramChoices(16) : row.key === 'cpu' ? cpu : sleep);
      paint(row);
      row.toggle.onchange = () => {
        row.enabled = row.toggle.checked; paint(row);
        save(row.key, row.enabled ? row.value : row.key === 'cpu' ? false : 0);
      };
    }
    return { update(status) {
      usageGB = status.ramMB / 1024;
      for (const row of rows) {
        if (row.key === 'ramGB') setChoices(row, ramChoices(status.totalGB));
        const value = status.limiter[row.key];
        row.enabled = !!value;
        // Retain the actual saved value: rounding is display-only until an owner picks a button.
        if (value) row.value = row.key === 'cpu' && value === true ? 2 : value;
        else if (!row.seen) row.value = nearest(row.choices, row.value);
        row.seen = true;
        paint(row);
      }
    } };
  }
  const api = { ramChoices, nearest, bind };
  if (typeof module === 'object') module.exports = api; else window.dotPerformanceChoices = api;
})();
