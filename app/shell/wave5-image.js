// Shell-only result card; page/model strings are text nodes and every action carries the main-owned token.
'use strict';
(() => {
  const node = (tag, id, text) => { const n = document.createElement(tag); if (id) n.id = id; if (text) n.textContent = text; return n; };
  const pop = node('section', 'imagePopover'); pop.className = 'epoch-floating'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Image question'); pop.setAttribute('aria-modal', 'true');
  const head = node('div'); head.className = 'image-head epoch-card-header'; const icon = node('i'), title = node('strong', 'imageTitle'), closeButton = node('button', 'imageClose', '×'); icon.className = 'epoch-card-glyph'; closeButton.className = 'epoch-close'; closeButton.title = 'Close (Esc)'; closeButton.setAttribute('aria-label', 'Close'); head.append(icon, title, closeButton);
  const preview = node('img', 'imagePreview'); preview.alt = 'Selected image'; preview.hidden = true;
  const form = node('form', 'imageAsk'), input = node('input', 'imageQuestion'); input.maxLength = 4000; input.placeholder = 'Ask about this image'; input.autocomplete = 'off'; input.setAttribute('aria-label', 'Ask about this image');
  const submit = node('button', 'imageSubmit', 'Ask'); submit.className = 'epoch-primary'; submit.type = 'submit'; form.append(input, submit);
  const answer = node('div', 'imageAnswer'), rows = node('ol', 'imageRows'), actions = node('div', 'imageActions'), message = node('p', 'imageMessage'); message.setAttribute('role', 'status');
  for (const [action, text] of [['ocr', 'Copy text'], ['copy', 'Copy image'], ['save', 'Save image…'], ['frame', 'Frame'], ['annotate', 'Annotate'], ['chat', 'Continue in chat']]) { const b = node('button', null, text); b.type = 'button'; b.dataset.action = action; if (action === 'chat') b.className = 'epoch-primary'; b.onclick = () => act(action); actions.append(b); }
  pop.append(head, preview, form, answer, rows, actions, message); document.body.append(pop);
  let token = '', seq = 0, anchor = { x: 12, y: 12 };
  function place() { if (pop.dataset.mode === 'describe') { pop.style.left = 'auto'; pop.style.right = '16px'; pop.style.top = '88px'; pop.style.maxHeight = Math.max(120, innerHeight - 104) + 'px'; return; } pop.style.right = 'auto'; const x = Math.max(12, Math.min(window.innerWidth - 372, Number(anchor.x) || 12)), y = Math.max(12, Math.min(window.innerHeight - 360, Number(anchor.y) || 12)); pop.style.left = x + 'px'; pop.style.top = y + 'px'; pop.style.maxHeight = Math.max(120, window.innerHeight - y - 12) + 'px'; }
  async function act(action, question) { if (!token) return; const turn = seq; if (action === 'ask' || action === 'ocr') submit.disabled = true; try { const r = await epoch.image.action(token, action, question); if (turn !== seq) return; if (!r.ok || r.message) message.textContent = r.message || r.error; } finally { if (turn === seq) submit.disabled = false; } }
  function close() { const was = token; token = ''; seq++; pop.hidden = true; preview.removeAttribute('src'); answer.textContent = ''; rows.replaceChildren(); syncOverlay(); if (was) epoch.image.action(was, 'close'); }
  closeButton.onclick = close; form.onsubmit = e => { e.preventDefault(); act('ask', input.value); };
  epoch.on('image:card', data => {
    if (data.closed) { close(); return; }
    if (data.title) {
      seq++; token = data.token; title.textContent = data.title; input.value = ''; answer.textContent = ''; message.textContent = ''; rows.replaceChildren(); preview.hidden = true; submit.disabled = false;
      if (data.glyphs) window.epochPanelPresets.addMasks(data.glyphs); icon.innerHTML = window.epochPanelPresets.symbol('capture');
      pop.dataset.mode = data.mode; const image = data.mode !== 'describe'; form.hidden = actions.hidden = !image; pop.hidden = false;
      // §178: Annotate only where drawings work; AI parts only where AI is on
      if (image) { form.hidden = data.ai === false; for (const b of actions.children) b.hidden = b.dataset.action === 'annotate' ? data.annotate === false : ['ocr', 'chat'].includes(b.dataset.action) && data.ai === false; }
      anchor = { x: data.x, y: data.y }; place(); syncOverlay(); if (image) input.focus();
    }
    if (data.token !== token) return;
    if (data.thumbnail) { preview.src = data.thumbnail; preview.hidden = false; }
    if (typeof data.answer === 'string') answer.textContent = data.answer;
    if (data.streaming !== undefined) { answer.dataset.streaming = String(data.streaming); submit.disabled = data.streaming; }
    if (typeof data.message === 'string') message.textContent = data.message;
    if (Array.isArray(data.rows)) rows.replaceChildren(...data.rows.map(r => { const li = node('li', null, r.text); li.value = r.n; return li; }));
  });
  pop.addEventListener('keydown', e => { if (e.key !== 'Tab') return; const list = [...pop.querySelectorAll('input,button')].filter(n => !n.disabled && n.offsetParent !== null); if (!list.length) return; const i = list.indexOf(document.activeElement); e.preventDefault(); list[(i + (e.shiftKey ? list.length - 1 : 1)) % list.length].focus(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(); }); window.addEventListener('pagehide', close);
  window.addEventListener('resize', () => { if (!pop.hidden) place(); });
  window.epochImages = { close, state: () => ({ open: !pop.hidden, token }) };
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', renderTabs, { once: true }); else renderTabs();
})();
