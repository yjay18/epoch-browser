// Recipe-only media outline: tainted URLs and nearby text, without additional page requests.
'use strict';
const URL='https://www.gamespot.com/articles/2026-upcoming-games-release-schedule/1100-6534941/';
const SHAPE='{items:[{title:string,subtitle?:string,date?:"YYYY-MM-DD",image?:"http(s) URL",tags?:string[],url?:"http(s) URL",video?:"http(s) URL",badge?:string}],aspect:"3:4"}';
function releaseCalendar(space='home'){
 const K=require('./widget-kit');return K.widget({id:'gallery',type:'carousel',title:'Release calendar',data:{items:[]},recipe:{urls:[URL],instructions:'Read upcoming video game releases from today onward, ordered by release date, at most 60. Extract title, exact release date when known, all platforms as tags, cover image, game page URL and trailer URL when present. Use only facts and HTTP(S) URLs present in the page. Omit missing images or trailers; do not invent URLs. Keep uncertain dates as source text.',shape:SHAPE},schedule:1440,space,grid:{x:0,y:0,w:12,h:1}});
}
function mediaOutline(selector){
 const safe=v=>{if(!v)return null;try{const u=new URL(v,location.href);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password&&u.href.length<=2048?u.href:null;}catch{return null;}};
 const scope=selector?document.querySelector(selector):document;if(!scope)return [];
 return [...scope.querySelectorAll('img,a,video,source')].filter(e=>!e.closest('form,fieldset,[data-sensitive],script,style,noscript,iframe,[contenteditable]')).slice(0,300).map(e=>{
  const image=e.localName==='img'?safe(e.currentSrc||e.getAttribute('src')||e.getAttribute('data-src')):null,url=e.localName==='a'?safe(e.href):null,video=['video','source'].includes(e.localName)?safe(e.src):null;
  const text=String(e.getAttribute('alt')||e.textContent||e.closest('tr,article,li,figure')?.textContent||'').replace(/\s+/g,' ').trim().slice(0,300);
  return {text:/\b(?:password|cvv|security.code)\s*[:=]|(?:\d[ -]?){13,19}|\b(?:sk-|gsk_|fw_|hf_)[A-Za-z0-9_-]{20,}/i.test(text)?'':text,...(image?{image}:{}),...(url?{url}:{}),...(video?{video}:{})};
 }).filter(x=>x.image||x.url||x.video);
}
const script=selector=>'('+mediaOutline.toString()+')('+JSON.stringify(selector||'')+')';
module.exports={URL,SHAPE,releaseCalendar,script,enrich:(P,data,signal,options)=>require('./recipe-covers').enrich(P,data,signal,options)};
