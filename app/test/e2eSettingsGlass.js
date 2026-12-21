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
    const createTab = tabs.create;
    const opened = [], repo = 'https://github.com/yjay18/epoch-browser/blob/main/';
    try {
      tabs.create = ({ url }) => { opened.push(url); };
      await run("openSettingsSection('about'); document.getElementById('privacyStatement').click(); document.getElementById('credits').click()");
      check('About opens the privacy statement and the credits', !!await until(() => opened.length === 2)
        && opened.join() === [repo + 'PRIVACY.md', repo + 'THIRD-PARTY-NOTICES.md'].join(), opened);
    } finally { tabs.create = createTab; }
    const files = require('../store'), path = require('node:path');
    const shared = path.resolve(profiles.get(id).dir, '../../Shared/settings.json'), firstWarning = !files.readJson.unreadable.has('settings.json');
    try {
      files.leaveAlone(shared);
      await run("openSettingsSection('ai');true");
      await until(() => run("aiFeatures.checked && !!aiFeatures.onchange"));
      await run('aiFeatures.click();true');
      check('366 rejected AI setting resets its switch, explains the failure and leaves AI on',
        !!await until(() => run("aiFeatures.checked && !aiFeatures.disabled && !!document.querySelector('#aiFeaturesError:not([hidden])')?.textContent")) &&
        require('../settings-store').aiOn() && await run("document.documentElement.dataset.epochAi === 'on'"));
    } finally { files.readJson(shared); if (firstWarning) files.readJson.unreadable.delete('settings.json'); }
    check(
      'General shows browsing and links',
      await run(
        "document.querySelector('#settingsSections [data-page=general]').click(); !document.getElementById('s-links').hidden && !document.getElementById('s-browsing').hidden"
      )
    );
    await run("document.querySelector('#settingsSections [data-page=looks]').click()");
    check('Looks mounts the Dotted preview', !!(await until(() => run('EpochLooksPreview.status().mounted'))));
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
    const search = term => run("settingsSearch.focus();settingsSearch.value="+JSON.stringify(term)+";settingsSearch.dispatchEvent(new Event('input'));true");
    const enter = () => run("settingsSearch.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));true");
    await search('gesture video preferences');
    check('354 a description leads to one destination with no unrelated keyboard actions', await run(
      "settingsTitle.textContent==='1 setting' && settingsKeysAct.textContent==='Open' && document.querySelector('#s-browsing').hasAttribute('data-search-destination') && !document.getElementById('s-browsing-body').getClientRects().length"));
    await enter();
    check('354 Enter on that result opens the page', await run(
      "settingsTitle.textContent==='General' && !settingsSearch.value && !!document.getElementById('s-browsing-body').getClientRects().length"));
    await search('Ghost tabs');
    check('354 a section name wins over partial matches and is safe to open', await run(
      "settingsKeysAct.textContent==='Open' && document.querySelector('#s-ghost')?.hasAttribute('data-search-selected')"));
    await enter();
    check('354 Ghost tabs opens Automation', await run("settingsTitle.textContent==='Automation' && !settingsSearch.value"));
    await search('Vertical tabs');
    check('354 committing input composition does not toggle a setting', await run(
      "(()=>{const v=lookVertical.checked;settingsSearch.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true}));return v===lookVertical.checked})()"));
    await search('never-in-a-setting-391');
    check('354 empty searches have no arrow or action footer', await run("!settingsNoResults.hidden && settingsKeys.hidden"));
    await search('tab');
    check('354 actual tab preferences precede space status counts', await run(
      "!document.querySelector('#s-profiles [data-search-selected]') && !!document.querySelector('#s-browsing [data-search-selected]')"));
    await search('');
    const initial = await run("epochInternal.usage.caps().then(r=>r.caps)");
    try {
      await run("openSettingsSection('spending');true");
      check('354 saved zero is explicitly No limit and never a zero dollar amount', !!await until(()=>run(
        "capMonthMode.value==='none' && capMonth.disabled && !capMonth.value && !capMonth.getClientRects().length && !capsSave.disabled && !!capTask.getClientRects().length")));
      check('354 clearing a saved amount is not a request to uncap spending', await run(
        "capTask.value='';!capsForm.checkValidity() && !capTask.validity.valid"));
      check('354 zero and fractional cents cannot silently clear the limit either', await run(
        "['0','0.001'].every(v=>{capTask.value=v;return !capsForm.checkValidity()})"));
      await run("capTask.value='1.25';capMonthMode.value='amount';capMonthMode.dispatchEvent(new Event('change'));true");
      check('354 choosing a limit prompts for an amount', await run("!capMonth.disabled && document.activeElement===capMonth && !capsForm.checkValidity()"));
      await run("epochInternal.usage.caps({browser:31})");
      await run("capMonth.value='4.05';capsForm.requestSubmit();true");
      check('354 saving edits retains a total changed by another writer', !!await until(()=>run(
        "capBrowser.value==='31.00' && epochInternal.usage.caps().then(r=>r.caps.task===1.25 && r.caps.month===4.05 && r.caps.browser===31)")));
      await run("capTaskMode.value='none';capTaskMode.dispatchEvent(new Event('change'));capsForm.requestSubmit();true");
      check('354 explicit No limit clears just the chosen budget', !!await until(()=>run(
        "capTask.disabled && !capsSave.disabled && epochInternal.usage.caps().then(r=>r.caps.task===0 && r.caps.month===4.05 && r.caps.browser===31)")));
      await search('monthly per provider');
      check('354 a filtered cap can still be saved', await run(
        "settingsTitle.textContent==='1 setting' && !!capsSave.offsetWidth && !!capMonth.offsetWidth && !capTaskMode.offsetWidth && !capBrowserMode.offsetWidth"));
      await search('');
    } finally { await run("epochInternal.usage.caps("+JSON.stringify(initial)+")"); }
    check(
      'Settings field has painted pixels',
      await run("settingsField.getContext('2d').getImageData(0,0,64,64).data.some(v=>v>0)")
    );
    const wc=tabs.wcOf(tab);
    wc.debugger.attach('1.3');
    try {
      for (const width of [410,520]) {
        await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width,height:700,deviceScaleFactor:1,mobile:false});
        await run("openSettingsSection('backup');true");
        check('369 compact Settings gives the folder a readable width at '+width,!!await until(()=>run(
          "settingsPagePicker.offsetWidth>80 && !settingsSections.offsetWidth && settingsPagePicker.value==='backup' && backupPath.offsetWidth>=150 && settings.offsetWidth>=innerWidth-24")));
        await search('vertical tabs');
        check('369 compact picker follows visible search results at '+width, await run(
          "settingsPagePicker.value==='' && settingsPagePicker.querySelector('[value=looks]').text.includes(' · ') && settingsSearch.value==='vertical tabs'"));
        await run("settingsPagePicker.value='looks';settingsPagePicker.dispatchEvent(new Event('change'));true");
        check('369 compact navigation opens the selected page and clears search at '+width, await run(
          "settingsTitle.textContent==='Looks' && !settingsSearch.value && settingsPagePicker.value==='looks' && document.querySelector('#settingsSections [data-page=looks]').getAttribute('aria-current')==='page'"));
      }
    } finally {
      await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
      wc.debugger.detach();
    }
    check('369 returning to desktop restores the same section',!!await until(()=>run(
      "settingsSections.offsetWidth>0 && !settingsPagePicker.offsetWidth && settingsTitle.textContent==='Looks'")));
  } finally {
    await profiles.remove(id);
  }
};
