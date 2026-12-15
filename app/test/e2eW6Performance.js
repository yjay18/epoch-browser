// Steppers in the existing hidden Performance view and throwaway profile.
'use strict';
module.exports = async ({ S, check, until, P0, mainExports }) => {
  const store = require('../settings-store').of(P0), wr = mainExports.windowOf(P0);
  const saved = store.get('limiter'), sidebar = store.get('sidebar');
  let wc;
  try {
    store.set('sidebar', { ...sidebar, enabled: true });
    store.set('limiter', { ramGB: 0, cpu: false, sleepMinutes: 0 });
    await S(`epoch.sidebar.open('$performance')`);
    await until(() => wr.performanceView?.getVisible() && !wr.performanceView.webContents.isLoading());
    wc = wr.performanceView.webContents;
    const run = code => wc.executeJavaScript(code);
    const key = (id, name) => run(`(() => { const n = document.querySelector('#${id} [role=spinbutton]'); n.focus(); n.dispatchEvent(new KeyboardEvent('keydown', {key:'${name}',bubbles:true,cancelable:true})); return true; })()`);
    await until(() => run(`!!resourceState && !!document.querySelector('#ramLimit button circle')`));
    check('W6 Performance off rows hide labels and steppers without tooltips', await run(`['ramLimit','cpuLimit','performanceSleep'].every(id => {
      const g = document.getElementById(id), n = g.querySelector('[role=spinbutton]');
      return g.getAttribute('role') === 'group' && g.hidden && g.previousElementSibling.hidden && getComputedStyle(g).display === 'none' && getComputedStyle(g.previousElementSibling).display === 'none' && !g.title && n.tabIndex === -1 &&
        [...g.querySelectorAll('button')].every(b => b.disabled && b.tabIndex === -1 && !b.title);
    })`));
    await run(`document.querySelector('#performanceSleep .performance-up').click(); true`);
    check('W6 Performance hidden steppers cannot change settings', store.get('limiter').sleepMinutes === 0);
    store.set('limiter', { ramGB: 0, cpu: true, sleepMinutes: 90 });
    await run('refreshPerformance()');
    check('W6 Performance legacy values map without rewriting settings', await run(`document.querySelector('#cpuLimit [role=spinbutton]').textContent === 'Medium' && document.querySelector('#performanceSleep [role=spinbutton]').getAttribute('aria-valuenow') === '60'`) && store.get('limiter').cpu === true && store.get('limiter').sleepMinutes === 90);
    await run(`document.querySelector('#performanceSleep [role=spinbutton]').focus(); true`);
    await run('refreshPerformance()');
    check('W6 Performance polling retains stepper focus', await run(`document.activeElement === document.querySelector('#performanceSleep [role=spinbutton]')`));
    await key('performanceSleep', 'ArrowUp');
    check('W6 Performance ArrowUp saves the next sleep step', !!await until(() => store.get('limiter').sleepMinutes === 120 && store.get('limiter').cpu === true && run(`document.activeElement.getAttribute('aria-valuenow') === '120'`)));
    await key('performanceSleep', 'ArrowDown');
    check('W6 Performance ArrowDown saves the previous sleep step', !!await until(() => store.get('limiter').sleepMinutes === 60));
    await key('performanceSleep', 'Home'); await until(() => store.get('limiter').sleepMinutes === 5);
    await key('performanceSleep', 'PageUp');
    check('W6 Performance PageUp jumps five sleep steps', !!await until(() => store.get('limiter').sleepMinutes === 60));
    await key('performanceSleep', 'PageDown');
    check('W6 Performance PageDown reaches the lower bound', !!await until(() => store.get('limiter').sleepMinutes === 5));
    await key('performanceSleep', 'End'); await until(() => store.get('limiter').sleepMinutes === 1440);
    await run(`document.querySelector('#performanceSleep .performance-up').click(); true`);
    check('W6 Performance upper bound does not wrap', await run(`document.querySelector('#performanceSleep [role=spinbutton]').getAttribute('aria-valuetext') === '1 day'`) && store.get('limiter').sleepMinutes === 1440);
    await key('performanceSleep', 'Home'); await until(() => store.get('limiter').sleepMinutes === 5);
    await run(`document.querySelector('#performanceSleep .performance-down').click(); true`);
    check('W6 Performance lower bound does not wrap', store.get('limiter').sleepMinutes === 5);
    await run(`document.querySelector('#cpuLimit .performance-up').click(); true`); await until(() => store.get('limiter').cpu === 3);
    await run(`document.querySelector('#cpuLimit .performance-down').click(); true`);
    check('W6 Performance CPU arrows save the existing strength values', !!await until(() => store.get('limiter').cpu === 2));
    await run(`document.getElementById('ramEnabled').click(); true`); await until(() => store.get('limiter').ramGB > 0);
    await run(`(() => { const n = document.querySelector('#ramLimit input'); n.value = '4'; n.dispatchEvent(new Event('change', {bubbles:true})); return true; })()`);
    check('W6 Performance typed GB saves and exposes accessible bounds', !!await until(() => store.get('limiter').ramGB === 4 && run(`(() => {
      const n = document.querySelector('#ramLimit input');
      return n.type === 'number' && n.getAttribute('role') === 'spinbutton' && n.getAttribute('aria-valuenow') === '4' && n.getAttribute('aria-valuetext') === '4 GB' && n.min === '1' && Number(n.max) === Math.max(1, Math.floor(resourceState.totalGB) - 1) && document.getElementById('ramLimit').textContent.trim() === 'GB';
    })()`)));
    await run(`document.getElementById('sleepEnabled').click(); true`);
    check('W6 Performance switch hides the entire value row', !!await until(() => store.get('limiter').sleepMinutes === 0 && run(`document.getElementById('performanceSleep').hidden && document.getElementById('performanceSleep').previousElementSibling.hidden && [...document.querySelectorAll('#performanceSleep button')].every(b => b.disabled && b.tabIndex === -1)`)));
    // Synthetic metrics only paint the controls; they never configure a host budget or invoke a tab action.
    check('W6 Performance RAM bounds, draft polling, focus and warning absence', await run(`(() => {
      clearInterval(performanceTimer); performanceTimer = null; ++performanceRequest;
      const real = resourceState;
      try {
        for (const totalGB of [8,16,32]) {
          performanceLimits.update({...real,totalGB,ramMB:3.3*1024,limiter:{ramGB:2,cpu:2,sleepMinutes:15}});
          const n = document.querySelector('#ramLimit input');
          if (n.min !== '1' || Number(n.max) !== totalGB - 1 || n.getAttribute('aria-valuemax') !== String(totalGB - 1)) return false;
        }
        const n = document.querySelector('#ramLimit input'); n.focus(); n.value = '7';
        performanceLimits.update({...real,totalGB:32,limiter:{ramGB:2,cpu:2,sleepMinutes:15}});
        if (n.value !== '7' || document.activeElement !== n) return false;
        n.value = '2'; n.blur();
        return !document.getElementById('ramLimitWarning') && ['ramLimit','cpuLimit','performanceSleep'].every(id => {
          const g = document.getElementById(id), spin = g.querySelector('[role=spinbutton]');
          return getComputedStyle(g).height === '32px' && spin.tabIndex === 0 && ['aria-valuenow','aria-valuetext','aria-valuemin','aria-valuemax'].every(a => spin.hasAttribute(a)) && g.querySelectorAll('button svg circle').length > 0 && !g.querySelector('path');
        });
      } finally { performanceLimits.update(real); }
    })()`));
    check('W6 Performance Top tabs omits shared MB and unavailable Sleep', await run(`(() => {
      renderPerformanceTabs([{id:901,title:'Process companion',ramMB:0,shared:true,canSleep:false}, {id:902,title:'Background fixture',ramMB:120,shared:false,canSleep:true}, {id:903,title:'Sleeping fixture',ramMB:0,shared:false,canSleep:false,sleeping:true}]);
      const rows = [...document.querySelectorAll('#performanceTabs li')];
      return rows[0].querySelector('span').textContent === 'Process companion' && !rows[0].querySelector('[aria-label^="Sleep "]') && rows[1].querySelector('span').textContent === 'Background fixture · 120 MB' && !!rows[1].querySelector('[aria-label^="Sleep "]') && !rows[2].querySelector('[aria-label^="Sleep "]') && rows.every(row => row.querySelector('[aria-label^="Close "]')) && !document.querySelector('#performanceTabs button:disabled') && !/shared/.test(document.getElementById('performanceTabs').textContent);
    })()`));
    await run('refreshPerformance()');
  } finally {
    if (wc && !wc.isDestroyed()) await wc.executeJavaScript('clearInterval(performanceTimer); performanceTimer = null; ++performanceRequest; true');
    await S('epoch.sidebar.close()'); store.set('limiter', saved); store.set('sidebar', sidebar);
  }
};
