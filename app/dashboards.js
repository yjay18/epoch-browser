// Profile-owned, versioned dashboard definitions. Page/watch/model data is validated before persistence.
'use strict';
const path=require('node:path'),crypto=require('node:crypto'),K=require('./widget-kit'),{readJson,writePrivate}=require('./store'),profiles=require('./profiles');
const L=require('./dashboard-layout'),G=require('./dashboard-gallery'),sourceRegistry=new Map(),refreshTimes=new WeakMap();
function registerSource(kind,handler){if(typeof kind!=='string'||!kind||!K.plain(handler)||typeof handler.snapshot!=='function')K.bad('invalid source handler');const prior=sourceRegistry.get(kind);if(!prior){sourceRegistry.set(kind,handler);return;}sourceRegistry.set(kind,{...prior,...handler,snapshot(P,w,options){const value=handler.snapshot(P,w,options);return value?.then?value.then(v=>v??prior.snapshot(P,w,options)):value??prior.snapshot(P,w,options);}});}
require('./dashboard-sources').install(registerSource);
const clone=v=>JSON.parse(JSON.stringify(v));
const RESERVED=new Set('home dash widget watch lab files new close reload undo look ask do tldr history downloads space block model key mode chat ghosts pause see usage bookmarks import settings time weather car pull tweak'.split(' '));
const DEFAULTS={watchInterval:30,aiSchedule:120,model:'chat',notifications:true,paused:false};
const backgrounds=new Map();
function name(s){s=K.str(s,64).trim();if(!s||!/[a-z0-9]/i.test(s))K.bad('name the dashboard');const slug=s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');if(RESERVED.has(slug))K.bad('that name is a browser command');return {name:s,slug};}
function prefs(p){if(p?.watchInterval===0)K.bad('watch intervals start at five minutes');if(!K.plain(p))K.bad('invalid widget preferences');return {watchInterval:K.interval(p.watchInterval??30,5),aiSchedule:K.interval(p.aiSchedule??120),model:(p.model==='chat'||p.model==='cheap'||p.model===undefined||/^[a-z][a-z0-9-]*:[^\s]{1,160}$/.test(p.model))?K.str(p.model||'chat',200):K.bad('choose an AI widget model'),notifications:p.notifications!==false,paused:p.paused===true};}
function locator(l){if(!K.plain(l)||!K.plain(l.attrs)||!K.plain(l.pattern))K.bad('invalid watch locator');const attrs={};for(const [k,v]of Object.entries(l.attrs)){if(!['id','data-testid','data-test','itemprop','aria-label','role'].includes(k))K.bad('invalid locator attribute');attrs[k]=K.str(v,200);}return {css:K.str(l.css,2048),tag:/^[a-z][a-z0-9-]*$/.test(l.tag)?l.tag:K.bad('invalid element tag'),attrs,anchor:K.str(l.anchor||'',160),pattern:{kind:['number','text'].includes(l.pattern.kind)?l.pattern.kind:K.bad('invalid pattern'),prefix:K.str(l.pattern.prefix||'',80),suffix:K.str(l.pattern.suffix||'',80)}};}
function watch(v){if(!K.plain(v))K.bad('invalid watch');const a=v.alert||{kind:'change'};if(!['change','above','below','contains','stops'].includes(a.kind))K.bad('invalid alert');const n=K.interval(v.interval??30,5);if(n===0)K.bad('watch intervals start at five minutes');return {url:K.url(v.url),space:K.str(v.space||'home',80),locator:locator(v.locator),interval:n,autoRefind:v.autoRefind===true,paused:v.paused===true,alert:{kind:a.kind,threshold:['above','below'].includes(a.kind)?K.number(a.threshold):K.str(a.threshold||'',200)},status:['lost','ok','paused'].includes(v.status)?v.status:'ok',checkedAt:Math.max(0,Number(v.checkedAt)||0),...(v.updatedAt!==undefined?{updatedAt:Math.max(0,K.number(v.updatedAt))}:{}),changedAt:Math.max(0,Number(v.changedAt)||0),history:K.array(v.history||[],100).map(h=>({at:K.number(h.at),value:K.str(h.value,2000),...(Number.isFinite(h.number)?{number:h.number}:{})})),...(Number.isFinite(v.lastAlertAt)?{lastAlertAt:Math.max(0,v.lastAlertAt)}:{}),...(v.proposal?{proposal:{value:K.str(v.proposal.value,2000),locator:locator(v.proposal.locator)}}:{})};}
function fullWidget(w,{legacy=false,load=false}={}){
  if(load&&!w.source&&!w.recipe&&!w.watch&&!w.computed&&['clock','timer','countdown','time-until'].includes(w.type))w={...w,source:{kind:'live',data:w.type}};
  let out;
  try{out=K.widget(w);}catch(e){
    if(!load||!w.recipe)throw e;
    // Old incomplete recipes stay unbacked; they must be reconnected before they can run.
    out=K.widget({...w,recipe:undefined,source:undefined});
  }
  if(!out.source&&!legacy)K.bad('No data source · Ask chat to connect one');if(w.watch){if(out.type!=='watch')K.bad('watch config needs a watch widget');out.watch=watch(w.watch);}if(w.runtime){out.runtime={status:K.str(w.runtime.status||'',40),error:K.str(w.runtime.error||'',300),checkedAt:Math.max(0,Number(w.runtime.checkedAt)||0),...(w.runtime.updatedAt!==undefined?{updatedAt:Math.max(0,K.number(w.runtime.updatedAt))}:{}),costs:K.array(w.runtime.costs||[],10).map(K.number),...(w.runtime.hasValue===true?{hasValue:true}:{}),...(w.runtime.model?{model:K.str(w.runtime.model,200)}:{}),...(w.runtime.provider?{provider:K.str(w.runtime.provider,100)}:{})};}out.grid.h=Math.max(out.grid.h,K.minHeight(out));return out;}
function dashboard(d,{legacy=false,load=false}={}){if(!K.plain(d))K.bad('invalid dashboard');const nm=name(d.name),look=K.style(d.style);return {id:K.str(d.id,80),...nm,...(d.directLayout===true?{directLayout:true}:{}),background:d.background===null?null:K.str(d.background||'',100),...(Object.keys(look).length?{style:look}:{}),...(d.design!==undefined?{design:require('./widget-design-css').design(d.design)}:{}),widgets:L.links(K.layout(K.array(d.widgets||[],64).map(w=>fullWidget(w,{legacy,load})),undefined,look.size,{keepRows:d.directLayout===true}))};}
function create(c){const file=path.join(c.userData,'dashboards.json');let state={v:1,revision:0,prefs:{...DEFAULTS},dashboards:['work','personal','studio'].map(n=>({id:crypto.randomUUID(),name:n,slug:n,background:'',widgets:starters()})),versions:[]};const raw=readJson(file);
  if(raw?.v===1&&!raw.layoutVersion)for(const d of [...(raw.dashboards||[]),...(raw.versions||[]).flatMap(v=>v.dashboards||[])])for(const w of d.widgets||[])if(w.grid)w.grid.h=1;
  if(raw?.v===1)try{state={v:1,revision:Number(raw.revision)||0,prefs:prefs(raw.prefs),dashboards:K.array(raw.dashboards,40).map(d=>dashboard(d,{legacy:true,load:true})),versions:K.array(raw.versions||[],10).map(v=>({at:K.number(v.at),dashboards:K.array(v.dashboards,40).map(d=>dashboard(d,{legacy:true,load:true})),prefs:prefs(v.prefs)}))};}catch{throw Object.assign(new Error('dashboard store is invalid; original retained'),{code:'bad-input'});}
  // Chat edits are drafts: {base (the pre-turn dashboard, null when chat created it), ready (turn ended), urls, tainted}. Disk and
  // Undo versions only ever hold bases, so a draft is never persisted and an app quit discards it.
  const drafts=new Map();
  const saved=()=>({...state,layoutVersion:1,dashboards:state.dashboards.flatMap(d=>{const x=drafts.get(d.id);return !x?[d]:x.base?[x.base]:[];})});
  function emit(){require('./plugin-host').refresh(c.profile);c.send?.('dashboards:update',{});c.sendTo?.('dashboard','dashboards:update',{});c.sendTo?.('settings','dashboards:update',{});}
  function write(){let json=JSON.stringify(saved());while(Buffer.byteLength(json)>12*1024*1024&&state.versions.length){state.versions.shift();json=JSON.stringify(saved());}if(Buffer.byteLength(json)>12*1024*1024)K.bad('dashboard storage is full (12 MB)');writePrivate(file,json);if(c.profile?.dir&&!c.profile.incognito)for(const id of Object.values(require('./dashboard-defaults').of(c.profile).list()))if(!state.dashboards.some(d=>d.id===id))try{require('./dashboard-defaults').of(c.profile).clearDashboard(id);}catch{}if(c.profile?.dir&&!c.profile.incognito&&saved().dashboards.some(d=>d.widgets.some(w=>(w.source?.kind==='epoch'||w.source?.kind==='dot')&&w.source.data==='sites')))require('./site-time').activate(c.profile);emit();}
  function mutate(fn,version=true){const before=clone(state),kept=clone(saved());try{fn();if(version){state.versions.push({at:Date.now(),dashboards:kept.dashboards,prefs:kept.prefs});state.versions=state.versions.slice(-10);}state.revision++;write();}catch(e){state=before;throw e;}}
  const get=id=>state.dashboards.find(d=>d.id===id||d.slug===id);
  // Starts or continues the draft for dashboard id (base: its state before this chat change), then runs fn without an Undo version.
  function drafting(id,base,info,fn){const fresh=!drafts.has(id),x=drafts.get(id)||{base:base&&clone(base),urls:[],tainted:false};drafts.set(id,{...x,ready:false,urls:[...new Set([...x.urls,...(info.urls||[])])],tainted:x.tainted||info.tainted===true});try{return fn();}catch(e){if(fresh)drafts.delete(id);else drafts.set(id,x);throw e;}}
  // §457: a draft ends only when its result is on disk; after a failed save it still stands, with its buttons and test data.
  function settle(id,fn,version){const x=drafts.get(id);try{mutate(()=>{drafts.delete(id);fn();},version);}catch(e){drafts.set(id,x);throw e;}require('./w6-widget').clear(c.profile,id);return s.list();}
  const s={get state(){return clone(state);},get,find(id){for(const d of state.dashboards){const w=d.widgets.find(w=>w.id===id);if(w)return {dashboard:d,widget:w};}return null;},list(){return {ok:true,revision:state.revision,prefs:clone(state.prefs),dashboards:clone(state.dashboards),undo:state.versions.length,drafts:[...drafts].map(([id,x])=>({id,ready:x.ready,urls:[...x.urls],tainted:x.tainted,changed:(get(id)?.widgets||[]).filter(w=>JSON.stringify(w)!==JSON.stringify(x.base?.widgets.find(b=>b.id===w.id))||JSON.stringify(get(id)?.style)!==JSON.stringify(x.base?.style)||JSON.stringify(get(id)?.design)!==JSON.stringify(x.base?.design)).map(w=>w.id)}))};},
    draftOf:id=>{const x=drafts.get(get(id)?.id);return x&&{ready:x.ready,urls:[...x.urls],tainted:x.tainted};},
    tested(id,widget){const found=s.find(id);if(found&&s.draftOf(found.dashboard.id)){require('./w6-widget').remember(c.profile,found.widget,widget,found.dashboard.id);emit();}},
    ready(){let any=false;for(const x of drafts.values())if(!x.ready)x.ready=any=true;if(any)emit();},
    // Accept keeps the draft and records the pre-turn state as one Undo version; Discard puts the pre-turn dashboard back exactly.
    accept(id){const d=get(id);if(!d||!drafts.has(d.id))K.bad('no chat changes to accept');return settle(d.id,()=>{},true);},
    discard(id){const d=get(id),x=d&&drafts.get(d.id);if(!x)K.bad('no chat changes to discard');return settle(d.id,()=>{const at=state.dashboards.indexOf(d);if(x.base)state.dashboards[at]=clone(x.base);else state.dashboards.splice(at,1);},false);},
    create(n,widgets=[],{draft}={}){if(state.dashboards.length>=40)K.bad('at most 40 dashboards');const nm=name(n);if(get(nm.slug))K.bad('that dashboard already exists');const d=dashboard({id:crypto.randomUUID(),...nm,widgets});if(new Set(d.widgets.map(w=>w.id)).size!==d.widgets.length||d.widgets.some(w=>s.find(w.id)))K.bad('duplicate widget id');const push=()=>mutate(()=>state.dashboards.push(d),!draft);if(draft)drafting(d.id,null,draft,push);else push();return clone(d);},
    save(id,next,revision,{draft}={}){const old=get(id);if(!old)K.bad('dashboard not found');if(revision!==state.revision)throw Object.assign(new Error('dashboard changed; reload before saving'),{code:'busy'});const d=dashboard({...next,id:old.id},{legacy:true});for(const w of d.widgets){const prior=old.widgets.find(x=>x.id===w.id);if(!w.source&&(!prior||prior.source||w.type!==prior.type||JSON.stringify(w.data)!==JSON.stringify(prior.data)))K.bad('No data source · Ask chat to connect one');}if(d.background?.startsWith('art:'))require('./art').library(c.profile).read(d.background.slice(4));else if(d.background&&!require('./plugins').of(c.profile).list().some(p=>p.id===d.background&&p.enabled&&p.provides.includes('background')))K.bad('choose an enabled background plugin');if(state.dashboards.some(x=>x.id!==old.id&&x.slug===d.slug))K.bad('that name is taken');const ids=new Set();for(const w of d.widgets){if(w.computed&&JSON.stringify(w.computed)!==JSON.stringify(old.widgets.find(x=>x.id===w.id)?.computed))K.bad('approve computed widgets in Lab first');if(ids.has(w.id)||state.dashboards.some(x=>x.id!==old.id&&x.widgets.some(y=>y.id===w.id)))K.bad('duplicate widget id');ids.add(w.id);}const put=()=>mutate(()=>state.dashboards[state.dashboards.indexOf(old)]=d,!draft);if(draft)drafting(old.id,old,draft,put);else put();return clone(d);},
    edit(id,patch,revision,options){const old=get(id);if(!old)K.bad('dashboard not found');if(!K.plain(patch))K.bad('invalid dashboard change');const d=clone(old);
      for(const k of ['name','background'])if(Object.hasOwn(patch,k))d[k]=k==='background'&&patch[k]==='none'?null:patch[k];
      if(Object.hasOwn(patch,'style')&&!patch.widgetId)d.style=K.style(patch.style,patch.style===null?{}:d.style);
      if(Object.hasOwn(patch,'design')&&!patch.widgetId)d.design=require('./widget-design-css').design(patch.design);
      if(patch.widgetId){const w=d.widgets.find(w=>w.id===patch.widgetId);if(!w)K.bad('widget not found');if(patch.remove===true){d.widgets=d.widgets.filter(x=>x!==w);for(const x of d.widgets)if(x.follows===w.id)delete x.follows;}else {if(patch.spec){if(!K.plain(patch.spec))K.bad('invalid widget spec');Object.assign(w,{source:undefined,recipe:undefined,computed:undefined,watch:undefined,runtime:undefined},patch.spec,{id:w.id,grid:w.grid});}if(Object.hasOwn(patch,'design'))w.design=require('./widget-design-css').design(patch.design,w.display||w.type);if(patch.title!==undefined)w.title=patch.title;if(patch.display!==undefined)w.display=require('./carousel-map').display(w,patch.display);if(Object.hasOwn(patch,'follows')){if(patch.follows===null||patch.follows==='')delete w.follows;else w.follows=K.str(patch.follows,80);}if(Object.hasOwn(patch,'view'))w.view=K.view(patch.view);if(Object.hasOwn(patch,'subtitle'))w.subtitle=K.str(patch.subtitle,200);if(Object.hasOwn(patch,'style'))w.style=K.style(patch.style,patch.style===null?{}:w.style);if(patch.grid){w.grid=K.grid({...w.grid,...patch.grid});d.widgets=[w,...d.widgets.filter(x=>x!==w)];K.layout(d.widgets,w.id);}}}
      return s.save(id,d,revision,options);
    },
    add(id,w,{draft}={}){const d=get(id);if(!d||d.widgets.length>=64)K.bad('choose a dashboard with room');const item=fullWidget({...w,id:crypto.randomUUID(),grid:w.grid||{x:0,y:d.widgets.reduce((m,w)=>Math.max(m,w.grid.y+w.grid.h),0),w:4,h:1}});const push=()=>mutate(()=>{d.widgets.push(item);L.links(d.widgets);K.layout(d.widgets);},!draft);if(draft)drafting(d.id,d,draft,push);else push();return clone(item);},
    update(id,fn,{version=false,alerts=true}={}){const found=s.find(id);if(!found)K.bad('widget not found');let fired=false;mutate(()=>{const next=clone(found.widget);fn(next);const checked=fullWidget(next,{legacy:!found.widget.source});if(alerts&&JSON.stringify(checked.data)!==JSON.stringify(found.widget.data))fired=require('./widget-alerts').evaluate(checked,require('./widget-alerts').value(checked));if(!checked.source&&JSON.stringify(checked.data)!==JSON.stringify(found.widget.data))K.bad('No data source · Ask chat to connect one');found.dashboard.widgets[found.dashboard.widgets.indexOf(found.widget)]=checked;},version);const result=clone(s.find(id).widget);if(fired)require('./widget-alerts').notify(c.profile,result);return result;},
    remove(id,revision){if(c.profile.incognito)K.bad('not in an incognito window');if(revision!==state.revision)throw Object.assign(new Error('dashboard changed; reload before saving'),{code:'busy'});const d=get(K.str(id,80));if(!d)K.bad('dashboard not found');if(drafts.has(d.id))K.bad('accept or discard the chat changes first');mutate(()=>state.dashboards=state.dashboards.filter(x=>x!==d));return s.list();},
    ownerLayout(id,change,revision){
      if(c.profile.incognito)K.bad('not in an incognito window');
      if(revision!==state.revision)throw Object.assign(new Error('dashboard changed; reload before saving'),{code:'busy'});
      const d=get(K.str(id,80));if(!d)K.bad('dashboard not found');
      if(!K.plain(change)||Object.keys(change).some(k=>!['positions','remove','add'].includes(k)))K.bad('invalid layout');
      const positions=K.array(change.positions||[],64),remove=K.array(change.remove||[],64).map(x=>K.str(x,80)),adds=K.array(change.add||[],64),ids=new Set();
      for(const p of positions){if(!K.plain(p)||Object.keys(p).some(k=>!['id','grid','follows'].includes(k))||!d.widgets.some(w=>w.id===p.id)||ids.has(p.id)||remove.includes(p.id))K.bad('unknown or duplicate widget');ids.add(p.id);L.position(p.grid);if(p.follows!==undefined&&p.follows!==null)K.str(p.follows,80);}
      if(new Set(remove).size!==remove.length||remove.some(id=>!d.widgets.some(w=>w.id===id)))K.bad('unknown widget');
      if(d.widgets.length-remove.length+adds.length>64)K.bad('at most 64 widgets');
      const localIds=new Map();for(const a of adds){if(a?.localId!==undefined){if(typeof a.localId!=='string'||!/^new-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(a.localId)||localIds.has(a.localId)||d.widgets.some(w=>w.id===a.localId))K.bad('invalid gallery id');localIds.set(a.localId,crypto.randomUUID());}}
      const next=clone(d);next.directLayout=true;next.widgets=next.widgets.filter(w=>!remove.includes(w.id));
      for(const w of next.widgets){const p=positions.find(p=>p.id===w.id);if(p){w.grid=L.position(p.grid);if(p.follows==null)delete w.follows;else w.follows=p.follows;}if(remove.includes(w.follows))delete w.follows;}
      for(const a of adds){if(!K.plain(a)||Object.keys(a).some(k=>!['type','grid','localId','follows'].includes(k)))K.bad('invalid gallery widget');if(a.follows!==undefined&&a.follows!==null)K.str(a.follows,80);const spec=G.defaultWidget(a.type,sourceRegistry,require('./tabs').of(c.profile).currentSpace());if(!spec)K.bad('configure this widget with chat');next.widgets.push(fullWidget({...spec,id:localIds.get(a.localId)||crypto.randomUUID(),grid:L.position(a.grid),...(a.follows?{follows:K.str(a.follows,80)}:{})}));}
      for(const w of next.widgets)if(localIds.has(w.follows))w.follows=localIds.get(w.follows);
      L.links(next.widgets);K.layout(next.widgets,undefined,undefined,{keepRows:true});
      const draft=drafts.get(d.id),base=draft?.base&&clone(draft.base);
      try{mutate(()=>{if(draft){const saved=base||{id:d.id,name:d.name,slug:d.slug,background:null,widgets:[]};saved.directLayout=true;
        saved.widgets=saved.widgets.filter(w=>!remove.includes(w.id)).map(w=>{const p=positions.find(p=>p.id===w.id);return p?{...w,grid:p.grid,...(p.follows?{follows:p.follows}:{follows:undefined})}:w;});
        saved.widgets.push(...next.widgets.filter(w=>!d.widgets.some(old=>old.id===w.id)));for(const w of saved.widgets)if(!saved.widgets.some(x=>x.id===w.follows))delete w.follows;L.links(saved.widgets);K.layout(saved.widgets,undefined,undefined,{keepRows:true});draft.base=saved;
      }state.dashboards[state.dashboards.indexOf(d)]=next;});return s.list();}catch(e){if(draft)draft.base=base;throw e;}
    },
    ownerAction(id,action,revision,value){
      if(c.profile.incognito)K.bad('not in an incognito window');
      if(revision!==state.revision)throw Object.assign(new Error('dashboard changed; reload before saving'),{code:'busy'});
      const found=s.find(K.str(id,80));if(!found)K.bad('widget not found');
      if(!['duplicate','apply-look','reset-looks','set-design'].includes(action))K.bad('invalid widget action');const preset=action==='set-design'?K.style({preset:value}).preset:null;
      const x=drafts.get(found.dashboard.id);if(action==='duplicate'&&x)K.bad('accept or discard the chat changes first');
      const oldBase=x?.base&&clone(x.base),duplicateId=crypto.randomUUID(),look=K.style({...found.dashboard.style,...found.widget.style});
      const apply=d=>{if(action==='duplicate'){if(d.widgets.length>=64)K.bad('at most 64 widgets');d.widgets.push(fullWidget({...clone(found.widget),id:duplicateId,grid:{...found.widget.grid,y:Math.max(0,...d.widgets.map(w=>w.grid.y+w.grid.h))}}));K.layout(d.widgets,undefined,undefined,{keepRows:d.directLayout===true});}else if(preset){const style={...d.style,preset};if(preset==='plain')delete style.preset;d.style=style;for(const w of d.widgets)if(w.style)delete w.style.preset;}else for(const w of d.widgets){w.style=action==='apply-look'?clone(look):{};if(action==='reset-looks')delete w.design;}if(action==='reset-looks'){d.style={};delete d.design;}};
      try{mutate(()=>{if(x?.base)apply(x.base);apply(found.dashboard);});return s.list();}catch(e){if(x)x.base=oldBase;throw e;}
    },
    ownerEdit(id,patch,revision){
      if(c.profile.incognito)K.bad('not in an incognito window');
      if(revision!==state.revision)throw Object.assign(new Error('dashboard changed; reload before saving'),{code:'busy'});
      if(!K.plain(patch)||Object.keys(patch).some(k=>!['title','data','style','grid','remove','view','subtitle','recipe','schedule','display','design'].includes(k)))K.bad('invalid owner edit');
      if(patch.display!==undefined&&c.profile.incognito)K.bad('not in an incognito window');
      if(patch.remove!==undefined&&patch.remove!==true)K.bad('invalid removal');
      if(!Object.keys(patch).length)return s.list();
      const found=s.find(K.str(id,80));if(!found)K.bad('widget not found');
      const apply=w=>{const next=clone(w);if(patch.display!==undefined)next.display=require('./carousel-map').display(next,patch.display);if(patch.title!==undefined)next.title=K.str(patch.title,120);
        if(patch.data!==undefined){if(!K.plain(patch.data))K.bad('invalid data field');const data=K.data(next.type,{...next.data,...patch.data});if(Object.keys(patch.data).some(k=>!Object.hasOwn(data,k)))K.bad('invalid data field');next.data=data;if(next.recipe||next.computed)next.runtime={...next.runtime,hasValue:true};}
        require('./widget-editor').patch(next,patch);
        if(Object.hasOwn(patch,'design'))next.design=require('./widget-design-css').design(patch.design,next.display||next.type);
        if(Object.hasOwn(patch,'style'))next.style=K.style(patch.style,next.style);
        if(patch.grid){if(!K.plain(patch.grid)||Object.entries(patch.grid).some(([k,v])=>!['x','y','w','h'].includes(k)||!Number.isInteger(v)))K.bad('invalid position');next.grid=K.grid({...next.grid,...patch.grid});}
        return fullWidget(next,{legacy:!next.source});};
      const x=drafts.get(found.dashboard.id),oldBase=x?.base&&clone(x.base);
      try{mutate(()=>{
        if(x){if(!x.base)x.base={id:found.dashboard.id,name:found.dashboard.name,slug:found.dashboard.slug,background:null,widgets:[]};
          const prior=x.base.widgets.find(w=>w.id===id);
          // A direct edit never adopts a draft recipe, URL, Lab approval, or inherited look.
          const safe=prior||{id,type:found.widget.type,title:K.LABELS[found.widget.type],grid:found.widget.grid,data:K.defaults(found.widget.type),...(found.widget.type==='packages'?{source:{kind:'packages'}}:['note','checklist'].includes(found.widget.type)?{source:{kind:'owner'}}:['clock','timer','countdown','time-until','weather'].includes(found.widget.type)?{source:{kind:'live',data:found.widget.type}}:{})};
          const nextBase=patch.remove?null:apply(safe);x.base.widgets=x.base.widgets.flatMap(w=>w.id===id?(nextBase?[nextBase]:[]):[w]);if(nextBase&&!prior)x.base.widgets.push(nextBase);for(const w of x.base.widgets)if(w.follows===id&&!nextBase)delete w.follows;K.layout(x.base.widgets,patch.grid?id:undefined,x.base.style?.size);
        }
        const next=patch.remove?null:apply(found.widget);found.dashboard.widgets=found.dashboard.widgets.flatMap(w=>w.id===id?(next?[next]:[]):[w]);for(const w of found.dashboard.widgets)if(w.follows===id&&!next)delete w.follows;K.layout(found.dashboard.widgets,patch.grid?id:undefined,found.dashboard.style?.size);
      });return s.list();}catch(e){if(x)x.base=oldBase;throw e;}
    },
    interact(id,action,value){const found=s.find(id);if(!found)K.bad('widget not found');const next=clone(found.widget);K.interact(next,action,value);
      const x=drafts.get(found.dashboard.id),oldBase=x?.base&&clone(x.base);
      try{if(x){if(!x.base)x.base={id:found.dashboard.id,name:found.dashboard.name,slug:found.dashboard.slug,background:null,widgets:[]};const prior=x.base.widgets.find(w=>w.id===id);if(['owner','packages','captured'].includes(prior?.source?.kind)&&prior.type===next.type)ownerEdit(prior,found.widget,action,value);else {const safe=fullWidget({id:next.id,type:next.type,title:next.title,grid:next.grid,data:K.defaults(next.type),source:{kind:next.type==='packages'?'packages':'owner'}});ownerEdit(safe,found.widget,action,value);x.base.widgets=x.base.widgets.filter(w=>w.id!==id);x.base.widgets.push(safe);K.layout(x.base.widgets);}}
        return s.update(id,w=>{w.data=next.data;});
      }catch(e){if(x)x.base=oldBase;throw e;}
    },
    configure(p){const next=prefs({...state.prefs,...p});mutate(()=>state.prefs=next);return s.list();},
    undo(){if(drafts.size)K.bad('accept or discard the chat changes first');if(!state.versions.length)return s.list();const v=state.versions.at(-1);mutate(()=>{state.versions.pop();state.dashboards=clone(v.dashboards);state.prefs=clone(v.prefs);},false);return s.list();},dispose(){require('./widget-service').close(c.profile);closeBackground(c.profile);}};
  return s;
}
function checkOwnerContent(w,text){
  if(w.type==='packages'&&w.source?.kind==='packages'){checkOwnerContent({type:'checklist',source:{kind:'owner'},data:{items:w.data.items.flatMap(x=>[x.number,x.label].filter(Boolean).map(text=>({text})))}},text);return;}
  if(!['owner','captured'].includes(w.source?.kind))return;
  if(w.type==='capture')return;
  if(w.type==='habit'){if(w.data.habits.some(h=>h.days.length))K.bad('Check habits on the widget');for(const h of w.data.habits)if(!h.autoFocus&&!text.toLowerCase().includes(h.name.toLowerCase()))K.bad('Use the owner’s habit names');return;}
  if(w.type==='checklist'&&!w.data.items.length||w.type==='note'&&w.data.text==='')return;
  const normalise=s=>s.toLowerCase().replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu,'').replace(/\s+/g,' ');
  const owner=normalise(text),parts=(w.type==='note'?[w.data.text]:w.data.items.map(x=>x.text)).map(normalise);
  const word=c=>c&&/[\p{L}\p{N}_]/u.test(c);
  if(parts.some(part=>{
    if(part.replace(/[^\p{L}\p{N}]/gu,'').length<3)return true;
    for(let at=owner.indexOf(part);at!==-1;at=owner.indexOf(part,at+1))if(!word(owner[at-1])&&!word(owner[at+part.length]))return false;
    return true;
  }))K.bad('ask for the note text or checklist items; do not invent content');
}
// Apply the owner's action to the base, rather than accepting unrelated chat edits to the same checklist.
function ownerEdit(base,current,action,value){
  if(current.type==='packages'){if(action==='add'){K.interact(base,action,value);return;}const number=current.data.items[value.index]?.number,index=base.data.items.findIndex(x=>x.number===number);if(index>=0)K.interact(base,action,{index});return;}
  if(current.type==='habit'){const h=current.data.habits[value.index];let index=base.data.habits.findIndex(x=>x.name===h.name&&x.autoFocus===h.autoFocus);if(index<0){if(base.data.habits.length>=8)K.bad('at most 8 habits');index=base.data.habits.length;base.data.habits.push({...h,days:[]});}const days=new Set(base.data.habits[index].days);h.days.includes(value.day)?days.delete(value.day):days.add(value.day);base.data.habits[index].days=[...days].sort().slice(-400);base.data=K.data('habit',base.data);return;}
  if(current.type==='note'){K.interact(base,action,value);return;}
  if(action==='add'){K.interact(base,action,value);return;}
  const items=current.data.items,locate=index=>{const text=items[index].text,n=items.slice(0,index).filter(x=>x.text===text).length;return base.data.items.map((x,i)=>x.text===text?i:-1).filter(i=>i>=0)[n]??-1;};
  const source=action==='reorder'?value.from:value.index;let index=locate(source);
  if(action==='delete'){if(index>=0)K.interact(base,action,{index});return;}
  if(index<0){if(base.data.items.length>=100)K.bad('at most 100 items');index=base.data.items.length;base.data.items.push(clone(items[source]));}
  if(action==='reorder'){const to=locate(value.to);K.interact(base,action,{from:index,to:to<0?base.data.items.length-1:to});}
  else K.interact(base,action,{...value,index});
}
function starters(){
  const specs=[['clock','Local time',{kind:'live',data:'clock'}],['weather','Weather',{kind:'live',data:'weather'}],['list','Recent history',{kind:'epoch',data:'history'}],['links','Bookmarks',{kind:'epoch',data:'bookmarks'}],['stat',"Today's spend",{kind:'epoch',data:'spend'}]];
  return K.layout(specs.map(([type,title,source],i)=>fullWidget({id:crypto.randomUUID(),type,title,source,data:type==='clock'?{zones:[Intl.DateTimeFormat().resolvedOptions().timeZone]}:K.defaults(type),grid:{x:i%3*4,y:Math.floor(i/3)*3,w:4,h:1}})));
}
function snapshotMeta(value){if(!value)return null;if(!K.plain(value))K.bad('invalid freshness');return {label:K.str(value.label,80),updatedAt:Math.max(0,K.number(value.updatedAt)),staleAfter:Math.max(0,K.number(value.staleAfter)),...(value.error?{error:K.str(value.error,300)}:{}),...(value.retry===true?{retry:true}:{})};}
function applySnapshot(w,value,filter){value=require('./dashboard-linked').keyed(w,value,filter);if(value?.data)w.data=['agenda','queue','mail','packages'].includes(w.type)?require('./dashboard-linked').bounded(value.data):K.data(w.type,value.data);if(value?.local)w.local=require('./dashboard-linked').bounded(value.local);if(value?.glyph){w.glyph=K.str(value.glyph,40);w.glyphs=require('./data/widget-glyphs.json');}if(value?.meta)w.meta=snapshotMeta(value.meta);}
function selections(d,input){if(input===undefined)return {};if(!K.plain(input)||Object.keys(input).length>64)K.bad('invalid selections');const selected={};for(const [id,value]of Object.entries(input)){const checked=L.filter(value),leader=d.widgets.find(w=>w.id===id);if(!leader)continue;if(!L.followable(leader))K.bad('invalid leader');selected[id]=checked;}return selected;}
function view(P,id=profiles.windowOf(P)?.dashboardId,{filters,wait=false,readOnly=false,tabs=profiles.windowOf(P)?.tabs}={}){
 const r=of(P).list(),d=r.dashboards.find(d=>d.id===id||d.slug===id)||r.dashboards[0],pending=[];
 const selected=selections(d||{widgets:[]},filters);
 readOnly=readOnly||tabs?.list?.().tabs.find(t=>t.id===tabs.activeId?.())?.internal!=='dashboard';
 for(const w of d?.widgets||[]){
  // Existing definitions are private memory data; only new parent-backed sources must stop before snapshot handlers.
  if(P.incognito&&(!['owner','live','recipe','watch','computed','focus'].includes(w.source?.kind)||['habit','capture'].includes(w.type))){w.data=K.defaults(w.type);w.local={incognito:true};w.runtime={status:'unavailable',error:'Not available in a private window'};continue;}
  const tested=of(P).draftOf(d.id)&&require('./w6-widget').preview(P,w);if(tested){Object.assign(w,tested,{testData:true});continue;}
  w.meta=require('./dashboard-sources').meta(w);const kind=w.source?.kind==='dot'?'epoch':w.source?.kind,handler=sourceRegistry.get(kind);if(!handler)continue;
  const apply=value=>{applySnapshot(w,value,filter);if(!P.incognito&&!readOnly&&!filter&&!of(P).draftOf(d.id))require('./widget-alerts').check(P,w);},filter=w.follows?selected[w.follows]:null;
  const failed=()=>{w.meta={...(w.meta||{label:'Source',updatedAt:0,staleAfter:60000}),updatedAt:0,error:'Source unavailable',retry:true};};
  try{const value=require('./dashboard-linked').snapshot(handler,P,w,{force:false,filter,readOnly,...(kind==='epoch' && {tabs})});if(value?.then){require('./w6-memory').refresh(P,1);const done=Promise.resolve(value).finally(()=>require('./w6-memory').refresh(P,-1));if(wait)pending.push(done.then(apply).catch(failed));else done.catch(()=>{});}else apply(value);}catch{failed();}
 }
 const finish=()=>({...r,revision:of(P).state.revision,glyphs:require('./data/widget-glyphs.json'),viewGlyphs:require('./data/widget-view-symbols.json')});return wait?Promise.all(pending).then(finish):finish();
}
function galleryPreview(P,type){
 const spec=G.defaultWidget(K.str(type,20),sourceRegistry,require('./tabs').of(P).currentSpace());if(!spec)K.bad('configure this widget with chat');const w={...spec,id:crypto.randomUUID()};w.meta=require('./dashboard-sources').meta(w);
 const kind=w.source.kind==='dot'?'epoch':w.source.kind;if(!['owner','epoch','live','focus'].includes(kind))return {ok:true,widget:w};
 const handler=sourceRegistry.get(kind),finish=value=>{applySnapshot(w,value);if(w.meta)delete w.meta.retry;return {ok:true,widget:w};},failed=()=>({ok:true,widget:{...w,meta:{label:w.meta?.label||'Source',updatedAt:0,staleAfter:60000,error:'Source unavailable'}}});
 try{const value=handler.snapshot(P,w,{force:false,readOnly:true});return value?.then?value.then(finish).catch(failed):finish(value);}catch{return failed();}
}
async function refresh(P,widgetId,{test=false,signal,candidate}={}){
 if(P.incognito)K.bad('not in an incognito window');const s=of(P),found=s.find(K.str(widgetId,80));if(!found)K.bad('widget not found');if(!test&&s.draftOf(found.dashboard.id))K.bad('accept or discard the chat changes first');
 let times=refreshTimes.get(P);if(!times){times=new Map();refreshTimes.set(P,times);}const now=Date.now();if(times.has(widgetId)&&now-times.get(widgetId)<10000){if(!test)return {ok:false,error:'busy',message:'Try again in a few seconds'};await require('node:timers/promises').setTimeout(10000-(now-times.get(widgetId)),undefined,{signal});return refresh(P,widgetId,{test,signal,candidate});}if(signal?.aborted)K.bad('widgets stopped');times.set(widgetId,now);
 const w=found.widget,handler=sourceRegistry.get(w.source?.kind==='dot'?'epoch':w.source?.kind);if(!handler)K.bad('source unavailable');
 require('./w6-memory').refresh(P,1);
 try{if(candidate){if(!test||!w.recipe||candidate.id!==w.id||candidate.type!==w.type)K.bad('invalid widget test');return await require('./widget-service').preview(P,candidate,signal);}const result=handler.refresh?await handler.refresh(P,w,{force:true,test,signal}):null;if(result&&result.ok!==true)return result;const widget=clone(s.find(widgetId).widget),value=await handler.snapshot(P,widget,{force:true});applySnapshot(widget,value);if(!test)require('./widget-alerts').check(P,widget);return {...result,...(value?.fetches?{fetches:value.fetches}:{}),ok:true,widget};}catch{return {ok:false,error:'unavailable',message:'Source unavailable'};}finally{require('./w6-memory').refresh(P,-1);}
}
const of=profiles.scoped(create);
const shown=(P,W)=>[W.tabs.viewOf(W.tabs.activeId()),backgrounds.get(P.id)?.view].filter(v=>v?.getVisible()); // what is on screen before a switch
function open(P,id){
 const s=of(P),d=s.get(id);if(!d)K.bad('dashboard not found');const W=profiles.windowOf(P);if(!W)K.bad('open this profile first');
 const active=W.tabs.list().tabs.find(t=>t.id===W.tabs.activeId()),from=active?.isHome?'home':active?.internal==='dashboard'?W.dashboardName||'home':'page',hold=shown(P,W);
 const origin=require('./home-themes').usesHost(P)?W.tabs.presentationRequest(W.tabs.activeId()):null,geometry=require('./home-themes').geometry(W.tabs.wcOf(W.tabs.activeId()),origin);
 const existing=W.tabs.list().tabs.find(t=>t.internal==='dashboard');
 W.dashboardId=d.id;W.dashboardName=d.slug;const tabId=require('./home-themes').usesHost(P)&&active?.isHome&&!existing?W.tabs.themedSurface(d.id,geometry,origin):W.tabs.openInternal('dashboard',d.id,origin);W.tabs.wcOf(tabId)?.send('dashboards:update',{});syncBackground(P);
 if(require('./home-themes').usesHost(P))geometry.then(sourceRects=>require('./home-themes').transition(P,from,d.slug,{sourceRects,tabId,origin}));else require('./plugin-host').startTransition(P,from,d.slug,{hold});
 return {ok:true,tabId,dashboard:clone(d)};
}
function home(P, { startPage = false, fixed = false } = {}) {
 const m=require('./tabs').of(P),id=!startPage&&require('./dashboard-defaults').chosen(P,m.currentSpace());
 // §160: the space's name shows a chosen default in the fixed Home item, not in a further tab
 if(id&&fixed){const item=m.homeTab();if(item!=null&&m.activeId()!==item)m.activate(item);}
 if(id)return open(P,id);
 const W=profiles.windowOf(P),active=m.list().tabs.find(t=>t.id===m.activeId());
 const from=active?.isHome?'home':active?.internal==='dashboard'?W.dashboardName||'home':'page',hold=shown(P,W),origin=require('./home-themes').usesHost(P)?m.presentationRequest(m.activeId()):null,geometry=require('./home-themes').geometry(m.wcOf(m.activeId()),origin);
 const tabId=origin?m.themedSurface(null,geometry,origin):m.homeTab({create:true,startPage:true});
 if(!origin)m.themedSurface();
 m.activate(tabId,origin);W.dashboardName='home';syncBackground(P);
 if(require('./home-themes').usesHost(P)){require('./home-themes').arrival(P);geometry.then(sourceRects=>require('./home-themes').transition(P,from,'home',{sourceRects,tabId,origin}));}else require('./plugin-host').startTransition(P,from,'home',{hold});
 return {ok:true,tabId};
}
function closeBackground(P){const b=backgrounds.get(P.id);if(b){try{profiles.windowOf(P)?.win.contentView.removeChildView(b.view);}catch{}b.close();backgrounds.delete(P.id);}}
function syncBackground(P){const W=profiles.windowOf(P);if(!W)return;if(require('./home-themes').usesHost(P)){closeBackground(P);require('./home-themes').sync(P);return;}const active=W.tabs.list().tabs.find(t=>t.id===W.tabs.activeId());if(active?.internal!=='dashboard'){const b=backgrounds.get(P.id);if(!require('./plugin-host').held(P,b?.view))b?.view.setVisible(false);if(active?.isHome)W.dashboardName='home';return;}
  const d=of(P).get(W.dashboardId)||of(P).state.dashboards[0];if(!d)return;
  const id=d.background===''?require('./home-themes').backgroundId(P):d.background;let b=backgrounds.get(P.id);if(b?.id!==id){closeBackground(P);if(id)try{b=id.startsWith('art:')?require('./art').background(P,W,id):require('./plugin-host').background(P,W.viewPrefs,id);if(b){b.stop=()=>closeBackground(P);b.context={from:W.dashboardName||'home',to:d.slug,dashboard:true};backgrounds.set(P.id,b);W.win.contentView.addChildView(b.view,0);b.view.webContents.loadURL(b.url).catch(()=>closeBackground(P));}}catch{}}
  b=backgrounds.get(P.id);if(b){b.view.setBounds(W.tabs.viewOf(active.id).getBounds());b.view.setVisible(true);b.context={...b.context,to:d.slug,dashboard:true};b.update();}
}
// Bound every renderer/capture wait; a missing display surface must not hold the chat turn.
function bounded(p){let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Dashboard preview unavailable')),4000);})]).finally(()=>clearTimeout(timer));}
function picture(img){
  if(!img||img.isEmpty())return null;
  img=require('electron').nativeImage.createFromBuffer(img.toPNG()); // capturePage's DIP size can hide a Retina representation.
  if(img.getSize().width>1280)img=img.resize({width:1280});
  let bytes=img.toPNG(),mime='image/png';
  if(bytes.length>400*1024){mime='image/jpeg';bytes=img.toJPEG(65);}
  while(bytes.length>400*1024&&img.getSize().width>320){img=img.resize({width:Math.floor(img.getSize().width*.75)});bytes=img.toJPEG(55);mime='image/jpeg';}
  return bytes.length<=400*1024?{mime,data:bytes.toString('base64')}:null;
}
// The dashboard tab is see-through over its background scene; flatten both (premultiplied BGRA) so the picture shows what the owner sees.
function behind(front,back){
  const size=front.getSize(),f=front.toBitmap(),b=back&&!back.isEmpty()?back.resize(size).toBitmap():null;
  if(!b||b.length!==f.length)return front;
  for(let i=0;i<f.length;i+=4){const k=(255-f[i+3])/255;for(let j=i;j<i+3;j++)f[j]=Math.min(255,f[j]+b[j]*k);f[i+3]=255;}
  return require('electron').nativeImage.createFromBitmap(f,size);
}
async function inspect(P,id,{model,offscreen=false}={}){
  const s=of(P),d=s.get(id);if(!d)K.bad('dashboard not found');
  const {pathToFileURL}=require('node:url'),url=pathToFileURL(path.join(__dirname,'pages/dashboard.html')).href,W=profiles.windowOf(P);
  let temporary,wc,host;
  try{
    const active=W?.tabs?.list().tabs.find(t=>t.id===W.tabs.activeId());
    // Both the tab's trusted kind and its current file URL are checked before reading or capturing it.
    if(!offscreen&&!d.widgets.some(require('./dashboard-context').mail)&&active?.internal==='dashboard'&&W.dashboardId===d.id){const candidate=W.tabs.wcOf(active.id);if(candidate?.getURL().split('?')[0]===url)wc=candidate;}
    if(!wc){
      const {WebContentsView,session}=require('electron');
      const isolated=session.fromPartition('dashboard-inspect');
      isolated.webRequest.onBeforeRequest((details,done)=>done({cancel:!details.url.startsWith('file://')}));
      temporary=new WebContentsView({webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,session:isolated}});
      temporary.setBounds({x:0,y:0,width:1280,height:900});wc=temporary.webContents;
      // An offscreen view outside any window never paints (capturePage is empty): host it, hidden and lowest, in the profile's window.
      host=W?.win&&!W.win.isDestroyed()?W.win:null;if(host){host.contentView.addChildView(temporary,0);temporary.setVisible(false);}
      await bounded(wc.loadURL(url));
      await bounded(require('./looks').apply(wc,P,'dashboard'));
    }
    if(wc.isLoadingMainFrame?.())await bounded(new Promise(resolve=>wc.once('did-finish-load',resolve)));
    const snapshot={...require('./dashboard-context').list(await view(P,d.id,{wait:true,readOnly:true})),backgroundId:temporary?'':backgrounds.get(P.id)?.id||''};
    const report=await bounded(wc.executeJavaScript('window.inspectDashboard('+JSON.stringify(snapshot)+','+JSON.stringify(d.id)+')'));
    for(const row of report?.widgets||[])if(d.widgets.find(w=>w.id===row.id)?.type==='mail'){const mail=require('./source-accounts').snapshot(P,d.widgets.find(w=>w.id===row.id),{readOnly:true});row.text=mail.data.count+' unread';}
    const result={ok:true,report,...(s.draftOf(d.id)?{draft:'Applied as a draft · the owner accepts or discards it on the dashboard'}:{})};
    if(!d.widgets.some(w=>w.type==='mail')&&require('./providers').acceptsImages({model})){
      try{
        await bounded(wc.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))'));
        // Never capture a navigated or repurposed WebContents, even after an asynchronous render.
        if(wc.getURL().split('?')[0]!==url)throw Error('Dashboard preview unavailable');
        const captured=await bounded(wc.capturePage()),scene=temporary?null:backgrounds.get(P.id)?.view;
        if(wc.getURL().split('?')[0]!==url)throw Error('Dashboard preview unavailable');
        const image=picture(scene?.getVisible()?behind(captured,await bounded(scene.webContents.capturePage()).catch(()=>null)):captured);
        if(image)result.images=[image];else result.note='Dashboard picture unavailable';
      }catch{result.note='Dashboard picture unavailable';}
      // A hidden, minimised or occluded window paints nothing to capture: render the same dashboard offscreen instead.
      if(result.note&&!temporary){const again=await inspect(P,id,{model,offscreen:true});if(again.images){result.images=again.images;delete result.note;}}
    }
    return result;
  }catch{return {ok:true,note:'Dashboard state unavailable; inspect again',...(require('./providers').acceptsImages({model})?{pictureNote:'Dashboard picture unavailable'}:{})};}
  finally{if(temporary&&host&&!host.isDestroyed())host.contentView.removeChildView(temporary);temporary?.webContents.close();}
}
function register(c){
  require('./source-accounts').register(module.exports);
  require('./widget-types').register(c);
  if(c.app)require('electron').powerMonitor.on('resume',()=>{for(const P of profiles.list())c.forProfile(P).sendToAll('dashboard','dashboards:update',{});});
  const all=['shell','settings','dashboard'];c.handle('dashboards:list',(_,{profile})=>of(profile).list(),all);
  c.handle('dashboards:home',(p,{profile})=>home(profile,{fixed:p.fixed===true}),['shell']);
  c.handle('dashboards:current',async({filters},{profile,sender,W=profiles.windowOf(profile)})=>{
   // Retained pages poll every 30 seconds. Resolve the board and its Open tabs
   // widget from the sender even after focus moves to another window.
   const tabs=W?.tabs,id=tabs?.dashboardIdOf?.(sender)||W?.dashboardId||null;
   const readOnly=W!==profiles.windowOf(profile)||!!sender&&tabs?.wcOf?.(tabs.activeId())!==sender;
   const state=await view(profile,id,{filters,wait:true,readOnly,tabs});
   return {ok:true,id,...state,backgroundId:backgrounds.get(profile.id)?.id||''};
  },['dashboard']);
  c.handle('dashboards:open',({id},{profile})=>open(profile,K.str(id,80)),all);
  c.handle('dashboards:new',({name:n},{profile})=>{const d=of(profile).create(n);return open(profile,d.id);},['shell','dashboard']);
  c.handle('dashboards:undo',(_,{profile})=>{const r=of(profile).undo();syncBackground(profile);return {...view(profile),backgroundId:backgrounds.get(profile.id)?.id||''};},['shell','dashboard','settings']);
  for(const verb of ['accept','discard'])c.handle('dashboards:'+verb,({id},{profile})=>{const was=of(profile).get(K.str(id,80))?.id,chats=require('./chat-store').of;of(profile)[verb](K.str(id,80));if(was&&!of(profile).get(was)&&chats.has(profile.id))chats(profile).dashboardGone(was);const W=profiles.windowOf(profile),shown=of(profile).get(W?.dashboardId)||of(profile).state.dashboards[0];if(W&&shown){W.dashboardId=shown.id;W.dashboardName=shown.slug;}syncBackground(profile);return {...view(profile),backgroundId:backgrounds.get(profile.id)?.id||''};},['dashboard']);
  c.handle('dashboards:configure',({patch},{profile})=>{if(!K.plain(patch))K.bad('invalid preferences');const r=of(profile).configure(patch);if(r.prefs.paused)require('./widget-service').close(profile);return r;},['settings']);
  c.handle('dashboard:link',({url,video},{profile})=>{if(video!==undefined&&typeof video!=='boolean')K.bad('invalid link');return video?require('./carousel-display').trailer(profile,url):{ok:true,id:require('./tabs').of(profile).create({url:K.url(url)})};},['dashboard']);
  const privateCheck=P=>{if(P.incognito)K.bad('not in an incognito window');};
  c.handle('dashboards:layout',({id,change,revision},{profile,sender})=>{privateCheck(profile);if(of(profile).get(id)?.id!==(profiles.windowOf(profile)?.tabs?.dashboardIdOf?.(sender)||profiles.windowOf(profile)?.dashboardId))K.bad('change the displayed dashboard only');of(profile).ownerLayout(id,change,revision);return view(profile,id,{wait:true}).then(r=>({...r,id:of(profile).get(id).id,backgroundId:backgrounds.get(profile.id)?.id||''}));},['dashboard']);
  c.handle('dashboards:gallery',({type},{profile})=>{privateCheck(profile);return type===undefined?{ok:true,entries:G.catalog(sourceRegistry)}:galleryPreview(profile,type);},['dashboard']);
  c.handle('dashboards:refresh',({id},{profile})=>refresh(profile,id),['dashboard','settings']);
  c.handle('dashboards:defaults',(_,{profile})=>{privateCheck(profile);return {ok:true,spaces:require('./spaces').of(profile).list(),choices:require('./dashboard-defaults').of(profile).list(),currentSpace:require('./tabs').of(profile).currentSpace()};},['dashboard','settings']);
  c.handle('dashboards:default',({space,id},{profile})=>{privateCheck(profile);return require('./dashboard-defaults').of(profile).set(K.str(space,80),id);},['dashboard','settings']);
  c.handle('widget:edit',async({id,patch,revision},{profile,sender})=>{const found=require('./widget-editor').displayed(profile,id,sender);of(profile).ownerEdit(id,patch,revision);return view(profile,found.dashboard.id,{wait:true});},['dashboard']);
  require('./widget-editor').register(c);
  c.handle('widget:interact',({id,action,value},{profile})=>{const s=of(profile);if(action!=='timer'){s.interact(id,action,value);return s.list();}s.update(id,w=>{if(action==='timer'&&['timer','countdown'].includes(w.type)){if(w.data.running)w.data.seconds=Math.max(0,w.data.seconds-(Date.now()-w.data.startedAt)/1000);w.data.running=!w.data.running;w.data.startedAt=Date.now();}else K.bad('invalid interaction');});return s.list();},['dashboard']);
}
module.exports={registerSource,refresh,sourceRegistry,snapshotMeta,of,create,name,prefs,locator,watch,fullWidget,register,open,home,syncBackground,closeBackground,backgrounds,DEFAULTS,starters,view,checkOwnerContent,inspect,picture,behind};
