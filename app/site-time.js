// Foreground dwell only. A minute journal bounds writes; idle/lock never backfill time.
'use strict';
const path=require('node:path'),profiles=require('./profiles'),{readJson,writePrivate}=require('./store');
const DAY=86400000,day=at=>{const d=new Date(at);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');};
function create(P,{now=()=>Date.now(),site=url=>require('./agent').siteOf(url)}={}){
 const file=P.incognito||!P.dir?null:path.join(P.dir,'site-time.json'),raw=file&&readJson(file,2*1024*1024);let days={},last=null,dirty=false,written=0;
 if(raw?.v===1&&raw.days&&typeof raw.days==='object')for(const [date,sites]of Object.entries(raw.days).slice(-90))if(/^\d{4}-\d{2}-\d{2}$/.test(date)&&sites&&typeof sites==='object')days[date]=Object.fromEntries(Object.entries(sites).slice(0,500).filter(([host,seconds])=>site('https://'+host)===host&&Number.isFinite(seconds)&&seconds>=0&&seconds<=86400));
 const prune=()=>{const cutoff=day(now()-89*DAY);days=Object.fromEntries(Object.entries(days).filter(([d])=>d>=cutoff).sort().slice(-90));while(Buffer.byteLength(JSON.stringify(days))>1900*1024){const oldest=Object.keys(days)[0];if(Object.keys(days).length>1)delete days[oldest];else {const sites=days[oldest];delete sites[Object.keys(sites)[0]];}}};
 const api={sample({url,focused=false,active=false,idle=0,locked=false,enabled=false,incognito=P.incognito}={}){const at=now(),host=focused&&active&&idle<120&&!locked&&enabled&&!incognito?site(url):'';
   if(host&&last?.host===host&&at>=last.at&&at-last.at<=15000){let from=last.at;while(from<at){const d=new Date(from),next=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1).getTime(),to=Math.min(next,at),bucket=days[day(from)]||={};if(Object.hasOwn(bucket,host)||Object.keys(bucket).length<500)bucket[host]=Math.min(86400,(bucket[host]||0)+(to-from)/1000);from=to;}dirty=true;}
   last=host?{at,host}:null;if(at-written>=60000)api.flush();}, // §211: the size check runs on flush (a minute), not every second
  week(){prune();const d=new Date(now());d.setDate(d.getDate()-(d.getDay()+6)%7);const start=day(d.getTime()),totals={};for(const [date,sites]of Object.entries(days))if(date>=start)for(const [host,sec]of Object.entries(sites))totals[host]=(totals[host]||0)+sec;const rows=Object.entries(totals).sort((a,b)=>b[1]-a[1]);return {total:rows.reduce((n,[,s])=>n+s,0),rows:rows.slice(0,8)};},
  flush(){
    if(!dirty||!file)return true;
    prune();written=now();
    try {if(writePrivate(file,JSON.stringify({v:1,days}))===false)return false;}
    catch {return false;}
    dirty=false;return true;
  },
  clear(){
    if(file&&writePrivate(file,JSON.stringify({v:1,days:{}}))===false)return false;
    days={};last=null;dirty=false;written=now();return true;
  },reset(){last=null;},dispose(){api.flush();}};return api;
}
const of=profiles.scoped(c=>create(c.profile));let context;
function enabled(P){return !P.incognito&&require('./settings-store').of(P).get('siteTime').enabled;}
function activate(P){if(!P.incognito){const s=require('./settings-store').of(P),v=s.get('siteTime');if(!v.offered)s.set('siteTime',{enabled:true,offered:true});}}
function clear(P){if(P?.dir&&!P.incognito)return of(P).clear();}
function register(c){context=c;const {powerMonitor}=require('electron');let locked=false;powerMonitor.on('lock-screen',()=>{locked=true;for(const P of profiles.list())if(of.has(P.id))of(P).reset();});powerMonitor.on('unlock-screen',()=>{locked=false;});
 const tick=()=>{for(const P of profiles.list())if(profiles.isUnlocked(P)){const W=(context.windowsOf?.(P)||[profiles.windowOf(P)]).find(W=>W?.win.isFocused()),m=W?.tabs,id=m?.activeId(),wc=id&&m.wcOf(id);let url=wc?.getURL()||'',focused=!!W?.win.isFocused();for(const r of require('./site-apps').live.values())if(r.profile.id===P.id&&r.win.isFocused()){url=r.view.webContents.getURL();focused=true;}of(P).sample({url,focused,active:!!url,idle:powerMonitor.getSystemIdleTime(),locked,enabled:enabled(P)});}};
 const timer=setInterval(tick,1000);timer.unref();c.app?.on('before-quit',()=>{clearInterval(timer);for(const P of profiles.list())if(of.has(P.id))of(P).flush();});
}
module.exports={day,create,of,enabled,activate,clear,register};
