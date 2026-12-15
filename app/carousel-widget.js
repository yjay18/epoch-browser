// Bounded data and DOM-only carousel rendering, shared by Node and the trusted dashboard.
(function(root){
 'use strict';
 function fields(x,K){
  const item={};
  for(const [key,max]of [['subtitle',500],['date',100],['badge',80]])if(x[key]!==undefined)item[key]=K.str(x[key],max);
  for(const key of ['image','video'])if(x[key]!==undefined&&x[key]!=='')item[key]=K.url(x[key]);
  if(x.tags!==undefined)item.tags=K.array(x.tags,12).map(t=>K.str(t,80));
  return item;
 }
 function data(d,K){
  const out={items:K.array(d.items??[],60).map(x=>{
   if(!K.plain(x)||typeof x.title!=='string'||!x.title.trim())K.bad('a carousel item needs a title');
   return {title:K.str(x.title,500),...fields(x,K),...(x.url!==undefined&&x.url!==''?{url:K.url(x.url)}:{})};
  })};
  if(d.aspect!==undefined){if(!['3:4','16:9'].includes(d.aspect))K.bad('choose 3:4 or 16:9 covers');out.aspect=d.aspect;}
  if(d.groupByDate!==undefined){if(typeof d.groupByDate!=='boolean')K.bad('invalid date grouping');out.groupByDate=d.groupByDate;}
  return out;
 }
 const dayStamp=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
 function date(value){
  if(typeof value!=='string')return null;
  const iso=/^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/.exec(value);
  const english=/^(?:([A-Za-z]+) (\d{1,2}),? (\d{4})|(\d{1,2}) ([A-Za-z]+) (\d{4}))$/.exec(value);
  if(!iso&&!english)return null;
  const month=english?['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf((english[1]||english[5]).slice(0,3).toLowerCase()):+iso[2]-1;
  const year=+(iso?iso[1]:english[3]||english[6]),day=+(iso?iso[3]:english[2]||english[4]);
  if(month<0||month>11)return null;const d=new Date(year,month,day);
  return d.getFullYear()===year&&d.getMonth()===month&&d.getDate()===day?d:null;
 }
 function dateInfo(value,now=Date.now()){
  const d=date(value);if(!d)return {label:value||'',chip:''};
  const days=Math.round((dayStamp(d)-dayStamp(new Date(now)))/86400000);
  return {label:d.toLocaleDateString('en',{month:'short',day:'numeric'}),chip:days===0?'Today':days<0?'Out now':'in '+days+' '+(days===1?'day':'days')};
 }
 function group(value,now=Date.now()){
  const d=date(value);if(!d)return 'Undated';const today=new Date(now),start=dayStamp(today)-((today.getDay()+6)%7)*86400000,stamp=dayStamp(d);
  return stamp>=start&&stamp<start+7*86400000?'This week':stamp>=start+7*86400000&&stamp<start+14*86400000?'Next week':d.toLocaleDateString('en',{month:'long',year:'numeric'});
 }
 function grouped(items,now){return [...items].sort((a,b)=>(date(a.date)?.getTime()??Infinity)-(date(b.date)?.getTime()??Infinity)).map(item=>({item,group:group(item.date,now)}));}
 function cover(title){
  let hash=2166136261;for(const c of title)hash=Math.imul(hash^c.charCodeAt(0),16777619)>>>0;
  const id='car-'+hash.toString(16),rows=[];let seed=hash;
  for(let y=0;y<7;y++){let row='';for(let x=0;x<4;x++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;row+=(seed>>>30)&1?'#':'.';}rows.push(row+row.slice(0,3).split('').reverse().join(''));}
  rows[3]=rows[3].slice(0,3)+'#'+rows[3].slice(4);return {id,rows};
 }
 function render(w,doc,act,now,K){
  const el=(tag,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const T=typeof module!=='undefined'?require('./widget-templates'):root.EpochWidgetTemplates,template=T.selected(w);
  const d=w.data,outer=el('div','carousel'),track=el('div','carousel-track');
  const P=typeof module!=='undefined'?require('./pages/panel-presets'):root.epochPanelPresets;
  P?.addMasks(typeof module!=='undefined'?require('./data/widget-glyphs.json'):root.epochWidgetGlyphs||{});
  const symbol=name=>{const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 14 14');svg.setAttribute('aria-hidden','true');for(const [x,y]of P?.dots(name)||[]){const dot=doc.createElementNS(svg.namespaceURI,'circle');dot.setAttribute('cx',x);dot.setAttribute('cy',y);dot.setAttribute('r','.8');dot.setAttribute('fill','currentColor');svg.append(dot);}return svg;};
  const icon=name=>{const n=el('span','carousel-symbol');n.append(symbol(name));return n;};
  outer.setAttribute('data-template',template);outer.setAttribute('data-aspect',d.aspect||'3:4');track.setAttribute('role','list');track.setAttribute('aria-label',w.title||'Carousel');track.tabIndex=0;outer.append(track);
  const cards=[];let lastGroup;
  const timeline=template==='Timeline';
  const items=(timeline||d.groupByDate)&&!w.view?.groupBy&&!w.view?.sort?grouped(d.items,now).map(row=>row.item):d.items;
  const rows=items.map(item=>{const meta=d.viewRows?.[d.items.indexOf(item)];return {item,group:meta?.group??(timeline?(date(item.date)?.toLocaleDateString('en',{month:'long',year:'numeric'})||'Undated'):d.groupByDate?group(item.date,now):undefined),highlight:meta?.highlight};});
  for(const {item:x,group:heading,highlight}of rows){
   if(heading&&heading!==lastGroup){const h=el('div','carousel-date-group',heading);h.setAttribute('role','separator');h.setAttribute('aria-label',heading);track.append(h);lastGroup=heading;}
   const card=el('div','carousel-card'),coverBox=el('div','carousel-cover'),placeholder=el('span','carousel-placeholder');
   card.setAttribute('role','listitem');card.dataset.viewIndex=d.viewRows?.[d.items.indexOf(x)]?.index??d.items.indexOf(x);if(['accent','red','green','muted'].includes(highlight))card.setAttribute('data-highlight',highlight);placeholder.textContent=T.initials(x.title);coverBox.append(placeholder);
   if(x.image&&!w.holdImages){const img=el('img');img.alt='';img.referrerPolicy='no-referrer';img.loading='lazy';img.onload=()=>{coverBox.dataset.state='loaded';};img.onerror=()=>{coverBox.dataset.state='error';img.hidden=true;coverBox.append(el('span','carousel-image-error','Image unavailable'));};img.src=K.url(x.image);coverBox.append(img);}
   const open=el('button','carousel-open');open.type='button';open.setAttribute('aria-label',x.title);open.append(coverBox,el('span','carousel-title',x.title));if(x.url)open.onclick=()=>act('open',K.url(x.url));
   if(x.subtitle)open.append(el('span','carousel-subtitle',x.subtitle));
   card.append(open);if(x.badge)coverBox.append(el('span','carousel-badge',x.badge));
   if(x.video){const play=el('button','carousel-play');play.type='button';play.setAttribute('aria-label','Play trailer for '+x.title);play.append(icon('carousel-play'));play.onclick=()=>act('video',K.url(x.video));card.append(play);}
   if(x.date){const info=dateInfo(x.date,now),line=el('div','carousel-date'),time=el('time','',info.label);if(date(x.date))time.setAttribute('datetime',x.date);line.append(time);if(info.chip)line.append(el('span','carousel-chip carousel-relative',info.chip));if(template==='Poster')open.append(line);else card.append(line);}
   if(x.tags?.length){const tags=el('div','carousel-tags');x.tags.forEach(t=>tags.append(el('span','carousel-chip',t)));card.append(tags);}
   if(x.url)card.onclick=e=>{if(!e.target.closest('button'))act('open',K.url(x.url));};track.append(card);cards.push(open);
  }
  let index=0;
  const move=(to,focus=false)=>{index=Math.max(0,Math.min(cards.length-1,to));const card=cards[index]?.parentElement;if(!card)return;track.scrollTo({left:Math.max(0,card.offsetLeft-track.offsetLeft),...(['Shelf','Timeline'].includes(template)?{top:Math.max(0,card.offsetTop-track.offsetTop)}:{}),behavior:'instant'});if(focus)cards[index].focus({preventScroll:true});};
  track.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','Escape'].includes(e.key))return;e.preventDefault();e.stopPropagation();if(e.key==='Escape'){track.closest('.widget-card')?.focus();return;}const current=cards.findIndex(c=>c===doc.activeElement||c.parentElement.contains(doc.activeElement));if(current>=0)index=current;move(e.key==='Home'?0:e.key==='End'?cards.length-1:index+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1),true);};
  track.onwheel=e=>{if(e.shiftKey&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){e.preventDefault();track.scrollLeft+=e.deltaY;}};
  for(const [delta,name,label]of [[-1,'carousel-left','Previous cards'],[1,'carousel-right','Next cards']]){const b=el('button','carousel-arrow '+name);b.type='button';b.setAttribute('aria-label',label);b.append(icon(name));b.onclick=()=>{const positions=cards.map(c=>c.parentElement.offsetLeft-track.offsetLeft),current=positions.reduce((best,p,i)=>Math.abs(p-track.scrollLeft)<Math.abs(positions[best]-track.scrollLeft)?i:best,0);move(current+delta);};outer.append(b);}
  if(!d.items.length)outer.append(el('p','widget-meta','No items yet'));
  return outer;
 }
 const api={data,fields,date,dateInfo,group,grouped,cover,render};if(typeof module!=='undefined')module.exports=api;else root.EpochCarousel=api;
})(typeof globalThis!=='undefined'?globalThis:this);
