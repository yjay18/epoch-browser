// Execute the production isolated-world script against a small hostile page DOM, under plain Node.
'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),{script}=require('../watch-page');
const listeners=new Map(),nodes=[];
function node(tag,text='',attrs={}){
 const n={localName:tag,nodeType:1,children:[],dataset:{},style:{},textContent:text,labels:[],attrs,
   get outerHTML(){return '<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'>';},
   get id(){return attrs.id||'';},getAttribute:k=>attrs[k]||null,contains(other){return this===other||this.children.includes(other);},getClientRects:()=>[{}],getBoundingClientRect:()=>({x:1,y:2,width:30,height:20}),
   matches:s=>['input','textarea','select'].includes(tag)&&s.includes(tag),
   closest:s=>s.startsWith('form')?n.form||null:null,querySelectorAll:()=>[],querySelector:()=>null,
   append(...xs){this.children.push(...xs);},attachShadow:()=>({append(){}}),remove(){this.removed=true;}};return n;
}
const document={querySelectorAll:css=>css==='*'||css.includes('h1,h2')?nodes:css.startsWith('#')?nodes.filter(n=>n.id===css.slice(1)):nodes.filter(n=>{const m=/^\[([^=]+)="([^"]+)"\]$/.exec(css);return m&&n.attrs[m[1]]===m[2];}),createElement:tag=>node(tag),documentElement:node('html'),addEventListener:(e,f)=>listeners.set(e,f),removeEventListener:e=>listeners.delete(e)};
const context=vm.createContext({window:{},document,CSS:{escape:s=>s}}),run=(op,arg)=>vm.runInContext(script(op,arg),context);
const anchor=node('p','Price'),price=node('span','$12',{id:'price','data-testid':'metric'}),parent=node('section');parent.children=[anchor,price];price.parentElement=parent;price.previousElementSibling=anchor;nodes.push(anchor,price);
const loc={css:'#price',tag:'span',attrs:{id:'price','data-testid':'metric'},anchor:'Price',pattern:{kind:'number',prefix:'$',suffix:''}};
assert.equal(run('read',{locator:loc}).value,'$12');
price.attrs.id='redesigned';price.localName='strong';assert.equal(run('read',{locator:loc}).via,'attribute');
delete price.attrs['data-testid'];assert.equal(run('read',{locator:loc}).via,'anchor');
anchor.textContent='New layout';assert.equal(run('read',{locator:loc}).via,'pattern');
price.textContent='€14';assert.equal(run('read',{locator:loc}),null);
price.textContent='$14';const duplicate=node('b','$20');nodes.push(duplicate);assert.equal(run('read',{locator:loc}),null,'ambiguous value pattern stays lost');nodes.pop();
for(const [type,attrs]of [['password',{type:'password'}],['card',{autocomplete:'cc-number'}],['otp',{autocomplete:'one-time-code'}]]){
 const field=node('input','',{id:type,...attrs});nodes.push(field);const link=node('a','Ferry timetable changes',{href:'https://news.example/ferry'});link.href='https://news.example/ferry';nodes.push(link);assert.equal(run('outline').find(x=>x.text==='Ferry timetable changes')?.url,'https://news.example/ferry','a headline link is outlined with its address');nodes.pop();
{ // an RSS feed has no body or layout: its items, never a card number in them
  const items=[['Tram line opens','https://news.example/tram','Tue, 20 Oct 2026'],['Card 4111 1111 1111 1111','https://x.example/','']].map(([t,u,d])=>{const it=node('item'),kids={title:node('title',t),link:node('link',u),pubDate:node('pubDate',d)};it.querySelector=k=>kids[k]||null;return it;});
  const saved=document.querySelectorAll;document.querySelectorAll=css=>css==='item,entry'?items:[];document.querySelector=css=>css==='rss,feed'||css==='item,entry'?items[0]:null; // Chromium's XML viewer keeps the source nodes
  const out=run('outline');document.querySelectorAll=saved;delete document.querySelector;
  assert.equal(JSON.stringify(out.map(x=>[x.text,x.url])),JSON.stringify([['Tram line opens · Tue, 20 Oct 2026','https://news.example/tram']]),'feed items, with no card-like item');
}
run('pick');listeners.get('click')({target:field,preventDefault(){},stopImmediatePropagation(){}});assert.equal(run('result'),null,type+' refused in picker');run('cleanup');nodes.pop();
}
const password=node('input','',{type:'password'}),secret=node('span','never show this'),form=node('form');form.querySelector=()=>password;secret.form=form;nodes.push(secret);assert.ok(!JSON.stringify(run('outline')).includes('never show this'),'outline excludes sensitive form descendants');nodes.pop();
nodes.push(node('span','Card number: 4111 1111 1111 1111'),node('p','Password: very-secret'));assert.ok(!JSON.stringify(run('outline')).includes('very-secret'));assert.ok(!JSON.stringify(run('outline')).includes('4111'));nodes.splice(-2);
const link=node('a','Ferry timetable changes',{href:'https://news.example/ferry'});link.href='https://news.example/ferry';nodes.push(link);assert.equal(run('outline').find(x=>x.text==='Ferry timetable changes')?.url,'https://news.example/ferry','a headline link is outlined with its address');nodes.pop();
{ // an RSS feed has no body or layout: its items, never a card number in them
  const items=[['Tram line opens','https://news.example/tram','Tue, 20 Oct 2026'],['Card 4111 1111 1111 1111','https://x.example/','']].map(([t,u,d])=>{const it=node('item'),kids={title:node('title',t),link:node('link',u),pubDate:node('pubDate',d)};it.querySelector=k=>kids[k]||null;return it;});
  const saved=document.querySelectorAll;document.querySelectorAll=css=>css==='item,entry'?items:[];document.querySelector=css=>css==='rss,feed'||css==='item,entry'?items[0]:null; // Chromium's XML viewer keeps the source nodes
  const out=run('outline');document.querySelectorAll=saved;delete document.querySelector;
  assert.equal(JSON.stringify(out.map(x=>[x.text,x.url])),JSON.stringify([['Tram line opens · Tue, 20 Oct 2026','https://news.example/tram']]),'feed items, with no card-like item');
}
run('pick');listeners.get('click')({target:price,preventDefault(){},stopImmediatePropagation(){}});assert.equal(run('result').value,'$14');assert.equal(run('result').locator.css,'#redesigned');assert.ok(!listeners.has('click'),'picker removes all handlers after pick');
run('pick');listeners.get('keydown')({key:'Escape',preventDefault(){},stopImmediatePropagation(){}});assert.equal(run('result').cancelled,true);assert.ok(!listeners.has('keydown'),'Escape cleans up');
assert.equal(run('candidate',{css:'input[type="password"]'}),null);
{ // a billing card: the amount takes no pointer events and its digits sit in their own spans, so the pointer only ever reaches the card
  const rect=(l,t,w,h)=>()=>({x:l,y:t,left:l,top:t,right:l+w,bottom:t+h,width:w,height:h});
  const card=node('div','Spend this month $34.15'),head=node('p','Spend this month'),amount=node('p','$34.15',{id:'spend'}),digit=node('span','34');
  card.children=[head,amount];amount.children=[digit];head.parentElement=amount.parentElement=card;digit.parentElement=amount;amount.previousElementSibling=head;
  card.getBoundingClientRect=rect(0,0,400,200);head.getBoundingClientRect=rect(10,10,200,20);amount.getBoundingClientRect=rect(10,40,120,40);digit.getBoundingClientRect=rect(30,40,40,40);
  const before=nodes.splice(0,nodes.length,card,head,amount,digit),hit={target:card,clientX:40,clientY:60,preventDefault(){},stopImmediatePropagation(){}};
  run('pick');listeners.get('pointermove')(hit);listeners.get('click')(hit);
  assert.equal(run('result').value,'$34.15','the amount under the pointer is picked, not the card or one digit run');assert.equal(run('result').locator.css,'#spend');assert.equal(run('result').locator.anchor,'Spend this month');
  run('pick');listeners.get('click')({...hit,clientY:15});assert.equal(run('result').value,'Spend this month','the label is still pickable');
  nodes.splice(0,nodes.length,...before);
}
console.log('watch-page isolated-world self-check ok · 24 checks');
