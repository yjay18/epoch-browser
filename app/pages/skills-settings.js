(() => {
  'use strict';
  const api = window.epochInternal;
  if (!api?.skills) return;
  const root = document.getElementById('skillList');
  if (!root) return;
  const el = (tag, text) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    return n;
  };
  async function load() {
    const r = await api.skills.list();
    if (!r.ok) return;
    root.replaceChildren(
      ...r.skills.map(s => {
        const row = el('div');
        row.className = 'skill-row';
        row.append(el('span', s.label || s.name), el('small', s.routine ? 'Routine' : s.builtin ? 'Built in · read-only' : 'Plugin'));
        if (!s.builtin) {
          const details = el('details');
          details.append(el('summary', 'Allowed APIs'));
          const inputs = [];
          for (const name of s.apis) {
            const label = el('label'),
              check = el('input');
            check.type = 'checkbox';
            check.checked = s.approved.includes(name);
            check.value = name;
            inputs.push(check);
            label.append(check, ' ' + name);
            details.append(label);
          }
          const save = el('button', 'Save permissions');
          save.className = 'btn';
          save.onclick = async () => {
            const r = await api.skills.approve(
              s.id,
              inputs.filter(i => i.checked).map(i => i.value)
            );
            document.getElementById('skillStatus').textContent = r.ok ? 'Saved' : r.message || r.error;
          };
          details.append(save);
          row.append(details);
        }
        return row;
      })
    );
  }
  api.on('plugins:update', load);
  load();
})();
