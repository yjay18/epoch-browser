// Standalone hidden Electron suite. All auth and WebSocket traffic stays on loopback.
'use strict';
module.exports = async ctx => {
  const { tabs, loaded, P0, mainExports } = ctx, owner = mainExports.windowOf(P0), previous = tabs.activeId();
  const settings = require('../settings-store').of(P0), saved = settings.get('ai'), providers = require('../providers'), media = require('../media-ai');
  const fakeChat = await require('./media-fake').create(), site = await require('./voice-fixture').create();
  let tab, chat;
  try {
    providers._setBase('openai', { baseUrl: fakeChat.base });
    require('../chat-store')._setDeps({ keys: { get: () => 'synthetic-loopback-stt', readyFor: async () => {} } });
    settings.set('ai', { ...saved, provider: 'openai', mode: 'paid', model: 'gpt-4o-mini', baseUrl: '' });
    tab = tabs.create({ url: site.url }); await loaded(tab);
    await runLane({ ...ctx, owner, tab, lane: 'captions' });
    // Chat reads capabilities at load time, before runLane installs its streaming fixture.
    media._setBase(fakeChat.base); media._setDeps({ keys: { get: () => 'synthetic-loopback-stt' } });
    chat = tabs.openChat(); await loaded(chat); const wc = tabs.wcOf(chat);
    await ctx.until(() => wc.executeJavaScript('!!window.epochVoiceChat'));
    await wc.executeJavaScript('epochVoiceChat.ready');
    await runLane({ ...ctx, owner, tab, chat: wc, lane: 'voice' });
  } finally {
    require('../captions').closeWindow(owner, { save: false });
    media._setBase(null); media._setDeps(null);
    providers._setBase('openai', null); require('../chat-store')._setDeps({ keys: require('../keys') }); settings.set('ai', saved);
    for (const id of [chat, tab]) if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(previous)) tabs.activate(previous);
    await site.close(); await fakeChat.close();
  }
};
async function runLane({ check, until, P0, owner, tab, chat, invoke, lane }) {
  const media = require('../media-ai'), C = require('../captions'), settings = require('../settings-store').of(P0), saved = settings.get('media');
  const fake = await require('./stt-fixture').create(), usage = [], original = tab && owner.tabs.wcOf(tab), wasMuted = original?.isAudioMuted();
  const diagnostic = () => { const s = C.states.get(owner); return { streaming: s?.streaming, active: s?.active, micReady: s?.micReady, message: s?.message,
    connections: fake.connections, sessions: fake.sessions.length, events: [...new Set(fake.events)] }; };
  const providers = require('../providers');
  media._setBase(fake.base); media._setDeps({ keys: { get: () => 'synthetic-loopback-stt' }, providers: { ...providers, keyAccepted() {}, keyRejected() {} },
    settings: { of: () => settings }, usage: { FEATURES: require('../usage').FEATURES, capGate: async () => 'ok', record: r => usage.push(r) } });
  try {
    if (lane === 'captions') {
      await C.stop(owner, 'Stopped', false); settings.set('media', { ...saved, siteCaptions: false, translateTo: '' });
      check('STT site-caption preference is off by default', require('../media-config').DEFAULTS.siteCaptions === false);
      const opened = await C.begin(owner, 'captions', { tabId: tab });
      check('STT captions open a loopback Realtime session', opened.ok && C.states.get(owner)?.streaming, diagnostic());
      check('STT captions recording surface is ready', !!await until(() => C.states.get(owner)?.micReady), diagnostic()); let s = C.states.get(owner);
      const plate = () => s.view.webContents.executeJavaScript("document.getElementById('captionLines')?.textContent");
      s.capture.pcm(Buffer.alloc(16000, 40));
      check('STT caption PCM reaches the local socket', !!await until(() => fake.events.includes('input_audio_buffer.append')), diagnostic());
      check('STT caption plate shows deltas before commit', !!await until(async () => (await plate()).trim() === 'Words as you speak'), diagnostic());
      check('STT interim captions are not completed history', s.lines.length === 0);
      s.stt.commit(); check('STT completion replaces the interim caption', !!await until(async () => (await plate()) === 'Words as you speak.' && s.lines.length === 1));
      fake.error(); check('STT failed socket falls back once with status', !!await until(() => !s.streaming && s.message.includes('chunked'))); await C.stop(owner);
      await C.begin(owner, 'notes', { tabId: tab, includeMic: true }); await until(() => C.states.get(owner)?.micReady); s = C.states.get(owner);
      s.capture.pcm(Buffer.alloc(16000, 40)); s.stt.commit();
      await invoke('listen:pcm', s.view.webContents, { audio: new Uint8Array(Buffer.alloc(24000, 40)) }); s.micStt.commit();
      check('STT notes assemble labelled completed tab and mic segments', !!await until(() => s.transcript.includes('Tab: Words as you speak.') && s.transcript.includes('Mic: Words as you speak.')));
      await C.stop(owner, 'Stopped', false);
      // Mute WebContents, as in the media suites: element muting lets Chromium pause hidden playback.
      original.setAudioMuted(true); const wav = require('./w6-media-fixture').wav(1);
      const playback = await original.executeJavaScript(`(async()=>{try{const v=document.createElement('audio');v.id='stt-site-video';v.loop=true;v.src='data:audio/wav;base64,${wav.toString('base64')}';document.body.append(v);const t=v.addTextTrack('captions','Local captions','en');t.addCue(new VTTCue(0,10,'Site-owned words'));t.mode='showing';await v.play();return 'ok'}catch(e){return e.name+': '+e.message}})()`, true);
      check('STT local cue media starts', playback === 'ok', playback);
      const before = fake.requests.length;
      check('STT site captions are available only with cues', await require('../site-captions').probe(original));
      await C.beginSite(owner, { tabId: tab }); s = C.states.get(owner);
      check('STT site cues use Epoch plate without transcription', !!await until(() => s.siteText === 'Site-owned words') && fake.requests.length === before);
      check('STT site rendering is hidden during override', await original.executeJavaScript("document.getElementById('stt-site-video').textTracks[0].mode==='hidden'"));
      await C.stop(owner);
      check('STT site mode restores on stop', !!await until(() => original.executeJavaScript("document.getElementById('stt-site-video').textTracks[0].mode==='showing'")));
      await original.executeJavaScript("document.getElementById('stt-site-video').remove();true");
    } else {
      const shell = js => owner.shellView.webContents.executeJavaScript(js, true);
      await shell("EpochAudio.fake([{level:.3,ms:250},{level:0,ms:900}]);epochVoicePill.start(true)");
      check('STT voice pill streams with the shell bridge and fake microphone', !!await until(() => shell("document.getElementById('voicePill').textContent.includes('Words as you speak') && !!document.querySelector('#voicePill .dot-audio-meter')")));
      await shell('epochVoicePill.stop();EpochAudio.fake();true');
      const run = js => chat.executeJavaScript(js, true);
      await run("epochVoiceChat.stop();document.getElementById('input').value='';dictate()");
      await run("dictationCapture.push({level:.2,ms:250});true");
      check('STT dictation words appear before final', !!await until(() => run("document.getElementById('input').value.trim()==='Words as you speak'")));
      await run('dictationCapture.commit();true');
      check('STT dictation completion replaces interim', !!await until(() => run("document.getElementById('input').value==='Words as you speak.'")));
      await run("dictationCapture.close();document.getElementById('input').value='';true");
      settings.set('media', { ...settings.get('media'), voiceEngine: 'standard', naturalVoice: false });
      await until(() => run("!epochVoiceChat.isRealtime()"));
      await run('epochVoiceChat.start()'); await until(() => run('!!epochVoiceChat.testAudio()'));
      await run('epochVoiceChat.testAudio().push({level:.3,ms:250});true');
      check('STT Standard voice shows interim speech in the composer', !!await until(() => run("document.getElementById('input').value.trim()==='Words as you speak'")));
      await run('epochVoiceChat.testAudio().commit();true');
      check('STT Standard voice sends completed speech to the local chat fixture', !!await until(() => run("S.messages.some(m=>m.role==='user'&&m.text==='Words as you speak.')")));
      await run('epochVoiceChat.stop();true');
      check('STT voice input used the loopback WebSocket', fake.events.includes('input_audio_buffer.append') && fake.events.includes('input_audio_buffer.commit'));
      for (const ch of ['media:stt-start','media:stt-audio','media:stt-commit','media:stt-stop']) check('STT rejects page sender ' + ch, (await invoke(ch, original, {})).error === 'forbidden');
    }
    check('STT records estimated streaming usage', usage.some(r => r.model === require('../transcription').MODEL && r.est && r.usd > 0));
    check('STT auth and sockets stayed on the local fixture', fake.requests.every(r => r === '/v1/realtime/client_secrets') && fake.connections.length > 0 && fake.connections.every(r => r.host === new URL(fake.base).host && r.path === '/v1/realtime?intent=transcription'));
  } finally {
    if (original && !original.isDestroyed()) {
      if (lane === 'captions') await original.executeJavaScript("document.getElementById('stt-site-video')?.remove();true").catch(() => {});
      original.setAudioMuted(wasMuted);
    }
    if (lane === 'captions') C.closeWindow(owner, { save: false });
    else {
      await owner.shellView.webContents.executeJavaScript('epochVoicePill.stop();EpochAudio.fake();true').catch(() => {});
      await chat.executeJavaScript('dictationCapture?.close();epochVoiceChat.stop();true').catch(() => {});
    }
    settings.set('media', saved); media._setBase(null); media._setDeps(null); await fake.close();
  }
}
