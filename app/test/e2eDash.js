// Dashboard renderer/report/capture contract. Throwaway profile, localhost images and no model calls.
'use strict';
module.exports=async ({check,until,tabs,loaded,W,P0,mainExports})=>{
 const D=require('../dashboards'),K=require('../widget-kit'),profiles=require('../profiles'),skills=require('../skills'),chat=require('../chat-store'),{nativeImage,webContents}=require('electron');
 const s=D.of(P0),baseline=s.state,win=mainExports.windowOf(P0),selected=win.dashboardId,previous=tabs.activeId();let tab,extraWindow;
 const pixel=nativeImage.createFromBitmap(Buffer.from([255,255,255,255]),{width:1,height:1}).toPNG();
 let requests=0;const server=require('node:http').createServer((_req,res)=>{requests++;setTimeout(()=>{res.writeHead(200,{'content-type':'image/png','cache-control':'no-store'});res.end(pixel);},100);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const imageURL='http://127.0.0.1:'+server.address().port+'/image.png';
 try{
  const d=s.create('Dashboard round one');
  for(const [i,zones]of [[],['Lisbon'],['Unknown city']].entries())s.add(d.id,{type:'clock',title:['Local clock','Lisbon clock','Fallback clock'][i],data:{zones},source:{kind:'live',data:'clock'},grid:{x:i*4,y:0,w:4,h:1}});
  const countdown=s.add(d.id,{type:'time-until',title:'Work ends',data:{from:'09:00',until:'17:30'},source:{kind:'live',data:'time-until'},grid:{x:0,y:3,w:6,h:1}});
  const empty=s.add(d.id,{type:'note',data:{text:''},source:{kind:'owner'},grid:{x:6,y:3,w:6,h:1}});
  const photo=s.add(d.id,{type:'image',title:'Decoded photo',data:{url:imageURL,alt:'Photo'},recipe:{urls:[imageURL],instructions:'Read image',shape:'{url:string}'},schedule:0,runtime:{hasValue:true}});
  const opened=D.open(P0,d.id);tab=opened.tabId;await loaded(tab);require('../plugin-host').endTransition(P0);
  const B=js=>W(tab).executeJavaScript(js), shell=js=>win.shellView.webContents.executeJavaScript(js,true);
  check('dash header keeps chat beside direct layout controls',await B(`!!document.getElementById('changeChat')&&!!document.getElementById('layoutEdit')&&!!document.getElementById('layoutUndo')&&!document.getElementById('dashSwitcher')`));
  check('dash local and city clocks render rather than blank',!!await until(()=>B(`document.querySelectorAll('.widget-clock-row .widget-time').length===3&&[...document.querySelectorAll('.widget-clock-row .widget-time')].every(n=>/\\d/.test(n.textContent))`)));
  check('dash fallback is visible and Lisbon is resolved',await B(`document.querySelectorAll('.widget-clock-row .widget-meta')[1].textContent==='Lisbon'&&document.querySelectorAll('.widget-clock-row').length===3&&document.querySelectorAll('.widget-card')[2].textContent.includes('Local time')`));
  const expected=K.timeUntil(countdown.data).text;
  check('dash time until and progress render from local clock',await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent===${JSON.stringify(expected)}&&!!document.querySelector('progress[aria-label="Work day progress"]')`));
  check('dash breadcrumb displays its title',await B(`document.getElementById('dashSlug').textContent==='Dashboard round one'`));
  check('dash aligned cards size to content',await B(`(()=>{const cards=[...document.querySelectorAll('.widget-card')],r=cards.slice(0,3).map(n=>n.getBoundingClientRect());return r.every(n=>n.top===r[0].top&&n.bottom===r[0].bottom)&&r[0].height<250;})()`));
  await B(`document.querySelector('[data-type="note"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:200,clientY:200}));document.querySelector('#widgetMenu button').click();true`);
  check('dash right-click opens direct title/data/look fields',await B(`document.getElementById('widgetDialog').open&&!!document.querySelector('[aria-label="Title"]')&&!!document.querySelector('[aria-label="Text"]')&&!!document.querySelector('[aria-label="Font"]')`));
  await B(`document.querySelector('[aria-label="Title"]').value='Owner note';document.querySelector('[aria-label="Text"]').value='**Sprint notes**\\n<img src=x onerror=bad()>';document.getElementById('widgetForm').requestSubmit();true`);
  check('dash direct fields save immediately without a draft',!!await until(()=>s.find(empty.id).widget.title==='Owner note'&&!s.draftOf(d.id)));
  check('dash owner note renders Markdown with literal HTML',!!await until(()=>B(`!!document.querySelector('[data-type="note"] strong')&&!document.querySelector('[data-type="note"] img')&&document.querySelector('[data-type="note"] .widget-markdown').textContent.includes('<img')`)));
  await B(`document.querySelector('[data-type="note"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:200,clientY:200}));document.querySelectorAll('#widgetMenu button')[1].click();document.querySelector('[aria-label="Column (1–12)"]').value='5';document.getElementById('widgetForm').requestSubmit();true`);
  check('dash Move persists through its direct form',!!await until(async()=>s.find(empty.id).widget.grid.x===4&&await B(`!document.getElementById('widgetDialog').open`)));
  await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent='stale';window.dispatchEvent(new Event('focus'));true`);
  check('dash focus refreshes a stale clock',!!await until(()=>B(`document.querySelector('[data-type="time-until"] .widget-time').textContent!=='stale'`)));
  // test windows stay hidden, so the page is told it is visible again the way a shown window would tell it
  await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent='stale';Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;true`);
  check('dash visibility refreshes a stale clock',!!await until(()=>B(`document.querySelector('[data-type="time-until"] .widget-time').textContent!=='stale'`)));
  await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent='stale';true`);
  require('electron').powerMonitor.emit('resume');
  check('dash native resume refreshes the dashboard clock',!!await until(()=>B(`document.querySelector('[data-type="time-until"] .widget-time').textContent!=='stale'`)));
  const text=await D.inspect(P0,d.id,{model:'fixture-text'});
  check('dash report describes the actual rendered widgets',text.report?.widgets.length===6&&text.report.widgets.every(w=>['showing','empty','no source','error'].includes(w.state)&&typeof w.id==='string'&&typeof w.kind==='string'&&typeof w.title==='string'&&w.text.length<=200)&&text.report.widgets.find(w=>w.id===empty.id).state==='showing',text);
  check('dash inspection waits for image decoding',text.report?.widgets.find(w=>w.id===photo.id)?.state==='showing'&&await B(`document.querySelector('[data-id="${photo.id}"] img').naturalWidth>0`),text);
  check('dash text-only model gets no image',!text.images,text);
  // A hidden test window paints nothing, so the picture comes from the offscreen renderer (the dashboard is not on screen).
  const away=tabs.create({url:'about:blank'});await loaded(away);
  const picture=await D.inspect(P0,d.id,{model:'gpt-5-fixture-vision'}),image=picture.images?.[0];
  tabs.close(away);tabs.activate(tab);
  check('dash vision model gets a bounded dashboard picture',!!image&&Buffer.from(image.data,'base64').length<=400*1024&&nativeImage.createFromBuffer(Buffer.from(image.data,'base64')).getSize().width<=1280,picture.note);
  const retina=nativeImage.createFromBitmap(Buffer.alloc(2400*1200*4,255),{width:2400,height:1200,scaleFactor:2}),normalized=D.picture(retina);
  check('dash Retina pixels are bounded after encoding',!!normalized&&nativeImage.createFromBuffer(Buffer.from(normalized.data,'base64')).getSize().width<=1280);
  if(image){const content=chat.toolContent(picture,'gpt-5-fixture-vision');check('dash picture is an image block beside the tool report',content[0].type==='text'&&content[1].type==='image'&&content[1].source.media_type===image.mime);}
  const clock=s.get(d.id).widgets.find(w=>w.type==='clock'),clockBefore=structuredClone(clock),untilBefore=structuredClone(s.find(countdown.id).widget);
  s.ownerEdit(clock.id,{data:{zones:['Europe/Lisbon','America/New_York','Asia/Kolkata','Asia/Tokyo','Australia/Sydney','America/Los_Angeles','Europe/Paris','Pacific/Auckland']},style:{font:'dot',size:'huge'}},s.state.revision);
  s.ownerEdit(countdown.id,{data:{label:'Time until the afternoon design review and final export'},style:{font:'dot',size:'huge'}},s.state.revision);
  await B(`load()`);
  check('dash Clock and Time until never clip at huge size',!!await until(()=>B(`document.querySelectorAll('.widget-card[data-id="${clock.id}"] .widget-clock-row').length===8&&[...document.querySelectorAll('[data-type="clock"] .widget-content,[data-type="time-until"] .widget-content,.widget-time')].every(n=>n.scrollWidth<=n.clientWidth+1&&n.scrollHeight<=n.clientHeight+1)`)));
  s.update(clock.id,w=>Object.assign(w,clockBefore,{style:clockBefore.style}));s.update(countdown.id,w=>Object.assign(w,untilBefore,{style:untilBefore.style}));await B(`load()`);
  const ss=skills.session(P0,{goal:'lisbon'});Object.assign(ss.state,{ownerMessage:'lisbon',dashboardId:d.id,model:'fixture-text'});await ss.call('use_skill',{name:'dashboards'});
  const before=JSON.stringify(s.get(d.id)),disk=()=>JSON.parse(require('node:fs').readFileSync(require('node:path').join(P0.dir,'dashboards.json'),'utf8')).dashboards.find(x=>x.id===d.id);
  const result=await ss.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:d.id,revision:s.state.revision,patch:{widgetId:countdown.id,title:'Lisbon finish'}}});
  check('dash a plain follow-up edits and returns rendered state',result.report?.widgets.some(w=>w.id===countdown.id&&w.title==='Lisbon finish'),result);
  // 44: the edit shows at once as a draft; nothing is saved, and the bar appears when the turn ends.
  check('dash a chat edit is an unsaved draft with no bar mid-turn',!!result.draft&&!!s.draftOf(d.id)&&disk().widgets.find(w=>w.id===countdown.id).title==='Work ends'&&await B(`document.getElementById('draftBar').hidden`));
  await ss.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:d.id,revision:s.state.revision,patch:{style:{font:'dot',accent:'#6dff8b',radius:0}}}});
  await ss.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:d.id,revision:s.state.revision,patch:{widgetId:countdown.id,grid:{x:6,y:0,w:6}}}});
  const pendingUndo=await shell(`run('/undo dashboard')`);check('dash Undo command refuses a pending draft',!pendingUndo.ok&&/accept or discard/i.test(pendingUndo.message));
  s.ready();
  check('dash the turn end shows one Accept / Discard bar',!!await until(()=>B(`!document.getElementById('draftBar').hidden&&document.querySelectorAll('#draftBar button').length===2`)));
  check('dash big clock uses bundled Doto without a dot mask',!!await until(()=>B(`(()=>{const n=document.querySelector('.widget-card[data-font="dot"] .widget-time-value');if(!n)return false;const st=getComputedStyle(n);return st.maskImage==='none'&&/Doto/.test(st.fontFamily)&&st.fontWeight==='700'&&getComputedStyle(n.closest('.widget-card')).borderRadius==='0px';})()`)));
  check('dash body and timestamps use Geist without dot masks',await B(`(()=>{const n=document.querySelector('.widget-meta'),st=getComputedStyle(n);return st.maskImage==='none'&&/Geist/.test(st.fontFamily)&&!/Doto/.test(st.fontFamily); /* templates set meta in Geist Mono (§109); never dot masks or Doto */})()`));
  check('dash draft explains changed outlines',await B(`document.getElementById('draftText').textContent.includes('Green outlines')&&!!document.querySelector('[data-changed="true"]')`));
  check('dash placement keeps the asked column and span',!!await until(()=>B(`(()=>{const c=document.querySelector('[data-id="${countdown.id}"]');return c&&c.style.gridColumn.startsWith('7')&&c.style.gridColumn.includes('span 6');})()`)));
  await B(`document.getElementById('discard').click();true`);
  check('dash Discard restores the dashboard exactly',!!await until(()=>!s.draftOf(d.id))&&JSON.stringify(s.get(d.id))===before&&!!await until(()=>B(`document.getElementById('draftBar').hidden&&!document.querySelector('.widget-card[data-font]')`)));
  await ss.call('skill_call',{skill:'dashboards',action:'edit_dashboard',input:{id:d.id,revision:s.state.revision,patch:{widgetId:countdown.id,title:'Lisbon finish'}}});s.ready();
  await until(()=>B(`!document.getElementById('draftBar').hidden`));await B(`document.getElementById('accept').click();true`);
  check('dash Accept saves the draft',!!await until(()=>!s.draftOf(d.id))&&disk().widgets.find(w=>w.id===countdown.id).title==='Lisbon finish');
  const undone=await shell(`run('/undo dashboard')`);check('dash Undo command after Accept restores the chat title',undone.ok&&s.find(countdown.id).widget.title==='Work ends'&&!!await until(()=>B(`document.querySelector('[data-id="${countdown.id}"] h2').textContent==='Work ends'`)));
  // Resume reaches both windows even when the second one is current.
  const openedWindow=mainExports.newWindow(P0,m=>m.create({url:'about:blank'}));check('dash second window opens',openedWindow.ok,openedWindow);
  extraWindow=mainExports.windowsOf(P0).find(X=>X!==win);
  if(!extraWindow)throw Error('Second dashboard window missing');await extraWindow.shellReady;
  await extraWindow.shellView.webContents.executeJavaScript('epoch.dashboards.open('+JSON.stringify(d.id)+')',true);
  const second=extraWindow.tabs.wcOf(extraWindow.tabs.activeId());
  if(!await until(()=>second.executeJavaScript(`!!document.querySelector('[data-type="time-until"] .widget-time')`)))throw Error('Second dashboard did not render');
  const stale=`document.querySelector('[data-type="time-until"] .widget-time').textContent='stale';true`;await B(stale);await second.executeJavaScript(stale);
  require('electron').powerMonitor.emit('resume');
  check('dash resume refreshes every window of the profile',!!await until(async()=>await B(`document.querySelector('[data-type="time-until"] .widget-time').textContent!=='stale'`)&&await second.executeJavaScript(`document.querySelector('[data-type="time-until"] .widget-time').textContent!=='stale'`)));
  const closed=new Promise(resolve=>extraWindow.win.once('closed',resolve));extraWindow.win.close();await closed;extraWindow=null;await win.shellView.webContents.executeJavaScript('epoch.tabs.all()',true);
  // Offscreen inspection must keep the owner on the other tab and render only dashboard data.
  const other=tabs.create({url:'about:blank'});await loaded(other);const at=tabs.activeId();
  const requestCount=requests,countPages=()=>webContents.getAllWebContents().filter(w=>w.getURL().includes('/pages/dashboard.html')).length,live=countPages();
  const hidden=await D.inspect(P0,d.id,{model:'gpt-5-fixture-vision'});
  check('dash hidden dashboard reports offscreen without switching tabs',tabs.activeId()===at&&hidden.report?.widgets.length===6,hidden);
  check('dash hidden dashboard captures or explains why it could not',!!hidden.images?.length||hidden.note==='Dashboard picture unavailable',hidden.note);
  await D.inspect(P0,d.id,{model:'fixture-text'});
  check('dash offscreen inspections deny remote images and dispose their pages',requests===requestCount&&hidden.report?.widgets.find(w=>w.id===photo.id)?.state==='error'&&!!await until(()=>countPages()===live),{requests,requestCount,hidden,pages:countPages(),live});
  tabs.close(other);
 }finally{
  if(extraWindow){const closed=new Promise(resolve=>extraWindow.win.once('closed',resolve));extraWindow.win.close();await closed;}
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  require('../store').writePrivate(require('node:path').join(P0.dir,'dashboards.json'),JSON.stringify(baseline));D.of.drop(P0.id);
  win.dashboardId=selected;const restored=D.of(P0).get(selected);if(restored)win.dashboardName=restored.slug;
  // A themed Home shows the dashboard in the fixed Home item itself: send it back to the start page, as the space name does.
  if(tab!=null&&tab===tabs.homeTab()){const r=D.home(P0,{startPage:true});await tabs.navigationOf(r.tabId);await loaded(r.tabId);}else if(tab)tabs.close(tab);
  if(tabs.wcOf(previous))tabs.activate(previous);D.syncBackground(P0);
  check('dash leaves the fixed Home on its start page',!!tabs.list().tabs.find(t=>t.id===tabs.homeTab())?.isHome);
 }
};
