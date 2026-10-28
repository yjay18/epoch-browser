'use strict';
const api = window.dotSelection, area = document.getElementById('area');
let start, dragging = false, hover = null, serial = 0, hovering = false;
const box = r => { area.hidden = !r; if (r) for (const k of ['x', 'y', 'width', 'height']) area.style[{ x: 'left', y: 'top' }[k] || k] = r[k] + 'px'; };
api.onShow(p => { document.getElementById('page').src = p.image; });
document.addEventListener('pointerdown', e => { if (e.button !== 0) return; start = { x: e.clientX, y: e.clientY }; document.body.setPointerCapture(e.pointerId); });
document.addEventListener('pointermove', async e => {
  if (start) { dragging = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4; if (dragging) box({ x: Math.min(start.x, e.clientX), y: Math.min(start.y, e.clientY), width: Math.abs(e.clientX - start.x), height: Math.abs(e.clientY - start.y) }); return; }
  if (hovering) return; // one page probe at a time; the next move picks up the pointer
  hovering = true; const n = ++serial, r = await api.pick({ x: e.clientX, y: e.clientY }).finally(() => { hovering = false; });
  if (n !== serial || start) return; hover = r.ok ? r.rect : null; box(hover);
});
document.addEventListener('pointerup', async e => {
  if (!start) return;
  const r = dragging ? { x: Math.min(start.x, e.clientX), y: Math.min(start.y, e.clientY), width: Math.abs(e.clientX - start.x), height: Math.abs(e.clientY - start.y) } : null;
  start = null; dragging = false; ++serial;
  const result = await api.pick({ x: e.clientX, y: e.clientY, ...(r ? { rect: r } : {}), commit: true });
  if (!result.ok) document.getElementById('hint').textContent = result.message || 'Choose content outside fields';
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); api.pick({ cancel: true }); } });
