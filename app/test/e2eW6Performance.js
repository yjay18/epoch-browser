// Segmented controls in the existing hidden Performance view and throwaway profile.
'use strict';
module.exports = async ({ S, check, until, P0, mainExports }) => {
  const store = require('../settings-store').of(P0), wr = mainExports.windowOf(P0);
  const saved = store.get('limiter'), sidebar = store.get('sidebar');
  let wc;
  try {
    store.set('sidebar', { ...sidebar, enabled: true });
    store.set('limiter', { ramGB: 0, cpu: false, sleepMinutes: 0 });
    await S(`dot.sidebar.open('$performance')`);
    await until(() => wr.performanceView?.getVisible() && !wr.performanceView.webContents.isLoading());
    wc = wr.performanceView.webContents;
    const run = code => wc.executeJavaScript(code);
    await until(() => run(`!!resourceState && document.querySelectorAll('#ramLimit button').length > 0`));
    check('W6 Performance off choices are hidden without tooltips', await run(`['ramLimit','cpuLimit','performanceSleep'].every(id => {
      const g = document.getElementById(id);
      return g.getAttribute('role') === 'radiogroup' && g.getAttribute('aria-disabled') === 'true' && g.hidden && getComputedStyle(g).display === 'none' && !g.title &&
        [...g.children].every(b => b.disabled && b.tabIndex === -1 && b.getAttribute('role') === 'radio' && !b.title);
    })`));
    await run(`document.querySelector('#performanceSleep button').click(); true`);
    check('W6 Performance disabled choices cannot change settings', store.get('limiter').sleepMinutes === 0);
    store.set('limiter', { ramGB: 0, cpu: true, sleepMinutes: 90 });
    await run('refreshPerformance()');
    check('W6 Performance legacy values map without rewriting settings', await run(`document.querySelector('#cpuLimit [aria-checked=true]').textContent === 'Medium' && document.querySelector('#performanceSleep [aria-checked=true]').dataset.value === '60'`) && store.get('limiter').cpu === true && store.get('limiter').sleepMinutes === 90);
    await run(`document.querySelector('#performanceSleep [aria-checked=true]').focus(); true`);
    await run('refreshPerformance()');
    check('W6 Performance polling retains radio focus', await run(`document.activeElement === document.querySelector('#performanceSleep [aria-checked=true]')`));
    await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight',bubbles:true,cancelable:true})); true`);
    check('W6 Performance arrows select and save the next choice', !!await until(() => store.get('limiter').sleepMinutes === 240 && store.get('limiter').cpu === true && run(`document.activeElement === document.querySelector('#performanceSleep [data-value="240"]') && document.activeElement.getAttribute('aria-checked') === 'true'`)));
    await run(`document.querySelector('#performanceSleep [data-value="1440"]').click(); true`);
    await until(() => store.get('limiter').sleepMinutes === 1440);
    await run(`document.querySelector('#performanceSleep [aria-checked=true]').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown',bubbles:true,cancelable:true})); true`);
    check('W6 Performance arrows wrap to the first choice', !!await until(() => store.get('limiter').sleepMinutes === 5 && run(`document.activeElement === document.querySelector('#performanceSleep [data-value="5"]')`)));
    await run(`document.getElementById('sleepEnabled').click(); true`);
    check('W6 Performance switch removes every choice from Tab order', !!await until(() => store.get('limiter').sleepMinutes === 0 && run(`[...document.querySelectorAll('#performanceSleep button')].every(b => b.disabled && b.tabIndex === -1)`)));
    // Metrics-only fixtures cannot trigger enforcement or write a synthetic budget on the host.
    check('W6 Performance RAM choices reflect metrics without warning copy', await run(`(() => {
      clearInterval(performanceTimer); performanceTimer = null; ++performanceRequest;
      const real = resourceState;
      try {
        for (const [totalGB, expected] of [[8,[1,2,4,6]],[16,[2,4,8,12]],[32,[4,8,16,24]]]) {
          performanceLimits.update({...real,totalGB,ramMB:3.3*1024,limiter:{...real.limiter,ramGB:2}});
          if (JSON.stringify([...document.querySelectorAll('#ramLimit button')].map(b => Number(b.dataset.value))) !== JSON.stringify(expected)) return false;
        }
        performanceLimits.update({...real,totalGB:16,ramMB:3.3*1024,limiter:{...real.limiter,ramGB:2}});
        const w = document.getElementById('ramLimitWarning');
        if (!w.hidden || w.textContent || document.querySelector('#ramLimit [title]:not([title=""])')) return false;
        performanceLimits.update({...real,totalGB:16,ramMB:3.3*1024,limiter:{...real.limiter,ramGB:4}});
        return w.hidden && !w.textContent;
      } finally { performanceLimits.update(real); }
    })()`));
  } finally {
    if (wc && !wc.isDestroyed()) await wc.executeJavaScript('++performanceRequest; true');
    await S('dot.sidebar.close()'); store.set('limiter', saved); store.set('sidebar', sidebar);
  }
};
