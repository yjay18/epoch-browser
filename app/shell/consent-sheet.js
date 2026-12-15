// The existing prompt owns the queue and replies; this only gives long questions room to be read.
'use strict';
(() => {
  function permissions(text) {
    const reach = text.replace(/^add to Epoch\?\s*/i, '').replace(/^it can /i, '').replace(/^it needs /i, 'Needs ');
    const [sites, cookies] = reach.split(/, including /i);
    return [sites && sites[0].toUpperCase() + sites.slice(1), cookies && 'Read ' + cookies].filter(Boolean);
  }
  const needsSheet = (p, width, available) => p?.kind === 'mcp-upload' || p?.kind === 'extension' && p.choices.some(c => c.id === 'add') ||
    p?.kind === 'permission' && p.choices?.some(c => c.id.startsWith('src:')) ||
    p?.text?.includes('\n') || width > available;
  if (typeof module === 'object') { module.exports = { permissions, needsSheet }; return; }
  if (new URLSearchParams(location.search).get('surface') || isRail || isSplit) return;
  const css = el('link'); css.rel = 'stylesheet'; css.href = 'consent-sheet.css'; document.head.append(css);
  const trigger = el('button', 'btn quiet'); trigger.id = 'consentTrigger'; trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'dialog'); trigger.setAttribute('aria-controls', 'prompt');
  trigger.onclick = () => [...promptChoices.querySelectorAll('button')].find(b => shownPrompt && b.dataset.choice === shownPrompt.safe)?.focus();
  const parent = promptEl.parentNode, next = promptEl.nextSibling;
  let current = null, meta = null, sheet = false, exit = 0;
  function restore() {
    if (!sheet) return;
    meta?.remove(); meta = null;
    promptEl.classList.remove('consent-sheet', 'consent-install');
    for (const a of ['aria-labelledby', 'aria-describedby']) promptEl.removeAttribute(a);
    promptEl.setAttribute('role', 'group');
    parent.insertBefore(promptEl, next); trigger.remove(); sheet = false;
  }
  function place() {
    if (!sheet) return;
    const b = term.getBoundingClientRect(), w = Math.min(460, innerWidth - 24);
    promptEl.style.left = Math.max(12, Math.min(b.left, innerWidth - w - 12)) + 'px';
  }
  function sync(p) {
    clearTimeout(exit);
    if (!p && sheet) {
      current = null; syncOverlay();
      exit = setTimeout(() => { restore(); promptEl.style.left = ''; }, motionDuration('--t-quick'));
      return;
    }
    const focus = promptEl.contains(document.activeElement) ? document.activeElement : null;
    restore(); current = p;
    if (!p || !needsSheet(p, promptText.scrollWidth, promptText.clientWidth)) {
      promptEl.style.left = ''; syncOverlay();
      if (p) focus?.focus({ preventScroll: true });
      return;
    }
    sheet = true; trigger.textContent = p.kind === 'extension' ? 'Review extension' : p.kind === 'recovery' ? 'Recover tabs' : p.kind === 'signin-import' ? 'Review sign-in' : 'Review request';
    parent.insertBefore(trigger, next); document.body.append(promptEl);
    promptEl.classList.add('consent-sheet'); promptEl.setAttribute('role', 'dialog'); promptEl.setAttribute('aria-describedby', 'promptText');
    if (p.kind === 'extension' && p.choices.some(c => c.id === 'add')) {
      promptEl.classList.add('consent-install');
      meta = el('div', 'consent-details');
      const head = el('div', 'consent-heading'), glyph = el('span', 'consent-icon'), title = el('div');
      window.epochPanelPresets.addMasks(p.symbols);
      glyph.innerHTML = window.epochPanelPresets.symbol('consent-extension');
      if (/^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(p.icon || '') && p.icon.length <= 256 * 1024) {
        const img = el('img'); img.alt = ''; img.width = img.height = 32;
        img.onload = () => glyph.replaceChildren(img); img.src = p.icon;
      }
      const name = el('strong', null, p.origin), question = el('span', null, 'Add to Epoch?');
      title.id = 'consentHeading'; title.append(name, question); head.append(glyph, title);
      const list = el('ul', 'consent-permissions');
      for (const text of permissions(p.text)) list.append(el('li', null, text));
      meta.append(head, list); promptEl.prepend(meta); promptEl.setAttribute('aria-labelledby', title.id);
    } else promptEl.setAttribute('aria-labelledby', 'promptText');
    trigger.setAttribute('aria-expanded', 'true'); place(); syncOverlay(); focus?.focus({ preventScroll: true });
  }
  promptEl.addEventListener('keydown', e => {
    if (!sheet || e.isComposing || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.key) ||
        (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') && e.key !== 'Tab') return;
    const buttons = [...promptChoices.querySelectorAll('button, select, input')].filter(n => !n.disabled), i = buttons.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'Tab' && e.shiftKey;
    const grid = current?.kind === 'permission' && current.safe === 'dismiss' && buttons.length === 4 && !promptChoices.querySelector('select');
    const stride = grid && (e.key === 'ArrowDown' || e.key === 'ArrowUp') ? 2 : 1;
    buttons[(i + (back ? -stride : stride) + buttons.length) % buttons.length]?.focus();
  });
  window.epochConsent = { sync, open: () => sheet && !promptEl.hidden };
  addEventListener('resize', () => sync(current));
  epoch.on('layout:update', place);
  sync(shownPrompt);
})();
