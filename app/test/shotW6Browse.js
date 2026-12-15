// Visual fixtures in the disposable shot profile; no protocol request is launched.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, shell, compact }) => {
  const plugins = require('../plugins').of(profile), apps = require('../external-apps'), fs = require('node:fs'), path = require('node:path');
  const theme = plugins.data.theme, previous = tabs.activeId(), file = path.join(profile.dir, 'external-apps.json'), saved = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const S = code => shell.executeJavaScript(code, true); let tab, wc;
  const fixture = { token: 'shot-only', mode: 'sheet', name: 'Slack', origin: 'https://app.slack.com', host: 'app.slack.com', scheme: 'slack', private: false, symbols: require('../data/external-app-symbols.json') };
  try {
    await until('App-link chrome ready', () => S('!!window.epochExternalAppsUI'));
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await until('App-link theme ' + mode, () => S(`document.documentElement.dataset.epochTheme==='dot-${mode}'`));
      await sleep(settle); shell.send('external-apps:update', fixture);
      await until('App-link sheet', () => S("!document.getElementById('externalAppSheet').hidden")); await sleep(settle);
      await shoot(p + 'w6-browse-confirm-' + mode); shell.send('external-apps:update', { closed: true });
    }
    plugins.configure({ theme: 'dot-dark' });
    shell.send('external-apps:update', { ...fixture, mode: 'chip' }); await sleep(settle); await shoot(p + 'w6-browse-chip'); shell.send('external-apps:update', { closed: true });
    require('../store').writePrivate(file, JSON.stringify({ v: 1, allows: [{ origin: 'https://app.slack.com', scheme: 'slack', name: 'Slack' }, { origin: 'https://zoom.us', scheme: 'zoommtg', name: 'zoom.us' }] })); apps._drop(profile);
    tab = tabs.openSettings(); await loaded(tab); wc = tabs.wcOf(tab);
    await until('App-link Settings list ready', () => wc.executeJavaScript('!!window.epochExternalAppSettings'));
    await wc.executeJavaScript("openSettingsSection('permissions');epochExternalAppSettings.load();true");
    await until('Remembered app rows', () => wc.executeJavaScript("document.getElementById('externalAppAllows').children.length===2"));
    await fit(wc, tabs.viewOf(tab).getBounds()); await wc.executeJavaScript("document.getElementById('externalAppAllows').previousElementSibling.scrollIntoView({block:'center',behavior:'instant'});true"); await sleep(settle);
    await shoot(p + 'w6-browse-settings'); await unfit(wc);
    if (compact) {
      const { win, shellView } = compact, size = win.getContentSize(), min = win.getMinimumSize();
      const page = tabs.wcOf(previous);
      try {
        tabs.activate(previous);
        win.setMinimumSize(360, 480); win.setContentSize(410, 720); win.emit('resize');
        await until('Narrow app handoff', () => shellView.getBounds().width === 410);
        await fit(page, tabs.viewOf(previous).getBounds());
        await sleep(settle);
        const { host, origin } = new URL(page.getURL());
        const sample = { ...fixture, host, origin, name: 'Audio Library', scheme: 'audio' };
        for (const mode of ['sheet', 'chip']) {
          shell.send('external-apps:update', { ...sample, mode });
          // A sheet opens the full shell. Emulate the resulting view, never
          // the previous bar-height frame that would crop its entire body.
          await until('App-link overlay bounds', () => (shellView.getBounds().height > 320) === (mode === 'sheet'));
          await fit(shell, shellView.getBounds());
          await until('One compact handoff action', () => S(`(() => {
            const sheet = document.getElementById('externalAppSheet'), chip = document.getElementById('externalAppChip');
            const confirm = ${mode === 'sheet'}, action = confirm ? document.getElementById('externalAppOpen') : chip;
            const b = (confirm ? sheet : chip).getBoundingClientRect(), a = action.getBoundingClientRect();
            const host = document.querySelector('#urlView .h'), line = host?.parentElement;
            return chip.hidden === confirm && sheet.hidden !== confirm && b.left >= 0 && b.right <= innerWidth &&
              b.top >= 0 && b.bottom <= innerHeight && a.width > 0 && a.height > 0 &&
              action.contains(document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2)) &&
              (confirm || chip.lastElementChild.scrollWidth <= chip.lastElementChild.clientWidth &&
                line?.clientWidth > 0 && line.scrollWidth <= line.clientWidth && host.getBoundingClientRect().width > 0 &&
                host.textContent === ${JSON.stringify(host)} && document.getElementById('cmd').value === ${JSON.stringify(page.getURL())});
          })()`), 3000).catch(async e => {
            await shoot(p + 'control-app-' + mode + '-check');
            const state = await S(`['#urlView .h', '#urlView > span', '#externalAppChip > span:last-child', '#externalAppSheet', '#externalAppOpen'].map(sel => {
              const el = document.querySelector(sel);
              if (!el) return [sel, 'missing'];
              const {x,y,width,height} = el.getBoundingClientRect();
              return [sel, x, y, width, height, el.clientWidth, el.scrollWidth];
            })`);
            throw new Error(e.message + ' ' + JSON.stringify(state));
          });
          await shoot(p + 'control-app-' + mode + '-narrow');
          await unfit(shell);
          shell.send('external-apps:update', { closed: true }); await sleep(settle);
        }
      } finally {
        for (const w of [page, shell]) if (w.debugger.isAttached()) await unfit(w);
        win.setContentSize(...size); win.setMinimumSize(...min); win.emit('resize');
      }
    }
  } finally {
    shell.send('external-apps:update', { closed: true });
    if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) await unfit(wc).catch(() => {});
    if (saved) require('../store').writePrivate(file, saved); else fs.rmSync(file, { force: true }); apps._drop(profile);
    plugins.configure({ theme }); if (tab && tabs.has(tab)) tabs.close(tab); if (tabs.has(previous)) tabs.activate(previous);
  }
};
