// Production motion helpers: state changes stay synchronous and refreshed lists never re-enter.
'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
let k=1,reduced=false,rect={left:0,top:0},after={left:60,top:108},onReduced;
const root={classList:{toggle(){}}},window={matchMedia:()=>({addEventListener:(_,fn)=>onReduced=fn})},calls=[],events=[];
const style={getPropertyValue(name){return name==='--motion-k'?String(k):name.startsWith('--ease')?'cubic-bezier(.2,0,0,1)':reduced?'0ms':`calc(${name==='--t-quick'?120:name==='--t-slow'?240:170}ms * ${k})`;}};
const node=()=>({animate(frames,options){const call={frames,options,cancelled:false};calls.push(call);return {cancel(){call.cancelled=true;},finished:Promise.resolve()};}});
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../pages/motion.js'),'utf8'),{window,document:{documentElement:root,addEventListener(){}},getComputedStyle:()=>style,matchMedia:()=>({addEventListener:(_,fn)=>onReduced=fn}),WeakSet,WeakMap});
const M=window.EpochPageMotion;
a.equal(M.time('--t-base'),170);k=12;a.equal(M.time('--t-base'),2040);k=1;
const list={children:Array.from({length:10},node)};M.rows(list);a.equal(calls.length,8);a.equal(calls[7].options.delay,126);M.rows(list);a.equal(calls.length,8,'a refresh cannot replay the open stagger');M.rows(list,false);a.equal(calls.length,16,'explicit reopen can stagger again');
const card={...node(),getBoundingClientRect(){events.push('read');return rect;}};
M.flip([card],()=>{events.push('write');rect=after;});a.deepEqual(events,['read','write','read']);a.equal(calls.at(-1).frames[0].translate,'-60px -108px');
onReduced({matches:true});a.ok(calls.every(call=>call.cancelled),'enabling reduced motion cancels active transforms immediately');
let changed=false;reduced=true;const count=calls.length;M.flip([card],()=>changed=true);M.pop(card);a.ok(changed);a.equal(calls.length,count,'reduced motion preserves immediate state changes without animations');reduced=false;
// Retained values never fade. Changed values clone only presentation, with IDs stripped and no interactive controls.
let clones=0,removed=0;
const ghost={style:{},classList:{add(){}},setAttribute(k,v){this[k]=v;},removeAttribute(k){this[k]=undefined;},querySelectorAll(){return [{removeAttribute(k){a.equal(k,'id');}}];},remove(){removed++;},...node()};
const old={innerHTML:'one',cloneNode(){clones++;return ghost;}},next={innerHTML:'one',parentElement:{append(n){a.equal(n,ghost);}},offsetTop:4,offsetLeft:2,offsetWidth:50,...node()};
M.crossfade(old,next);a.equal(clones,0);next.innerHTML='two';M.crossfade(old,next);a.equal(clones,1);a.equal(ghost.inert,true);a.equal(ghost['aria-hidden'],'true');a.equal(ghost.style.pointerEvents,'none');
a.equal(calls.at(-2).frames[1].transform,'translateY(-4px)');a.equal(calls.at(-1).options.delay,calls.at(-2).options.duration,'the new value stays invisible until the old value exits');a.equal(calls.at(-1).options.fill,'backwards');
for(const name of fs.readdirSync(path.join(__dirname,'../pages')).filter(n=>n.endsWith('.html'))){const html=fs.readFileSync(path.join(__dirname,'../pages',name),'utf8');a.ok(html.indexOf('href="motion.css"')<html.indexOf('href="'+name.replace('.html','.css')+'"')||['resume.html','tasks.html','reading-list.html'].includes(name),name+' links shared tokens before page CSS');a.equal((html.match(/href="motion.css"/g)||[]).length,1);}
// Exercise the production log renderer: histories and subsequent paints stay still, only announced inserts enter.
const chatSource=fs.readFileSync(path.join(__dirname,'../pages/chat.js'),'utf8'),entered=[],messages=[{id:'old'},{id:'user'},{id:'reply'}],log={replaceChildren(...rows){this.children=rows;},scrollHeight:100};
const renderLog=vm.runInNewContext(chatSource.slice(chatSource.indexOf('function renderLog('),chatSource.indexOf('function renderSpend('))+';renderLog',{S:{messages},$:()=>log,msgNode:m=>({id:m.id}),emptyEl:{},renderSpend(){},window:{EpochPageMotion:{animate:n=>entered.push(n.id)}}});
renderLog();a.equal(entered.length,0,'history does not animate');renderLog(messages.slice(1));a.deepEqual(entered,['user','reply']);renderLog();a.equal(entered.length,2,'a re-render does not replay message entry');
// New ghost cards reveal once; polling keeps existing DOM in place instead of restarting the insertion.
const ghostSource=fs.readFileSync(path.join(__dirname,'../pages/ghost.js'),'utf8'),cards=new Map(),timers=[],ghostIds=new Map();let inserts=0;
const ghostList={children:[],insertBefore(n,next){const old=this.children.indexOf(n);if(old>=0)this.children.splice(old,1);const i=next?this.children.indexOf(next):this.children.length;this.children.splice(i,0,n);inserts++;}};
for(const id of ['count','waiting','empty','normal','peekbar'])ghostIds.set(id,{textContent:'',setAttribute(k,v){this[k]=v;}});ghostIds.set('list',ghostList);
const ghostContext=vm.createContext({cards,ghosts:[{id:1}],peekId:null,filtering:false,$:id=>ghostIds.get(id),window:{EpochPageMotion:{rows(){},pop(){},time:()=>240}},setTimeout:fn=>timers.push(fn),card(g){if(!cards.has(g.id)){const classes=new Set(),li={classes,classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)},remove(){ghostList.children.splice(ghostList.children.indexOf(this),1);}};cards.set(g.id,{li,attention:g.waiting});}return cards.get(g.id).li;}});
const bodyClasses = new Set();
ghostContext.document = { body: { classList: { contains: name => bodyClasses.has(name) } } };
const drawStart=ghostSource.indexOf('function draw()'), drawEnd=ghostSource.indexOf('/** takeover:update');
a.ok(drawStart>=0 && drawEnd>drawStart,'locate the production Ghost list update');
vm.runInContext(ghostSource.slice(drawStart,drawEnd)+';draw()',ghostContext);
const first=cards.get(1).li;a.ok(first.classes.has('inserting'));vm.runInContext('draw()',ghostContext);a.equal(inserts,1);a.equal(timers.length,1,'refresh does not replay insertion');
ghostContext.ghosts.push({id:2,waiting:true});vm.runInContext('draw()',ghostContext);a.equal(inserts,2);timers.forEach(fn=>fn());a.ok(!first.classes.has('inserting'));
vm.runInContext('filtering=true;draw()',ghostContext);
a.ok(first.hidden && !cards.get(2).li.hidden);a.equal(ghostIds.get('waiting')['aria-pressed'],'true');
vm.runInContext('filtering=false;draw()',ghostContext);
a.ok(!first.hidden);a.equal(cards.get(1).li,first);a.equal(inserts,2,'filtering retains existing cards');
ghostContext.ghosts=[{id:2}];vm.runInContext('draw()',ghostContext);a.equal(ghostList.children.length,1);a.equal(timers.length,2);
a.equal(ghostIds.get('waiting').hidden, true, 'the sole waiting card is already on screen');
bodyClasses.add('task-replay'); vm.runInContext('draw()',ghostContext);
a.equal(ghostIds.get('waiting').hidden, false, 'a recorded result keeps a way back to the waiting task');
bodyClasses.clear(); vm.runInContext('draw()',ghostContext);
a.equal(ghostIds.get('waiting').hidden, true); a.equal(inserts,2,'returning does not reinsert the live card');
const css=fs.readFileSync(path.join(__dirname,'../pages/motion.css'),'utf8');a.match(css,/prefers-reduced-motion/);a.match(css,/display var\(--t-base\) allow-discrete/);a.ok(!css.includes('transition:all'));
setImmediate(()=>{a.equal(removed,1,'exiting snapshots are removed');console.log('page motion self-check ok · tokens, slow shots, stagger lifecycle, batched FLIP, reduced motion and inert value snapshots');});
