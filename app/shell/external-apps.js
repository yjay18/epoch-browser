// App links wait here for an owner action; a chip never expands or launches itself.
'use strict';
(() => {
  if (new URLSearchParams(location.search).has('rail')) return;
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'external-apps.css'; document.head.append(css);
  const sheet = document.createElement('section'); sheet.id = 'externalAppSheet'; sheet.className = 'epoch-floating'; sheet.hidden = true; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-labelledby', 'externalAppTitle');
  const head = document.createElement('div'); head.className = 'epoch-card-header';
  const glyph = document.createElement('i'); glyph.className = 'epoch-card-glyph';
  const title = document.createElement('strong'); title.id = 'externalAppTitle'; head.append(glyph, title);
  const site = document.createElement('p'), label = document.createElement('label'), remember = document.createElement('input'), text = document.createElement('span'); remember.type = 'checkbox'; remember.id = 'externalAppRemember'; label.append(remember, text);
  site.id = 'externalAppSite'; site.dir = 'ltr'; sheet.setAttribute('aria-describedby', site.id);
  const actions = document.createElement('div'); actions.className = 'external-app-actions';
  const cancel = document.createElement('button'), open = document.createElement('button'); cancel.type = open.type = 'button'; cancel.textContent = 'Cancel'; open.textContent = 'Open'; open.className = 'epoch-primary'; open.id = 'externalAppOpen'; actions.append(cancel, open);
  sheet.append(head, site, label, actions); document.body.append(sheet);
  const chip = document.createElement('button'); chip.id = 'externalAppChip'; chip.type = 'button'; chip.hidden = true; chip.setAttribute('aria-live', 'polite');
  const chipLabel = document.createElement('span'), chipAction = document.createElement('span'); chip.append(chipLabel, chipAction);
  const anchor = document.getElementById('commandButton'); anchor?.before(chip);
  let state, returnFocus;
  function anchorSheet() {
    const edge = anchor?.getBoundingClientRect().right || innerWidth - 12, bottom = document.body.classList.contains('bar-bottom');
    sheet.style.left = Math.max(12, Math.min(innerWidth - 12, edge) - sheet.offsetWidth) + 'px';
    sheet.style.transformOrigin = bottom ? '100% 100%' : '100% 0';
  }
  function render(next) {
    const old = state; state = next; sheet.hidden = true; chip.hidden = true;
    if (!next || next.closed) { syncOverlay(); if (old?.mode === 'sheet') returnFocus?.focus({ preventScroll: true }); return; }
    if (next.mode === 'sheet') {
      returnFocus = old?.mode === 'sheet' ? returnFocus : document.activeElement;
      title.textContent = 'Open “' + next.name + '”?';
      site.textContent = 'From ' + (next.origin || next.host);
      label.hidden = next.private; remember.checked = false;
      text.textContent = 'Always allow ' + next.scheme + ': links from this site';
      window.epochPanelPresets.addMasks(next.symbols); glyph.innerHTML = window.epochPanelPresets.symbol('external-app');
      sheet.hidden = false; anchorSheet(); syncOverlay(); cancel.focus({ preventScroll: true });
    } else {
      const notice = next.mode === 'notice';
      chipLabel.textContent = notice ? next.message : next.host;
      chipAction.hidden = notice; chipAction.textContent = notice ? '' : 'Open ' + next.name;
      chip.title = notice ? next.message : (next.origin || next.host) + ' · Open ' + next.name;
      chip.setAttribute('aria-label', chip.title);
      chip.disabled = notice; chip.hidden = false;
      syncOverlay();
    }
  }
  async function reply(yes) {
    if (!state?.token) return;
    const token = state.token; open.disabled = cancel.disabled = chip.disabled = true;
    try { const r = await epochExternalApps.reply(token, yes, !!(yes && state.mode === 'sheet' && !state.private && remember.checked)); if (state?.token === token) render(r.ok || r.error === 'expired' ? { closed: true } : { ...state, mode: 'notice', message: r.message || 'Could not open this app' }); }
    finally { open.disabled = cancel.disabled = false; }
  }
  cancel.onclick = () => reply(false); open.onclick = () => reply(true); chip.onclick = () => reply(true);
  remember.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); remember.checked = !remember.checked; } });
  sheet.addEventListener('keydown', e => {
    const buttons = [...sheet.querySelectorAll('button,input')].filter(b => !b.disabled && !b.closest('[hidden]'));
    if (e.key === 'Tab') { const i = buttons.indexOf(document.activeElement), next = (i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length; e.preventDefault(); buttons[next]?.focus(); }
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); (document.activeElement === open ? cancel : open).focus(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || !state?.token) return;
    // A background app link must not eat Escape in the bar or a different prompt.
    if (sheet.hidden && document.activeElement !== chip &&
        (document.activeElement !== document.body || !chip.checkVisibility())) return;
    e.preventDefault(); e.stopImmediatePropagation(); reply(false);
  }, true);
  document.addEventListener('mousedown', e => { if (!sheet.hidden && !e.target.closest('#externalAppSheet,#externalAppChip')) reply(false); });
  epoch.on('external-apps:update', render);
  let reading = false, again = false;
  async function refresh() {
    if (reading) { again = true; return; }
    reading = true;
    try {
      do {
        again = false;
        // A pushed offer or dismissal always supersedes an older state read.
        // In particular, never repaint a live sheet and reset Remember or focus.
        const before = state;
        const next = await epochExternalApps.state();
        if (state === before && next?.ok && (next.closed || next.token !== before?.token)) render(next);
      } while (again && !state?.closed);
    } finally { reading = false; }
  }
  epoch.on('tabs:update', () => { if (state?.token) void refresh(); });
  window.addEventListener('resize', () => { if (!sheet.hidden) anchorSheet(); });
  window.epochExternalAppsUI = { open: () => !sheet.hidden };
  void refresh();
})();
