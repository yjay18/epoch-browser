'use strict';
const node = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
async function loadResume() {
  const r = await window.dotResume.list(), root = document.getElementById('states'); root.replaceChildren();
  if (!r.ok) { document.getElementById('resumeStatus').textContent = r.message || 'Could not load sessions'; return; }
  if (!r.items.length) root.append(node('p', 'No past sessions yet', 'sub'));
  for (const state of r.items) {
    const section = node('section'), date = new Date(state.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' });
    section.append(node('h2', `${state.name} · ${date} · ${state.state.tabs.length} tabs`));
    const list = node('ul', '', 'rows resume-tabs'), selected = new Set();
    state.state.tabs.forEach((tab, i) => {
      const li = node('li'), label = node('label'), check = node('input'); check.type = 'checkbox'; check.onchange = () => check.checked ? selected.add(i) : selected.delete(i);
      label.append(check);
      if (tab.favicon?.startsWith('data:image/')) { const icon = node('img'); icon.src = tab.favicon; icon.alt = ''; label.append(icon); }
      const title=node('span',tab.title||tab.url);title.title=tab.title||tab.url;label.append(title); li.append(label); list.append(li);
    });
    const actions = node('div', '', 'actions');
    for (const [mode, title] of [['replace', 'Replace current space'], ['new', 'Open as new space'], ['selected', 'Open selected tabs']]) {
      const button = node('button', title, 'btn'); button.type = 'button'; button.onclick = async () => {
        if (mode === 'replace' && button.dataset.confirm !== 'yes') { button.dataset.confirm = 'yes'; button.textContent = 'Replace now'; return; }
        button.disabled = true;
        const result = await window.dotResume.apply(state.id, mode, [...selected]);
        document.getElementById('resumeStatus').textContent = result.ok ? 'Session opened' : result.message || 'Could not resume'; button.disabled = false;
      }; actions.append(button);
    }
    section.append(list, actions); root.append(section);
  }
  window.DotPageMotion?.rows(root);
}
loadResume();
