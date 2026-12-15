// Twenty-four frozen real Home scenes, including HTML clocks, weather and the design canvas; shot profile only.
'use strict';
const R = require('../theme-registry');
const scenes = R.designs.flatMap(({ id }) => [
  ...['dark', 'light'].map(look => ({ design: id, look, moment: 'launch', t: 1, name: `dotted-${id}-rest-${look}` })),
  ...(['kinetic', 'nebula'].includes(id) ? [{ design: id, look: 'dark', moment: 'open', t: .5, name: `dotted-${id}-open-050-dark` }] : [])
]);
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const H = require('../home-themes'), plugins = require('../plugins').of(profile);
  const saved = { home: H.of(profile).state, theme: plugins.data.theme, auto: structuredClone(plugins.data.auto), active: tabs.activeId() };
  let tab, wc;
  try {
    H.configure(profile, { theme: 'dotted', pinned: 'kinetic', shuffle: false });
    tab = tabs.create({ homeDefault: false }); await loaded(tab); tabs.activate(tab); wc = tabs.wcOf(tab);
    const js = code => wc.executeJavaScript(code);
    const ready = async (label, condition) => {
      try { await until(label, () => js(condition)); }
      catch (error) {
        const observed = await js('({ frameReady: window.__frameReady ?? null, epochTheme: document.documentElement.dataset.epochTheme ?? null, status: window.EpochThemeHost?.status() ?? null })').catch(error => ({ error: error.message }));
        throw new Error(error.message + '; observed ' + JSON.stringify(observed), { cause: error });
      }
    };
    await until('Dotted Home host', () => js('!!window.EpochThemeHost && !!document.querySelector(".dotted-home")'));
    await fit(wc, tabs.viewOf(tab).getBounds());
    await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await js('document.fonts.ready.then(() => true)');
    for (const scene of scenes) {
      plugins.configure({ theme: 'dot-' + scene.look, auto: { ...saved.auto, mode: 'off' } });
      await require('../looks').apply(wc, profile, 'start');
      await ready(scene.name + ' Look', `document.documentElement.dataset.epochTheme === 'dot-${scene.look}'`);
      const args = { ...scene, shape: 1, state: 'start', time: Date.UTC(2026, 10, 5, 14, 22), weather: { temp: 12, condition: 'Light rain', icon: 'rain' } };
      if (!await js(`EpochThemeHost.freeze(${JSON.stringify(args)})`)) throw Error('Dotted freeze refused ' + scene.name);
      await ready(scene.name + ' ready', 'window.__frameReady === true');
      if (await js('EpochThemeHost.status().fallback')) throw Error('Dotted fallback in ' + scene.name);
      await sleep(settle); await shoot(p + scene.name);
    }
  } finally {
    if (wc && !wc.isDestroyed()) {
      await wc.executeJavaScript('EpochThemeHost.freeze(null)').catch(() => {});
      await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] }).catch(() => {});
      await unfit(wc).catch(() => {});
    }
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    H.configure(profile, { theme: saved.home.theme, pinned: saved.home.pinned, shuffle: saved.home.shuffle });
    plugins.configure({ theme: saved.theme, auto: saved.auto });
    if (tabs.has(saved.active)) tabs.activate(saved.active);
  }
};
module.exports.scenes = scenes;
