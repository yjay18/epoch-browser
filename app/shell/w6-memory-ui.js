// Shared process totals and the task page use the existing shell theme and controls.
'use strict';
(() => {
  const groups = ['Tabs', 'Epoch', 'Panels', 'Extensions'];
  const node = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const css = node('link'); css.rel = 'stylesheet'; css.href = 'w6-memory.css'; document.head.append(css);
  function breakdown(value) {
    if (!value) return;
    let line = document.getElementById('memoryBreakdown');
    if (!line) { const usage = document.getElementById('ramUsage'); if (!usage) return; line = node('p', 'memory-breakdown'); line.id = 'memoryBreakdown'; usage.after(line); }
    line.textContent = groups.map(g => `${g} ${Math.round(value[g] || 0)} MB`).join(' · ');
  }
  function tasks(page, items, options) {
    const focused = document.activeElement, focus = focused?.dataset.task, sortFocus = focused?.dataset.sort;
    const scroll = page.scrollTop, heading = node('header', 'wave2-heading'), title = node('h1', '', 'Task manager');
    const total = node('span', 'memory-total', Math.round(items.reduce((n, r) => n + (r.memory || 0), 0)) + ' MB total'); total.id = 'taskTotal';
    heading.append(title, total);
    const table = node('table', 'task-table memory-table'), thead = node('thead'), tr = node('tr');
    for (const [key, label] of [['title', 'Process'], ['kind', 'Type'], ['memory', 'Memory'], ['cpu', 'CPU %']]) {
      const th = node('th'), b = node('button', 'btn', label + (options.sort === key ? options.ascending ? ' ↑' : ' ↓' : ''));
      b.type = 'button'; b.dataset.sort = key; b.onclick = () => options.sortBy(key);
      th.setAttribute('aria-sort', options.sort === key ? options.ascending ? 'ascending' : 'descending' : 'none'); th.append(b); tr.append(th);
    }
    tr.append(node('th', '', '')); thead.append(tr); table.append(thead);
    for (const group of groups) {
      const rows = items.filter(r => (r.group || r.kind) === group).sort((a, b) => {
        const av = a[options.sort], bv = b[options.sort]; if (av == null) return bv == null ? 0 : 1; if (bv == null) return -1;
        return (typeof av === 'string' ? av.localeCompare(bv) : av - bv) * (options.ascending ? 1 : -1);
      });
      if (!rows.length) continue;
      const body = node('tbody'), header = node('tr', 'memory-group'), label = node('th'); label.colSpan = 5; label.scope = 'rowgroup';
      label.textContent = group + ' · ' + Math.round(rows.reduce((n, r) => n + (r.memory || 0), 0)) + ' MB'; header.append(label); body.append(header);
      for (const row of rows) {
        const tr = node('tr'); tr.dataset.id = row.id;
        for (const text of [row.title, row.kind, row.memory == null ? '—' : row.memory.toFixed(1) + ' MB' + (row.shared ? ' · shared' : ''), row.cpu == null ? '—' : row.cpu.toFixed(1)]) tr.append(node('td', '', text));
        const cell = node('td');
        if (row.canEnd && row.action) {
          const b = node('button', 'btn', row.action); b.type = 'button'; b.dataset.task = row.id;
          b.setAttribute('aria-label', row.action + ' · ' + row.title); b.onclick = async () => { b.disabled = true; await options.end(row.id); }; cell.append(b);
        }
        tr.append(cell); body.append(tr);
      }
      table.append(body);
    }
    page.replaceChildren(heading, table); page.scrollTop = scroll;
    if (focus || sortFocus) [...page.querySelectorAll('button')].find(b => focus ? b.dataset.task === focus : b.dataset.sort === sortFocus)?.focus();
    page.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); document.getElementById('cmd')?.focus(); return; }
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const buttons = [...page.querySelectorAll('button:not(:disabled)')], index = buttons.indexOf(document.activeElement);
      e.preventDefault(); buttons[(index + (['ArrowUp', 'ArrowLeft'].includes(e.key) ? buttons.length - 1 : 1)) % buttons.length]?.focus();
    };
  }
  window.EpochMemoryUI = { tasks, breakdown };
})();
