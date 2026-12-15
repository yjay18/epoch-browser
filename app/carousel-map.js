// Display adapters leave source data untouched, so switching back never needs a refresh.
(function(root){
 'use strict';
 const normal=s=>String(s).toLowerCase().replace(/[^a-z0-9]/g,'');
 const aliases={title:['title','game','name','movie','episode','book'],date:['date','releasedate','release','published','publishedat','added'],tags:['tags','platforms','platform','categories'],image:['image','cover','coverimage','poster','thumbnail'],url:['url','link','website'],video:['video','trailer','trailerurl'],subtitle:['subtitle','description','meta'],badge:['badge','status']};
 function columns(data){return Object.fromEntries(Object.entries(aliases).map(([key,names])=>[key,(data.columns||[]).findIndex(x=>names.includes(normal(x)))]));}
 const tags=v=>Array.isArray(v)?v:typeof v==='string'?v.split(/\s*[,;/]\s*/).filter(Boolean):[];
 function toCarousel(type,data){
  if(type==='carousel')return data;
  if(type==='table'){
   const map=columns(data);
   return {items:(data.rows||[]).slice(0,60).map(row=>Object.fromEntries(Object.entries(map).filter(([,i])=>i>=0).map(([k,i])=>[k,k==='tags'?tags(row[i]):String(row[i]??'')])))};
  }
  return {items:(data.items||[]).slice(0,60).map(x=>({...x,subtitle:x.subtitle||x.meta||'',tags:tags(x.tags)}))};
 }
 function toTable(data){return {columns:['Title','Date','Tags','Image','Link','Video','Subtitle','Badge'],rows:data.items.map(x=>[x.title,x.date||'',(x.tags||[]).join(', '),x.image||'',x.url||'',x.video||'',x.subtitle||'',x.badge||''])};}
 function view(type,data,value,reverse=false){
  if(type!=='table'||!value)return value;const map=columns(data);
  const column=c=>{if(reverse){const index=map[c];return index>=0?index:c;}const index=typeof c==='number'||/^\d+$/.test(String(c))?Number(c):data.columns.findIndex(x=>normal(x)===normal(c));return Object.entries(map).find(([,i])=>i>=0&&i===index)?.[0]||c;};
  const entry=x=>({...x,column:column(x.column)}),out={...value};
  for(const key of ['filters','highlights','columns','formats'])if(Array.isArray(value[key]))out[key]=value[key].map(entry);
  for(const key of ['sort','groupBy'])if(value[key])out[key]=entry(value[key]);return out;
 }
 function presentation(w){
  const type=w.display||w.type;
  if(type==='carousel')return {...w,type,data:toCarousel(w.type,w.data),view:view(w.type,w.data,w.view)};
  if(type==='table'&&w.type!=='table'){const data=toTable(toCarousel(w.type,w.data));return {...w,type,data,view:view('table',data,w.view,true)};}
  return w;
 }
 function sourceView(w,value){
  if(w.display==='carousel')return view(w.type,w.data,value,true);
  if(w.display==='table'&&w.type!=='table')return view('table',toTable(toCarousel(w.type,w.data)),value);
  return value;
 }
 function canSwitch(w){if(w.type==='carousel')return true;if(w.type==='table'){const m=columns(w.data);return m.title>=0&&m.date>=0&&(w.data.rows||[]).length<=60;}return ['list','feed','links'].includes(w.type)&&(w.data.items||[]).length<=60&&!!w.data.items?.length&&w.data.items.every(x=>x.title&&x.date);}
 function display(w,value){if(!['carousel','table'].includes(value)||!canSwitch(w))throw Object.assign(new Error('Choose a table or list with titles and dates'),{code:'bad-input'});const K=typeof module!=='undefined'?require('./widget-kit'):root.EpochWidgets;K.data('carousel',toCarousel(w.type,w.data));return value;}
 const api={columns,tags,toCarousel,toTable,view,canSwitch,display,presentation,sourceView};
 if(typeof module!=='undefined')module.exports=api;else root.EpochCarouselMap=api;
})(typeof globalThis!=='undefined'?globalThis:this);
