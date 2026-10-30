// Phase 60. Native renderer/IPC, Settings form and Lab template execution in the hidden test profile.
'use strict';
module.exports=async({check,until,tabs,W,loaded,P0,PB,mainExports,invoke,shell})=>{
 const fs=require('node:fs'),path=require('node:path'),D=require('../dashboards'),T=require('../widget-types'),WS=require('../widget-service'),skills=require('../skills'),profiles=require('../profiles');
 const store=D.of(P0),baseline=store.state,win=mainExports.windowOf(P0),selected=win.dashboardId,previous=tabs.activeId(),file=path.join(P0.dir,'widget-types.json'),saved=fs.existsSync(file)?fs.readFileSync(file):null;let tab,settings,web;
 try{
  const d=store.create('Interactive widgets'),todo=store.add(d.id,{type:'checklist',title:'To-do',data:{items:[]},source:{kind:'owner'},grid:{x:0,y:0,w:6,h:4}}),note=store.add(d.id,{type:'note',title:'Notes',data:{text:''},source:{kind:'owner'},grid:{x:6,y:0,w:6,h:4}});
  tab=D.open(P0,d.id).tabId;await loaded(tab);require('../plugin-host').endTransition(P0);const B=js=>W(tab).executeJavaScript(js,true),select=`document.querySelector('[data-id="${todo.id}"]')`;
  check('60 empty to-do has its own add field',!!await until(()=>B(`!!${select}?.querySelector('input[aria-label="Add item"]')`)));
  async function add(text){await B(`(()=>{const n=${select}.querySelector('.widget-add');n.value=${JSON.stringify(text)};n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()`);await until(()=>store.find(todo.id).widget.data.items.some(x=>x.text===text));await B(`document.activeElement?.blur();load()`);}
  await add('Review frames');await add('Export clip');
  await B(`${select}.querySelector('input[type=checkbox]').click();true`);check('60 check saves immediately without a draft',!!await until(()=>store.find(todo.id).widget.data.items[0].done)&&!store.draftOf(d.id));
  await B(`${select}.querySelector('input[type=checkbox]').click();true`);await until(()=>!store.find(todo.id).widget.data.items[0].done);
  await B(`${select}.querySelector('.widget-check span').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));true`);check('60 double-click opens inline editing',await B(`document.activeElement?.getAttribute('aria-label')==='Edit item'`));
  await B(`(()=>{const n=document.activeElement;n.value='Review final frames';n.dispatchEvent(new Event('input',{bubbles:true}));})()`);check('60 typing persists before blur',!!await until(()=>store.find(todo.id).widget.data.items[0].text==='Review final frames'));
  await B(`document.activeElement.blur();load()`);await B(`(()=>{const rows=${select}.querySelectorAll('.widget-check'),data=new DataTransfer();rows[1].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));rows[0].dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:data}));})()`);check('60 dragging reorders saved items',!!await until(()=>store.find(todo.id).widget.data.items[0].text==='Export clip'));
  await B(`load()`);await B(`${select}.querySelector('.widget-delete').click();true`);check('60 hover delete removes an item',!!await until(()=>store.find(todo.id).widget.data.items.length===1));
  await B(`(()=>{document.querySelector('[data-id="${note.id}"] .widget-content button').click();const n=document.querySelector('[data-id="${note.id}"] textarea');n.focus();n.value='Owner notes saved now';n.dispatchEvent(new Event('input',{bubbles:true}));})()`);check('60 note input persists immediately',!!await until(()=>store.find(note.id).widget.data.text==='Owner notes saved now'));
  await B(`document.activeElement.blur();true`);await W(tab).reload();await loaded(tab);check('60 direct edits survive native reload',!!await until(()=>B(`${select}?.textContent.includes('Review final frames')&&document.querySelector('textarea')?.value==='Owner notes saved now'`)));
  for(const font of ['dot','mono','sans']){store.edit(d.id,{style:{font}},store.state.revision);check('60 '+font+' keeps the add field and note editable',!!await until(()=>B(`!!document.querySelector('.widget-card[data-font="${font}"] .widget-add')&&!!document.querySelector('.widget-card[data-font="${font}"] textarea')`)));}
  settings=tabs.openSettings();await loaded(settings);const C=js=>W(settings).executeJavaScript(js,true);
  await C(`openSettingsSection('widgets');document.querySelector('.widget-type-editor').open=true;document.getElementById('widgetTypeName').value='Native counter';document.getElementById('widgetTypeCode').value='return {value:input.value*2,label:"Native total"};';document.getElementById('widgetTypeForm').requestSubmit();true`);
  check('60 Settings type creation waits for Lab Yes',!!await until(()=>[...win.prompts.values()].some(p=>p.ask.kind==='lab-widget'))&&!T.of(P0).get('native-counter'));
  const card=[...win.prompts.values()].find(p=>p.ask.kind==='lab-widget');await invoke('prompt:reply',shell,{id:card.ask.id,choice:'yes'});
  check('60 Settings lists saved type and delete',!!await until(()=>C(`document.getElementById('widgetTypes').textContent.includes('Native counter')&&!!document.querySelector('[aria-label="Delete Native counter"]')`)));
  if(PB)check('60 saved types stay in their profile',!T.of(PB).get('native-counter'));
  const session=skills.session(P0,{goal:'add my counter',model:'fixture-text'});Object.assign(session.state,{dashboardId:d.id,ownerMessage:'add my counter',model:'fixture-text'});await session.call('use_skill',{name:'dashboards'});
  const created=await session.call('skill_call',{skill:'dashboards',action:'create_widget',input:{spec:{template:'native-counter',inputs:{value:7}}}});
  check('60 chat creates a referenced template instance as a draft',created.widget.template==='native-counter'&&!!store.draftOf(d.id));check('60 draft template refuses refresh',!(await WS.refresh(P0,created.widget.id)).ok);
  store.ready();store.accept(d.id);const refreshed=await WS.refresh(P0,created.widget.id);check('60 accepted type executes through native Lab and kit',refreshed.ok&&store.find(created.widget.id).widget.data.value===14,refreshed);
  tabs.activate(settings);await C(`document.querySelector('[aria-label="Delete Native counter"]').click();true`);check('60 Settings deletes the saved type',!!await until(()=>!T.of(P0).get('native-counter')));check('60 deleted type keeps last value and stops updates',!(await WS.refresh(P0,created.widget.id)).ok&&store.find(created.widget.id).widget.data.value===14);
  web=tabs.create({url:'about:blank'});await loaded(web);check('60 page has no type-store IPC',!(await invoke('widget-types:list',W(web),{})).ok);check('64 page cannot edit dashboard widgets',!(await invoke('widget:edit',W(web),{id:note.id,patch:{title:'Untrusted'},revision:store.state.revision})).ok);
 }finally{
  for(const p of [...win.prompts.values()])if(p.ask.kind==='lab-widget')p.finish('no');
  if(saved)fs.writeFileSync(file,saved);else fs.rmSync(file,{force:true});T.of.drop(P0.id);
  require('../store').writePrivate(path.join(P0.dir,'dashboards.json'),JSON.stringify(baseline));D.of.drop(P0.id);win.dashboardId=selected;const restored=D.of(P0).get(selected);if(restored)win.dashboardName=restored.slug;
  if(web)tabs.close(web);if(settings)tabs.close(settings);if(tab)tabs.close(tab);if(tabs.wcOf(previous))tabs.activate(previous);D.syncBackground(P0);
 }
};
