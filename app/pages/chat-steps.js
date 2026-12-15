// One disclosure above each tool-using answer; its open state belongs only to this DOM node.
'use strict';
window.EpochChatSteps = {
  render(message, previous) {
    const steps = window.EpochToolSteps.rows(message);
    if (!steps.length) return null;
    const old = previous?.querySelector('.tool-steps');
    if (old && old.dataset.streaming === String(!!message.streaming) && old.dataset.steps === JSON.stringify(steps)) return old;
    const el = (tag, cls, text) => { const node = document.createElement(tag); node.className = cls; if (text) node.textContent = text; return node; };
    const block = el('section', 'tool-steps mono'), button = el('button', 'tool-steps-toggle'), icon = el('span', 'tool-steps-chevron');
    block.dataset.streaming = String(!!message.streaming); block.dataset.steps = JSON.stringify(steps);
    button.type = 'button'; icon.setAttribute('aria-hidden', 'true');
    window.epochPanelPresets.addMasks(message.stepSymbols);
    icon.innerHTML = window.epochPanelPresets.symbol('steps-chevron');
    button.append(icon, el('span', '', window.EpochToolSteps.summary(steps)));
    const wrap = el('div', 'tool-steps-wrap'), list = el('ol', 'tool-steps-list');
    list.id = 'tool-steps-' + message.id; button.setAttribute('aria-controls', list.id);
    const live = !!message.streaming, visible = live ? steps.slice(-4) : steps;
    if (live && steps.length > 4) list.append(el('li', 'tool-steps-earlier', '+' + (steps.length - 4) + ' earlier'));
    visible.forEach((step, i) => {
      const row = el('li', 'tool-step', window.EpochToolSteps.label(step)); row.tabIndex = -1; row.dataset.kind = step.kind; row.dataset.state = step.state;
      if (live && i === visible.length - 1) { row.classList.add('tool-step-current'); row.prepend(el('span', 'dots')); }
      list.append(row);
    });
    wrap.append(list); block.append(button, wrap);
    let open = live || old?.dataset.streaming === 'false' && old?.dataset.open === 'true';
    const setOpen = value => { open = value; block.dataset.open = String(open); button.setAttribute('aria-expanded', String(open)); wrap.inert = !open; wrap.setAttribute('aria-hidden', String(!open)); };
    button.onclick = () => { if (!live) setOpen(!open); };
    button.setAttribute('aria-disabled', String(live));
    block.onkeydown = event => {
      const items = [...list.children].filter(n => n.classList.contains('tool-step'));
      if (event.key === 'Escape') { event.preventDefault(); if (!live && open) { setOpen(false); button.focus(); } else document.getElementById('input').focus(); }
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowRight', 'ArrowLeft'].includes(event.key)) {
        event.preventDefault();
        if (event.key === 'ArrowLeft') { if (!live) setOpen(false); button.focus(); return; }
        if (!open) setOpen(true);
        const at = items.indexOf(event.target);
        items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus();
      }
    };
    setOpen(open);
    return block;
  }
};
