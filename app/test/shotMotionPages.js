// Uses only the shot run's disposable profile. No model calls, jobs, imports or page actions are sent.
'use strict';
module.exports=async({p,profile,tabs,loaded,until,fit,unfit,shoot,sleep,settle,shell,win,layout})=>{
 const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),D=require('../dashboards'),K=require('../widget-kit'),plugins=require('../plugins'),profiles=require('../profiles'),spaces=require('../spaces').of(profile),wr=profiles.windowOf(profile),store=D.of(profile),baseline=store.state,selected=wr.dashboardId,previous=tabs.activeId(),space=tabs.currentSpace(),size=win.getContentSize(),theme=plugins.of(profile).data.theme;
 const made=[],fitted=new Set(),sceneSpace=spaces.create('Motion pages'),J=(wc,code)=>wc.executeJavaScript(code+';true'),S=code=>J(shell,code);
 let board;
 async function open(name,query=''){const url=pathToFileURL(path.join(__dirname,'../pages',name+'.html')).href+query,id=tabs.create({url,space:sceneSpace,homeDefault:false});made.push(id);await loaded(id);const wc=tabs.wcOf(id);await fit(wc,tabs.viewOf(id).getBounds());fitted.add(wc);await sleep(settle);return {id,wc};}
 async function film(wc,name,trigger,ms=170){await J(wc,"document.documentElement.style.setProperty('--motion-k','12')");try{await trigger();const start=Date.now();for(const [i,part]of [0,.35,.7,1].entries()){const wait=start+ms*12*part-Date.now();if(wait>0)await sleep(wait);await shoot(p+'mo-'+name+'-f'+(i+1));}}finally{await J(wc,"document.documentElement.style.setProperty('--motion-k','1')");}}
 async function entry(wc,name){if(name==='selection'){await film(wc,'selection-hint',()=>J(wc,"document.getElementById('hint').animate([{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:2880,easing:'cubic-bezier(.16,1,.3,1)'})"),240);return;}await film(wc,name+'-entry',async()=>{await J(wc,"document.body.style.animation='none'");await wc.executeJavaScript("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>{document.body.style.animation='';r(true);})))");},240);}
 async function resize(wc,w,h){win.setContentSize(w,h);layout();const id=tabs.activeId();await fit(wc,tabs.viewOf(id).getBounds());fitted.add(wc);}
 async function audit(wc,name,{shellPage=false,prepare}={}){
  const target=shellPage?shell:wc;
  for(const key of ['dot-dark','dot-light']){
   plugins.of(profile).configure({theme:key});await require('../looks').apply(wc,profile,name);await until(name+' '+key,()=>wc.executeJavaScript(`document.documentElement.dataset.epochTheme===${JSON.stringify(key)}`).catch(()=>false));
   for(const w of [760,1024,1280,1440])for(const h of [480,800]){
    await resize(wc,w,h);if(prepare)await prepare();
    const bad=await target.executeJavaScript(shellPage?`(()=>{const root=document.getElementById('${name==='import'?'wave3Import':'wave2Page'}');return root&&root.scrollWidth>root.clientWidth+2?'Horizontal overflow':''})()`:`document.documentElement.scrollWidth>innerWidth+2?'Horizontal overflow':''`);
    if(bad)throw Error(name+' '+w+'×'+h+' '+key+': '+bad);
   }
   await resize(wc,760,560);if(prepare)await prepare();await sleep(settle);await shoot(p+'mo-'+name+'-narrow-'+key);
  }
  win.setContentSize(...size);layout();await fit(wc,tabs.viewOf(tabs.activeId()).getBounds());plugins.of(profile).configure({theme:'dot-dark'});await sleep(settle);
 }
 try{
  tabs.setSpace(sceneSpace);require('../plugin-host').endTransition(profile);
  const settings=await open('settings');await until('motion settings',()=>settings.wc.executeJavaScript('typeof openSettingsSection==="function"'));
  await J(settings.wc,"openSettingsSection('profiles')");await film(settings.wc,'settings-section',()=>J(settings.wc,"openSettingsSection('browsing')"));
  const switchState=await settings.wc.executeJavaScript("document.querySelector('#s-browsing .switch').checked");await film(settings.wc,'settings-switch',()=>J(settings.wc,"document.querySelector('#s-browsing .switch').checked=!document.querySelector('#s-browsing .switch').checked"));await J(settings.wc,`document.querySelector('#s-browsing .switch').checked=${switchState}`);
  await J(settings.wc,"openSettingsSection('profiles');document.getElementById('delWhat').textContent='Move this test profile to Trash?';document.getElementById('delSub').textContent='Motion fixture only'");
  await film(settings.wc,'settings-confirm',()=>J(settings.wc,"document.getElementById('delConfirm').hidden=false"),240);await J(settings.wc,"document.getElementById('delConfirm').hidden=true");
  await audit(settings.wc,'settings',{prepare:async()=>{for(const section of await settings.wc.executeJavaScript("[...document.querySelectorAll('#settings>section[id^=s-]')].map(n=>n.id.slice(2))")){await J(settings.wc,`openSettingsSection('${section}')`);const overflow=await settings.wc.executeJavaScript('document.documentElement.scrollWidth>innerWidth+2');if(overflow)throw Error('Settings '+section+' overflows');}await J(settings.wc,"openSettingsSection('profiles')");}});
  board=store.create('Motion check');for(const [i,type]of ['list','links','clock','stat','note','habit'].entries())store.add(board.id,{type,title:type==='note'?'A little room to think':K.LABELS[type],source:{list:{kind:'epoch',data:'history'},links:{kind:'epoch',data:'bookmarks'},clock:{kind:'live',data:'clock'},stat:{kind:'epoch',data:'spend'}}[type]||{kind:'owner'},data:type==='note'?{text:'Review the layout\nKeep the controls in reach'}:K.defaults(type),grid:{x:i%3*4,y:Math.floor(i/3)*2,w:4,h:2}});
  const dashId=D.open(profile,board.id).tabId;made.push(dashId);await loaded(dashId);require('../plugin-host').endTransition(profile);const dash=tabs.wcOf(dashId);await fit(dash,tabs.viewOf(dashId).getBounds());fitted.add(dash);await until('motion widgets',()=>dash.executeJavaScript("document.querySelectorAll('.widget-card').length===6"));await entry(dash,'dashboard');
  await J(dash,"document.getElementById('layoutEdit').click()");await J(dash,"document.querySelector('.widget-card').focus()");
  await film(dash,'dashboard-move',()=>J(dash,"document.querySelector('.widget-card').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))"));
  await film(dash,'dashboard-gallery',async()=>{await J(dash,"document.getElementById('layoutAdd').click()");await until('motion gallery',()=>dash.executeJavaScript("document.getElementById('layoutGallery').open"));},240);
  await J(dash,"document.getElementById('layoutGallery').close();document.getElementById('layoutCancel').click()");
  await film(dash,'dashboard-value',()=>J(dash,"board.widgets.find(w=>w.type==='stat').data.value=42;render()"));
  await audit(dash,'dashboard');
  const chat=await open('chat');await J(chat.wc,"S.cat={mode:'paid',providers:[{id:'motion',label:'Fixture provider',keySet:true,models:[{id:'quiet-model',free:true},{id:'another-model',free:true}]}]};S.provider='motion';S.model='quiet-model';renderPick()");
  await film(chat.wc,'chat-model',()=>J(chat.wc,'openMenu()'));await J(chat.wc,'closeMenu()');
  await film(chat.wc,'chat-message',()=>J(chat.wc,"(()=>{const user={id:'motion-user',role:'user',text:'A quiet place to work'},reply={id:'motion-ai',role:'assistant',text:'Here is a short example.\\n\\n```js\\nconst answer = 42;\\n```',model:'Fixture',at:Date.now()};S.messages.push(user,reply);renderLog([user,reply]);})()"));
  await film(chat.wc,'chat-composer',()=>J(chat.wc,"document.getElementById('input').value='A longer message\\nwith a second line\\nand one more line';autosize()"));
  await film(chat.wc,'chat-copy',()=>J(chat.wc,"document.querySelector('.copy').dataset.copied='true';document.querySelector('.copy').textContent='Copied'"));await J(chat.wc,"delete document.querySelector('.copy').dataset.copied");
  await film(chat.wc,'chat-action',()=>J(chat.wc,"setBusy(true)"));await J(chat.wc,"setBusy(false)");await audit(chat.wc,'chat');
  await J(chat.wc,"document.body.classList.add('dock')");await film(chat.wc,'chat-dock-history',()=>J(chat.wc,'openSide()'),240);await J(chat.wc,'closeSide()');await audit(chat.wc,'chat-dock');await J(chat.wc,"document.body.classList.remove('dock')");
  const ghost=await open('ghost');await film(ghost.wc,'ghost-list',()=>J(ghost.wc,"render({ghosts:[{id:'motion-ghost',owner:'Epoch agent',ownerKind:'agent',url:'https://example.test/reading',title:'Reading',step:'Reading the page',cost:0,space:'home',isolated:true}],cap:4,peek:null})"),300);await audit(ghost.wc,'ghost');
  for(const name of ['recall','lab','resume','focus','error','dangerous','start','selection']){
   const view=await open(name,name==='focus'?'?until='+Date.now():name==='error'?'?kind=dns&code=-105&url=https%3A%2F%2Fexample.test':name==='dangerous'?'?host=example.test&list=Test+warning':'');if(name==='recall')await J(view.wc,`(()=>{const list=document.getElementById('recallResults');list.replaceChildren();for(const title of ['Lighthouses of the west coast','Tide tables explained','A quieter way to read']){const li=node('li','','recall-row'),b=node('button','','recall-open');b.append(node('span',title,'recall-title'),node('span','Page · example.test · Oct 31, 2026','recall-meta'),node('p','The keeper logged the tide and watched the light.','recall-snippet'));li.append(b);list.append(li);}EpochPageMotion.rows(list);})()`);
   if(name==='lab')await J(view.wc,`(()=>{const list=document.getElementById('jobs');for(let i=0;i<3;i++){const row=el('li');row.append(el('strong','JavaScript'),el('span','Done','badge'),el('pre','return { value: 42 };','job-code'));list.append(row);}EpochPageMotion.rows(list);})()`);
   await entry(view.wc,name);await audit(view.wc,name);
  }
  // Import runs in a closed shadow root owned by the shell, consuming pages/import.css.
  const imported=await open('import');await until('motion import mounted',()=>shell.executeJavaScript('window.epochWave3Import?.pageOpen()'));
  await film(shell,'import-preview',()=>S("epochWave3Import.query('#pName').textContent='Fixture browser';epochWave3Import.query('#preview').hidden=false"),240);await S("epochWave3Import.query('#preview').hidden=true");await audit(imported.wc,'import',{shellPage:true});
  // These two visible pages are shell-owned; capture their boundary without modifying their renderer.
  for(const name of ['tasks','reading-list']){const view=await open(name);await audit(view.wc,name,{shellPage:true});}
 }finally{
  for(const wc of fitted)if(!wc.isDestroyed()){await J(wc,"document.documentElement.style.removeProperty('--motion-k')").catch(()=>{});if(wc.debugger.isAttached())await unfit(wc).catch(()=>{});}
  await S("document.documentElement.style.removeProperty('--motion-k')").catch(()=>{});
  for(const id of made.reverse())if(tabs.has(id))tabs.close(id);
  tabs.setSpace(space);for(const tab of tabs.listAll().spaces[sceneSpace]?.tabs||[])if(tabs.has(tab.id))tabs.close(tab.id);if(spaces.has(sceneSpace))spaces.remove(sceneSpace);
  require('../store').writePrivate(path.join(profile.dir,'dashboards.json'),JSON.stringify({...baseline,layoutVersion:1}));D.of.drop(profile.id);wr.dashboardId=selected;const restored=D.of(profile).get(selected);if(restored)wr.dashboardName=restored.slug;
  plugins.of(profile).configure({theme});win.setContentSize(...size);layout();if(tabs.has(previous))tabs.activate(previous);require('../plugin-host').endTransition(profile);D.syncBackground(profile);
 }
};
