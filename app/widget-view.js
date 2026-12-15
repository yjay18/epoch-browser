// Shared, data-only views. Definitions and source snapshots stay intact; only the renderer's rows change.
(function(root){'use strict';
 const TYPES=['table','list','feed','links','queue','mail','agenda','packages','carousel'];
 const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v),bad=()=>{throw Object.assign(new Error('invalid widget view'),{code:'bad-input'});};
 const text=(v,max=200)=>typeof v==='string'&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)?v:bad();
 const keys=(v,allowed)=>{if(!plain(v)||Object.keys(v).some(k=>!allowed.includes(k)))bad();};
 const bounded=(v,max)=>Array.isArray(v)&&v.length<=max?v:bad();
 const column=v=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<40?v:text(v,100);
 const formats=['plain','compact','currency','Jan 7','7 Jan 2027','relative'];
 function validate(v){
  if(v==null)return {};if(JSON.stringify(v).length>64000)bad();keys(v,['filters','sort','search','limit','groupBy','highlights','columns','formats','toolbar']);const out={};
  if(v.toolbar!==undefined){if(!['inline','menu','hidden'].includes(v.toolbar))bad();out.toolbar=v.toolbar;}
  if(v.filters!==undefined)out.filters=bounded(v.filters,12).map(f=>{keys(f,['column','values']);return {column:column(f.column),values:[...new Set(bounded(f.values,100).map(x=>text(x,1000)))]};});
  if(v.sort!=null){keys(v.sort,['column','direction','kind']);if(!['asc','desc'].includes(v.sort.direction)||v.sort.kind!==undefined&&!['auto','text','date','number'].includes(v.sort.kind))bad();out.sort={column:column(v.sort.column),direction:v.sort.direction,...(v.sort.kind?{kind:v.sort.kind}:{})};}
  if(v.search!==undefined)out.search=typeof v.search==='boolean'?v.search:text(v.search,500);
  if(v.limit!==undefined){if(!Number.isInteger(v.limit)||v.limit<0||v.limit>500)bad();out.limit=v.limit;}
  if(v.groupBy!=null){keys(v.groupBy,['column','mode']);if(v.groupBy.mode!==undefined&&!['value','month'].includes(v.groupBy.mode))bad();out.groupBy={column:column(v.groupBy.column),...(v.groupBy.mode?{mode:v.groupBy.mode}:{})};}
  if(v.highlights!==undefined)out.highlights=bounded(v.highlights,5).map(h=>{keys(h,['column','op','value','color']);if(!['is','contains','within','gt'].includes(h.op)||!['accent','red','green','muted'].includes(h.color))bad();const value=['within','gt'].includes(h.op)?typeof h.value==='number'&&Number.isFinite(h.value)&&Math.abs(h.value)<=1e12?h.value:bad():text(h.value,1000);if(h.op==='within'&&(value<0||value>3660))bad();return {column:column(h.column),op:h.op,value,color:h.color};});
  if(v.columns!==undefined){out.columns=bounded(v.columns,40).map(c=>{keys(c,['column','title','visible']);if(c.visible!==undefined&&typeof c.visible!=='boolean')bad();return {column:column(c.column),...(c.title!==undefined?{title:text(c.title,100)}:{}),...(c.visible!==undefined?{visible:c.visible}:{})};});if(new Set(out.columns.map(c=>String(c.column))).size!==out.columns.length)bad();}
  if(v.formats!==undefined)out.formats=bounded(v.formats,40).map(f=>{keys(f,['column','format','currency']);if(!formats.includes(f.format)||f.currency!==undefined&&!/^[A-Z]{3}$/.test(f.currency))bad();return {column:column(f.column),format:f.format,...(f.currency?{currency:f.currency}:{})};});
  return out;
 }
 const split=v=>[...new Set(String(v??'').split(/\s*[,/]\s*/).map(s=>s.trim()).filter(Boolean))];
 const rowKey=(type,d)=>type==='agenda'?'events':type==='mail'?'messages':['rows','items','cards','slides'].find(k=>Array.isArray(d[k]))||'items';
 function fields(type,d){if(Array.isArray(d.columns))return d.columns.map((name,i)=>({column:i,title:name}));const rows=d[rowKey(type,d)]||[],names=[...new Set(rows.flatMap(r=>plain(r)?Object.keys(r):[]))].filter(k=>!['preview','html','body','image','key','keyLabel'].includes(k));return names.map(name=>({column:name,title:name.replace(/^./,c=>c.toUpperCase())}));}
 function columnId(type,d,col){return fields(type,d).find(f=>String(f.column)===String(col)||String(f.title).toLowerCase()===String(col).toLowerCase())?.column??col;}
 const sameColumn=(type,d,a,b)=>String(columnId(type,d,a))===String(columnId(type,d,b));
 function cell(type,d,row,col){if(Array.isArray(row)){const i=typeof col==='number'||/^\d+$/.test(String(col))?Number(col):(d.columns||[]).findIndex(c=>c.toLowerCase()===String(col).toLowerCase());return row[i];}if(!plain(row))return row;const key=Object.keys(row).find(k=>k.toLowerCase()===String(col).toLowerCase());return key===undefined?'':row[key];}
 function numeric(v){if(typeof v==='number')return v;const s=String(v??'').trim();if(!/^[\p{Sc}]?\s*-?\d[\d,]*(?:\.\d+)?\s*%?$/u.test(s))return NaN;return Number(s.replace(/[^\d.\-]/g,''));}
 function date(v){if(typeof v==='number')return v>1e10?v:NaN;const s=String(v??'');return /\d/.test(s)&&/[-/]|[a-z]{3}/i.test(s)?Date.parse(s):NaN;}
 function distinct(type,d,col){return [...new Set((d[rowKey(type,d)]||[]).flatMap(r=>split(cell(type,d,r,col))))].slice(0,100);}
 function format(value,f,now=Date.now()){if(!f||f.format==='plain')return String(value??'');if(['compact','currency'].includes(f.format)){const n=numeric(value);return Number.isFinite(n)?new Intl.NumberFormat(undefined,f.format==='currency'?{style:'currency',currency:f.currency||'USD'}:{notation:'compact'}).format(n):String(value??'');}const at=date(value);if(!Number.isFinite(at))return String(value??'');if(f.format==='relative'){const days=Math.round((at-now)/86400000);return new Intl.RelativeTimeFormat(undefined,{numeric:'auto'}).format(days,'day');}return new Intl.DateTimeFormat(f.format==='Jan 7'?'en-US':'en-GB',{day:'numeric',month:'short',...(f.format==='7 Jan 2027'?{year:'numeric'}:{})}).format(at);}
 function applyView(type,data,view={},now=Date.now()){
  if(!TYPES.includes(type))return data;const v=validate(view),key=rowKey(type,data),source=data[key];if(!Array.isArray(source))return data;
  let rows=source.map((row,index)=>({row,index}));const searchFields=fields(type,data),get=(r,c)=>cell(type,data,r.row,c);
  rows=rows.filter(r=>(v.filters||[]).every(f=>!f.values.length||split(get(r,f.column)).some(s=>f.values.some(x=>x.toLowerCase()===s.toLowerCase())))&&(typeof v.search!=='string'||!v.search||searchFields.some(f=>String(get(r,f.column)??'').toLowerCase().includes(v.search.toLowerCase()))));
  if(v.sort){const s=v.sort,values=rows.map(r=>get(r,s.column)),kind=s.kind&&s.kind!=='auto'?s.kind:values.length&&values.every(x=>Number.isFinite(numeric(x)))?'number':values.length&&values.every(x=>Number.isFinite(date(x)))?'date':'text';rows.sort((a,b)=>{const x=get(a,s.column),y=get(b,s.column),n=kind==='number'?numeric(x)-numeric(y):kind==='date'?date(x)-date(y):String(x??'').localeCompare(String(y??''),undefined,{numeric:true,sensitivity:'base'});return (Number.isFinite(n)?n:0)*(s.direction==='desc'?-1:1)||a.index-b.index;});}
  const group=r=>{const value=get(r,v.groupBy.column);if(v.groupBy.mode==='month'){const at=date(value);return Number.isFinite(at)?new Intl.DateTimeFormat('en',{month:'long',year:'numeric'}).format(at):'Other';}return String(value??'');};
  if(v.groupBy){const groups=new Map();for(const r of rows){const k=group(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}rows=[...groups.values()].flat();}
  if(v.limit)rows=rows.slice(0,v.limit);
  const meta=rows.map(r=>({index:r.index,...(v.groupBy?{group:group(r)}:{}),highlight:(v.highlights||[]).find(h=>{const x=get(r,h.column);return h.op==='is'?String(x).toLowerCase()===String(h.value).toLowerCase():h.op==='contains'?String(x).toLowerCase().includes(String(h.value).toLowerCase()):h.op==='gt'?numeric(x)>h.value:Number.isFinite(date(x))&&date(x)>=now&&date(x)<=now+h.value*86400000;})?.color}));
  return {...data,[key]:rows.map(r=>r.row),...(data.rowKeys?{rowKeys:rows.map(r=>data.rowKeys[r.index])}:{}),viewRows:meta};
 }
 function visibleColumns(type,d,v={}){const all=fields(type,d),configured=(v.columns||[]).map(c=>{const f=all.find(f=>sameColumn(type,d,f.column,c.column));return f?{...f,...c,column:f.column}:null;}).filter(Boolean);return [...configured,...all.filter(f=>!configured.some(c=>String(c.column)===String(f.column)))].filter(c=>c.visible!==false);}
 function formatFor(type,d,v,col){return (v.formats||[]).find(f=>sameColumn(type,d,f.column,col));}
 function exportText(type,data,view,kind){const d=applyView(type,data,view),cols=visibleColumns(type,data,view),rows=(d[rowKey(type,d)]||[]).map(r=>cols.map(c=>format(cell(type,data,r,c.column),formatFor(type,data,view||{},c.column)))),header=cols.map(c=>c.title??c.column);
  if(kind==='csv'){const quote=v=>'"'+String(v).replace(/^[=+@\t\r]|^-(?!\d)/,s=>"'"+s).replace(/"/g,'""')+'"';return [header,...rows].map(r=>r.map(quote).join(',')).join('\r\n');}const escape=v=>String(v).replace(/\|/g,'\\|').replace(/\r?\n/g,' ');return [header,header.map(()=> '---'),...rows].map(r=>'| '+r.map(escape).join(' | ')+' |').join('\n');
 }
 function mailView(view){if(!view)return view;const out={...view};if(out.filters)out.filters=out.filters.map(f=>({column:f.column,selected:f.values.length}));if(typeof out.search==='string')out.search=!!out.search;if(out.highlights)out.highlights=out.highlights.map(({value,...rule})=>({...rule,configured:true}));return out;}
 const api={TYPES,validate,split,fields,cell,distinct,numeric,date,format,applyView,visibleColumns,rowKey,exportText,formats,formatFor,columnId,sameColumn,mailView};if(typeof module!=='undefined')module.exports=api;else root.EpochWidgetView=api;
})(typeof globalThis!=='undefined'?globalThis:this);
