// Editable Library pieces in board coordinates.
(function (root) {
'use strict';
const C = typeof module === 'object' ? require('./draw-core') : root.DotDrawCore;
const kits = [];
let section;
function add(name, elements) {
  const box = C.union(elements);
  kits.push({name, section, elements: C.scene({v:2, elements:elements.map(e => C.translate(e,-box.x,-box.y))}).elements});
}
function shape(type,x,y,w,h,text='',extra={}) {
  // wireframes stay muted; everywhere else labels read in ink
  return {id:C.id(),type,x,y,w,h,stroke:section==='Wireframes'?'muted':'ink',width:1,rough:0,seed:1,font:'sans',...(text ? {text,size:16} : {}),...extra};
}
const line = (points, type='line') => ({...shape(type,0,0,0,0),...C.fromPoints(points)});
// a connector bound to two shapes; C.rebind aims its ends
const link = (a,b,extra={}) => ({...line([0,0,1,1],'arrow'),a:a.id,b:b.id,...extra});
const note = (x,y,text,fill='yellow',w=144,h=100) => shape('sticky',x,y,w,h,text,{fill,stroke:'ink'});
const frame = (x,y,w,h,text) => shape('frame',x,y,w,h,text,{stroke:'muted'});
const rect = (x,y,w,h,text,fill) => shape('rect',x,y,w,h,text,fill ? {fill} : {});
const circle = (x,y,d,text,fill) => shape('ellipse',x,y,d,d,text,{fill});
const words = (x,y,w,text) => shape('text',x,y,w,24,text,{stroke:'ink'});

section = 'Stickers';
const names = 'Thumbs up|Thumbs down|Heart|Star|Fire|Idea|Done|No|Warning|Question|Important|Goal|Launch|Pin|Celebrate|Eyes|Thinking|Smile|Love it|Laugh|Sad|Angry|Thanks|Hundred|Trophy|Bug|Locked|Calendar|Deadline|Money|Growth|Decline|Brain|Edit|Notes|Link|Test|Tools|Ship|Coffee'.split('|');
'👍 👎 ❤️ ⭐ 🔥 💡 ✅ ❌ ⚠️ ❓ ❗ 🎯 🚀 📌 🎉 👀 🤔 😀 😍 😂 😢 😡 🙏 💯 🏆 🐛 🔒 📅 ⏰ 💰 📈 📉 🧠 ✏️ 📝 🔗 🧪 🛠️ 📦 ☕'.split(' ').forEach((emoji,i)=>add(names[i],[shape('text',0,0,60,60,emoji,{size:48})]));
section = 'Labels';
for (const pair of 'Done:green|In progress:blue|To do:muted|Blocked:red|Idea:yellow|Question:purple|Decision:teal|Risk:orange|Bug:red|New:accent|Approved:green|Draft:muted|P0:red|P1:orange|P2:yellow|P3:blue|+1:accent|1:ink|2:ink|3:ink|4:ink|5:ink|Yes:green|No:red'.split('|')) {
  const [name,colour]=pair.split(':'), round=/^[+0-9]/.test(name);
  const label=({Yes:'✓ Yes',No:'× No'})[name] || name;
  add(name,[shape(round?'ellipse':'pill',0,0,round?(name==='+1'?44:36):Math.max(62,Math.ceil((label.length*9+25)/.86)),36,label,{stroke:colour,...(name==='Draft'?{dash:'dashed'}:{fill:colour,solid:true})})]);
}
section = 'Sticky notes';
for (const colour of ['yellow','pink','blue','green','orange','purple']) add(colour[0].toUpperCase()+colour.slice(1),[note(0,0,'',colour)]);
add('Wide',[note(0,0,'','yellow',240,120)]);
for (const [name,body,colour] of [['To do','Gather ideas','blue'],['Idea','Try a smaller pilot','yellow'],['Question','What could we simplify?','purple'],['Decision','Start with one team','green'],['Quote','“Leave room to explore.”','pink']]) {
  const rich=name==='To do'?[body,'Pick a favourite'].map(text=>({list:'check',runs:[{text}]})):[{style:'heading',runs:[{text:name}]},{runs:[{text:body}]}];
  add(name,[{...note(0,0,C.plainText(rich),colour,190,128),rich}]);
}
section = 'Diagrams';
const starters = [
    ['Flow', 'Start -> Step -> Check?\nCheck? -> Done'],
    ['Architecture', 'flowchart LR\n  A([Client]) -->|HTTP| B[API Gateway]\n  B --> C{Auth?}\n  C -->|ok| D[(Database)]\n  C -. deny .-> E([401])'],
    ['Auth subgraph', 'flowchart TD\n  subgraph Auth Service\n    A[Login] --> B{MFA?}\n    B -->|yes| C[Verify OTP]\n  end\n  C --> D([Session])'],
    ['Tree', 'Root\n  Left\n    Leaf A\n    Leaf B\n  Right'],
    ['Cycle', cycle],
    ['Pipeline', 'flowchart LR\n  A[/Input/] --> B[Transform] --> C[Validate] --> D[(Store)]'],
    ['Decision', 'flowchart TD\n  A[Request] --> B{Cached?}\n  B -->|hit| C([Return])\n  B -->|miss| D[(Origin)] --> C']
  ];
function diagram(name,source) {
  const parsed=C.mermaid(source), style={stroke:'ink',width:1,size:16,rough:0,font:'sans'};
  add(name,parsed ? C.mermaidElements(parsed,style,1,{x:0,y:0}) : C.flowElements(C.flow(source),style,1,{x:0,y:0}));
}
// four steps round a loop, each arrow bound to its steps
function cycle() {
  const steps=['Plan','Build','Measure','Learn'].map((t,i)=>{const a=-Math.PI/2+i*Math.PI/2;return shape('pill',Math.cos(a)*150-58,Math.sin(a)*92-22,116,44,t,{fill:'blue'});});
  return C.rebind([...steps.map((s,i)=>link(s,steps[(i+1)%4])),...steps]);
}
for (const [name,source] of starters) typeof source==='function' ? add(name,source()) : diagram(name,source);
diagram('Sequence diagram','sequenceDiagram\n  Client->>Desk: Request slot\n  Desk-->>Client: Confirm time');
diagram('ER diagram','erDiagram\n  PROJECT ||--o{ TASK : contains\n  PROJECT {\n    string name\n    date due\n  }\n  TASK {\n    string title\n    bool done\n  }');
add('State machine',(()=>{
  const state=(x,y,t)=>shape('rect',x,y,112,44,t,{round:true,fill:'blue'});
  const start=shape('ellipse',0,13,18,18,'',{fill:'ink',solid:true}), idle=state(58,0,'Idle'), run=state(210,0,'Running'), end=state(362,0,'Finished'), pause=state(210,112,'Paused');
  return C.rebind([link(start,idle),link(idle,run),link(run,end),link(run,pause,{pa:[.3,1],pb:[.3,0]}),link(pause,run,{pa:[.7,0],pb:[.7,1]}),start,idle,run,end,pause]);
})());
diagram('Org chart','Studio\n  Research\n    Field team\n  Design\n    Workshop');
for(const count of [2,3]) add('Venn ('+(count===2?'two':'three')+' circles)',[circle(0,0,148,'Learn','blue'),circle(90,0,148,'Make','teal'),...(count===3?[circle(45,94,148,'Share','purple')]:[])]);
for(const name of ['Funnel','Pyramid']) add(name,['Explore','Review','Choose'].map((text,i)=>{const j=name==='Funnel'?i:2-i;return rect(j*34,i*46,240-j*68,40,text,['blue','teal','green'][i]);}));
add('Swimlanes',(()=>{
  const steps=['Submit brief','Check scope','Hand over'].map((t,i)=>rect(16+i*155,i*110+18,128,48,t,'blue')), down={route:'elbow',pa:[.5,1],pb:[.5,0]};
  return C.rebind([...['Request','Review','Delivery'].map((t,i)=>frame(0,i*110,470,84,t)),link(steps[0],steps[1],down),link(steps[1],steps[2],down),...steps]);
})());
add('Fishbone',[line([0,72,430,72],'arrow'),...['People','Process','Tools','Materials'].flatMap((t,i)=>{const x=76+Math.floor(i/2)*148,y=i%2?144:0;return [line([x,y,x+56,72]),words(x-60,y,96,t)];})]);
const matrix=(titles)=>titles.map((t,i)=>rect(i%2*158,Math.floor(i/2)*90,154,86,t,['green','blue','yellow','muted'][i]));
add('Quadrant chart',matrix(['Build now','Explore','Maintain','Revisit']));
add('Network',[line([70,56,70,100]),line([70,100,206,100]),line([206,100,206,138]),shape('cloud',0,0,140,64,'Clients'),rect(10,100,120,54,'Server'),shape('cylinder',146,138,120,70,'Store')]);
add('Class',[rect(0,0,200,40,'Reservation','blue'),rect(0,40,200,56,'date · Date'),rect(0,96,200,52,'confirm()')]);

section='Planning';
function columns(name,titles,samples,cols=titles.length) {
  add(name,titles.flatMap((t,i)=>{const x=i%cols*174,y=Math.floor(i/cols)*154;return [frame(x,y,162,122,t),note(x+12,y+16,samples[i],['yellow','blue','green'][i%3],138,90)];}));
}
columns('Kanban',['To do','Doing','Done'],['Draft brief','Test layout','Agree scope']);
columns('Retro',['Went well','To improve','Actions'],['Fast feedback','Clearer handover','Pair on review']);
columns('SWOT',['Strengths','Weaknesses','Opportunities','Threats'],['Shared skills','Limited time','New audience','Late supplies'],2);
add('Priority matrix',matrix(['Important / urgent','Important / later','Routine / urgent','Routine / later']));
columns('Now next later',['Now','Next','Later'],['Map the route','Trial a loop','Open the trail']);
add('Timeline',[line([24,15,440,15]),...['Brief','Sketch','Test','Refine','Launch'].flatMap((t,i)=>[circle(i*104+12,3,24,'','teal'),words(i*104,42,90,t)])]);
columns('Weekly plan','Mon Tue Wed Thu Fri Sat Sun'.split(' '),['Plan','Explore','Draft','Test','Review','Reflect','Reset']);
columns('Pros and cons',['Pros','Cons'],['Less travel','Longer setup']);
columns('Meeting notes',['Agenda','Notes','Actions'],['Pilot scope','One route first','Set a date']);
add('User journey',['Discover','Explore','Choose','Try','Return'].flatMap((t,i)=>[rect(i*124,0,120,48,t,'blue'),rect(i*124,54,120,50,['Curious','Interested','Unsure','Hopeful','Pleased'][i])]));
diagram('Goals','Open the trail\n  Map three routes\n  Test two walks\n  Collect ten reviews');
const branches = ['Place','People','Time','Materials','Activities','Follow-up'].map((label,i)=>{
  const angle=i*Math.PI/3;
  return shape('pill',Math.cos(angle)*216-66,Math.sin(angle)*112-22,132,44,label,{fill:'teal'});
});
const hub = shape('ellipse',-70,-36,140,72,'Workshop',{fill:'blue'});
const spokes = branches.map(branch=>({...line([0,0,branch.x+66,branch.y+22]),a:hub.id,b:branch.id}));
add('Mind map',C.rebind([...spokes,hub,...branches]));
add('Brainstorm',[words(160,105,230,'What makes a good visit?'),...['A warm welcome','A clear map','Space to pause','A way back'].map((t,i)=>note(i%2*336,Math.floor(i/2)*152,t))]);
function table(rows,widths) {return rows.flatMap((row,r)=>row.map((t,c)=>rect(widths.slice(0,c).reduce((a,b)=>a+b,0),r*40,widths[c],40,t,r===0?'blue':null)));}
add('Decision log',table([['Topic','Decision','Review'],['Route','Trial loop','Friday'],['Signs','Use arrows','Monday']],[116,156,102]));

section='Wireframes';
const field=(y,t)=>rect(16,y,208,40,t);
const button=(x,y,t)=>shape('pill',x,y,116,38,t,{fill:'blue'});
add('Browser window',[rect(0,0,340,210),rect(0,0,340,36,'Workspace','muted'),rect(16,54,76,138,'Menu'),rect(108,54,216,138,'Overview')]);
add('Phone screen',[shape('rect',0,0,176,308,'',{round:true}),words(18,26,140,'My collection'),rect(16,68,144,106,'Preview','muted'),rect(16,188,144,42,'Details'),button(30,250,'Open')]);
add('Button',[button(0,0,'Continue')]);
add('Secondary button',[shape('pill',0,0,116,38,'Cancel')]);
add('Text field',[field(0,'Your title')]);
add('Search bar',[shape('pill',0,0,240,40,'⌕   Search')]);
for(const [name,type] of [['Check boxes','rect'],['Radio buttons','ellipse']]) add(name,['Weekly','Monthly'].flatMap((t,i)=>[shape(type,0,i*34,22,22,i?'':'✓'),words(34,i*34,108,t)]));
add('Toggle',[shape('pill',0,0,62,32,'',{fill:'green'}),circle(32,3,26,'','green')]);
add('Dropdown',[field(0,'Choose a region    ▾')]);
add('Card',[rect(0,0,220,174),rect(12,12,196,74,'Preview','muted'),words(16,100,188,'Trail guide'),words(16,132,188,'Three short walks')]);
add('Nav bar',[rect(0,0,400,48,'','muted'),...['Studio','Browse','Saved','Account'].map((t,i)=>words(18+i*98,14,86,t))]);
add('Tab bar',table([['Overview','Activity','Files']],[112,96,80]));
add('Sidebar',[rect(0,0,142,188),...['Workspace','Overview','Saved','Archive'].map((t,i)=>words(14,12+40*i,116,t))]);
add('Modal dialog',[rect(0,0,280,148),words(16,16,244,'Save changes?'),words(16,50,248,'Keep this version.'),button(148,92,'Save'),shape('pill',16,92,116,38,'Cancel')]);
add('Table',table([['Item','State'],['Outline','Ready'],['Draft','In review']],[138,108]));
add('Image placeholder',[rect(0,0,168,104),line([0,0,168,104]),line([0,104,168,0])]);
add('Avatar',[circle(0,0,56,'AL','muted')]);
add('Slider',[line([0,10,184,10]),circle(110,0,20,'','blue')]);
add('Pagination',table([['‹','1','2','3','›']],[32,32,32,32,32]));
add('Form',[words(16,0,200,'Project'),field(28,'Trail guide'),words(16,84,200,'Region'),field(112,'North coast'),button(16,168,'Create')]);
add('Chart',[line([0,0,0,132,204,132]),...[64,96,78,120].map((h,i)=>rect(i*46+12,132-h,30,h,'','blue'))]);
add('Alert',[rect(0,0,260,52,'⚠   Review your changes','orange')]);
if(typeof module==='object') module.exports=kits; else root.DotDrawKits=kits;
})(globalThis);
