// Hidden Electron integration only. No live models, capture or sound; settings use the e2e profile.
'use strict';
module.exports = async ({ check, until, tabs, W, loaded, P0, invoke, base }) => {
  const store = require('../settings-store').of(P0), media = require('../media-ai'), saved = store.get('media'), previous = tabs.activeId();
  let tab, web;
  try {
    const presets = require('../providers'), keyed = new Set();
    media._setDeps({ keys: { get: slot => keyed.has(slot) ? 'synthetic-media-key' : null } });
    tab = tabs.openSettings(); await loaded(tab); const wc = W(tab), run = js => wc.executeJavaScript(js, true);
    await run("openSettingsSection('media');true");
    check('Wave 5 Base settings section renders', !!await until(() => run("!document.getElementById('s-media').hidden && !!document.querySelector('#media-voice [data-engine]') && !!window.EpochMediaSettings")));
    check('Wave 5 Base media follows AI and uses labelled image controls', await run("document.getElementById('s-media').dataset.page==='ai' && Number(document.getElementById('s-ai').style.order)+1===Number(document.getElementById('s-media').style.order) && document.querySelector('label[for=imageModel]').textContent.includes('Image model') && document.querySelector('#media-listen .media-controls') && document.getElementById('notesSaveTranscript').getAttribute('role')==='switch'"));
    check('Wave 5 Base settings show Add key without helper copy', !!await until(() => run("!document.getElementById('mediaProvider') && !document.getElementById('mediaSampleCost') && !document.getElementById('mediaAddKey').hidden && document.querySelector('#media-voice [data-engine=realtime]').hidden && document.querySelector('#media-voice [data-engine=live]').hidden")));
    check('Wave 5 Base hides unkeyed model groups and remote voices', await run("document.getElementById('mediaModels').hidden && !document.querySelector('#mediaModels option') && [...document.getElementById('mediaVoice').options].every(o=>o.value.startsWith('system:'))"));
    check('Personality hides without a voice provider', await run("document.getElementById('mediaPersonality').hidden"));
    const refresh = () => run("window.dispatchEvent(new Event('focus'));true");
    const change = (id, value) => run(`(() => { const el = document.getElementById('${id}'); el.value = '${value}'; el.dispatchEvent(new Event('change')); return true; })()`);
    keyed.add(presets.slotOf('openai')); await refresh();
    await until(() => run("document.getElementById('ttsModel').value === 'gpt-realtime-2.1-mini'"));
    await run("document.getElementById('mediaVoice').value='coral';document.getElementById('mediaVoice').dispatchEvent(new Event('change'));true");
    check('Wave 5 Base settings save through IPC', !!await until(() => store.get('media').voice === 'coral'));
    check('Wave 5 Base keyed settings reveal Realtime without helper copy', !!await until(() => run("!document.getElementById('mediaProvider') && document.getElementById('mediaAddKey').hidden && !document.querySelector('#media-voice [data-engine=realtime]').hidden && !document.querySelector('#s-media small')")));
    check('Wave 5 Base offers current models and only Realtime voices', await run(`(() => {
      const ids = id => Array.from(document.getElementById(id).options, o => o.value).filter(v => !v.startsWith('system:')).join(',');
      return ids('sttModel') === 'gpt-transcribe' && ids('ttsModel') === 'gpt-realtime-2.1-mini'
        && ids('imageModel') === 'gpt-image-2.6-flare,gpt-image-2.6-sunburst' && ids('realtimeModel') === 'gpt-realtime-2.1,gpt-realtime-2.1-mini'
        && ids('mediaVoice') === 'marin,cedar,alloy,ash,ballad,coral,echo,sage,shimmer,verse' && ids('realtimeVoice') === ids('mediaVoice');
    })()`));
    check('Personality offers six choices and hides the custom field by default', await run(`
      [...document.querySelectorAll('#personality option')].map(o => o.textContent).join() === 'Default,Warm,Concise,Playful,Coach,Custom'
      && !!document.querySelector('#personality').getClientRects().length && !document.querySelector('#customPersonality').getClientRects().length`));
    await change('personality', 'custom');
    check('Custom shows a bounded style editor', !!await until(() => run(`
      document.querySelector('#customPersonality').maxLength === 600 && !!document.querySelector('#customPersonality').getClientRects().length`)));
    await run("(()=>{const box=document.querySelector('#customPersonality');box.focus();box.value=crypto.randomUUID();box.blur();})()");
    check('Custom saves on blur', !!await until(() => store.get('media.customPersonality').length === 36));
    await run("(()=>{const box=document.querySelector('#customPersonality');box.focus();box.value='sk-'+crypto.randomUUID();box.blur();})()");
    check('A rejected key leaves the saved style intact', !!await until(() => run(`
      document.querySelector('#mediaStatus').textContent.includes('API key') && document.querySelector('#customPersonality').value.length === 36`))
      && store.get('media.customPersonality').length === 36);
    await change('personality', 'coach');
    check('Switching to a preset hides the style editor', !!await until(() => store.get('media.personality') === 'coach' &&
      run("!document.querySelector('#customPersonality').getClientRects().length")));
    keyed.clear(); keyed.add(presets.slotOf('gemini')); await refresh();
    check('Wave 5 Base Gemini alone offers Kore and only Gemini Realtime', !!await until(() => run(`(() => {
      const field = id => document.getElementById(id);
      return field('sttModel').value === 'gemini-transcribe-1' && field('ttsModel').value === 'gemini-3.8-flash-tts'
        && field('imageModel').value === 'gemini-nano-banana-3' && field('mediaVoice').value === 'Kore'
        && [...field('mediaVoice').options].filter(o => !o.value.startsWith('system:')).length === 30
        && [...document.querySelectorAll('#mediaModels option')].every(o=>o.value.startsWith('gemini-'))
        && !document.querySelector('#media-voice [data-engine=realtime]').hidden && !field('mediaModels').hidden
        && field('realtimeModel').value === 'gemini-live-1' && field('realtimeModel').options.length === 1
        && !field('realtimeVoice') && field('geminiVoice')?.options.length === 30 && !document.querySelector('#media-voice [data-engine=live]').hidden
        && document.querySelector('label[for=sttModel]').firstChild.textContent === 'Speech to text';
    })()`)));
    const mode = value => run(`document.querySelector('#media-voice [data-engine="${value}"]').click();true`);
    await mode('live');
    check('Gemini alone offers just duplex in Live and preserves the saved GPT choice', !!await until(() =>
      store.get('media').voiceEngine === 'live' && store.get('media').liveModel === 'gpt-live-1.2' &&
      run(`document.querySelector('#liveModel')?.value === 'gemini-live-duplex-1' &&
        document.querySelectorAll('#liveModel option').length === 1 && document.querySelector('#liveModel option').textContent.endsWith('(beta)') &&
        !!document.querySelector('#chimeIn') && !!document.querySelector('#standby') && !document.querySelector('#pushToTalk,#replyEagerness,#liveVoice,#geminiVoice,#realtimeVoice')`)));
    await mode('standard');
    await until(() => run("!!document.getElementById('realtimeModel')"));
    await change('mediaVoice', 'Puck');
    check('Wave 5 Base fallback voice does not overwrite the saved model or OpenAI voice', !!await until(() => {
      const current = store.get('media');
      return current.geminiVoice === 'Puck' && current.voice === 'coral' && current.ttsModel === 'gpt-realtime-2.1-mini';
    }));
    keyed.add(presets.slotOf('openai')); await refresh();
    check('Wave 5 Base both keyed groups restore the saved reading voice', !!await until(() => run(`[...document.querySelectorAll('#mediaModels select')].every(el => [...el.children].map(g => g.label).join() === 'OpenAI,Google Gemini') && document.getElementById('mediaVoice').value === 'coral'`)));
    await mode('realtime');
    await until(() => run("!!document.querySelector('#realtimeVoice')?.getClientRects().length"));
    await change('realtimeVoice', 'cedar');
    check('Realtime remembers its own OpenAI voice', !!await until(() => store.get('media.realtimeVoice') === 'cedar' && store.get('media.voice') === 'coral'));
    await change('realtimeModel', 'gemini-live-1');
    check('Gemini Realtime saves beside the separate reading choice', !!await until(() => store.get('media').realtimeModel === 'gemini-live-1'));
    await change('ttsModel', 'gemini-3.8-flash-lite-tts');
    check('Wave 5 Base choosing a Gemini model restores its own voice', !!await until(() => run("document.getElementById('mediaVoice').value === 'Puck' && !document.getElementById('mediaVoice').querySelector('[value=coral]')")));
    await change('geminiVoice', 'Aoede');
    check('Gemini Realtime and reading share one voice', !!await until(() => run(`document.querySelector('#mediaVoice').value === 'Aoede'
      && document.querySelector('#geminiVoice')?.value === 'Aoede' && !document.querySelector('#realtimeVoice,#liveVoice')`)));
    const audio = await run(`(async()=>{let calls=0,sound=0;const before=navigator.mediaDevices.getUserMedia;const oldAudio=window.Audio;try{navigator.mediaDevices.getUserMedia=()=>{calls++;throw Error('real microphone');};window.Audio=function(){sound++;throw Error('real sound');};const c=await EpochAudio.openMic({});const fake=c.fake,dots=c.meter.children.length;c.close();await EpochAudio.play(new Uint8Array([1,2])).finished;return {calls,sound,fake,dots};}finally{navigator.mediaDevices.getUserMedia=before;window.Audio=oldAudio;}})()`);
    check('Wave 5 Base test audio never calls getUserMedia or plays sound', audio.calls === 0 && audio.sound === 0 && audio.fake && audio.dots === 5);
    web = tabs.create({ url: base + '/' }); await loaded(web);
    for (const channel of ['media:capabilities', 'media:transcribe', 'media:speak', 'media:see', 'media:generate-image', 'media:edit-image', 'media:arm-mic', 'media:confirm', 'media:stop']) {
      const result = await invoke(channel, W(web), {});
      check('Wave 5 Base rejects web sender ' + channel, result.error === 'forbidden');
    }
    const subframe = { sender: wc, senderFrame: { url: wc.getURL() } };
    check('Wave 5 Base rejects internal subframe', !tabs.isInternalSender(subframe, 'settings'));
  } finally {
    media._setDeps(null); store.set('media', saved);
    for (const id of [web, tab]) if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(previous)) tabs.activate(previous);
  }
};
