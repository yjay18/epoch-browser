// Runs only in an isolated world of an owner's tab. Native events wake main; there is no page IPC.
'use strict';
function install() {
  if (globalThis.__epochNavigation) return;
  let queue = [];
  const push = v => { if (queue.length < 32) queue.push(v); };
  Object.defineProperty(globalThis, '__epochNavigation', { value: { take() { const result = queue; queue = []; return result; } } });
  document.addEventListener('click', e => {
    if (!e.isTrusted || !e.shiftKey || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const link = e.composedPath().find(n => n instanceof Element && n.matches('a[href], area[href]'));
    if (!link || !/^https?:\/\//i.test(link.href)) return;
    e.preventDefault(); e.stopImmediatePropagation(); push({ kind: 'peek', url: link.href });
  }, true);
  document.addEventListener('wheel', e => {
    if (!e.isTrusted || e.ctrlKey || e.metaKey || e.altKey) return;
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerWidth : 1;
    const dx = -e.deltaX * scale, dy = -e.deltaY * scale;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) <= Math.abs(dy) * 1.2) return;
    const path = e.composedPath().filter(n => n instanceof Element);
    const scrolls = path.some(n => n.scrollWidth > n.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(n).overflowX));
    push({ kind: 'wheel', deltaX: dx, deltaY: dy, allowed: !scrolls && document.documentElement.scrollWidth <= innerWidth + 2 });
  }, { passive: true, capture: true });
}
module.exports = { install };
