// Ten built-in panel views at the default, narrowest and widest panel widths. Synthetic local routines/results only; no run or notification starts.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, S }) => {
  const W = require('../profiles').windowOf(profile), sidebar = require('../sidebar'), settings = require('../settings-store').of(profile), store = require('../routines').of(profile), Q = require('../schedules-chat');
  const plugins = require('../plugins').of(profile), old = { theme: plugins.data.theme, sidebar: settings.get('sidebar') }, ids = [], at = Date.now(), zone = 'Europe/Lisbon';
  const runIds = []; let wc; const fitted = new Set();
  try {
    const r = store.save(Q.draft({ name: 'Morning orders', goal: 'Check new orders and summarize anything that needs attention.', startUrl: 'https://example.test/orders', trigger: { kind: 'weekday', time: '09:00', zone } })); ids.push(r.id);
    const second = store.save(Q.draft({ name: 'Weekly reading', goal: 'Collect the articles to read this week.', trigger: { kind: 'weekly', time: '16:00', zone, day: 5 } })); ids.push(second.id); require('../routines').pause(profile, second.id, true);
    // §164: a list with several schedules, one with caps (the Limits scene) and one without a time trigger.
    const capped = store.save(Q.draft({ name: 'Invoices to file', goal: 'File new invoices from the inbox into the accounts folder.', trigger: { kind: 'daily', time: '17:30', zone }, caps: { spend: .2, daily: 1, minutes: 5 } })); ids.push(capped.id);
    for (const [name, trigger] of [['Flight prices to Lisbon', { kind: 'hours', hours: 6 }], ['Release notes', { kind: 'open' }]]) ids.push(store.save(Q.draft({ name, goal: 'Check ' + name.toLowerCase() + ' and report changes.', trigger })).id);
    for (const [i, routine, status, cost, summary] of [[0, r, 'done', .042, '12 new orders · 2 need your attention'], [1, capped, 'failed', .011, 'Could not open the accounts folder'], [2, r, 'done', .038, '9 new orders'], [3, capped, 'stopped', .2, 'Stopped at the routine spending cap'], [4, r, 'skipped', 0, 'Skipped']]) {
      const id = 'w6-sched-panel-shot-' + i; runIds.push(id);
      store.state.runs.push({ id, routine: routine.id, name: routine.name, version: routine.version, at: at - (i + 1) * 5 * 3600000, ended: at - (i + 1) * 5 * 3600000 + 30000, status, cost, summary, replays: [] });
    }
    store.flush();
    await S("epoch.schedules.open()"); await until('W6 schedule panel loaded', () => W.schedulesView && !W.schedulesView.webContents.isLoading()); wc = W.schedulesView.webContents;
    await until('W6 schedule panel renderer', () => wc.executeJavaScript("!!window.EpochSchedules && document.getElementById('scheduleList').textContent.includes('Morning orders')"));
    if (!await wc.executeJavaScript("!document.querySelector('footer, #scheduleConfirmNote, .schedule-save .quiet') && document.getElementById('scheduleChat').textContent === 'Ask chat'")) throw Error('Schedules panel contains helper copy');
    const refit = async () => { for (const view of [W.schedulesView, W.panelFrame, W.panelBar, W.panelDivider, W.sidebarView, tabs.viewOf(tabs.activeId())]) if (view?.getVisible()) { await fit(view.webContents, view.getBounds()); fitted.add(view.webContents); } };
    const width = async w => { await S(`epoch.sidebar.resize(${w}, false)`); await require('../motion').settled(); await refit(); };
    // §164: nothing is ever wider than the panel, so the left edge can never scroll out of view.
    const flat = async name => { const [scroll, client] = await wc.executeJavaScript('[document.documentElement.scrollWidth, document.documentElement.clientWidth]'); if (scroll > client) throw Error(name + ' is wider than its panel: ' + scroll + ' > ' + client); };
    const shot = async (js, name) => { await wc.executeJavaScript(js + ';true'); await sleep(settle); await flat(name); await shoot(p + name); };
    await refit();
    for (const theme of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + theme });
      await until('W6 schedule panel theme', () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme === 'dot-${theme}'`));
      await shot("EpochSchedules.show('list');EpochSchedules.refresh()", 'w6-sched-panel-list-' + theme);
      if (theme === 'dark') {
        await shot(`document.querySelector('[data-id="${r.id}"] .schedule-open').click()`, 'w6-sched-panel-detail-dark');
        await shot("EpochSchedules.show('runs');document.querySelector('#scheduleRuns .run-open').click()", 'w6-sched-panel-runs-dark');
        await width(360);
        await shot("EpochSchedules.edit()", 'w6-sched-panel-new-narrow-dark');
        await shot(`EpochSchedules.show('list');document.querySelector('[data-id="${r.id}"] .schedule-more').click()`, 'w6-sched-panel-menu-narrow-dark');
        await shot(`document.getElementById('scheduleEdit').click();EpochSchedules.edit(${JSON.stringify(store.get(capped.id))});document.getElementById('scheduleLimits').open=true;document.getElementById('scheduleLimits').scrollIntoView()`, 'w6-sched-panel-limits-narrow-dark');
        await width(0);
      } else {
        await width(360);
        await shot("EpochSchedules.edit()", 'w6-sched-panel-new-narrow-light');
        await shot("EpochSchedules.show('runs')", 'w6-sched-panel-runs-narrow-light');
        await width(4000);
        await shot("EpochSchedules.edit()", 'w6-sched-panel-new-wide-light');
        await width(0);
      }
    }
  } finally {
    if (W.panelId === '$schedules') await S('epoch.sidebar.resize(0, false)').catch(() => {});
    sidebar.close(W); for (const view of fitted) if (!view.isDestroyed()) await unfit(view).catch(() => {});
    for (const id of ids) if (store.get(id)) store.remove(id); store.state.runs = store.state.runs.filter(r => !runIds.includes(r.id)); store.flush();
    settings.set('sidebar', old.sidebar); plugins.configure({ theme: old.theme });
  }
};
