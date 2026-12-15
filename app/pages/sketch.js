// §184: draw over the page's picture; Restyle sends the picture with the marks and what should change.
'use strict';
(() => {
  const img = document.getElementById('page'), ink = document.getElementById('ink'), c = ink.getContext('2d'), note = document.getElementById('note');
  const strokes = []; let live = null, sending = false;
  const size = () => { const r = devicePixelRatio || 1; ink.width = Math.round(innerWidth * r); ink.height = Math.round(innerHeight * r); paint(); };
  function line(g, s, k) { g.strokeStyle = '#ff5a1f'; g.lineWidth = 4 * k; g.lineCap = g.lineJoin = 'round'; g.beginPath(); s.forEach(([x, y], i) => (i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k))); if (s.length === 1) g.lineTo(s[0][0] * k + .1, s[0][1] * k); g.stroke(); }
  function paint() { const r = devicePixelRatio || 1; c.clearRect(0, 0, ink.width, ink.height); for (const s of [...strokes, ...(live ? [live] : [])]) line(c, s, r); }
  ink.addEventListener('pointerdown', e => { if (e.button !== 0) return; ink.setPointerCapture(e.pointerId); live = [[e.offsetX, e.offsetY]]; paint(); });
  ink.addEventListener('pointermove', e => { if (!live) return; live.push([e.offsetX, e.offsetY]); paint(); });
  const up = () => { if (live) { strokes.push(live); live = null; paint(); } };
  ink.addEventListener('pointerup', up); ink.addEventListener('pointercancel', up);
  const cancel = () => window.epochSketch.done({ cancel: true });
  document.getElementById('cancel').onclick = cancel;
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && document.activeElement !== note) { e.preventDefault(); strokes.pop(); paint(); }
  });
  document.getElementById('bar').onsubmit = async e => {
    e.preventDefault(); if (sending || (!strokes.length && !note.value.trim())) return;
    sending = true;
    const out = document.createElement('canvas'), k = img.naturalWidth / innerWidth; out.width = img.naturalWidth; out.height = img.naturalHeight;
    const g = out.getContext('2d'); g.drawImage(img, 0, 0); for (const s of strokes) line(g, s, k);
    const r = await window.epochSketch.done({ png: out.toDataURL('image/png'), note: note.value });
    window.__sketch.last = r; if (!r?.ok) sending = false;
  };
  window.epochSketch.onShow(p => { img.src = p.image; size(); note.focus(); });
  addEventListener('resize', size);
  window.__sketch = { strokes };
})();
