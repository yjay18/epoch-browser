// Profile-local focus clocks. Incognito clocks are memory-only and never borrow a saved profile.
'use strict';
const path=require('node:path'),K=require('./widget-kit'),profiles=require('./profiles'),{readJson,writePrivate}=require('./store');
const PAGE=require('node:url').pathToFileURL(path.join(__dirname,'pages/focus.html')).href;
const states=new Map(),owners=new Map();let context;
function domains(values){return K.data('focus',{domains:values}).domains;}
function options(value={}){if(!K.plain(value))K.bad('Invalid focus options');return K.data('focus',value);}
function create(P,{now=()=>Date.now(),effects=()=>{},changed=()=>{}}={}){
 const file=P.incognito||!P.dir?null:path.join(P.dir,'focus.json'),raw=file&&readJson(file,256*1024);let session=null,log=[],completedDays=[];const blocked=new Map();
 if(raw?.v===1){log=(Array.isArray(raw.log)?raw.log:[]).slice(-400).filter(x=>Number.isSafeInteger(x.at)&&x.at>=0&&Number.isFinite(x.minutes)&&x.minutes>=0&&x.minutes<=240&&typeof x.completed==='boolean').map(x=>({at:x.at,minutes:x.minutes,completed:x.completed}));try{if(raw.session&&Number.isSafeInteger(raw.session.endsAt)&&Number.isSafeInteger(raw.session.startedAt)&&raw.session.startedAt>=0&&raw.session.endsAt-raw.session.startedAt===options(raw.session).minutes*60000)session={...options(raw.session),startedAt:raw.session.startedAt,endsAt:raw.session.endsAt,allowed:{}};}catch{}}
 if(raw?.v===1){const dates=[...(Array.isArray(raw.completedDays)?raw.completedDays:[]),...log.filter(x=>x.completed).map(x=>require('./local-widget-kit').day(x.at))];try{completedDays=K.data('habit',{habits:[{name:'Focus',days:[...new Set(dates)].slice(-400)}]}).habits[0].days;}catch{}}
 const save=()=>{if(file)writePrivate(file,JSON.stringify({v:1,session,log,completedDays}));changed();};
 const api={get completedDays(){api.tick();return [...completedDays];},get session(){api.tick();return session&&structuredClone(session);},get log(){api.tick();return structuredClone(log);},blocked,
  start(value){api.tick();if(session)K.bad('A focus session is already running');const selected=options(value),at=now();session={...selected,startedAt:at,endsAt:at+selected.minutes*60000,allowed:{}};try{save();}catch(e){session=null;throw e;}effects('start',session);return api.session;},
  end(){if(!session)return;const old=session,oldLog=[...log],oldDays=[...completedDays],completed=now()>=old.endsAt;session=null;log.push({at:completed?old.endsAt:now(),minutes:completed?old.minutes:Math.max(0,Math.floor((now()-old.startedAt)/60000)),completed});log=log.slice(-400);if(completed)completedDays=[...new Set([...completedDays,require('./local-widget-kit').day(old.endsAt)])].sort().slice(-400);try{save();}catch(e){session=old;log=oldLog;completedDays=oldDays;throw e;}effects('end',old);blocked.clear();},
  tick(){if(session&&now()>=session.endsAt)api.end();return !!session;},
  blocks(url){api.tick();if(!session)return false;let host;try{const u=new URL(url);if(!['http:','https:'].includes(u.protocol))return false;host=u.hostname.toLowerCase().replace(/\.$/,'');}catch{return false;}return session.domains.some(d=>(host===d||host.endsWith('.'+d))&&!(session.allowed[d]>now()));},
  allow(url){if(!api.blocks(url))return;const host=new URL(url).hostname.toLowerCase().replace(/\.$/,''),previous={...session.allowed};for(const d of session.domains)if(host===d||host.endsWith('.'+d))session.allowed[d]=now()+5*60000;try{save();}catch(e){session.allowed=previous;throw e;}effects('allow',session);},
  dispose(){blocked.clear();states.delete(P.id);owners.delete(P.id);}
 };api.tick();return api;
}
const lifecycle=profiles.scoped(c=>({dispose(){states.get(c.profile.id)?.dispose();}}));
function of(P){if(!P)return null;if(P.dir)lifecycle(P);owners.set(P.id,P);if(!states.has(P.id))states.set(P.id,create(P,{effects:(event,s)=>apply(P,event,s),changed:()=>context?.forProfile(P).sendToAll('dashboard','dashboards:update',{})}));return states.get(P.id);}
function blocks(P,url){return !!P&&of(P).blocks(url);}
function page(P,url,id){const s=of(P);if(!s.blocks(url))return null;s.blocked.set(id,url);return PAGE+'?until='+s.session.endsAt;}
// The address a focus session holds back in this tab (a TabState): what opens again when the tab is saved, moved or reopened (§457).
function held(P,t){return t.internal==='focus'&&of(P)?.blocked.get(t.id)||'';}
function action(P,id,name){const s=of(P),url=s.blocked.get(id);if(!url)return false;if(name==='allow')s.allow(url);else if(name==='end')s.end();else return false;return true;}
function apply(P,event,s){
 for(const W of context?.windowsOf?.(P)||[profiles.windowOf(P)]){const m=W?.tabs;if(!m)continue;
 if(event!=='end'&&s.hidePanels&&W.panelId&&!W.focusPanel){W.focusPanel={id:W.panelId,pinned:W.panelPinned};require('./sidebar').close(W);context?.layoutWindow(W);}
 if(event==='end'&&W.focusPanel){const p=W.focusPanel;delete W.focusPanel;if(p.id){require('./sidebar').open(W,p.id);W.panelPinned=p.pinned;context?.layoutWindow(W);}}
 if(event!=='start')for(const [id,url]of of(P).blocked)if(event==='end'||!blocks(P,url)){if(m.resumeFocus?.(id,url))of(P).blocked.delete(id);}
 for(const space of Object.values(m.listAll().spaces))for(const t of space.tabs){if(blocks(P,t.url))m.navigate(t.id,t.url);else if(event==='start'&&s.sleepTabs&&t.id!==m.activeId()&&!t.internal)Promise.resolve(m.discard(t.id)).catch(()=>{});}
 if(W.panelId){const p=require('./sidebar').state(W).panels.find(p=>p.id===W.panelId);if(p&&blocks(P,require('./sidebar').panelURL(W,p))){W.focusPanel||={id:W.panelId,pinned:W.panelPinned};require('./sidebar').close(W);context?.layoutWindow(W);}}
 }
 for(const r of require('./site-apps').live.values())if(r.profile.id===P.id){const blocked=blocks(P,r.focusTarget||r.view.webContents.getURL()||r.app.url);if(blocked){r.focusHidden=true;r.view.webContents.stop();r.win.hide();}else if(r.focusHidden){delete r.focusHidden;delete r.focusTarget;if(!context?.isTest)r.win.show();}}
}
function muted(P){return !!P&&of(P).session?.muteNotifications===true;}
function register(c){context=c;const timer=setInterval(()=>{for(const P of [...profiles.list(),...[...owners.values()].filter(P=>P.incognito)])if(profiles.isUnlocked(P)){const s=of(P);if(s.tick())apply(P,'tick',s.session);}},1000);timer.unref();c.app?.on('will-quit',()=>clearInterval(timer));}
module.exports={PAGE,domains,options,create,of,blocks,page,held,action,muted,register};
