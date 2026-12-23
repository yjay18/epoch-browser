// §182: holding Back (or right-clicking it) shows this tab's trail as a small diagram; a page on it opens again.
// Page titles are text nodes; the drawing is made here from numbers only.
'use strict';
(() => {
  const back = document.getElementById('back'); if (!back) return;
  const ROW = 28, COL = 14, PAD = 12, NS = 'http://www.w3.org/2000/svg';
  const pop = document.createElement('section'); pop.id = 'trailPopover'; pop.className = 'epoch-floating'; pop.hidden = true;
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Trail'); document.body.append(pop);
  let timer = 0, held = false;
  const svgEl = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  function close() { if (pop.hidden) return; pop.hidden = true; pop.replaceChildren(); syncOverlay(); }
  function render(rows) {
    const cols = Math.max(...rows.map(r => r.col)) + 1, gutter = PAD * 2 + (cols - 1) * COL, at = new Map(rows.map((r, i) => [r.id, i]));
    const list = document.createElement('div'); list.className = 'trail-rows'; list.style.setProperty('--trail-gutter', gutter + 'px');
    const draw = svgEl('svg', { class: 'trail-lines', width: gutter, height: rows.length * ROW, 'aria-hidden': 'true' });
    const x = r => PAD + r.col * COL, y = i => i * ROW + ROW / 2;
    rows.forEach((r, i) => { if (r.parent == null || !at.has(r.parent)) return; const p = rows[at.get(r.parent)], pi = at.get(r.parent);
      draw.append(svgEl('path', { d: `M${x(p)} ${y(pi)} L${x(p)} ${y(i) - (p.col === r.col ? 0 : ROW / 2)} L${x(r)} ${y(i)}`, class: r.onLine ? 'on' : '' })); });
    rows.forEach((r, i) => draw.append(svgEl('circle', { cx: x(r), cy: y(i), r: r.current ? 4.5 : 3.5, class: (r.current ? 'current ' : '') + (r.onLine ? 'on' : '') })));
    list.append(draw);
    for (const r of rows) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'trail-row' + (r.onLine ? ' on' : ''); b.textContent = r.title; b.title = r.host;
      if (r.current) b.setAttribute('aria-current', 'page');
      b.onclick = () => { close(); call(epoch.trail.go(r.id)); };
      list.append(b);
    }
    pop.replaceChildren(list);
  }
  async function open() {
    if (isRail) return call(epoch.ui.focus('trail')); // §451: the map is wider than the rail
    const r = await epoch.trail.get(); if (!r?.ok || r.rows.length < 2) return;
    render(r.rows);
    const b = back.getBoundingClientRect(), bottom = document.documentElement.classList.contains('bar-bottom');
    if (sideTabs()) pop.removeAttribute('style'); // beside the rail (shell.css)
    else { pop.style.left = Math.max(8, b.left) + 'px'; pop.style.top = bottom ? 'auto' : b.bottom + 6 + 'px'; pop.style.bottom = bottom ? innerHeight - b.top + 6 + 'px' : 'auto'; }
    pop.hidden = false; syncOverlay();
    const here = pop.querySelector('[aria-current="page"]'); here?.scrollIntoView({ block: 'nearest' }); here?.focus();
  }
  back.addEventListener('pointerdown', e => { if (e.button !== 0) return; held = false; clearTimeout(timer); timer = setTimeout(() => { held = true; open(); }, 450); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) back.addEventListener(ev, () => clearTimeout(timer));
  back.addEventListener('click', e => { if (held) { held = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true); // a hold opens the trail, not Back
  back.addEventListener('contextmenu', e => { e.preventDefault(); open(); });
  pop.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); back.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...pop.querySelectorAll('.trail-row')], i = rows.indexOf(document.activeElement); e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  });
  document.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && e.target !== back) close(); }, true);
  window.addEventListener('blur', close);
  window.epochTrail = { open, close, isOpen: () => !pop.hidden };
})();
