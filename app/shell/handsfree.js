// Compact hands-free floating control. Only trusted clicks send Yes, No or End back to main.
'use strict';
(() => {
  const api = window.epochHandsFree;
  const $ = id => document.getElementById(id);
  const LABELS = { listening: 'Listening', standby: 'Standby', speaking: 'Speaking', working: 'Working', thinking: 'Working', confirm: 'Working' };
  let token = null;
  function render(state) {
    if (!state || !state.active) return;
    const pending = state.pending && typeof state.pending.token === 'string' ? state.pending : null;
    token = pending ? pending.token : null;
    const phase = pending ? 'confirm' : (LABELS[state.phase] ? state.phase : 'working');
    $('handsFree').dataset.phase = phase;
    $('hfState').textContent = LABELS[state.phase] || 'Working';
    $('hfMic').hidden = state.micOn !== true;
    $('hfConfirm').hidden = !pending;
    $('hfQuestion').textContent = pending ? String(pending.text || '') : '';
  }
  $('hfEnd').addEventListener('click', e => { if (e.isTrusted) api.end(); });
  $('hfYes').addEventListener('click', e => {
    if (!e.isTrusted || !token) return;
    const current = token; token = null; $('hfConfirm').hidden = true;
    api.confirm(current, true);
  });
  $('hfNo').addEventListener('click', e => {
    if (!e.isTrusted || !token) return;
    const current = token; token = null; $('hfConfirm').hidden = true;
    api.confirm(current, false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); api.end(); }
  });
  api.onLook?.(look => { document.body.classList.toggle('light', look?.scheme === 'light'); });
  api.onState(render);
  api.state().then(render).catch(() => {});
})();
