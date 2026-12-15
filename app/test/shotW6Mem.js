// Three memory scenes. Process data is a renderer-only fixture; no owner process is ended.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, shoot, sleep, settle, shell }) => {
  const plugins = require('../plugins').of(profile), sidebar = require('../sidebar'), settings = require('../settings-store').of(profile), W = require('../profiles').windowOf(profile);
  const theme = plugins.data.theme, previous = tabs.activeId(), savedSidebar = settings.get('sidebar'), savedPanel = W.panelId, savedPinned = W.panelPinned, S = js => shell.executeJavaScript(js, true); let tab;
  const fixture = [
    ['Tab: Harbour notes', 'Tabs', 142, 1.2, 'Close tab'], ['Tab: Tides and travel', 'Tabs', 128, .2, 'Close tab'],
    ['Epoch', 'Epoch', 154, .6], ['Graphics', 'Epoch', 58, .4], ['Network', 'Epoch', 43, 0], ['Bar', 'Epoch', 78, .1], ['Chat', 'Epoch', 77, 0, 'Sleep'],
    ['Side panel: WhatsApp', 'Panels', 134, .1, 'Sleep'], ['Side panel: LinkedIn', 'Panels', 116, 0, 'Sleep'], ['Extension: Reading tools', 'Extensions', 90, 0]
  ].map(([title, group, memory, cpu, action], i) => ({ id: 'shot:' + i, title, kind: ({ Tabs: 'Tab', Panels: 'Panel', Extensions: 'Extension' })[group] || 'Epoch', group, memory, cpu, action, canEnd: !!action }));
  try {
    tab = tabs.openInternal('tasks'); await loaded(tab); await until('memory renderer', () => S('!!window.EpochMemoryUI && !!document.getElementById("wave2Page")'));
    await S(`window.__memoryPaint=EpochMemoryUI.tasks;EpochMemoryUI.tasks=(page,items,options)=>__memoryPaint(page,${JSON.stringify(fixture)},options);true`);
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode }); await until('memory theme ' + mode, () => S(`document.documentElement.dataset.epochTheme==='dot-${mode}'`));
      await S('epochWave2.refreshTasks();true');
      await until('memory grouped list', () => S("document.querySelectorAll('.memory-group').length===4")); await sleep(settle); await shoot(p + 'w6-mem-tasks-' + mode);
    }
    await S('EpochMemoryUI.tasks=window.__memoryPaint;delete window.__memoryPaint;true');
    plugins.configure({ theme: 'dot-dark' }); tabs.activate(previous);
    settings.set('sidebar', { ...savedSidebar, enabled: true }); if (W.panelId) sidebar.close(W);
    await S("epoch.sidebar.open('$performance')");
    await until('Performance view', () => W.performanceView && !W.performanceView.webContents.isLoading());
    const wc = W.performanceView.webContents;
    await until('Performance memory line', () => wc.executeJavaScript("!!window.EpochMemoryUI && !!document.getElementById('memoryBreakdown')"));
    await wc.executeJavaScript("window.__memoryBreakdown=EpochMemoryUI.breakdown;EpochMemoryUI.breakdown=()=>{document.getElementById('ramUsage').textContent='Epoch uses 1.0 of 16 GB';document.getElementById('ramGauge').innerHTML=epochPerformance.dial('ramDial',1020/16384);__memoryBreakdown({Tabs:270,Epoch:410,Panels:250,Extensions:90});};refreshPerformance();true");
    await until('Performance breakdown fixture', () => wc.executeJavaScript("document.getElementById('memoryBreakdown').textContent==='Tabs 270 MB · Epoch 410 MB · Panels 250 MB · Extensions 90 MB'"));
    await sleep(settle); await shoot(p + 'w6-mem-performance');
    await wc.executeJavaScript('EpochMemoryUI.breakdown=window.__memoryBreakdown;delete window.__memoryBreakdown;true');
  } finally {
    sidebar.close(W); settings.set('sidebar', savedSidebar); plugins.configure({ theme });
    await S('if(window.__memoryPaint){EpochMemoryUI.tasks=window.__memoryPaint;delete window.__memoryPaint;}true').catch(() => {});
    if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(previous)) tabs.activate(previous);
    if (savedPanel) { await S(`epoch.sidebar.open(${JSON.stringify(savedPanel)})`); if (savedPinned && !W.panelPinned) sidebar.action(W, 'pin'); }
  }
};
