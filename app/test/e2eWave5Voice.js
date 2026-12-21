// Integrator-only hidden Electron. Local fake providers, fake capture/transport and no device or sound APIs.
'use strict';
module.exports = async ({ check, until, tabs, loaded, P0, mainExports, invoke }) => {
  const media = require('../media-ai'), providers = require('../providers'), settings = require('../settings-store').of(P0), agent = require('../agent');
  const owner = mainExports.windowOf(P0), shell = owner.shellView.webContents, S = js => shell.executeJavaScript(js, true);
  const saved = { media: settings.get('media'), ai: settings.get('ai') }, oldActive = tabs.activeId();
  const fake = await require('./media-fake').create(), site = await require('./voice-fixture').create();
  const made = []; let agentCalls = 0, chat; const wasDockOpen = owner.dockOpen;
  const geometry = async (run,label,realtime = false) => { const g = await run('(' + require('./voice-geometry') + ')()'); check('Wave 5 Voice ' + label + ' keeps the composer and voice footer in the window', g.inside && g.oneRow && !!g.phase && (!realtime || !!g.cost && !!g.controls),g); return g; };
  async function click(wc, selector) {
    const rect = await wc.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...rect }); wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...rect });
  }
  try {
    media._setDeps({ keys: { get: () => 'synthetic-voice-key' } }); media._setBase(fake.base);
    providers._setBase('openai', { baseUrl: fake.base });
    require('../chat-store')._setDeps({ keys: { get: () => 'synthetic-voice-key', readyFor: async () => {} } });
    settings.set('ai', { ...saved.ai, provider: 'openai', mode: 'paid', model: 'gpt-4o-mini', baseUrl: '' });
    settings.set('media', { ...saved.media, voiceEngine: 'standard' });
    const web = tabs.create({ url: site.url }); made.push(web); await loaded(web);
    await until(() => S('!!window.epochVoicePill'));
    fake.transcript('new tab'); const before = tabs.list().tabs.length;
    await S('EpochAudio.fake();epochVoicePill.start(true)');
    check('Wave 5 Voice pill listening uses a fake microphone', !!await until(() => S("!document.getElementById('voicePill').hidden && document.querySelector('#voicePill .dot-audio-meter i') && document.getElementById('voicePill').textContent.includes('Listening') && !/Release to send|Esc to cancel/.test(document.getElementById('voicePill').textContent)")));
    await S('epochVoicePill.release();true');
    check('Wave 5 Voice pill transcribes and executes the browser command', !!await until(() => tabs.list().tabs.length === before + 1 && tabs.list().tabs.find(t => t.id === tabs.activeId())?.isHome === true) /* §160: a new tab is a new tab */, await S("document.getElementById('voicePill').textContent") + ' · requests ' + JSON.stringify(fake.requests.map(r => r.url)));
    made.push(tabs.activeId()); await S('epochVoicePill.stop();true'); tabs.activate(web);
    agent.setProvider({ name: 'voice-fixture', available: () => true, complete: async () => { agentCalls++; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fixture voice task finished.' }], usage: { inTokens: 10, outTokens: 8 } }; } });
    fake.transcript('Find three imaginary orange birds');
    await S('epochVoicePill.start(true)'); await until(() => S("!!document.querySelector('#voicePill .dot-audio-meter')")); await S('epochVoicePill.release();true');
    check('Wave 5 Voice pill reaches the gated agent fallback', !!await until(() => agentCalls > 0), await S("document.getElementById('voicePill').textContent"));
    await until(() => S("document.getElementById('voicePill').textContent.includes('finished')")); await S('epochVoicePill.stop();closePanel();true');
    tabs.activate(web); const started = await invoke('read-aloud:start', shell, {});
    check('Wave 5 Voice read aloud opens its trusted player', started.ok && !!await until(() => owner.readAloudView && !owner.readAloudView.webContents.isLoading()));
    const player = owner.readAloudView.webContents, R = js => player.executeJavaScript(js, true);
    await until(() => R("!!document.querySelector('#readPlay svg')"));
    check('Wave 5 Voice reading state shows pause and named speed', !!await until(() => R("document.getElementById('readPlay').getAttribute('aria-label')==='Pause' && document.getElementById('readSpeed').selectedOptions[0].textContent.endsWith('×')")));
    check('Wave 5 Voice reads through a main-process Realtime socket', !!await until(() => fake.speech.length > 0));
    const data = await invoke('read-aloud:data', player, {});
    check('Wave 5 Voice read aloud excludes password card OTP and hidden text', data.ok && ['PASSWORD-VOICE-TRAP', '4111111111111111', 'OTP-VOICE-TRAP', 'HIDDEN-VOICE-TRAP'].every(s => !data.text.includes(s)));
    const high = () => tabs.wcOf(web).executeJavaScriptInIsolatedWorld(1009, [{ code: "CSS.highlights.get('epoch-read-aloud')?.size || 0" }]);
    check('Wave 5 Voice isolated sentence highlight appears', !!await until(high));
    const firstHighlight = await tabs.wcOf(web).executeJavaScriptInIsolatedWorld(1009, [{ code: "[...CSS.highlights.get('epoch-read-aloud')][0].toString()" }]);
    const first = await R("document.getElementById('readStatus').textContent"); await click(player, '#readNext');
    check('Wave 5 Voice player sentence controls move the highlight', !!await until(() => R(`document.getElementById('readStatus').textContent !== ${JSON.stringify(first)}`)));
    check('Wave 5 Voice highlight moves to a different sentence range', (await tabs.wcOf(web).executeJavaScriptInIsolatedWorld(1009, [{ code: "[...CSS.highlights.get('epoch-read-aloud')][0].toString()" }])) !== firstHighlight);
    await R("document.getElementById('readSpeed').value='1.5';document.getElementById('readSpeed').dispatchEvent(new Event('change'));true");
    check('Wave 5 Voice player speed and voice controls work', await R("document.getElementById('readSpeed').value==='1.5' && document.getElementById('readVoice').options.length===2"));
    const other = tabs.create({ url: site.url }); made.push(other); await loaded(other);
    check('Wave 5 Voice player stays bound to its source tab', !owner.readAloudView.getVisible()); tabs.activate(web);
    check('Wave 5 Voice player returns with its tab', !!await until(() => owner.readAloudView.getVisible()));
    await click(player, '#readClose'); await until(() => !owner.readAloudView);
    const settingsTab = tabs.openSettings(); made.push(settingsTab); await loaded(settingsTab); const swc = tabs.wcOf(settingsTab);
    await swc.executeJavaScript("openSettingsSection('media');true");
    check('Wave 5 Voice settings engine toggle renders', !!await until(() => swc.executeJavaScript("document.querySelectorAll('#media-voice [data-engine]').length===3")));
    check('Wave 5 Voice Standard hides Realtime-only fields', await swc.executeJavaScript("document.getElementById('realtimeModel').closest('.media-controls').hidden"));
    const rtLocation = await until(() => swc.executeJavaScript(`(() => {
      const el = document.querySelector('#media-voice [data-engine="realtime"]');
      if (!el || el.hidden || el.disabled) return false;
      el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return el.contains(hit) && { x: r.x, y: r.y, h: r.height, innerHeight };
    })()`));
    check('Wave 5 Voice pointer hits the Realtime engine', !!rtLocation, rtLocation);
    await click(swc, '#media-voice [data-engine="realtime"]');
    check('Wave 5 Voice settings engine choice saves per profile', !!await until(() => settings.get('media').voiceEngine === 'realtime'));
    check('Wave 5 Voice Realtime shows labelled minutes and fields', !!await until(() => swc.executeJavaScript("!document.getElementById('realtimeModel').closest('.media-controls').hidden && document.getElementById('realtimeMaxMinutes').parentElement.textContent==='min' && parseFloat(getComputedStyle(document.getElementById('realtimeMaxMinutes')).width)>=56")));
    const liveHit = await until(() => swc.executeJavaScript(`(() => {
      const el = document.querySelector('#media-voice [data-engine="live"]');
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })()`));
    check('Live mode is reachable in Settings', !!liveHit);
    await click(swc, '#media-voice [data-engine="live"]');
    check('Live mode saves per profile', !!await until(() => settings.get('media').voiceEngine === 'live'));
    check('Live offers GPT timing and the beta duplex model', !!await until(() => swc.executeJavaScript(`!!document.querySelector('#liveModel option[value="gemini-live-duplex-1"]')?.textContent.includes('(beta)') &&
      !!document.querySelector('#replyEagerness') && !!document.querySelector('#pushToTalk') && !!document.querySelector('#standby') && !document.querySelector('#chimeIn, #realtimeVoice')`)));
    check('GPT-Live shows Marin and all language voices', await swc.executeJavaScript(`(() => {
      const el = document.querySelector('#liveVoice');
      return el?.value === 'marin' && el.options.length === 39 && el.options[0].value === 'marin'
        && el.querySelector('[value=luciernaga]').textContent === 'Luciérnaga · Spanish'
        && el.querySelector('[value=willow]').title === 'Irish' && !document.querySelector('#geminiVoice');
    })()`));
    await swc.executeJavaScript("document.querySelector('#liveVoice').value='willow';document.querySelector('#liveVoice').dispatchEvent(new Event('change'));true");
    check('GPT-Live saves the API voice name', !!await until(() => settings.get('media.liveVoice') === 'willow'));
    await swc.executeJavaScript("if(document.getElementById('liveModel')) { document.getElementById('liveModel').value='gemini-live-duplex-1';document.getElementById('liveModel').dispatchEvent(new Event('change')); } true");
    check('Duplex only offers chime in and standby', !!await until(() => swc.executeJavaScript("!!document.querySelector('#chimeIn') && !!document.querySelector('#standby') && !document.querySelector('#pushToTalk,#replyEagerness')")));
    settings.set('media', { ...saved.media, voiceEngine: 'standard' });
    chat = tabs.openChat(); made.push(chat); await loaded(chat); const cwc = tabs.wcOf(chat), C = js => cwc.executeJavaScript(js, true);
    await until(() => C('!!window.epochVoiceChat')); await C('epochVoiceChat.ready');
    await click(cwc, '#voiceEngineButton');
    check('Wave 5 Voice composer engine menu renders all three engines', !!await until(() => C("!document.getElementById('voiceEngineMenu').hidden && document.querySelectorAll('#voiceEngineMenu button').length===3")), await C("JSON.stringify({btn: !!document.getElementById('voiceEngineButton'), btnHidden: document.getElementById('voiceEngineButton')?.hidden, rect: document.getElementById('voiceEngineButton')?.getBoundingClientRect(), menu: !!document.getElementById('voiceEngineMenu'), menuHidden: document.getElementById('voiceEngineMenu')?.hidden, items: document.querySelectorAll('#voiceEngineMenu button').length})"));
    await click(cwc, '#voiceEngineMenu [data-engine="standard"]'); await until(() => C("document.getElementById('voiceEngineMenu').hidden")); // the choice ends any voice session, so it must land first
    const idleGeo = await C('(' + require('./voice-geometry') + ')()');
    fake.transcript('Tell me about the coast');
    const voiceStart = await C("(async()=>{try{window.w5OriginalPlay=EpochAudio.play;EpochAudio.play=()=>{let end;const finished=new Promise(r=>end=r);return {finished,stop(){end();}}};EpochAudio.fake();await epochVoiceChat.start();return 'ok'}catch(e){return 'ERR '+(e&&e.stack||e)}})()");
    check('Wave 5 Voice Standard voice mode starts', voiceStart === 'ok', voiceStart);
    check('Standard attaches mocked capture', !!await until(() => C('!!epochVoiceChat.testAudio()')), await C("({hidden:document.hidden,active:epochVoiceChat.active()})"));
    await C("epochVoiceChat.testAudio().push({level:.3,ms:200});epochVoiceChat.testAudio().push({level:0,ms:900});true");
    check('Wave 5 Voice Standard completes a fake chat turn', !!await until(() => C("S.messages.some(m=>m.role==='user'&&m.text.includes('coast')) && S.messages.some(m=>m.role==='assistant'&&m.text.includes('Fixture')) && document.getElementById('voicePhase').textContent.includes('Speaking')")), await C("({status:document.getElementById('status').textContent,active:epochVoiceChat.active(),hidden:document.hidden,busy:S.busy,provider:S.provider,model:S.model,messages:S.messages.map(m=>m.role)})"));
    check('Standard shows the active microphone', await C("!!document.getElementById('voiceMic').getClientRects().length"));
    const standardGeo = await geometry(C,'full chat Standard'); check('Wave 5 Voice full chat transcript shrinks for the voice footer', standardGeo.log.height < idleGeo.log.height,standardGeo);
    await C("epochVoiceChat.testAudio().push({level:.3,ms:200});true");
    check('Wave 5 Voice Standard barge-in stops playback', !!await until(() => C("document.getElementById('voicePhase').textContent.includes('Listening')")));
    await C('epochVoiceChat.stop();EpochAudio.play=w5OriginalPlay;true');
    await C(`epochVoiceChat.fixture([{type:'conversation.item.input_audio_transcription.completed',item_id:'owner-1',transcript:'Hello Realtime'},{type:'response.created'},{type:'response.output_audio_transcript.delta',item_id:'assistant-1',delta:'Hello '},{type:'response.output_audio_transcript.done',item_id:'assistant-1',transcript:'Hello owner.'},{type:'response.done',response:{id:'response-1',usage:{input_tokens:1000,output_tokens:3000,input_token_details:{audio_tokens:1000,text_tokens:0},output_token_details:{audio_tokens:3000,text_tokens:0}}}},{type:'output_audio_buffer.started'}])`);
    check('Wave 5 Voice Realtime fake transport streams stored transcripts and cost', !!await until(() => C("S.messages.some(m=>m.voice==='realtime'&&m.text==='Hello owner.') && document.getElementById('realtimeCost').textContent.includes('$0.22') && document.getElementById('voicePhase').textContent.includes('Speaking')")));
    check('Realtime shows the active microphone', await C("!!document.getElementById('voiceMic').getClientRects().length"));
    const realtimeGeo = await geometry(C,'full chat Realtime',true); check('Wave 5 Voice full chat transcript yields to Realtime cost and controls', realtimeGeo.log.height < standardGeo.log.height,realtimeGeo);
    await C("document.getElementById('voiceEngineButton').click();true"); const menuGeo = await geometry(C,'full chat engine menu',true); check('Wave 5 Voice full chat menu stays anchored above its trigger', menuGeo.menuAnchored,menuGeo);
    await C("document.getElementById('voiceEngineButton').click();true");
    await C("epochVoiceChat.testEvent({type:'input_audio_buffer.speech_started'})");
    check('Wave 5 Voice Realtime barge-in changes the composer state', await C("document.getElementById('voicePhase').textContent.includes('Listening')"));
    const guarded = await invoke('media:speak', cwc, { text: 'sk-ant-synthetic-' + 'k'.repeat(40), feature: 'voice' });
    check('Wave 5 Voice media text rejects recognizable keys', guarded.error === 'key-in-text');
    await C('epochVoiceChat.stop();true');
    const previousChoice = await C('({provider:S.provider,model:S.model})');
    await C("S.provider='';S.model='';renderAction();true");
    check('Wave 5 Voice Realtime can start without a standard chat model', await C("!document.getElementById('voice').hidden"));
    await C(`Object.assign(S,${JSON.stringify(previousChoice)});renderAction();true`);
    await S('epoch.chat.open();true'); await until(() => owner.dock && !owner.dock.webContents.isLoading());
    const D = js => owner.dock.webContents.executeJavaScript(js,true); await until(() => D('!!window.epochVoiceChat')); await D('epochVoiceChat.ready'); const dockIdle = await D('(' + require('./voice-geometry') + ')()');
    await D("epochVoiceChat.fixtureState('speaking')"); const dockStandard = await geometry(D,'dock Standard'); check('Wave 5 Voice dock fixture uses the narrow side panel', dockStandard.width <= 420 && dockStandard.log.height < dockIdle.log.height,dockStandard);
    await D(`epochVoiceChat.stop();epochVoiceChat.fixture([{type:'response.done',response:{id:'dock-design-response',usage:{input_tokens:1000,output_tokens:3000,input_token_details:{audio_tokens:1000,text_tokens:0},output_token_details:{audio_tokens:3000,text_tokens:0}}}},{type:'output_audio_buffer.started'}])`);
    const dockRealtime = await geometry(D,'dock Realtime',true); check('Wave 5 Voice dock transcript yields to Realtime cost and controls', dockRealtime.log.height < dockStandard.log.height,{ dockRealtime, dockStandard, diag: await D("(async()=>JSON.stringify({caps: await window.epochMedia.capabilities(), stateHidden: document.getElementById('voiceState').hidden, footer: getComputedStyle(document.querySelector('.voice-footer')).display, controlsHidden: document.getElementById('realtimeControls')?.hidden, host: !!window.EpochVoiceHost, voiceHidden: document.getElementById('voice').hidden}))()") });
    await D("document.getElementById('voiceEngineButton').click();true"); const dockMenu = await geometry(D,'dock engine menu',true); check('Wave 5 Voice dock menu stays anchored above its trigger', dockMenu.menuAnchored,dockMenu);
    await D('epochVoiceChat.stop();true'); if (!wasDockOpen) await invoke('chat:toggle',shell,{});
    settings.set('media', { ...saved.media, voiceEngine: 'realtime', realtimeModel: 'gemini-live-1' });
    await until(() => C("document.getElementById('voiceEngineMenu').querySelector('[data-engine=realtime]').getAttribute('aria-checked') === 'true'"));
    await C('epochVoiceChat.start()');
    check('Gemini Realtime uses the device-free PCM capture in chat', !!await until(() => C("epochVoiceChat.active() && !!document.querySelector('#voiceState .dot-audio-meter') && !document.getElementById('realtimeControls').hidden")));
    settings.set('media.geminiVoice', 'Puck');
    settings.set('media.personality', 'warm');
    check('Changing voice and tone keeps the current session open', await C(`(async () => {
      const { settings } = await epochChat.voiceState();
      return settings.geminiVoice === 'Puck' && !('customPersonality' in settings) && epochVoiceChat.active();
    })()`));
    await C("document.getElementById('realtimeMute').click();true");
    check('Gemini mute releases capture without ending the session', !!await until(() => C("epochVoiceChat.active() && !document.querySelector('#voiceState .dot-audio-meter')")));
    await C("document.getElementById('realtimeMute').click();true");
    check('Gemini unmute rearms capture', !!await until(() => C("!!document.querySelector('#voiceState .dot-audio-meter')")));
    await C("epochVoiceChat.stop();true");
    check('Gemini Stop releases the main session', !!await until(() => !require('../voice-realtime').active(cwc)));
    settings.set('media', { ...saved.media, voiceEngine: 'live', liveModel: 'gpt-live-1.2', standby: true, pushToTalk: true });
    await until(() => C("document.querySelector('#voiceEngineMenu [data-engine=live]').getAttribute('aria-checked') === 'true'"));
    await C('epochVoiceChat.start()');
    check('GPT-Live starts with a closed mic and hold control', await C("epochVoiceChat.active() && !document.getElementById('realtimeHold').hidden && document.getElementById('voiceMic').hidden && document.getElementById('realtimeMute').hidden"));
    await C("document.getElementById('realtimeHold').focus();true");
    cwc.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
    check('Holding Space opens the mock mic', !!await until(() => C("!document.getElementById('voiceMic').hidden")));
    cwc.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
    check('Releasing Space closes the mock mic', !!await until(() => C("document.getElementById('voiceMic').hidden")));
    await C("epochVoiceChat.testEvent({type:'session.closed', usage:{seconds:2}})");
    await until(() => !require('../voice-realtime').active(cwc));
    settings.set('media', { ...saved.media, voiceEngine: 'live', liveModel: 'gemini-live-duplex-1', standby: true, pushToTalk: true });
    await C('epochVoiceChat.start()');
    check('Duplex has a live mic and no hold control', await C("epochVoiceChat.active() && document.getElementById('realtimeHold').hidden && !document.getElementById('voiceMic').hidden && !document.getElementById('realtimeMute').hidden"));
    await C("epochVoiceChat.testEvent({event_type:'media.standby'})");
    check('Duplex standby keeps its microphone visible', await C("document.getElementById('voicePhase').textContent.includes('Standby') && !document.getElementById('voiceMic').hidden"));
    await C("epochVoiceChat.testEvent({event_type:'media.active'})");
    check('Duplex resumes on speech', await C("document.getElementById('voicePhase').textContent.includes('Listening')"));
    await C("epochVoiceChat.stop();true");
    check('Live Stop releases the mic and session', !!await until(async () => !require('../voice-realtime').active(cwc) && await C("document.getElementById('voiceMic').hidden")));
    for (const ch of ['voice:prepare', 'voice:execute', 'voice:dictation', 'read-aloud:start', 'read-aloud:data', 'media:realtime-connect', 'media:realtime-audio', 'media:realtime-usage', 'media:realtime-heartbeat', 'media:realtime-tool', 'media:realtime-tool-confirm', 'voice:handsfree-toggle', 'voice:handsfree-state', 'voice:handsfree-confirm', 'voice:handsfree-end']) check('Wave 5 Voice rejects web sender ' + ch, (await invoke(ch, tabs.wcOf(web), {})).error === 'forbidden');
    await C('epochVoiceChat.stop();true');

    // Phase E: hands-free mode, floating control, side-chat close and tab-switch survival, Escape, Yes/No relay, browser tools
    const voiceRT = require('../voice-realtime');
    const actionServer = require('node:http').createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><title>Action page</title><style>body{height:2400px;margin:0}input{position:fixed;top:20px;left:20px;width:200px;height:40px}</style><button id="buy" onclick="window.__bought=(window.__bought||0)+1">Buy now</button><input type="password" value="PASSWORD-E2E-TRAP"><p>find-target-phrase find-target-phrase</p>');
    });
    await new Promise(resolve => actionServer.listen(0, '127.0.0.1', resolve));
    const actionUrl = 'http://127.0.0.1:' + actionServer.address().port + '/';
    let actionTab;
    try {
      actionTab = tabs.create({ url: actionUrl }); made.push(actionTab); await loaded(actionTab);
      settings.set('media', { ...saved.media, voiceEngine: 'standard', realtimeModel: 'gpt-realtime-2.1' });
      if (owner.dockOpen) await invoke('chat:toggle', shell, {});
      // Start via shortcut while Standard is saved
      const hfStart = await invoke('shortcuts:run', shell, { id: '/handsfree' });
      check('Phase E hands-free starts from shortcut', hfStart.ok && !!await until(() => voiceRT.handsFreeActive(owner) && owner.handsFreeView && !owner.handsFreeView.webContents.isLoading()));
      check('Phase E hands-free keeps side chat closed and saved mode Standard', !owner.dockOpen && settings.get('media').voiceEngine === 'standard');
      const hfWc = owner.handsFreeView.webContents, H = js => hfWc.executeJavaScript(js, true);
      check('Phase E floating control is compact over the page', (() => { const b = owner.handsFreeView.getBounds(); return b.width <= 420 && b.height <= 80; })());
      check('Phase E floating control shows state, Mic on and End', !!await until(() => H("document.getElementById('hfState').textContent==='Listening' && !document.getElementById('hfMic').hidden && document.getElementById('hfEnd').textContent==='End'")));
      // Surviving side-chat open/close and tab switch
      await S('epoch.chat.open();true'); await until(() => owner.dockOpen);
      await invoke('chat:toggle', shell, {}); await until(() => !owner.dockOpen);
      check('Phase E hands-free survives closing the side chat', voiceRT.handsFreeActive(owner) && !!owner.handsFreeView && owner.handsFreeView.getVisible());
      tabs.activate(other); await until(() => tabs.activeId() === other);
      tabs.activate(actionTab); await until(() => tabs.activeId() === actionTab);
      check('Phase E hands-free survives tab switches', voiceRT.handsFreeActive(owner) && owner.handsFreeView.getVisible());
      // Escape inside a web page does not end hands-free
      tabs.wcOf(actionTab).focus();
      tabs.wcOf(actionTab).sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      tabs.wcOf(actionTab).sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await new Promise(resolve => setTimeout(resolve, 120));
      check('Phase E Escape in a web page keeps hands-free running', voiceRT.handsFreeActive(owner));
      // Browser tools through the live hands-free dock session
      const dockWc = owner.dock.webContents;
      const callInfo = await dockWc.executeJavaScript(`(async () => {
        const res = await epochMedia.realtimeTool({ callId: undefined, toolId: 'x', name: 'tabs', args: {} });
        return res;
      })()`, true);
      check('Phase E bogus call id refused', !callInfo.ok);
      // Real Yes/No relay on floating control using dock's live session transport
      const hfCallOk = await dockWc.executeJavaScript("epochVoiceChat.testEvent({type:'response.function_call_arguments.done',call_id:'hf-e2e-click',name:'click',arguments:JSON.stringify({text:'Buy now'})})", true).then(() => true, () => false);
      check('Phase E risky click reaches floating Yes/No card', hfCallOk && !!await until(() => H("!document.getElementById('hfConfirm').hidden && document.getElementById('hfQuestion').textContent.includes('Buy now')")));
      await click(hfWc, '#hfNo');
      check('Phase E real No button declines and keeps click count zero', !!await until(() => H("document.getElementById('hfConfirm').hidden")) && (await tabs.wcOf(actionTab).executeJavaScript('window.__bought||0')) === 0);
      // End button stops hands-free
      await click(hfWc, '#hfEnd');
      check('Phase E End button stops hands-free', !!await until(() => !voiceRT.handsFreeActive(owner) && !owner.handsFreeView));
      // Shortcut toggle on/off
      await invoke('shortcuts:run', shell, { id: '/handsfree' });
      check('Phase E hands-free restarts from shortcut', !!await until(() => voiceRT.handsFreeActive(owner) && owner.handsFreeView));
      await invoke('shortcuts:run', shell, { id: '/handsfree' });
      check('Phase E shortcut again ends hands-free', !!await until(() => !voiceRT.handsFreeActive(owner) && !owner.handsFreeView));
      // Escape in the shell stays with the bar; Escape on the floating control ends hands-free
      await invoke('shortcuts:run', shell, { id: '/handsfree' });
      await until(() => voiceRT.handsFreeActive(owner) && owner.handsFreeView);
      shell.focus();
      shell.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      shell.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await new Promise(resolve => setTimeout(resolve, 120));
      check('Phase E Escape in the shell keeps hands-free running', voiceRT.handsFreeActive(owner));
      const control = owner.handsFreeView.webContents;
      control.focus();
      control.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      control.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      check('Phase E Escape on the floating control ends hands-free', !!await until(() => !voiceRT.handsFreeActive(owner) && !owner.handsFreeView));
      // Real page-capture masking on password input (wait by timer for dock-close resize to settle)
      const pageCapture = require('../page-capture'), awc = tabs.wcOf(actionTab);
      let shot;
      for (let i = 0; i < 4 && !shot; i++) {
        try { shot = await pageCapture.capture(awc); }
        catch { await new Promise(r => setTimeout(r, 150)); }
      }
      const shotSize = shot?.getSize?.(), bmp = shot?.toBitmap?.();
      const px = shotSize && bmp ? (Math.min(100, shotSize.width - 1) + Math.min(40, shotSize.height - 1) * shotSize.width) * 4 : -1;
      check('Phase E page-capture masks password input pixels', !!shot && px >= 0 && bmp[px] === 24 && bmp[px + 1] === 24 && bmp[px + 2] === 24, { shotSize, pixel: px >= 0 ? [bmp[px], bmp[px + 1], bmp[px + 2]] : null });
      // AI off hides /handsfree and refuses toggle
      settings.set('aiFeatures', { enabled: false });
      await until(() => S("document.documentElement.dataset.epochAi === 'off'"));
      check('Phase E AI off hides /handsfree command', await S("!commands().some(c => c.c === '/handsfree')"));
      check('Phase E AI off refuses hands-free toggle', (await invoke('voice:handsfree-toggle', shell, {})).error === 'ai-off');
      settings.set('aiFeatures', { enabled: true });
      await until(() => S("document.documentElement.dataset.epochAi === 'on'"));
    } finally {
      await voiceRT.stopHandsFree(owner).catch(() => {});
      actionServer.closeAllConnections?.();
      await new Promise(resolve => actionServer.close(resolve));
    }
  } finally {
    if (chat && tabs.has(chat)) await tabs.wcOf(chat).executeJavaScript('epochVoiceChat?.stop();true').catch(() => {});
    if (owner.dock && !owner.dock.webContents.isDestroyed()) await owner.dock.webContents.executeJavaScript('epochVoiceChat?.stop();true').catch(() => {});
    if (!wasDockOpen && owner.dockOpen) await invoke('chat:toggle',shell,{}).catch(() => {});
    await invoke('read-aloud:stop', shell, {}).catch(() => {}); await S('epochVoicePill?.stop();true').catch(() => {});
    agent.setProvider(null); media._setDeps(null); media._setBase(null); providers._setBase('openai', null); require('../chat-store')._setDeps({ keys: require('../keys') });
    settings.set('media', saved.media); settings.set('ai', saved.ai);
    for (const id of made.reverse()) if (tabs.has(id)) tabs.close(id); if (tabs.has(oldActive)) tabs.activate(oldActive);
    await site.close(); await fake.close();
  }
};
