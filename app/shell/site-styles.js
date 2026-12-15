// Trusted bar controls. The draft never places its own Keep button inside an untrusted page.
'use strict';
(() => {
  let request = 0, draftId, ownerTarget, comparing = false;
  const compare = document.createElement('button');
  compare.id = 'siteStyleCompare'; compare.className = 'tk'; compare.textContent = 'Compare';
  $('#siteStyleDraft').append(compare);
  const target = () => { const t = active(); return t && { tabId: t.id, url: t.url }; };
  const matches = p => p && activeId === p.tabId && active()?.url === p.url;
  function render(s) {
    draftId = s?.draftId; ownerTarget = s?.target || (s ? { tabId: s.tabId, url: s.url } : null); comparing = !!s?.comparing;
    $('#siteStyleDraft').dataset.url = ownerTarget?.url || '';
    compare.setAttribute('aria-pressed', String(comparing));
    $('#siteStyleDraft').hidden = !s?.draft || !s?.applied;
    $('#siteStyleSaved').hidden = !s?.saved;
    $('#siteStyleEnabled').value = s?.enabled ? 'on' : 'off';
    $('#siteStyleEnabled').disabled = !!s?.draft;
  }
  async function refresh() {
    const p = target(), seq = ++request;
    if (!p || ownerTarget && ownerTarget.tabId !== p.tabId && !comparing) render(null);
    if (!p) return;
    const s = await call(epoch.siteStyles.state(p));
    if (seq === request && matches(p)) render(s.ok ? s : null);
  }
  async function resolve(op) {
    const p = ownerTarget || target(); if (!p) return;
    const r = await call(epoch.siteStyles.resolve(p, op, ['keep', 'undo', 'compare'].includes(op) ? draftId : undefined));
    if (!r.ok) echo(errText(r));
    refresh();
  }
  compare.onclick = () => resolve('compare');
  $('#siteStyleDraft').addEventListener('keydown', e => {
    const buttons = [...$('#siteStyleDraft').querySelectorAll('button')], at = buttons.indexOf(document.activeElement);
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault(); e.stopPropagation(); buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (at + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length].focus();
    } else if (e.key === 'Escape' && comparing) { e.preventDefault(); e.stopPropagation(); resolve('compare'); }
  });
  $('#siteStyleKeep').onclick = () => resolve('keep');
  $('#siteStyleUndo').onclick = () => resolve('undo');
  $('#siteStyleRemove').onclick = () => resolve('remove');
  $('#siteStyleEnabled').onchange = e => resolve(e.target.value);
  epoch.on('site-styles:update', s => { if (matches(s) || comparing && s?.tabId === ownerTarget?.tabId) refresh(); });
  epoch.on('tabs:update', refresh); epoch.on('tab:active', refresh); refresh();
})();
