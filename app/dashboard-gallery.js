// Gallery defaults come from the kit's source validation, never a renderer-supplied source or account secret.
'use strict';
const K=require('./widget-kit'),glyphs=require('./data/widget-glyphs.json');
const sources={clock:{kind:'live',data:'clock'},timer:{kind:'live',data:'timer'},countdown:{kind:'live',data:'countdown'},'time-until':{kind:'live',data:'time-until'},weather:{kind:'live',data:'weather'},note:{kind:'owner'},checklist:{kind:'owner'},list:{kind:'dot',data:'history'},feed:{kind:'dot',data:'tabs'},links:{kind:'dot',data:'bookmarks'},stat:{kind:'dot',data:'spend'}};
const descriptions={clock:'Local time and world clocks',timer:'A timer you can start and pause',countdown:'Count down to a moment','time-until':'Time left in your day',weather:'Weather for your chosen city',note:'Write a note',checklist:'Keep a short to-do list',list:'Recent browsing history',feed:'Open tabs in this space',links:'Saved bookmarks',stat:'Today’s AI spend',chart:'Chart data with chat',table:'Compare rows with chat',image:'Choose an image with chat',watch:'Watch a page with chat',ai:'Build a summary with chat',agenda:'Events from your calendars',queue:'Assigned work and reviews',mail:'Unread mail from your accounts',packages:'Keep track of deliveries',focus:'Make time for focused work',habit:'Keep your daily habits',capture:'Save a link or a thought',panels:'Your side panels at a glance',sites:'Where your browsing time goes',budget:'Spend and your monthly cap',routines:'Your saved routines',downloads:'Recent downloads'};
const names={panels:'Side panels',sites:'Time per site',budget:'AI budget',routines:'Routines',downloads:'Downloads',linear:'Linear queue','release-calendar':'Release calendar','reading-list':'Reading list'};
function checked(type,source,extra={}){try{const w=K.widget({id:'gallery',type,title:K.LABELS[type],data:K.defaults(type),grid:{x:0,y:0,w:4,h:1},...extra,source});return w.source&&!['recipe','watch','computed'].includes(w.source.kind)?w:null;}catch{return null;}}
function defaultType(type,registry,space='home'){
 let w;if(type==='carousel')return null;if(sources[type])w=checked(type,{...sources[type],...(sources[type].kind==='dot'?{space}:{})});
 else for(const kind of registry.keys()){w=checked(type,{kind});if(w)break;}
 return w;
}
function variants(registry,defaults=new Map(K.TYPES.map(type=>[type,defaultType(type,registry)]))){
 const out=[];
 for(const key of Object.keys(glyphs).filter(k=>!K.TYPES.includes(k))){let spec;for(const type of K.TYPES){for(const kind of registry.keys()){const w=checked(type,{kind,data:key});if(w?.source?.data===key){spec=w;break;}}if(spec)break;}if(spec)out.push({key,spec:{...spec,title:names[key]||key[0].toUpperCase()+key.slice(1)}});}
 // One kit type can have several source kinds (GitHub and Linear queues).
 for(const kind of registry.keys())for(const type of K.TYPES){const spec=checked(type,{kind});if(spec&&JSON.stringify(spec.source)!==JSON.stringify(defaults.get(type)?.source)&&!out.some(x=>x.key===kind)&&!K.TYPES.includes(kind))out.push({key:kind,spec:{...spec,title:names[kind]||kind[0].toUpperCase()+kind.slice(1)}});}
 return out;
}
function defaultWidget(type,registry,space='home'){
 if(type==='release-calendar'){const {id,...spec}=require('./recipe-carousel').releaseCalendar(space);return spec;}
 const w=K.TYPES.includes(type)?defaultType(type,registry,space):variants(registry).find(x=>x.key===type)?.spec;
 if(!w)return null;const {id,...spec}=w;return spec;
}
function catalog(registry){
 const defaults=new Map(K.TYPES.map(type=>[type,defaultType(type,registry)])),all=[...defaults].map(([key,spec])=>({key,spec})).concat(variants(registry,defaults),K.TYPES.includes('carousel')?[{key:'release-calendar',spec:require('./recipe-carousel').releaseCalendar()}]:[]);
 return all.map(({key:type,spec})=>{const {id,...w}=spec||{},name=names[type]||K.LABELS[type]||type;return {type,name,description:['carousel','release-calendar','reading-list'].includes(type)?'':descriptions[type]||('Add '+name.toLowerCase()),glyph:glyphs[type]||glyphs[type==='queue'?'github':type==='mail'?'inbox':type==='packages'?'package':type]||glyphs.stat,chat:!spec,...(spec?{spec:w}:{})};});
}
function prefill(kind,registry){const entry=catalog(registry).find(x=>x.type===K.str(kind,20));if(!entry)K.bad('choose a widget from the gallery');return 'Add a '+entry.name.toLowerCase()+' widget to this dashboard';}
module.exports={catalog,defaultWidget,prefill};
