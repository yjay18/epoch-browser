// Structured main-owned cards only. Reply Markdown cannot create a permission control.
'use strict';
(() => {
  const node = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
  window.DotChatConsent = {
    render(message, chatId, previous) {
      return (message.consentCards || []).map(card => {
        const old = previous?.querySelector(`[data-consent="${CSS.escape(card.id)}"]`);
        if (old && old.dataset.answer === (card.answer || '')) return old;
        const box = node('section', 'chat-consent'); box.dataset.consent = card.id; box.dataset.answer = card.answer || '';
        box.setAttribute('aria-label', 'Dot: ' + card.question);
        const header = node('div', 'chat-consent-header'); header.append(node('strong', '', 'Dot'));
        if (card.origin) header.append(node('span', 'mono', card.origin));
        if (card.tainted) header.append(node('span', 'chat-consent-chip', 'Web content'));
        box.append(header);
        if (card.icon) { const img = node('img', 'chat-consent-icon'); img.alt = ''; img.src = card.icon; box.append(img); }
        box.append(node('div', 'chat-consent-question', card.question));
        if (card.reason) box.append(node('div', 'chat-consent-reason', card.reason));
        if (card.detail) { const code = node('pre', 'chat-consent-detail mono', card.detail); code.tabIndex = 0; code.setAttribute('aria-label', 'Action details'); box.append(code); }
        if (card.answer) box.append(node('span', 'chat-consent-answer mono', card.answer));
        else {
          const actions = node('div', 'chat-consent-actions');
          async function answer(yes) {
            for (const b of actions.children) b.disabled = true;
            try {
              const r = await window.dotChat.consent(chatId, message.id, card.id, yes);
              if (!r.ok) { box.append(node('span', 'err', 'Card expired')); }
            } catch { box.append(node('span', 'err', 'Could not answer')); }
            document.getElementById('input').focus();
          }
          for (const [label, yes] of [['Yes', true], ['No', false]]) {
            const b = node('button', 'btn small' + (yes ? ' consent-yes' : ''), label); b.type = 'button';
            b.onclick = e => { if (e.isTrusted) answer(yes); }; actions.append(b);
          }
          box.append(actions);
          box.onkeydown = e => {
            if (e.key === 'Escape' && e.isTrusted) { e.preventDefault(); e.stopPropagation(); answer(false); }
            if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
              const buttons = [...actions.children], i = buttons.indexOf(document.activeElement);
              if (i >= 0) { e.preventDefault(); buttons[(i + 1) % buttons.length].focus(); }
            }
          };
        }
        if (!old) window.DotPageMotion?.animate(box, [{ opacity: 0, transform: 'translateY(4px) scale(.98)' }, { opacity: 1, transform: 'none' }], '--t-base');
        return box;
      });
    }
  };
})();
