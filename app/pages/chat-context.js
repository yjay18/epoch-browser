// Quiet context recovery inside the existing transcript; no page text or summary reaches this view.
'use strict';
window.EpochChatContext = {
  render(message, resume, previous, latest = true) {
    const nodes = [];
    if (message.summarized) {
      const line = document.createElement('p');
      line.className = 'context-summary page-read mono';
      line.textContent = 'Earlier steps summarized to keep going';
      if (!previous?.querySelector('.context-summary')) window.EpochPageMotion?.animate(line, [{ opacity: 0 }, { opacity: 1 }], '--t-base');
      nodes.push(line);
    }
    if (message.continueChat && !message.streaming && latest) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'context-continue btn small';
      button.textContent = 'Continue in a new chat';
      button.onclick = () => resume(button);
      button.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); document.getElementById('input').focus(); } };
      if (!previous?.querySelector('.context-continue')) window.EpochPageMotion?.animate(button, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], '--t-base');
      nodes.push(button);
    }
    return nodes;
  }
};
