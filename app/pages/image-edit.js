// Local canvas tools, bounded in-memory undo/redo and explicit AI edits. No file or network renderer access.
'use strict';
(() => {
  const api = window.epochImage, T = window.EpochImageTools, $ = id => document.getElementById(id), canvas = $('canvas'), history = new T.History();
  let config, busy = false, ready = false, cropArea, start, sequence = 0;
  const say = text => { $('status').textContent = text || ''; };
  const png = () => Uint8Array.from(atob(history.current.split(',')[1]), c => c.charCodeAt(0));
  function controls() { for (const b of document.querySelectorAll('button')) b.disabled = busy || !ready; $('stop').disabled = false; $('stop').hidden = !busy; $('undo').disabled = busy || !history.canUndo; $('redo').disabled = busy || !history.canRedo; $('library').disabled = busy || !ready || config?.private; for (const id of ['remove', 'upscale', 'promptEdit']) $(id).disabled = busy || !ready || !config?.imageEdit; }
  function sync() { $('emptyEditor').hidden = ready; $('width').value = canvas.width; $('height').value = canvas.height; $('outputSize').textContent = canvas.width + ' × ' + canvas.height + ' px'; cropArea = null; $('cropRect').hidden = true; controls(); }
  async function load(data, push = true, preserve = false) {
    const image = new Image(); await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = data; }); T.dimensions(image.naturalWidth, image.naturalHeight);
    const saved = document.createElement('canvas'); saved.width = image.naturalWidth; saved.height = image.naturalHeight; saved.getContext('2d').drawImage(image, 0, 0);
    // Sanitise a newly opened source once. Preserve provider PNG bytes through history, copy and save.
    if (push) history.push(preserve ? data : saved.toDataURL('image/png'));
    canvas.width = saved.width; canvas.height = saved.height; canvas.getContext('2d').drawImage(saved, 0, 0); ready = true; sync();
  }
  async function source() { if (busy) return; busy = true; controls(); $('editorLoading').hidden = false; if (!ready) { $('emptyEditor').hidden = true; say('Loading image…'); } try { const r = await api.source(); if (r.ok) { history.entries = []; history.at = -1; await load(r.image); say(''); } else if (!ready) { $('emptyEditor').textContent = r.message || 'No image open'; $('emptyEditor').hidden = false; say(r.message); } } catch { $('emptyEditor').textContent = 'Image could not open'; $('emptyEditor').hidden = ready; say('Image could not open'); } finally { $('editorLoading').hidden = true; busy = false; controls(); } }
  function transform(width, height, draw) {
    if (!ready || busy) return; T.dimensions(width, height);
    const next = document.createElement('canvas'); next.width = width; next.height = height; draw(next.getContext('2d'));
    history.push(next.toDataURL('image/png')); canvas.width = width; canvas.height = height; canvas.getContext('2d').drawImage(next, 0, 0); sync(); say('');
  }
  function safe(fn) { return () => { try { fn(); } catch (e) { say(e.message || 'Image could not change'); } }; }
  $('rotate').onclick = safe(() => transform(canvas.height, canvas.width, g => { g.translate(canvas.height, 0); g.rotate(Math.PI / 2); g.drawImage(canvas, 0, 0); }));
  $('flip').onclick = safe(() => transform(canvas.width, canvas.height, g => { g.translate(canvas.width, 0); g.scale(-1, 1); g.drawImage(canvas, 0, 0); }));
  $('flipY').onclick = safe(() => transform(canvas.width, canvas.height, g => { g.translate(0, canvas.height); g.scale(1, -1); g.drawImage(canvas, 0, 0); }));
  $('resize').onclick = safe(() => transform(Number($('width').value), Number($('height').value), g => g.drawImage(canvas, 0, 0, g.canvas.width, g.canvas.height)));
  $('width').oninput = () => { if ($('lock').checked) $('height').value = Math.max(1, Math.round(Number($('width').value) * canvas.height / canvas.width)); };
  $('height').oninput = () => { if ($('lock').checked) $('width').value = Math.max(1, Math.round(Number($('height').value) * canvas.width / canvas.height)); };
  const point = e => { const b = canvas.getBoundingClientRect(); return { x: Math.max(0, Math.min(canvas.width, (e.clientX - b.left) * canvas.width / b.width)), y: Math.max(0, Math.min(canvas.height, (e.clientY - b.top) * canvas.height / b.height)) }; };
  function drawCrop() {
    if (!cropArea) { $('cropRect').hidden = true; return; } const b = canvas.getBoundingClientRect(), stage = $('stage').getBoundingClientRect(), r = cropArea;
    Object.assign($('cropRect').style, { left: b.left - stage.left + r.x * b.width / canvas.width + 'px', top: b.top - stage.top + r.y * b.height / canvas.height + 'px', width: r.width * b.width / canvas.width + 'px', height: r.height * b.height / canvas.height + 'px' }); $('cropRect').hidden = false;
  }
  canvas.onpointerdown = e => { if (!ready || busy || e.button !== 0) return; start = point(e); canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = e => { if (!start) return; const end = point(e), ratio = Number($('aspect').value); let width = Math.abs(end.x - start.x), height = Math.abs(end.y - start.y); if (ratio) { width = Math.min(width, height * ratio); height = width / ratio; } cropArea = { x: Math.floor(end.x < start.x ? start.x - width : start.x), y: Math.floor(end.y < start.y ? start.y - height : start.y), width: Math.floor(width), height: Math.floor(height) }; drawCrop(); };
  canvas.onpointerup = canvas.onpointercancel = () => { start = null; };
  $('aspect').onchange = () => { const ratio = Number($('aspect').value); if (!ready || !ratio) { cropArea = null; drawCrop(); return; } const width = Math.floor(Math.min(canvas.width, canvas.height * ratio)), height = Math.floor(width / ratio); cropArea = { x: Math.floor((canvas.width - width) / 2), y: Math.floor((canvas.height - height) / 2), width, height }; drawCrop(); };
  $('crop').onclick = safe(() => { if (!cropArea || cropArea.width < 1 || cropArea.height < 1) return say('Drag an area or choose an aspect'); const r = { ...cropArea }; transform(r.width, r.height, g => g.drawImage(canvas, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height)); });
  for (const action of ['undo', 'redo']) $(action).onclick = async () => { if (busy) return; busy = true; controls(); try { await load(history[action](), false); } catch { say('History could not load'); } finally { busy = false; controls(); } };
  async function edit(tool) {
    if (busy || !ready || !config?.imageEdit) return; if (tool === 'prompt' && !$('editPrompt').value.trim()) return say('Describe a change first');
    busy = true; controls(); const turn = ++sequence; say('Editing…');
    try { const r = await api.edit({ png: png(), tool, size: $('aiSize').value, prompt: $('editPrompt').value }); if (turn !== sequence) return; if (!r.ok) return say(r.message); const blob = new Blob([r.png], { type: 'image/png' }), data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); }); if (turn !== sequence) return; await load(data, true, r.preserve); say('Edited · output ' + canvas.width + ' × ' + canvas.height + ' px'); }
    catch { if (turn === sequence) say('Image could not be edited'); } finally { if (turn === sequence) { busy = false; controls(); } }
  }
  $('remove').onclick = () => edit('remove'); $('upscale').onclick = () => edit('upscale'); $('promptEdit').onclick = () => edit('prompt');
  for (const [id, action] of [['save', 'save'], ['copy', 'copy'], ['library', 'library']]) $(id).onclick = async () => { if (!ready || busy) return; busy = true; controls(); try { const r = action === 'library' ? await api.saveLibrary(png(), 'Edited image') : await api.output(png(), action); say(r.ok ? action === 'copy' ? 'Copied' : action === 'library' ? 'Saved to art library' : r.message || 'Saved' : r.message || 'Cancelled'); } catch { say('Image could not save'); } finally { busy = false; controls(); } };
  function stop() { sequence++; api.stop(); busy = false; controls(); }
  $('stop').onclick = () => { stop(); say('Stopped'); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') stop(); if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.target.matches('input,textarea')) { e.preventDefault(); $(e.shiftKey ? 'redo' : 'undo').click(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); }); window.addEventListener('pagehide', stop); window.addEventListener('resize', drawCrop);
  api.onSource(() => { sequence++; busy = false; source(); });
  async function configure() {
    const r = await api.config();
    if (!r.ok) throw Error();
    config = r;
    $('aiTools').hidden = r.private || !r.imageEdit;
    $('library').hidden = r.private;
    if (!r.private && r.imageEdit) {
      for (const id of ['remove', 'upscale', 'promptEdit']) {
        const button = $(id);
        button.dataset.label ||= button.textContent;
        button.textContent = button.dataset.label + ' · est. $' + r.prices.editPerImage.toFixed(2);
      }
    }
    controls();
    return r;
  }
  window.addEventListener('focus', () => { if (config) configure().catch(() => say('Image settings unavailable')); });
  configure().then(async r => { window.epochPanelPresets.addMasks(r.glyphs); $('glyph').innerHTML = window.epochPanelPresets.symbol('capture'); await source(); }).catch(() => say('Image editor could not open'));
})();
