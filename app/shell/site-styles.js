// Trusted bar controls. The draft never places its own Keep button inside an untrusted page.
'use strict';
(() => {
  let request = 0, draftId;
  const target = () => { const t = active(); return t && { tabId: t.id, url: t.url }; };
  const matches = p => p && activeId === p.tabId && active()?.url === p.url;
  function render(s) {
    draftId = s?.draftId;
    $('#siteStyleDraft').hidden = !s?.draft || !s?.applied;
    $('#siteStyleSaved').hidden = !s?.saved;
    $('#siteStyleEnabled').value = s?.enabled ? 'on' : 'off';
    $('#siteStyleEnabled').disabled = !!s?.draft;
  }
  async function refresh() {
    const p = target(), seq = ++request; render(null);
    if (!p) return;
    const s = await call(dot.siteStyles.state(p));
    if (seq === request && matches(p) && s.ok) render(s);
  }
  async function resolve(op) {
    const p = target(); if (!p) return;
    const r = await call(dot.siteStyles.resolve(p, op, ['keep', 'undo'].includes(op) ? draftId : undefined));
    if (!r.ok) echo(errText(r));
    if (matches(p)) refresh();
  }
  $('#siteStyleKeep').onclick = () => resolve('keep');
  $('#siteStyleUndo').onclick = () => resolve('undo');
  $('#siteStyleRemove').onclick = () => resolve('remove');
  $('#siteStyleEnabled').onchange = e => resolve(e.target.value);
  dot.on('site-styles:update', s => { if (matches(s)) render(s); });
  dot.on('tabs:update', refresh); dot.on('tab:active', refresh); refresh();
})();
