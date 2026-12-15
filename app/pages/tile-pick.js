// §198: drag a box over the page's picture; Pin sends it (in the page's CSS pixels), Escape or Cancel goes back.
'use strict';
(() => {
  const ink = document.getElementById('ink'), box = document.getElementById('box'), send = document.getElementById('send');
  let start = null, rect = null, sending = false;
  let ruler = false; // §200: the ruler measures the box and pins nothing
  const show = () => {
    box.hidden = !rect; if (rect) Object.assign(box.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' }); send.disabled = !rect || rect.width < 40 || rect.height < 30;
    if (ruler) document.getElementById('hint').textContent = rect ? `${rect.width} × ${rect.height} px · at ${rect.x}, ${rect.y}` : 'Drag to measure';
  };
  ink.addEventListener('pointerdown', e => { if (e.button !== 0) return; ink.setPointerCapture(e.pointerId); start = [e.offsetX, e.offsetY]; rect = null; show(); });
  ink.addEventListener('pointermove', e => {
    if (!start) return;
    const x = Math.min(start[0], e.offsetX), y = Math.min(start[1], e.offsetY);
    rect = { x: Math.round(x), y: Math.round(y), width: Math.round(Math.abs(e.offsetX - start[0])), height: Math.round(Math.abs(e.offsetY - start[1])) }; show();
  });
  const up = () => { start = null; };
  ink.addEventListener('pointerup', up); ink.addEventListener('pointercancel', up);
  const cancel = () => window.epochTile.done({ cancel: true });
  document.getElementById('cancel').onclick = cancel;
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } });
  document.getElementById('bar').onsubmit = async e => {
    e.preventDefault(); if (sending || send.disabled) return;
    sending = true; const r = await window.epochTile.done({ rect }); if (!r?.ok) sending = false;
  };
  window.epochTile.onShow(p => {
    document.getElementById('page').src = p.image;
    if (p.mode === 'ruler') { ruler = true; send.hidden = true; document.getElementById('cancel').textContent = 'Done'; document.title = 'Ruler'; show(); }
  });
  window.__tile = { set: r => { rect = r; show(); } };
})();
