// Compact owner controls, shared with plain-Node checks. Settings writes stay in phase-a.js.
'use strict';
(() => {
  const cpu = [[1, 'Low'], [2, 'Medium'], [3, 'High']];
  const sleep = [[5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [480, '8 hours'], [1440, '1 day']];
  function ramChoices(totalGB) {
    return Array.from({ length: Math.max(1, Math.floor(totalGB) - 1) }, (_, i) => [i + 1, i + 1 + ' GB']);
  }
  function nearest(choices, value) {
    return choices.reduce((best, c) => Math.abs(c[0] - value) < Math.abs(best[0] - value) ? c : best)[0];
  }
  function bind($, save, symbols) {
    const rows = [
      ['ramLimit', 'ramEnabled', 'ramGB', 2],
      ['cpuLimit', 'cpuEnabled', 'cpu', 2],
      ['performanceSleep', 'sleepEnabled', 'sleepMinutes', 15]
    ].map(([id, toggle, key, value]) => ({ group: $('#' + id), toggle: $('#' + toggle), key, value, choices: [], enabled: false }));
    function paint(row, editing = false) {
      const selected = nearest(row.choices, row.value), label = row.choices.find(c => c[0] === selected)[1];
      row.group.setAttribute('aria-disabled', String(!row.enabled));
      row.group.hidden = row.label.hidden = !row.enabled;
      const n = row.valueNode, min = row.choices[0][0], max = row.choices.at(-1)[0];
      for (const [key, value] of Object.entries({ 'aria-valuenow': selected, 'aria-valuetext': label, 'aria-valuemin': min, 'aria-valuemax': max })) n.setAttribute(key, String(value));
      n.tabIndex = row.enabled ? 0 : -1;
      if (row.key === 'ramGB') {
        n.min = String(min); n.max = String(max); n.disabled = !row.enabled;
        if (editing || n.ownerDocument.activeElement !== n) n.value = String(selected);
      } else n.textContent = label;
      for (const [button, bound] of [[row.up, max], [row.down, min]]) {
        button.disabled = !row.enabled; button.tabIndex = row.enabled ? 0 : -1;
        button.setAttribute('aria-disabled', String(!row.enabled || selected === bound));
      }
      row.toggle.checked = row.enabled;
    }
    function choose(row, value) {
      if (!row.enabled || !Number.isFinite(value)) return;
      const selected = nearest(row.choices, value), changed = row.value !== selected;
      row.value = selected; paint(row, true);
      if (changed) save(row.key, selected);
    }
    function move(row, step) {
      const raw = row.key === 'ramGB' ? row.valueNode.value.trim() : '';
      const value = raw && Number.isFinite(Number(raw)) ? Number(raw) : row.value;
      const index = row.choices.findIndex(c => c[0] === nearest(row.choices, value));
      choose(row, row.choices[Math.max(0, Math.min(row.choices.length - 1, index + step))][0]);
    }
    for (const row of rows) {
      const doc = row.group.ownerDocument, ram = row.key === 'ramGB';
      row.label = row.group.previousElementSibling;
      row.label.classList.add('performance-value-label');
      row.group.setAttribute('role', 'group');
      row.valueNode = doc.createElement(ram ? 'input' : 'span');
      row.valueNode.className = 'performance-value'; row.valueNode.setAttribute('role', 'spinbutton');
      row.valueNode.setAttribute('aria-label', row.group.getAttribute('aria-label'));
      const children = [row.valueNode];
      if (ram) {
        row.valueNode.type = 'number'; row.valueNode.step = '1'; row.valueNode.inputMode = 'numeric';
        const unit = doc.createElement('span'); unit.textContent = 'GB'; unit.setAttribute('aria-hidden', 'true'); children.push(unit);
        const commit = () => {
          const raw = row.valueNode.value.trim();
          if (raw && Number(raw) !== nearest(row.choices, row.value)) choose(row, Number(raw));
          paint(row, true);
        };
        row.valueNode.onchange = commit; row.valueNode.onblur = commit;
        row.valueNode.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } };
      }
      const arrows = doc.createElement('span'); arrows.className = 'performance-arrows';
      for (const [name, step] of [['up', 1], ['down', -1]]) {
        const b = doc.createElement('button'); b.type = 'button'; b.className = 'performance-' + name;
        b.setAttribute('aria-label', (step > 0 ? 'Increase ' : 'Decrease ') + row.group.getAttribute('aria-label').toLowerCase());
        b.onclick = () => move(row, step); row[name] = b; arrows.append(b);
      }
      row.group.replaceChildren(...children, arrows);
      row.group.onkeydown = e => {
        if (!row.enabled) return;
        const step = { ArrowUp: 1, ArrowDown: -1, PageUp: 5, PageDown: -5 }[e.key];
        if (!step && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        if (step) move(row, step); else choose(row, e.key === 'Home' ? row.choices[0][0] : row.choices.at(-1)[0]);
      };
      row.choices = ram ? ramChoices(16) : row.key === 'cpu' ? cpu : sleep;
      paint(row);
      row.toggle.onchange = () => {
        row.enabled = row.toggle.checked; paint(row, true);
        save(row.key, row.enabled ? row.value : row.key === 'cpu' ? false : 0);
      };
    }
    $('#ramLimitWarning').remove();
    return { icons(data) {
      symbols.addMasks(data);
      for (const row of rows) for (const name of ['up', 'down']) row[name].innerHTML = symbols.symbol('performance-' + name);
    }, update(status) {
      for (const row of rows) {
        if (row.key === 'ramGB') row.choices = ramChoices(status.totalGB);
        const value = status.limiter[row.key];
        row.enabled = !!value;
        // Retain saved legacy values until an owner adjusts the displayed nearest step.
        if (value) row.value = row.key === 'cpu' && value === true ? 2 : value;
        else if (!row.seen) row.value = nearest(row.choices, row.value);
        row.seen = true;
        paint(row);
      }
    } };
  }
  const api = { ramChoices, nearest, bind };
  if (typeof module === 'object') module.exports = api; else window.epochPerformanceChoices = api;
})();
