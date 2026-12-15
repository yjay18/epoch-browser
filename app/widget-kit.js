// Shared, data-only widget contract. Future custom code must use plugin-host's sandbox, never this renderer.
(function (root) {
  'use strict';
  const views=()=>typeof module!=='undefined'?require('./widget-view'):root.EpochWidgetView;
  const local=()=>typeof module!=='undefined'?require('./local-widget-kit'):root.EpochLocalWidgets;
  const carousel=()=>typeof module!=='undefined'?require('./carousel-widget'):root.EpochCarousel;
  const carouselMap=()=>typeof module!=='undefined'?require('./carousel-map'):root.EpochCarouselMap;
  const templates=()=>typeof module!=='undefined'?require('./widget-templates'):root.EpochWidgetTemplates;
  const TYPES = ['stat','chart','table','list','feed','note','checklist','timer','countdown','time-until','clock','weather','links','image','watch','ai','agenda','queue','mail','packages','focus','habit','capture','carousel'];
  const LABELS = Object.fromEntries(TYPES.map(t => [t, t === 'ai' ? 'AI summary' : t === 'time-until' ? 'Time until' : t[0].toUpperCase() + t.slice(1)]));
  // Placement uses aligned logical rows; rendered content determines each row's height.
  const minHeight = () => 1;
  const overlap = (w, o, dy = 0) => w.grid.x < o.grid.x+o.grid.w && w.grid.x+w.grid.w > o.grid.x && w.grid.y+dy < o.grid.y+o.grid.h && w.grid.y+dy+w.grid.h > o.grid.y;
  function layout(widgets, firstId, size, {keepRows=false}={}) {
    const placed = [];
    for (const w of [...widgets].sort((a,b) => (firstId ? (a.id===firstId?-1:b.id===firstId?1:0) : 0) || a.grid.y-b.grid.y || a.grid.x-b.grid.x)) {
      w.grid.h = grid(w.grid).h;
      while (placed.some(o => overlap(w, o))) {
        if (++w.grid.y > 1000) bad('Dashboard grid is full');
      }
      placed.push(w);
    }
    // Cards rise into empty rows above them, so a move or removal never leaves a blank band.
    if(keepRows)return widgets;
    const settled = firstId ? placed.filter(w=>w.id===firstId) : [];
    for (const w of placed.filter(w=>w.id!==firstId).sort((a,b) => a.grid.y-b.grid.y || a.grid.x-b.grid.x)) { while (w.grid.y > 0 && !settled.some(o => overlap(w, o, -1))) w.grid.y--; settled.push(w); }
    return widgets;
  }
  const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const bad = text => { throw Object.assign(new Error(text), { code: 'bad-input' }); };
  const str = (v, max = 4000) => typeof v === 'string' && v.length <= max ? v : bad('expected text, at most ' + max + ' characters');
  const number = v => typeof v === 'number' && Number.isFinite(v) ? v : bad('expected a finite number');
  const array = (v, max = 100) => Array.isArray(v) && v.length <= max ? Array.from(v) : bad('too many or invalid items');
  function url(v) { const u = new URL(str(v, 2048)); if (!['https:','http:'].includes(u.protocol) || u.username || u.password) bad('use an http or https URL without credentials'); return u.href; }
  const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const CITY_ZONES = {'mumbai':'Asia/Kolkata','bangalore':'Asia/Kolkata','bengaluru':'Asia/Kolkata','delhi':'Asia/Kolkata','new delhi':'Asia/Kolkata','san francisco':'America/Los_Angeles','la':'America/Los_Angeles','seattle':'America/Los_Angeles','boston':'America/New_York','nyc':'America/New_York','beijing':'Asia/Shanghai','shanghai':'Asia/Shanghai'};
  function clockZones(d) {
    const unresolved=[];
    const zones = array(d.zones ?? [], 8).map(z => {
      str(z,80);
      try { return new Intl.DateTimeFormat(undefined,{timeZone:z}).resolvedOptions().timeZone; } catch {}
      const city=z.trim().toLowerCase();if(Object.hasOwn(CITY_ZONES,city))return new Intl.DateTimeFormat(undefined,{timeZone:CITY_ZONES[city]}).resolvedOptions().timeZone;
      const matches = Intl.supportedValuesOf('timeZone').filter(t => t.split('/').at(-1).replace(/_/g,' ').toLowerCase() === z.trim().toLowerCase());
      if(matches.length===1)return matches[0];unresolved.push(z);return null;
    }).filter(Boolean);
    return {zones:[...new Set(zones.length ? zones : [localZone()])],...(!zones.length ? {localFallback:true} : {}),...(unresolved.length?{unresolvedZones:unresolved}:{})};
  }
  const time = v => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : bad('use HH:MM');
  function timeUntil(d, now = Date.now()) {
    const current = new Date(now), end = new Date(now), [h,m] = d.until.split(':').map(Number);
    end.setHours(h,m,0,0);
    let start;
    if(d.from){const [fh,fm]=d.from.split(':').map(Number);start=new Date(now);start.setHours(fh,fm,0,0);if(d.from>=d.until){if(current<end)start.setDate(start.getDate()-1);end.setTime(start.getTime());end.setDate(end.getDate()+1);end.setHours(h,m,0,0);}}
    else if(d.until==='00:00')end.setDate(end.getDate()+1);
    const passed = current >= end, minutes = Math.max(0,Math.ceil((end-current)/60000));
    const duration = (minutes >= 60 ? Math.floor(minutes/60)+'h ' : '') + minutes%60+'m';
    let progress;
    if(start)progress=Math.min(1,Math.max(0,(current-start)/(end-start)));
    return {text:d.label ? d.label+' · '+(passed?'Passed':duration) : passed ? d.until+' passed' : duration+' until '+d.until,...(progress!==undefined?{progress}:{})};
  }
  const connected = typeof module!=='undefined' ? require('./widget-accounts') : root.EpochAccountWidgets;
  function data(type, d) {
    if(connected?.types.includes(type)&&plain(d))return connected.data({array,str,bad,plain},type,d);
    if (!TYPES.includes(type) || !plain(d)) bad('unknown widget type or invalid data');
    if(['focus','habit','capture'].includes(type))return local().data(type,d,api);
    switch (type) {
      case 'carousel': return carousel().data(d,api);
      case 'stat': return { value: typeof d.value === 'number' ? number(d.value) : str(d.value, 200), label: str(d.label || '', 200), ...(d.previous !== undefined ? { previous: number(d.previous) } : {}) };
      case 'chart': return { style: ['line','bar','sparkline'].includes(d.style) ? d.style : 'line', values: array(d.values).map(number), labels: array(d.labels || []).map(x => str(x, 100)), xLabel: str(d.xLabel || 'Sample', 100), unit: str(d.unit || 'Value', 80) };
      case 'table': return { columns: array(d.columns, 12).map(x => str(x, 100)), rows: array(d.rows).map(r => array(r, 12).map(x => typeof x === 'number' ? number(x) : str(x, 1000))), ...(d.rowKeys?{rowKeys:array(d.rowKeys).map(x=>str(x,512))}:{}) };
      case 'list': case 'feed': case 'links': return { items: array(d.items).map(x => { if (!plain(x)) bad('invalid list item'); return { title: str(x.title, 500), ...(x.url ? { url: url(x.url) } : {}), meta: str(x.meta || '', 500), ...(x.key!==undefined?{key:str(x.key,512)}:{}), ...carousel().fields(x,api) }; }) };
      case 'note': case 'ai': return { text: str(d.text || '', 12000) };
      case 'checklist': return { items: array(d.items ?? []).map(x => ({ text: str(x.text, 500), done: x.done === true })) };
      case 'timer': case 'countdown': return { seconds: Math.max(0, Math.min(31536000, number(d.seconds ?? 1500))), startedAt: Math.max(0, number(d.startedAt || 0)), running: d.running === true };
      case 'clock': {const result=clockZones(d);return {zones:result.localFallback?[]:result.zones};}
      case 'time-until': return {until:time(d.until),...(d.from!==undefined?{from:time(d.from)}:{}),...(d.label?{label:str(d.label,120)}:{})};
      case 'weather': return { text: str(d.text || '', 500) };
      case 'image': return { url: d.url ? url(d.url) : '', alt: str(d.alt || '', 500) };
      case 'watch': return { value: str(d.value || '', 2000) };
    }
  }
  function recipe(r) {
    if (!plain(r)) bad('invalid recipe');
    if (typeof r.instructions!=='string' || !r.instructions.trim() || typeof r.shape!=='string' || !r.shape.trim()) bad('a recipe needs extraction instructions and an output shape');
    return { urls: array(r.urls, 5).map(url), instructions: str(r.instructions, 2000), shape: str(r.shape, 2000), ...(r.selector ? {selector:str(r.selector,2048)} : {}) };
  }
  function interval(v, min = 15, max = 1440) { return Number.isInteger(v) && (v === 0 || v >= min && v <= max) ? v : bad('schedule is outside its allowed range'); }
  function grid(g = {}) {
    const n = (v, lo, hi, fallback) => Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
    const w = n(g.w, 2, 12, 4); return { x: n(g.x, 0, 12-w, 0), y: n(g.y, 0, 1000, 0), w, h: n(g.h, 1, 12, 1) };
  }
  function defaults(type) {
    const all = { stat:{value:'',label:''},chart:{values:[]},table:{columns:[],rows:[]},list:{items:[]},feed:{items:[]},links:{items:[]},note:{text:''},ai:{text:''},checklist:{items:[]},timer:{seconds:1500},countdown:{seconds:3600},'time-until':{until:'17:30'},clock:{zones:[]},weather:{text:''},image:{url:'',alt:''},watch:{value:''},focus:{},habit:{habits:[]},capture:{},carousel:{items:[]} };
    return data(type, all[type] || {});
  }
  // Configurations themselves declare recipe/watch/computed sources, including older saved widgets.
  function source(w) {
    const declared = [w.recipe && 'recipe', w.watch && 'watch', w.computed && 'computed'].filter(Boolean);
    if(declared.length&&['focus','habit','capture'].includes(w.type))bad('use a local widget source');
    if (declared.length > 1) bad('choose one widget source');
    if (declared.length) {
      if (w.source && (w.source.kind !== declared[0] || Object.keys(w.source).length !== 1)) bad('widget source does not match its configuration');
      return {kind:declared[0]};
    }
    const s = w.source;
    if (!s) return null;
    if (!plain(s)) bad('invalid widget source');
    if (s.kind === 'live' && ['clock','timer','countdown','time-until','weather'].includes(s.data) && w.type === s.data) return {kind:'live',data:s.data};
    if ((s.kind === 'epoch' || s.kind === 'dot') && ['history','bookmarks','downloads','spend','tabs','reading-list'].includes(s.data) && (s.data === 'spend' ? w.type === 'stat' : ['list','feed','links','carousel'].includes(w.type))) return {kind:'epoch',data:s.data,space:str(s.space || 'home',80)};
    if (s.kind === 'captured' && w.type === 'checklist' && s.provenance?.from === 'meeting-notes') return {kind:'captured',provenance:{from:'meeting-notes'}};
    if (s.kind === 'owner' && ['note','checklist','habit','capture'].includes(w.type)) return {kind:'owner'};
    if(s.kind==='focus'&&w.type==='focus')return {kind:'focus'};
    if((s.kind==='epoch'||s.kind==='dot')&&({panels:['list'],sites:['chart','table'],budget:['stat'],plans:['table'],routines:['table','list']}[s.data]||[]).includes(w.type))return {kind:'epoch',data:s.data};
    const account=connected?.source({array,str,bad,plain},w);if(account)return account;
    bad('connect a real source for this widget');
  }
  // Looks are an allow-list of words, hex colours and small integers, applied as CSS custom properties, never raw CSS.
  const FONTS = ['sans','mono','dot'], SIZES = ['small','normal','large','huge'];
  const hex = v => typeof v === 'string' && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? v.toLowerCase() : bad('use a hex colour such as #ff6a2b');
  const STYLE = { font: v => FONTS.includes(v) ? v : bad('font is one of ' + FONTS.join(', ')), color: hex, accent: hex, background: hex, border: hex,
    radius: v => Number.isInteger(v) && v >= 0 && v <= 32 ? v : bad('radius is a whole number from 0 to 32'), size: v => SIZES.includes(v) ? v : bad('size is one of ' + SIZES.join(', ')) };
  Object.assign(STYLE,{density:v=>['compact','comfortable'].includes(v)?v:bad('invalid density'),header:v=>typeof v==='boolean'?v:bad('invalid header'),footer:v=>typeof v==='boolean'?v:bad('invalid footer'),chrome:v=>['card','flat','none'].includes(v)?v:bad('invalid chrome'),preset:v=>templates().DESIGNS.includes(v)?v:bad('design is one of '+templates().DESIGNS.join(', '))});
  function style(s, base = {}) {
    if (s === null || s === undefined) return {};
    if (!plain(s)) bad('invalid style');
    const out = { ...base };
    for (const [k, v] of Object.entries(s)) { if (!Object.hasOwn(STYLE, k)) bad('unknown style ' + k); if (v === null) delete out[k]; else out[k] = STYLE[k](v); }
    return out;
  }
  function widget(w) {
    if (!plain(w)) bad('invalid widget');
    const out = { id: str(w.id, 80), type: str(w.type, 20), title: str(w.title || w.type, 120), grid: grid(w.grid), data: data(w.type, w.data || defaults(w.type)) };
    if(w.view!==undefined)out.view=views().validate(w.view);
    if(w.design!==undefined)out.design=(typeof module!=='undefined'?require('./widget-design-css'):root.EpochWidgetDesignCSS).design(w.design,carouselMap().canSwitch(out)?['carousel','table']:w.type);
    if(w.subtitle!==undefined)out.subtitle=str(w.subtitle,200);
    if(w.display!==undefined)out.display=carouselMap().display(out,w.display);
    if(w.template){out.template=str(w.template,120);if(!plain(w.inputs)||JSON.stringify(w.inputs).length>100000)bad('invalid widget inputs');out.inputs=JSON.parse(JSON.stringify(w.inputs));}
    if(w.follows!==undefined&&w.follows!==null)out.follows=str(w.follows,80);
    if(w.alert){const a=w.alert;if(!plain(a)||!['above','below','change','changes','contains'].includes(a.kind))bad('invalid alert');out.alert={kind:a.kind==='changes'?'change':a.kind,threshold:['above','below'].includes(a.kind)?number(a.threshold):str(a.threshold??'',200),...(a.previous!==undefined?{previous:str(a.previous,2000)}:{}),...(a.lastAt!==undefined?{lastAt:Math.max(0,number(a.lastAt))}:{})};}
    const look = style(w.style); if (Object.keys(look).length) out.style = look;
    if (w.computed) { const c=w.computed;if(!plain(c)||!['stat','chart','table','list'].includes(w.type)||!['javascript','python','command'].includes(c.layer)||!/^[a-z][a-z0-9-]{0,47}$/.test(c.workspace)||typeof c.script!=='string'||!c.script||c.script.length>240||c.script.startsWith('/')||['.jobs','.home','.tmp'].includes(c.script.split('/')[0])||c.script.split('/').some(p=>!p||p==='..'||p==='.'||/[\\:\x00-\x1f]/.test(p))||!/^[a-f0-9]{64}$/.test(c.digest))bad('invalid computed widget');out.computed={workspace:c.workspace,script:c.script,layer:c.layer,digest:c.digest};out.schedule=interval(w.schedule??120);}
    if (w.recipe) { out.recipe = recipe(w.recipe); if (!out.recipe.urls.length) bad('a recipe needs a start URL'); out.schedule = interval(w.schedule ?? 120); out.space = str(w.space || 'home',80); }
    const backing = source(w); if (backing) out.source = backing;
    return out;
  }
  const editable = w => w.source?.kind === 'owner' || w.type === 'checklist' && w.source?.kind === 'captured' && w.source.provenance?.from === 'meeting-notes';
  function interact(w, action, value) {
    if(w.type==='packages'&&w.source?.kind==='packages'){if(action==='add')w.data=data('packages',{...w.data,items:[...w.data.items,value]});else if(action==='delete'&&Number.isInteger(value?.index)&&w.data.items[value.index])w.data=data('packages',{...w.data,items:w.data.items.filter((_,i)=>i!==value.index)});else bad('invalid package action');return;}
    if(!editable(w))bad('this widget is not owner editable');
    if(w.type==='habit'&&action==='habit-toggle'){local().toggle(w,value);w.data=data('habit',w.data);return;}
    if(w.type==='note'&&action==='text'){w.data=data('note',{text:value});return;}
    if(w.type!=='checklist')bad('invalid interaction');
    const items=w.data.items,index=value?.index;
    if(action==='add'){if(items.length>=100)bad('at most 100 items');const text=str(value,500).trim();if(!text)bad('write an item');items.push({text,done:false});}
    else if(action==='reorder'){const {from,to}=value||{};if(!Number.isInteger(from)||!Number.isInteger(to)||!items[from]||!items[to])bad('invalid item position');items.splice(to,0,items.splice(from,1)[0]);}
    else {if(!Number.isInteger(index)||!items[index])bad('item not found');if(action==='check'){if(typeof value.done!=='boolean')bad('invalid check');items[index].done=value.done;}else if(action==='edit')items[index].text=str(value.text,500);else if(action==='delete')items.splice(index,1);else bad('invalid interaction');}
    w.data=data('checklist',{items});
  }
  function estimate({ schedule, costs = [], inTokens = 5000, outTokens = 800, inPrice = 0, outPrice = 0 }) {
    if (!schedule) return 0;
    const samples = costs.filter(v => Number.isFinite(v) && v >= 0).slice(-10);
    const per = samples.length ? samples.reduce((a,b)=>a+b,0)/samples.length : (inTokens * inPrice + outTokens * outPrice)/1e6;
    return per * (30*24*60 / schedule);
  }
  function freshness(box, meta, doc, act, now=Date.now()) {
    const footer=doc.createElement('p');footer.className='widget-meta widget-refresh';
    const age=Math.max(0,now-meta.updatedAt),relative=age<60000?'just now':age<3600000?Math.floor(age/60000)+'m ago':age<86400000?Math.floor(age/3600000)+'h ago':Math.floor(age/86400000)+'d ago';
    footer.textContent=meta.label+' · '+(meta.updatedAt?'Updated '+relative:'Not updated yet');
    if(meta.updatedAt)footer.title=new Date(meta.updatedAt).toLocaleString();
    if(now>meta.updatedAt+meta.staleAfter){const stale=doc.createElement('span');stale.className='widget-stale';stale.textContent='Stale';footer.append(' · ',stale);}
    if(meta.error)footer.append(' · '+meta.error);
    if(meta.retry){const retry=doc.createElement('button');retry.className='widget-retry';retry.textContent='Retry';retry.onclick=()=>act('retry');footer.append(' ',retry);}
    box.append(footer);return footer;
  }
  // Tables right-align columns whose every filled cell is a number, price or percentage.
  const numeric=text=>/^[+\-\u2212]?[$\u20ac\u00a3\u00a5]?\s?\d[\d,.\u202f\s]*(?:%|[kmb])?$/i.test(String(text).trim());
  function alignNumbers(table){const kids=n=>[...(n?.children||[])],tag=n=>String(n?.tagName||'').toLowerCase(),part=name=>kids(table).find(n=>tag(n)===name);
    const rows=kids(part('tbody')).map(tr=>kids(tr).filter(n=>tag(n)==='td')),heads=kids(kids(part('thead'))[0]),width=Math.max(0,...rows.map(r=>r.length));
    for(let i=0;i<width;i++){const cells=rows.map(r=>r[i]).filter(Boolean),filled=cells.filter(n=>String(n.textContent).trim());if(!filled.length||!filled.every(n=>numeric(n.textContent)))continue;for(const n of [heads[i],...cells])n?.setAttribute?.('data-numeric','');}
    return table;}
  function render(w, doc, act = () => {}, now = Date.now()) {
    const sourceWidget=w,sourceAct=act,original=carouselMap().presentation(w),ownerAct=(action,value)=>sourceAct(action,action==='view'?carouselMap().sourceView(sourceWidget,value):value);w={...original,data:views()?.applyView(original.type,original.data,original.view,now)||original.data};
    act=(action,value)=>{if(w.type==='packages'&&value&&Number.isInteger(value.index))value={...value,index:w.data.viewRows?.[value.index]?.index??value.index};return ownerAct(action,value);};
    if(w.view&&w.data.viewRows&&w.local){const indexes=w.data.viewRows.map(r=>r.index);w={...w,local:{...w.local}};for(const key of ['panels','routines','rows'])if(Array.isArray(w.local[key]))w.local[key]=indexes.map(i=>w.local[key][i]);}
    const localBody=w.type===sourceWidget.type?local()?.render(w,doc,act,now):null;
    const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className=cls; if (text != null) n.textContent=String(text); return n; };
    const renderType=w.display||w.type;
    const box = localBody||el('div','widget-body'), content = localBody?.children[0]||el('div','widget-content'), actions = el('div','widget-actions'), d=w.data;
    box.setAttribute('data-template',templates().selected(w));box.setAttribute('data-state','showing');if(!localBody)box.append(content);
    const link = x => { const n=el(x.url?'a':'span','',x.title); if(x.url){n.href=url(x.url);n.onclick=e=>{e.preventDefault();act('open',x.url);};} return n; };
    const button = (text, name, val) => {const b=el('button',name==='refresh'?'btn widget-hover-action':'btn',text);b.onclick=()=>act(name,val);return b;};
    // Refresh sits beside the time it renews: an icon with an accessible name, no visible tooltip over other controls.
    const again=()=>{const b=button('','refresh');b.className+=' widget-again';b.type='button';b.setAttribute('aria-label','Refresh');if(!doc.createElementNS)return b;const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('aria-hidden','true');const path=doc.createElementNS(svg.namespaceURI,'path');path.setAttribute('d','M13 8a5 5 0 1 1-1.5-3.55M13 2.5v3h-3');svg.append(path);b.append(svg);return b;};
    function plot(values, style='line', labels=[], unit='Value', xLabel='Sample') {
      const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('viewBox','0 0 300 80');svg.setAttribute('role','img');svg.setAttribute('aria-label',unit+' by '+xLabel+': '+values.map((v,i)=>(labels[i]||String(i+1))+': '+v).join(', '));svg.classList.add('widget-chart');
      if(values.length){const lo=Math.min(...values),span=Math.max(...values)-lo||1;const p=values.map((v,i)=>[5+i*290/Math.max(1,values.length-1),75-(v-lo)/span*65]);
        if(style==='bar') p.forEach(([x,y],i)=>{const r=doc.createElementNS(svg.namespaceURI,'rect');r.setAttribute('x',i * 300/values.length + 4);r.setAttribute('y',y);r.setAttribute('width',Math.max(1,300/values.length-8));r.setAttribute('height',80-y);svg.append(r);});
        else {const path=doc.createElementNS(svg.namespaceURI,'polyline');path.setAttribute('points',p.map(x=>x.join(',')).join(' '));path.setAttribute('fill','none');svg.append(path);}}
      const chart=el('figure','widget-plot'),axis=el('figcaption','widget-axis');
      if(values.length)axis.append(el('span','',unit+' · '+Math.min(...values)+'–'+Math.max(...values)),el('span','',xLabel));
      const ticks=el('div','widget-axis');ticks.append(el('span','',labels[0]||'1'),el('span','',labels.at(-1)||String(values.length)));
      if(values.length)chart.append(axis,svg,ticks);return chart;
    }
    function markdown(text, target=content) {
      let list;
      for(const line of text.split('\n')) {const p=el(/^#{1,3} /.test(line)?'h3':/^[-*] /.test(line)?'li':'p');const parts=line.replace(/^#{1,3} |^[-*] /,'').split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g);
        for(const s of parts){const m=/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(s);if(m){try{p.append(link({title:m[1],url:url(m[2])}));}catch{p.append(doc.createTextNode(s));}}else p.append(/^\*\*/.test(s)?el('strong','',s.slice(2,-2)):/^`/.test(s)?el('code','',s.slice(1,-1)):doc.createTextNode(s));}if(p.tagName.toLowerCase()==='li'){if(!list){list=el('ul');target.append(list);}list.append(p);}else {list=null;target.append(p);}}
    }
    const ask=()=>{const a=el('a','widget-fill','Ask chat to fill this');a.href='#';a.onclick=e=>{e.preventDefault();act('chat');};content.append(a);};
    const finish=()=>{if(root.EpochWidgetViewUI)root.EpochWidgetViewUI.decorate(box,original,w,doc,ownerAct,now,()=>render(sourceWidget,doc,sourceAct,now));if(w.meta){const footer=freshness(box,w.meta,doc,act,now),renew=[...actions.children].find(n=>/\bwidget-again\b/.test(n.className));if(renew)footer.append(renew);if(actions.children.length)box.insertBefore?.(footer,actions);else actions.remove?.();}return box;};
    if (!source(sourceWidget)) { box.setAttribute('data-state','no source');content.append(el('p','widget-meta widget-no-source','No data source'));ask();return finish(); }
    if ((w.recipe || w.computed) && !w.runtime?.hasValue && !(w.runtime?.hasValue===undefined && w.runtime?.status==='idle' && w.runtime?.checkedAt)) {
      box.setAttribute('data-state',w.runtime?.error?'error':'empty');content.append(el('p','widget-meta',w.runtime?.error || 'Not refreshed yet'));
      ask();const first=button('Refresh','refresh');first.className='btn';actions.append(first); box.append(actions); return finish();
    }
    if (w.runtime?.status === 'unavailable') { box.setAttribute('data-state','error');content.append(el('p','widget-meta',w.runtime.error || 'Source unavailable')); return finish(); }
    if(connected?.types.includes(w.type))connected.render(w,doc,act,now,content);
    if(!localBody)switch(renderType){
      case 'carousel': content.append(carousel().render(w,doc,act,now,api));break;
      case 'stat': content.append(el('div','widget-number',d.value),el('p','widget-meta',d.label));if(d.previous!==undefined&&typeof d.value==='number') content.append(el('p','widget-delta',(d.value-d.previous>=0?'+':'')+(d.value-d.previous)+' vs last value'));break;
      case 'chart': content.append(plot(d.values,d.style,d.labels,d.unit,d.xLabel));break;
      case 'table': {const t=el('table'),h=el('tr');d.columns.forEach(x=>h.append(el('th','',x)));const head=el('thead');head.append(h);t.append(head);const body=el('tbody');d.rows.forEach(r=>{const tr=el('tr');r.forEach(x=>tr.append(el('td','',x)));body.append(tr);});t.append(body);content.append(alignNumbers(t));break;}
      case 'list':case 'feed':case 'links': {const list=el('ul','widget-list');d.items.forEach(x=>{const li=el('li');li.append(link(x),el('small','widget-meta',x.meta));list.append(li);});content.append(list);if(!d.items.length)content.append(el('p','widget-meta','No items yet'));break;}
      case 'note':if(editable(w)){const preview=el('div','widget-markdown');markdown(d.text,preview);content.append(preview);
        const input=el('textarea','widget-note');input.hidden=true;input.value=d.text;input.maxLength=12000;input.setAttribute('aria-label','Note text');input.placeholder='Write a note';input.rows=Math.max(3,d.text.split('\n').length);
        input.oninput=()=>{input.rows=Math.max(3,input.value.split('\n').length);act('text',input.value);};
        const edit=button('Edit note','edit-note');edit.onclick=()=>{preview.hidden=true;input.hidden=false;edit.hidden=true;input.focus();};
        input.onblur=()=>{preview.textContent='';markdown(input.value,preview);preview.hidden=false;input.hidden=true;edit.hidden=false;};
        content.append(input,edit);}else markdown(d.text);break;
      case 'ai':markdown(d.text);break;
      case 'checklist': {
        let dragging;
        d.items.forEach((x,i)=>{const row=el('div','widget-check'),input=el('input'),text=el('span','',x.text);input.type='checkbox';input.checked=x.done;input.setAttribute('aria-label',x.text);input.onchange=()=>act('check',{index:i,done:input.checked});row.append(input,text);
          if(editable(w)){
            row.draggable=true;row.ondragstart=e=>{if(e.target.tagName==='INPUT'){e.preventDefault();return;}dragging=i;e.dataTransfer.setData('text/plain',String(i));};row.ondragover=e=>e.preventDefault();row.ondrop=e=>{e.preventDefault();if(Number.isInteger(dragging)&&dragging!==i)act('reorder',{from:dragging,to:i});dragging=undefined;};
            text.ondblclick=()=>{const edit=el('input','widget-input');edit.value=x.text;edit.maxLength=500;edit.setAttribute('aria-label','Edit item');text.hidden=true;row.append(edit);edit.oninput=()=>{text.textContent=edit.value;act('edit',{index:i,text:edit.value});};edit.onblur=()=>{text.hidden=false;edit.remove();};edit.onkeydown=e=>{if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();edit.blur();}};edit.focus();edit.select();};
            const remove=button('×','delete',{index:i});remove.className='widget-delete';remove.setAttribute('aria-label','Delete '+x.text);row.append(remove);
            row.onkeydown=e=>{if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)&&e.target===row){e.preventDefault();const to=i+(e.key==='ArrowUp'?-1:1);if(to>=0&&to<d.items.length)act('reorder',{from:i,to});}};row.tabIndex=0;row.title='Drag to reorder · Alt + arrow keys';
          }
          content.append(row);
        });
        if(editable(w)){const add=el('input','widget-input widget-add');add.placeholder='+ Add item';add.maxLength=500;add.setAttribute('aria-label','Add item');add.onkeydown=e=>{if(e.key==='Enter'&&add.value.trim()){e.preventDefault();const text=add.value.trim();add.value='';act('add',text);}};content.append(add);}break;
      }
      case 'timer':case 'countdown': {const sec=Math.max(0,Math.ceil(d.seconds-(d.running?(now-d.startedAt)/1000:0)));content.append(el('div','widget-number',Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')));actions.append(button(d.running?'Pause':'Start','timer'));break;}
      case 'time-until': {const result=timeUntil(d,now),time=el('div','widget-time');if(d.label)time.append(el('span','widget-time-label',d.label+' · '));time.append(el('span','widget-time-value',d.label?result.text.slice(d.label.length+3):result.text));content.append(time);if(result.progress!==undefined){const bar=el('progress','widget-progress');bar.max=1;bar.value=result.progress;bar.setAttribute('aria-label','Work day progress');content.append(bar);}break;}
      case 'clock': {const d=clockZones(w.data);d.zones.forEach(z=>{const row=el('div','widget-clock-row');row.append(el('div','widget-time widget-time-value',new Intl.DateTimeFormat(undefined,{timeZone:z,hour:'2-digit',minute:'2-digit'}).format(now)),el('small','widget-meta',z.split('/').at(-1).replace(/_/g,' ')));content.append(row);});if(d.localFallback)content.append(el('p','widget-meta','Local time · '+d.zones[0]));break;}
      case 'weather':content.append(el('p','widget-weather',d.text || 'Weather unavailable'));break;
      case 'image':if(d.url){const img=el('img');img.src=url(d.url);img.alt=d.alt;img.referrerPolicy='no-referrer';img.onerror=()=>box.setAttribute('data-state','error');content.append(img);}else content.append(el('p','widget-meta',d.alt));break;
      case 'watch': {const v=w.watch;content.append(el('div','widget-number watch-value',d.value||'—'),el('p','widget-meta',v?.status==='lost'?'Value lost':v?.changedAt?'Changed '+new Date(v.changedAt).toLocaleString():'No changes'));
        if(w.runtime?.error)content.append(el('p','widget-meta',w.runtime.error));if(v){if(v.checkedAt)content.append(el('p','widget-meta','Checked '+new Date(v.checkedAt).toLocaleString()));const ns=(v.history||[]).map(x=>x.number).filter(Number.isFinite);if(ns.length>1)content.append(plot(ns,'sparkline',[],w.watch.locator?.pattern?.prefix||w.watch.locator?.pattern?.suffix||'Value','Check'));else {const ul=el('ul','widget-list');(v.history||[]).slice(-4).reverse().forEach(x=>ul.append(el('li','widget-meta',x.value)));content.append(ul);}actions.append(button('Check now','refresh'));if(v.status==='lost')actions.append(button('Re-find with AI','refind'),button('Pick again','pick'));}break;}
    }
    if(!localBody&&['list','feed','links','checklist','carousel'].includes(w.type)&&!w.data.items.length)box.setAttribute('data-state','empty');
    if(!localBody&&(w.type==='chart'&&!d.values.length||w.type==='table'&&!d.rows.length||['note','ai'].includes(w.type)&&!d.text.trim()||w.type==='stat'&&d.value===''||w.type==='watch'&&!d.value||w.type==='image'&&!d.url))box.setAttribute('data-state','empty');
    if(box.getAttribute('data-state')==='empty')ask();
    if(w.meta?.error || w.runtime?.error || w.watch?.status==='lost')box.setAttribute('data-state','error');
    if(w.type==='weather'&&/^(?:Weather unavailable|Weather is off)$/.test(content.textContent))box.setAttribute('data-state','error');
    if(w.recipe||w.computed){
      if(w.meta)actions.append(again());
      if(!w.meta){const checked = w.runtime?.checkedAt ? new Date(w.runtime.checkedAt) : null;
      const stamp = checked && (checked.toDateString() === new Date(now).toDateString()
        ? checked.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hour12:false})
        : checked.toLocaleDateString(undefined,{month:'short',day:'numeric'}));
      const footer = el('p','widget-meta widget-refresh',w.runtime?.status==='paused'?'Paused at spending cap':w.runtime?.status==='refreshing'?'Refreshing…':w.runtime?.error|| (stamp?'Refreshed '+stamp:'Not refreshed yet'));
      if(checked)footer.title=checked.toLocaleString();
      footer.append(again());box.append(footer);}
    }
    if(actions.children.length)box.append(actions);
    return finish();
  }
  const api={ TYPES,LABELS,numeric,alignNumbers,FONTS,SIZES,style,localZone,clockZones,timeUntil,minHeight,layout,plain,bad,str,number,array,url,data,recipe,interval,grid,defaults,source,widget,interact,estimate,render,freshness,view:v=>views().validate(v),templates:templates() };
  if(typeof module!=='undefined') module.exports=api; else root.EpochWidgets=api;
})(typeof globalThis!=='undefined'?globalThis:this);

if(typeof module!=='undefined' && require.main === module){
 const a=require('node:assert/strict'),K=module.exports,local=K.localZone();
 for(const zones of [undefined,[],['Not a zone'],['Invalid','Also invalid']]){const d=K.data('clock',{zones});a.deepEqual(d,{zones:[]});a.deepEqual(K.clockZones(d),{zones:[local],localFallback:true});}
 a.deepEqual(K.data('clock',{zones:['Lisbon','New York']}).zones,['Europe/Lisbon','America/New_York']);
 a.deepEqual(K.data('clock',{zones:['Europe/Lisbon']}).zones,['Europe/Lisbon']);
 a.deepEqual(K.clockZones({zones:['Unknown city']}).unresolvedZones,['Unknown city']);
 const supported=Intl.supportedValuesOf;try{Intl.supportedValuesOf=()=>['Europe/Example','America/Example'];a.deepEqual(K.data('clock',{zones:['Example']}),{zones:[]});}finally{Intl.supportedValuesOf=supported;}
 a.deepEqual(K.data('clock',{zones:['Lisbon'],localFallback:true}),{zones:['Europe/Lisbon']});
 a.deepEqual(K.data('clock',{zones:['Mumbai','Bangalore','Delhi','San Francisco','LA','Seattle','Boston','NYC']}).zones,['Asia/Calcutta','America/Los_Angeles','America/New_York'].map(z=>new Intl.DateTimeFormat(undefined,{timeZone:z}).resolvedOptions().timeZone));
 a.deepEqual(K.clockZones({zones:['Lisbon','Unknown city']}).unresolvedZones,['Unknown city']);
 a.deepEqual(K.clockZones({zones:['constructor']}).unresolvedZones,['constructor']);
 a.equal(K.clockZones({zones:['Beijing','Shanghai']}).zones[0],'Asia/Shanghai');
 const now=(h,m,day=27)=>new Date(2026,9,day,h,m).getTime(),d=K.data('time-until',{until:'17:30',from:'09:00'});
 for(const [h,m,text,progress]of [[8,0,'9h 30m until 17:30',0],[15,16,'2h 14m until 17:30',376/510],[17,30,'17:30 passed',1],[23,59,'17:30 passed',1],[0,0,'17h 30m until 17:30',0]]){const r=K.timeUntil(d,now(h,m));a.equal(r.text,text);a.equal(r.progress,progress);}
 a.equal(K.timeUntil(d,now(0,1,28)).text,'17h 29m until 17:30');
 for(const [h,m,text,progress]of [[21,0,'9h 0m until 06:00',0],[23,0,'7h 0m until 06:00',1/8],[0,0,'6h 0m until 06:00',2/8],[5,59,'1m until 06:00',479/480],[6,1,'23h 59m until 06:00',0]]){const r=K.timeUntil({until:'06:00',from:'22:00'},now(h,m));a.equal(r.text,text);a.equal(r.progress,progress);}
 a.equal(K.timeUntil({until:'00:00'},now(23,0)).text,'1h 0m until 00:00');
 a.equal(K.timeUntil({until:'00:00',from:'22:00'},now(23,0)).progress,.5);
 const tz=process.env.TZ;try{process.env.TZ='Europe/Lisbon';for(const [month,day,hours,progress]of [[9,25,7,2/9],[2,29,5,2/7]]){const r=K.timeUntil({until:'06:00',from:'22:00'},new Date(2026,month,day,0,0).getTime());a.equal(r.text,hours+'h 0m until 06:00');a.equal(r.progress,progress);}}finally{if(tz===undefined)delete process.env.TZ;else process.env.TZ=tz;}
 a.equal(K.timeUntil({until:'17:30',label:'Work ends'},now(15,16)).text,'Work ends · 2h 14m');
 a.equal(K.timeUntil({until:'17:30',label:'Work ends'},now(18,0)).text,'Work ends · Passed');
 for(const until of ['24:00','9:00','12:60'])a.throws(()=>K.data('time-until',{until}),/HH:MM/);
 a.equal(K.widget({id:'until',type:'time-until',data:{until:'17:30'},source:{kind:'live',data:'time-until'}}).source.kind,'live');
 // Looks: allow-listed words, hex colours and bounded radii only; null clears one key.
 a.deepEqual(K.style({font:'dot',color:'#FFF',accent:'#ff6a2b',background:'#09090aCC',border:'#333',radius:0,size:'large'}),{font:'dot',color:'#fff',accent:'#ff6a2b',background:'#09090acc',border:'#333',radius:0,size:'large'});
 a.deepEqual(K.style({color:null,radius:4},{color:'#fff',font:'mono'}),{font:'mono',radius:4});
 for(const bad of [{color:'red'},{color:'#fff;background:url(x)'},{background:'url(https://evil.test/x.png)'},{border:'1px solid red'},{font:'Comic Sans'},{font:"x'}*{"},{radius:33},{radius:2.5},{radius:'4px'},{size:'99px'},{position:'fixed'},{css:'*{}'},['#fff']])a.throws(()=>K.style(bad),/bad-input|style|colour|font|radius|size/,JSON.stringify(bad));
 a.equal(K.widget({id:'s',type:'note',data:{text:'x'},source:{kind:'owner'},style:{font:'dot'}}).style.font,'dot');
 a.equal(K.widget({id:'leg',type:'stat',source:{kind:'dot',data:'spend'}}).source.kind,'epoch');
 for(const preset of K.templates.DESIGNS)a.equal(K.style({preset}).preset,preset);for(const preset of ['Glass','frosted','glass;x:y',1,null+''])a.throws(()=>K.style({preset}),/design is one of/);
 a.deepEqual(['1,204','€12.50','-4','42%','3.2k','2026-11-14','12:18','PS5',''].map(K.numeric),[true,true,true,true,true,false,false,false,false]);
 a.throws(()=>K.widget({id:'s',type:'note',data:{text:'x'},source:{kind:'owner'},style:{color:'expression(alert(1))'}}),/hex colour/);
 // Placement: cards rise into blank rows; an explicit column and span are kept.
 const cards=[{id:'a',type:'note',grid:{x:0,y:0,w:6,h:3}},{id:'b',type:'note',grid:{x:6,y:9,w:6,h:3}},{id:'c',type:'note',grid:{x:2,y:20,w:4,h:3}}];
 K.layout(cards);a.deepEqual(cards.map(c=>[c.grid.x,c.grid.y,c.grid.w]),[[0,0,6],[6,0,6],[2,3,4]]);
 const big=[{id:'a',type:'note',grid:{x:0,y:0,w:6,h:3},style:{size:'huge'}},{id:'b',type:'note',grid:{x:6,y:0,w:6,h:3}}];K.layout(big,undefined,'large');a.deepEqual(big.map(c=>c.grid.h),[3,3],'explicit row heights survive text size');
 const moved=[{id:'a',type:'note',grid:{x:0,y:0,w:12,h:3}},{id:'b',type:'note',grid:{x:0,y:0,w:6,h:3}}];K.layout(moved,'b');a.deepEqual(moved.map(c=>c.grid.y),[3,0],'the moved card wins its row and the other packs right below');
 console.log('widget-kit self-check ok · local/city zones, time until and progress, looks and placement');
}
