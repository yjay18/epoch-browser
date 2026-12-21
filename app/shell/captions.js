// Trusted native captions overlay. No page JS, HTML or audio reaches a model from this renderer.
'use strict';
function captionText(s) { return s.site ? s.siteText || '' : s.interim || s.lines?.at(-1)?.text || 'Listening…'; }
if (typeof module === 'object') module.exports = { captionText };
else (() => {
  const menuOnly = new URLSearchParams(location.search).has('menu');
  const api = window.epochListen, host = document.getElementById('listenSurface'); if (!api || !host) return;
  const el = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls || ''; if (text !== undefined) n.textContent = text; return n; };
  const button = (label, fn, cls = 'btn small') => { const b = el('button', cls, label); b.type = 'button'; b.onclick = fn; return b; };
  let state, plate, lines, original, message, transcript, menu, mic, captureReady = false, openingMic = false, micQueue = [], mixQueue = Promise.resolve(), generation = 0, closed = false;
  const langs = [['auto','Auto'],['en','English'],['es','Spanish'],['fr','French'],['de','German'],['it','Italian'],['pt','Portuguese'],['ga','Irish'],['ar','Arabic'],['hi','Hindi'],['ja','Japanese'],['zh','Chinese'],['ko','Korean']];
  function select(parent, label, id, options, value, fn) {
    const row = el('label', '', label), field = el('select', 'field'); field.id = id; field.setAttribute('aria-label', label);
    for (const [v, text] of options) { const o = el('option', '', text); o.value = v; field.append(o); } if (!options.some(o => o[0] === value)) { const o = el('option','',value);o.value=value;field.append(o); }
    field.value = value; field.onchange = () => fn(field.value); row.append(field); parent.append(row); return field;
  }
  function check(parent, label, id, checked) { const row = el('label', 'listen-switch', label), input = el('input'); input.id = id; input.type = 'checkbox'; input.className = 'switch'; input.setAttribute('role','switch'); input.checked = checked; row.append(input); parent.append(row); return input; }
  function buildMenu(s) {
    menu=el('div','listen-menu epoch-floating');menu.id='captionMenu';host.replaceChildren(menu);
    if (!s.site) select(menu,'Language','captionLanguage',langs,s.language,v=>api.options({language:v}));
    select(menu,'Translate to','captionTranslate',[['','Off'],...langs.slice(1)],s.translateTo,v=>api.options({translateTo:v}));
    select(menu,'Text size','captionSize',[['S','Small'],['M','Medium'],['L','Large']],s.size,v=>api.options({size:v}));
    const show=check(menu,'Show original','captionShowOriginal',s.showOriginal);show.onchange=()=>api.options({showOriginal:show.checked});
    const cost=el('p','listen-message');cost.id='captionCost';menu.append(cost,button('Copy last 2 minutes',()=>api.copy().then(()=>{cost.textContent='Copied';}),'listen-menu-action'));
  }
  function paint(s) {
    if (closed) return;
    const changed = state?.mode !== s.mode; if (state?.streaming && !s.streaming) mic?.fallback?.(); state = s;
    if (!s.mode) { host.replaceChildren(); stopMic(); return; }
    if (menuOnly) {
      document.body.classList.add('listen-menu-surface');
      if (!menu) buildMenu(s);
      for (const [id,value] of [['captionLanguage',s.language],['captionTranslate',s.translateTo],['captionSize',s.size]]) {const field=document.getElementById(id);if(field)field.value=value;}
      const show=document.getElementById('captionShowOriginal');show.checked=!!s.translateTo && s.showOriginal;show.disabled=!s.translateTo;show.parentElement.hidden=!s.translateTo;
      document.getElementById('captionCost').textContent=s.site&&!s.usd&&!s.translateTo?'Free':'$'+s.usd.toFixed(2)+' so far · est.';return;
    }
    if (changed || !plate) {
      host.replaceChildren(); plate = el('article', 'listen-plate epoch-floating'); plate.id = 'captionPlate'; host.append(plate);
      if (s.mode === 'sheet') {
        plate.classList.add('listen-start'); plate.setAttribute('role','dialog'); plate.setAttribute('aria-label','Take meeting notes');
        const icon = el('span','listen-symbol'); window.epochPanelPresets.addMasks(s.symbols); icon.innerHTML = window.epochPanelPresets.symbol('notes');
        const heading = el('h1','','Take meeting notes'), head = el('div','epoch-card-header'); icon.classList.add('epoch-card-glyph'); head.append(icon, heading); plate.append(head, el('p','sub',s.title));
        const include = check(plate,'Include my microphone','notesIncludeMic',true), save = check(plate,'Save transcript','notesSaveTranscript',s.saveTranscript);
        const actions = el('div','actions'); actions.append(button('Cancel',()=>api.stop()),button('Start notes',()=>api.confirmNotes({ includeMic: include.checked, saveTranscript: save.checked }).then(r=>{if(!r.ok)message.textContent=r.message||'Could not start notes';}),'btn primary')); plate.append(actions); message=el('p','listen-message'); plate.append(message); return;
      }
      const header = el('header','epoch-card-header'), dot = el('i','listen-dot'), title = el('strong','title',s.mode === 'notes' ? 'Taking notes · '+s.title : s.site ? 'Epoch captions' : 'Live captions'); header.id = 'captionDrag'; dot.hidden = !!s.site; const glyph=el('i','epoch-card-glyph'); window.epochPanelPresets.addMasks(s.symbols);glyph.innerHTML=window.epochPanelPresets.symbol(s.mode==='notes'?'notes':'captions');header.append(glyph,dot,title);
      const more = button('Options',()=> { api.options({menu:!state.menu}); }); more.id='captionMenuButton';
      if (s.mode === 'captions') header.append(more); header.append(button('Stop',()=>api.stop())); plate.append(header);
      if(s.mode==='notes') { transcript=el('div','listen-transcript');transcript.id='liveTranscript';transcript.setAttribute('aria-live','polite');plate.append(transcript); }
      else { lines=el('div','listen-lines');lines.id='captionLines';lines.setAttribute('aria-live','polite');original=el('div','listen-original');original.id='captionOriginal';plate.append(lines,original); }
      message=el('p','listen-message');message.setAttribute('role','status');plate.append(message);
      let drag;
      header.onpointerdown=e=>{if(e.target.closest('button'))return;drag={x:e.screenX,y:e.screenY,px:state.x,py:state.y,frame:0};try{header.setPointerCapture(e.pointerId);}catch{}};
      // Screen coordinates, because the view itself moves under the pointer; live moves skip the disk write.
      const dragTo=(e,live)=>{const x=Math.max(0,Math.min(1,drag.px+(e.screenX-drag.x)/Math.max(1,state.dragWidth||100))),y=Math.max(0,Math.min(1,drag.py+(e.screenY-drag.y)/Math.max(1,state.dragHeight||100)));api.options(live?{x,y,live:true}:{x,y});};
      header.onpointermove=e=>{if(!drag||drag.frame)return;drag.frame=requestAnimationFrame(()=>{if(drag){drag.frame=0;dragTo(e,true);}});};
      header.onpointerup=header.onpointercancel=e=>{if(!drag)return;cancelAnimationFrame(drag.frame);dragTo(e,false);drag=null;};
      header.tabIndex=0;header.setAttribute('aria-label','Move captions with arrow keys');header.onkeydown=e=>{if(!e.key.startsWith('Arrow'))return;e.preventDefault();api.options({x:Math.max(0,Math.min(1,state.x+(e.key==='ArrowLeft'?-.05:e.key==='ArrowRight'?.05:0))),y:Math.max(0,Math.min(1,state.y+(e.key==='ArrowUp'?-.05:e.key==='ArrowDown'?.05:0)))});};
    }
    if(s.mode==='sheet')return;
    if(s.active && s.ready && !s.site && !(s.mode==='notes' && s.includeMic) && !captureReady){captureReady=true;api.micReady();}
    plate.dataset.size=s.size;
    document.getElementById('captionMenuButton')?.setAttribute('aria-expanded',String(!!s.menu));
    const last=s.lines?.at(-1);
    if(lines && s.mode==='captions') { const text=captionText(s);if(lines.textContent!==text){lines.textContent=text;lines.getAnimations().forEach(a=>a.cancel());if(!s.interim&&!matchMedia('(prefers-reduced-motion: reduce)').matches)lines.animate([{opacity:0},{opacity:1}],{duration:parseFloat(getComputedStyle(lines).transitionDuration)*1000||0});} original.textContent=s.translateTo&&s.showOriginal&&!s.interim?(s.site?s.siteOriginal:last?.original)||'':'';original.hidden=!original.textContent; }
    if(s.mode==='notes' && transcript) { transcript.replaceChildren(...(s.transcript||'Listening to the meeting…').split('\n').map(line=>{const row=el('div'),match=/^([^:]{1,60}:)(.*)$/.exec(line);if(match)row.append(el('strong','',match[1]),document.createTextNode(match[2]));else row.textContent=line;return row;}));transcript.scrollTop=transcript.scrollHeight; }
    message.textContent=s.message||(s.mode==='notes'?(s.includeMic?'Tab audio and microphone':'Mic unavailable · tab audio only'):'');
    if(s.mode==='notes' && s.ready && s.active && !s.stopping && s.includeMic && !mic && !openingMic) startMic();
    if(!s.active)stopMic();
  }
  async function startMic(){
    openingMic=true;const turn=generation;
    try { const r=await window.epochMedia.armMic();if(!r.ok)throw Error(r.message||'Microphone unavailable');if(turn!==generation)return;
      const c=await window.EpochAudio.openMic({...(state.streaming?{sampleRate:state.micRate,onPCM:audio=>api.pcm({audio})}:{}),chunkMs:10000,onChunk:blob=>{micQueue.push(blob);if(micQueue.length>3)micQueue.shift();},onClose:()=>{if(state?.active && !closed)api.stop();}});
      if(turn!==generation||closed||!state?.active){c.close();return;}if(!state.streaming)c.fallback();mic=c;plate.querySelector('header').append(c.meter);const ready=await api.micReady();if(!ready.ok)throw Error();
    }catch{message.textContent='Microphone unavailable · check System Settings › Privacy & Security';api.micFailed();}
    finally{openingMic=false;}
  }
  function stopMic(){generation++;const c=mic;mic=null;c?.close();window.EpochAudio?.close();micQueue=[];}
  async function mix(p){
    if(closed||!state?.active)return;
    if(typeof state.isTest!=='boolean')throw Error('Audio mode unavailable');
    if(state.isTest){await api.chunk({audio:new Uint8Array([1,2,3]),mime:'audio/webm;codecs=opus'});return;}
    // Offline mixing never connects to speakers. The original tab continues its own playback unchanged.
    const turn=generation, deadline=Date.now()+1500;
    while(!micQueue.length&&Date.now()<deadline&&turn===generation)await new Promise(r=>setTimeout(r,50));
    if(turn!==generation||!state.active)return;
    const microphone=micQueue.shift();if(!microphone)throw Error('Microphone chunk unavailable');
    const decode=new OfflineAudioContext(1,16000,16000), tab=await decode.decodeAudioData(p.audio.buffer.slice(p.audio.byteOffset,p.audio.byteOffset+p.audio.byteLength)), own=await decode.decodeAudioData(await microphone.arrayBuffer());
    if(tab.duration>30||own.duration>30)throw Error('Audio chunk too long');
    const length=Math.ceil(Math.max(tab.duration,own.duration)*16000), context=new OfflineAudioContext(1,length,16000);
    for(const buffer of [tab,own]){const source=context.createBufferSource(),gain=context.createGain();gain.gain.value=.5;source.buffer=buffer;source.connect(gain);gain.connect(context.destination);source.start();}
    const result=await context.startRendering(), samples=result.getChannelData(0), wav=new ArrayBuffer(44+samples.length*2), view=new DataView(wav), str=(at,v)=>{for(let i=0;i<v.length;i++)view.setUint8(at+i,v.charCodeAt(i));};
    str(0,'RIFF');view.setUint32(4,wav.byteLength-8,true);str(8,'WAVEfmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);str(36,'data');view.setUint32(40,samples.length*2,true);
    for(let i=0;i<samples.length;i++)view.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true);
    if(turn===generation)await api.chunk({audio:new Uint8Array(wav),mime:'audio/wav'});
  }
  api.on('listen:flush-mic',async()=>{await mic?.flush?.();await api.micFlushed();});
  api.on('listen:update',paint);api.on('listen:audio',p=>{mixQueue=mixQueue.then(()=>mix(p)).catch(()=>{api.stop();});});api.state().then(paint);
  function leave(){closed=true;if(menuOnly)return;stopMic();if(state?.active)api.stop();window.epochMedia.stop();}
  addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();if(menuOnly||state?.menu){api.options({menu:false});return;}mic?.flush?.();api.stop();}},true);addEventListener('pagehide',leave);addEventListener('beforeunload',leave);
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&mic)api.stop();});
})();
