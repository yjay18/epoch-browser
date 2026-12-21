// Phase F: real trusted senders in the hidden harness. No real network, app restart, dialogs or credentials.
'use strict';
module.exports = async ({ check, until, P0, mainExports, invoke, base, loaded }) => {
  const memories = require('../memories'), resume = require('../resume'), incognito = require('../incognito');
  const W = mainExports.windowOf(P0), tabs = W.tabs, shell = W.shellView.webContents;
  const originalActive = tabs.activeId();
  const settings = tabs.openSettings();
  await until(() => tabs.wcOf(settings).getURL().includes('/pages/settings.html') && !tabs.wcOf(settings).isLoading());
  const wc = tabs.wcOf(settings), I = js => wc.executeJavaScript(js);
  await I(`openSettingsSection('memory'); openSettingsSection('backup'); openSettingsSection('about'); true`);
  await until(() => I('!!window.epochInternal && !!document.getElementById("memoryAdd")'));
  const result = await I(`epochInternal.memory.save('Home city: Lisbon')`);
  check('F: owner settings can add a memory', result.ok);
  check('F: shell cannot save memories', (await invoke('memory:save', shell, { text: 'Injected' })).error === 'forbidden');
  check('F: shell cannot back up or get update tokens', (await invoke('backup:status', shell, {})).error === 'forbidden' && (await invoke('updates:status', shell, {})).error === 'forbidden');
  const store = memories.of(P0); await store.ready;
  let rejected = false; try { await store.remember('Tool text', 'Home city: Lisbon'); } catch { rejected = true; }
  check('F: tool or page text cannot become a fact', rejected);
  await I(`epochInternal.memory.save('Home city: Faro', ${JSON.stringify(result.item.id)})`);
  check('F: memory edits reach the prompt', store.prompt().includes('Faro'));
  await I(`epochInternal.settings.set('memory', {enabled:false})`);
  check('F: off removes memory from prompts', store.prompt() === '');
  await I(`epochInternal.settings.set('memory', {enabled:true})`);
  await I(`epochInternal.memory.remove(${JSON.stringify(result.item.id)})`);
  check('F: Undo deletes the saved fact', !store.list().some(m => m.id === result.item.id));
  for (const ch of ['memory:list', 'resume:open', 'backup:now', 'updates:check']) check('F: incognito refuses ' + ch, incognito.refuse(ch, { incognito: true }).error === 'incognito');
  const before = tabs.list().tabs.map(t => t.id), a = tabs.create({ url: base + '/?resume-a', activate: false, lazy: true }), b = tabs.create({ url: base + '/?resume-b', activate: false, lazy: true });
  tabs.group([a, b], { name: 'Resume fixture', color: require('../tab-groups').COLORS[0].hex });
  resume.of(P0).capture(tabs.sessionSnapshot());
  const row = resume.of(P0).list().find(r => r.state.tabs.some(t => t.url === base + '/?resume-a'));
  check('F: resume saves group layout', !!row && row.state.groups?.some(g => g.name === 'Resume fixture'));
  const open = await invoke('resume:open', shell, {}), rwc = tabs.wcOf(open.id);
  await until(() => rwc.getURL().includes('/pages/resume.html') && !rwc.isLoading());
  check('F: resume has an isolated preload', await rwc.executeJavaScript('!!window.epochResume && !window.epochInternal && !window.epochChat'));
  const listed = await rwc.executeJavaScript('epochResume.list()'); check('F: resume lists only this profile states', listed.ok && listed.items.some(r => r.id === row.id));
  const history = { entries: [{ url: base + '/?resume-previous', title: 'Previous' }, { url: base + '/?resume-a', title: 'Now' }], index: 1 };
  const saved = resume.of(P0).get(row.id), index = saved.state.tabs.findIndex(t => t.url === base + '/?resume-a'); saved.state.tabs[index].history = history;
  const applied = await rwc.executeJavaScript(`epochResume.apply(${JSON.stringify(row.id)}, 'selected', [${index}])`);
  const restored = tabs.list().tabs.filter(t => t.url === base + '/?resume-a').at(-1);
  check('F: selected resume opens its saved navigation list', applied.ok && restored && !!await until(() => tabs.wcOf(restored.id).navigationHistory.getAllEntries().some(e => e.url === base + '/?resume-previous')));
  const crash = tabs.create({ url: base + '/?crash-before' }), cwc = tabs.wcOf(crash);
  await until(() => !cwc.isLoading() && cwc.getURL().includes('crash-before'));
  tabs.navigate(crash, base + '/next'); await until(() => !cwc.isLoading() && cwc.getURL().endsWith('/next'));
  cwc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 9 });
  await until(() => require('../tabs').errorOf(cwc.getURL())?.kind === 'crash' && !cwc.isLoading());
  check('F: crash page keeps earlier history', cwc.navigationHistory.getAllEntries().some(e => e.url.includes('crash-before')));
  check('F: crashed tab shows Epoch Reload page', await cwc.executeJavaScript(`document.getElementById('what').textContent==='This tab crashed' && document.getElementById('retry').textContent==='Reload'`));
  cwc.emit('unresponsive');
  await until(() => [...W.prompts.values()].some(p => p.ask.kind === 'hung'));
  const hung = [...W.prompts.values()].find(p => p.ask.kind === 'hung');
  check('F: hung tabs default to Wait', hung.ask.safe === 'wait' && hung.ask.choices.some(c => c.id === 'reload'));
  await invoke('prompt:reply', shell, { id: hung.ask.id, choice: 'wait' });
  const fs = require('node:fs'), path = require('node:path'), backup = require('../backup'), { dialog } = require('electron');
  const protectedFile = path.join(P0.dir, 'settings.json'), dataStore = require('../store');
  const warn = !dataStore.readJson.unreadable.has('settings.json');
  try {
    const before = await I('[crashLog.checked, resumeDays.value, updateAuto.checked]');
    dataStore.leaveAlone(protectedFile);
    await I("crashLog.click(); resumeDays.value=resumeDays.value==='7'?'30':'7'; resumeDays.dispatchEvent(new Event('change')); updateAuto.click();true");
    check('366 rejected settings writes restore the crash, retention and update controls', !!await until(() => I(
      "!crashLog.disabled && !resumeDays.disabled && !updateAuto.disabled && memoryStatus.textContent.includes('read-only') && updateStatus.textContent.includes('read-only')")) &&
      JSON.stringify(await I('[crashLog.checked, resumeDays.value, updateAuto.checked]')) === JSON.stringify(before));
  } finally { dataStore.readJson(protectedFile); if (warn) dataStore.readJson.unreadable.delete('settings.json'); }
  const fixture = path.join(P0.dir, 'f-preview.epochbackup'), originalPick = dialog.showOpenDialog;
  const folder = fs.mkdtempSync(path.join(P0.dir,'schedule-test-'));
  try {
    let dest = folder;
    dialog.showOpenDialog = async () => ({ canceled:false,filePaths:[dest] });
    await I("openSettingsSection('backup');true");
    await until(()=>I('!backupWeekly.disabled'));
    await I('backupWeekly.click();true');
    check('368 setting up a first weekly backup is a draft until it succeeds',
      await I("backupNow.textContent==='Back up & start weekly' && backupNext.textContent==='Saves password on this device' && !backupStatus.textContent") &&
      !(await I('epochInternal.backup.status()')).weekly);
    await I('backupFolder.click();true');
    if (!await until(()=>I("!backupNow.disabled && backupPath.textContent.includes('schedule-test-')"))) throw Error('Cannot choose the fixture backup folder');
    await I("backupPassword.value='short';backupNow.click();true");
    check('368 a short password keeps the form and focus', await I("document.activeElement===backupPassword && backupPassword.value==='short' && backupWeekly.checked"));
    await I("backupPassword.value='fixture weekly password';backupNow.click();true");
    const saved=await until(()=>I("!backupNow.disabled && backupLast.textContent.startsWith('Last saved') && backupNext.textContent.startsWith('Next ')"),12000);
    const actual=await I("epochInternal.backup.status()");
    check('368 the actual archive, status and weekly schedule agree without returning a password', !!saved &&
      actual.weekly && actual.last && !('password' in actual) && await I("backupWeekly.checked && !backupPassword.value") &&
      fs.readdirSync(folder).filter(n=>n.endsWith('.epochbackup')).length===1,await I('backupStatus.textContent'));
    const rename=fs.renameSync;
    try {
      fs.renameSync=function(from,to,...args) {
        if (to===path.join(P0.dir,'backup.bin')) throw Object.assign(new Error('private fixture detail'),{code:'ENOSPC'});
        return rename.call(fs,from,to,...args);
      };
      await I('backupWeekly.click();true');
      check('368 failure to stop weekly backups restores the switch and shows a fixed message',
        !!await until(()=>I("!backupWeekly.disabled && backupWeekly.checked && backupStatus.textContent==='Backup settings could not be saved'")));
    } finally { fs.renameSync=rename; }
    await I('backupWeekly.click();true');
    check('368 stop weekly works without a password', !!await until(()=>I("!backupWeekly.disabled && !backupWeekly.checked && !backupNext.textContent && backupStatus.textContent==='Weekly backups off'")) &&
      !(await I("epochInternal.backup.status()")).weekly);
    // Intercept only the normal 600ms idle save, so this test always requests
    // a real archive during a title edit, even on a busy machine.
    const docs=require('../docs'), book=docs.of(P0);
    const note=book.add({title:'Before backup',markdown:'Notes fixture'});
    const docTab=docs.open(W,note.id).tabId;
    await loaded(docTab);
    const editor=tabs.wcOf(docTab), edit=code=>editor.executeJavaScript(code);
    if (!await until(()=>edit("document.querySelector('.doc-title')?.value==='Before backup'"))) throw Error('Missing fixture editor');
    const archive=()=>I("epochInternal.backup.now({password:'fixture archive password',weekly:false,secrets:false})");
    try {
      await edit(`(()=>{
        const title=document.querySelector('.doc-title'), wait=window.setTimeout;
        title.focus();
        title.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
        try {
          window.setTimeout=(fn,ms,...a)=>ms===600?0:wait(fn,ms,...a);
          title.value='Edited before backup';
          title.dispatchEvent(new Event('input',{bubbles:true}));
        } finally { window.setTimeout=wait; }
        return true;
      })()`);
      const paused=await archive();
      check('370 an unfinished input composition defers backup without stealing focus', !paused.ok && book.get(note.id).title==='Before backup' &&
        await edit("document.activeElement===document.querySelector('.doc-title') && !document.activeElement.readOnly"));
      await edit("document.querySelector('.doc-title').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));true");
      const done=await archive();
      const file=done.ok && (await backup.decrypt(fs.readFileSync(done.file,'utf8'),'fixture archive password')).files.find(f=>f.name.endsWith('/docs/'+note.id+'.json'));
      check('370 the first archive after the edit includes the pending note and keeps the editor live', !!file &&
        JSON.parse(Buffer.from(file.data,'base64')).title==='Edited before backup' &&
        await edit("document.activeElement===document.querySelector('.doc-title') && !document.activeElement.readOnly"),done.message);
    } finally { tabs.close(docTab); tabs.activate(settings); }
    dest=path.join(folder,'another');
    fs.mkdirSync(dest);
    await I('backupFolder.click();true');
    check('368 the last success belongs to the selected folder', !!await until(()=>I("!backupWeekly.disabled && backupPath.textContent.endsWith('another') && backupLast.textContent==='No backup yet'")));
  } finally { dialog.showOpenDialog = originalPick; fs.rmSync(folder,{recursive:true,force:true}); }
  fs.writeFileSync(fixture, await backup.encrypt({ v: 1, files: [{ name: 'Profiles/' + P0.id + '/settings.json', data: Buffer.from('{"v":1}').toString('base64'), sealed: false }] }, 'fixture backup password'));
  try {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture] });
    const preview = await I(`epochInternal.backup.preview('fixture backup password')`);
    check('F: restore previews replacements before mutation', preview.ok && preview.files[0].action === 'Replace' && !fs.existsSync(path.join(P0.dir, '../../.restore')));
    check('F: wrong password cannot preview or restore', !(await I(`epochInternal.backup.preview('wrong password')`)).ok);
  } finally { dialog.showOpenDialog = originalPick; fs.rmSync(fixture, { force: true }); }
  const about = await I('epochInternal.updates.status()'); check('F: About status exposes no token secret', about.ok && !('token' in about));
  if (!about.source) check('378 About reports manual updates and omits unusable feed controls',
    !!await until(() => I("aboutChannel.textContent==='Manual' && updateCheck.hidden && updateAutoRow.hidden && updateEarlyRow.hidden")));
  const pkg = require('../package.json'), priorRevision = pkg.epochRevision;
  const fixtureId = 'c0ffee12'.repeat(5);
  try {
    pkg.epochRevision = fixtureId;
    const report = await I(`(async () => {
      const {about} = await epochInternal.settings.get();
      const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      let copied = '';
      Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText: async t => { copied = t; }}});
      try {
        renderAbout(about);
        const button = document.getElementById('copyBuild');
        await button.onclick();
        const label = button.textContent;
        navigator.clipboard.writeText = async () => { throw Error('unavailable'); };
        await button.onclick();
        return { label, denied:button.textContent, copied, build:aboutBuild.textContent, version:aboutVersion.textContent };
      } finally {
        if (original) Object.defineProperty(navigator, 'clipboard', original);
        else delete navigator.clipboard;
      }
    })()`);
    check('378 About copies the full verified id and engine versions and reports clipboard refusal',
      report.label === 'Copied' && report.denied === 'Copy failed' && report.version === 'Epoch Browser ' + require('../pages/ui-copy').versionLabel(pkg.version) &&
      report.build === 'Build ' + fixtureId.slice(0,12) && report.copied.includes(fixtureId) &&
      report.copied.includes(process.versions.chrome) && !report.copied.includes(P0.dir) && !report.copied.includes('://'));
  } finally {
    if (priorRevision === undefined) delete pkg.epochRevision; else pkg.epochRevision = priorRevision;
    await I('epochInternal.settings.get().then(r=>{renderAbout(r.about);return true;})');
  }
  check('F: tests cannot download a real update', !(await I('epochInternal.updates.check()')).ok);
  check('F: new settings surfaces exist', await I(`['memoryEnabled','backupNow','backupPreview','updateCheck','updateAuto','crashLog'].every(id=>!!document.getElementById(id))`));
  for (const t of tabs.list().tabs) if (!before.includes(t.id) && t.id !== settings) tabs.close(t.id);
  if (tabs.has(originalActive)) tabs.activate(originalActive);
  // The smoke harness bypasses unclean-start detection. Drive the real
  // recovery card with a saved session, in a separate disposable profile.
  const profiles = require('../profiles'), session = require('../session');
  const created = await profiles.create({name:'Recovery choices'}), P = profiles.get(created.id);
  try {
    await profiles.open(P.id);
    const owner = mainExports.windowOf(P), manager = owner.tabs, bar = owner.shellView.webContents;
    await owner.shellReady;
    const scope = manager.currentSpace(), file = path.join(P.dir,'session.json');
    const prev = base + '/?restore-previous', now = base + '/?restore-working', later = base + '/?recover-later';
    const begin = async (url, choice) => {
      session.saveAll(P.dir,{current:scope,spaces:{[scope]:{activeId:1,tabs:[{id:1,url,title:'Test page'}]}}},manager.spaces.ids());
      const done = mainExports.offerRecovery(owner, session.loadAll(P.dir, manager.spaces.ids()));
      const card = await until(() => [...owner.prompts.values()].find(c => c.ask.kind==='recovery'));
      const id = manager.create({ url:now });
      await until(() => manager.wcOf(id)?.getURL()===now && !manager.wcOf(id).isLoading());
      if (!card || !(await invoke('prompt:reply', bar, {id:card.ask.id,choice})).ok) throw Error('recovery card unavailable');
      await done;
      return id;
    };
    const live = await begin(prev,'restore');
    check('364 Restore opens the old pages and preserves tabs opened while deciding',
      manager.has(live) && manager.wcOf(live).getURL()===now && manager.list().tabs.some(t=>t.url===prev));
    const kept = await begin(later,'skip');
    const resaved = await until(() => { const data=fs.readFileSync(file,'utf8'); return data.includes(now) && !data.includes(later); }, 5000);
    const copy = resume.create({profile:P,userData:P.dir});
    check('364 Later survives a same-hour save and store reopen without opening the interrupted tab',
      resaved && manager.has(kept) && !manager.list().tabs.some(t=>t.url===later) &&
      copy.list().some(r=>r.interrupted && r.state.tabs.some(t=>t.url===later)));
    copy.dispose();
    const one = base + '/?window-a', two = base + '/?window-b', other = base + '/?window-c';
    const choose = mainExports.offerRecovery(owner,{current:scope,spaces:{[scope]:[
      {url:one,title:'Survey notes',active:true},{url:two,title:'Afternoon tide'}]},
      windows:[{current:scope,spaces:{[scope]:[{url:other,title:'Travel'}]}}]});
    const question = await until(() => [...owner.prompts.values()].find(c => c.ask.kind==='recovery'));
    check('364 the recovery prompt counts all windows and offers a non-destructive choice',
      question.ask.safe==='skip' && question.ask.choices[0].label==='Restore 3 tabs' && question.ids.includes('review'));
    await invoke('prompt:reply', bar, {id:question.ask.id,choice:'review'}); await choose;
    const rid = manager.activeId(), reader = manager.wcOf(rid), R = js => reader.executeJavaScript(js, true);
    await until(() => reader.getURL().includes('resume.html') && !reader.isLoading());
    check('364 Choose tabs separates interrupted windows without opening them',
      !!await until(()=>R("document.getElementById('states').textContent.includes('Window 2') && document.getElementById('sessionTabs').textContent.includes('Afternoon tide')"))
      && !manager.list().tabs.some(t=>[one,two,other].includes(t.url)));
    const prefs = require('../plugins').of(P);
    const themes = [];
    for (const theme of ['dot-dark','dot-light']) {
      prefs.configure({theme, auto:{...prefs.data.auto,mode:'off'}});
      if (await until(()=>R('document.documentElement.dataset.epochTheme===' + JSON.stringify(theme)))) themes.push(theme);
    }
    check('364 Resume follows dark and light changes with the reviewed window intact',
      themes.length===2 && await R("$('sessionTabs').textContent.includes('Afternoon tide')"));
    check('364 an unreviewed replacement is refused',
      !(await R("epochResume.apply(active.row.id,'replace')")).ok && manager.has(live));
    await R("document.getElementById('replace').click();true");
    check('364 Cancel is the first focus for a reviewed replacement',!!await until(()=>R("document.activeElement.id==='cancel'")));
    const arriving = manager.create({url:base+'/?keep-this-work',activate:false,lazy:true});
    await R("document.getElementById('replaceNow').click();true");
    check('364 a tab arriving after review invalidates the replacement', !!await until(()=>R("document.getElementById('resumeStatus').textContent.includes('Tabs changed')"))
      && manager.has(live) && manager.has(arriving));
    await R("query.value='tide';query.dispatchEvent(new Event('input',{bubbles:true}));true");
    check('364 filtering to a single saved tab offers no whole-session replacement',
      await R("$('sessionTabs').children.length===1 && $('openPicks').textContent==='Open 1 tab' && $('replace').hidden && $('openSpace').hidden"));
    await R("$('sessionTabs').querySelector('input').click();$('openPicks').click();true");
    check('364 selected search result uses its original index and leaves other tabs alone',
      !!await until(()=>manager.wcOf(manager.activeId())?.getURL()===two) &&
      manager.has(arriving) && !manager.list().tabs.some(t=>[one,other].includes(t.url)));
    // Close real web tabs in the disposable recovery profile. Each reopen
    // goes through the trusted page with the original session still present.
    const throttle = reader.getBackgroundThrottling();
    const queryFor = text => R(`query.value=${JSON.stringify(text)};query.dispatchEvent(new Event('input',{bubbles:true}));true`);
    const findSource = source => R(`document.querySelector('[data-source="${source}"]').click();true`);
    const ferry = base + '/?westbound-unlisted', map = base + '/?harbour-unlisted';
    const groupTabs = [];
    let beforeClear;
    try {
      reader.setBackgroundThrottling(false);
      for (const [url,title] of [[ferry,'Morning departure'],[map,'Island chart']]) {
        const id = manager.create({url}); groupTabs.push(id);
        const wc = manager.wcOf(id);
        await until(()=>!wc.isLoading() && wc.getURL()===url);
        await wc.executeJavaScript(`document.title=${JSON.stringify(title)};true`);
        await until(()=>manager.list().tabs.find(t=>t.id===id)?.title===title);
      }
      if (!manager.group(groupTabs,{name:'Ferry plans',color:require('../tab-groups').COLORS[1].hex})) throw Error('could not group the two ferry tabs');
      if (!manager.split(...groupTabs,{ratio:0.6}).ok) throw Error('could not pair the two ferry tabs');
      manager.activate(rid);
      await queryFor('tide');
      await R("$('sessionTabs').querySelector('input').click();true");
      const batch = await invoke('tabs:close-many',bar,{ids:groupTabs});
      const present = await until(()=>R("items.some(r=>r.kind==='closed' && r.name==='Ferry plans')"));
      check('389 closing a group updates Resume without disturbing checked items or the filter',
        batch.closed===2 && present && await R("picked.size===1 && query.value==='tide' && $('sessionTabs').querySelector('input').checked"),
        {batch,present,view:await R('({picked:picked.size,filter:query.value,rows:items.filter(r=>r.kind).length})')});
      await queryFor(''); await findSource('closed');
      const group = await R(`items.find(r=>r.kind==='closed' && r.name==='Ferry plans')`);
      check('389 the group has its titles and space, without real request targets or navigation history',
        group?.state.tabs.length===2 && group.spaceLabel===manager.spaces.labelOf(scope) &&
        !/unlisted|history|fileRoots/.test(JSON.stringify(group)) && group.state.tabs[1].title==='Island chart');
      if (!group) throw Error('missing closed group');
      await R("$('sessionTabs').querySelectorAll('input')[1].click();true");
      const renamed = await invoke('spaces:rename',bar,{name:scope,label:'Ferry research'});
      check('389 the group follows a renamed space and keeps checked items', renamed.ok &&
        !!await until(()=>R("$('sessionWhen').textContent.includes('Ferry research') && picked.has(1) && $('sessionTabs').querySelectorAll('input')[1].checked")));
      const op = {id:group.id,mode:'reopen',selected:[1]};
      check('389 shell and web content cannot use the Resume action',
        (await invoke('resume:apply',bar,op)).error==='forbidden' && (await invoke('resume:apply',manager.wcOf(live),op)).error==='forbidden');
      await queryFor('island chart');
      check('389 closed results reopen only matching tabs and never offer replacement',await R(`
        $('sessionTabs').children.length===1 && $('openPicks').textContent==='Reopen 1 tab' &&
        $('openSpace').hidden && $('replace').hidden && !sources.hidden`));
      await R("$('openPicks').click();true");
      const opened = await until(()=>manager.wcOf(manager.activeId())?.getURL()===map);
      const firstGroup = manager.list().tabs.find(t=>t.url===map)?.group;
      check('389 selected closed result restores its group, preserving the existing tabs',
        opened && manager.groupOf(firstGroup)?.name==='Ferry plans' && !manager.list().tabs.some(t=>t.url===ferry) && manager.has(live));
      check('389 inactive Resume cannot reopen the next tab', !(await invoke('resume:apply',reader,op)).ok);
      manager.activate(rid);
      const left = await until(()=>R("items.find(r=>r.kind==='closed' && r.name==='Ferry plans' && r.state.tabs.length===1)"));
      check('389 the old selection cannot reopen a sibling',left && left.id!==group.id &&
        (await invoke('resume:apply',reader,op)).error==='not-found' && !manager.list().tabs.some(t=>t.url===ferry));
      await queryFor('');
      const sibling = require('../nav-extras').reopen(P);
      check('389 the normal shortcut restores just the remaining tab without duplicating the first',
        !!await until(()=>manager.wcOf(sibling)?.getURL()===ferry) && manager.list().tabs.filter(t=>t.url===map).length===1 &&
        manager.list().tabs.find(t=>t.url===ferry)?.group===firstGroup);
      const pair = manager.splitOf(sibling);
      check('389 restoring the two halves separately recovers their original split', pair?.left===sibling &&
        pair.right===manager.list().tabs.find(t=>t.url===map)?.id && Math.abs(pair.ratio-0.6)<0.01, pair);
      const archive = require('../archived-tabs').of(P), url = base+'/?late-return';
      const item = archive.add({title:'Last boat home',url,space:scope});
      manager.activate(rid);
      await until(()=>R("items.some(r=>r.kind==='archived' && r.name==='Last boat home')"));
      await findSource('archived'); await queryFor('last boat');
      const saved = await R('active?.row.id');
      await R("$('openPicks').click();true");
      check('389 an archived page opens once in its space and leaves the archive',
        !!await until(()=>manager.wcOf(manager.activeId())?.getURL()===url) && !archive.has(item.id));
      manager.activate(rid);
      check('389 a stale archived item cannot open a duplicate', (await invoke('resume:apply',reader,{...op,id:saved,selected:[0]})).error==='not-found');
      await findSource('all');
      await queryFor('customs quay');
      const tram = base + '/?tram-unlisted';
      let second;
      try {
        if (!mainExports.newWindow(P, () => {}).ok) throw Error('missing second recovery window');
        second = mainExports.windowOf(P); await second.shellReady;
        if (second === owner) throw Error('recovery test needs a second window');
        const extra = second.tabs, id = extra.create({url:tram}), wc = extra.wcOf(id);
        const mark = async (target, key) => {
          await until(()=>!target.isLoading() && target.getURL()===tram);
          await target.executeJavaScript("document.title='Customs Quay tram';true");
          await until(()=>extra.list().tabs.find(t=>t.id===key)?.title==='Customs Quay tram');
        };
        await mark(wc,id);
        extra.close(id);
        const found = () => R("active?.row.kind==='closed' && active.row.name==='Customs Quay tram' && active.row.id");
        const sharedId = await until(found);
        check('389 Resume sees another window closing a tab without making itself the shortcut target',
          sharedId && mainExports.windowOf(P)===second && await R("query.value==='customs quay' && $('openPicks').textContent==='Reopen 1 tab'"),
          {found:!!sharedId, current:mainExports.windowOf(P)===second, view:await R("({query:query.value,source,hidden:document.hidden,matches:results.length,rows:items.filter(i=>i.kind).length})")});
        const key = require('../nav-extras').reopen(P);
        check('389 reopening elsewhere removes the stale result and does not lose the query',
          !!await until(()=>extra.wcOf(key)?.getURL()===tram) && !!await until(()=>R("!active && !results.length && query.value==='customs quay'")) &&
          !manager.list().tabs.some(t=>t.url===tram), {key,inSecond:extra.has(key),inFirst:manager.has(key)});
        if (!extra.has(key)) throw Error('reopened in the wrong window');
        await mark(extra.wcOf(key),key);
        extra.close(key);
        beforeClear = await until(found);
        check('389 closing it again produces a fresh result', beforeClear && beforeClear!==sharedId);
      } finally {
        if (second && second!==owner && !second.win.isDestroyed()) second.win.close();
        await until(()=>mainExports.windowOf(P)===owner);
      }
    } finally { reader.setBackgroundThrottling(throttle); }
    const late = mainExports.offerRecovery(owner,{current:scope,spaces:{[scope]:[{url:other}]}});
    const waiting = await until(()=>[...owner.prompts.values()].find(c=>c.ask.kind==='recovery'));
    const settingsId = manager.openSettings(), settingsPage = manager.wcOf(settingsId);
    await until(()=>settingsPage.getURL().includes('settings.html') && !settingsPage.isLoading());
    const historyStore = require('../history').of(P), visits = require('node:path').join(P.dir, 'history.json');
    const io = require('node:fs'), renameHistory = io.renameSync;
    historyStore.add({tabId:live, space:scope, url:one, title:'Example morning service'});
    historyStore.flush();
    const historyBefore = io.readFileSync(visits, 'utf8');
    try {
      io.renameSync = (src, dst) => {
        if (dst === visits) throw Object.assign(Error('simulated disk failure'), { code:'ENOSPC' });
        return renameHistory(src,dst);
      };
      const blocked = await invoke('history:delete', bar, {url:one});
      const settings = code => settingsPage.executeJavaScript(code);
      await settings("openSettingsSection('clear');for(const id of ['cHistory','cCookies','cCache','cDownloads'])document.getElementById(id).checked=id==='cHistory';document.getElementById('clearAsk').click();document.getElementById('clearYes').click();true");
      check('373 refused history deletion keeps the saved visit and Resume state and shows an error', blocked.error==='write' &&
        !!await until(()=>settings("document.getElementById('st-clear').textContent.toLowerCase().includes('could not clear history')")) &&
        owner.prompts.has(waiting.ask.id) && io.readFileSync(visits, 'utf8')===historyBefore &&
        historyStore.search('morning service').some(v=>v.url===one));
    } finally { io.renameSync = renameHistory; }
    const archive = require('../archived-tabs').of(P), marks = require('../highlights').of(P);
    const archived = archive.add({url:one,title:'Travel forecast',space:scope});
    marks.add({id:'1234567812345678',quote:'Example',prefix:'',suffix:'',at:Date.now(),url:one,title:'Travel'});
    const archiveFile = require('node:path').join(P.dir,'archived-tabs.json');
    const resumeFile = require('node:path').join(P.dir,'resume.json');
    const sessionBefore = io.readFileSync(resumeFile,'utf8'), archiveBefore = io.readFileSync(archiveFile,'utf8');
    try {
      io.renameSync = (src,dst) => {
        if (dst === resumeFile || dst === archiveFile) throw Error('simulated error in '+dst);
        return renameHistory(src,dst);
      };
      await settingsPage.executeJavaScript("document.getElementById('clearAsk').click();document.getElementById('clearYes').click();true");
      const partial = await until(()=>settingsPage.executeJavaScript("document.getElementById('st-clear').textContent.includes('saved sessions') && document.getElementById('st-clear').textContent"));
      check('374 Settings names only uncleared stores and keeps the failed Resume and archived rows',
        partial && partial.includes('archived tabs') && !partial.includes(P.dir) && archive.has(archived.id) &&
        io.readFileSync(archiveFile,'utf8')===archiveBefore && io.readFileSync(resumeFile,'utf8')===sessionBefore &&
        resume.of(P).list().some(r=>r.interrupted) && owner.prompts.has(waiting.ask.id) &&
        !historyStore.search('morning service').some(v=>v.url===one) && !marks.forUrl(one).length);
    } finally { io.renameSync = renameHistory; }
    const clear = await invoke('privacy:clear', settingsPage, {history:true,spaces:'all',confirmed:true});
    check('374 Clear retry removes the saved and archived rows on disk', !archive.has(archived.id) &&
      !JSON.parse(io.readFileSync(archiveFile,'utf8')).entries.length && !JSON.parse(io.readFileSync(resumeFile,'utf8')).items.length);
    check('364 Clear history dismisses the pending recovery and clears even an inactive Resume page',
      clear.ok && !owner.prompts.has(waiting.ask.id) && !!await until(()=>R("!items.length && sources.hidden && !$('states').children.length && !$('sessionTabs').children.length && !query.value")) &&
      !(await invoke('prompt:reply', bar, {id:waiting.ask.id,choice:'restore'})).ok && !manager.list().tabs.some(t=>t.url===other));
    manager.activate(rid);
    check('389 clearing history revokes the other window’s old reopen target', beforeClear &&
      (await invoke('resume:apply',reader,{id:beforeClear,mode:'reopen',selected:[0]})).error==='not-found');
    if (owner.prompts.has(waiting.ask.id)) waiting.finish('cleared');
    await late;
  } finally {
    for (const w of mainExports.windowsOf(P)) { const closed=new Promise(resolve=>w.win.once('closed',resolve)); w.win.close(); await closed; }
    await profiles.remove(P.id); profiles.setLast(P0);
  }
};
