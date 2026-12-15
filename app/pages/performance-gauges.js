// Dot-art speedometer dials shared by the trusted Performance view and plain-Node checks.
'use strict';
(() => {
  // A half-circle of 19 dots (left = 0, right = full) around the hub, and a dotted needle from the hub.
  const N = 19, R = 11, CX = 14, CY = 14, NEEDLE = [0, 2.6, 5.2, 7.8];
  const at = (a, r) => [+(CX + Math.cos(a) * r).toFixed(1), +(CY - Math.sin(a) * r).toFixed(1)];
  const ratio = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const dot = ([x, y], cls, r = .8) => `<circle cx="${x}" cy="${y}" r="${r}"${cls ? ` class="${cls}"` : ''}/>`;
  // id is kept for callers; the circles are inline (not a <use>d symbol) so the page's .lit/.needle colours reach them.
  function dial(id, value) {
    const f = ratio(value), lit = Math.round(f * N), needle = Math.PI * (1 - f);
    const arc = Array.from({ length: N }, (_, i) => dot(at(Math.PI * (1 - i / (N - 1)), R), i < lit ? 'lit' : ''));
    const hand = NEEDLE.map(r => dot(at(needle, r), 'needle', r ? .7 : 1.1));
    return `<svg id="${id}" viewBox="0 0 28 16" aria-hidden="true">${arc.join('')}${hand.join('')}</svg>`;
  }
  const api = { ratio, dial, DOTS: N };
  if (typeof module === 'object') module.exports = api; else window.epochPerformance = api;
})();
