// §182, §456: holding Back or Forward (or right-clicking one) shows this tab's trail as a small diagram; a page on it opens again.
// Page titles are text nodes; the drawing is made here from numbers only.
'use strict';
(() => {
  const back = document.getElementById('back'); if (!back) return;
  const HOLD = 450, ROW = 28, COL = 14, PAD = 12, NS = 'http://www.w3.org/2000/svg';
  const pop = document.createElement('section'); pop.id = 'trailPopover'; pop.className = 'epoch-floating'; pop.hidden = true;
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Trail'); document.body.append(pop);
  let timer = 0, held = false, tab = 0, x = 0, y = 0;  // tab: the one the map is of; x, y: the pointer
  let press = null; // Back or Forward is still down; { x, y }: where the pointer was when the map showed
  const svgEl = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const buttonAt = e => e.target.closest?.('#back, #forward'), rowAt = e => e.target.closest?.('.trail-row');
  function close() { if (pop.hidden) return; pop.hidden = true; pop.replaceChildren(); syncOverlay(); }
  function pick(row) { close(); call(epoch.trail.go(tab, +row.dataset.id)); }
  function render(rows) {
    const gutter = PAD * 2 + Math.max(...rows.map(r => r.col)) * COL, at = new Map(rows.map((r, i) => [r.id, i]));
    const list = document.createElement('div'); list.className = 'trail-rows'; list.style.setProperty('--trail-gutter', gutter + 'px');
    const draw = svgEl('svg', { class: 'trail-lines', width: gutter, height: rows.length * ROW, 'aria-hidden': 'true' });
    const x = r => PAD + r.col * COL, y = i => i * ROW + ROW / 2, lines = [];
    rows.forEach((r, i) => { const pi = at.get(r.parent), p = rows[pi]; if (!p) return;
      lines.push(svgEl('path', { d: `M${x(p)} ${y(pi)} V${y(i) - (p.col === r.col ? 0 : COL)} Q${x(p)} ${y(i)} ${x(r)} ${y(i)}`, class: r.onLine ? 'on' : '' })); });
    draw.append(...lines.filter(l => !l.classList.contains('on')), ...lines.filter(l => l.classList.contains('on')),
      ...rows.map((r, i) => svgEl('circle', { cx: x(r), cy: y(i), r: r.current ? 4.5 : 3.5, class: (r.current ? 'current ' : '') + (r.onLine ? 'on' : '') })));
    list.append(draw, ...rows.map(r => {
      const b = el('button', 'trail-row' + (r.onLine ? ' on' : '')); b.type = 'button'; b.dataset.id = r.id; b.title = r.address;
      b.append(el('span', 'trail-title', r.title));
      if (r.hint) { const hint = el('span', 'trail-hint'); hint.append(el('bdi', '', r.hint)); b.append(hint); }
      if (r.current) b.setAttribute('aria-current', 'page');
      b.onclick = () => pick(b);
      return b;
    }));
    pop.replaceChildren(list);
  }
  /** The rows of the tab on screen, once there is more than the page it is on. */
  const rowsNow = async () => { const r = await epoch.trail.get(); if (!r?.ok || r.tab !== activeId || r.rows.length < 2) return null; tab = r.tab; return r.rows; };
  function show(rows, button, how) {
    if (isRail) return call(epoch.ui.focus('trail', how)); // §451: the map is wider than the rail
    render(rows);
    const b = button.getBoundingClientRect(), bottom = document.documentElement.classList.contains('bar-bottom');
    if (sideTabs()) pop.removeAttribute('style'); // beside the rail (shell.css)
    else { pop.style.left = Math.max(8, b.left) + 'px'; pop.style.top = bottom ? 'auto' : b.bottom + 6 + 'px'; pop.style.bottom = bottom ? innerHeight - b.top + 6 + 'px' : 'auto'; }
    pop.hidden = false; syncOverlay();
    const here = pop.querySelector('[aria-current="page"]'); here?.scrollIntoView({ block: 'center' }); here?.focus();
  }
  /** how: 'hold' when the button is still down in the rail, which passes the rest of the press on. */
  async function open(how, button = back) { const rows = await rowsNow(); if (!rows) return; if (how === 'hold') press = { x: Infinity, y: 0 }; show(rows, button); }
  const letGo = () => { clearTimeout(timer); press = null; setTimeout(() => { held = false; }); }; // the click of this press comes first

  // On the document: a greyed button gets no events of its own, and the press may end anywhere.
  document.addEventListener('pointerdown', e => {
    const button = buttonAt(e), shown = !pop.hidden;
    clearTimeout(timer); press = null; x = e.clientX; y = e.clientY; held = shown && !!button; // a press on the button of an open map only closes it
    if (shown && !pop.contains(e.target)) close();
    if (!button || shown || e.button !== 0) return;
    const mine = press = {};
    timer = setTimeout(async () => {
      const rows = await rowsNow();
      if (!rows || press !== mine) return; // nothing to show, or let go meanwhile: the click is Back, as ever
      held = true; Object.assign(mine, { x, y }); show(rows, button, 'hold');
    }, HOLD);
  }, true);
  document.addEventListener('pointermove', e => { x = e.clientX; y = e.clientY; rowAt(e)?.focus({ preventScroll: true }); }, true); // :hover waits for the button to come up
  document.addEventListener('pointerup', e => { // the map may open under a hand that drifted: only one that moved on since picks a page
    const row = press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4 && rowAt(e); letGo(); if (row) pick(row);
  }, true);
  document.addEventListener('pointercancel', letGo, true);
  document.addEventListener('click', e => { if (held && buttonAt(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  document.addEventListener('contextmenu', e => { const button = buttonAt(e); if (!button) return; e.preventDefault(); clearTimeout(timer); open('', button); }, true);
  pop.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); back.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...pop.querySelectorAll('.trail-row')], i = rows.indexOf(document.activeElement); e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  });
  window.epochTrail = { open, close, isOpen: () => !pop.hidden };
})();
