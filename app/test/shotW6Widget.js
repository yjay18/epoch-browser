// One dark dashboard scene, including its tested draft and the chat's quiet step lines.
'use strict';
module.exports=async({p,profile,tabs,S,loaded,until,fit,unfit,shoot,sleep,settle})=>{
 const D=require('../dashboards'),store=D.of(profile),plugins=require('../plugins').of(profile),theme=plugins.data.theme,wr=require('../profiles').windowOf(profile),wasDock=wr.dockOpen,previous=tabs.activeId(),oldDashboard=wr.dashboardId;
 let d,tab,wc,cwc;
 try{
  plugins.configure({theme:'dot-dark'});d=store.create('Game releases');
  const w=store.add(d.id,{type:'table',title:'Upcoming game releases',recipe:{urls:['https://example.test/releases'],instructions:'Read game names and dates',shape:'table'},schedule:0,grid:{x:0,y:0,w:12,h:1}},{draft:{urls:[],tainted:true}});
  const data={columns:['Game','Release','Platform'],rows:[['Moonbound','1 Dec 2026','PC, PS5'],['Orbit','8 Dec 2026','PC, Xbox'],['Wildwood','11 Dec 2026','Switch 2'],['Skyline racers','15 Dec 2026','PC, PS5']]};
  store.update(w.id,x=>{x.data=data;x.runtime={status:'idle',hasValue:true,checkedAt:Date.now(),updatedAt:Date.now()};},{alerts:false});
  const widget=store.find(w.id).widget;store.tested(w.id,{...widget,meta:require('../dashboard-sources').meta(widget)});store.ready();
  tab=D.open(profile,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(profile);wc=tabs.wcOf(tab);
  if(!wr.dockOpen)await S('epoch.chat.open()');cwc=wr.dock.webContents;await until('widget chat renderer',()=>!cwc.isLoading()&&cwc.executeJavaScript("typeof renderLog==='function'"));
  await fit(wc,tabs.viewOf(tab).getBounds());await fit(cwc,wr.dock.getBounds());
  const reply={id:'widget-answer',role:'assistant',at:Date.now(),text:'The first page returned 404. I fixed the source and confirmed 4 rows. Accept to keep the draft.',stepSymbols:require('../data/chat-steps-symbols.json'),widgetSteps:[{text:'Testing “Upcoming game releases”…'},{text:'Test: page returned 404'},{text:'Testing “Upcoming game releases”…'},{text:'Test: 4 rows'}]};
  await cwc.executeJavaScript(`newChat();S.chatId='shot-widget';S.messages=[{id:'widget-owner',role:'user',text:'Build and test an upcoming game releases widget',at:Date.now()},${JSON.stringify(reply)}];$('title').textContent='Game releases';renderLog();true`);
  await wc.executeJavaScript('load()');await until('filled widget draft',()=>wc.executeJavaScript("$('widgetGrid').textContent.includes('Test data')&&$('widgetGrid').textContent.includes('Moonbound')"));await sleep(settle);await shoot(p+'w6-widget-test-data-dark',[wr.dock]);
 }finally{
  if(cwc&&!cwc.isDestroyed()){await cwc.executeJavaScript('newChat();true').catch(()=>{});await unfit(cwc).catch(()=>{});}if(wc&&!wc.isDestroyed())await unfit(wc).catch(()=>{});
  if(d&&store.draftOf(d.id))store.discard(d.id);if(d&&store.get(d.id))store.remove(d.id,store.state.revision);wr.dashboardId=oldDashboard;
  if(tab&&tabs.has(tab))tabs.close(tab);if(tabs.has(previous))tabs.activate(previous);if(!wasDock&&wr.dockOpen)await S('epoch.chat.toggle()');plugins.configure({theme});
 }
};
