// Bounded iCalendar expansion. Wall-clock recurrence keeps its named zone through daylight-saving changes.
'use strict';
const DAY=86400000, DAYS=['SU','MO','TU','WE','TH','FR','SA'];
const WINDOWS={'GMT Standard Time':'Europe/London','Eastern Standard Time':'America/New_York','Central Standard Time':'America/Chicago','Mountain Standard Time':'America/Denver','Pacific Standard Time':'America/Los_Angeles','India Standard Time':'Asia/Kolkata','W. Europe Standard Time':'Europe/Berlin','Romance Standard Time':'Europe/Paris','AUS Eastern Standard Time':'Australia/Sydney','China Standard Time':'Asia/Shanghai','Singapore Standard Time':'Asia/Singapore','Tokyo Standard Time':'Asia/Tokyo','Korea Standard Time':'Asia/Seoul','New Zealand Standard Time':'Pacific/Auckland','Russian Standard Time':'Europe/Moscow','South Africa Standard Time':'Africa/Johannesburg','Arab Standard Time':'Asia/Riyadh','Arabian Standard Time':'Asia/Dubai','Central Europe Standard Time':'Europe/Budapest','Israel Standard Time':'Asia/Jerusalem','UTC':'UTC'};
const fail=()=>{throw Error('Calendar format unavailable');};
const text=s=>String(s||'').replace(/\\[nN]/g,'\n').replace(/\\([,;\\])/g,'$1').slice(0,2000);
function zone(s){s=WINDOWS[s]||s;try{return new Intl.DateTimeFormat('en',{timeZone:s}).resolvedOptions().timeZone;}catch{fail();}}
function wall(ms,z){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:z,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(ms).map(p=>[p.type,p.value]));return [Number(p.year),Number(p.month),Number(p.day),Number(p.hour),Number(p.minute),Number(p.second)];}
const serial=p=>Date.UTC(p[0],p[1]-1,p[2],p[3]||0,p[4]||0,p[5]||0);
function epoch(p,z){let n=serial(p);for(let i=0;i<4;i++){const d=serial(p)-serial(wall(n,z));if(!d)return n;n+=d;}return n;}
function date(value,params={},local='UTC'){
 const m=/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value);if(!m)fail();
 const p=m.slice(1,7).map(x=>Number(x||0)),z=zone(m[7]?'UTC':params.TZID||local),allDay=!m[4];
 if(p[1]<1||p[1]>12||p[2]<1||p[2]>new Date(Date.UTC(p[0],p[1],0)).getUTCDate()||p[3]>23||p[4]>59||p[5]>59)fail();
 return {p,z,allDay,ms:epoch(p,z)};
}
function duration(s){const m=/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s||'');if(!m)fail();return ((+m[1]||0)*7*86400+(+m[2]||0)*86400+(+m[3]||0)*3600+(+m[4]||0)*60+(+m[5]||0))*1000;}
function parse(input,local){if(typeof input!=='string'||Buffer.byteLength(input)>5*1024*1024)fail();const events=[];let e=null,depth=0;
 for(const line of input.replace(/\r?\n[ \t]/g,'').split(/\r?\n/)){
  if(line==='BEGIN:VEVENT'){if(events.length>=20000)fail();e={};depth=0;continue;}if(!e)continue;
  if(line==='END:VEVENT'){events.push(e);e=null;continue;}if(line.startsWith('BEGIN:')){depth++;continue;}if(line.startsWith('END:')){depth--;continue;}if(depth)continue;
  const at=line.indexOf(':');if(at<0)continue;const [key,...ps]=line.slice(0,at).split(';'),params={};for(const p of ps){const i=p.indexOf('=');if(i>0)params[p.slice(0,i).toUpperCase()]=p.slice(i+1).replace(/^"|"$/g,'');}
  const prop={value:line.slice(at+1),params};(e[key.toUpperCase()]||=[]).push(prop);
 }
 return events.filter(e=>e.DTSTART||e['RECURRENCE-ID']&&e.STATUS?.[0]?.value==='CANCELLED').map(e=>{const get=k=>e[k]?.[0]?.value||'';if(get('UID').length>512||get('RRULE').length>1024)fail();const start=date(get('DTSTART')||get('RECURRENCE-ID'),(e.DTSTART||e['RECURRENCE-ID'])[0].params,local),end=e.DTEND?date(get('DTEND'),e.DTEND[0].params,local):null;
  let url=get('URL')||((text(get('DESCRIPTION')).match(/https?:\/\/[^\s<>]+/)||[])[0]||'');try{if(url.length>4096)throw Error();const u=new URL(url);url=['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{url='';}
  if(end&&(end.ms<start.ms||end.allDay!==start.allDay))fail();
  const wallDays=start.allDay?(end?(Date.UTC(end.p[0],end.p[1]-1,end.p[2])-Date.UTC(start.p[0],start.p[1]-1,start.p[2]))/DAY:e.DURATION?duration(get('DURATION'))/DAY:1):undefined;if(wallDays!==undefined&&(!Number.isInteger(wallDays)||wallDays<1))fail();
  return {uid:get('UID'),title:text(get('SUMMARY'))||'Untitled event',location:text(get('LOCATION')),url,start,...(wallDays!==undefined?{wallDays}:{}),length:end?Math.max(0,end.ms-start.ms):e.DURATION?duration(get('DURATION')):start.allDay?DAY:0,rule:get('RRULE'),cancelled:get('STATUS')==='CANCELLED',rid:e['RECURRENCE-ID']?date(get('RECURRENCE-ID'),e['RECURRENCE-ID'][0].params,local).ms:null,exclude:new Set((e.EXDATE||[]).flatMap(p=>p.value.split(',').map(v=>date(v,p.params,local).ms)))};
 });
}
function rule(raw){const r=Object.fromEntries(raw.split(';').map(x=>x.split('=')));if(r.WKST&&!DAYS.includes(r.WKST))fail();if(!['DAILY','WEEKLY','MONTHLY','YEARLY'].includes(r.FREQ))fail();for(const k of Object.keys(r))if(!['FREQ','INTERVAL','COUNT','UNTIL','BYDAY','BYMONTHDAY','BYMONTH','WKST'].includes(k))fail();
 const integer=(s,max)=>/^\d+$/.test(s)&&+s>0&&+s<=max?+s:fail();
 const list=(s,lo,hi)=>s?s.split(',').map(x=>/^-?\d+$/.test(x)&&+x!==0&&+x>=lo&&+x<=hi?+x:fail()):null;
 return {...r,interval:r.INTERVAL?integer(r.INTERVAL,1000):1,count:r.COUNT?integer(r.COUNT,1000000):Infinity,months:list(r.BYMONTH,1,12),monthDays:list(r.BYMONTHDAY,-31,31),weekStart:r.WKST?DAYS.indexOf(r.WKST):1,byDay:r.BYDAY?r.BYDAY.split(',').map(s=>{const m=/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(s);if(!m||m[1]&&(!+m[1]||Math.abs(+m[1])>53))fail();return {n:m[1]?+m[1]:null,day:DAYS.indexOf(m[2])};}):null};
}
function matches(p,start,r){const t=Date.UTC(p[0],p[1]-1,p[2]),s=Date.UTC(start[0],start[1]-1,start[2]),d=new Date(t),dow=d.getUTCDay(),diff=(t-s)/DAY,months=(p[0]-start[0])*12+p[1]-start[1];
 if(r.FREQ==='DAILY'&&diff%r.interval)return false;
 if(r.FREQ==='WEEKLY'){const offset=(new Date(s).getUTCDay()-r.weekStart+7)%7;if(Math.floor((diff+offset)/7)%r.interval)return false;}
 if(r.FREQ==='MONTHLY'&&months%r.interval||r.FREQ==='YEARLY'&&(p[0]-start[0])%r.interval)return false;
 if(r.months&&!r.months.includes(p[1]))return false;
 const last=new Date(Date.UTC(p[0],p[1],0)).getUTCDate();if(r.monthDays&&!r.monthDays.some(n=>p[2]===(n<0?last+n+1:n)))return false;
 if(r.byDay&&!r.byDay.some(x=>{if(x.day!==dow)return false;if(!x.n||r.FREQ==='DAILY'||r.FREQ==='WEEKLY')return true;
  const year=r.FREQ==='YEARLY'&&!r.months,first=year?Date.UTC(p[0],0,1):Date.UTC(p[0],p[1]-1,1),end=year?Date.UTC(p[0]+1,0,1)-DAY:Date.UTC(p[0],p[1],0);
  return x.n>0?Math.floor((t-first)/DAY/7)+1===x.n:-(Math.floor((end-t)/DAY/7)+1)===x.n;
 }))return false;
 if(r.FREQ==='WEEKLY'&&!r.byDay&&dow!==new Date(s).getUTCDay())return false;
 if(['MONTHLY','YEARLY'].includes(r.FREQ)&&!r.byDay&&!r.monthDays&&p[2]!==start[2])return false;
 if(r.FREQ==='YEARLY'&&!r.months&&!r.byDay&&!r.monthDays&&p[1]!==start[1])return false;
 return true;
}
function expand(input,{now=Date.now(),days=14,timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone}={}){
 if(!Number.isInteger(days)||days<1||days>14)fail();timeZone=zone(timeZone);const today=wall(now,timeZone);today.splice(3,3,0,0,0);const from=epoch(today,timeZone),until=epoch([today[0],today[1],today[2]+days,0,0,0],timeZone),events=parse(input,timeZone),out=[],overrides=new Map();
 for(const e of events)if(e.rid!==null)overrides.set(e.uid+':'+e.rid,e);
 const add=(e,ms)=>{const p=e.wallDays!==undefined?wall(ms,e.start.z):null,end=p?epoch([p[0],p[1],p[2]+e.wallDays,0,0,0],e.start.z):ms+e.length;if(e.cancelled||ms>=until||end<=from&&ms<from)return;out.push({id:e.uid+':'+ms,title:e.title,location:e.location,url:e.url,start:ms,end,allDay:e.start.allDay});if(out.length>500){out.sort((a,b)=>a.start-b.start);out.pop();}};
 for(const e of events){if(e.rid!==null||e.cancelled)continue;
  const emit=ms=>{const key=e.uid+':'+ms,o=overrides.get(key);if(o){overrides.delete(key);add(o,o.start.ms);}else if(!e.exclude.has(ms))add(e,ms);};
  if(!e.rule){emit(e.start.ms);continue;}const r=rule(e.rule),limit=r.UNTIL?date(r.UNTIL,{},e.start.z).ms:Infinity;let count=0,iterations=0;
  for(let d=Math.max(Date.UTC(e.start.p[0],e.start.p[1]-1,e.start.p[2]),r.count===Infinity?from-e.length-2*DAY:-Infinity);d<until+DAY;d+=DAY){if(++iterations>200000)fail();const v=new Date(d),p=[v.getUTCFullYear(),v.getUTCMonth()+1,v.getUTCDate(),...e.start.p.slice(3)],ms=epoch(p,e.start.z);if(ms>limit)break;if(!matches(p,e.start.p,r))continue;if(++count>r.count)break;emit(ms);}
 }
 for(const e of overrides.values())add(e,e.start.ms);
 return out.sort((a,b)=>a.start-b.start);
}
// Large or hostile feeds cannot hold Electron's main thread while they expand.
function expandAsync(input,options={}){const {Worker}=require('node:worker_threads');return new Promise((resolve,reject)=>{const worker=new Worker(__filename,{workerData:{input,options},resourceLimits:{maxOldGenerationSizeMb:64}});const timer=setTimeout(()=>{worker.terminate();reject(Error('Calendar format unavailable'));},5000);worker.once('message',r=>{clearTimeout(timer);worker.terminate();r.events?resolve(r.events):reject(Error('Calendar format unavailable'));});worker.once('error',()=>{clearTimeout(timer);reject(Error('Calendar format unavailable'));});worker.once('exit',()=>{clearTimeout(timer);reject(Error('Calendar format unavailable'));});});}
module.exports={expand,expandAsync,parse,date,wall,epoch,zone,duration};
const {isMainThread,workerData,parentPort}=require('node:worker_threads');
if(!isMainThread&&workerData?.input){try{parentPort.postMessage({events:expand(workerData.input,workerData.options)});}catch{parentPort.postMessage({error:true});}}
