// Dot-grid dials shared by the trusted Performance view and plain-Node checks.
'use strict';
(() => {
  const arc = [[1,10], [1,8], [1,6], [2,4], [3,2], [5,1], [7,1], [9,1], [11,2], [12,4], [13,6], [13,8], [13,10]];
  const ratio = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  function dial(id, value) {
    const f = ratio(value), angle = Math.PI * (1 - f), x = Math.round(7 + Math.cos(angle) * 4), y = Math.round(10 - Math.sin(angle) * 6);
    const dots = arc.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r=".8"${i < Math.round(f * arc.length) ? ' class="lit"' : ''}/>`).join('');
    return `<svg viewBox="0 0 14 14" aria-hidden="true"><symbol id="${id}" viewBox="0 0 14 14">${dots}<circle cx="7" cy="10" r=".8" class="needle"/><circle cx="${Math.round((7 + x) / 2)}" cy="${Math.round((10 + y) / 2)}" r=".8" class="needle"/><circle cx="${x}" cy="${y}" r=".8" class="needle"/></symbol><use href="#${id}"/></svg>`;
  }
  const api = { ratio, dial };
  if (typeof module === 'object') module.exports = api; else window.dotPerformance = api;
})();
