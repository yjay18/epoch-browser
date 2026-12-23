// Exercise the actual native layout without Electron: opening options must never move a caption line.
'use strict';
const assert = require('node:assert/strict'), captions = require('../captions');
const view = () => ({ webContents:{ isDestroyed(){return !!this.closed;}, close(){this.closed=true;} }, setBounds(b){this.bounds=b;}, setVisible(v){this.visible=v;} });
for (const [width,height] of [[1280,800],[400,800],[760,480]]) {
  const P = {id:'design-'+width}, W = {profile:P,barH:80,win:{contentView:{removeChildView(){}},isDestroyed:()=>false,getContentSize:()=>[width,height]},tabs:{viewOf:()=>({getBounds:()=>({x:0,y:W.barBottom?0:80,width,height:height-80})}),fullscreenId:()=>null,activeId:()=>1}};
  const s = {W,tab:{id:1},mode:'captions',active:false,view:view(),menuView:null};
  captions.states.set(W,s);
  try {
    for (const size of ['S','M','L']) {
      captions.prefs(P).size=size; s.menu=false; captions.layout(W); const plate={...s.view.bounds};
      s.menuView=view(); s.menu=true; captions.layout(W); assert.deepEqual(s.view.bounds,plate,'opening options preserves the plate bounds'); assert(s.menuView.visible);
      const m=s.menuView.bounds; assert.equal(m.width,280); assert(m.x>=0 && m.y>=80 && m.x+m.width<=width && m.y+m.height<=height);
      const menu=s.menuView; s.menu=false; captions.layout(W); assert.equal(s.menuView,null); assert(menu.webContents.isDestroyed()); assert.deepEqual(s.view.bounds,plate,'closing options preserves the plate bounds');
    }
    s.mode='sheet';s.anchor={x:width-160,bottom:80};captions.layout(W); assert.equal(s.view.bounds.y,88); assert(s.view.bounds.x+s.view.bounds.width<=width);
    W.barBottom=true; W.shellView={getBounds:()=>({x:0,y:height-80})};s.anchor={x:20,top:10,bottom:36};captions.layout(W);assert.equal(s.view.bounds.y,Math.min(height-80-320,height-80+10-320-8),'bottom-bar notes clear their trigger and the bar');
  } finally { captions.states.delete(W); }
}
async function savedNotes() {
  const vm=require('node:vm'),fs=require('node:fs');
  const node=tag=>({tag,dataset:{},children:[],attributes:{},classList:{add(){}},append(...rows){this.children.push(...rows);},replaceChildren(...rows){this.children=rows;},setAttribute(k,v){this.attributes[k]=v;}});
  const nodes=Object.fromEntries(['noteList','noteView','notesStatus'].map(id=>[id,node('div')]));
  const note={id:'first',title:'Launch review',date:Date.UTC(2026,9,31,17,41,58),host:'meet.example.test',duration:60000,summary:[],decisions:[],actionItems:[{text:'Review the copy'}],openQuestions:[]};
  let rows=[note],reload;
  const api={onChange(fn){reload=fn;},list:async()=>({ok:true,notes:rows,selected:''}),get:async id=>({ok:true,note:rows.find(n=>n.id===id),markdown:'fixture'}),copy:async()=>({ok:true}),remove:async()=>({ok:true}),checklist:async()=>({ok:true})};
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/notes.js'),'utf8'),{window:{epochNotes:api},document:{getElementById:id=>nodes[id],createElement:node}});
  await new Promise(r=>setImmediate(r));
  assert(nodes.noteList.hidden);assert.equal(nodes.noteView.children[0].textContent,'Launch review','the sole note opens without a hidden picker click');
  assert.deepEqual(nodes.noteView.children[2].children.map(n=>n.textContent),['Copy as Markdown','Add to checklist','Delete']);
  assert(!nodes.noteView.children[1].textContent.includes(':58'),'the note date omits seconds');
  rows=[note,{...note,id:'second',title:'A second note'}];await reload();await new Promise(r=>setImmediate(r));assert(!nodes.noteList.hidden);
  await nodes.noteList.children[1].onclick();assert.equal(nodes.noteList.children[1].attributes['aria-pressed'],'true');assert.equal(nodes.noteList.children[0].attributes['aria-pressed'],'false');
}
savedNotes().then(()=>console.log('wave5-design checks ok · stable native bounds, anchored notes, one-note access and selected picker/actions')).catch(e=>{console.error(e);process.exitCode=1;});
