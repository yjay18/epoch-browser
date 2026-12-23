// Chosen-tab recording indicators and owner entry points. This script lives only in Epoch's shell.
'use strict';
(() => {
  const ownSurface = new URLSearchParams(location.search).get('surface');
  if (!window.epochListen || ownSurface && ownSurface !== 'sidebar' || isSplit) return;
  if (ownSurface === 'sidebar') {
    function mini(s) { queueMicrotask(() => {
      const player = s.player, box = $('#mediaSidebar');
      if (box.hidden || !player?.tabId || box.querySelector('.listen-mini')) return;
      const b = el('button', 'listen-mini'); b.type = 'button'; b.textContent = 'Captions'; b.title = 'Live captions'; b.setAttribute('aria-label', 'Live captions');
      b.onclick = () => window.epochListen.start({ mode: 'captions', tabId: player.tabId }).then(r => { if (!r.ok) echo(r.message || 'Choose a web tab'); }); box.append(b);
    }); }
    epoch.on('media:update', mini); call(epoch.media.state()).then(r => { if (r.ok) mini(r); });
    return;
  }
  const api=window.epochListen, css=el('link');css.rel='stylesheet';css.href='captions.css';document.head.append(css);
  const chip=el('div','listen-chip');chip.id='listenChip';chip.hidden=true;
  const pulse=el('i','listen-dot'), title=el('button'), stop=el('button','','Stop');title.type=stop.type='button';stop.className='listen-stop';chip.append(pulse,title,stop);const note=$('.rail-note');if(note)note.prepend(chip);else $('#dl').before(chip);
  const start=el('button','btn small','Take notes');start.id='listenStart';start.title='Take meeting notes';start.type='button';start.onclick=()=>window.epochListenStart('sheet');chip.after(start);start.hidden=true;
  stop.onclick=()=>api.stop();title.onclick=()=>{if(state?.mode==='notes')api.openNotes();else api.stop();};
  const here=()=>isRail===sideTabs(); // §451: with side tabs these sit in the rail, else in the bar
  let state;
  // Chromium clears a tab's audible flag in every pause between words, so the offer stays up for a minute after the last sound.
  const heard=new Map();let hold=0;
  const offered=()=>{const now=Date.now();for(const t of tabs)if(t.audible)heard.set(t.id,now);for(const id of heard.keys())if(!tabs.some(t=>t.id===id))heard.delete(id);const left=60000-(now-(heard.get(activeId)??-1e15));clearTimeout(hold);if(left>0)hold=setTimeout(()=>state&&paint(state),left+50);return left>0;};
  window.epochListenStart=async(mode,tabId)=>{const rect=start.getBoundingClientRect();const r=await api.start({mode,...(mode==='sheet'&&!start.hidden?{anchor:{x:rect.x,top:rect.top,bottom:rect.bottom}}:{}),...(tabId!==undefined?{tabId}:{})});if(!r.ok)echo(r.message||'Choose a web tab');return r;};
  function paint(s){const capturing=!!s.active&&!s.site;pulse.hidden=!!s.site;if(s.active||s.mode==='sheet')unecho();if(!s.active&&s.mode!=='sheet'&&s.message&&!s.message.startsWith('Saving'))echo(s.message==='Stopped'?(s.mode==='notes'?'Notes stopped':'Captions stopped'):s.message,2000);state=s;chip.hidden=!s.active||!here();start.hidden=!!s.active||!here()||!offered();title.textContent=s.mode==='notes'?'Taking notes · '+Math.floor((s.elapsed||0)/60000)+':'+String(Math.floor((s.elapsed||0)/1000)%60).padStart(2,'0'):s.site?'Epoch captions':'Captions';title.title=s.mode==='notes'?'Open meeting notes':'Stop captions';
    for(const tab of tabsEl.querySelectorAll('.tab:not(.leaving)')){const id=Number(tab.dataset.id);tab.classList.toggle('listen-recording',capturing&&id===s.tabId);let dot=tab.querySelector('.listen-tab-dot');if(capturing&&id===s.tabId&&!dot){dot=el('i','listen-tab-dot');dot.setAttribute('aria-hidden','true');tab.querySelector('.ico').append(dot);}else if((!capturing||id!==s.tabId)&&dot)dot.remove();if(id===s.tabId&&s.active)tab.setAttribute('aria-description',s.mode==='notes'?'Taking notes':'Captions on');else tab.removeAttribute('aria-description');}}
  epoch.on('listen:error',r=>echo(r.message||'Could not start audio'));
  api.on('listen:update',paint);epoch.on('tabs:update',()=>{if(state)paint(state);});api.state().then(paint);

})();
