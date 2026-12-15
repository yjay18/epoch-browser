// Six design scenes, with synthetic loopback covers and no model or source refresh.
'use strict';
const http=require('node:http'),fixture=require('./w7-car-fixture');
module.exports=async({p,profile,tabs,S,loaded,until,fit,unfit,shoot,sleep,settle})=>{
 const D=require('../dashboards'),store=D.of(profile),plugins=require('../plugins').of(profile),theme=plugins.data.theme,wr=require('../profiles').windowOf(profile),previous=tabs.activeId(),oldDashboard=wr.dashboardId,oldPrefs=store.state.prefs,wasDock=wr.dockOpen;
 let d,tab,wc;const server=http.createServer((req,res)=>{const m=/^\/cover\/(\d+)\.png$/.exec(req.url);if(!m){res.writeHead(404);return res.end();}res.writeHead(200,{'content-type':'image/png'});res.end(fixture.png(+m[1]));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const recipe={urls:[base+'/source'],instructions:'Read the fixture',shape:'data'},runtime={status:'idle',hasValue:true,checkedAt:Date.now(),updatedAt:Date.now()},backed=(type,title,data,grid={x:0,y:0,w:12,h:1})=>({id:'w8-widget-fixture',type,title,data,grid,recipe,schedule:0,runtime});
 try{
  store.configure({paused:true,notifications:false});if(wr.dockOpen)await S('epoch.chat.toggle()');d=store.create('Widget templates');
  const items=fixture.items(base).slice(0,8).map((x,i)=>{const row={...x};if(i===1)delete row.image;return row;}),first=store.add(d.id,backed('carousel','Upcoming game releases',{items}));
  tab=D.open(profile,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(profile);wc=tabs.wcOf(tab);const B=js=>wc.executeJavaScript(js);await until('widget designs mounted',()=>B("typeof load==='function'"));await fit(wc,tabs.viewOf(tab).getBounds());
  const draw=async(name,mode)=>{plugins.configure({theme:'dot-'+mode});await B('load()');await until('widget design '+name,()=>B(`document.documentElement.dataset.epochTheme==='dot-${mode}'&&!!document.querySelector('.widget-body')`));await B("document.querySelectorAll('.carousel-cover img').forEach(i=>i.loading='eager');true");await until('widget design images',()=>B("[...document.querySelectorAll('.carousel-cover img')].every(i=>i.complete&&i.naturalWidth>0)"));await sleep(settle);await shoot(p+name);};
  const replace=widgets=>{store.save(d.id,{...store.get(d.id),design:undefined,style:undefined,widgets},store.state.revision);};
  await draw('w8-widgets-poster-dark','dark');
  replace([{...store.find(first.id).widget,design:{template:'Shelf'},data:{items:items.slice(0,5)}}]);await draw('w8-widgets-shelf-light','light');
  const table=require('./w7-wview-fixture');replace([backed('table','Upcoming game releases',{columns:table.columns.slice(0,3),rows:table.rows.map(r=>r.slice(0,3))})]);await draw('w8-widgets-clean-dark','dark');
  replace([backed('stat','Reading',{value:1284,label:'Pages this month',previous:1100},{x:0,y:0,w:6,h:1}),{id:'w8-clock-fixture',type:'clock',title:'Lisbon',source:{kind:'live',data:'clock'},data:{zones:['Europe/Lisbon']},grid:{x:6,y:0,w:6,h:1}}]);await draw('w8-widgets-stat-clock-dark','dark');
  replace([backed('list','Good things to read',{items:[{title:'Making room for the things that matter',meta:'Design · 8 min'},{title:'A quieter kind of internet',meta:'Technology · 6 min'},{title:'Notes from a northern coast',meta:'Travel · 12 min'},{title:'An atlas of everyday things',meta:'Culture · 5 min'}]})]);await draw('w8-widgets-headlines-light','light');
  replace([backed('stat','Room to make',{value:'08',label:'Projects this month'})]);const w=store.get(d.id).widgets[0];await require('../widget-design').call(profile,{dashboardId:d.id,ownerMessage:'Design a bold quiet widget with one orange accent'},'set_widget_design',{widget:w.id,revision:store.state.revision,template:'Big number',look:{accent:'#ff6a2b',chrome:'flat'},css:':scope{background:linear-gradient(135deg,#241d17,#151516);padding:32px;border-radius:24px}.widget-number{font-size:96px;color:#ff6a2b;letter-spacing:4px}.widget-heading h2{font-size:20px}.widget-meta{font-size:13px}'});store.ready();store.accept(d.id);await draw('w8-widgets-model-design-dark','dark');
 }finally{
  if(wc&&!wc.isDestroyed())await unfit(wc).catch(()=>{});if(d&&store.draftOf(d.id))store.discard(d.id);if(d&&store.get(d.id))store.remove(d.id,store.state.revision);wr.dashboardId=oldDashboard;store.configure(oldPrefs);plugins.configure({theme});if(tab&&tabs.has(tab))tabs.close(tab);if(tabs.has(previous))tabs.activate(previous);if(wasDock&&!wr.dockOpen)await S('epoch.chat.open()');server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
};
