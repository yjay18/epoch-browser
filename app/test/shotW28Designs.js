// One mixed dashboard (zoomed out to fit) in each named design (§165), dark and light, the dashboard Design menu and the Add-widget gallery previews. Loopback covers only; no source refresh.
'use strict';
const http=require('node:http'),fixture=require('./w7-car-fixture'),games=require('./w7-wview-fixture');
module.exports=async({p,profile,tabs,S,loaded,until,fit,unfit,shoot,sleep,settle})=>{
 const D=require('../dashboards'),store=D.of(profile),plugins=require('../plugins').of(profile),theme=plugins.data.theme,wr=require('../profiles').windowOf(profile),previous=tabs.activeId(),oldDashboard=wr.dashboardId,oldPrefs=store.state.prefs,wasDock=wr.dockOpen;
 let d,tab,wc;const server=http.createServer((req,res)=>{const m=/^\/cover\/(\d+)\.png$/.exec(req.url);if(!m){res.writeHead(404);return res.end();}res.writeHead(200,{'content-type':'image/png'});res.end(fixture.png(+m[1]));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const recipe={urls:[base+'/source'],instructions:'Read the fixture',shape:'data'},runtime={status:'idle',hasValue:true,checkedAt:Date.now(),updatedAt:Date.now()},backed=(type,title,data,grid)=>({type,title,data,grid,recipe,schedule:0,runtime});
 try{
  store.configure({paused:true,notifications:false});if(wr.dockOpen)await S('epoch.chat.toggle()');d=store.create('Mixed widgets');
  for(const w of [
   backed('stat','Reading',{value:1284,label:'Pages this month',previous:1100},{x:0,y:0,w:3,h:1}),
   backed('chart','Focus hours',{style:'bar',values:[3,5,4,7,6,8,5],labels:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],unit:'Hours',xLabel:'Day'},{x:3,y:0,w:5,h:1}),
   {type:'clock',title:'Studios',source:{kind:'live',data:'clock'},data:{zones:['Europe/Lisbon','America/New_York']},grid:{x:8,y:0,w:4,h:1}},
   backed('table','Upcoming game releases',{columns:games.columns,rows:games.rows},{x:0,y:1,w:7,h:1}),
   backed('list','Good things to read',{items:[{title:'Making room for the things that matter',meta:'Design · 8 min'},{title:'A quieter kind of internet',meta:'Technology · 6 min'},{title:'Notes from a northern coast',meta:'Travel · 12 min'}]},{x:7,y:1,w:5,h:1}),
   backed('carousel','New releases',{items:fixture.items(base).slice(0,5)},{x:0,y:2,w:6,h:1}),
   {type:'note',title:'This week',source:{kind:'owner'},data:{text:'**Ship the street.** Start page, transition, weather.\n\n- Review frames\n- Send the draft'},grid:{x:6,y:2,w:3,h:1}},
   {type:'checklist',title:'Today',source:{kind:'owner'},data:{items:[{text:'Book the venue',done:true},{text:'Draft the agenda',done:false},{text:'Send invites',done:false}]},grid:{x:9,y:2,w:3,h:1}}
  ])store.add(d.id,w);
  tab=D.open(profile,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(profile);wc=tabs.wcOf(tab);const B=js=>wc.executeJavaScript(js);await until('design dashboard',()=>B("typeof load==='function'"));await fit(wc,tabs.viewOf(tab).getBounds());
  const ready=async mode=>{await until('design '+mode,()=>B(`document.documentElement.dataset.epochTheme==='dot-${mode}'&&document.querySelectorAll('#widgetGrid>.widget-card').length===8`));await B("document.querySelectorAll('.carousel-cover img').forEach(i=>i.loading='eager');true");await until('design covers',()=>B("[...document.querySelectorAll('.carousel-cover img')].every(i=>i.complete&&i.naturalWidth>0)"));await sleep(settle);};
  for(const preset of require('../widget-templates').DESIGNS)for(const mode of ['dark','light']){
   const dash=store.get(d.id),style={...dash.style};if(preset==='plain')delete style.preset;else style.preset=preset;store.save(d.id,{...dash,style},store.state.revision);
   plugins.configure({theme:'dot-'+mode});await B('load()');await until('design '+preset,()=>B(`document.getElementById('dashboard').dataset.preset===${JSON.stringify(preset)}`));await ready(mode);await B("scrollTo(0,0);document.documentElement.style.zoom='0.72';true");await sleep(settle);await shoot(p+'w28-design-'+preset+'-'+mode);await B("document.documentElement.style.zoom='';true");
  }
  plugins.configure({theme:'dot-dark'});await B('load()');await ready('dark');await B(`document.getElementById('spaceMenu').click();true`);await until('design menu',()=>B(`!document.getElementById('spaceOptions').hidden&&document.querySelector('.space-designs [aria-checked=true]')?.dataset.design==='poster'`));await sleep(settle);await shoot(p+'w28-design-menu-dark');await B(`document.getElementById('spaceMenu').click();true`);
  const dash=store.get(d.id);store.save(d.id,{...dash,style:{}},store.state.revision);
  for(const mode of ['dark','light']){plugins.configure({theme:'dot-'+mode});await B('load()');await ready(mode);await B(`document.getElementById('layoutEdit').click();document.getElementById('layoutAdd').click();true`);await until('gallery previews',()=>B(`document.getElementById('layoutGallery').open&&document.querySelectorAll('#layoutGalleryItems .gallery-preview').length>10`));await sleep(settle);await shoot(p+'w28-gallery-'+mode);await B(`document.getElementById('layoutGallery').close();document.getElementById('layoutCancel').click();true`);await until('gallery closed',()=>B(`!document.body.classList.contains('layout-editing')`));}
 }finally{
  if(wc&&!wc.isDestroyed())await unfit(wc).catch(()=>{});if(d&&store.get(d.id))store.remove(d.id,store.state.revision);wr.dashboardId=oldDashboard;store.configure(oldPrefs);plugins.configure({theme});if(tab&&tabs.has(tab))tabs.close(tab);if(tabs.has(previous))tabs.activate(previous);if(wasDock&&!wr.dockOpen)await S('epoch.chat.open()');server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
};
