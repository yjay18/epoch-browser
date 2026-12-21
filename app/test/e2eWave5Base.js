// Hidden Electron integration only. No live models, capture or sound; settings use the e2e profile.
'use strict';
module.exports = async ({ check, until, tabs, W, loaded, P0, invoke, base }) => {
  const store = require('../settings-store').of(P0), media = require('../media-ai'), saved = store.get('media'), previous = tabs.activeId();
  let tab, web;
  try {
    media._setDeps({ keys: { get: () => null } });
    tab = tabs.openSettings(); await loaded(tab); const wc = W(tab), run = js => wc.executeJavaScript(js, true);
    await run("openSettingsSection('media');true");
    check('Wave 5 Base settings section renders', !!await until(() => run("!document.getElementById('s-media').hidden && document.getElementById('mediaVoice').options.length >= 10 && !!window.EpochMediaSettings")));
    check('Wave 5 Base media follows AI and uses labelled image controls', await run("document.getElementById('s-media').dataset.page==='ai' && Number(document.getElementById('s-ai').style.order)+1===Number(document.getElementById('s-media').style.order) && document.querySelector('label[for=imageModel]').textContent.includes('Image model') && document.querySelector('#media-listen .media-controls') && document.getElementById('notesSaveTranscript').getAttribute('role')==='switch'"));
    check('Wave 5 Base settings show Add key without helper copy', !!await until(() => run("!document.getElementById('mediaProvider') && !document.getElementById('mediaSampleCost') && !document.getElementById('mediaAddKey').hidden && document.querySelector('#media-voice [data-engine=realtime]').hidden")));
    await run("document.getElementById('mediaVoice').value='coral';document.getElementById('mediaVoice').dispatchEvent(new Event('change'));true");
    check('Wave 5 Base settings save through IPC', !!await until(() => store.get('media').voice === 'coral'));
    media._setDeps({ keys: { get: () => 'synthetic-media-key' } });
    await run("window.dispatchEvent(new Event('focus'));true");
    check('Wave 5 Base keyed settings reveal Realtime without helper copy', !!await until(() => run("!document.getElementById('mediaProvider') && document.getElementById('mediaAddKey').hidden && !document.querySelector('#media-voice [data-engine=realtime]').hidden && !document.querySelector('#s-media small')")));
    check('Wave 5 Base offers current models and only Realtime voices', await run(`(() => {
      const ids = id => Array.from(document.getElementById(id).options, o => o.value).filter(v => !v.startsWith('system:')).join(',');
      return ids('sttModel') === 'gpt-transcribe' && ids('ttsModel') === 'gpt-realtime-2.1-mini'
        && ids('imageModel') === 'gpt-image-2.6-flare,gpt-image-2.6-sunburst' && ids('realtimeModel') === 'gpt-realtime-2.1,gpt-realtime-2.1-mini'
        && ids('mediaVoice') === 'marin,cedar,alloy,ash,ballad,coral,echo,sage,shimmer,verse' && ids('realtimeVoice') === ids('mediaVoice');
    })()`));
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
