// Every tour target must resolve in fresh and crowded Home states. Hidden disposable windows only.
'use strict';
module.exports = async ({check,until,tabs,loaded,P0,mainExports,BASE}) => {
  const owner=mainExports.windowOf(P0), m=owner.tabs, shellWC=owner.shellView.webContents, S=code=>shellWC.executeJavaScript(code);
  const wait=async(label,fn)=>{const result=await until(fn);if(!result)throw Error('Timed out waiting for '+label);return result;};
  // Hidden windows lack OS focus; Chromium document focus still follows native WebContents.focus().
  const throttled=shellWC.getBackgroundThrottling();shellWC.setBackgroundThrottling(false);
  const nativeKey=keyCode=>{const recipient=require('electron').webContents.getFocusedWebContents() || shellWC;for(const type of ['keyDown','keyUp'])recipient.sendInputEvent({type,keyCode});};
  const nativeFocus=async label=>{
    const page=m.wcOf(example.current(owner).id);page.setBackgroundThrottling(false);
    const focused=require('electron').webContents.getFocusedWebContents();
    check(label+' returns native focus to the shell',(!focused || focused===shellWC) && await wait('native focus in shell and out of example',async()=>await S('document.hasFocus()') && !await page.executeJavaScript('document.hasFocus()')));
  };
  const nativeTab=async label=>{
    await S("window.tourNativeKeyups=0;addEventListener('keyup',()=>window.tourNativeKeyups++,{once:true});true");
    nativeKey('Tab');await wait('native Tab delivered to '+label,()=>S('window.tourNativeKeyups===1'));
    check(label+' keeps native Tab in the callout',await S("document.getElementById('welcomeCard').contains(document.activeElement)"));
  };
  const store=require('../settings-store').of(P0), savedAI=store.get('aiFeatures'), savedSidebar=store.get('sidebar'), savedTour=store.get('tour');
  const savedSpace=m.currentSpace(), savedActive=m.activeId(), model=require('../shell/tour-steps'), example=require('../welcome-example');
  const spaces=[];let second, stopRecording;
  const click=async text=>{await wait("tour navigation ready",()=>S("!document.getElementById('tourNext').disabled"));await S(`[...document.querySelectorAll('#welcomeCard button')].find(b=>b.textContent===${JSON.stringify(text)}).click();true`);};
  const settled=i=>wait("visible target at step "+i,()=>S(`(()=>{const o=document.getElementById('welcomeOverlay');return o.dataset.step==='${i}' && o.dataset.ready==='true' && o.dataset.centered==='false' && !document.getElementById('welcomeSpot').hidden})()`));
  async function recordQuick() {
    const events=[], pending=[], undo=[], originalSend=shellWC.send, originalCreate=m.create;
    await S(`window.quickExposure=[];window.quickObserver=new MutationObserver(()=>{
      const o=document.getElementById('welcomeOverlay'), row=tabs.find(t=>t.id===activeId);
      window.quickExposure.push({type:'step',route:o.dataset.route,mode:o.dataset.mode,id:activeId,url:row?.url,tour:!!row?.tour,active:true});
    });window.quickObserver.observe(document.getElementById('welcomeOverlay'),{attributes:true,attributeFilter:['data-route','data-mode']});true`);
    const record=(type,id,url,tour,active)=>{
      const event={type,id,url,tour,active};events.push(event);
      pending.push(S("(()=>{const o=document.getElementById('welcomeOverlay');return {route:o.dataset.route,mode:o.dataset.mode}})()").then(state=>Object.assign(event,state),()=>{event.mode='unavailable';}));
    };
    const watch=(id,wc,tour)=>{
      const navigate=(_event,url,_inPlace,mainFrame)=>{if(mainFrame!==false)record('url',id,url,tour,m.activeId()===id);};
      for(const event of ['did-start-navigation','did-navigate','did-navigate-in-page']) {
        wc.on(event,navigate);undo.push(()=>wc.removeListener(event,navigate));
      }
      const insert=wc.insertCSS;
      // the blocker hides leftover ad and annoyance boxes on every web page (one `selector { display: none }` line each): not tour styling
      wc.insertCSS=function(...args){if(!String(args[0]).split('\n').every(line=>/\{ display: none !important; \}$/.test(line)))record('css',id,this.getURL(),tour,m.activeId()===id);return insert.apply(this,args);};
      undo.push(()=>{wc.insertCSS=insert;});
    };
    for(const row of m.list().tabs)watch(row.id,m.wcOf(row.id),!!row.tour);
    m.create=function(options){const id=originalCreate.call(this,options);watch(id,m.wcOf(id),!!options.tour);record('create',id,options.url,!!options.tour,m.activeId()===id);return id;};
    shellWC.send=function(channel,data){
      if(channel==='tab:active') {
        const row=m.list().tabs.find(t=>t.id===data.id);record('activate',data.id,row?.url,!!row?.tour,true);
      }
      return originalSend.call(this,channel,data);
    };
    return async()=>{
      shellWC.send=originalSend;m.create=originalCreate;for(const restore of undo)restore();
      const exposure=await S('window.quickObserver.disconnect();window.quickExposure');
      await S('delete window.quickObserver;delete window.quickExposure;true');
      await Promise.all(pending);return events.concat(exposure);
    };
  }
  try {
    store.set('sidebar',{...savedSidebar,enabled:false});
    for(const crowded of [false,true]) {
      const space=m.spaces.create(crowded?'Tour many tabs':'Tour fresh');spaces.push(space);m.setSpace(space);
      const fixed=m.homeTab({create:true});await loaded(fixed);
      if(crowded)for(let i=0;i<10;i++)m.create({url:BASE+'/tour-fixture?tab='+i,activate:false,lazy:true});
      const origin=crowded?m.create({regular:true}):fixed;await loaded(origin);m.activate(origin);
      for(const enabled of [false,true]) {
        store.set('aiFeatures',{enabled});await wait("AI feature state",()=>S(`document.documentElement.dataset.epochAi==='${enabled?'on':'off'}'`));
        const before=store.all(), ids=m.list().tabs.map(t=>t.id), steps=model.steps(enabled);
        if(!enabled)stopRecording=await recordQuick();
        await S('window.epochWelcome.start();true');
        let demoId;
        for(let i=0;i<steps.length;i++) {
          const step=steps[i], label=`${crowded?'crowded':'fresh'} ${enabled?'AI':'quick'} step ${i+1}: ${step.title}`;
          check(label+' has a visible spotlight, no fallback',await settled(i));
          if(step.route==='ai') {
            const wc=m.wcOf(m.activeId());check(label+' points at installed Settings',await wc.executeJavaScript("!!document.querySelector('[data-tour=ai-settings]')?.getClientRects().length"));
          } else check(label+' resolves a unique real control',await S(`document.querySelectorAll('[data-tour="${step.target}"]').length===1 && document.querySelector('[data-tour="${step.target}"]').getClientRects().length>0`));
          if(step.target==='sidebar')check(label+' leaves Sidebar closed',await S("document.getElementById('sidebarToggle').getAttribute('aria-pressed')==='false'"));
          if(!enabled)check(label+' exposes the example only at Shield',step.route==='shield' ? m.activeId()===example.current(owner).id : !m.list().tabs.some(t=>t.tour));
          if(step.route==='shield') {
            await nativeFocus(label);
            await click('Back');await settled(i-1);
            check(label+' Back closes the example and restores Home',example.current(owner).id===null && m.activeId()===origin && !m.list().tabs.some(t=>t.tour));
            await click('Next');await settled(i);
            await nativeTab(label);demoId=example.current(owner).id;
            check(label+' uses the actual web shield',await S("!document.getElementById('blocked').hidden")&&m.list().tabs.find(t=>t.id===demoId)?.temporary===true);
          }
          if(step.route==='restyle') {
            await nativeFocus(label);
            check(label+' starts with the plain example',await S("document.getElementById('welcomeOverlay').dataset.demoPhase==='plain'") && await m.wcOf(demoId).executeJavaScript("getComputedStyle(document.documentElement).colorScheme==='light'"));
            await nativeTab(label);
            check(label+' applies the premade look',await wait('restyle transition finished',()=>S("document.getElementById('welcomeOverlay').dataset.demoPhase==='restyled'")));
            check(label+' reuses the shield tab',example.current(owner).id===demoId);
            check(label+' uses the bundled dark CSS',await m.wcOf(demoId).executeJavaScript("(()=>{const root=getComputedStyle(document.documentElement),body=getComputedStyle(document.body),aside=getComputedStyle(document.querySelector('aside'));return root.colorScheme==='dark' && body.backgroundColor==='rgb(19, 45, 44)' && body.color==='rgb(233, 243, 229)' && parseFloat(body.fontSize)>=19 && aside.color==='rgb(233, 243, 229)' && parseFloat(aside.fontSize)>=17 && document.getAnimations().every(animation=>animation.playState==='finished')})()"));
          }
          if(i<steps.length-1)await click('Next');else await click('Finish');
        }
        check('Finish returns to '+(crowded?'crowded':'fresh')+' Home',await wait('starting tab restored and tour lifetime closed',()=>m.activeId()===origin&&!example.current(owner)));
        check('tour removed its owned tabs',JSON.stringify(m.list().tabs.map(t=>t.id))===JSON.stringify(ids));
        const after=store.all();delete before.tour;delete after.tour;check('tour changed no settings',JSON.stringify(before)===JSON.stringify(after));
        if(!enabled) {
          const events=await stopRecording();stopRecording=null;
          check('quick trace records example creation, URL and activation',events.some(e=>e.type==='create'&&e.tour) && events.some(e=>e.type==='url'&&e.tour) && events.some(e=>e.type==='activate'&&e.tour));
          check('quick trace never creates or activates the example outside Shield',events.filter(e=>e.tour).every(e=>e.mode==='tour'&&e.route==='shield'));
          check('quick trace never inserts CSS in the example',!events.some(e=>e.type==='css'&&e.tour));
          check('quick trace keeps example navigation at the bundled URL',events.filter(e=>e.tour&&e.url).every(e=>e.url==='http://127.0.0.1/epoch-tour/article.html'));
        }
        // Skip and Escape must also remove the example, including a pending restyle.
        for(const how of ['Skip','Escape']) {
          await S('window.epochWelcome.start();true');
          const end=steps.findIndex(s=>s.route===(enabled && how==='Escape'?'restyle':'shield'));
          for(let i=0;i<end;i++){await settled(i);await click('Next');}await settled(end);
          if(how==='Skip')await S("document.getElementById('tourSkip').click();true");
          else {await nativeFocus('Escape from example');nativeKey('Escape');}
          check(how+' restores the owner tab and closes the example',await wait('starting tab restored and tour lifetime closed',()=>m.activeId()===origin&&!example.current(owner)));
          check(how+' leaves no tour tab',!m.list().tabs.some(t=>t.tour));
        }
      }
    }
    mainExports.newWindow(P0,x=>x.create({homeDefault:false}));second=mainExports.windowOf(P0);await second.shellReady;
    const T=code=>second.shellView.webContents.executeJavaScript(code);
    await T('window.epochWelcome.start();true');
    const shieldIndex=model.steps(true).findIndex(s=>s.route==='shield');
    for(let i=0;i<shieldIndex;i++) {
      await wait("second window tour step "+i,()=>T(`document.getElementById('welcomeOverlay').dataset.step==='${i}' && !document.getElementById('tourNext').disabled`));
      await T("document.getElementById('tourNext').click();true");
    }
    await wait("second window example created",()=>!!example.current(second)?.id);second.win.close();
    check('window close cleans up its example lifetime',await wait("closed window tour lifetime removed",()=>!example.current(second)));
    check('tour targets checks ran to the end',true);
  } finally {
    if(stopRecording)await stopRecording();
    await S('window.epochWelcome.close(false,false).then(()=>true)').catch(()=>{});
    if(second&&!second.win.isDestroyed())second.win.close();
    shellWC.setBackgroundThrottling(throttled);
    example.end(owner);store.set('aiFeatures',savedAI);store.set('sidebar',savedSidebar);store.set('tour',savedTour);
    m.setSpace(savedSpace);if(m.has(savedActive))m.activate(savedActive);
    for(const space of spaces)require('./home-harness').removeSpace(m,space);
  }
};
