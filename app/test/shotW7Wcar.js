// Four carousel scenes. Synthetic cover PNGs are served from loopback; no public site is fetched.
'use strict';
const http=require('node:http'),fixture=require('./w7-car-fixture');
module.exports=async({p,profile,tabs,S,loaded,until,fit,unfit,shoot,sleep,settle})=>{
 const D=require('../dashboards'),store=D.of(profile),plugins=require('../plugins').of(profile),theme=plugins.data.theme,wr=require('../profiles').windowOf(profile),previous=tabs.activeId(),oldDashboard=wr.dashboardId,oldPrefs=store.state.prefs,wasDock=wr.dockOpen;
 let d,tab,wc;const server=http.createServer((req,res)=>{const m=/^\/cover\/(\d+)\.png$/.exec(req.url);if(!m){res.writeHead(404);return res.end();}res.writeHead(200,{'content-type':'image/png'});res.end(fixture.png(+m[1]));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 try{
  store.configure({paused:true});if(wr.dockOpen)await S('epoch.chat.toggle()');d=store.create('Release calendar');const data={items:fixture.items(base)};
  const w=store.add(d.id,{type:'carousel',title:'Upcoming game releases',data,recipe:{urls:[base+'/releases'],instructions:'Read releases',shape:require('../recipe-carousel').SHAPE},schedule:0,runtime:{status:'idle',hasValue:true,checkedAt:Date.now(),updatedAt:Date.now()},grid:{x:0,y:0,w:12,h:1}});
  tab=D.open(profile,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(profile);wc=tabs.wcOf(tab);await until('carousel dashboard',()=>wc.executeJavaScript("typeof load==='function'"));await fit(wc,tabs.viewOf(tab).getBounds());
  const draw=async name=>{await wc.executeJavaScript('load()');await until('carousel cards',()=>wc.executeJavaScript("document.querySelectorAll('.carousel-card').length>0&&[...document.querySelectorAll('.carousel-cover img')].slice(0,3).every(i=>i.complete&&i.naturalWidth>0)"));await sleep(settle);await shoot(p+name);};
  for(const mode of ['dark','light']){plugins.configure({theme:'dot-'+mode});await draw('w7-wcar-release-'+mode);}
  plugins.configure({theme:'dot-dark'});const now=new Date(),monday=new Date(now.getFullYear(),now.getMonth(),now.getDate()-(now.getDay()+6)%7),date=days=>{const d=new Date(monday);d.setDate(d.getDate()+days);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
  store.update(w.id,x=>{x.data={...data,groupByDate:true,items:data.items.map((item,i)=>({...item,date:date(i<3?i:i<6?7+i:30+i)}))};});await draw('w7-wcar-grouped-dark');
  store.update(w.id,x=>{x.title='Reading list';x.data={aspect:'16:9',items:[{title:'A walk through the city',subtitle:'Architecture',date:date(0),tags:['Design'],url:base+'/article/1'},{title:'The quiet web',subtitle:'Small places on the internet',date:date(2),tags:['Technology'],image:base+'/cover/1.png',url:base+'/article/2'},{title:'Notes from a northern coast',subtitle:'Field notes',date:date(3),tags:['Travel'],image:base+'/cover/2.png',url:base+'/article/3'},{title:'Making time for books',date:date(5),tags:['Culture'],url:base+'/article/4'},{title:'An atlas of everyday things',date:date(8),tags:['Design'],image:base+'/cover/3.png',url:base+'/article/5'}]};});await draw('w7-wcar-reading-dark');
 }finally{
  if(wc&&!wc.isDestroyed())await unfit(wc).catch(()=>{});if(d&&store.get(d.id))store.remove(d.id,store.state.revision);wr.dashboardId=oldDashboard;store.configure(oldPrefs);plugins.configure({theme});
  if(tab&&tabs.has(tab))tabs.close(tab);if(tabs.has(previous))tabs.activate(previous);if(wasDock&&!wr.dockOpen)await S('epoch.chat.open()');server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
};
