// Profile-local account metadata and encrypted key slots. Protocol errors and URLs never cross the Settings boundary.
'use strict';
const path=require('node:path'),crypto=require('node:crypto'),dns=require('node:dns').promises,net=require('node:net');
const profiles=require('./profiles'),keys=require('./keys'),{readJson,writePrivate}=require('./store');
const KINDS=['calendar','github','linear','mail','17track'],ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ORIGINS={github:'https://api.github.com',linear:'https://api.linear.app', '17track':'https://api.17track.net'};
const MINUTES={calendar:15,github:15,linear:15,mail:5,'17track':60};
const bad=()=>{throw Object.assign(Error('Check the account details'),{code:'bad-input'});};
const clean=(v,max=120)=>typeof v==='string'&&v.trim()&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():bad();
const slot=a=>(a.kind==='calendar'?'ics':a.kind==='mail'?'imap':a.kind)+':'+a.id;
function privateHost(h){h=String(h||'').toLowerCase().replace(/^\[|\]$/g,'').split('%')[0].replace(/\.+$/,'');if(!h||h==='localhost'||!h.includes('.')&&!net.isIP(h)||/\.(?:localhost|local|internal|home|lan)$/.test(h))return true;
 if(net.isIP(h)===4){const [a,b]=h.split('.').map(Number);return a===0||a===10||a===127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a>=224;}
 if(net.isIP(h)===6)return !/^2[0-9a-f]{3}:|^3[0-9a-f]{3}:/i.test(h);return false;
}
function calendarURL(s,{allowPrivate=false}={}){let u;try{u=new URL(s.replace(/^webcal:/i,'https:'));}catch{bad();}if(u.protocol!=='https:'||u.username||u.password||u.hash||!allowPrivate&&privateHost(u.hostname))bad();return u;}
async function publicHost(host,{allowPrivate=false,resolve=dns.lookup}={}){if(allowPrivate)return;if(privateHost(host))bad();const rows=await resolve(host,{all:true});if(!rows.length||rows.some(r=>privateHost(r.address)))bad();}
async function request(url,init={}, {limit=5*1024*1024,fetch:fetcher=(...a)=>globalThis.fetch(...a)}={}){
 // main installs http.js before account IPC; injected transports are only available to Node/native fixtures.
 const r=await fetcher(url,{...init,redirect:init.redirect||'error',signal:AbortSignal.timeout(15000),maxBytes:limit});
 if(Number(r.headers.get('content-length'))>limit)throw Error('Source unavailable');let bytes=0,parts=[];
 if(r.body){for await(const b of r.body){bytes+=b.length;if(bytes>limit){await r.body.cancel?.().catch(()=>{});throw Error('Source unavailable');}parts.push(Buffer.from(b));}}
 return {status:r.status,headers:r.headers,text:Buffer.concat(parts).toString('utf8')};
}
function metadata(a){if(!a||!ID.test(a.id)||!KINDS.includes(a.kind))bad();const settings={};if(a.kind==='mail'){settings.host=clean(a.settings?.host,253).toLowerCase();if(!/^[a-z0-9.-]+$/.test(settings.host))bad();settings.port=a.settings.port??993;if(!Number.isInteger(settings.port)||settings.port<1||settings.port>65535)bad();settings.username=clean(a.settings.username,320);settings.preset=['gmail','icloud','outlook','custom'].includes(a.settings.preset)?a.settings.preset:'custom';}
 return {id:a.id,kind:a.kind,label:clean(a.label),settings,addedAt:Number.isFinite(a.addedAt)&&a.addedAt>=0?a.addedAt:0,lastSync:Number.isFinite(a.lastSync)&&a.lastSync>=0?a.lastSync:0,lastAttempt:Number.isFinite(a.lastAttempt)&&a.lastAttempt>=0?a.lastAttempt:0,retryAt:Number.isFinite(a.retryAt)&&a.retryAt>=0?a.retryAt:0,error:['Token rejected','Source unavailable','Mail unavailable'].includes(a.error)||/^GitHub rate limit · retry at \d\d:\d\d$/.test(a.error||'')?a.error:'',hint:typeof a.hint==='string'?a.hint.slice(0,253):'',...(typeof a.login==='string'?{login:clean(a.login,120)}:{})};
}
function create(c,{keyStore=keys,fetch:fetcher,allowPrivate=false,resolve=dns.lookup,imap=require('./imap').inbox,imapOptions={},origins=ORIGINS,now=Date.now}={}){
 if(c.profile?.incognito)throw Object.assign(Error('Accounts are unavailable in private windows'),{code:'incognito'});
 const P=c.profile,file=path.join(c.userData,'accounts.json'),cache=new Map(),groups=new Map(),sentAt=new Map(),fetchTrace=new Map(),listeners=new Set();let disposed=false,queue=Promise.resolve();
 const raw=readJson(file,256*1024);let accounts=[];if(raw&&raw.v!==1)throw Error('Account store is invalid; original retained');if(raw?.v===1){try{if(!Array.isArray(raw.accounts)||raw.accounts.length>40)bad();accounts=raw.accounts.map(metadata);if(new Set(accounts.map(a=>a.id)).size!==accounts.length)bad();}catch{throw Error('Account store is invalid; original retained');}}
 const write=()=>writePrivate(file,JSON.stringify({v:1,accounts}));
 const emit=()=>{c.sendToAll?.('settings','accounts:update',{});c.sendToAll?.('dashboard','dashboards:update',{});for(const f of listeners)f();};
 const serial=fn=>{const p=queue.then(fn);queue=p.catch(()=>{});return p;};
 const secret=async a=>{await keyStore.readyFor(P);return keyStore.get(slot(a),P);};
 const mailLookup=(host,options,done)=>{Promise.resolve(resolve(host,{all:true})).then(rows=>{if(!rows.length||!allowPrivate&&rows.some(r=>privateHost(r.address)))throw Error();if(options.all)done(null,rows);else done(null,rows[0].address,rows[0].family);}).catch(()=>done(Error('Mail unavailable')));};
 const mailOptions={lookup:mailLookup,...imapOptions};
 const safeJSON=r=>{try{return JSON.parse(r.text);}catch{throw Error('Source unavailable');}};
 async function api(a,route,body,extra={}){if(disposed||!accounts.includes(a))throw Error('Source unavailable');const token=await secret(a);if(!token)throw Error('Token rejected');const origin=origins[a.kind];if(!origin)bad();
  const url=new URL(route,origin);if(url.origin!==new URL(origin).origin)bad();if(a.kind==='17track'){const wait=Math.max(0,350-(Date.now()-(sentAt.get(a.id)||0)));if(wait)await new Promise(resolve=>setTimeout(resolve,wait));if(disposed||!accounts.includes(a))throw Error('Source unavailable');sentAt.set(a.id,Date.now());}const r=await request(url.href,{method:body?'POST':'GET',headers:{...(a.kind==='github'?{Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28',Accept:'application/vnd.github+json'}:a.kind==='linear'?{Authorization:token}:{'17token':token}),'Content-Type':'application/json',...extra},...(body?{body:JSON.stringify(body)}:{})},{fetch:fetcher,limit:1024*1024});
  fetchTrace.get(a.id)?.push(require('./w6-widget').fetchMeta(r.status,url.href));
  if(r.status===401)throw Error('Token rejected');if(a.kind==='github'&&(r.status===429||r.status===403&&r.headers.get('x-ratelimit-remaining')==='0')){const at=Number(r.headers.get('x-ratelimit-reset'))*1000||now()+3600000;const error=Error('GitHub rate limit · retry at '+new Date(at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false}));error.retryAt=at;throw error;}
  if(r.status===304)return r;if(r.status<200||r.status>=300)throw Error('Source unavailable');return {...r,json:safeJSON(r)};
 }
 async function validate(a,token){if(a.kind==='calendar'){const u=calendarURL(token,{allowPrivate});await publicHost(u.hostname,{allowPrivate,resolve});return {hint:u.host};}
  if(a.kind==='mail'){if(!allowPrivate&&privateHost(a.settings.host))bad();await publicHost(a.settings.host,{allowPrivate,resolve});await imap({...a.settings,password:token,limit:1},mailOptions);return {hint:'••••'};}
  if(a.kind==='17track')return {hint:'••••'+token.slice(-4)};
  // Validation uses a temporary in-memory credential; failed Adds never leave a key slot behind.
  const url=a.kind==='github'?origins.github+'/user':origins.linear+'/graphql';const r=await request(url,{method:a.kind==='github'?'GET':'POST',headers:{Authorization:a.kind==='github'?'Bearer '+token:token,...(a.kind==='github'?{'X-GitHub-Api-Version':'2022-11-28'}:{}),'Content-Type':'application/json'},...(a.kind==='linear'?{body:JSON.stringify({query:'query { viewer { name } }'})}:{})},{fetch:fetcher,limit:256*1024});
  if(r.status===401)throw Error('Token rejected');if(r.status!==200)throw Error('Source unavailable');const data=safeJSON(r),login=a.kind==='github'?data.login:data.data?.viewer?.name;if(data.errors||typeof login!=='string'||login.includes(token))throw Error('Token rejected');return {login:clean(login,120),hint:'••••'+token.slice(-4)};
 }
 async function add(input){return serial(async()=>{if(disposed||!input||!KINDS.includes(input.kind)||accounts.length>=40)bad();const token=clean(input.secret,8192);if(input.kind!=='calendar'&&(token.length<8||token.length>4096))bad();let a=metadata({id:crypto.randomUUID(),kind:input.kind,label:input.label,settings:input.settings,addedAt:now()});if([a.label,...Object.values(a.settings)].some(v=>typeof v==='string'&&v.includes(token)))bad();const info=await validate(a,token);a={...a,...info};await keyStore.readyFor(P);await keyStore.set(input.kind==='calendar'?calendarURL(token,{allowPrivate}).href:token,slot(a),{profile:P});accounts.push(a);try{write();}catch(e){accounts.pop();await keyStore.clear(slot(a),{profile:P});throw e;}emit();return {...a};});}
 const get=id=>accounts.find(a=>a.id===id);
 const invalidate=id=>{for(const key of cache.keys())if(key.startsWith(id+':'))cache.delete(key);groups.delete(id);};
 async function edit(id,patch){return serial(async()=>{const a=get(id);if(!a||!patch||Object.keys(patch).some(k=>!['label','secret'].includes(k)))bad();const label=patch.label===undefined?a.label:clean(patch.label);let info={};const current=await secret(a);if(current&&label.includes(current))bad();if(patch.secret!==undefined){const token=clean(patch.secret,8192);if(a.kind!=='calendar'&&(token.length<8||token.length>4096)||[label,...Object.values(a.settings)].some(v=>typeof v==='string'&&v.includes(token)))bad();info=await validate(a,token);await keyStore.set(a.kind==='calendar'?calendarURL(token,{allowPrivate}).href:token,slot(a),{profile:P});}
  Object.assign(a,{label,...info,error:patch.secret!==undefined?'':a.error});if(patch.secret!==undefined){invalidate(id);a.lastAttempt=0;a.retryAt=0;a.lastSync=0;}write();emit();return {...a};});}
 async function remove(id){return serial(async()=>{const a=get(id);if(!a)bad();await keyStore.clear(slot(a),{profile:P});accounts=accounts.filter(x=>x!==a);invalidate(id);write();emit();});}
 const bounded=(s,n=500)=>String(s||'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,n);
 const link=s=>{if(typeof s!=='string'||s.length>4096)return '';try{const u=new URL(s);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}};
 async function calendar(a){let u=calendarURL(await secret(a),{allowPrivate});const origin=u.origin;
  for(let redirects=0;redirects<=3;redirects++){await publicHost(u.hostname,{allowPrivate,resolve});if(disposed||!accounts.includes(a))throw Error('Source unavailable');const r=await request(u.href,{redirect:'manual',...(!allowPrivate?{validateIP:ip=>!!net.isIP(ip||'')&&!privateHost(ip)}:{})},{fetch:fetcher});fetchTrace.get(a.id)?.push(require('./w6-widget').fetchMeta(r.status,u.href));if([301,302,303,307,308].includes(r.status)){if(redirects===3)throw Error('Source unavailable');const next=calendarURL(new URL(r.headers.get('location'),u).href,{allowPrivate});if(next.origin!==origin)throw Error('Source unavailable');u=next;continue;}if(r.status!==200)throw Error('Source unavailable');return {events:await require('./ics').expandAsync(r.text,{now:now()})};}throw Error('Source unavailable');
 }
 async function github(a,config,prior){const items=[],etags={},responses={};
  const select=(route,json)=>route.startsWith('/search/')?{items:(json.items||[]).slice(0,20).map(x=>({title:bounded(x.title),repository_url:bounded(x.repository_url),number:x.number,html_url:link(x.html_url),created_at:bounded(x.created_at,80)}))}:route.includes('/pulls/')?{head:{sha:bounded(json.head?.sha,80)}}:route.endsWith('/status')?{state:bounded(json.state,40),total_count:Number(json.total_count)||0}:{check_runs:(json.check_runs||[]).slice(0,100).map(x=>({status:bounded(x.status,40),conclusion:bounded(x.conclusion,40)}))};
  const query=async route=>{const tag=prior?.etags?.[route],r=await api(a,route,null,tag?{'If-None-Match':tag}:{});const value=r.status===304?prior?.responses?.[route]:select(route,r.json);if(!value)throw Error('Source unavailable');etags[route]=r.headers.get('etag')||tag;responses[route]=value;return value;};
  const queries={reviews:'is:open is:pr review-requested:@me',checks:'is:open is:pr author:@me',assigned:'is:open assignee:@me'};
  for(const section of config.sections){const q=queries[section]+(config.repo?' repo:'+config.repo:'');const result=await query('/search/issues?per_page=20&q='+encodeURIComponent(q));for(const x of (result.items||[]).slice(0,20)){const repo=String(x.repository_url||'').replace(/^https:\/\/api.github.com\/repos\//,'');if(!/^[\w.-]+\/[\w.-]+$/.test(repo)||!Number.isInteger(x.number))continue;let state='';
   if(section==='checks'){const pr=await query('/repos/'+repo+'/pulls/'+x.number),sha=pr.head?.sha;if(!/^[a-f0-9]{40}$/i.test(sha))continue;const status=await query('/repos/'+repo+'/commits/'+sha+'/status'),checks=await query('/repos/'+repo+'/commits/'+sha+'/check-runs?per_page=100');const runs=checks.check_runs||[];state=['failure','error'].includes(status.state)||runs.some(c=>['failure','cancelled','timed_out','action_required','startup_failure'].includes(c.conclusion))?'failing':runs.some(c=>c.status!=='completed')||status.state==='pending'&&status.total_count>0?'pending':'passing';if(state!=='failing')continue;}
   items.push({title:bounded(x.title),detail:repo+'#'+x.number,section,state,url:link(x.html_url),at:Date.parse(x.created_at)||0});}}
  return {items,etags,responses};
 }
 async function linear(a,config){const r=await api(a,'/graphql',{query:'query { viewer { assignedIssues(first: 50, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { identifier title url priority createdAt state { name type } } } createdIssues(first: 50, filter: { state: { type: { eq: "started" } } }) { nodes { identifier title url priority createdAt state { name type } } } } }'});if(r.json.errors)throw Error('Source unavailable');const v=r.json.data?.viewer;if(!v)throw Error('Source unavailable');return {items:config.sections.flatMap(section=>(v[section==='assigned'?'assignedIssues':'createdIssues']?.nodes||[]).slice(0,50).map(x=>({title:bounded(x.title),detail:bounded(x.identifier,80),state:bounded(x.state?.name,80),priority:Number.isInteger(x.priority)&&x.priority>=0&&x.priority<=4?x.priority:0,section,url:link(x.url),at:Date.parse(x.createdAt)||0})))};}
 async function packages(a,config){const items=[];for(let at=0;at<config.items.length;at+=40){const numbers=config.items.slice(at,at+40).map(x=>({number:x.number}));const registered=await api(a,'/track/v2.2/register',numbers);if(registered.json.code!==0)throw Error('Source unavailable');const r=await api(a,'/track/v2.2/gettrackinfo',numbers);if(r.json.code!==0)throw Error('Source unavailable');items.push(...(r.json.data?.accepted||[]).slice(0,40).map(x=>({number:bounded(x.number,80),status:bounded(x.track_info?.latest_status?.status||x.track_info?.latest_event?.description||'In transit',200)})));}return {items};}
 function snapshot(id,config={}, {readOnly=false}={}){const a=get(id);if(!a)return {value:null,at:0,error:'Source unavailable'};
  const key=id+':'+JSON.stringify(config),old=cache.get(key)||{at:0,value:null,error:''},interval=MINUTES[a.kind]*60000;
  let group=groups.get(id);if(!group){group={attempt:a.lastAttempt||-Infinity,retryAt:a.retryAt||0,pending:false,requested:new Map()};if(!readOnly)groups.set(id,group);}
  // A displayed dashboard can ask for several views of one account. Coalesce them into one due sync cycle.
  if(!readOnly&&!disposed&&a.error!=='Token rejected'&&(group.pending||now()>=Math.max(group.attempt+interval,group.retryAt))){
   if(!cache.has(key)){if(cache.size>=256){const drop=[...cache].find(([,v])=>!v.pending);if(drop)cache.delete(drop[0]);}cache.set(key,old);}
   if(!old.pending){old.pending=true;group.requested.set(key,{old,config});}
   if(!group.pending){group.pending=true;group.attempt=now();a.lastAttempt=group.attempt;group.promise=Promise.resolve().then(async()=>{
    try{for(const [key,{old,config}]of group.requested){if(disposed||groups.get(id)!==group||!get(id))break;
     fetchTrace.set(a.id,[]);try{let value=a.kind==='calendar'?await calendar(a):a.kind==='github'?await github(a,config,old.value):a.kind==='linear'?await linear(a,config):a.kind==='mail'?(await publicHost(a.settings.host,{allowPrivate,resolve}),await imap({...a.settings,password:await secret(a),limit:10},mailOptions)):await packages(a,config);
      const token=await secret(a);if(token)value=typeof value==='string'?value.split(token).join('[private]'):JSON.parse(JSON.stringify(value,(_k,v)=>typeof v==='string'?(v.includes(token)&&['url','html_url','repository_url'].includes(_k)?'':v.split(token).join('[private]')):v));
      if(disposed||groups.get(id)!==group||cache.get(key)!==old)break;old.value=value;old.at=now();old.error='';group.retryAt=a.retryAt=0;a.error='';a.lastSync=old.at;
     }catch(e){if(disposed||groups.get(id)!==group||cache.get(key)!==old)break;old.error=e.message==='Token rejected'?'Token rejected':/^GitHub rate limit · retry at \d\d:\d\d$/.test(e.message)?e.message:a.kind==='mail'?'Mail unavailable':'Source unavailable';group.retryAt=a.retryAt=e.retryAt||0;a.error=old.error;if(a.error==='Token rejected'||group.retryAt)break;}finally{old.fetches=(fetchTrace.get(a.id)||[]).filter(Boolean).slice(-10);fetchTrace.delete(a.id);}
    }}finally{for(const {old}of group.requested.values())old.pending=false;group.requested.clear();group.pending=false;if(!disposed&&get(id)&&groups.get(id)===group){try{write();}catch{a.error='Source unavailable';}emit();}}
   });}
   old.promise=group.promise;
  }
  return {value:old.value,at:old.at,error:a.error||old.error,pending:old.pending,fetches:old.fetches||[]};
 }
 // §174: the newest unread mail of every mail account, fetched now (never cached here), for one-time codes the owner asks for.
 async function mailNow(limit=5){const out=[];for(const a of accounts.filter(a=>a.kind==='mail')){if(disposed)break;try{await publicHost(a.settings.host,{allowPrivate,resolve});out.push(...(await imap({...a.settings,password:await secret(a),limit},mailOptions)).messages);}catch{}}return out;}
 return {mailNow,list:()=>accounts.map(a=>({...a,settings:{...a.settings}})),get:id=>{const a=get(id);return a&&{...a,settings:{...a.settings}};},add,edit,remove,snapshot,async settled(){await Promise.all([...cache.values()].map(c=>c.promise));},onChange(fn){listeners.add(fn);return()=>listeners.delete(fn);},dispose(){disposed=true;cache.clear();groups.clear();listeners.clear();}};
}
const scoped=profiles.scoped(create);
function of(P){if(!P||P.incognito)throw Object.assign(Error('Accounts are unavailable in private windows'),{code:'incognito'});return scoped(P);}
function register(ctx){for (const ch of ['accounts:list','accounts:add','accounts:edit','accounts:remove']) ctx.handle(ch,async(p,{profile})=>{const verb=ch.slice(9);if(profile.incognito)return {ok:false,error:'incognito',message:'Accounts are unavailable in private windows'};
 try{const s=module.exports.of(profile);if(verb==='list')return {ok:true,accounts:s.list(),glyphs:require('./data/widget-glyphs.json')};if(verb==='add')return {ok:true,account:await s.add(p)};if(!ID.test(p.id))bad();if(verb==='edit')return {ok:true,account:await s.edit(p.id,p.patch)};await s.remove(p.id);return {ok:true};}catch(e){return {ok:false,error:e.code==='bad-input'?'bad-input':'unavailable',message:e.message==='Token rejected'?'Token rejected':e.code==='bad-input'?'Check the account details':'Could not update account'};}
 },['settings']);}
module.exports={KINDS,ID,slot,privateHost,calendarURL,publicHost,request,create,of,register};
