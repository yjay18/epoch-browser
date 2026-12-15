// Runs only in isolated world 1010. Page DOM is untrusted; controls and sensitive containers never leave the page.
'use strict';
function watchPage(op, arg = {}) {
  const clean = s => String(s || '').replace(/\s+/g,' ').trim();
  const sensitive = e => {
    if(!e || e.nodeType!==1) return true;
    const form=e.closest('form,fieldset,[data-sensitive],label');
    if(form&&form!==e&&form.querySelector('input[type="password"],[autocomplete="one-time-code"],[autocomplete^="cc-"],[name*="card" i],[name*="cvv" i]'))return true;
    const controls=[...(e.matches('input,textarea,select,[contenteditable="true"]')?[e]:[]),...e.querySelectorAll('input,textarea,select,[contenteditable="true"]')];
    return controls.some(n=>{const label=clean((n.labels ? [...n.labels].map(l=>l.textContent).join(' '):'')+' '+n.outerHTML.replace(/value\s*=\s*("[^"]*"|'[^']*')/gi,''));return /password|one.time|otp|verification|security.code|cc-|card|credit|debit|cvv|cvc|payment|iban|routing|account.number|pin\b/i.test(label);}) || !!e.closest('[data-epoch-watch-ui],script,style,noscript,iframe');
  };
  const safe = t => t && t.length<=2000 && !/(?:\d[ -]?){13,19}|\b(?:password|one.time.code|cvv|cvc|card.number|security.code)\s*[:=]/i.test(t) && !/\b(?:sk-[A-Za-z0-9_-]{20,}|(?:gsk|fw|hf)_[A-Za-z0-9]{20,})/.test(t) ? t : null;
  const value = e => {
    if((e.getClientRects&&!e.getClientRects().length&&!(typeof getComputedStyle==='function'&&getComputedStyle(e).display==='contents'))||sensitive(e)||e.matches('input,textarea,select,[contenteditable]'))return null;
    return safe(clean(e.textContent));
  };
  const path = e => {const parts=[];for(let n=e;n&&n!==document.documentElement&&parts.length<16;n=n.parentElement){if(n.id){parts.unshift('#'+CSS.escape(n.id));break;}let p=n.localName;const peers=n.parentElement?[...n.parentElement.children].filter(x=>x.localName===n.localName):[];if(peers.length>1)p+=':nth-of-type('+(peers.indexOf(n)+1)+')';parts.unshift(p);}return parts.join(' > ');};
  const locator = e => {
    const v=value(e);if(v===null)return null;
    const attrs={};for(const k of ['id','data-testid','data-test','itemprop','aria-label','role']){const s=e.getAttribute(k);if(s&&s.length<200)attrs[k]=s;}
    const anchor=[e.previousElementSibling,e.parentElement?.previousElementSibling,...(e.parentElement?.children||[])].find(n=>n&&n!==e&&!n.contains(e)&&value(n)&&value(n).length<160);
    const m=/^(.*?)([-+]?\d[\d,.]*)(.*?)$/.exec(v);
    return {css:path(e),tag:e.localName,attrs,anchor:anchor?value(anchor):'',pattern:m?{kind:'number',prefix:m[1].slice(0,80),suffix:m[3].slice(0,80)}:{kind:'text',prefix:v.slice(0,60),suffix:''}};
  };
  const query = s => {try{return [...document.querySelectorAll(s)].slice(0,100);}catch{return [];}};
  if(op==='cleanup'){window.__epochWatchPicker?.cleanup();delete window.__epochWatchPicker;return true;}
  if(op==='result')return window.__epochWatchPicker?.result||null;
  if(op==='outline'){
    // An RSS/Atom feed has no laid-out text: Chromium shows application/rss+xml as plain text and text/xml in its XML
    // viewer (the source nodes are kept, unrendered). Its items by title, date, summary and link.
    const raw=document.contentType==='text/plain'?document.body?.innerText||'':'';
    const feed=/^\s*(<\?xml[^>]*>\s*)?<(rss|feed|rdf:RDF)\b/i.test(raw)?new DOMParser().parseFromString(raw,'application/xml'):document.querySelector?.('rss,feed')?document:null;
    if(feed?.querySelector('item,entry'))return [...feed.querySelectorAll('item,entry')].slice(0,100).map(e=>{
      const f=k=>clean(e.querySelector(k)?.textContent),link=e.querySelector('link');let url=clean(link?.getAttribute('href')||link?.textContent);try{url=new URL(url,location.href).href;}catch{}
      return {css:path(e),text:safe([f('title'),f('pubDate')||f('updated')||f('published'),f('description')||f('summary')].filter(Boolean).join(' · ').slice(0,300)),...(/^https?:/i.test(url)?{url}:{})};}).filter(x=>x.text);
    // Headlines are usually links (<li><a>…</a></li>, <h3><a>…</a></h3>): a link counts, with its address.
    return [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,span,div,td,dd,strong,b,li,a')].filter(e=>e.children.length===0&&value(e)).slice(0,400).map(e=>({css:path(e),text:value(e).slice(0,300),...(e.localName==='a'&&/^https?:/i.test(e.href||'')?{url:e.href}:{})}));
  }
  if(op==='read') {
    const l=arg.locator;if(!l)return null;
    const pattern = e => {const v=value(e);return v!==null&&(l.pattern.kind==='number'?v.startsWith(l.pattern.prefix)&&v.endsWith(l.pattern.suffix)&&/\d/.test(v):true);};
    const direct=query(l.css).filter(e=>value(e)!==null&&e.localName===l.tag&&Object.entries(l.attrs||{}).every(([k,v])=>e.getAttribute(k)===v));if(direct.length===1)return {value:value(direct[0]),locator:locator(direct[0]),via:'css'};
    const sets=Object.entries(l.attrs||{}).map(([k,v])=>query('['+CSS.escape(k)+'="'+CSS.escape(v)+'"]').filter(e=>value(e)!==null));
    for(const found of sets)if(found.length===1)return {value:value(found[0]),locator:locator(found[0]),via:'attribute'};
    const leaves=[...document.querySelectorAll('*')].filter(e=>!e.children.length&&value(e)!==null).slice(0,2000);
    if(l.anchor){const near=leaves.filter(e=>{const p=e.parentElement;return p&&[...p.children,...(p.previousElementSibling?[p.previousElementSibling]:[])].some(n=>n!==e&&!n.contains(e)&&value(n)===l.anchor);});if(near.length===1)return {value:value(near[0]),locator:locator(near[0]),via:'anchor'};}
    const matches=leaves.filter(e=>l.pattern.kind==='number'?(l.pattern.prefix||l.pattern.suffix)&&pattern(e):value(e).startsWith(l.pattern.prefix));
    if(matches.length===1)return {value:value(matches[0]),locator:locator(matches[0]),via:'pattern'};
    return null;
  }
  if(op==='candidate'){const es=query(arg.css).filter(e=>value(e)!==null);return es.length===1?{value:value(es[0]),locator:locator(es[0])}:null;}
  if(op==='pick') {
    window.__epochWatchPicker?.cleanup();
    const colors=arg.colors||{},accent=typeof colors.accent==='string'?colors.accent:'#ff6a2b',bg=typeof colors.panel==='string'?colors.panel:'#151516',fg=typeof colors.fg==='string'?colors.fg:'#ecebe6';
    const host=document.createElement('div');host.dataset.epochWatchUi='true';host.style.cssText='all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    const root=host.attachShadow({mode:'closed'}),outline=document.createElement('div'),label=document.createElement('div');
    outline.style.cssText='position:fixed;border:2px solid;border-radius:4px;box-sizing:border-box;pointer-events:none';outline.style.borderColor=accent;
    label.style.cssText='position:fixed;top:14px;left:14px;padding:12px 16px;font:12px ui-monospace,monospace;border-radius:8px;pointer-events:none';label.style.background=bg;label.style.color=fg;label.textContent='Watch · Click a value · Esc cancels';
    root.append(outline,label);document.documentElement.append(host);
    const state={result:null,cleanup(){if(frame&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);frame=0;document.removeEventListener('pointermove',move,true);document.removeEventListener('click',click,true);document.removeEventListener('keydown',key,true);host.remove();}};window.__epochWatchPicker=state;
    const box=n=>{const b=n.getBoundingClientRect();if(b.width||b.height||!document.createRange)return b;const r=document.createRange();r.selectNodeContents(n);return r.getBoundingClientRect();};
    // The value under the pointer, even when it takes no pointer events, sits under an overlay or is split into digit spans (§170).
    // shortcut: scans at most 5000 elements per move, index the boxes once if large pages feel slow.
    const at=e=>{let n=e.composedPath?.()[0];if(n?.nodeType!==1)n=e.target;if(!n||n.nodeType!==1)return null;const x=e.clientX,y=e.clientY;
      if(typeof x==='number'&&(n.children.length||value(n)===null)){let area=Infinity;for(const c of [...document.querySelectorAll('*')].slice(0,5000)){if(value(c)===null)continue;const b=box(c);if(x<b.left||x>b.right||y<b.top||y>b.bottom)continue;const size=b.width*b.height;if(size<=area){n=c;area=size;}}}
      while(n.parentElement&&/^[^\p{L}]{1,24}$/u.test(clean(n.parentElement.textContent))&&value(n.parentElement)!==null)n=n.parentElement;return n;};
    // §177: at most one look-up per screen frame, however fast the pointer moves
    let frame=0,last=null;const move=e=>{last=e;if(frame)return;if(typeof requestAnimationFrame!=='function')return paint(e);frame=requestAnimationFrame(()=>{frame=0;paint(last);});};
    const paint=e=>{const n=at(e);if(!n?.getBoundingClientRect)return;const b=box(n);Object.assign(outline.style,{left:b.x+'px',top:b.y+'px',width:b.width+'px',height:b.height+'px'});label.textContent=value(n)===null?'Cannot watch sensitive fields':'Watch · '+clean(n.textContent).slice(0,100)+' · Click to pick · Esc cancels';};
    const click=e=>{e.preventDefault();e.stopImmediatePropagation();const n=at(e),l=n&&locator(n);if(!l){label.textContent='Choose a value outside sensitive fields';return;}state.result={value:value(n),locator:l};state.cleanup();};
    const key=e=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();state.result={cancelled:true};state.cleanup();}};
    document.addEventListener('pointermove',move,true);document.addEventListener('click',click,true);document.addEventListener('keydown',key,true);return true;
  }
  return null;
}
const script = (op,arg={}) => '('+watchPage.toString()+')('+JSON.stringify(op)+','+JSON.stringify(arg)+')';
module.exports={watchPage,script,WORLD:1010};
