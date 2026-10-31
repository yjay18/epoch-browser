// Ephemeral snapshot keys and filters. The registered main-process source has already parsed its account data.
'use strict';
const K=require('./widget-kit');
function keyed(w,value,filter){
 if(!value?.data)return value;const data={...value.data};let local=value.local&&{...value.local};
 if(w.type==='queue')data.items=(data.items||[]).map(x=>{const repo=x.key||x.repo||String(x.detail||'').replace(/#\d+$/,'');return /^[\w.-]+\/[\w.-]+$/.test(repo)?{...x,key:repo}:x;});
 if(filter){if(data.items&&['list','feed','links','queue'].includes(w.type))data.items=data.items.filter(x=>x.key===filter.key);if(data.events)data.events=data.events.filter(x=>x.key===filter.key);
  if(w.source?.data==='sites'){const rows=(local?.rows||[]).filter(([host])=>host===filter.key);local={...local,rows,total:rows.reduce((n,[,sec])=>n+sec,0)};data.values=rows.map(([,sec])=>Math.round(sec/60));data.labels=rows.map(([host])=>host);if(w.type==='table'){data.rows=(data.rows||[]).filter(row=>row[0]===filter.key);if(data.rowKeys)data.rowKeys=data.rowKeys.filter(key=>key===filter.key);}}
 }
 return {...value,data,...(local?{local}:{})};
}
function snapshot(handler,P,w,options){
 if(w.type!=='agenda'||!w.data.accounts?.length)return handler.snapshot(P,w,options);
 const accounts=w.data.accounts.filter(id=>!options.filter||id===options.filter.key),values=accounts.map(id=>handler.snapshot(P,{...w,data:{...w.data,accounts:[id]}},options));
 const combine=results=>{const events=results.flatMap((r,i)=>(r?.data?.events||[]).map(e=>({...e,key:e.key||accounts[i],keyLabel:r.meta?.label||'Calendar'}))).sort((a,b)=>a.start-b.start).slice(0,500),meta=results[0]?.meta,error=results.find(r=>r.meta?.error)?.meta;return {...results[0],data:{...w.data,events},...(meta?{meta:{...meta,label:results.length===1?meta.label:'Calendars',updatedAt:Math.min(...results.map(r=>r.meta?.updatedAt||0)),...(error?{error:error.error,retry:error.retry}:{})}}:{})};};
 return values.some(v=>v?.then)?Promise.all(values).then(combine):combine(values);
}
function bounded(value){if(!K.plain(value)||Buffer.byteLength(JSON.stringify(value),'utf8')>2*1024*1024)K.bad('invalid source snapshot');return JSON.parse(JSON.stringify(value));}
module.exports={keyed,snapshot,bounded};
