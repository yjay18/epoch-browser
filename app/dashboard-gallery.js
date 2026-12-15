// Gallery defaults come from the kit's source validation, never a renderer-supplied source or account secret.
'use strict';
const K=require('./widget-kit'),glyphs=require('./data/widget-glyphs.json');
const sources={clock:{kind:'live',data:'clock'},timer:{kind:'live',data:'timer'},countdown:{kind:'live',data:'countdown'},'time-until':{kind:'live',data:'time-until'},weather:{kind:'live',data:'weather'},note:{kind:'owner'},checklist:{kind:'owner'},list:{kind:'epoch',data:'history'},feed:{kind:'epoch',data:'tabs'},links:{kind:'epoch',data:'bookmarks'},stat:{kind:'epoch',data:'spend'}};
const descriptions={clock:'Local time and world clocks',timer:'A timer you can start and pause',countdown:'Count down to a moment','time-until':'Time left in your day',weather:'Weather for your chosen city',note:'Write a note',checklist:'Keep a short to-do list',list:'Recent browsing history',feed:'Open tabs in this space',links:'Saved bookmarks',stat:'Today’s AI spend',chart:'Chart data with chat',table:'Compare rows with chat',image:'Choose an image with chat',watch:'Watch a page with chat',ai:'Build a summary with chat',agenda:'Events from your calendars',queue:'Assigned work and reviews',mail:'Unread mail from your accounts',packages:'Keep track of deliveries',focus:'Make time for focused work',habit:'Keep your daily habits',capture:'Save a link or a thought',panels:'Your side panels at a glance',sites:'Where your browsing time goes',budget:'Spend and your monthly cap',plans:'What each plan has used',news:'Latest headlines',routines:'Your saved routines',downloads:'Recent downloads'};
const names={plans:'Plan usage',news:'News',panels:'Side panels',sites:'Time per site',budget:'AI budget',routines:'Routines',downloads:'Downloads',linear:'Linear queue','release-calendar':'Release calendar','reading-list':'Reading list'};
// Gallery previews draw these invented rows through the kit renderer; never profile data, sources or accounts.
const list=items=>({type:'list',data:{items:items.map(([title,meta])=>({title,meta}))}}),table=(columns,rows)=>({type:'table',data:{columns,rows}});
const SAMPLES={
 stat:{type:'stat',data:{value:'$1.84',label:'AI spend today'}},budget:{type:'stat',data:{value:'$6.20',label:'Of $20 this month'}},watch:{type:'stat',data:{value:249,label:'Price on the product page',previous:279}},
 chart:{type:'chart',data:{style:'bar',values:[3,5,4,7,6,8,5],labels:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],unit:'Hours',xLabel:'Day'}},sites:{type:'chart',data:{style:'bar',values:[42,31,18,12,7],labels:['Docs','Mail','News','Video','Shop'],unit:'Minutes',xLabel:'Site'}},
 table:table(['Team','Played','Points'],[['Northside','12','28'],['Harbour','12','27'],['Riverside','12','24']]),packages:table(['Parcel','Status'],[['Headphones','Out for delivery'],['Books','In transit']]),routines:table(['Routine','Next run'],[['Morning brief','Tomorrow 08:00'],['Weekly tidy','Sunday']]),
 list:list([['A quieter kind of internet','example.com · 09:40'],['Field notes from the coast','example.org · 09:12'],['How bridges are tested','example.net · Yesterday']]),
 feed:list([['Quarterly plan','docs.example.com'],['Release checklist','tasks.example.com'],['Team updates','mail.example.com']]),
 links:list([['Design system','design.example.com'],['Weekly metrics','metrics.example.com'],['Style guide','guide.example.com']]),
 agenda:list([['Design review','10:00 · 45 min'],['Lunch','12:30 · 1 h'],['Planning','15:00 · 30 min']]),
 queue:list([['Fix tab restore on relaunch','Review requested · #482'],['Tidy the settings copy','Assigned · #477']]),github:list([['Fix tab restore on relaunch','Review requested · #482'],['Tidy the settings copy','Assigned · #477']]),linear:list([['Ship the onboarding pass','In progress · EPO-118'],['Sort the bug backlog','Todo · EPO-121']]),
 mail:list([['Your order has shipped','Shop · 09:41'],['Notes from Tuesday','Studio · 08:15'],['Invoice for November','Accounts · Yesterday']]),
 capture:list([['Look into variable fonts','Thought · 10:02'],['A walk through the city','Link · 09:30']]),panels:list([['Notes','Left panel'],['Chat','Right panel']]),
 downloads:list([['quarterly-report.pdf','2.4 MB · Today'],['site-photos.zip','48 MB · Yesterday']]),'reading-list':list([['Making room for the things that matter','8 min read'],['An atlas of everyday things','5 min read']]),
 note:{type:'note',data:{text:'**Friday**\n- Review the frames\n- Send the draft to the team'}},ai:{type:'ai',data:{text:'The release moved to Friday, two reviews landed overnight and the build is green.'}},
 checklist:{type:'checklist',data:{items:[{text:'Book the venue',done:true},{text:'Draft the agenda',done:false},{text:'Send invites',done:false}]}},habit:{type:'checklist',data:{items:[{text:'Read 20 pages',done:true},{text:'Walk',done:true},{text:'Stretch',done:false}]}},
 timer:{type:'timer',data:{seconds:1500,running:false}},focus:{type:'timer',data:{seconds:1500,running:false}},countdown:{type:'countdown',data:{seconds:5400,running:false}},
 'time-until':{type:'time-until',data:{until:'17:30',label:'Work ends'}},clock:{type:'clock',data:{zones:['Europe/London','America/New_York']}},weather:{type:'weather',data:{text:'14° · Light rain'}},image:{type:'image',data:{url:'',alt:''}},
 carousel:{type:'carousel',data:{items:[{title:'Northern Lights',date:'2026-11-20',tags:['PS5']},{title:'Harbour Racing',date:'2026-12-02',tags:['Switch 2']},{title:'Quiet Rooms',date:'2026-12-09',tags:['PC']}]}}};
SAMPLES['release-calendar']=SAMPLES.carousel;
SAMPLES.plans=table(['Plan','Used','Left'],[['Claude','$41.20 · 21%','$158.80'],['OpenCode Go','€12.40 · 21%','€47.60'],['Command Code','€8.10 · 10%','€71.90']]);
SAMPLES.news=list([['Ferry service returns to the northern route','Harbour Times · 10 min'],['City opens its new library','The Ledger · 1 h'],['Rain eases before the weekend','Coast Post · 2 h']]);
// A headlines feed with no setup: a keyless news feed read by the recipe, told today's date like every recipe (166).
const NEWS='https://news.google.com/rss';
function news(space='home'){return K.widget({id:'gallery',type:'feed',title:'News',data:{items:[]},recipe:{urls:[NEWS],instructions:'Read the latest headlines, newest first, at most 12. For each give the title, the outlet and how long ago as meta, and the article URL. Use only facts and HTTP(S) URLs present in the feed; never invent a headline.',shape:'{items:[{title:string,meta?:string,url?:"http(s) URL"}]}'},schedule:60,space,grid:{x:0,y:0,w:4,h:2}});}
function checked(type,source,extra={}){try{const w=K.widget({id:'gallery',type,title:K.LABELS[type],data:K.defaults(type),grid:{x:0,y:0,w:4,h:1},...extra,source});return w.source&&!['recipe','watch','computed'].includes(w.source.kind)?w:null;}catch{return null;}}
function defaultType(type,registry,space='home'){
 let w;if(type==='carousel')return null;if(sources[type])w=checked(type,{...sources[type],...(sources[type].kind==='epoch'?{space}:{})});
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
 if(type==='news'){const {id,...spec}=news(space);return spec;}
 const w=K.TYPES.includes(type)?defaultType(type,registry,space):variants(registry).find(x=>x.key===type)?.spec;
 if(!w)return null;const {id,...spec}=w;return spec;
}
function catalog(registry){
 const defaults=new Map(K.TYPES.map(type=>[type,defaultType(type,registry)])),all=[...defaults].map(([key,spec])=>({key,spec})).concat(variants(registry,defaults),K.TYPES.includes('carousel')?[{key:'release-calendar',spec:require('./recipe-carousel').releaseCalendar()}]:[],K.TYPES.includes('feed')?[{key:'news',spec:news()}]:[]);
 return all.filter(({key,spec}) => require('./settings-store').aiOn() || spec && !spec.recipe && !['plans','budget','routines','stat','ai'].includes(key)).map(({key:type,spec})=>{const {id,...w}=spec||{},name=names[type]||K.LABELS[type]||type;return {type,name,description:['carousel','release-calendar','reading-list'].includes(type)?'':descriptions[type]||('Add '+name.toLowerCase()),glyph:glyphs[type]||glyphs[type==='queue'?'github':type==='mail'?'inbox':type==='packages'?'package':type]||glyphs.stat,chat:!spec,...(spec?{spec:w}:{}),...(SAMPLES[type]?{sample:SAMPLES[type]}:{})};});
}
function prefill(kind,registry){const entry=catalog(registry).find(x=>x.type===K.str(kind,20));if(!entry)K.bad('choose a widget from the gallery');return 'Add a '+entry.name.toLowerCase()+' widget to this dashboard';}
module.exports={catalog,defaultWidget,prefill,SAMPLES,NEWS};
