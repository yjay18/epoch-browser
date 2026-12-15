// Built-in snapshots share the same registry as connected widget sources. Values never replace definitions.
'use strict';
const K=require('./widget-kit');
const domain=url=>{try{return new URL(url).hostname;}catch{return '';}};
const labels={history:'History',bookmarks:'Bookmarks',downloads:'Downloads',spend:'AI spend',tabs:'Open tabs','reading-list':'Reading list'};
function epoch(P,w,{filter,tabs}={}){
 const s=w.source,space=s.space||'home';let items=[];
 if(s.data==='spend'){const t=require('./usage').profileSummary(P.id).today;return {data:{value:require('./pages/spend-words').spendTag(t),label:"Today's spend"}};}
 if(s.data==='history')items=require('./history').of(P).search('',{space,limit:100}).map(x=>({title:x.title,url:x.url,key:domain(x.url),meta:new Date(x.last).toLocaleString(),date:new Date(x.last).toISOString().slice(0,10)}));
 if(s.data==='reading-list')items=require('./reading-list').of(P).list().slice(0,60).map(x=>({title:x.title,url:x.url,date:new Date(x.at).toISOString().slice(0,10),meta:x.excerpt,tags:[x.read?'Read':'Unread'],key:domain(x.url)}));
 if(s.data==='bookmarks')items=require('./bookmarks').of(P).list(space).map(x=>({title:x.title,url:x.url,key:domain(x.url)}));
 if(s.data==='downloads')items=require('./downloads').of(P).list().slice(0,8).map(x=>({title:x.filename,meta:x.state,tags:[x.state],badge:x.filename.split('.').at(-1).slice(0,12).toUpperCase()}));
 if(s.data==='tabs')items=((tabs||require('./tabs').of(P)).listAll().spaces[space]?.tabs||[]).filter(x=>/^https?:/.test(x.url)).map(x=>({title:x.title,url:x.url,key:domain(x.url)}));
 const rows=items.filter(x=>!filter||x.key===filter.key).slice(0,w.type==='carousel'?60:s.data==='tabs'?20:8);
 return {data:K.data(w.type,w.type==='carousel'?require('./carousel-map').toCarousel('list',{items:rows}):{items:rows})};
}
function meta(w,now=Date.now()){
 const kind=w.source?.kind==='dot'?'epoch':w.source?.kind;if(!kind)return null;if(kind==='live'&&w.type!=='weather')return null;
 const updated=w.watch?(w.watch.updatedAt??w.watch.checkedAt):(w.runtime?.updatedAt??w.runtime?.checkedAt??0),error=w.runtime?.status==='paused'?'Paused at spending cap':w.runtime?.status==='refreshing'?'Refreshing…':w.runtime?.error;
 return {label:kind==='epoch'?labels[w.source.data]||'Epoch':kind==='live'?'Weather':kind==='owner'?'Your content':kind==='recipe'?'Recipe':kind==='computed'?'Lab':kind==='watch'?'Page watch':({calendar:'Calendar',github:'GitHub',linear:'Linear',mail:'Mail',packages:'Packages'}[kind]||K.LABELS[w.type]||'Source'),updatedAt:['epoch','owner'].includes(kind)?now:updated,staleAfter:kind==='epoch'?60000:Math.max(60000,(w.watch?.interval||w.schedule||30)*60000),...(error?{error:K.str(error,300),...(w.runtime?.status!=='refreshing'?{retry:true}:{})}:{})};
}
function install(registerSource){
 registerSource('epoch',{snapshot:(P,w,options)=>({...epoch(P,w,options),meta:meta(w)})});
 registerSource('owner',{snapshot:(_P,w)=>({data:w.data,meta:meta(w)})});
 registerSource('live',{refresh:async(P,w)=>{if(w.type==='weather')await require('./scene-info').refresh(P,{force:true});return {ok:true,...(w.type==='weather'?{fetches:require('./scene-info')._live.get(P.id)?.fetches||[]}: {})};},snapshot:(P,w,{readOnly=false}={})=>{if(w.type!=='weather')return {data:w.data};const v=require('./scene-info').weather(P,!readOnly);return {data:{text:v?.temp!=null?`${v.city} · ${v.temp}°${v.unit} · ${v.condition}`:v?'Weather unavailable':'Weather is off'},meta:{label:'Weather',updatedAt:require('./scene-info')._live.get(P.id)?.at||0,staleAfter:1800000,...(v?.temp==null?{error:v?'Weather unavailable':'Weather is off',retry:true}:{})}};}});
 for(const kind of ['recipe','watch','computed'])registerSource(kind,{snapshot:(_P,w)=>({data:w.data,meta:meta(w)}),refresh:(P,w,options)=>require('./widget-service').refresh(P,w.id,options)});
}
module.exports={install,meta,domain};
