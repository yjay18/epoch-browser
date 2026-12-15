// Hidden signed feed acceptance (§247, §249–§252): two profiles give one download, one prompt and one install lock; no real move or quit.
'use strict';
module.exports=async({check,until,tabs,loaded,P0,mainExports,invoke})=>{
  const fixture=await require('./release-fixture')(),updates=require('../updates'),profiles=require('../profiles');
  let id,id2,secondId;const before=tabs.activeId();
  try {
    await require('./release')();
    check('release fixtures reject tampered DMGs, live asset replacement and wrong bundles',true);
    updates._setTestOps(null);
    id=tabs.openSettings();await loaded(id);const wc=tabs.wcOf(id);
    const status=await invoke('updates:status',wc,{});
    check('feed status needs no token and exposes no token field',status.ok&&!('token' in status)&&status.source==='feed');
    check('updates:token handler and bridge are retired',!require('electron').ipcMain._invokeHandlers.has('updates:token')&&await wc.executeJavaScript("typeof epochInternal.updates.token==='undefined'"));
    const r=await invoke('updates:check',wc,{});check('feed-mode check refuses bad manifest',!r.ok&&/manifest/i.test(r.message||''));
    check('feed-mode refusal fetched only manifest',fixture.gets.length===1&&fixture.gets[0]===`/feed/epoch-update-${process.arch}.json`);
    check('settings About hides token UI and shows Early builds switch and history',await wc.executeJavaScript("openSettingsSection('about',false);true")&&await until(()=>wc.executeJavaScript("!document.getElementById('updateCheck').disabled && !document.getElementById('updateToken') && !document.getElementById('updateEarlyRow').hidden && document.querySelectorAll('#updateHistory li').length > 0")));

    // §249: Move-needed gate stops download and exposes Move button in Settings › About
    let inApps=false,writable=true,armed=0;
    updates._setTestOps({
      isPackaged:()=>true,platform:()=>'darwin',arch:()=>process.arch,
      isInApplicationsFolder:()=>inApps,isParentWritable:()=>writable,
      extract:async()=>{},verify:async()=>{},armInstall:async()=>{armed++;}
    });
    fixture.gets.length=0;
    fixture.setManifest(fixture.sign({version:'99.0.0',notes:'Faster tabs and signed updates'}));
    const mv=await invoke('updates:check',wc,{});
    check('outside Applications reports move-needed without downloading zip',mv.ok&&mv.status==='move-needed'&&!fixture.gets.some(u=>u.endsWith('.zip')));
    check('Settings About shows Move button when move-needed',await until(()=>wc.executeJavaScript("document.getElementById('updateCheck') && !document.getElementById('updateMove').hidden")));

    // In /Applications without write access: shows "Epoch can't update itself here" with no Move button and no download
    inApps=true;writable=false;
    fixture.gets.length=0;
    const nw=await invoke('updates:check',wc,{});
    check('in Applications without write access reports not-writable without downloading zip',nw.ok&&nw.status==='not-writable'&&!fixture.gets.some(u=>u.endsWith('.zip')));
    check('Settings About shows cannot-update status and hides Move button when not-writable',await until(()=>wc.executeJavaScript("document.getElementById('updateMove').hidden && document.getElementById('updateStatus').textContent === \"Epoch can't update itself here\"")));

    // §247 & §250: Two profiles give ONE download, ONE prompt in the most recently focused window, and second install is refused
    inApps=true;writable=true;
    let damaged=false;
    updates._setTestOps({
      isPackaged:()=>true,platform:()=>'darwin',arch:()=>process.arch,
      isInApplicationsFolder:()=>true,isParentWritable:()=>true,
      extract:async()=>{},verify:async()=>{if(damaged)throw Error('fixture invalid bundle');},armInstall:async()=>{armed++;}
    });
    const created=await profiles.create({name:'Update Two'});
    check('second disposable profile created',created.ok);
    secondId=created.id;
    await profiles.open(secondId);
    const P2=profiles.get(secondId),W1=mainExports.windowOf(P0),W2=mainExports.windowOf(P2);
    await W2.shellReady;
    profiles.setLast(P2);
    id2=W2.tabs.openSettings();
    await until(()=>W2.tabs.wcOf(id2)&&W2.tabs.wcOf(id2).getURL().includes('/pages/settings.html')&&!W2.tabs.wcOf(id2).isLoading());
    const wc2=W2.tabs.wcOf(id2);

    const io=require('node:fs'),rename=io.renameSync;
    try {
      io.renameSync=(src,dst)=>{
        if(require('node:path').basename(dst)==='update-state.json')throw Error('fixture refusal');
        return rename(src,dst);
      };
      await wc.executeJavaScript("document.getElementById('updateEarly').click();true");
      check('375 a refused channel change rolls the switch back and explains the failed save',
        !!await until(()=>wc.executeJavaScript("!document.getElementById('updateEarly').checked && !document.getElementById('updateEarly').disabled && document.getElementById('updateStatus').textContent.includes('Could not save')")) &&
        !(await invoke('updates:status',wc2,{})).early);
    } finally {io.renameSync=rename;}
    fixture.setEarlyManifest(fixture.sign({channel:'early',version:'99.1.0',file:`Epoch Browser-99.1.0-${process.arch}.zip`}));
    await invoke('updates:early',wc,{enabled:true});
    check('378 About shows both update channels after opt-in', !!await until(()=>wc.executeJavaScript(
      "document.getElementById('aboutChannel').textContent==='Regular and early' && !document.getElementById('updatesBody').hidden")));
    const early=await invoke('updates:check',wc,{});
    const earlyPrompt=[...W2.prompts.values()].find(p=>p.ask.kind==='update');
    await invoke('updates:early',wc,{enabled:false});
    check('378 About returns to regular on opt-out', !!await until(()=>wc.executeJavaScript(
      "document.getElementById('aboutChannel').textContent==='Regular'")));
    check('375 switching off early builds withdraws the obsolete restart question',earlyPrompt && !W2.prompts.has(earlyPrompt.ask.id));
    const disabled=await invoke('updates:install',wc,{});
    check('opt-out discards the early candidate and refuses direct install',early.status==='ready'&&early.channel==='early'&&!disabled.ok&&armed===0);
    if(earlyPrompt)await invoke('prompt:reply',W2.shellView.webContents,{id:earlyPrompt.ask.id,choice:'install'});
    check('opt-out invalidates an early restart prompt already shown',!!earlyPrompt&&armed===0);

    fixture.gets.length=0;
    const [c1,c2]=await Promise.all([invoke('updates:check',wc,{}),invoke('updates:check',wc2,{})]);
    check('two-profile check gives ready status for both',c1.ok&&c1.status==='ready'&&c2.ok&&c2.status==='ready');
    check('two profiles give exactly one zip download',fixture.gets.filter(u=>u.endsWith('.zip')).length===1);
    const p1Prompts=[...W1.prompts.values()].filter(p=>p.ask.kind==='update');
    const p2Prompts=[...W2.prompts.values()].filter(p=>p.ask.kind==='update');
    check('restart prompt shows once in most recently focused unlocked window with notes',p1Prompts.length===0&&p2Prompts.length===1&&p2Prompts[0].ask.text.includes('Faster tabs and signed updates'));
    if(p2Prompts[0])await invoke('prompt:reply',W2.shellView.webContents,{id:p2Prompts[0].ask.id,choice:'later'});

    check('Settings About shows release notes text',await until(()=>wc.executeJavaScript("document.getElementById('updateNotes').textContent.includes('Faster tabs and signed updates')")));

    damaged=true;
    await wc.executeJavaScript("document.getElementById('updateInstall').focus();document.getElementById('updateInstall').click();true");
    const retryReady = page => page.executeJavaScript("document.getElementById('updateInstall').hidden && document.getElementById('updateNotes').hidden && !document.getElementById('updateCheck').disabled && document.getElementById('updateCheck').textContent==='Check again'");
    check('375 a failed install shows Check again in both About pages and leaves the keyboard on retry',
      !!await until(async()=>await retryReady(wc) && await retryReady(wc2)) && !armed &&
      await wc.executeJavaScript("document.activeElement.id==='updateCheck' && document.getElementById('updateStatus').textContent.includes('verify')"));
    damaged=false;
    await wc.executeJavaScript("document.getElementById('updateCheck').click();true");
    check('375 Check again downloads a new verified copy and restores one restart prompt',
      !!await until(()=>wc.executeJavaScript("!document.getElementById('updateInstall').hidden && !document.getElementById('updateInstall').disabled")) &&
      fixture.gets.filter(u=>u.endsWith('.zip')).length===2 &&
      [...W1.prompts.values(),...W2.prompts.values()].filter(p=>p.ask.kind==='update').length===1);
    const i1=await invoke('updates:install',wc,{});
    check('375 installing from Settings withdraws the matching restart prompt across profiles',
      ![...W1.prompts.values(),...W2.prompts.values()].some(p=>p.ask.kind==='update'));
    const i2=await invoke('updates:install',wc2,{});
    check('first install arms once and second install is refused with Already installing',i1.ok&&armed===1&&!i2.ok&&/Already installing/.test(i2.message||''));

    check('updatefeed checks ran to the end',true);
  }finally{
    updates._setTestOps(null);
    if(secondId){
      const P2=profiles.get(secondId),W2=P2&&mainExports.windowOf(P2);
      if(W2&&W2.win&&!W2.win.isDestroyed())W2.win.close();
      await profiles.remove(secondId).catch(()=>{});
      profiles.setLast(P0);
    }
    if(id&&tabs.has(id))tabs.close(id);
    if(tabs.has(before))tabs.activate(before);
    await fixture.close();
  }
};
