// dot://draw (§159): one canvas, one floating row of tools. Scene rules and geometry live in draw-core.js; main validates every save.
'use strict';
(async () => {
  const api = window.dotDraw, C = window.DotDrawCore, root = document.getElementById('drawPage');
  if (!api || !root) return;
  const id = new URLSearchParams(location.search).get('id') || '';
  if (!/^[a-f0-9]{16}$/.test(id)) { await api.fresh(); return; } // a bare dot://draw: main opens a new drawing and closes this tab
  const el = (tag, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; return n; };
  const canvas = el('canvas', 'draw-canvas'), ctx = canvas.getContext('2d'), title = el('input', 'draw-title'), bar = el('div', 'draw-bar'), status = el('div', 'draw-status');
  canvas.tabIndex = 0; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Drawing canvas');
  title.maxLength = 200; title.setAttribute('aria-label', 'Drawing name'); status.setAttribute('role', 'status');
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Drawing tools');
  root.append(canvas, title, status, bar);
  const first = await api.get(id);
  if (!first.ok) { status.textContent = first.message || 'Drawing not found'; bar.hidden = title.hidden = true; return; }
  window.dotPanelPresets.addMasks(first.symbols);

  const GRID = 24, SIZES = [16, 22, 32], history = C.History(first.drawing.scene.elements), images = new Map(), paths = new WeakMap();
  let elements = history.state, updatedAt = first.drawing.updatedAt, selected = new Set(), tool = 'select', grid = false, space = false;
  let style = { stroke: 'ink', width: 2, rough: 1 }, view = { x: 0, y: 0, zoom: 1 }, drag = null, draft = null, marquee = null, textBox = null;
  let dirty = false, previewDirty = false, saving = null, timer = null, previewTimer = null, frame = 0, home = true; // home: the view still frames the drawing, so a resize re-centres it
  if (first.title === undefined) title.hidden = true; else { title.value = document.title = first.title; }

  // ---- colours and text come from the Look on screen ----
  const palette = () => { const s = getComputedStyle(document.documentElement), v = (n, d) => s.getPropertyValue(n).trim() || d; return { ink: v('--fg', '#ecebe6'), muted: v('--muted', '#8b8982'), accent: v('--accent', '#ff6a2b'), bg: v('--bg', '#09090a'), line: v('--line-strong', 'rgba(128,128,128,.3)') }; };
  const font = () => getComputedStyle(document.body).fontFamily || 'sans-serif';
  const measure = (text, size) => { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.font = `${size}px ${font()}`; const lines = text.split('\n'), w = Math.max(1, ...lines.map(l => ctx.measureText(l).width)); ctx.restore(); return { w, h: lines.length * size * 1.25 }; };
  function image(ref) {
    if (!images.has(ref)) { const img = new Image(); images.set(ref, img); api.imageRead(ref).then(r => { if (r?.ok && /^data:image\/(?:png|jpeg|gif|webp);base64,/.test(r.url)) { img.onload = draw; img.src = r.url; } }).catch(() => {}); }
    return images.get(ref);
  }
  function paintScene(c, list, pal, family) {
    for (const e of list) {
      c.strokeStyle = c.fillStyle = pal[e.stroke]; c.lineWidth = e.width; c.lineCap = c.lineJoin = 'round';
      if (e.type === 'image') { const img = image(e.ref); if (img.complete && img.naturalWidth) c.drawImage(img, e.x, e.y, e.w, e.h); else { c.save(); c.globalAlpha = .3; c.strokeRect(e.x, e.y, e.w, e.h); c.restore(); } continue; }
      if (e.type === 'text') { c.font = `${e.size}px ${family}`; c.textBaseline = 'alphabetic'; e.text.split('\n').forEach((line, i) => c.fillText(line, e.x, e.y + e.size * (1 + i * 1.25))); continue; }
      if (e.fill && !C.linear(e.type)) { c.save(); c.globalAlpha = .14; c.fillStyle = pal[e.fill]; c.fill(new Path2D(C.pathData({ ...C.outline(e), smooth: e.type === 'ellipse' }))); c.restore(); }
      let list2 = paths.get(e); if (!list2) { list2 = C.strokes(e).map(s => new Path2D(C.pathData(s))); paths.set(e, list2); } // elements are never mutated
      for (const p of list2) c.stroke(p);
    }
  }
  const shown = () => { const hidden = textBox?.existing?.id, list = hidden ? elements.filter(e => e.id !== hidden) : elements; return draft ? [...list, draft] : list; };
  const chosen = () => elements.filter(e => selected.has(e.id));
  const toScreen = b => ({ x: b.x * view.zoom + view.x, y: b.y * view.zoom + view.y, w: b.w * view.zoom, h: b.h * view.zoom });
  const corners = b => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
  function render() {
    const r = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight, pal = palette();
    if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) { canvas.width = Math.round(w * r); canvas.height = Math.round(h * r); }
    ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, w, h);
    const step = GRID * view.zoom;
    if (grid && step >= 8) { ctx.fillStyle = pal.line; for (let x = ((view.x % step) + step) % step; x < w; x += step) for (let y = ((view.y % step) + step) % step; y < h; y += step) ctx.fillRect(x - .75, y - .75, 1.5, 1.5); }
    ctx.setTransform(r * view.zoom, 0, 0, r * view.zoom, r * view.x, r * view.y);
    paintScene(ctx, shown(), pal, font());
    ctx.setTransform(r, 0, 0, r, 0, 0); ctx.strokeStyle = ctx.fillStyle = pal.accent; ctx.lineWidth = 1;
    const box = tool === 'select' && C.union(chosen());
    if (box) { const s = toScreen(box); ctx.strokeRect(s.x - 4, s.y - 4, s.w + 8, s.h + 8); for (const [x, y] of corners({ x: s.x - 4, y: s.y - 4, w: s.w + 8, h: s.h + 8 })) ctx.fillRect(x - 3.5, y - 3.5, 7, 7); }
    if (marquee) { const s = toScreen(marquee); ctx.setLineDash([4, 4]); ctx.strokeRect(s.x, s.y, s.w, s.h); ctx.setLineDash([]); }
    if (textBox) placeText();
  }
  function draw() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); }
  /** The scene as a PNG data URL in the Look on screen, or null when it is empty. */
  function picture(maxSide) {
    const b = C.union(elements); if (!b) return null;
    const pad = 24, w = b.w + pad * 2, h = b.h + pad * 2, scale = Math.min(2, maxSide / Math.max(w, h)), out = el('canvas'), c = out.getContext('2d'), pal = palette();
    out.width = Math.max(1, Math.round(w * scale)); out.height = Math.max(1, Math.round(h * scale));
    c.fillStyle = pal.bg; c.fillRect(0, 0, out.width, out.height); c.setTransform(scale, 0, 0, scale, (pad - b.x) * scale, (pad - b.y) * scale);
    paintScene(c, elements, pal, font()); return out.toDataURL('image/png');
  }

  // ---- saving: the scene 600 ms after a change, its picture a little later and always before leaving ----
  function changed() { dirty = previewDirty = true; clearTimeout(timer); timer = setTimeout(() => flush(false), 600); clearTimeout(previewTimer); previewTimer = setTimeout(() => flush(true), 2500); paintBar(); draw(); }
  function commit(next, group) { history.record(next, group); elements = history.state; changed(); }
  async function flush(withPicture) {
    clearTimeout(timer); if (withPicture) clearTimeout(previewTimer);
    if (saving) { const ok = await saving; return ok && (dirty || withPicture && previewDirty) ? flush(withPicture) : ok; }
    if (!dirty && !(withPicture && previewDirty)) return true;
    const sent = elements, scene = { v: 1, elements: sent }, preview = withPicture ? picture(1200) : undefined;
    saving = (async () => {
      let r = await api.save(id, scene, updatedAt, preview);
      // shortcut: a save from another tab is overwritten (last writer wins), offer Keep/Reload like Notes if two editors of one drawing become common
      if (!r.ok && r.error === 'conflict') { const now = await api.get(id); if (now.ok) r = await api.save(id, scene, now.drawing.updatedAt, preview); }
      if (!r.ok) { status.textContent = r.message || 'Drawing could not be saved'; return false; }
      updatedAt = r.updatedAt; status.textContent = '';
      if (elements === sent) { dirty = false; if (withPicture) previewDirty = false; }
      return true;
    })().catch(() => { status.textContent = 'Drawing could not be saved'; return false; });
    const ok = await saving; saving = null; return ok;
  }
  window.DotDocs = { async leave() { commitText(); return flush(true); }, resume() {} }; // main asks this before a close, reload or quit
  window.addEventListener('beforeunload', e => { if (dirty || saving) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('blur', () => { space = false; canvas.dataset.pan = 'false'; flush(true); });
  api.onChange(async p => {
    if (p?.id !== id || dirty || saving || drag || textBox) return;
    const r = await api.get(id); if (!r.ok || dirty || saving || r.drawing.updatedAt === updatedAt) return;
    updatedAt = r.drawing.updatedAt; history.reset(r.drawing.scene.elements); elements = history.state; selected = new Set(); paintBar(); draw();
  });
  title.onchange = async () => { const name = title.value.trim() || 'Untitled'; title.value = name; const r = await api.rename(id, name); if (r.ok) document.title = name; else status.textContent = r.message || 'Drawing could not be saved'; };
  title.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); canvas.focus(); } };

  // ---- tools ----
  const TOOLS = [['select', 'v', 'Select'], ['pen', 'p', 'Pen'], ['rect', 'r', 'Rectangle'], ['ellipse', 'o', 'Ellipse'], ['diamond', 'd', 'Diamond'], ['line', 'l', 'Line'], ['arrow', 'a', 'Arrow'], ['text', 't', 'Text'], ['eraser', 'e', 'Eraser']];
  const glyph = (b, name) => { b.innerHTML = window.dotPanelPresets.symbol(name, 'currentColor'); };
  const tools = new Map(), control = (name, label, fn) => { const b = el('button', 'draw-tool'); b.type = 'button'; b.setAttribute('aria-label', label); glyph(b, name); b.onclick = () => { fn(); canvas.focus(); }; bar.append(b); return b; };
  for (const [name, key, label] of TOOLS) { const b = control('draw-' + name, label, () => setTool(name)); b.setAttribute('aria-keyshortcuts', key.toUpperCase()); tools.set(name, b); }
  bar.append(el('span', 'draw-gap'));
  const next = (list, v) => list[(list.indexOf(v) + 1) % list.length];
  // A style button changes the selection when there is one, and what the next shape gets either way.
  function restyle(key, list) { style = { ...style, [key]: next(list, (chosen()[0] || style)[key]) }; if (selected.size) commit(elements.map(e => !selected.has(e.id) ? e : key === 'width' && e.type === 'text' ? { ...e, size: SIZES[C.WIDTHS.indexOf(style.width)], ...measure(e.text, SIZES[C.WIDTHS.indexOf(style.width)]) } : { ...e, [key]: style[key] })); else paintBar(); }
  const colour = control('draw-colour', 'Colour', () => restyle('stroke', C.COLOURS)), width = control('draw-width-2', 'Stroke width', () => restyle('width', C.WIDTHS)), rough = control('draw-rough-1', 'Roughness', () => restyle('rough', C.ROUGH));
  const gridButton = control('draw-grid', 'Grid', () => { grid = !grid; paintBar(); draw(); }); gridButton.setAttribute('aria-keyshortcuts', 'G');
  bar.append(el('span', 'draw-gap'));
  const undo = control('draw-undo', 'Undo', () => step(false)), redo = control('draw-redo', 'Redo', () => step(true));
  const more = control('draw-more', 'More', () => {}); more.setAttribute('aria-haspopup', 'menu');
  more.onclick = () => {
    const menu = el('div', 'notes-menu'); menu.setAttribute('popover', 'auto'); menu.setAttribute('role', 'menu'); root.append(menu);
    const add = (text, fn) => { const b = el('button', 'doc-button'); b.type = 'button'; b.textContent = text; b.setAttribute('role', 'menuitem'); b.onclick = async () => { menu.hidePopover(); commitText(); if (!await flush(true)) return; const r = await fn(); if (r && !r.ok) status.textContent = r.message || 'Export unavailable'; canvas.focus(); }; menu.append(b); };
    if (elements.length) { add('Copy image', () => api.copy(picture(4096))); if (!first.private) { add('Export PNG', () => api.export(id, 'png', picture(4096))); add('Export SVG', () => api.export(id, 'svg')); } }
    menu.addEventListener('toggle', e => { if (e.newState === 'closed') menu.remove(); });
    menu.onkeydown = e => { const rows = [...menu.children], at = rows.indexOf(document.activeElement); if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); rows[(at + (e.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length].focus(); } };
    if (!menu.children.length) { menu.remove(); return; }
    menu.showPopover(); const box = more.getBoundingClientRect(); menu.style.left = Math.max(8, Math.min(box.left, innerWidth - menu.offsetWidth - 8)) + 'px'; menu.style.top = Math.max(8, box.top - menu.offsetHeight - 6) + 'px'; menu.firstChild.focus();
  };
  function paintBar() {
    for (const [name, b] of tools) b.setAttribute('aria-pressed', String(tool === name));
    const s = chosen()[0] || style;
    colour.dataset.colour = s.stroke; colour.setAttribute('aria-label', 'Colour: ' + s.stroke);
    glyph(width, 'draw-width-' + s.width); width.setAttribute('aria-label', 'Stroke width: ' + ['thin', 'medium', 'thick'][C.WIDTHS.indexOf(s.width)]);
    glyph(rough, 'draw-rough-' + s.rough); rough.setAttribute('aria-label', 'Roughness: ' + ['clean', 'soft', 'sketchy'][s.rough]);
    gridButton.setAttribute('aria-pressed', String(grid)); more.disabled = !elements.length;
    undo.disabled = !history.canUndo; redo.disabled = !history.canRedo;
  }
  function setTool(name) { commitText(); tool = name; canvas.dataset.tool = name; if (name !== 'select') selected = new Set(); paintBar(); draw(); }
  function step(forward) { commitText(); const state = forward ? history.redo() : history.undo(); if (!state) return; elements = state; selected = new Set([...selected].filter(i => elements.some(e => e.id === i))); changed(); }

  // ---- pointer ----
  const world = e => ({ x: (e.offsetX - view.x) / view.zoom, y: (e.offsetY - view.y) / view.zoom });
  const snapped = p => grid ? { x: C.snap(p.x, GRID), y: C.snap(p.y, GRID) } : p;
  const fresh = type => ({ id: C.id(), type, stroke: style.stroke, width: style.width, rough: style.rough, seed: Math.floor(Math.random() * 0x7fffffff) });
  const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  function handleAt(e) {
    const box = C.union(chosen()); if (!box) return -1;
    const s = toScreen(box); return corners({ x: s.x - 4, y: s.y - 4, w: s.w + 8, h: s.h + 8 }).findIndex(([x, y]) => Math.abs(e.offsetX - x) <= 7 && Math.abs(e.offsetY - y) <= 7);
  }
  function shape(d, to, square) {
    if (C.linear(d.base.type)) { let { x, y } = to; if (square) { Math.abs(x - d.from.x) > Math.abs(y - d.from.y) ? y = d.from.y : x = d.from.x; } return { ...d.base, ...C.fromPoints([d.from.x, d.from.y, x, y]) }; }
    let w = Math.abs(to.x - d.from.x), h = Math.abs(to.y - d.from.y); if (square) w = h = Math.max(w, h);
    return { ...d.base, x: to.x < d.from.x ? d.from.x - w : d.from.x, y: to.y < d.from.y ? d.from.y - h : d.from.y, w, h };
  }
  const erase = p => { const kept = elements.filter(e => !C.hit(e, p.x, p.y, 8 / view.zoom)); if (kept.length !== elements.length) { elements = kept; draw(); } };
  canvas.onpointerdown = e => {
    commitText(); canvas.focus(); try { canvas.setPointerCapture(e.pointerId); } catch {} // capture only keeps a drag alive outside the canvas
    const p = world(e);
    if (e.button === 1 || e.button === 0 && space) { drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y }; return; }
    if (e.button !== 0) return;
    if (tool === 'select') {
      const handle = handleAt(e), under = handle < 0 && C.pick(elements, p.x, p.y, 6 / view.zoom);
      if (handle >= 0) { const box = C.union(chosen()), c = corners(box); drag = { kind: 'resize', box, anchor: { x: c[(handle + 2) % 4][0], y: c[(handle + 2) % 4][1] }, base: elements }; }
      else if (under) { if (e.shiftKey) selected.has(under.id) ? selected.delete(under.id) : selected.add(under.id); else if (!selected.has(under.id)) selected = new Set([under.id]); drag = { kind: 'move', from: p, base: elements }; }
      else { if (!e.shiftKey) selected = new Set(); drag = { kind: 'marquee', from: p, keep: new Set(selected) }; }
      paintBar(); draw(); return;
    }
    if (tool === 'eraser') { drag = { kind: 'erase', base: elements }; erase(p); return; }
    if (tool === 'text') { openText(snapped(p)); return; }
    drag = tool === 'pen' ? { kind: 'pen', base: fresh('pen'), pts: [p.x, p.y] } : { kind: 'shape', base: fresh(tool), from: snapped(p) };
  };
  canvas.onpointermove = e => {
    if (!drag) return;
    const p = world(e), d = drag;
    if (d.kind === 'pan') { home = false; view = { ...view, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }; }
    else if (d.kind === 'move') { let dx = p.x - d.from.x, dy = p.y - d.from.y; if (grid) { dx = C.snap(dx, GRID); dy = C.snap(dy, GRID); } d.moved = d.moved || dx !== 0 || dy !== 0; elements = d.base.map(x => selected.has(x.id) ? C.translate(x, dx, dy) : x); }
    else if (d.kind === 'resize') {
      let q = snapped(p), w = Math.max(1, Math.abs(q.x - d.anchor.x)), h = Math.max(1, Math.abs(q.y - d.anchor.y));
      if (e.shiftKey && d.box.w && d.box.h) { const k = Math.max(w / d.box.w, h / d.box.h); w = d.box.w * k; h = d.box.h * k; }
      const to = { x: q.x < d.anchor.x ? d.anchor.x - w : d.anchor.x, y: q.y < d.anchor.y ? d.anchor.y - h : d.anchor.y, w, h };
      d.moved = true; elements = d.base.map(x => selected.has(x.id) ? C.scale(x, d.box, to) : x);
    }
    else if (d.kind === 'marquee') { marquee = rect(d.from, p); selected = new Set([...d.keep, ...elements.filter(x => C.enclosed(x, marquee)).map(x => x.id)]); }
    else if (d.kind === 'erase') erase(p);
    else if (d.kind === 'pen') { const n = d.pts.length; if (n < C.LIMITS.points * 2 && Math.hypot(p.x - d.pts[n - 2], p.y - d.pts[n - 1]) >= 1.5 / view.zoom) d.pts.push(p.x, p.y); draft = { ...d.base, ...C.fromPoints(d.pts) }; }
    else if (d.kind === 'shape') draft = shape(d, snapped(p), e.shiftKey);
    draw();
  };
  const release = () => {
    const d = drag; drag = null; if (!d) return;
    if (d.kind === 'move' || d.kind === 'resize') { if (d.moved) { const moved = elements; elements = d.base; commit(moved); } }
    else if (d.kind === 'erase') { if (elements !== d.base) { const kept = elements; elements = d.base; commit(kept); } }
    else if (d.kind === 'marquee') marquee = null;
    else if (d.kind === 'pen') { const e = draft || { ...d.base, ...C.fromPoints(d.pts) }; draft = null; commit([...elements, e]); }
    else if (d.kind === 'shape') { const e = draft; draft = null; if (e && (e.w >= 3 || e.h >= 3)) { commit([...elements, e]); selected = new Set([e.id]); setTool('select'); selected = new Set([e.id]); } }
    paintBar(); draw();
  };
  canvas.onpointerup = release; canvas.onpointercancel = release;
  canvas.ondblclick = e => { if (tool !== 'select') return; const p = world(e), under = C.pick(elements, p.x, p.y, 6 / view.zoom); if (under?.type === 'text') openText(under, under); };
  function zoomAt(px, py, factor) { home = false; const zoom = Math.max(.1, Math.min(8, view.zoom * factor)), k = zoom / view.zoom; view = { zoom, x: px - (px - view.x) * k, y: py - (py - view.y) * k }; draw(); }
  canvas.addEventListener('wheel', e => { e.preventDefault(); if (e.ctrlKey || e.metaKey) zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * .01)); else { home = false; view = { ...view, x: view.x - e.deltaX, y: view.y - e.deltaY }; draw(); } }, { passive: false });

  // ---- text: a plain textarea over the canvas while typing, an element afterwards ----
  function placeText() { const b = textBox, t = b.node; t.style.left = b.x * view.zoom + view.x + 'px'; t.style.top = b.y * view.zoom + view.y + 'px'; t.style.fontSize = b.size + 'px'; t.style.transform = `scale(${view.zoom})`; const m = measure(t.value || ' ', b.size); t.style.width = Math.ceil(m.w + b.size) + 'px'; t.style.height = Math.ceil(m.h) + 'px'; }
  function openText(at, existing) {
    const t = el('textarea', 'draw-text'); t.value = existing?.text || ''; t.maxLength = C.LIMITS.text; t.spellcheck = false; t.setAttribute('aria-label', 'Text');
    textBox = { node: t, x: at.x, y: at.y, size: existing?.size ?? SIZES[C.WIDTHS.indexOf(style.width)], existing };
    t.style.color = palette()[existing?.stroke || style.stroke]; root.append(t); placeText(); t.focus();
    t.oninput = placeText; t.onblur = () => commitText();
    t.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape' || e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commitText(); canvas.focus(); } };
    draw();
  }
  function commitText() {
    const b = textBox; if (!b) return; textBox = null; b.node.onblur = null; b.node.remove();
    const text = b.node.value.replace(/\s+$/, ''), size = measure(text || ' ', b.size);
    if (b.existing) { if (text !== b.existing.text) commit(text ? elements.map(e => e.id === b.existing.id ? { ...e, text, ...size } : e) : elements.filter(e => e.id !== b.existing.id)); }
    else if (text) { const e = { ...fresh('text'), x: b.x, y: b.y, ...size, text, size: b.size }; commit([...elements, e]); tool = 'select'; canvas.dataset.tool = 'select'; selected = new Set([e.id]); }
    paintBar(); draw();
  }

  // ---- keys ----
  const remove = () => { if (selected.size) { commit(elements.filter(e => !selected.has(e.id))); selected = new Set(); paintBar(); } };
  function duplicate() { const copies = chosen().map(e => ({ ...C.translate(e, 16, 16), id: C.id(), seed: Math.floor(Math.random() * 0x7fffffff) })); if (!copies.length || elements.length + copies.length > C.LIMITS.elements) return; commit([...elements, ...copies]); selected = new Set(copies.map(e => e.id)); paintBar(); }
  window.addEventListener('keydown', e => {
    if (e.target.closest?.('input,textarea,.notes-menu') || e.isComposing) return;
    const key = e.key.toLowerCase(), command = e.metaKey || e.ctrlKey;
    if (key === ' ') { space = true; canvas.dataset.pan = 'true'; if (e.target === canvas) e.preventDefault(); return; }
    if (command) {
      if (key === 'z') { e.preventDefault(); step(e.shiftKey); }
      else if (key === 'd') { e.preventDefault(); duplicate(); }
      else if (key === 'a') { e.preventDefault(); tool = 'select'; canvas.dataset.tool = 'select'; selected = new Set(elements.map(x => x.id)); paintBar(); draw(); }
      else if (key === '0') { e.preventDefault(); home = true; fit(); }
      else if (key === '=' || key === '+') { e.preventDefault(); zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1.25); }
      else if (key === '-') { e.preventDefault(); zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, .8); }
      return;
    }
    if (e.altKey) return;
    const t = TOOLS.find(([, k]) => k === key);
    if (t) { e.preventDefault(); setTool(t[0]); }
    else if (key === 'g') { grid = !grid; paintBar(); draw(); }
    else if (key === 'backspace' || key === 'delete') { e.preventDefault(); remove(); }
    else if (key === 'escape') { drag = null; draft = null; marquee = null; if (tool !== 'select') setTool('select'); else { selected = new Set(); paintBar(); draw(); } }
    else if (key === 'enter' && selected.size === 1 && chosen()[0].type === 'text') { e.preventDefault(); openText(chosen()[0], chosen()[0]); }
    else if (key === 'tab' && e.target === canvas && elements.length) { e.preventDefault(); const at = elements.findIndex(x => selected.has(x.id)), n = elements.length; tool = 'select'; canvas.dataset.tool = 'select'; selected = new Set([elements[(at + (e.shiftKey ? -1 : 1) + n) % n].id]); paintBar(); draw(); }
    else if (key.startsWith('arrow') && selected.size) { e.preventDefault(); const by = e.shiftKey ? 10 : grid ? GRID : 1, dx = key === 'arrowleft' ? -by : key === 'arrowright' ? by : 0, dy = key === 'arrowup' ? -by : key === 'arrowdown' ? by : 0; commit(elements.map(x => selected.has(x.id) ? C.translate(x, dx, dy) : x), 'nudge'); }
  });
  window.addEventListener('keyup', e => { if (e.key === ' ') { space = false; canvas.dataset.pan = 'false'; } });
  // A pasted picture is stored with the profile's note images and placed in the middle of the view.
  document.addEventListener('paste', async e => {
    const file = [...e.clipboardData?.files || []].find(f => /^image\//.test(f.type)); if (!file || e.target.closest?.('input,textarea')) return;
    e.preventDefault();
    const r = await api.imageAdd(id, new Uint8Array(await file.arrayBuffer())).catch(() => null);
    if (!r?.ok) { status.textContent = r?.message || 'Image could not be added'; return; }
    const img = image(r.reference), place = () => { const k = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight)), w = img.naturalWidth * k, h = img.naturalHeight * k, c = { x: (canvas.clientWidth / 2 - view.x) / view.zoom, y: (canvas.clientHeight / 2 - view.y) / view.zoom }; const item = { ...fresh('image'), x: c.x - w / 2, y: c.y - h / 2, w, h, ref: r.reference }; commit([...elements, item]); tool = 'select'; canvas.dataset.tool = 'select'; selected = new Set([item.id]); paintBar(); };
    if (img.complete && img.naturalWidth) place(); else img.addEventListener('load', place, { once: true });
  });

  /** Centre the drawing in the window without enlarging it. */
  function fit() { const b = C.union(elements), w = canvas.clientWidth, h = canvas.clientHeight; view = { x: 0, y: 0, zoom: 1 }; if (b && w > 200 && h > 240) { const zoom = Math.min(1, (w - 120) / Math.max(1, b.w), (h - 160) / Math.max(1, b.h)); view = { zoom: Math.max(.1, zoom), x: w / 2 - (b.x + b.w / 2) * Math.max(.1, zoom), y: h / 2 - (b.y + b.h / 2) * Math.max(.1, zoom) }; } draw(); }
  new ResizeObserver(() => home ? fit() : draw()).observe(canvas);
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-dot-theme'] });
  canvas.dataset.tool = tool; paintBar(); fit(); canvas.focus();
  window.__drawReady = true;
})();
