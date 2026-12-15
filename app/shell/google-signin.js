// A failed Google sign-in has one owner action, scoped to the active tab.
(() => {
  if (epoch.platform === 'win32') return;
  const bar = document.createElement('div'); bar.id = 'googleSignInBar'; bar.hidden = true;
  bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Google sign-in');
  const dots = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  dots.setAttribute('viewBox', '0 0 14 14'); dots.setAttribute('aria-hidden', 'true');
  for (const [x, y] of [[3, 3], [7, 3], [11, 3], [3, 7], [11, 7], [3, 11], [7, 11], [11, 11]]) {
    const c = document.createElementNS(dots.namespaceURI, 'circle'); c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', '.8'); dots.append(c);
  }
  const button = document.createElement('button'); button.type = 'button'; button.className = 'gsi-import';
  button.textContent = 'Review Google sign-in from Chrome…';
  button.setAttribute('aria-haspopup','dialog');
  const status = document.createElement('span'); status.setAttribute('role', 'status'); status.hidden = true;
  bar.append(dots, button, status); document.getElementById('term').append(bar);
  let tabId = null, dismissed = null, seq = 0, importing = false, reviewId = null;
  epoch.on('prompt:ask', p => {
    if (importing && p.kind === 'signin-import') reviewId = p.id;
  });
  epoch.on('prompt:settled', p => {
    if (p.id !== reviewId) return;
    reviewId = null;
    if (p.choice === 'import') { status.hidden = false; status.textContent = 'Importing…'; }
  });
  async function refresh() {
    const n = ++seq, r = await epoch.googleSignIn.state(); if (n !== seq || !r.ok) return;
    if (r.tabId !== tabId) { dismissed = null; status.hidden = true; status.textContent = ''; }
    tabId = r.tabId; bar.hidden = !r.rejected || dismissed === tabId;
  }
  button.addEventListener('click', async () => {
    if (importing) return;
    importing = true; button.disabled = true; const id = tabId;
    let cancelled = false;
    status.hidden = true; status.textContent = '';
    try {
      const r = await epoch.googleSignIn.import(id);
      if (id === tabId) {
        cancelled = r.error === 'cancelled';
        status.hidden = r.ok || cancelled;
        status.textContent = status.hidden ? '' : r.message || 'Google sign-in could not be imported';
      }
    } finally {
      importing = false; reviewId = null; button.disabled = false; await refresh();
      if (cancelled && tabId === id && !bar.hidden && !bar.closest('.prompting') && document.activeElement === document.body)
        button.focus({ preventScroll:true });
    }
  });
  bar.addEventListener('keydown', e => {
    // stopPropagation: the shell's window Escape handler would otherwise blur the address field again
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismissed = tabId; bar.hidden = true; document.getElementById('cmd').focus(); }
    else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); button.focus(); }
  });
  // A tab's native tooltip drops into this row and covered the action: tab titles stay quiet while it shows.
  const tabs = document.getElementById('tabs');
  tabs.addEventListener('pointerover', e => {
    const t = !bar.hidden && e.target.closest('[title]');
    if (t && tabs.contains(t)) { t.dataset.gsiTitle = t.title; t.removeAttribute('title'); }
  }, true);
  tabs.addEventListener('pointerout', e => {
    const t = e.target.closest('[data-gsi-title]');
    if (t) { if (!t.title) t.title = t.dataset.gsiTitle; delete t.dataset.gsiTitle; }
  }, true);
  epoch.on('tabs:update', refresh); epoch.on('tab:active', refresh); refresh();
})();
