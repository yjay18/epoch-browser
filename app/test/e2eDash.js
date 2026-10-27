// Dashboard renderer/report/capture contract. Throwaway profile and local clock data, no model/network calls.
'use strict';
module.exports=async ({check,until,tabs,loaded,W,P0,mainExports})=>{
 const D=require('../dashboards'),K=require('../widget-kit'),profiles=require('../profiles'),skills=require('../skills'),chat=require('../chat-store'),{nativeImage}=require('electron');
 const s=D.of(P0),baseline=s.state,win=mainExports.windowOf(P0),selected=win.dashboardId,previous=tabs.activeId();let tab;
 try{
  const d=s.create('Dashboard round one');
  for(const [i,zones]of [[],['Lisbon'],['Unknown city']].entries())s.add(d.id,{type:'clock',title:['Local clock','Lisbon clock','Fallback clock'][i],data:{zones},source:{kind:'live',data:'clock'},grid:{x:i*4,y:0,w:4,h:3}});
  const countdown=s.add(d.id,{type:'time-until',title:'Work ends',data:{from:'09:00',until:'17:30'},source:{kind:'live',data:'time-until'},grid:{x:0,y:3,w:6,h:3}});
  const empty=s.add(d.id,{type:'note',data:{text:''},source:{kind:'owner'},grid:{x:6,y:3,w:6,h:3}});
  const opened=D.open(P0,d.id);tab=opened.tabId;await loaded(tab);require('../plugin-host').endTransition(P0);
  const B=js=>W(tab).executeJavaScript(js);
  check('dash local and city clocks render rather than blank',!!await until(()=>B(`document.querySelectorAll('.widget-clock-row .widget-time').length===3&&[...document.querySelectorAll('.widget-clock-row .widget-time')].every(n=>/\\d/.test(n.textContent))`)));
  check('dash fallback is visible and Lisbon is resolved',await B(`document.querySelectorAll('.widget-clock-row .widget-meta')[1].textContent==='Lisbon'&&document.querySelectorAll('.widget-clock-row').length===3&&document.querySelectorAll('.widget-card')[2].textContent.includes('Local time')`));
  const expected=K.timeUntil(countdown.data).text;
  check('dash time until and progress render from local clock',await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent===${JSON.stringify(expected)}&&!!document.querySelector('progress[aria-label="Work day progress"]')`));
  await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent='stale';window.dispatchEvent(new Event('focus'));true`);
  check('dash focus refreshes a stale clock',!!await until(()=>B(`document.querySelector('[data-type="time-until"] .widget-time').textContent!=='stale'`)));
  await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent='stale';document.dispatchEvent(new Event('visibilitychange'));true`);
  check('dash visibility refreshes a stale clock',!!await until(()=>B(`document.querySelector('[data-type="time-until"] .widget-time').textContent!=='stale'`)));
  await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent='stale';true`);
  require('electron').powerMonitor.emit('resume');
  check('dash native resume refreshes the dashboard clock',!!await until(()=>B(`document.querySelector('[data-type="time-until"] .widget-time').textContent!=='stale'`)));
  const text=await D.inspect(P0,d.id,{model:'fixture-text'});
  check('dash report describes the actual rendered widgets',text.report?.widgets.length===5&&text.report.widgets.every(w=>['showing','empty','no source','error'].includes(w.state)&&typeof w.id==='string'&&typeof w.kind==='string'&&typeof w.title==='string'&&w.text.length<=200)&&text.report.widgets.find(w=>w.id===empty.id).state==='empty',text);
  check('dash text-only model gets no image',!text.images,text);
  const picture=await D.inspect(P0,d.id,{model:'gpt-5-fixture-vision'}),image=picture.images?.[0];
  check('dash vision model gets a bounded dashboard picture',!!image&&Buffer.from(image.data,'base64').length<=400*1024&&nativeImage.createFromBuffer(Buffer.from(image.data,'base64')).getSize().width<=1280,picture.note);
  if(image){const content=chat.toolContent(picture,'gpt-5-fixture-vision');check('dash picture is an image block beside the tool report',content[0].type==='text'&&content[1].type==='image'&&content[1].source.media_type===image.mime);}
  const ss=skills.session(P0,{goal:'lisbon'});Object.assign(ss.state,{ownerMessage:'lisbon',dashboardId:d.id,model:'fixture-text'});await ss.call('use_skill',{name:'dashboards'});
  const result=await ss.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:d.id,revision:s.state.revision,patch:{widgetId:countdown.id,title:'Lisbon finish'}}});
  check('dash a plain follow-up edits and returns rendered state',result.report?.widgets.some(w=>w.id===countdown.id&&w.title==='Lisbon finish'),result);
  s.undo();check('dash Undo restores chat title',s.find(countdown.id).widget.title==='Work ends');
  // Offscreen inspection must keep the owner on the other tab and render only dashboard data.
  const other=tabs.create({url:'about:blank'});await loaded(other);const at=tabs.activeId();
  const hidden=await D.inspect(P0,d.id,{model:'gpt-5-fixture-vision'});
  check('dash hidden dashboard reports offscreen without switching tabs',tabs.activeId()===at&&hidden.report?.widgets.length===5,hidden);
  check('dash hidden dashboard captures or explains why it could not',!!hidden.images?.length||hidden.note==='Dashboard picture unavailable',hidden.note);
  tabs.close(other);
 }finally{
  require('../store').writePrivate(require('node:path').join(P0.dir,'dashboards.json'),JSON.stringify(baseline));D.of.drop(P0.id);
  win.dashboardId=selected;const restored=D.of(P0).get(selected);if(restored)win.dashboardName=restored.slug;
  if(tab)tabs.close(tab);if(tabs.wcOf(previous))tabs.activate(previous);D.syncBackground(P0);
 }
};
