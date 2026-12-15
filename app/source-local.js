// Local snapshots and owner-only actions. No network, provider credentials, agent or MCP entry points.
'use strict';
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),K=require('./widget-kit'),D=require('./dashboards'),profiles=require('./profiles'),L=require('./local-widget-kit');
const {readJson,writePrivate}=require('./store');
let context;
const privateProfile=P=>{if(!P?.dir||P.incognito)K.bad('Unavailable in incognito');};
function image(value){
 if(typeof value!=='string'||value.length>Math.ceil(2*1024*1024/3)*4+64)K.bad('Use PNG, JPEG or WebP up to 2 MB');const m=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);if(!m)K.bad('Use PNG, JPEG or WebP up to 2 MB');const bytes=Buffer.from(m[2],'base64');if(bytes.length>2*1024*1024||bytes.toString('base64')!==m[2])K.bad('Image is too large');const valid=m[1]==='png'?bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):m[1]==='jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';if(!valid)K.bad('Invalid image');if(process.versions.electron){const decoded=require('electron').nativeImage.createFromBuffer(bytes),size=decoded.getSize();if(decoded.isEmpty()||size.width*size.height>16e6)K.bad('Invalid or oversized image');}return {mime:m[1],bytes};
}
const CAPTURE_BYTES=1024*1024,THUMBNAIL_BYTES=16*1024,THUMBNAIL_BUDGET=128*1024;
function thumbnail(bytes,nativeImage){
 if(!nativeImage)return null;let picture=nativeImage.createFromBuffer(bytes);if(picture.isEmpty())return null;
 const size=picture.getSize(),scale=Math.min(1,320/Math.max(size.width,size.height));picture=picture.resize({width:Math.max(1,Math.round(size.width*scale)),height:Math.max(1,Math.round(size.height*scale))});
 for(let width=320;width>=40;width=Math.floor(width/2)){const data='data:image/jpeg;base64,'+picture.toJPEG(60).toString('base64');if(Buffer.byteLength(data)<=THUMBNAIL_BYTES)return data;picture=picture.resize({width:Math.max(1,Math.floor(picture.getSize().width/2))});}return null;
}
function createCapture(P,{now=()=>Date.now(),nativeImage=process.versions.electron?require('electron').nativeImage:null}={}){
 privateProfile(P);const dir=path.join(P.dir,'captures'),file=path.join(P.dir,'captures.json'),raw=readJson(file,CAPTURE_BYTES);let items=[],deleted=null;
 const id=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v),target=i=>path.join(dir,i.id+'.'+i.mime);
 if(raw?.v===1)for(const x of (Array.isArray(raw.items)?raw.items:[]).slice(0,50))try{if(!id(x.id)||!Number.isFinite(x.at)||!['png','jpeg','webp',undefined].includes(x.mime))continue;items.push({id:x.id,widget:K.str(x.widget,80),at:x.at,text:K.str(x.text||'',12000),...(x.url?{url:K.url(x.url)}:{}),...(x.mime?{mime:x.mime}:{})});}catch{}
 const serialize=next=>{const text=JSON.stringify({v:1,items:next});if(Buffer.byteLength(text,'utf8')>CAPTURE_BYTES)K.bad('Inbox storage is full (1 MB). Delete an item first');return text;};
 const save=()=>writePrivate(file,serialize(items)),thumbs=new Map();
 function readImage(item){if(!item.mime)return null;const f=target(item),st=fs.lstatSync(f);if(fs.lstatSync(dir).isSymbolicLink()||!st.isFile()||st.nlink!==1||st.size>2*1024*1024)K.bad('Capture image unavailable');const data='data:image/'+item.mime+';base64,'+fs.readFileSync(f).toString('base64');return image(data)&&data;}
 const api={list(widget){let remaining=THUMBNAIL_BUDGET;return items.filter(x=>x.widget===widget).map(x=>{let data;try{if(x.mime&&remaining>=THUMBNAIL_BYTES){if(!thumbs.has(x.id)){const original=readImage(x);thumbs.set(x.id,original?thumbnail(Buffer.from(original.split(',')[1],'base64'),nativeImage):null);}const thumb=thumbs.get(x.id);if(thumb&&Buffer.byteLength(thumb)<=remaining){data=thumb;remaining-=Buffer.byteLength(thumb);}}}catch{}return {...x,...(x.url?{domain:new URL(x.url).hostname}:{}),...(data?{image:data}:{})};});},
  open(widget,key){const item=api.get(widget,key);return {...item,...(item.mime?{image:readImage(item)}:{})};},
  add(widget,value){if(!K.plain(value))K.bad('Invalid capture');K.str(widget,80);const text=K.str(value.text||'',12000).trim(),img=value.image?image(value.image):null;let url;try{url=K.url(value.url||text);}catch{if(value.url)K.bad('Use a web link');}if(!text&&!img&&!url)K.bad('Type or drop something');if(items.length>=50)K.bad('Inbox is full (50 items)');const item={id:crypto.randomUUID(),widget,text,at:now(),...(url?{url}:{}),...(img?{mime:img.mime}:{})};serialize([...items,item]);if(img){fs.mkdirSync(dir,{recursive:true,mode:0o700});if(fs.lstatSync(dir).isSymbolicLink())K.bad('Capture folder unavailable');writePrivate(target(item),img.bytes);}items.push(item);try{save();}catch(e){items.pop();if(img)fs.rmSync(target(item),{force:true});throw e;}return item;},
  get(widget,key){const item=items.find(x=>x.widget===widget&&x.id===key);if(!item)K.bad('Capture not found');return item;},
  canUndo:widget=>deleted?.item.widget===widget,undo(widget){if(!api.canUndo(widget))K.bad('Nothing to undo');const {item,image:original}=deleted;if(items.length>=50)K.bad('Inbox is full (50 items)');serialize([...items,item]);if(original){fs.mkdirSync(dir,{recursive:true,mode:0o700});if(fs.lstatSync(dir).isSymbolicLink())K.bad('Capture folder unavailable');writePrivate(target(item),image(original).bytes);}items.push(item);try{save();}catch(e){items.pop();if(original)fs.rmSync(target(item),{force:true});throw e;}deleted=null;},
  remove(widget,key,{undo=false}={}){const item=api.get(widget,key),before=items;let original=null;if(undo&&item.mime)try{original=readImage(item);}catch{}items=items.filter(x=>x!==item);try{save();}catch(e){items=before;throw e;}if(undo)deleted=item.mime&&!original?null:{item:{...item},image:original};thumbs.delete(item.id);if(item.mime)try{if(!fs.lstatSync(dir).isSymbolicLink())fs.rmSync(target(item),{force:true});}catch{}},dispose(){deleted=null;thumbs.clear();}
 };return api;
}
const captures=profiles.scoped(c=>createCapture(c.profile));
const meta=(label,at=Date.now(),staleAfter=60000)=>({label,updatedAt:at,staleAfter});
function budget(now=Date.now(),usage=require('./usage')){const report=usage.report(),spent=report.month.usd,cap=report.caps.browser||0,d=new Date(now),elapsed=Math.max(1,d.getDate()-1+(d.getHours()+d.getMinutes()/60)/24),days=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();return {spent,cap,projected:spent/elapsed*days,features:Object.entries(report.byFeature).map(([k,v])=>[k,v.usd]).sort((a,b)=>b[1]-a[1]).slice(0,3)};}
// Epoch's own counters against each plan's allowance (Settings › Plans & usage): what Epoch spent with that provider this period.
const PLAN_NAMES={anthropic:'Claude',openai:'OpenAI',opencode:'OpenCode Go',commandcode:'Command Code'};
function planRows(usage=require('./usage')){const money=(n,c)=>(c==='EUR'?'€':'$')+Number(n).toFixed(2);return Object.entries(usage.report().plans||{}).map(([id,p])=>[PLAN_NAMES[id]||id[0].toUpperCase()+id.slice(1),money(p.spent,p.currency)+' · '+Math.round(p.used*100)+'%',money(Math.max(0,p.remaining),p.currency),p.reset==='none'?'Never':p.reset[0].toUpperCase()+p.reset.slice(1)]);}
function routineRows(P){const s=require('./routines').of(P).state,settings=require('./settings-store').of(P),enabled=settings.get('backgroundAgent').enabled&&!settings.get('schedules').paused&&!!profiles.windowOf(P);return s.routines.map(r=>{const runs=s.runs.filter(x=>x.routine===r.id),last=runs.at(-1),failed=[...runs].reverse().find(x=>x.status==='failed'),busy=runs.some(x=>['waiting','running','Needs you'].includes(x.status));return {id:r.id,name:r.name,next:r.clocks.map(c=>c.next).filter(Number.isFinite).sort((a,b)=>a-b)[0]||null,last:last?.at||null,result:last?({done:'ok',failed:'failed',waiting:'asked',running:'asked','Needs you':'asked'}[last.status]||'skipped'):'skipped',failed:!!failed,canRun:enabled&&!r.paused&&!busy};});}
function snapshot(P,w){
 const kind=w.source?.data||w.source?.kind,now=Date.now();
 if(!['focus','habit','capture','panels','sites','budget','plans','routines','owner'].includes(kind))return null;
 if(kind==='owner'&&!['habit','capture'].includes(w.type))return null;
 const label={focus:'Focus sessions',habit:'Habits',capture:'Capture inbox',panels:'Side panels',sites:'Time per site',budget:'AI spend',plans:'Plan usage',routines:'Routines'}[w.type==='habit'||w.type==='capture'?w.type:kind];
 if(P.incognito&&kind!=='focus')return {data:K.defaults(w.type),local:{incognito:true},meta:meta(label,now)};
 if(kind==='focus'){const f=require('./focus').of(P);return {data:w.data,local:{session:f.session,log:f.log.slice(-5).reverse(),completed:f.log.filter(x=>x.completed).length},meta:meta(label,now,1000)};}
 if(w.type==='habit'){const days=require('./focus').of(P).completedDays;return {data:{habits:w.data.habits.map(h=>h.autoFocus?{...h,name:'Focus session completed',days:[...new Set([...h.days,...days])].sort().slice(-400)}:h)},meta:meta(label,now)};}
 if(w.type==='capture'){
  const local={items:captures(P).list(w.id),checklists:[],canUndo:captures(P).canUndo(w.id)};let bytes=Buffer.byteLength(JSON.stringify(local));
  // Destination choices are optional; every inbox row, including Open and Delete, always fits first.
  for(const d of D.of(P).state.dashboards)for(const x of d.widgets)if(x.type==='checklist'&&x.source?.kind==='owner'){
   const choice={id:x.id,name:d.name+' · '+x.title},size=Buffer.byteLength(JSON.stringify(choice))+1;
   if(bytes+size<=2*1024*1024-1024){local.checklists.push(choice);bytes+=size;}
  }
  return {data:{},local,meta:meta(label,now)};
 }
 if(kind==='panels'){const W=profiles.windowOf(P),panels=W?require('./sidebar').state(W).panels:[];return {data:{items:panels.map(p=>({title:p.name,meta:p.showUnread===false?'':String(p.unread)}))},local:{panels},meta:meta(label,now)};}
 if(kind==='sites'){const time=require('./site-time');const data=time.of(P).week();return {data:w.type==='table'?{columns:['Site','Time'],rows:data.rows.map(([host,seconds])=>[host,Math.floor(seconds/60)+' min'])}:{style:'bar',values:data.rows.map(([,v])=>Math.round(v/60)),labels:data.rows.map(([h])=>h),unit:'Minutes',xLabel:'Site'},local:{...data,tracking:time.enabled(P)},meta:meta(label,now)};}
 if(kind==='budget'){const data=budget(now);return {data:{value:data.spent,label:data.cap?'Monthly cap · $'+data.cap.toFixed(2):'No cap'},local:data,meta:meta(label,now)};}
 if(kind==='plans'){const rows=planRows();return {data:{columns:['Plan','Used','Left','Resets'],rows},local:{plans:rows.length},meta:meta(label,now)};}
 if(kind==='routines'){const routines=routineRows(P);return {data:w.type==='table'?{columns:['Routine','Next','Last','Result'],rows:routines.map(r=>[r.name,Number.isFinite(r.next)?new Date(r.next).toLocaleString():'On trigger',r.last?new Date(r.last).toLocaleString():'Never',r.result])}:{items:routines.map(r=>({title:r.name,meta:r.result}))},local:{routines},meta:meta(label,now)};}
}
function owner(P,id,{draft=false}={}){if(!P?.dir)K.bad('Open a profile');const s=D.of(P),f=s.find(K.str(id,80));if(!f)K.bad('Widget not found');if(P.incognito&&f.widget.type!=='focus')K.bad('Unavailable in incognito');if(!draft&&s.draftOf(f.dashboard.id))K.bad('Accept or discard the chat changes first');return f.widget;}
async function interact(P,id,action,value){
 const w=owner(P,id,{draft:action==='habit-toggle'}),s=D.of(P);if(action==='alert'){s.update(id,x=>{if(value===null)delete x.alert;else {if(!['stat','watch','chart','packages'].includes(x.type))K.bad('Choose a value widget');if(x.watch)K.bad('Use the watch alert control');x.alert=require('./widget-alerts').rule(value);if(x.type==='packages'&&!['change','contains'].includes(x.alert.kind))K.bad('Choose Changes or Contains for package status');const current=x.type==='packages'?require('./source-accounts').snapshot(P,x,{readOnly:true}):snapshot(P,x),v=require('./widget-alerts').value(current?{...x,...current}:x);if(v!==undefined)x.alert.previous=String(v);}});}
 else if(w.type==='focus'&&action==='focus-start'){const opts=require('./focus').options(value);require('./focus').of(P).start(opts);s.update(id,x=>x.data=opts);}
 else if(w.type==='focus'&&action==='focus-end')require('./focus').of(P).end();
 else if(w.type==='habit'&&action==='habit-toggle')s.interact(id,'habit-toggle',value);
 else if(w.type==='capture'&&action==='capture-add')captures(P).add(id,value);
 else if(w.type==='capture'&&action==='capture-delete')captures(P).remove(id,K.str(value?.id,80),{undo:true});
 else if(w.type==='capture'&&action==='capture-undo')captures(P).undo(id);
 else if(w.type==='capture'&&action==='capture-open'){const item=captures(P).open(id,K.str(value?.id,80));if(item.url)require('./tabs').of(P).create({url:K.url(item.url)});return {ok:true,item};}
 else if(w.type==='capture'&&action==='capture-move'){const item=captures(P).get(id,K.str(value?.id,80)),to=owner(P,K.str(value?.to,80));if(to.type!=='checklist'||to.source?.kind!=='owner')K.bad('Choose a to-do widget');const text=item.text?item.text+(item.url&&!item.text.includes(item.url)?'\n'+item.url:''):item.url||'Image capture',chunks=text.match(/[\s\S]{1,500}/g);if(to.data.items.length+chunks.length>100)K.bad('To-do is full');s.update(to.id,x=>{x.data.items.push(...chunks.map(text=>({text,done:false})));});captures(P).remove(id,item.id);}
 else if(w.source?.data==='panels'&&action==='panel-open'){const W=profiles.windowOf(P);if(!W||!require('./sidebar').state(W).panels.some(p=>p.id===value?.id))K.bad('Panel not found');require('./sidebar').open(W,value.id);context?.layoutWindow(W);}
 else if(w.source?.data==='routines'&&['routine-run','routine-retry'].includes(action)){const row=routineRows(P).find(x=>x.id===value?.id);if(!row?.canRun||action==='routine-retry'&&!row.failed)K.bad('Routine cannot run now');return require('./routines').run(P,row.id,{scheduled:true});}
 else K.bad('Invalid widget action');
 context?.forProfile(P).sendToAll('dashboard','dashboards:update',{});return {ok:true};
}
function inbox(P){privateProfile(P);for(const d of D.of(P).state.dashboards)if(!D.of(P).draftOf(d.id)){const w=d.widgets.find(w=>w.type==='capture'&&w.source?.kind==='owner');if(w)return w;}K.bad('Add a capture inbox to a dashboard');}
function capturePage(P,tabId,value){privateProfile(P);const m=require('./tabs').of(P),wc=m?.wcOf(tabId);if(!wc||!/^https?:/.test(wc.getURL()))K.bad('Open a web page first');const w=inbox(P);captures(P).add(w.id,value||{text:wc.getTitle(),url:K.url(wc.getURL())});context?.forProfile(P).sendToAll('dashboard','dashboards:update',{});return {ok:true};}
async function loadedImage(wc,src){
 if(typeof src==='string'&&src.startsWith('data:')){image(src);return src;}
 K.str(src,2048);
 const result=await wc.executeJavaScriptInIsolatedWorld(1001,[{code:'('+function(src){
  const img=[...document.images].find(i=>i.currentSrc===src||i.src===src);if(!img||!img.complete||img.naturalWidth*img.naturalHeight>16e6)return null;
  const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
  try{canvas.getContext('2d').drawImage(img,0,0);const data=canvas.toDataURL('image/png');if(data.length<2800000)return {image:data};}catch{}
  const r=img.getBoundingClientRect(),x=Math.max(0,Math.ceil(r.left)),y=Math.max(0,Math.ceil(r.top));return {rect:{x,y,width:Math.floor(Math.min(innerWidth,r.right))-x,height:Math.floor(Math.min(innerHeight,r.bottom))-y}};
 }+')('+JSON.stringify(src)+')'}]);
 if(result?.image){image(result.image);return result.image;}
 const r=result?.rect;if(!r||Object.values(r).some(n=>!Number.isSafeInteger(n))||r.x<0||r.y<0||r.width<1||r.height<1||r.width*r.height>16e6)K.bad('Image is not visible');
 // Chromium can capture loaded cross-origin pixels without a network fetch or changing the clipboard.
 let picture=await wc.capturePage(r),bytes=picture.toPNG();while(bytes.length>2*1024*1024&&picture.getSize().width>64){picture=picture.resize({width:Math.floor(picture.getSize().width*.7)});bytes=picture.toPNG();}
 const data='data:image/png;base64,'+bytes.toString('base64');image(data);return data;
}
function menuItems(tabId,p,P){
 if(P?.incognito||!p.selectionText&&!p.linkURL&&!(p.mediaType==='image'&&p.srcURL))return [];const m=require('./tabs').of(P),wc=m?.wcOf(tabId),pageUrl=wc?.getURL();if(!wc||!/^https?:/.test(pageUrl))return [];
 const same=()=>m.wcOf(tabId)===wc&&!wc.isDestroyed()&&wc.getURL()===pageUrl;
 return [{label:'Capture to inbox',click:async()=>{try{
  if(!same())return;let value=p.selectionText?{text:p.selectionText.slice(0,12000)}:p.linkURL?{text:p.linkURL,url:p.linkURL}:null;
  if(p.mediaType==='image'&&p.srcURL)value={text:'Image from '+new URL(pageUrl).hostname,image:await loadedImage(wc,p.srcURL)};
  if(same())capturePage(P,tabId,value);
 }catch{context?.forProfile(P).notify({title:'Epoch · Capture',body:'Could not capture · Add an inbox or drop the image into it'});}}}];
}
function register(c){context=c;for(const kind of ['focus','owner','epoch'])D.registerSource(kind,{snapshot});require('./widget-alerts').register(c);
 c.handle('local-widget:interact',({id,action,value},{profile:P})=>interact(P,id,K.str(action,40),value),['dashboard']);
 c.handle('capture:page',(_,{profile:P,W})=>capturePage(P,W.tabs.activeId()),['shell']);
 if(c.app){const timer=setInterval(()=>{for(const P of profiles.list())if(profiles.isUnlocked(P)&&profiles.windowOf(P)&&!P.incognito){const s=D.of(P);for(const d of s.state.dashboards)if(!s.draftOf(d.id))for(const w of d.widgets){if(w.source?.data==='sites')require('./site-time').activate(P);if(w.alert)D.refresh(P,w.id).catch(()=>{});}}},30000);timer.unref();c.app.on('before-quit',()=>clearInterval(timer));}
}
module.exports={planRows,thumbnail,CAPTURE_BYTES,THUMBNAIL_BUDGET,THUMBNAIL_BYTES,loadedImage,register,snapshot,interact,createCapture,captures,image,budget,routineRows,capturePage,menuItems,inbox};
