// Settings controls in the disposable native harness.
module.exports = async ({ mainExports, loaded, check, until }) => {
  const profiles = require('../profiles');
  const { id } = await profiles.create({ name: 'Settings glass' });
  try {
    await profiles.open(id);
    const window = mainExports.windowOf(profiles.get(id));
    await window.shellReady;
    const tabs = window.tabs;
    const tab = tabs.openSettings();
    await loaded(tab);
    const run = (script) => tabs.wcOf(tab).executeJavaScript(script, true);
    check(
      'General shows browsing and links',
      await run(
        "document.querySelector('#settingsSections [data-page=general]').click(); !document.getElementById('s-links').hidden && !document.getElementById('s-browsing').hidden"
      )
    );
    await run("document.querySelector('#settingsSections [data-page=looks]').click()");
    check('Looks mounts the Dotted preview', !!(await until(() => run('DotLooksPreview.status().mounted'))));
    await run("document.querySelector('.thumb[data-material=smoked]').click()");
    check(
      'Theme thumbnail selects Smoked',
      !!(await until(() => run("lookTheme.value==='dot-smoked' && !lookMode.hidden")))
    );
    for (const [id, value] of [
      ['lookMode', 'light'],
      ['lookPosition', 'bottom']
    ]) {
      await run(
        "document.getElementById('" + id + "').parentElement.querySelector('[value=" + value + "]').click()"
      );
      check(id + ' changes', !!(await until(() => run("document.getElementById('" + id + "').value==='" + value + "'"))));
    }
    await run("settingsSearch.value='Vertical tabs';settingsSearch.dispatchEvent(new Event('input'))");
    check(
      'Return toggles the live result',
      await run(
        "(()=>{const before=lookVertical.checked;settingsSearch.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));return before!==lookVertical.checked})()"
      )
    );
    await run("settingsSearch.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true}))");
    check('Command Return opens Looks', await run("settingsTitle.textContent==='Looks' && !settingsSearch.value"));
    check(
      'Settings field has painted pixels',
      await run("settingsField.getContext('2d').getImageData(0,0,64,64).data.some(v=>v>0)")
    );
  } finally {
    await profiles.remove(id);
  }
};
