// Authored hidden feed-mode acceptance; bad manifests never reach native staging or install.
'use strict';
module.exports=async({check,until,tabs,loaded,P0,invoke})=>{
  const fixture=await require('./release-fixture')(),keys=require('../keys'),slot=require('../updates').SLOT;
  await keys.readyFor(P0);
  let id;const token=keys.get(slot,P0),before=tabs.activeId();
  try {
    await keys.readyFor(P0);await keys.clear(slot,{profile:P0});
    id=tabs.openSettings();await loaded(id);const wc=tabs.wcOf(id);
    const status=await invoke('updates:status',wc,{});check('feed status needs no token',status.ok&&!status.token&&status.source==='feed');
    const r=await invoke('updates:check',wc,{});check('feed-mode check refuses bad manifest',!r.ok&&/manifest/i.test(r.message||''));
    check('feed-mode refusal fetched only manifest',fixture.gets.length===1&&fixture.gets[0]===`/feed/dot-update-${process.arch}.json`);
    check('feed settings keeps Check enabled without token',await wc.executeJavaScript("openSettingsSection('about',false);true")&&await until(()=>wc.executeJavaScript("!document.getElementById('updateCheck').disabled && !!document.getElementById('updateToken')")));
    check('updatefeed checks ran to the end',true);
  }finally{
    if(token)await keys.set(token,slot,{profile:P0});else await keys.clear(slot,{profile:P0});
    if(id&&tabs.has(id))tabs.close(id);if(tabs.has(before))tabs.activate(before);await fixture.close();
  }
};
