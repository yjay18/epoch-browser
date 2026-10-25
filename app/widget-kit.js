// Shared, data-only widget contract. Future custom code must use plugin-host's sandbox, never this renderer.
(function (root) {
  'use strict';
  const TYPES = ['stat','chart','table','list','feed','note','checklist','timer','countdown','clock','links','image','watch','ai'];
  const LABELS = Object.fromEntries(TYPES.map(t => [t, t === 'ai' ? 'AI summary' : t[0].toUpperCase() + t.slice(1)]));
  const minHeight = w => w.type === 'watch' ? 5 : (w.recipe||w.computed) ? 4 : w.type === 'clock' ? Math.max(3, Math.ceil((w.data?.zones?.length || 1) * 50 / 68) + 1) : 3;
  function layout(widgets) {
    const placed = [];
    for (const w of [...widgets].sort((a,b) => a.grid.y-b.grid.y || a.grid.x-b.grid.x)) {
      w.grid.h = Math.max(w.grid.h, minHeight(w));
      while (placed.some(o => w.grid.x < o.grid.x+o.grid.w && w.grid.x+w.grid.w > o.grid.x && w.grid.y < o.grid.y+o.grid.h && w.grid.y+w.grid.h > o.grid.y)) {
        if (++w.grid.y > 1000) bad('Dashboard grid is full');
      }
      placed.push(w);
    }
    return widgets;
  }
  const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const bad = text => { throw Object.assign(new Error(text), { code: 'bad-input' }); };
  const str = (v, max = 4000) => typeof v === 'string' && v.length <= max ? v : bad('expected text, at most ' + max + ' characters');
  const number = v => typeof v === 'number' && Number.isFinite(v) ? v : bad('expected a finite number');
  const array = (v, max = 100) => Array.isArray(v) && v.length <= max ? Array.from(v) : bad('too many or invalid items');
  function url(v) { const u = new URL(str(v, 2048)); if (!['https:','http:'].includes(u.protocol) || u.username || u.password) bad('use an http or https URL without credentials'); return u.href; }
  function data(type, d) {
    if (!TYPES.includes(type) || !plain(d)) bad('unknown widget type or invalid data');
    switch (type) {
      case 'stat': return { value: typeof d.value === 'number' ? number(d.value) : str(d.value, 200), label: str(d.label || '', 200), ...(d.previous !== undefined ? { previous: number(d.previous) } : {}) };
      case 'chart': return { style: ['line','bar','sparkline'].includes(d.style) ? d.style : 'line', values: array(d.values).map(number), labels: array(d.labels || []).map(x => str(x, 100)) };
      case 'table': return { columns: array(d.columns, 12).map(x => str(x, 100)), rows: array(d.rows).map(r => array(r, 12).map(x => typeof x === 'number' ? number(x) : str(x, 1000))) };
      case 'list': case 'feed': case 'links': return { items: array(d.items).map(x => { if (!plain(x)) bad('invalid list item'); return { title: str(x.title, 500), ...(x.url ? { url: url(x.url) } : {}), meta: str(x.meta || '', 500) }; }) };
      case 'note': case 'ai': return { text: str(d.text || '', 12000) };
      case 'checklist': return { items: array(d.items).map(x => ({ text: str(x.text, 500), done: x.done === true })) };
      case 'timer': case 'countdown': return { seconds: Math.max(0, Math.min(31536000, number(d.seconds ?? 1500))), startedAt: Math.max(0, number(d.startedAt || 0)), running: d.running === true };
      case 'clock': return { zones: array(d.zones, 8).map(z => { str(z, 80); try { new Intl.DateTimeFormat(undefined, { timeZone: z }).format(); } catch { bad('unknown time zone'); } return z; }) };
      case 'image': return { url: d.url ? url(d.url) : '', alt: str(d.alt || '', 500) };
      case 'watch': return { value: str(d.value || '', 2000) };
    }
  }
  function recipe(r) {
    if (!plain(r)) bad('invalid recipe');
    return { urls: array(r.urls, 5).map(url), instructions: str(r.instructions, 2000), shape: str(r.shape, 2000) };
  }
  function interval(v, min = 15, max = 1440) { return Number.isInteger(v) && (v === 0 || v >= min && v <= max) ? v : bad('schedule is outside its allowed range'); }
  function grid(g = {}) {
    const n = (v, lo, hi, fallback) => Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
    const w = n(g.w, 2, 12, 4); return { x: n(g.x, 0, 12-w, 0), y: n(g.y, 0, 1000, 0), w, h: n(g.h, 2, 12, 3) };
  }
  function defaults(type) {
    const all = { stat:{value:0,label:'Value'},chart:{values:[2,5,4,8,7,10]},table:{columns:['Name','Value'],rows:[['Example',1]]},list:{items:[]},feed:{items:[]},links:{items:[]},note:{text:''},ai:{text:''},checklist:{items:[{text:'Your first task',done:false}]},timer:{seconds:1500},countdown:{seconds:3600},clock:{zones:['Europe/Lisbon']},image:{url:'',alt:'Add an image URL'},watch:{value:'Use /watch to pick a value'} };
    return data(type, all[type]);
  }
  function widget(w) {
    if (!plain(w)) bad('invalid widget');
    const out = { id: str(w.id, 80), type: str(w.type, 20), title: str(w.title || w.type, 120), grid: grid(w.grid), data: data(w.type, w.data || defaults(w.type)) };
    if (w.computed) { const c=w.computed;if(!plain(c)||!['stat','chart','table','list'].includes(w.type)||!['javascript','python','command'].includes(c.layer)||!/^[a-z][a-z0-9-]{0,47}$/.test(c.workspace)||typeof c.script!=='string'||!c.script||c.script.length>240||c.script.startsWith('/')||['.jobs','.home','.tmp'].includes(c.script.split('/')[0])||c.script.split('/').some(p=>!p||p==='..'||p==='.'||/[\\:\x00-\x1f]/.test(p))||!/^[a-f0-9]{64}$/.test(c.digest))bad('invalid computed widget');out.computed={workspace:c.workspace,script:c.script,layer:c.layer,digest:c.digest};out.schedule=interval(w.schedule??120);}
    if (w.recipe) { out.recipe = recipe(w.recipe); if (!out.recipe.urls.length) bad('a recipe needs a start URL'); out.schedule = interval(w.schedule ?? 120); out.space = str(w.space || 'home',80); }
    return out;
  }
  function estimate({ schedule, costs = [], inTokens = 5000, outTokens = 800, inPrice = 0, outPrice = 0 }) {
    if (!schedule) return 0;
    const samples = costs.filter(v => Number.isFinite(v) && v >= 0).slice(-10);
    const per = samples.length ? samples.reduce((a,b)=>a+b,0)/samples.length : (inTokens * inPrice + outTokens * outPrice)/1e6;
    return per * (30*24*60 / schedule);
  }
  function render(w, doc, act = () => {}, now = Date.now()) {
    const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className=cls; if (text != null) n.textContent=String(text); return n; };
    const box = el('div','widget-body'), content = el('div','widget-content'), actions = el('div','widget-actions'), d=w.data;
    box.append(content);
    const link = x => { const n=el(x.url?'a':'span','',x.title); if(x.url){n.href=url(x.url);n.onclick=e=>{e.preventDefault();act('open',x.url);};} return n; };
    const button = (text, name, val) => {const b=el('button','btn',text);b.onclick=()=>act(name,val);return b;};
    function plot(values, style='line') {
      const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('viewBox','0 0 300 80');svg.setAttribute('role','img');svg.setAttribute('aria-label',values.join(', '));svg.classList.add('widget-chart');
      if(values.length){const lo=Math.min(...values),span=Math.max(...values)-lo||1;const p=values.map((v,i)=>[5+i*290/Math.max(1,values.length-1),75-(v-lo)/span*65]);
        if(style==='bar') p.forEach(([x,y],i)=>{const r=doc.createElementNS(svg.namespaceURI,'rect');r.setAttribute('x',i * 300/values.length + 4);r.setAttribute('y',y);r.setAttribute('width',Math.max(1,300/values.length-8));r.setAttribute('height',80-y);svg.append(r);});
        else {const path=doc.createElementNS(svg.namespaceURI,'polyline');path.setAttribute('points',p.map(x=>x.join(',')).join(' '));path.setAttribute('fill','none');svg.append(path);}}
      return svg;
    }
    function markdown(text) {
      for(const line of text.split('\n')) {const p=el(/^#{1,3} /.test(line)?'h3':'p');const parts=line.replace(/^#{1,3} |^[-*] /,'').split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g);
        for(const s of parts){const m=/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(s);if(m){try{p.append(link({title:m[1],url:url(m[2])}));}catch{p.append(doc.createTextNode(s));}}else p.append(/^\*\*/.test(s)?el('strong','',s.slice(2,-2)):/^`/.test(s)?el('code','',s.slice(1,-1)):doc.createTextNode(s));}content.append(p);}
    }
    switch(w.type){
      case 'stat': content.append(el('div','widget-number',d.value),el('p','widget-meta',d.label));if(d.previous!==undefined&&typeof d.value==='number') content.append(el('p','widget-delta',(d.value-d.previous>=0?'+':'')+(d.value-d.previous)+' vs last value'));break;
      case 'chart': content.append(plot(d.values,d.style));break;
      case 'table': {const t=el('table'),h=el('tr');d.columns.forEach(x=>h.append(el('th','',x)));const head=el('thead');head.append(h);t.append(head);const body=el('tbody');d.rows.forEach(r=>{const tr=el('tr');r.forEach(x=>tr.append(el('td','',x)));body.append(tr);});t.append(body);content.append(t);break;}
      case 'list':case 'feed':case 'links': {const list=el('ul','widget-list');d.items.forEach(x=>{const li=el('li');li.append(link(x),el('small','widget-meta',x.meta));list.append(li);});content.append(list);if(!d.items.length)content.append(el('p','widget-meta','No items yet'));break;}
      case 'note':case 'ai':markdown(d.text);break;
      case 'checklist':d.items.forEach((x,i)=>{const l=el('label','widget-check'),input=el('input');input.type='checkbox';input.checked=x.done;input.onchange=()=>act('check',{index:i,done:input.checked});l.append(input,el('span','',x.text));content.append(l);});break;
      case 'timer':case 'countdown': {const sec=Math.max(0,Math.ceil(d.seconds-(d.running?(now-d.startedAt)/1000:0)));content.append(el('div','widget-number',Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')));actions.append(button(d.running?'Pause':'Start','timer'));break;}
      case 'clock':d.zones.forEach(z=>{const row=el('div','widget-clock-row');row.append(el('div','widget-time',new Intl.DateTimeFormat(undefined,{timeZone:z,hour:'2-digit',minute:'2-digit'}).format(now)),el('small','widget-meta',z));content.append(row);});break;
      case 'image':if(d.url){const img=el('img');img.src=url(d.url);img.alt=d.alt;img.referrerPolicy='no-referrer';content.append(img);}else content.append(el('p','widget-meta',d.alt));break;
      case 'watch': {const v=w.watch;content.append(el('div','widget-number watch-value',d.value||'—'),el('p','widget-meta',v?.status==='lost'?'Value lost':v?.changedAt?'Changed '+new Date(v.changedAt).toLocaleString():'No changes'));
        if(w.runtime?.error)content.append(el('p','widget-meta',w.runtime.error));if(v){if(v.checkedAt)content.append(el('p','widget-meta','Checked '+new Date(v.checkedAt).toLocaleString()));const ns=(v.history||[]).map(x=>x.number).filter(Number.isFinite);if(ns.length>1)content.append(plot(ns,'sparkline'));else {const ul=el('ul','widget-list');(v.history||[]).slice(-4).reverse().forEach(x=>ul.append(el('li','widget-meta',x.value)));content.append(ul);}actions.append(button('Check now','refresh'));if(v.status==='lost')actions.append(button('Re-find with AI','refind'),button('Pick again','pick'));}break;}
    }
    if(w.recipe||w.computed){actions.append(button('Refresh','refresh'));content.append(el('p','widget-meta',w.runtime?.status==='paused'?'Paused at spending cap':w.runtime?.status==='refreshing'?'Refreshing…':w.runtime?.error|| (w.runtime?.checkedAt?'Refreshed '+new Date(w.runtime.checkedAt).toLocaleString():'Not refreshed yet')));}
    if(actions.children.length)box.append(actions);
    return box;
  }
  const api={ TYPES,LABELS,minHeight,layout,plain,bad,str,number,array,url,data,recipe,interval,grid,defaults,widget,estimate,render };
  if(typeof module!=='undefined') module.exports=api; else root.DotWidgets=api;
})(typeof globalThis!=='undefined'?globalThis:this);
