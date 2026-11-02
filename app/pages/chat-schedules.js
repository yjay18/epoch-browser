// Structured schedule cards are main-owned; Markdown and page content can never create their actions.
'use strict';
(() => {
  const labels = { create_schedule: 'Save schedule', pause_schedule: 'Pause schedule', resume_schedule: 'Resume schedule', delete_schedule: 'Delete schedule', run_schedule_now: 'Run now' };
  const results = { saved: 'Schedule saved', cancelled: 'Cancelled', paused: 'Schedule paused', resumed: 'Schedule resumed', deleted: 'Schedule deleted', requested: 'Run requested · check the notification', expired: 'Card expired · ask again', finished: 'Run finished · view Runs', skipped: 'Run skipped · view Runs', failed: 'Run stopped · view Runs' };
  const node = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  window.DotChatSchedules = {
    render(message, chatId, previous) {
      return (message.scheduleCards || []).map(card => {
        const box = node('section', null, 'schedule-card'); box.dataset.token = card.token; box.setAttribute('aria-label', 'Schedule confirmation');
        const heading = node('div', null, 'schedule-heading'), icon = node('span', null, 'schedule-glyph');
        window.dotPanelPresets.addMasks(card.symbols); icon.innerHTML = window.dotPanelPresets.symbol('schedule');
        heading.append(icon, node('strong', card.name)); box.append(heading, node('p', card.goal), node('p', card.trigger, 'schedule-trigger mono'), node('p', card.caps, 'schedule-caps mono'), node('p', card.note, 'schedule-note'));
        if (card.tainted) box.append(node('p', 'Suggested from page content · check before saving', 'schedule-taint'));
        if (card.status !== 'pending') box.append(node('p', card.error || results[card.status] || 'Card expired · ask again', 'schedule-result mono'));
        if (card.status === 'saved') { const link = node('button', 'Saved · Open Schedules', 'btn small quiet'); link.type = 'button'; link.onclick = () => window.dotChat.schedules(); box.append(link); }
        if (card.status === 'pending') {
          const actions = node('div', null, 'schedule-actions'), error = node('p', null, 'schedule-error'); error.setAttribute('role', 'status');
          for (const [label, accept] of [[labels[card.action], true], ['Cancel', false]]) {
            const b = node('button', label, 'btn small' + (accept ? ' accent' : ' quiet')); b.type = 'button'; b.disabled = !!message.streaming;
            b.onclick = async e => {
              if (!e.isTrusted) return;
              actions.querySelectorAll('button').forEach(b => { b.disabled = true; });
              try {
                const r = await window.dotChat.schedule(chatId, message.id, card.token, accept);
                if (!r.ok) error.textContent = r.message || r.error;
              } catch { error.textContent = 'Could not update this schedule'; }
              document.getElementById('input').focus();
            };
            actions.append(b);
          }
          box.append(actions, error);
        }
        box.onkeydown = e => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); document.getElementById('input').focus(); }
          if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            const buttons = [...box.querySelectorAll('button:not(:disabled)')], index = buttons.indexOf(document.activeElement);
            if (index >= 0) { e.preventDefault(); buttons[(index + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length].focus(); }
          }
        };
        if (!previous?.querySelector(`[data-token="${CSS.escape(card.token)}"]`)) window.DotPageMotion?.animate(box, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], '--t-slow');
        return box;
      });
    }
  };
  window.dotChat.on?.('chat:update', d => { if (d?.kind === 'schedule-input') document.getElementById('scheduleThis').click(); });
  document.getElementById('scheduleThis').onclick = () => {
    document.getElementById('attachmentMenu').hidden = true; document.getElementById('addAttachment').setAttribute('aria-expanded', 'false');
    const input = document.getElementById('input'); input.value = 'Schedule: ' + input.value.replace(/^Schedule:\s*/i, '');
    input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); input.setSelectionRange(input.value.length, input.value.length);
  };
})();
