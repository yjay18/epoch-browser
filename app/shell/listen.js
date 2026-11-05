// Chosen-tab recording indicators and owner entry points. This script lives only in Dot's shell.
'use strict';
(() => {
  const ownSurface = new URLSearchParams(location.search).get('surface');
  if (!window.dotListen || ownSurface && ownSurface !== 'sidebar' || isSplit) return;
  if (ownSurface === 'sidebar') {
    function mini(s) { queueMicrotask(() => {
      const player = s.player, box = $('#mediaSidebar');
      if (box.hidden || !player?.tabId || box.querySelector('.listen-mini')) return;
      const b = el('button', 'listen-mini'); b.type = 'button'; b.textContent = 'Captions'; b.title = 'Live captions'; b.setAttribute('aria-label', 'Live captions');
      b.onclick = () => window.dotListen.start({ mode: 'captions', tabId: player.tabId }).then(r => { if (!r.ok) echo(r.message || 'Choose a web tab'); }); box.append(b);
    }); }
    dot.on('media:update', mini); call(dot.media.state()).then(r => { if (r.ok) mini(r); });
    return;
  }
  const api=window.dotListen, css=el('link');css.rel='stylesheet';css.href='captions.css';document.head.append(css);
  const chip=el('div','listen-chip');chip.id='listenChip';chip.hidden=true;
  const pulse=el('i','listen-dot'), title=el('button'), stop=el('button','','Stop');title.type=stop.type='button';stop.className='listen-stop';chip.append(pulse,title,stop);$('#dl').before(chip);
  const start=el('button','btn small','Take notes');start.id='listenStart';start.title='Take meeting notes';start.type='button';start.onclick=()=>window.dotListenStart('sheet');chip.after(start);start.hidden=true;
  stop.onclick=()=>api.stop();title.onclick=()=>{if(state?.mode==='notes')api.openNotes();else api.stop();};
  let state;
  window.dotListenStart=async(mode,tabId)=>{const rect=start.getBoundingClientRect();const r=await api.start({mode,...(mode==='sheet'&&!start.hidden?{anchor:{x:rect.x,top:rect.top,bottom:rect.bottom}}:{}),...(tabId!==undefined?{tabId}:{})});if(!r.ok)echo(r.message||'Choose a web tab');return r;};
  function paint(s){const capturing=!!s.active&&!s.site;pulse.hidden=!!s.site;if(s.active||s.mode==='sheet')unecho();if(!s.active&&s.mode!=='sheet'&&s.message&&!s.message.startsWith('Saving'))echo(s.message==='Stopped'?(s.mode==='notes'?'Notes stopped':'Captions stopped'):s.message,2000);state=s;chip.hidden=!s.active||isRail;start.hidden=!!s.active||isRail||!tabs.find(t=>t.id===activeId)?.audible;title.textContent=s.mode==='notes'?'Taking notes · '+Math.floor((s.elapsed||0)/60000)+':'+String(Math.floor((s.elapsed||0)/1000)%60).padStart(2,'0'):s.site?'Dot captions':'Captions';title.title=s.mode==='notes'?'Open meeting notes':'Stop captions';
    for(const tab of tabsEl.querySelectorAll('.tab:not(.leaving)')){const id=Number(tab.dataset.id);tab.classList.toggle('listen-recording',capturing&&id===s.tabId);let dot=tab.querySelector('.listen-tab-dot');if(capturing&&id===s.tabId&&!dot){dot=el('i','listen-tab-dot');dot.setAttribute('aria-hidden','true');tab.querySelector('.ico').append(dot);}else if((!capturing||id!==s.tabId)&&dot)dot.remove();if(id===s.tabId&&s.active)tab.setAttribute('aria-description',s.mode==='notes'?'Taking notes':'Captions on');else tab.removeAttribute('aria-description');}}
  dot.on('listen:error',r=>echo(r.message||'Could not start audio'));
  api.on('listen:update',paint);dot.on('tabs:update',()=>{if(state)paint(state);});api.state().then(paint);

})();
