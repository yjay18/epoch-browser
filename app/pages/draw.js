// dot://draw (§159, §161): one deep canvas. Scene rules and geometry live in draw-core.js; main validates every save.
// The camera is the world point at the middle of the window and a zoom; everything is placed on screen in doubles here,
// so the 2D context only ever sees window-sized numbers, at any depth.
// The board mounts into any root: the draw page itself, or a page of the chat's viewer (where the model's edits are watched).
'use strict';
(() => {
const C = window.DotDrawCore, boards = new Map();
// Main asks every open board of a drawing to save before the model reads or edits it.
window.DotBoards = { flush: async id => { const b = boards.get(id); return b ? b.flush() : true; }, picture: (id, scene) => boards.get(id)?.picture(scene) ?? null }; // §214: what the model sees of a board
/** page: the board owns the whole document (title, leave checks, global keys). @returns {{flush, dispose, state}|null} */
async function mount(root, api, id, { page = false } = {}) {
  const off = [], listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); off.push(() => target.removeEventListener(type, fn, options)); };
  const here = e => page || root.contains(e.target) || root.contains(document.activeElement);
  root.classList.add('draw-page'); if (!page) root.classList.add('draw-embedded');
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const canvas = el('canvas', 'draw-canvas'), ctx = canvas.getContext('2d'), title = el('input', 'draw-title'), status = el('div', 'draw-status');
  const bar = el('div', 'draw-bar'), zoomBox = el('div', 'draw-zoom'), trail = el('nav', 'draw-trail'), context = el('div', 'draw-context'), finder = el('div', 'draw-find'), draftBar = el('div', 'draw-draft');
  canvas.tabIndex = 0; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Drawing canvas');
  title.maxLength = 200; title.setAttribute('aria-label', 'Drawing name'); status.setAttribute('role', 'status');
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Drawing tools'); context.setAttribute('role', 'toolbar'); context.setAttribute('aria-label', 'Selection');
  trail.setAttribute('aria-label', 'Where you are'); zoomBox.setAttribute('role', 'group'); zoomBox.setAttribute('aria-label', 'Zoom');
  trail.hidden = context.hidden = finder.hidden = draftBar.hidden = true;
  root.append(canvas, title, trail, status, finder, draftBar, context, zoomBox, bar);
  const first = await api.get(id);
  if (!first.ok) { status.textContent = first.message || 'Drawing not found'; bar.hidden = title.hidden = zoomBox.hidden = true; return null; }
  window.dotPanelPresets.addMasks(first.symbols);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'), main = first.main === true || first.board === true, SIZES = [12, 16, 22, 32];
  const rand31 = () => Math.floor(Math.random() * 0x7fffffff);

  // ---- state ----
  const history = C.History(first.drawing.scene.elements), images = new Map(), cache = new WeakMap(), widths = new Map();
  let elements = history.state, synced = elements, updatedAt = first.drawing.updatedAt, selected = new Set(), tool = 'select';
  let paper = first.drawing.scene.paper, grid = first.drawing.scene.grid === true, hand = first.drawing.scene.hand === true, cover = first.drawing.scene.cover || null;
  // A board beside the chat frames the whole drawing and never moves the canvas's own saved view.
  let kept = first.drawing.scene.camera, cam = page && kept || null, W = 1, H = 1, home = !cam; // home: no view to return to, so the first layout frames the drawing
  let style = { stroke: 'ink', width: 2, rough: 1, fill: null, dash: null, size: 16 };
  let drag = null, draft = null, marquee = null, guideLines = [], aim = null, aimPin = null, hover = null, editing = null, space = false, anim = null, glide = null;
  let contextKey = '', dirty = false, viewDirty = false, saving = null, timer = null, frame = 0, pal, family = 'sans-serif', hits = [], hitAt = 0;
  cam = cam || { x: 0, y: 0, z: 1 };
  if (first.title === undefined) title.hidden = true; else title.value = first.title;
  if (page) document.title = first.board ? 'Boards' : main ? 'Canvas' : first.title || 'Drawing';

  // ---- colours: the drawing's own paper decides them, not the tab around it ----
  const look = () => { const s = getComputedStyle(document.documentElement), v = (n, d) => s.getPropertyValue(n).trim() || d; return { fg: v('--fg', '#ecebe6'), muted: v('--muted', '#8b8982'), accent: v('--accent', '#ff6a2b'), bg: v('--bg', '#09090a') }; };
  function repaper() { pal = C.palette(paper, look()); root.dataset.paper = paper; contextKey = ''; family = hand ? C.HAND : getComputedStyle(document.body).fontFamily || 'sans-serif'; widths.clear(); root.classList.toggle('draw-hand', hand); for (const e of elements || []) cache.delete(e); }
  repaper();
  const measure = (text, size) => { let w = widths.get(text); if (w === undefined) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.font = `100px ${family}`; w = ctx.measureText(text).width; ctx.restore(); if (widths.size > 4000) widths.clear(); widths.set(text, w); } return w * size / 100; };
  const primsOf = (e, n) => { let c = cache.get(e); if (!c || c.n !== n) { c = { n, prims: C.paint(e, measure, n) }; cache.set(e, c); } return c.prims; };
  function image(ref) {
    if (!images.has(ref)) { const img = new Image(); images.set(ref, img); api.imageRead(ref).then(r => { if (r?.ok && /^data:image\/(?:png|jpeg|gif|webp);base64,/.test(r.url)) { img.onload = draw; img.src = r.url; } }).catch(() => {}); }
    return images.get(ref);
  }

  // ---- drawing: one routine for the window, the note's picture and exports ----
  // The window's size is read again before any input is turned into world coordinates: a window that is not painting
  // (hidden, or covered) runs no frames, so the size from the last frame can be stale.
  const sizeNow = () => { W = canvas.clientWidth || 1; H = canvas.clientHeight || 1; };
  const sx = x => (x - cam.x) * cam.z + W / 2, sy = y => (y - cam.y) * cam.z + H / 2;
  const wx = px => (px - W / 2) / cam.z + cam.x, wy = py => (py - H / 2) / cam.z + cam.y;
  function trace(c, pts, ox, oy, s, loop, smooth) {
    const n = pts.length / 2; c.beginPath(); c.moveTo(ox + pts[0] * s, oy + pts[1] * s);
    if (smooth && n > 2) { for (let i = 1; i < n - 1; i++) c.quadraticCurveTo(ox + pts[i * 2] * s, oy + pts[i * 2 + 1] * s, ox + (pts[i * 2] + pts[i * 2 + 2]) / 2 * s, oy + (pts[i * 2 + 1] + pts[i * 2 + 3]) / 2 * s); c.lineTo(ox + pts[n * 2 - 2] * s, oy + pts[n * 2 - 1] * s); }
    else for (let i = 1; i < n; i++) c.lineTo(ox + pts[i * 2] * s, oy + pts[i * 2 + 1] * s);
    if (loop) c.closePath();
  }
  /** v: { x, y, z, w, h } a camera and its window. marks: collects where elements too small to draw are, for the dotted hint. */
  function paintScene(c, v, list, colours, marks) {
    const box = [-64, -64, v.w + 64, v.h + 64];
    for (const e of list) {
      const s = v.z * C.K(e), ox = (e.x - v.x) * v.z + v.w / 2, oy = (e.y - v.y) * v.z + v.h / 2, ew = e.w * v.z, eh = e.h * v.z, margin = (e.width * 2 + 24) * s;
      const bb = e.r ? C.bounds(e) : e, bx = (bb.x - v.x) * v.z + v.w / 2, by = (bb.y - v.y) * v.z + v.h / 2;
      if (bx + bb.w * v.z < -margin || by + bb.h * v.z < -margin || bx > v.w + margin || by > v.h + margin) continue;
      const big = Math.max(ew, eh);
      if (big < .75) { if (marks) marks.push(ox, oy); continue; } // too small to see: skipped, and marked
      c.globalAlpha = big < 1.5 ? (big - .75) / .75 : 1; c.lineCap = c.lineJoin = 'round';
      if (big < 5) { c.fillStyle = colours[e.stroke]; c.fillRect(ox, oy, Math.max(1, ew), Math.max(1, eh)); continue; }
      const huge = big > 20000 && !e.r, fade = c.globalAlpha; // shortcut: a turned shape is never cut to the window first, so one wider than ~20000 px on screen may draw less exactly
      if (e.r) { c.save(); c.translate(ox + ew / 2, oy + eh / 2); c.rotate(e.r); c.translate(-ox - ew / 2, -oy - eh / 2); }
      for (const p of primsOf(e, big < 700 ? 48 : big < 8000 ? 192 : 768)) {
        const colour = colours[p.colour] || colours.ink;
        if (p.t === 'image') { const img = image(p.ref), ix = ox + (p.x || 0) * s, iy = oy + (p.y || 0) * s; if (img.complete && img.naturalWidth) c.drawImage(img, ix, iy, p.w * s, p.h * s); else { c.save(); c.globalAlpha = .3; c.strokeStyle = colours.muted; c.strokeRect(ix, iy, p.w * s, p.h * s); c.restore(); } }
        else if (p.t === 'text') {
          const px = p.size * s; if (px < 2.5 || px > 4000) continue;
          c.globalAlpha = fade * Math.min(1, (px - 2.5) / 2.5); c.fillStyle = colour; c.font = `${px}px ${family}`; c.textBaseline = 'alphabetic'; c.textAlign = p.align;
          p.lines.forEach((line, i) => c.fillText(line, ox + p.x * s, oy + (p.y + i * p.lh) * s)); c.globalAlpha = fade;
        } else if (p.t === 'fill') {
          c.globalAlpha = fade * p.alpha; c.fillStyle = colour;
          if (huge) { const cut = C.clipPolygon(p.pts.map((val, i) => (i % 2 ? oy : ox) + val * s), box); if (cut.length >= 6) { trace(c, cut, 0, 0, 1, true, false); c.fill(); } }
          else { trace(c, p.pts, ox, oy, s, true, p.smooth); c.fill(); }
          c.globalAlpha = fade;
        } else {
          c.strokeStyle = colour; c.lineWidth = Math.max(.75, p.width * s); c.setLineDash(p.dash ? p.dash.map(d => d * s) : []);
          if (huge) {
            const n = p.pts.length / 2; c.beginPath();
            for (let i = 0; i < n - (p.closed ? 0 : 1); i++) { const j = (i + 1) % n, q = C.clipSegment(ox + p.pts[i * 2] * s, oy + p.pts[i * 2 + 1] * s, ox + p.pts[j * 2] * s, oy + p.pts[j * 2 + 1] * s, box); if (q) { c.moveTo(q[0], q[1]); c.lineTo(q[2], q[3]); } }
          } else trace(c, p.pts, ox, oy, s, p.closed, p.smooth);
          c.stroke(); c.setLineDash([]);
        }
      }
      if (e.r) c.restore();
    }
    c.globalAlpha = 1;
  }
  const chosen = () => elements.filter(e => selected.has(e.id));
  const shown = () => { const hidden = editing?.target?.id, list = hidden ? elements.map(e => e.id !== hidden ? e : editing.label ? { ...e, text: undefined } : null).filter(Boolean) : elements; return draft ? [...list, ...[].concat(draft)] : list; };
  const screenBox = b => ({ x: sx(b.x), y: sy(b.y), w: b.w * cam.z, h: b.h * cam.z });
  const corners = b => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
  const ends = e => { const p = C.absolute(e); return [[sx(p[0]), sy(p[1])], [sx(p[2]), sy(p[3])]]; };
  const single = () => selected.size === 1 ? chosen()[0] : null;
  // §215: corners resize both ways and side middles one way; with a turned element in the selection only corners, keeping its shape
  const turnedIn = () => chosen().some(x => x.r);
  const handlesOf = b => turnedIn() ? corners(b) : [...corners(b), [b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h / 2], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h / 2]];
  /** The turn handle below one turnable element (the context bar sits above), in screen pixels, or null. */
  const turnAt = () => { const one = single(); if (!one || one.lock || !C.turnable(one)) return null; const s = screenBox(C.bounds(one)); return [s.x + s.w / 2, s.y + s.h + 36]; }; // §224: clear of the bottom connect dot
  const traceTurned = e => { ctx.beginPath(); corners(e).forEach(([x, y], i) => { const q = C.turn(e, x, y); ctx[i ? 'lineTo' : 'moveTo'](sx(q.x), sy(q.y)); }); ctx.closePath(); ctx.stroke(); };
  const connectable = () => { const e = tool === 'select' && !drag && !editing && single(); return e && C.closed(e) && e.type !== 'frame' && Math.min(e.w, e.h) * cam.z >= 28 ? e : null; };
  const dots = e => C.sides(e, 16 / cam.z).map(p => [sx(p.x), sy(p.y)]);

  function render(now) {
    const r = devicePixelRatio || 1;
    W = canvas.clientWidth || 1; H = canvas.clientHeight || 1;
    if (canvas.width !== Math.round(W * r) || canvas.height !== Math.round(H * r)) { canvas.width = Math.round(W * r); canvas.height = Math.round(H * r); }
    if (anim) { const t = Math.min(1, (now - anim.t0) / anim.ms); cam = C.between(anim.from, anim.to, 1 - Math.pow(1 - t, 3)); if (t >= 1) anim = null; else draw(); showZoom(); }
    if (glide) { const dt = Math.min(40, now - glide.at); glide.at = now; cam = { ...cam, x: cam.x - glide.vx * dt / cam.z, y: cam.y - glide.vy * dt / cam.z }; glide.vx *= Math.pow(.994, dt); glide.vy *= Math.pow(.994, dt); if (Math.hypot(glide.vx, glide.vy) < .02) glide = null; else draw(); }
    ctx.setTransform(r, 0, 0, r, 0, 0); ctx.fillStyle = pal.paper; ctx.fillRect(0, 0, W, H);
    if (grid) {
      const g = C.gridLevel(cam.z), level = (step, alpha) => {
        const sp = step * cam.z; if (alpha <= .02 || sp < 6) return;
        ctx.globalAlpha = alpha * .5; ctx.fillStyle = pal.muted; ctx.beginPath();
        for (let x = Math.ceil(wx(0) / step) * step, i = 0; i < 400 && sx(x) < W; x += step, i++) for (let y = Math.ceil(wy(0) / step) * step, j = 0; j < 400 && sy(y) < H; y += step, j++) ctx.rect(sx(x) - .75, sy(y) - .75, 1.5, 1.5);
        ctx.fill(); ctx.globalAlpha = 1;
      };
      level(g.step / 2, g.fine); level(g.step, 1);
    }
    const marks = [];
    paintScene(ctx, { ...cam, w: W, h: H }, shown(), pal, marks);
    if (marks.length) { // contents too small to see leave one faint dot per patch of screen
      const seen = new Set(); ctx.fillStyle = pal.muted; ctx.globalAlpha = .55;
      for (let i = 0; i < marks.length && seen.size < 600; i += 2) { const key = Math.round(marks[i] / 7) + ':' + Math.round(marks[i + 1] / 7); if (seen.has(key)) continue; seen.add(key); ctx.beginPath(); ctx.arc(Math.round(marks[i] / 7) * 7, Math.round(marks[i + 1] / 7) * 7, 1, 0, 6.2832); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    // what is selected, and the handles it offers
    ctx.strokeStyle = ctx.fillStyle = pal.accent; ctx.lineWidth = 1;
    const list = chosen(), one = list.length === 1 ? list[0] : null;
    if (hover && !drag) { const h = elements.find(x => x.id === hover); if (h) { const s = screenBox(h); ctx.globalAlpha = .45; if (h.r) traceTurned(h); else ctx.strokeRect(s.x - 2, s.y - 2, s.w + 4, s.h + 4); ctx.globalAlpha = 1; } }
    if (aim) { const s = screenBox(aim); ctx.globalAlpha = .9; ctx.lineWidth = 2; ctx.strokeRect(s.x - 3, s.y - 3, s.w + 6, s.h + 6); ctx.lineWidth = 1; ctx.globalAlpha = 1; }
    if (aim) for (const f of C.ANCHORS) { const q = C.pinned(aim, f), on = aimPin === f; ctx.beginPath(); ctx.arc(sx(q.x), sy(q.y), on ? 5 : 3, 0, Math.PI * 2); ctx.globalAlpha = on ? 1 : .55; ctx.fill(); ctx.globalAlpha = 1; } // the eight pins; the one under the pointer is larger
    if (list.length && !editing) {
      if (one && C.connector(one)) { for (const [x, y] of ends(one)) { ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 6.2832); ctx.fillStyle = pal.paper; ctx.fill(); ctx.stroke(); } ctx.fillStyle = pal.accent; }
      else {
        if (list.length > 1 && list.length <= 60 || one?.r) { ctx.globalAlpha = .45; for (const e of list) { const s = screenBox(e); if (e.r) traceTurned(e); else ctx.strokeRect(s.x, s.y, s.w, s.h); } ctx.globalAlpha = 1; }
        const s = screenBox(C.union(list)), b = { x: s.x - 5, y: s.y - 5, w: s.w + 10, h: s.h + 10 };
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        if (tool === 'select' && (!drag || drag.kind === 'resize')) for (const [x, y] of handlesOf(b)) { ctx.fillStyle = pal.paper; ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeRect(x - 4, y - 4, 8, 8); }
        const t = tool === 'select' && (!drag || drag.kind === 'turn') ? turnAt() : null;
        if (t) { ctx.beginPath(); ctx.moveTo(t[0], t[1] - 5); ctx.lineTo(t[0], b.y + b.h); ctx.stroke(); ctx.beginPath(); ctx.arc(t[0], t[1], 5, 0, 6.2832); ctx.fillStyle = pal.paper; ctx.fill(); ctx.stroke(); }
        ctx.fillStyle = pal.accent;
      }
      const link = connectable(); if (link) for (const [x, y] of dots(link)) { ctx.globalAlpha = .55; ctx.beginPath(); ctx.arc(x, y, 4, 0, 6.2832); ctx.fill(); ctx.globalAlpha = 1; }
    }
    for (const g of guideLines) { ctx.beginPath(); ctx.moveTo(sx(g[0]), sy(g[1])); ctx.lineTo(sx(g[2]), sy(g[3])); ctx.stroke(); }
    if (marquee) { const s = screenBox(marquee); ctx.setLineDash([4, 4]); ctx.strokeRect(s.x, s.y, s.w, s.h); ctx.setLineDash([]); }
    if (editing) placeEditor();
    placeContext(); paintTrail();
  }
  function draw() { if (!frame) frame = requestAnimationFrame(now => { frame = 0; render(now); }); }
  /** The elements as a PNG data URL on the drawing's paper (or none), fitted to `box`; null when there is nothing. */
  function picture(list, maxSide, box = C.union(list), clear = false) {
    if (!box || !list.length) return null;
    const pad = Math.max(box.w, box.h) * .04 + 1e-9, w = box.w + pad * 2, h = box.h + pad * 2, z = Math.min(maxSide / Math.max(w, h), 2 / Math.min(...list.map(C.K))), out = el('canvas'), c = out.getContext('2d');
    out.width = Math.max(1, Math.round(w * z)); out.height = Math.max(1, Math.round(h * z));
    if (!clear) { c.fillStyle = pal.paper; c.fillRect(0, 0, out.width, out.height); }
    paintScene(c, { x: box.x + box.w / 2, y: box.y + box.h / 2, z, w: out.width, h: out.height }, list, pal); return out.toDataURL('image/png');
  }

  // ---- the camera ----
  let landing = 0;
  function showZoom() { zoomLabel.textContent = C.zoomText(cam.z); }
  function moved() { home = false; viewDirty = page; showZoom(); draw(); }
  function fly(to, ms) {
    sizeNow(); to = { x: to.x, y: to.y, z: C.clampZoom(to.z) }; glide = null;
    if (reduced.matches || ms === 0) { cam = to; anim = null; } else anim = { from: cam, to, t0: performance.now(), ms: ms || Math.min(900, 260 + 70 * Math.abs(Math.log2(to.z / cam.z))) };
    // a window that is not painting runs no frames: the flight still ends where it was going
    clearTimeout(landing); if (anim) { const flight = anim; landing = setTimeout(() => { if (anim === flight) { cam = flight.to; anim = null; showZoom(); draw(); } }, flight.ms + 120); }
    moved();
  }
  function zoomAt(px, py, factor, smooth) {
    sizeNow(); if (px === undefined) { px = W / 2; py = H / 2; }
    const z = C.clampZoom((anim ? anim.to.z : cam.z) * factor), base = anim ? anim.to : cam, x = (px - W / 2) / base.z + base.x, y = (py - H / 2) / base.z + base.y, to = { x: x - (px - W / 2) / z, y: y - (py - H / 2) / z, z };
    if (smooth) fly(to, 180); else { anim = null; cam = to; moved(); }
  }
  const fitTo = (box, fill, max) => { sizeNow(); if (box) fly(C.fit({ x: box.x, y: box.y, w: Math.max(box.w, 1e-9), h: Math.max(box.h, 1e-9) }, W, H, fill, max)); };
  const fitAll = () => elements.length ? fitTo(C.union(elements), .8, 2 / Math.min(...elements.map(C.K))) : fly({ x: 0, y: 0, z: 1 });
  /** Fly inside a shape: to what it holds when that is much smaller than it, else to the shape itself. */
  function dive(e) { const inner = C.contents(elements, e), b = inner.length && C.union(inner); select([]); fitTo(b && b.w < e.w * .25 && b.h < e.h * .25 ? b : e, b && b.w < e.w * .25 ? .6 : .9); }
  const crumbs = () => C.crumbs(elements, anim ? anim.to : cam, W, H);
  function climb() { const path = crumbs(); if (!path.length) return false; path.length > 1 ? fitTo(path[path.length - 2], .9) : fitAll(); return true; }
  let trailKey = '';
  function paintTrail() {
    const path = drag || anim ? null : crumbs(), key = path ? path.map(e => e.id + C.nameOf(e)).join('/') : trailKey;
    if (key === trailKey) return; trailKey = key; trail.replaceChildren(); trail.hidden = !path.length;
    const crumb = (text, fn, here) => { const b = el('button', 'draw-crumb', text); b.type = 'button'; if (here) b.setAttribute('aria-current', 'true'); b.onclick = () => { fn(); canvas.focus(); }; trail.append(b); };
    crumb(first.title || 'Canvas', fitAll); path.forEach((e, i) => { trail.append(el('span', 'draw-crumb-gap', '›')); crumb(C.nameOf(e), () => fitTo(e, .9), i === path.length - 1); });
  }

  // ---- saving: 600 ms after a change, with the note's picture; the view alone is saved on leaving ----
  const scene = () => ({ v: 2, elements, paper, ...(grid ? { grid: true } : {}), ...(hand ? { hand: true } : {}), ...(cover ? { cover } : {}), ...(page ? { camera: { x: cam.x, y: cam.y, z: cam.z } } : kept ? { camera: kept } : {}) });
  function changed() { dirty = true; clearTimeout(timer); timer = setTimeout(flush, 600); paintBar(); paintContext(); draw(); }
  /** Every change goes through here: connectors lose ends whose shape is gone and re-aim at the ones that moved. */
  function settle(list) { const ids = new Set(list.map(e => e.id)); return C.rebind(list.map(e => C.connector(e) && (e.a && !ids.has(e.a) || e.b && !ids.has(e.b)) ? { ...e, a: ids.has(e.a) ? e.a : undefined, b: ids.has(e.b) ? e.b : undefined } : e)); }
  function commit(next, group) { history.record(settle(next), group); elements = history.state; changed(); }
  async function flush() {
    clearTimeout(timer);
    if (saving) { const ok = await saving; return ok && (dirty || viewDirty) ? flush() : ok; }
    if (!dirty && !viewDirty) return true;
    const sent = elements, body = scene(), preview = main || !dirty ? undefined : picture(sent, 1200, cover || undefined);
    saving = (async () => {
      let r = await api.save(id, body, updatedAt, preview);
      let kept = sent;
      if (!r.ok && r.error === 'conflict') { // someone else saved first (the model, or another tab): keep both, joined by element
        const now = await api.get(id); if (!now.ok) return false;
        kept = settle(C.merge(synced, elements, now.drawing.scene.elements)); history.record(kept); elements = history.state; updatedAt = now.drawing.updatedAt; showDraft(now.draft);
        r = await api.save(id, { ...body, elements: kept }, updatedAt, main ? undefined : picture(kept, 1200, cover || undefined));
      }
      if (!r.ok) { status.textContent = r.message || 'Drawing could not be saved'; return false; }
      updatedAt = r.updatedAt; synced = kept; status.textContent = '';
      if (elements === kept) { dirty = false; viewDirty = false; }
      return true;
    })().catch(() => { status.textContent = 'Drawing could not be saved'; return false; });
    const ok = await saving; saving = null; draw(); return ok;
  }
  const leave = async () => { commitEditor(); return flush(); }; boards.set(id, { flush: leave, picture: sc => picture(sc?.elements || [], 1200) });
  if (page) { window.DotDocs = { leave, resume() {} }; listen(window, 'beforeunload', e => { if (dirty || saving) { e.preventDefault(); e.returnValue = ''; } }); } // main asks this before a close, reload or quit
  listen(window, 'blur', () => { space = false; canvas.dataset.pan = 'false'; flush(); });
  function showDraft(on) { draftBar.hidden = !on; }
  async function reload(focus) {
    const r = await api.get(id); if (!r.ok) return;
    showDraft(r.draft);
    if (r.drawing.updatedAt === updatedAt || dirty || saving || drag || editing) return; // unsaved work meets the newer scene in flush()
    updatedAt = r.drawing.updatedAt; synced = r.drawing.scene.elements; history.record(synced); elements = history.state; kept = r.drawing.scene.camera;
    cover = r.drawing.scene.cover || null; if (r.drawing.scene.paper !== paper) { paper = r.drawing.scene.paper; repaper(); } if ((r.drawing.scene.hand === true) !== hand) { hand = !hand; repaper(); }
    select([...selected].filter(i => elements.some(e => e.id === i))); paintBar(); draw();
    if (!page) fitAll(); // beside the chat, the view follows what the model just drew
    else if (focus && [focus.x, focus.y, focus.z].every(Number.isFinite)) { cam.x = focus.x; cam.y = focus.y; cam.z = Math.min(1e5, Math.max(1e-3, focus.z)); draw(); } // §178: a capture to annotate
  }
  off.push(api.onChange(p => { if (p?.id === id) reload(p.focus); }));
  if (api.onZoom) off.push(api.onZoom(dir => dir === 'reset' ? zoomAt(undefined, undefined, 1 / cam.z, true) : zoomAt(undefined, undefined, dir === 'in' ? 1.5 : 1 / 1.5, true))); // the app's own ⌘+, ⌘- and ⌘0 arrive here
  title.onchange = async () => { const name = title.value.trim() || 'Untitled'; title.value = name; const r = await api.rename(id, name); if (r.ok) { if (page) document.title = name; } else status.textContent = r.message || 'Drawing could not be saved'; };
  title.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); canvas.focus(); } };
  { // a model's edit waits here as a draft: Keep it, or Undo back to the scene before it (the owner's own strokes since stay)
    const act = (text, what) => { const b = el('button', 'doc-button', text); b.type = 'button'; b.onclick = async () => { commitEditor(); await flush(); const r = await api.draft(id, what); if (r?.ok) { showDraft(false); await reload(); } else status.textContent = r?.message || 'Drawing could not be saved'; canvas.focus(); }; draftBar.append(b); };
    act('Undo', 'undo'); act('Keep', 'keep'); showDraft(first.draft);
  }

  // ---- the tool row, the zoom readout and the menus ----
  const glyph = (b, name) => { b.innerHTML = window.dotPanelPresets.symbol(name, 'currentColor'); };
  const button = (parent, name, label, fn, key) => { const b = el('button', 'draw-tool'); b.type = 'button'; b.setAttribute('aria-label', label); if (key) b.setAttribute('aria-keyshortcuts', key.toUpperCase()); if (name) glyph(b, name); b.onclick = e => { fn(e); if (!e.defaultPrevented) canvas.focus(); }; parent.append(b); return b; };
  const TOOLS = [['select', 'v', 'Select'], ['pen', 'p', 'Pen'], ['rect', 'r', 'Rectangle'], ['arrow', 'a', 'Arrow'], ['text', 't', 'Text']];
  const MORE = [['ellipse', 'o'], ['diamond', 'd'], ['line', 'l'], ['sticky', 'n'], ['frame', 'f'], ['pill'], ['para'], ['document'], ['cylinder'], ['triangle'], ['hexagon'], ['star'], ['cloud']];
  const KEYS = new Map([...TOOLS.map(([name, key]) => [key, name]), ...MORE.filter(m => m[1]).map(([name, key]) => [key, name]), ['e', 'eraser'], ['1', 'select'], ['2', 'rect'], ['3', 'diamond'], ['4', 'ellipse'], ['5', 'arrow'], ['6', 'line'], ['7', 'pen'], ['8', 'text'], ['0', 'eraser']]);
  const tools = new Map();
  for (const [name, key, label] of TOOLS) tools.set(name, button(bar, 'draw-' + name, label, () => setTool(name), key));
  const shapes = button(bar, 'draw-shapes', 'Shapes', e => { e.preventDefault(); openShapes(); }); shapes.setAttribute('aria-haspopup', 'menu');
  tools.set('eraser', button(bar, 'draw-eraser', 'Eraser', () => setTool('eraser'), 'e'));
  bar.append(el('span', 'draw-gap'));
  const undo = button(bar, 'draw-undo', 'Undo', () => step(false)), redo = button(bar, 'draw-redo', 'Redo', () => step(true));
  const more = button(bar, 'draw-more', 'More', e => { e.preventDefault(); openMore(); }); more.setAttribute('aria-haspopup', 'menu');
  button(zoomBox, 'draw-minus', 'Zoom out', () => zoomAt(undefined, undefined, 1 / 1.5, true));
  const zoomLabel = el('button', 'draw-zoom-value'); zoomLabel.type = 'button'; zoomLabel.setAttribute('aria-label', 'Reset zoom'); zoomLabel.onclick = () => { zoomAt(undefined, undefined, 1 / cam.z, true); canvas.focus(); }; zoomBox.append(zoomLabel);
  button(zoomBox, 'draw-plus', 'Zoom in', () => zoomAt(undefined, undefined, 1.5, true));
  /** A popover of rows or glyphs above (or below) its anchor. rows: [text, fn, checked?]. */
  function popup(anchor, cls, fill) {
    const menu = el('div', cls); menu.setAttribute('popover', 'auto'); menu.setAttribute('role', 'menu'); root.append(menu); fill(menu);
    menu.addEventListener('toggle', e => { if (e.newState === 'closed') menu.remove(); });
    menu.onkeydown = e => { e.stopPropagation(); const rows = [...menu.querySelectorAll('button')], at = rows.indexOf(document.activeElement); if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) { e.preventDefault(); rows[(at + (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1) + rows.length) % rows.length].focus(); } if (e.key === 'Escape') { menu.hidePopover(); canvas.focus(); } };
    if (!menu.children.length) { menu.remove(); return; }
    menu.showPopover(); const box = anchor.getBoundingClientRect(), above = box.top - menu.offsetHeight - 8;
    menu.style.left = Math.max(8, Math.min(box.left + box.width / 2 - menu.offsetWidth / 2, innerWidth - menu.offsetWidth - 8)) + 'px'; menu.style.top = (above >= 8 ? above : Math.min(innerHeight - menu.offsetHeight - 8, box.bottom + 8)) + 'px';
    menu.querySelector('button').focus(); return menu;
  }
  const rows = (anchor, list) => popup(anchor, 'notes-menu', menu => { for (const [text, fn, checked] of list.filter(Boolean)) { const b = el('button', 'doc-button', text); b.type = 'button'; b.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemcheckbox'); if (checked !== undefined) b.setAttribute('aria-checked', String(checked)); b.onclick = async () => { menu.hidePopover(); const r = await fn(); if (r && r.ok === false) status.textContent = r.message || 'Export unavailable'; canvas.focus(); }; menu.append(b); } });
  let recent = []; try { recent = JSON.parse(localStorage.getItem('dot-draw-shapes') || '[]').filter(n => MORE.some(m => m[0] === n)); } catch {}
  function openShapes() {
    const order = [...recent, ...MORE.map(m => m[0]).filter(n => !recent.includes(n))];
    popup(shapes, 'draw-shapes', menu => { for (const name of order) button(menu, 'draw-' + name, C.NAMES[name], () => { menu.hidePopover(); setTool(name); }, MORE.find(m => m[0] === name)[1]).setAttribute('role', 'menuitem'); });
  }
  // ---- library: pieces to reuse, one click from the canvas (§169) ----
  // shortcut: kept in this profile's page storage, so it is not in backups or shared between profiles; move it to the
  // Notes store when owners keep more than a handful of pieces.
  const LIB_KEY = 'dot-draw-library', STARTERS = [['Flow', 'Start -> Step -> Check\nCheck -> Done'], ['Tree', 'Root\n  Left\n  Right'], ['Cycle', 'Plan -> Build -> Test -> Plan'], ['Pipeline', 'Input -> Process -> Output']];
  // §175: the library lives with the profile's drawings (and so its backups); an older page-storage library moves there once
  let library = null, remote = null, fetched = !api.library;
  const libraryReady = fetched ? Promise.resolve() : api.library().then(r => { if (r?.ok) remote = r.library; }, () => {}).finally(() => { fetched = true; });
  function loadLibrary() {
    if (library) return library;
    let saved = remote, moved = false;
    if (!Array.isArray(saved)) { try { saved = JSON.parse(localStorage.getItem(LIB_KEY)); moved = !!api.saveLibrary && Array.isArray(saved); } catch {} }
    library = Array.isArray(saved) ? saved.flatMap(it => { try { const list = C.scene({ v: 2, elements: it.elements }).elements; return list.length ? [{ name: String(it.name || 'Piece').slice(0, 60), elements: list }] : []; } catch { return []; } }).slice(0, 60)
      : STARTERS.flatMap(([name, text]) => { const g = C.flow(text); return g ? [{ name, elements: C.flowElements(g, { ...style, stroke: 'ink', fill: null, dash: null, rough: 1, width: 2, size: 16 }, 1, { x: 0, y: 0 }, measure) }] : []; });
    if (moved) Promise.resolve(api.saveLibrary(library)).then(r => { if (r?.ok) try { localStorage.removeItem(LIB_KEY); } catch {} }, () => {});
    return library;
  }
  const saveLibrary = () => { if (api.saveLibrary) { Promise.resolve(api.saveLibrary(library)).catch(() => {}); return; } try { localStorage.setItem(LIB_KEY, JSON.stringify(library)); } catch {} };
  const shelf = el('aside', 'draw-library'); shelf.hidden = true; shelf.setAttribute('aria-label', 'Library'); root.append(shelf);
  const libraryBtn = button(bar, 'draw-library', 'Library', () => { shelf.hidden = !shelf.hidden; libraryBtn.setAttribute('aria-pressed', String(!shelf.hidden)); try { localStorage.setItem(LIB_KEY + '-open', shelf.hidden ? '' : '1'); } catch {} if (!shelf.hidden) paintLibrary(); });
  bar.insertBefore(libraryBtn, shapes.nextSibling);
  if (first.board) { // §181: a board takes cards: a tab (with a snapshot), a Notes page or a drawing
    const addBtn = button(bar, 'draw-plus', 'Add', async e => {
      e.preventDefault(); const src = await api.cardSources(); if (!src?.ok) return;
      const pick = (list, kind) => list.length ? () => rows(addBtn, list.map(it => [it.title || 'Untitled', () => addCard(kind, it.ref)])) : null;
      rows(addBtn, [['Tab', pick(src.tabs, 'tab')], ['Note', pick(src.notes, 'note')], ['Drawing', pick(src.drawings, 'draw')]].filter(r => r[1]));
    });
    addBtn.setAttribute('aria-haspopup', 'menu'); bar.insertBefore(addBtn, libraryBtn);
  }
  /** §183: labelled boxes become a dashboard laid out the same way; the model picks a widget for each label. */
  async function makeDashboard(list) {
    status.textContent = 'Making a dashboard…';
    const r = await api.sketchDashboard(C.sketchLayout(list)).catch(() => null);
    status.textContent = r?.ok ? '' : r?.message || 'Could not make a dashboard';
  }
  async function addCard(kind, ref) {
    const r = await api.cardAdd(kind, ref);
    if (!r?.ok) { status.textContent = r?.message || 'Could not add that'; return; }
    const k = kNow(), c = middle(), w = 240 * k, h = (r.card.shot ? 210 : 110) * k;
    place([{ id: C.id(), type: 'card', x: c.x - w / 2, y: c.y - h / 2, w, h, stroke: 'ink', width: 1, rough: 0, seed: rand31(), ...(k !== 1 ? { k } : {}), card: r.card }]);
  }
  /** A library piece at the size it was made, re-made for the zoom the owner is at now. */
  function pieceNow(it) {
    const f = kNow() / C.K(it.elements[0]), b = C.union(it.elements), c = { x: cam.x, y: cam.y }, to = { x: c.x - b.w * f / 2, y: c.y - b.h * f / 2, w: b.w * f, h: b.h * f };
    return copied(it.elements, 0).map(x => { const y = C.scale(x, b, to), k = +(C.K(x) * f).toPrecision(6); return { ...y, k: Math.abs(k - 1) < 1e-9 ? undefined : k, ...(x.size && x.type !== 'text' ? { size: x.size * f } : {}) }; });
  }
  function paintLibrary() {
    if (!fetched) { libraryReady.then(paintLibrary); return; }
    loadLibrary(); shelf.replaceChildren();
    const add = el('button', 'draw-lib-add', 'Add selection'); add.type = 'button'; add.disabled = !chosen().length;
    add.onclick = () => { const list = chosen(); if (!list.length) return; const b = C.union(list); library = [{ name: (list.find(x => x.text)?.text || 'Piece').split('\n')[0].slice(0, 60), elements: copied(list, 0).map(x => C.translate(x, -b.x, -b.y)) }, ...library].slice(0, 60); saveLibrary(); paintLibrary(); };
    shelf.append(add);
    library.forEach((it, i) => {
      const b = el('button', 'draw-lib-item'); b.type = 'button'; b.setAttribute('aria-label', it.name); b.title = it.name;
      const img = el('img'); img.alt = ''; img.draggable = false; const src = picture(it.elements, 220, undefined, true); if (src) img.src = src; b.append(img);
      b.onclick = () => { let list; try { list = C.scene({ v: 2, elements: pieceNow(it) }).elements; } catch { return; } place(list); canvas.focus(); };
      const drop = e => { e.preventDefault(); e.stopPropagation(); library = library.filter((_, j) => j !== i); saveLibrary(); paintLibrary(); (shelf.querySelectorAll('.draw-lib-item')[Math.min(i, library.length - 1)] || add).focus(); };
      b.oncontextmenu = drop; b.onkeydown = e => { if (e.key === 'Delete' || e.key === 'Backspace') drop(e); };
      shelf.append(b);
    });
  }
  try { if (localStorage.getItem(LIB_KEY + '-open') && page) { shelf.hidden = false; libraryBtn.setAttribute('aria-pressed', 'true'); queueMicrotask(paintLibrary); } } catch {}
  const exporting = list => { const whole = list === elements, ids = whole ? {} : { ids: list.map(e => e.id) }; return [
    ['Copy image', async () => { commitEditor(); return api.copy(picture(list, 4096)); }],
    !first.private && ['Export PNG', async () => { commitEditor(); return await flush() && api.export(id, 'png', { data: picture(list, 4096) }); }],
    !first.private && ['Export SVG', async () => { commitEditor(); return await flush() && api.export(id, 'svg', ids); }],
    !first.private && ['Export PDF', async () => { commitEditor(); return await flush() && api.export(id, 'pdf', { data: picture(list, 4096) }); }], // §180: a marked-up page saved as a copy
    !first.private && !whole && ['Export clear PNG', async () => { commitEditor(); return await flush() && api.export(id, 'png', { data: picture(list, 4096, undefined, true) }); }]]; };
  function openMore() {
    rows(more, [['Find', openFind], ['Grid', () => { grid = !grid; viewDirty = true; draw(); }, grid], ['Hand-drawn font', () => { hand = !hand; repaper(); changed(); }, hand], ['White paper', () => { paper = paper === 'white' ? 'look' : 'white'; repaper(); changed(); }, paper === 'white'],
      elements.length && ['Fit all', fitAll], elements.some(e => e.lock) && ['Unlock all', () => commit(elements.map(e => e.lock ? { ...e, lock: undefined } : e))], cover && ['Clear cover', () => { cover = null; changed(); }],
      ...(elements.length ? exporting(elements) : [])]);
  }
  function paintBar() {
    for (const [name, b] of tools) b.setAttribute('aria-pressed', String(tool === name));
    shapes.setAttribute('aria-pressed', String(MORE.some(m => m[0] === tool)));
    undo.disabled = !history.canUndo; redo.disabled = !history.canRedo;
  }
  /** A drawing tool stays chosen until another is picked (Esc or V goes back to select). */
  function setTool(name) {
    commitEditor(); tool = name; canvas.dataset.tool = name === 'select' ? 'select' : name === 'eraser' ? 'eraser' : 'draw';
    if (MORE.some(m => m[0] === name)) { recent = [name, ...recent.filter(n => n !== name)].slice(0, 5); try { localStorage.setItem('dot-draw-shapes', JSON.stringify(recent)); } catch {} }
    if (name !== 'select') select([]); paintBar(); draw();
  }
  function step(forward) { commitEditor(); const state = forward ? history.redo() : history.undo(); if (!state) return; elements = state; select([...selected].filter(i => elements.some(e => e.id === i))); changed(); }
  function select(ids) { selected = C.expand(elements, new Set(ids)); paintContext(); draw(); const add = root.querySelector('.draw-lib-add'); if (add) add.disabled = !selected.size; }

  // ---- the bar beside a selection: only what applies to it ----
  const cycle = (list, v) => list[(list.indexOf(v) + 1) % list.length];
  const patch = (applies, change) => commit(elements.map(e => selected.has(e.id) && applies(e) ? change(e) : e));
  const sized = (e, size) => e.type === 'text' ? { ...e, size, w: Math.max(...e.text.split('\n').map(l => measure(l, size))), h: e.text.split('\n').length * size * 1.25 } : grown({ ...e, size });
  /** A shape is at least as tall as its label needs, growing about its middle. */
  function grown(e) { if (!C.closed(e) || !e.text) return e; const need = C.labelHeight(e, measure); return need > e.h ? { ...e, y: e.y - (need - e.h) / 2, h: need } : e; }
  function paintContext() {
    const list = chosen(), shapesIn = list.filter(e => C.closed(e) && e.type !== 'frame'), lines = list.filter(C.connector), words = list.filter(e => e.text && e.type !== 'frame'), boxes = shapesIn.filter(e => e.type !== 'sticky');
    const s0 = list[0], key = list.map(e => e.id).join() + '|' + (s0 ? [s0.stroke, s0.fill, s0.solid, s0.width, s0.dash, s0.rough, s0.route, s0.ha, s0.hb, s0.size, s0.g, s0.type].join() : '');
    if (key === contextKey) return; contextKey = key; context.replaceChildren();
    if (!list.length) { context.hidden = true; return; }
    const sample = (set, field, fallback) => set[0]?.[field] ?? fallback;
    for (const colour of C.COLOURS) { const b = button(context, null, 'Colour: ' + colour, () => { style.stroke = colour; patch(() => true, e => ({ ...e, stroke: colour, ...(e.fill ? { fill: colour } : {}) })); }); b.className = 'draw-swatch'; b.style.background = pal[colour]; b.setAttribute('aria-pressed', String(list.every(e => e.stroke === colour))); }
    context.append(el('span', 'draw-gap'));
    if (boxes.length) { const now = !boxes[0].fill ? 0 : boxes[0].solid ? 2 : 1; button(context, 'draw-fill-' + now, 'Fill: ' + ['none', 'tint', 'solid'][now], () => { const next = (now + 1) % 3; style.fill = [null, 'tint', 'solid'][next]; patch(e => boxes.includes(e), e => ({ ...e, fill: next ? e.stroke : undefined, solid: next === 2 ? true : undefined })); }); }
    if (list.some(e => !['text', 'image', 'sticky', 'frame'].includes(e.type))) { const now = sample(list.filter(e => !['text', 'image', 'sticky', 'frame'].includes(e.type)), 'width', 2); button(context, 'draw-width-' + now, 'Stroke width', () => { style.width = cycle(C.WIDTHS, now); patch(e => !['text', 'image', 'sticky', 'frame'].includes(e.type), e => ({ ...e, width: style.width })); }); }
    if (boxes.length || lines.length) {
      const set = [...boxes, ...lines], dash = sample(set, 'dash', null), at = dash ? C.DASHES.indexOf(dash) + 1 : 0;
      button(context, 'draw-dash-' + at, 'Line: ' + ['solid', 'dashed', 'dotted'][at], () => { style.dash = [null, ...C.DASHES][(at + 1) % 3]; patch(e => set.includes(e), e => ({ ...e, dash: style.dash || undefined })); });
      const rough = sample(set, 'rough', 1); button(context, 'draw-rough-' + rough, 'Roughness: ' + ['clean', 'soft', 'sketchy'][rough], () => { style.rough = cycle(C.ROUGH, rough); patch(e => set.includes(e), e => ({ ...e, rough: style.rough })); });
    }
    if (lines.length) {
      const route = lines[0].route || 'straight', at = ['straight', ...C.ROUTES].indexOf(route);
      button(context, 'draw-route-' + at, 'Path: ' + route, () => { const next = [undefined, ...C.ROUTES][(at + 1) % 3]; patch(C.connector, e => ({ ...e, route: next })); });
      for (const [end, text] of [['ha', 'Start'], ['hb', 'End']]) { const now = C.heads(lines[0])[end]; button(context, 'draw-head-' + now, text + ': ' + now, () => patch(C.connector, e => ({ ...e, [end]: cycle(C.HEADS, now) }))).dataset.end = end; }
    }
    if (words.length) { const now = words[0].size / C.K(words[0]), at = SIZES.findIndex(s => Math.abs(s - now) < .5); button(context, 'draw-size', 'Text size', () => { style.size = SIZES[(at + 1) % SIZES.length]; patch(e => words.includes(e), e => sized(e, style.size * C.K(e))); }); }
    if (list.length > 1) button(context, 'draw-align', 'Align', e => { e.preventDefault(); popup(e.currentTarget, 'draw-shapes draw-four', menu => { for (const [mode, text] of [['left', 'Align left'], ['centre', 'Align centre'], ['right', 'Align right'], ['top', 'Align top'], ['middle', 'Align middle'], ['bottom', 'Align bottom'], ['across', 'Space across'], ['down', 'Space down']]) button(menu, 'draw-al-' + mode, text, () => { menu.hidePopover(); const by = C.align(chosen().filter(x => !C.connector(x) || !x.a && !x.b), mode); commit(elements.map(x => by.has(x.id) ? C.translate(x, ...by.get(x.id)) : x)); }).setAttribute('role', 'menuitem'); }); }).setAttribute('aria-haspopup', 'menu');
    button(context, 'draw-more', 'Selection', e => { e.preventDefault(); const now = chosen(), one = now.length === 1 ? now[0] : null, grouped = now.some(x => x.g);
      rows(e.currentTarget, [one && C.closed(one) && ['Dive in', () => dive(one)], !main && ['Use as cover', () => { cover = C.union(now); changed(); }], ['Duplicate', duplicate],
        document.documentElement.dataset.dotAi !== 'off' && !first.private && api.sketchDashboard && C.sketchLayout(now).length && ['Make dashboard', () => makeDashboard(now)], // §183
        now.length > 1 && !grouped && ['Group', () => { const g = C.id(); patch(() => true, x => ({ ...x, g })); }], grouped && ['Ungroup', () => patch(() => true, x => ({ ...x, g: undefined }))],
        ['Lock', () => { patch(() => true, x => ({ ...x, lock: true })); select([]); }], ['Bring to front', () => commit([...elements.filter(x => !selected.has(x.id)), ...now])], ['Send to back', () => commit([...now, ...elements.filter(x => !selected.has(x.id))])],
        ...exporting(now)]); }).setAttribute('aria-haspopup', 'menu');
    context.hidden = false;
  }
  function placeContext() {
    const list = chosen(); if (!list.length || drag || editing || anim) { context.dataset.away = 'true'; return; }
    const s = screenBox(C.union(list)), w = context.offsetWidth, h = context.offsetHeight, above = s.y - h - 22;
    context.dataset.away = String(s.x > W || s.y > H || s.x + s.w < 0 || s.y + s.h < 0);
    context.style.left = Math.max(8, Math.min(W - w - 8, s.x + s.w / 2 - w / 2)) + 'px'; context.style.top = Math.max(8, Math.min(H - h - 64, above >= 8 ? above : s.y + s.h + (turnAt() ? 54 : 22))) + 'px';
  }

  // ---- pointer ----
  const world = e => ({ x: wx(e.offsetX), y: wy(e.offsetY) });
  const stepNow = () => grid ? C.gridLevel(cam.z).step : 0;
  const snapped = p => { const s = stepNow(); return s ? { x: C.snap(p.x, s), y: C.snap(p.y, s) } : p; };
  const kNow = () => { const k = +(1 / cam.z).toPrecision(3); return Math.abs(k - 1) < .02 ? 1 : k; };
  const fresh = (type, k = kNow()) => ({ id: C.id(), type, stroke: type === 'frame' ? 'muted' : type === 'sticky' && ['ink', 'muted'].includes(style.stroke) ? 'accent' : style.stroke, width: style.width, rough: type === 'frame' ? 0 : style.rough, seed: rand31(), ...(k !== 1 ? { k } : {}),
    ...(style.dash && (C.closed({ type }) || C.connector({ type })) && type !== 'frame' ? { dash: style.dash } : {}), ...(style.fill && C.closed({ type }) && !['frame', 'sticky'].includes(type) ? { fill: style.stroke, ...(style.fill === 'solid' ? { solid: true } : {}) } : {}) });
  const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  const near = (e, x, y, r = 8) => Math.abs(e.offsetX - x) <= r && Math.abs(e.offsetY - y) <= r;
  const bindable = p => C.shapeAt(elements, p.x, p.y, Math.max(W, H) * 1.2 / cam.z);
  function handleAt(e) {
    const list = chosen(); if (!list.length || list.length === 1 && C.connector(list[0])) return -1;
    const s = screenBox(C.union(list)); return handlesOf({ x: s.x - 5, y: s.y - 5, w: s.w + 10, h: s.h + 10 }).findIndex(([x, y]) => near(e, x, y));
  }
  function shaped(d, to, square) {
    let w = Math.abs(to.x - d.from.x), h = Math.abs(to.y - d.from.y); if (square) w = h = Math.max(w, h);
    return { ...d.base, x: to.x < d.from.x ? d.from.x - w : d.from.x, y: to.y < d.from.y ? d.from.y - h : d.from.y, w, h };
  }
  /** A connector being drawn or re-aimed: its two ends, each on a shape or free. */
  // An end dropped on a corner or side middle of a shape is pinned there (pa, pb) and stays put when shapes move;
  // dropped anywhere else on the shape it aims itself at the other end, as before.
  const pin = (shape, p) => shape ? C.anchorAt(shape, p.x, p.y, 14 / cam.z) || undefined : undefined;
  function linked(base, a, b, from, to, pa, pb) { const e = { ...base, a: a?.id, b: b?.id, pa: a ? pa : undefined, pb: b ? pb : undefined, ...C.fromPoints([from.x, from.y, to.x, to.y]) }; return C.rebind([...elements.filter(x => x.id !== e.id), e]).find(x => x.id === e.id); }
  const erase = p => { const kept = elements.filter(e => e.lock || !C.hit(e, p.x, p.y, 8 / cam.z)); if (kept.length !== elements.length) { elements = kept; draw(); } };
  /** Everything not moving that the moving box could line up with: what is on screen, large enough to matter. */
  const mates = moving => elements.filter(e => !moving.has(e.id) && !C.connector(e) && e.type !== 'pen' && e.x + e.w >= wx(0) && e.x <= wx(W) && e.y + e.h >= wy(0) && e.y <= wy(H) && Math.max(e.w, e.h) * cam.z > 8).slice(0, 300);
  canvas.onpointerdown = e => {
    hover = null; canvas.style.cursor = '';
    sizeNow(); commitEditor(); canvas.focus(); anim = glide = null; try { canvas.setPointerCapture(e.pointerId); } catch {} // capture only keeps a drag alive outside the canvas
    const p = world(e);
    if (e.button === 1 || e.button === 0 && space) { drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam, at: performance.now(), vx: 0, vy: 0, lx: e.clientX, ly: e.clientY }; return; }
    if (e.button !== 0) return;
    if (tool === 'select') {
      const one = single(), link = connectable(), end = one && C.connector(one) ? ends(one).findIndex(([x, y]) => near(e, x, y, 9)) : -1, dot = link ? dots(link).findIndex(([x, y]) => near(e, x, y, 9)) : -1, handle = end < 0 && dot < 0 ? handleAt(e) : -1;
      const turnHandle = end < 0 && dot < 0 && handle < 0 && turnAt(), turning = turnHandle && near(e, turnHandle[0], turnHandle[1], 9);
      const under = end < 0 && dot < 0 && handle < 0 && !turning && C.pick(elements, p.x, p.y, 6 / cam.z);
      if (turning) { const c = C.centre(one); drag = { kind: 'turn', target: one, c, from: Math.atan2(p.y - c.y, p.x - c.x), start: one.r || 0, base: elements }; }
      else if (end >= 0) drag = { kind: 'end', which: end, base: elements, target: one };
      else if (dot >= 0) drag = { kind: 'link', base: { ...fresh('arrow', C.K(link)), route: 'elbow' }, a: link, from: C.centre(link), quick: true };
      else if (handle >= 0) { const box = C.union(chosen()), c = handlesOf(box), o = handle < 4 ? (handle + 2) % 4 : 4 + (handle - 2) % 4; drag = { kind: 'resize', box, anchor: { x: c[o][0], y: c[o][1] }, axis: handle < 4 ? '' : handle % 2 ? 'x' : 'y', even: turnedIn(), base: elements }; }
      else if (under) { if (e.shiftKey) selected.has(under.id) ? select([...selected].filter(i => i !== under.id)) : select([...selected, under.id]); else if (!selected.has(under.id)) select([under.id]); drag = { kind: 'move', from: p, base: elements, set: C.carried(elements, selected), clone: e.altKey }; }
      else { if (!e.shiftKey) select([]); drag = { kind: 'marquee', from: p, keep: new Set(selected) }; }
      draw(); return;
    }
    select([]);
    if (tool === 'eraser') { drag = { kind: 'erase', base: elements }; erase(p); return; }
    if (tool === 'text') { openText(snapped(p)); return; }
    if (tool === 'pen') { drag = { kind: 'pen', base: fresh('pen'), pts: [p.x, p.y], pr: [e.pointerType === 'pen' && e.pressure ? e.pressure : .5], at: e.timeStamp || performance.now(), last: [e.offsetX, e.offsetY] }; return; }
    if (tool === 'line' || tool === 'arrow') { const a = bindable(p); drag = { kind: 'link', base: fresh(tool), a, pa: pin(a, p), from: snapped(p) }; return; }
    drag = { kind: 'shape', base: fresh(tool), from: snapped(p), sx: e.offsetX, sy: e.offsetY };
  };
  /** Nothing pressed: say what a press here would do — the cursor, a faint outline on what would be picked, and the
   *  pins of the shape an arrow would start from. */
  function hovering(e) {
    const p = world(e); let cursor = '', over = null, pins = null;
    if (space) cursor = '';
    else if (tool === 'select') {
      const one = single(), link = connectable();
      if (one && C.connector(one) && ends(one).some(([x, y]) => near(e, x, y, 9)) || link && dots(link).some(([x, y]) => near(e, x, y, 9))) cursor = 'crosshair';
      else { const h = handleAt(e), t = h < 0 && turnAt(); if (h >= 4) cursor = h % 2 ? 'ew-resize' : 'ns-resize'; else if (h >= 0) cursor = h % 2 ? 'nesw-resize' : 'nwse-resize'; else if (t && near(e, t[0], t[1], 9)) cursor = 'grab'; else { over = C.pick(elements, p.x, p.y, 6 / cam.z) || null; if (over) cursor = over.lock ? '' : 'move'; } }
    } else if (tool === 'line' || tool === 'arrow') pins = bindable(p) || null;
    canvas.style.cursor = cursor;
    const id = over && !selected.has(over.id) ? over.id : null, pinNow = pins ? pin(pins, p) || null : null;
    if (id !== hover || pins !== aim || pinNow !== aimPin) { hover = id; aim = pins; aimPin = pinNow; draw(); }
  }
  canvas.onpointerleave = () => { if (!drag && (hover || aim)) { hover = null; aim = null; aimPin = null; draw(); } };
  canvas.onpointermove = e => {
    if (!drag) { hovering(e); return; }
    const p = world(e), d = drag;
    if (d.kind === 'pan') { const now = performance.now(), dt = Math.max(1, now - d.at); d.vx = d.vx * .6 + (e.clientX - d.lx) / dt * .4; d.vy = d.vy * .6 + (e.clientY - d.ly) / dt * .4; d.at = now; d.lx = e.clientX; d.ly = e.clientY; cam = { ...d.cam, x: d.cam.x - (e.clientX - d.sx) / cam.z, y: d.cam.y - (e.clientY - d.sy) / cam.z }; moved(); return; }
    if (d.kind === 'move') {
      let dx = p.x - d.from.x, dy = p.y - d.from.y; const s = stepNow(); guideLines = [];
      if (s) { dx = C.snap(dx, s); dy = C.snap(dy, s); }
      else if (!e.metaKey && !e.ctrlKey) { const box = C.union(d.base.filter(x => d.set.has(x.id) && !C.connector(x))); if (box) { const g = C.guides({ ...box, x: box.x + dx, y: box.y + dy }, mates(d.set), 6 / cam.z); dx += g.dx; dy += g.dy; guideLines = g.lines; } }
      d.moved = d.moved || Math.hypot(dx, dy) * cam.z > 2;
      if (d.moved) elements = C.rebind(d.base.map(x => d.set.has(x.id) ? C.translate(x, dx, dy) : x));
    }
    else if (d.kind === 'resize') {
      let q = snapped(p), w = Math.max(1 / cam.z, Math.abs(q.x - d.anchor.x)), h = Math.max(1 / cam.z, Math.abs(q.y - d.anchor.y));
      if (d.axis === 'x') h = d.box.h; else if (d.axis === 'y') w = d.box.w;
      else if ((e.shiftKey || d.even) && d.box.w && d.box.h) { const k = Math.max(w / d.box.w, h / d.box.h); w = d.box.w * k; h = d.box.h * k; }
      const to = { x: d.axis === 'y' ? d.box.x : q.x < d.anchor.x ? d.anchor.x - w : d.anchor.x, y: d.axis === 'x' ? d.box.y : q.y < d.anchor.y ? d.anchor.y - h : d.anchor.y, w, h };
      d.moved = true; elements = C.rebind(d.base.map(x => selected.has(x.id) ? grown(C.scale(x, d.box, to)) : x));
    }
    else if (d.kind === 'turn') { // §215: Shift turns in 15° steps; near a quarter turn it settles on it
      let a = d.start + Math.atan2(p.y - d.c.y, p.x - d.c.x) - d.from; const step = Math.PI / 12, quarter = Math.PI / 2;
      a = e.shiftKey ? Math.round(a / step) * step : Math.abs(a - Math.round(a / quarter) * quarter) < .06 ? Math.round(a / quarter) * quarter : a;
      a = ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; if (Math.abs(a) < 1e-6) a = 0;
      d.moved = true; elements = C.rebind(d.base.map(x => { if (x.id !== d.target.id) return x; const { r, ...rest } = x; return a ? { ...rest, r: a } : rest; }));
    }
    else if (d.kind === 'marquee') { marquee = rect(d.from, p); selected = C.expand(elements, new Set([...d.keep, ...elements.filter(x => !x.lock && C.enclosed(x, marquee)).map(x => x.id)])); }
    else if (d.kind === 'erase') erase(p);
    else if (d.kind === 'link') { const b = bindable(p); aim = b && b !== d.a ? b : null; aimPin = pin(aim, p) || null; draft = linked(d.base, d.a, aim, d.from, aim ? C.centre(aim) : snapped(p), d.pa, aimPin || undefined); d.to = snapped(p); }
    else if (d.kind === 'end') {
      const b = bindable(p), other = d.target[d.which ? 'a' : 'b']; aim = b && b.id !== other ? b : null; const pts = C.absolute(d.target), at = aim ? C.centre(aim) : snapped(p);
      aimPin = pin(aim, p) || null;
      const next = { ...d.target, [d.which ? 'b' : 'a']: aim?.id, [d.which ? 'pb' : 'pa']: aimPin || undefined, ...C.fromPoints(d.which ? [pts[0], pts[1], at.x, at.y] : [at.x, at.y, pts[2], pts[3]]) };
      d.moved = true; elements = C.rebind(d.base.map(x => x.id === next.id ? next : x));
    }
    else if (d.kind === 'pen') {
      // every sample the device took since the last frame, not only the last one: fast strokes stay round
      for (const ev of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) {
        const n = d.pts.length, lx = d.pts[n - 2], ly = d.pts[n - 1], gap = Math.hypot(ev.offsetX - d.last[0], ev.offsetY - d.last[1]);
        if (gap < 1.5 || n >= C.LIMITS.points * 2) continue;
        const q = world(ev), now = ev.timeStamp || performance.now(), speed = gap / Math.max(1, now - d.at), was = d.pr[d.pr.length - 1], press = ev.pointerType === 'pen' && ev.pressure ? ev.pressure : Math.max(.12, Math.min(1, 1.05 - speed * .45));
        d.pts.push(lx + (q.x - lx) * .65, ly + (q.y - ly) * .65); d.pr.push(Math.round((was * .7 + press * .3) * 100) / 100); d.at = now; d.last = [ev.offsetX, ev.offsetY];
        clearTimeout(d.hold); d.tidy = null; d.hold = setTimeout(() => tidy(d), 520);
      }
      draft = d.tidy || { ...d.base, ...C.fromPoints(d.pts), pr: d.pr };
    }
    else if (d.kind === 'shape') draft = shaped(d, snapped(p), e.shiftKey);
    draw();
  };
  /** Hold still at the end of a stroke: a rough box, ring, diamond, triangle, line or arrow becomes the clean shape. */
  function tidy(d) {
    if (drag !== d) return; const found = C.recognise(d.pts); if (!found) return;
    d.tidy = found.points ? { ...fresh(found.type, C.K(d.base)), ...C.fromPoints(found.points) } : { ...fresh(found.type, C.K(d.base)), x: found.x, y: found.y, w: found.w, h: found.h };
    draft = d.tidy; draw();
  }
  const release = e => {
    const d = drag; drag = null; guideLines = []; aim = null; aimPin = null; if (!d) return;
    if (d.kind === 'pan') { if (!reduced.matches && Math.hypot(d.vx, d.vy) > .15 && performance.now() - d.at < 60) { glide = { vx: d.vx, vy: d.vy, at: performance.now() }; } draw(); return; }
    if (d.kind === 'move') { if (d.moved) { const next = elements; elements = d.base; if (d.clone) { const copies = copied(next.filter(x => d.set.has(x.id)), 0); commit([...d.base, ...copies]); select(copies.map(c => c.id)); } else commit(next); } } // Option-drag leaves the original and moves a copy
    else if (d.kind === 'resize' || d.kind === 'end' || d.kind === 'turn') { if (d.moved) { const next = elements; elements = d.base; commit(next); } }
    else if (d.kind === 'erase') { if (elements !== d.base) { const kept = elements; elements = d.base; commit(kept); } }
    else if (d.kind === 'marquee') { marquee = null; paintContext(); }
    else if (d.kind === 'pen') {
      clearTimeout(d.hold); const raw = { ...d.base, ...C.fromPoints(d.pts), pr: d.pr }; draft = null;
      commit([...elements, raw]); // the stroke itself is always one step, so undo after a tidy gives it back
      if (d.tidy) { commit(elements.map(x => x.id === raw.id ? d.tidy : x)); select([d.tidy.id]); }
    }
    else if (d.kind === 'shape') {
      let made = draft; draft = null;
      if (!made || (made.w < 4 / cam.z && made.h < 4 / cam.z)) { const k = C.K(d.base), w = (d.base.type === 'sticky' ? 150 : d.base.type === 'frame' ? 420 : 140) * k, h = (d.base.type === 'sticky' ? 150 : d.base.type === 'frame' ? 280 : d.base.type === 'diamond' ? 100 : 76) * k; made = { ...d.base, x: d.from.x - w / 2, y: d.from.y - h / 2, w, h }; } // a click places one at its usual size
      commit([...elements, made]); select([made.id]);
    }
    else if (d.kind === 'link') {
      const made = draft; draft = null; if (!made || !d.to) { draw(); return; }
      if (d.quick && !made.b) { // dropped on empty paper: a copy of the shape appears there, joined
        const copy = { ...d.a, id: C.id(), seed: rand31(), text: undefined, size: undefined, x: d.to.x - d.a.w / 2, y: d.to.y - d.a.h / 2 };
        commit([...elements, copy, { ...made, b: copy.id }]); select([copy.id]); openLabel(elements.find(x => x.id === copy.id));
      } else if (Math.hypot(made.w, made.h) * cam.z >= 6) { commit([...elements, made]); select([made.id]); }
    }
    paintBar(); draw();
  };
  canvas.onpointerup = release; canvas.onpointercancel = release;
  /** Does this shape hold things too small to see from here? */
  const hides = e => C.contents(elements, e).some(x => Math.max(x.w, x.h) * cam.z < 5);
  // Double-click: text and labels are edited in place; a frame, or a shape hiding small contents, is dived into; empty paper starts text.
  canvas.ondblclick = e => {
    if (tool !== 'select') return;
    sizeNow(); const p = world(e), under = C.pick(elements, p.x, p.y, 6 / cam.z) || C.shapeAt(elements, p.x, p.y, Math.max(W, H) * 1.2 / cam.z, true);
    if (!under) { openText(snapped(p)); return; }
    if (under.type === 'card') { api.cardOpen?.(under.card); return; } // §181: a card opens what it points at
    if (under.type === 'text') openText(under, under);
    else if (under.type === 'frame') p.y < under.y ? openLabel(under) : dive(under);
    else if (C.closed(under) && hides(under)) dive(under);
    else if (C.closed(under) || C.connector(under)) { select([under.id]); openLabel(under); }
  };
  canvas.addEventListener('wheel', e => { e.preventDefault(); sizeNow(); glide = null; if (e.ctrlKey || e.metaKey) zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * .01)); else { anim = null; cam = { ...cam, x: cam.x + e.deltaX / cam.z, y: cam.y + e.deltaY / cam.z }; moved(); } }, { passive: false });

  // ---- text: a plain textarea over the canvas while typing, part of the element afterwards ----
  function placeEditor() {
    const b = editing, t = b.node, px = Math.max(4, Math.min(400, b.size * cam.z)); t.style.fontSize = px + 'px';
    if (b.label) { const e = elements.find(x => x.id === b.target.id) || b.target, mid = C.connector(e) ? (() => { const r = C.route(e).pts, m = r.length / 2 >> 1; return { x: (r[0] + r[r.length - 2]) / 2, y: m ? (r[1] + r[r.length - 1]) / 2 : r[1] }; })() : C.centre(e), room = C.connector(e) ? 220 * C.K(e) : e.type === 'frame' ? 180 * C.K(e) : e.w * (C.ROOM[e.type] || 1);
      const w = Math.max(40, room * cam.z); t.style.width = w + 'px'; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px';
      t.style.left = sx(e.type === 'frame' ? e.x : mid.x) - (e.type === 'frame' ? 0 : w / 2) + 'px'; t.style.top = (e.type === 'frame' ? sy(e.y) - px * 1.6 : sy(mid.y) - t.offsetHeight / 2) + 'px'; }
    else { t.style.left = sx(b.x) + 'px'; t.style.top = sy(b.y) + 'px'; const lines = (t.value || ' ').split('\n'); t.style.width = Math.ceil(Math.max(...lines.map(l => measure(l, px))) + px) + 'px'; t.style.height = Math.ceil(lines.length * px * 1.25) + 'px'; }
    const e = b.target && (elements.find(x => x.id === b.target.id) || b.target), c = e?.r && C.centre(e); // §224: a turned element is edited turned, about its centre
    t.style.transformOrigin = c ? `${sx(c.x) - parseFloat(t.style.left)}px ${sy(c.y) - parseFloat(t.style.top)}px` : ''; t.style.transform = c ? `rotate(${e.r}rad)` : '';
  }
  function editor(value, colour, label) {
    const t = el('textarea', label ? 'draw-text draw-label' : 'draw-text'); t.value = value; t.maxLength = C.LIMITS.text; t.spellcheck = false; t.setAttribute('aria-label', 'Text'); t.style.color = pal[colour] || pal.ink;
    root.append(t); t.oninput = () => placeEditor(); t.onblur = () => commitEditor(); return t;
  }
  function openText(at, existing) {
    const size = existing?.size ?? style.size * kNow();
    editing = { node: editor(existing?.text || '', existing?.stroke || style.stroke, false), x: at.x, y: at.y, size, target: existing };
    editing.node.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape' || e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commitEditor(); canvas.focus(); } };
    placeEditor(); editing.node.focus(); paintContext(); draw();
  }
  /** A shape's or connector's label, or a frame's name: Enter keeps it, Shift+Enter breaks the line, Tab keeps it and adds the next shape. */
  function openLabel(target) {
    if (!target) return; const size = target.size ?? (target.type === 'frame' ? 12 : style.size) * C.K(target);
    editing = { node: editor(target.text || '', target.type === 'frame' ? 'muted' : target.type === 'sticky' ? 'ink' : target.fill && target.solid ? 'paper' : target.stroke, true), size, target, label: true };
    if (target.type === 'frame') editing.node.classList.add('draw-name');
    editing.node.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape' || e.key === 'Enter' && !e.shiftKey || e.key === 'Tab') { e.preventDefault(); commitEditor(); canvas.focus(); if (e.key === 'Tab' && C.closed(target)) sibling(); } };
    placeEditor(); editing.node.focus(); editing.node.select(); paintContext(); draw();
  }
  function commitEditor() {
    const b = editing; if (!b) return; editing = null; b.node.onblur = null; b.node.remove();
    const text = b.node.value.replace(/\s+$/, '');
    if (b.label) { if (text !== (b.target.text || '')) commit(elements.map(e => e.id === b.target.id ? grown({ ...e, text: text || undefined, size: text ? b.size : undefined }) : e)); }
    else {
      const lines = (text || ' ').split('\n'), box = { w: Math.max(...lines.map(l => measure(l, b.size))), h: lines.length * b.size * 1.25 };
      if (b.target) { if (text !== b.target.text) commit(text ? elements.map(e => e.id === b.target.id ? { ...e, text, ...box } : e) : elements.filter(e => e.id !== b.target.id)); }
      else if (text) { const e = { ...fresh('text'), x: b.x, y: b.y, ...box, text, size: b.size }; commit([...elements, e]); tool = 'select'; canvas.dataset.tool = 'select'; select([e.id]); }
    }
    paintBar(); paintContext(); draw();
  }

  // ---- keys ----
  const remove = () => { if (selected.size) { commit(elements.filter(e => !selected.has(e.id))); select([]); } };
  /** Fresh copies of elements, their bindings and groups pointing at the copies; a binding to something not copied is dropped. */
  function copied(list, shift) {
    const ids = new Map(list.map(e => [e.id, C.id()])), groups = new Map();
    return list.map(e => ({ ...C.translate(e, shift, shift), id: ids.get(e.id), seed: rand31(), ...(C.connector(e) ? { a: ids.get(e.a), b: ids.get(e.b) } : {}), ...(e.g ? { g: groups.get(e.g) || groups.set(e.g, C.id()).get(e.g) } : {}) }));
  }
  function place(copies) { if (!copies.length || elements.length + copies.length > C.LIMITS.elements) return; commit([...elements, ...copies]); tool = 'select'; canvas.dataset.tool = 'select'; select(copies.map(e => e.id)); paintBar(); }
  const duplicate = () => place(copied(chosen(), 16 / cam.z));
  /** Tab: the next shape in a chain, joined to this one and ready for its label. */
  function sibling() {
    const from = single(); if (!from || !C.closed(from) || from.type === 'frame') return;
    const k = C.K(from), into = elements.find(e => C.connector(e) && e.b === from.id && e.a), source = into && elements.find(e => e.id === into.a), sc = source && C.centre(source), fc = C.centre(from);
    const down = sc ? Math.abs(fc.y - sc.y) > Math.abs(fc.x - sc.x) : false, sign = sc ? Math.sign(down ? fc.y - sc.y : fc.x - sc.x) || 1 : 1;
    let next = { ...from, id: C.id(), seed: rand31(), text: undefined, size: undefined, x: from.x + (down ? 0 : sign * (from.w + 72 * k)), y: from.y + (down ? sign * (from.h + 56 * k) : 0) };
    for (let i = 0; i < 12 && elements.some(e => C.closed(e) && e.type !== 'frame' && e.x < next.x + next.w && e.x + e.w > next.x && e.y < next.y + next.h && e.y + e.h > next.y); i++) next = down ? { ...next, x: next.x + next.w + 40 * k } : { ...next, y: next.y + next.h + 32 * k };
    const arrow = { ...fresh('arrow', k), route: 'elbow', a: from.id, b: next.id, ...C.fromPoints([fc.x, fc.y, next.x, next.y]) };
    commit([...elements, next, arrow]); select([next.id]);
    const b = C.union([from, next]); if (sx(next.x + next.w) > W - 40 || sy(next.y + next.h) > H - 90 || sx(next.x) < 40 || sy(next.y) < 40) fly({ ...cam, x: b.x + b.w / 2, y: b.y + b.h / 2 }, 240);
    openLabel(elements.find(e => e.id === next.id));
  }
  listen(window, 'keydown', e => {
    if (!here(e) || e.target.closest?.('input,textarea,[popover]') || e.isComposing) return;
    sizeNow(); const key = e.key.toLowerCase(), command = e.metaKey || e.ctrlKey, one = single();
    if (key === ' ') { space = true; canvas.dataset.pan = 'true'; if (e.target === canvas) e.preventDefault(); return; }
    if (command) {
      if (key === 'z') { e.preventDefault(); step(e.shiftKey); }
      else if (key === 'd') { e.preventDefault(); duplicate(); }
      else if (key === 'a') { e.preventDefault(); tool = 'select'; canvas.dataset.tool = 'select'; select(elements.filter(x => !x.lock).map(x => x.id)); paintBar(); }
      else if (key === 'g') { e.preventDefault(); if (e.shiftKey) patch(() => true, x => ({ ...x, g: undefined })); else if (selected.size > 1) { const g = C.id(); patch(() => true, x => ({ ...x, g })); } }
      else if (key === 'f') { e.preventDefault(); openFind(); }
      else if (key === 'enter' && one && C.closed(one)) { e.preventDefault(); dive(one); }
      else if (key === '0') { e.preventDefault(); zoomAt(undefined, undefined, 1 / cam.z, true); }
      else if (key === '=' || key === '+') { e.preventDefault(); zoomAt(undefined, undefined, 1.5, true); }
      else if (key === '-') { e.preventDefault(); zoomAt(undefined, undefined, 1 / 1.5, true); }
      else if (key === ']' || key === '[') { e.preventDefault(); const now = chosen(), rest = elements.filter(x => !selected.has(x.id)); if (now.length) commit(key === ']' ? [...rest, ...now] : [...now, ...rest]); }
      return;
    }
    if (e.altKey && !key.startsWith('arrow')) return;
    if (e.shiftKey && (e.code === 'Digit1' || e.code === 'Digit2')) { e.preventDefault(); e.code === 'Digit1' || !selected.size ? fitAll() : fitTo(C.union(chosen()), .7); return; }
    if (KEYS.has(key) && !e.shiftKey) { e.preventDefault(); setTool(KEYS.get(key)); }
    else if (key === 'g') { grid = !grid; viewDirty = true; draw(); }
    else if (key === 'backspace' || key === 'delete') { e.preventDefault(); remove(); }
    else if (key === 'escape') { if (drag || draft) { clearTimeout(drag?.hold); if (drag?.base && Array.isArray(drag.base)) elements = drag.base; drag = null; draft = null; marquee = null; aim = null; guideLines = []; draw(); } else if (tool !== 'select') setTool('select'); else if (selected.size) select([]); else if (!finder.hidden) closeFind(); else climb(); }
    else if (key === 'enter' && one) { e.preventDefault(); one.type === 'text' ? openText(one, one) : openLabel(one); }
    else if (key === 'tab' && e.target === canvas) { e.preventDefault(); if (one && C.closed(one) && one.type !== 'frame' && !e.shiftKey) sibling(); else if (elements.length) { const at = elements.findIndex(x => selected.has(x.id)), n = elements.length; tool = 'select'; canvas.dataset.tool = 'select'; select([elements[(at + (e.shiftKey ? -1 : 1) + n) % n].id]); paintBar(); } }
    else if (key.startsWith('arrow') && selected.size) {
      e.preventDefault(); const dx = key === 'arrowleft' ? -1 : key === 'arrowright' ? 1 : 0, dy = key === 'arrowup' ? -1 : key === 'arrowdown' ? 1 : 0;
      // plain arrows walk along connectors when there is one that way; otherwise (and always with Option or Shift) they nudge
      const to = one && !e.altKey && !e.shiftKey && C.walk(elements, one.id, dx, dy);
      if (to) { select([to.id]); if (sx(to.x) < 0 || sy(to.y) < 0 || sx(to.x + to.w) > W || sy(to.y + to.h) > H) fly({ ...cam, ...C.centre(to) }, 220); }
      else { const by = (e.shiftKey ? 10 : stepNow() ? stepNow() * cam.z : 1) / cam.z, set = C.carried(elements, selected); commit(elements.map(x => set.has(x.id) ? C.translate(x, dx * by, dy * by) : x), 'nudge'); }
    }
  });
  listen(window, 'keyup', e => { if (e.key === ' ') { space = false; canvas.dataset.pan = 'false'; } });

  // ---- clipboard: elements travel as their own data, so they paste into any drawing; text can become a diagram ----
  const typing = e => !here(e) || !!e.target.closest?.('input,textarea');
  listen(document, 'copy', e => { const list = chosen(); if (typing(e) || !list.length) return; e.preventDefault(); e.clipboardData.setData('application/x-dot-draw', JSON.stringify(list)); e.clipboardData.setData('text/plain', list.map(x => x.text).filter(Boolean).join('\n')); });
  listen(document, 'cut', e => { const list = chosen(); if (typing(e) || !list.length) return; e.preventDefault(); e.clipboardData.setData('application/x-dot-draw', JSON.stringify(list)); e.clipboardData.setData('text/plain', list.map(x => x.text).filter(Boolean).join('\n')); remove(); });
  const middle = () => ({ x: cam.x, y: cam.y });
  listen(document, 'paste', async e => {
    if (typing(e)) return;
    const data = e.clipboardData, file = [...data?.files || []].find(f => /^image\//.test(f.type)), own = data?.getData('application/x-dot-draw'), text = data?.getData('text/plain');
    if (!file && !own && !text) return; e.preventDefault();
    if (file) { // a pasted picture is stored with the profile's note images and placed in the middle of the view
      const r = await api.imageAdd(id, new Uint8Array(await file.arrayBuffer())).catch(() => null);
      if (!r?.ok) { status.textContent = r?.message || 'Image could not be added'; return; }
      const img = image(r.reference), put = () => { const k = kNow(), s = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight)) * k, w = img.naturalWidth * s, h = img.naturalHeight * s, c = middle(); place([{ ...fresh('image'), x: c.x - w / 2, y: c.y - h / 2, w, h, ref: r.reference }]); };
      if (img.complete && img.naturalWidth) put(); else img.addEventListener('load', put, { once: true });
      return;
    }
    if (own) { // elements copied here or in another drawing, validated like any other scene and dropped where the view is
      let list; try { list = C.scene({ v: 2, elements: JSON.parse(own) }).elements; } catch { return; }
      const b = C.union(list), c = middle(), inView = b.x + b.w > wx(0) && b.x < wx(W) && b.y + b.h > wy(0) && b.y < wy(H), shift = 16 / cam.z;
      place(copied(list, 0).map(x => inView ? C.translate(x, shift, shift) : C.translate(x, c.x - b.x - b.w / 2, c.y - b.y - b.h / 2))); return;
    }
    const graph = C.flow(text), k = kNow(), c = middle();
    if (graph) { const list = C.flowElements(graph, style, k, { x: 0, y: 0 }, measure), b = C.union(list); place(list.map(x => C.translate(x, c.x - b.w / 2, c.y - b.h / 2))); }
    else { const body = text.slice(0, C.LIMITS.text).replace(/\s+$/, ''); if (!body) return; const size = style.size * k, lines = body.split('\n'), w = Math.max(...lines.map(l => measure(l, size))), h = lines.length * size * 1.25; place([{ ...fresh('text'), x: c.x - w / 2, y: c.y - h / 2, w, h, text: body, size }]); }
  });

  // ---- find: every piece of text on the canvas, one Enter apart ----
  const findInput = el('input', 'draw-find-input'), findCount = el('span', 'draw-find-count'); findInput.setAttribute('aria-label', 'Find'); findInput.maxLength = 200; finder.append(findInput, findCount);
  function goTo(e) { sizeNow(); const size = (e.size || 16 * C.K(e)), b = { x: e.x - e.w * .5, y: e.y - e.h * .5, w: e.w * 2, h: e.h * 2 }; fly(C.fit(b, W, H, .8, 24 / size)); select([e.id]); }
  function search(next) {
    const q = findInput.value.trim().toLowerCase(); hits = q ? elements.filter(e => e.text && e.text.toLowerCase().includes(q)) : [];
    hitAt = hits.length ? (next ? (hitAt + next + hits.length) % hits.length : 0) : 0; findCount.textContent = q ? (hits.length ? hitAt + 1 + '/' + hits.length : '0') : '';
    if (hits.length) goTo(hits[hitAt]);
  }
  function openFind() { finder.hidden = false; findInput.focus(); findInput.select(); }
  function closeFind() { finder.hidden = true; findInput.value = ''; findCount.textContent = ''; hits = []; canvas.focus(); }
  findInput.oninput = () => search(0);
  findInput.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); search(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); closeFind(); } };

  const sized2 = new ResizeObserver(() => { W = canvas.clientWidth || 1; H = canvas.clientHeight || 1; if (home && W > 200 && H > 240) { home = false; if (elements.length) { const b = C.union(elements); cam = C.fit(b, W, H, .8, 1 / Math.min(...elements.map(C.K))); } showZoom(); } draw(); }); sized2.observe(canvas);
  const themed = new MutationObserver(() => { repaper(); paintContext(); draw(); }); themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-dot-theme'] });
  document.fonts?.ready.then(() => { repaper(); for (const e of elements) cache.delete(e); draw(); });
  const state = () => (sizeNow(), { tool, zoom: cam.z, camera: { ...cam }, paper, grid, cover, count: elements.length, selected: [...selected], crumbs: crumbs().map(C.nameOf), draft: !draftBar.hidden });
  async function dispose() { const ok = await leave(); if (!ok) return false; for (const fn of off.splice(0)) fn(); sized2.disconnect(); themed.disconnect(); cancelAnimationFrame(frame); boards.delete(id); root.replaceChildren(); return true; }
  canvas.dataset.tool = 'select'; paintBar(); showZoom(); draw(); if (page) canvas.focus();
  return { flush: leave, dispose, state, focus: () => canvas.focus() };
}
window.DotDrawBoard = { mount };
// dot://draw itself: the whole page is one board.
const root = document.getElementById('drawPage');
if (root && window.dotDraw) {
  const id = new URLSearchParams(location.search).get('id') || '';
  if (!/^[a-f0-9]{16}$/.test(id)) window.dotDraw.fresh(); // a bare dot://draw: main opens the canvas and closes this tab
  else mount(root, window.dotDraw, id, { page: true }).then(board => { window.DotDraw = board; window.__drawReady = true; });
}
})();
