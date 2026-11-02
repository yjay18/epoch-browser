// Four built-in panel views. Synthetic local routines/results only; no run or notification starts.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, S }) => {
  const W = require('../profiles').windowOf(profile), sidebar = require('../sidebar'), settings = require('../settings-store').of(profile), store = require('../routines').of(profile);
  const plugins = require('../plugins').of(profile), old = { theme: plugins.data.theme, sidebar: settings.get('sidebar') }, ids = [], at = Date.now();
  const runId = 'w6-sched-panel-shot'; let wc; const fitted = new Set();
  try {
    const r = store.save(require('../schedules-chat').draft({ name: 'Morning orders', goal: 'Check new orders and summarize anything that needs attention.', startUrl: 'https://example.test/orders', trigger: { kind: 'weekday', time: '09:00', zone: 'Europe/Lisbon' } })); ids.push(r.id);
    const second = store.save(require('../schedules-chat').draft({ name: 'Weekly reading', goal: 'Collect the articles to read this week.', trigger: { kind: 'weekly', time: '16:00', zone: 'Europe/Lisbon', day: 5 } })); ids.push(second.id); require('../routines').pause(profile, second.id, true);
    store.state.runs.push({ id: runId, routine: r.id, name: r.name, version: r.version, at: at - 3600000, ended: at - 3570000, status: 'done', cost: .042, summary: '12 new orders · 2 need your attention', replays: [] }); store.flush();
    await S("dot.schedules.open()"); await until('W6 schedule panel loaded', () => W.schedulesView && !W.schedulesView.webContents.isLoading()); wc = W.schedulesView.webContents;
    await until('W6 schedule panel renderer', () => wc.executeJavaScript("!!window.DotSchedules && document.getElementById('scheduleList').textContent.includes('Morning orders')"));
    if (!await wc.executeJavaScript("!document.querySelector('footer, #scheduleConfirmNote, .schedule-save .quiet') && document.getElementById('scheduleChat').textContent === 'Ask chat'")) throw Error('Schedules panel contains helper copy');
    for (const view of [W.schedulesView, W.panelFrame, W.panelBar, W.panelDivider, W.sidebarView, tabs.viewOf(tabs.activeId())]) if (view?.getVisible()) { await fit(view.webContents, view.getBounds()); fitted.add(view.webContents); }
    for (const theme of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + theme });
      await until('W6 schedule panel theme', () => wc.executeJavaScript(`document.documentElement.dataset.dotTheme === 'dot-${theme}'`));
      await wc.executeJavaScript("DotSchedules.show('list');DotSchedules.refresh()"); await sleep(settle); await shoot(p + 'w6-sched-panel-list-' + theme);
      if (theme === 'dark') {
        await wc.executeJavaScript(`document.querySelector('[data-id="${r.id}"] button').click();true`); await sleep(settle); await shoot(p + 'w6-sched-panel-detail-dark');
        await wc.executeJavaScript("DotSchedules.show('runs');true"); await sleep(settle); await shoot(p + 'w6-sched-panel-runs-dark');
      }
    }
  } finally {
    sidebar.close(W); for (const view of fitted) if (!view.isDestroyed()) await unfit(view).catch(() => {});
    for (const id of ids) if (store.get(id)) store.remove(id); store.state.runs = store.state.runs.filter(r => r.id !== runId); store.flush();
    settings.set('sidebar', old.sidebar); plugins.configure({ theme: old.theme });
  }
};
