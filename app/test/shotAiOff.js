// Four hidden captures of first launch and the minimal browser, using the shot harness profile only.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, owner }) => {
  const store = require('../settings-store').of(profile), saved = store.get('aiFeatures');
  const themes = require('../home-themes'), savedTheme = themes.of(profile).state;
  const savedSpace = tabs.currentSpace(), savedActive = tabs.activeId();
  const savedDashboard = { dashboardId: owner.dashboardId, dashboardName: owner.dashboardName };
  const shell = owner.shellView.webContents, fitted = new Set(); let settings, space;
  try {
    // Selected passes run inside withCity; use the trusted Home document for this capture.
    themes.of(profile).configure({ theme: 'dotted' });
    space = tabs.spaces.create('AI off captures'); tabs.setSpace(space);
    const start = tabs.homeTab({ create: true }); await loaded(start);
    await until('first launch Home ready', () => require('./home-harness').homeReady(tabs.wcOf(start), profile));
    store.set('aiFeatures', { enabled: true });
    await until('AI on for first launch', () => shell.executeJavaScript("document.documentElement.dataset.dotAi === 'on'"));
    await fit(shell, owner.shellView.getBounds()); fitted.add(shell);
    const choice = require('../main').showMinimalStart(owner);
    await until('minimal start card', () => shell.executeJavaScript("!document.querySelector('#prompt').hidden && document.querySelector('#prompt').dataset.kind === 'minimal-start' && document.querySelector('#promptText').textContent.includes('Start minimal or with AI')"));
    await sleep(settle); await shoot(p + 'minimal-start', [], { on: owner });
    for (const pending of [...owner.prompts.values()]) if (pending.ask.kind === 'minimal-start') pending.finish(pending.ask.safe);
    await choice;
    store.set('aiFeatures', { enabled: false });
    await until('AI off shell', () => shell.executeJavaScript("document.documentElement.dataset.dotAi === 'off'"));
    await fit(shell, owner.shellView.getBounds()); fitted.add(shell);
    await sleep(settle); await shoot(p + 'ai-off-bar', [], { on: owner });
    settings = tabs.openSettings(); await loaded(settings);
    const wc = tabs.wcOf(settings); await wc.executeJavaScript("openSettingsSection('ai'); true");
    await until('AI off Settings', () => wc.executeJavaScript("document.documentElement.dataset.dotAi === 'off'"));
    await fit(wc, tabs.viewOf(settings).getBounds()); fitted.add(wc);
    await sleep(settle); await shoot(p + 'ai-off-settings', [], { on: owner });
    const home = tabs.create({ homeDefault: false }); tabs.activate(home); await loaded(home);
    const hw = tabs.wcOf(home); await until('AI off Home ready', () => require('./home-harness').homeReady(hw, profile));
    await until('AI off Home', () => hw.executeJavaScript("document.documentElement.dataset.dotAi === 'off'")); await fit(hw, tabs.viewOf(home).getBounds()); fitted.add(hw);
    await sleep(settle); await shoot(p + 'ai-off-home', [], { on: owner });
  } finally {
    for (const pending of [...owner.prompts.values()]) if (pending.ask.kind === 'minimal-start') pending.finish(pending.ask.safe);
    store.set('aiFeatures', saved);
    for (const wc of fitted) if (!wc.isDestroyed()) await unfit(wc).catch(() => {});
    themes.of(profile).remember(savedTheme);
    tabs.setSpace(savedSpace); if (tabs.has(savedActive)) tabs.activate(savedActive);
    if (space) require('./home-harness').removeSpace(tabs, space);
    Object.assign(owner, savedDashboard);
    themes.of(profile).remember(savedTheme);
  }
};
