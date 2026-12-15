// Four hidden frames, with synthetic consent text and browser profiles only.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, shoot, sleep, settle, shell }) => {
  const fx = require('../importers/fixture').fixture({ extensionStates: true, repeatedHistory: true }), importer = require('../importers');
  const plugins = require('../plugins').of(profile), theme = plugins.data.theme, main = require('../main'), before = tabs.activeId();
  const S = code => shell.executeJavaScript(code), Q = code => S(`(()=>{const q=s=>epochWave3Import.query(s);${code}})()`);
  let ip, pending, stop;
  const fs = require('node:fs'), path = require('node:path'), { DatabaseSync } = require('node:sqlite');
  // Keep this fixture small enough to show bookmarks, history, cards and extension badges together.
  fs.rmSync(path.join(fx.profile, 'Login Data')); fs.rmSync(path.join(fx.profile, 'Network/Cookies'));
  fs.writeFileSync(path.join(fx.profile, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [{ type: 'url', name: 'Design references', url: 'https://design.test/library' }] } } }));
  const web = new DatabaseSync(path.join(fx.profile, 'Web Data')); web.exec('DELETE FROM autofill_profiles; DELETE FROM keywords'); web.close();
  const history = new DatabaseSync(path.join(fx.profile, 'History')); history.exec("DELETE FROM urls WHERE title!='Old page' AND url!='https://news.test/'"); history.close();
  for (const file of ['Preferences', 'Secure Preferences']) {
    const prefs = JSON.parse(fs.readFileSync(path.join(fx.profile, file), 'utf8'));
    for (const id of Object.keys(prefs.extensions.settings)) if (![fx.extensionId, 'c'.repeat(32)].includes(id)) delete prefs.extensions.settings[id];
    fs.writeFileSync(path.join(fx.profile, file), JSON.stringify(prefs));
  }
  try {
    importer._setOverrides({ appSupport: fx.appSupport, secretProvider: () => fx.secret });
    await until('consent module', () => S('!!window.epochConsent'));
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      stop = new AbortController(); pending = main.promptIn(profile, { kind: 'extension', origin: 'Clear view', text: 'add to Epoch? It can read and change everything on every site, including your sign-in cookies', choices: [{ id: 'add', label: 'Add' }, { id: 'cancel', label: 'Cancel' }], safe: 'cancel' }, { timeoutMs: 0, signal: stop.signal });
      await until('extension consent sheet', () => S(`window.epochConsent.open() && document.querySelectorAll('.consent-permissions li').length===2`));
      await sleep(settle); await shoot(p + 'w6-ui-consent-' + mode);
      await S(`replyPrompt(shownPrompt,shownPrompt.safe);true`); await pending; pending = null;
    }
    ip = tabs.openImport(); await loaded(ip);
    await until('import profiles', () => Q(`return !!q('#browsers .row button')`));
    await Q(`q('#browsers .row button').click();return true`);
    await until('import sample rows', () => Q(`return !q('#preview').hidden && !!q('.sample-badge')`));
    await Q(`q('[data-category=cards] > label input').click();return true`);
    await until('masked card', () => Q(`return q('[data-category=cards] .sample-title')?.textContent==='•••• 4242'`));
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await Q(`q('#preview').scrollIntoView({block:'start',behavior:'instant'});return true`);
      await sleep(settle); await shoot(p + 'w6-ui-import-' + mode);
    }
  } finally {
    if (pending) { stop.abort(); await pending; }
    if (ip && tabs.has(ip)) tabs.close(ip); if (tabs.has(before)) tabs.activate(before);
    plugins.configure({ theme }); importer._setOverrides({}); fx.cleanup();
  }
};
