// Seven hidden, deterministic surfaces. Fake microphones/transports; no provider calls, sound or owner data.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle, shell, owner }) => {
  const plugins = require('../plugins').of(profile), settings = require('../settings-store').of(profile), media = require('../media-ai');
  const saved = settings.get('media'), theme = plugins.data.theme, previous = tabs.activeId(), site = await require('./voice-fixture').create();
  const S = code => shell.executeJavaScript(code, true); let web, chat, player;
  try {
    media._setDeps({ keys: { get: () => 'synthetic-voice-key' } }); settings.set('media', { ...saved, naturalVoice: false, voiceEngine: 'standard' }); plugins.configure({ theme: 'dot-dark' });
    web = tabs.create({ url: site.url }); await loaded(web); await until('Voice pill ready', () => S('!!window.epochVoicePill'));
    await S("epochVoicePill.fixture('listening')"); if (await S("/Release to send|Esc to cancel/.test(document.getElementById('voicePill').textContent)")) throw Error('Voice pill contains helper copy'); await sleep(settle); await shoot(p + 'w5-voice-pill-listening');
    await S("epochVoicePill.fixture('confirm','Close all YouTube tabs')"); await sleep(settle); await shoot(p + 'w5-voice-pill-confirm');
    await S('epochVoicePill.stop();epoch.readAloud.start()');
    await until('Read aloud player ready', () => owner.readAloudView && !owner.readAloudView.webContents.isLoading()); player = owner.readAloudView.webContents;
    await until('Read aloud controls ready', () => player.executeJavaScript("!!document.querySelector('#readPlay svg')"));
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode }); await require('../looks').apply(player, profile, 'shell');
      await tabs.wcOf(web).executeJavaScript(`document.body.style.background=${JSON.stringify(mode === 'dark' ? '#151517' : '#f7f6f2')};document.body.style.color=${JSON.stringify(mode === 'dark' ? '#ddd' : '#242426')};true`);
      await fit(player, owner.readAloudView.getBounds()); await sleep(settle); await shoot(p + 'w5-voice-reader-' + mode, [owner.readAloudView]); await unfit(player);
    }
    await S('epoch.readAloud.stop()'); player = null; plugins.configure({ theme: 'dot-dark' });
    chat = tabs.openChat(); await loaded(chat); const cwc = tabs.wcOf(chat), C = code => cwc.executeJavaScript(code, true);
    await until('Voice chat host ready', () => C('!!window.epochVoiceChat')); await C('epochVoiceChat.ready');
    await C("epochVoiceChat.fixtureState('speaking')"); const standardGeo = await C('(' + require('./voice-geometry') + ')()'); if (!standardGeo.inside || !standardGeo.phase || !standardGeo.oneRow) throw Error('Standard voice footer is outside the shot'); await sleep(settle); await shoot(p + 'w5-voice-standard-speaking');
    await C(`epochVoiceChat.fixture([{type:'conversation.item.input_audio_transcription.completed',item_id:'shot-owner',transcript:'Tell me about the western coast.'},{type:'response.output_audio_transcript.done',item_id:'shot-epoch',transcript:'Old lighthouses line the coast. Their lights guide the boats home.'},{type:'response.done',response:{id:'shot-response',usage:{input_tokens:1000,output_tokens:3000,input_token_details:{audio_tokens:1000,text_tokens:0},output_token_details:{audio_tokens:3000,text_tokens:0}}}},{type:'output_audio_buffer.started'}])`);
    const realtimeGeo = await C('(' + require('./voice-geometry') + ')()'); if (!realtimeGeo.inside || !realtimeGeo.phase || !realtimeGeo.cost || !realtimeGeo.oneRow) throw Error('Realtime footer/cost is outside the shot');
    await sleep(settle); await shoot(p + 'w5-voice-realtime-speaking');
    await C("document.getElementById('voiceEngineButton').click();true"); await sleep(settle); const menuGeo = await C('(' + require('./voice-geometry') + ')()'); if (!menuGeo.inside || !menuGeo.menuAnchored) throw Error('Voice engine menu is outside the shot'); if (await C("!!document.querySelector('#voiceEngineMenu small')")) throw Error('Voice engine menu contains helper copy'); await shoot(p + 'w5-voice-engine-menu');
    await C("document.getElementById('voiceEngineButton').click();epochVoiceChat.stop();true");
  } finally {
    if (player && !player.isDestroyed()) await unfit(player);
    if (chat && tabs.has(chat)) await tabs.wcOf(chat).executeJavaScript('epochVoiceChat?.stop();true').catch(() => {});
    await S('epochVoicePill?.stop();epoch.readAloud.stop()').catch(() => {});
    media._setDeps(null); settings.set('media', saved); plugins.configure({ theme });
    for (const id of [chat, web]) if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous); await site.close();
  }
};
