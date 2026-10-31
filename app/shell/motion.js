// One open gets one row entrance; typing and live snapshots never restart it.
'use strict';
(() => {
  const surfaces = '#menu,#suggest,#commandPopover,#tabSearch,#list:not(.fill),#startPanel,#profileMenu,#shieldMenu,#takeOverMenu,#quickSettings,#panelEditor,#phonePopover,#aiPopover,.wave2-cheat';
  const pending = new Set();
  function rows(n) {
    if (n.hidden) return pending.delete(n);
    const items = [...n.querySelectorAll('li,.command-entry,.sp-row,.site-row,.cheat-row')].filter(row => row.checkVisibility());
    if (!items.length) return;
    pending.delete(n);
    items.forEach((row, i) => {
      row.style.setProperty('--row-i', Math.min(i, 7)); row.classList.add('motion-row');
      row.addEventListener('animationend', () => row.classList.remove('motion-row'), { once: true });
    });
  }
  const observer = new MutationObserver(records => {
    for (const r of records) {
      const n = r.target;
      if (r.type === 'attributes' && n.matches(surfaces)) {
        if (!n.hidden && r.oldValue !== null) { pending.add(n); }
        else if (n.hidden) pending.delete(n);
      }
    }
    for (const n of pending) rows(n);
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'], attributeOldValue: true, childList: true });
  // Only value changes pop: neither first paint nor a same-value polling update animates.
  document.addEventListener('input', e => { const n = e.target.closest(surfaces); if (n) pending.delete(n); }, true);
  const values = new Map();
  const badgeSelector = '#spend,#blockedCount,#dl,#zoom,.ghost-count,.xbadge,.panel-unread,.glabel .gc';
  function badges() {
    const live = new Set(document.querySelectorAll(badgeSelector));
    for (const n of values.keys()) if (!live.has(n)) values.delete(n);
    for (const n of live) {
      const value = n.textContent;
      if (values.has(n) && value !== values.get(n) && value && !n.hidden) {
        n.classList.remove('motion-pop');
        requestAnimationFrame(() => { if (n.isConnected) n.classList.add('motion-pop'); });
      }
      values.set(n, value);
    }
  }
  let badgeFrame = 0;
  new MutationObserver(() => {
    if (!badgeFrame) badgeFrame = requestAnimationFrame(() => { badgeFrame = 0; badges(); });
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
  badges(); requestAnimationFrame(() => document.documentElement.classList.add('motion-ready'));
  document.addEventListener('keydown', e => {
    if (['ArrowUp','ArrowDown','Home','End'].includes(e.key)) document.documentElement.classList.add('motion-keyboard');
  }, true);
  document.addEventListener('pointermove', () => document.documentElement.classList.remove('motion-keyboard'), { passive: true });
})();

// Small status controls move with an appearing chip; all geometry reads precede the animation writes.
(() => {
  const row = document.getElementById('term'); if (!row) return;
  const selector = '#dl,#spend,#zoom,#pip,#blocked,#mediaChip,#working';
  const positions = () => new Map([...row.children].filter(n => n.matches('button,.meter,.mini-player,.working,.tkwrap') && !n.hidden && n.offsetWidth).map(n => [n, n.offsetLeft]));
  let before = positions();
  new MutationObserver(records => {
    if (!records.some(r => (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest(selector))) return;
    const after = positions(), duration = motionDuration('--t-base'), easing = getComputedStyle(document.documentElement).getPropertyValue('--ease-std').trim();
    if (duration) for (const [n, x] of after) {
      const old = before.get(n); if (old !== undefined && old !== x) n.animate([{ transform: `translateX(${old - x}px)` }, { transform: 'none' }], { duration, easing });
    }
    before = after;
  }).observe(row, { subtree: true, attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true });
  addEventListener('resize', () => { before = positions(); });
})();
