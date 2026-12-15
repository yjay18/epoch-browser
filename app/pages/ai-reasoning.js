// Four choices shared by AI defaults and the composer's existing model menu.
'use strict';
window.EpochReasoning = (() => {
  const levels = ['auto', 'low', 'medium', 'high'];
  const label = level => level[0].toUpperCase() + level.slice(1);
  function control(value, save, name = 'Reasoning') {
    const row = document.createElement('div'), title = document.createElement('span'), group = document.createElement('div');
    row.className = 'reasoning-choice'; title.textContent = 'Reasoning'; group.setAttribute('role', 'group'); group.setAttribute('aria-label', name);
    for (const level of levels) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = label(level); button.dataset.reasoning = level;
      button.setAttribute('aria-pressed', String(level === value));
      button.onclick = async () => {
        const result = await save(level);
        if (result?.ok === false) return;
        group.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      };
      group.append(button);
    }
    group.onkeydown = e => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      const buttons = [...group.children], at = buttons.indexOf(e.target);
      e.preventDefault(); e.stopPropagation();
      buttons[e.key === 'Home' ? 0 : e.key === 'End' ? 3 : (at + (['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : -1) + 4) % 4].focus();
    };
    row.append(title, group); return row;
  }
  function picker(cat, provider, model, save) {
    const current = document.getElementById('chatReasoning');
    if (!cat?.providers.find(p => p.id === provider)?.models.find(m => m.id === model)?.reasoning) { current?.remove(); return; }
    if (current) { current.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.reasoning === cat.reasoning))); return; }
    const row = control(cat.reasoning || 'auto', save); row.id = 'chatReasoning';
    document.querySelector('#modelMenu .models').append(row);
  }
  function suffix(cat, provider, model) {
    return cat?.reasoning && cat.reasoning !== 'auto' && cat.providers.find(p => p.id === provider)?.models.find(m => m.id === model)?.reasoning ? ' · ' + label(cat.reasoning) : '';
  }
  return { control, picker, suffix };
})();
