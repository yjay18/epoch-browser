'use strict';
const api = window.epochSelection, area = document.getElementById('area'), hint = document.getElementById('hint');
const cancel = document.getElementById('cancel'), instruction = hint.textContent;
let start = null, committing = false, probing = false, queued = null, generation = 0;
const box = r => {
  area.hidden = !r;
  if (r) for (const k of ['x', 'y', 'width', 'height']) area.style[{ x:'left', y:'top' }[k] || k] = r[k] + 'px';
};
api.onShow(p => {
  document.getElementById('page').src = p.image;
  // A docked request already has a visible Cancel button beside the draft.
  cancel.hidden = !!p.docked;
  document.getElementById('escape').hidden = !p.docked;
});
function resetPointer() {
  start = queued = null;
  ++generation;
  document.body.classList.remove('dragging');
}
function drag(e) {
  const dx = e.clientX - start.x, dy = e.clientY - start.y;
  if (Math.hypot(dx, dy) <= 4) return null;
  return { x:Math.min(start.x, e.clientX), y:Math.min(start.y, e.clientY), width:Math.abs(dx), height:Math.abs(dy) };
}
// Keep just the newest hover while a page inspection is in flight. A late
// outline must never replace a drag or reappear after leaving the view.
async function probe() {
  if (probing) return;
  probing = true;
  try {
    while (queued) {
      const point = queued, token = generation; queued = null;
      const result = await api.pick(point).catch(() => null);
      if (token === generation && !queued) box(result?.ok ? result.rect : null);
    }
  } finally { probing = false; }
}
document.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !e.isPrimary || committing || start || cancel.contains(e.target)) return;
  resetPointer();
  start = { x:e.clientX, y:e.clientY, id:e.pointerId };
  document.body.setPointerCapture(e.pointerId);
  hint.textContent = instruction; hint.classList.remove('error');
});
document.addEventListener('pointermove', e => {
  if (committing || !e.isPrimary) return;
  if (start) {
    if (start.id !== e.pointerId) return;
    const rect = drag(e);
    document.body.classList.toggle('dragging', !!rect);
    box(rect); return;
  }
  if (cancel.contains(e.target)) { resetPointer(); box(null); return; }
  queued = { x:e.clientX, y:e.clientY }; probe();
});
function lost(e) {
  if (start?.id === e.pointerId) { resetPointer(); box(null); }
}
document.addEventListener('pointercancel', lost);
document.addEventListener('lostpointercapture', lost);
document.documentElement.addEventListener('pointerleave', () => {
  if (!start && !committing) { resetPointer(); box(null); }
});
document.addEventListener('pointerup', async e => {
  if (start?.id !== e.pointerId) return;
  const rect = drag(e);
  resetPointer(); committing = true;
  if (rect) box(rect);
  const wait = setTimeout(() => { hint.textContent = 'Checking selection…'; }, 250);
  const result = await api.pick({ x:e.clientX, y:e.clientY, ...(rect ? { rect } : {}), commit:true }).catch(() => null);
  clearTimeout(wait);
  if (!result?.ok) {
    committing = false; box(null);
    hint.textContent = result?.message || 'Choose content outside fields';
    hint.classList.add('error');
  }
});
function dismiss() { resetPointer(); api.pick({ cancel:true }).catch(() => {}); }
cancel.addEventListener('click', dismiss);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); dismiss(); }
});
