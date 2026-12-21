// Shared settings data for voice and images; no keys, network or platform access.
'use strict';
(function () {
  const VOICES = Object.freeze(['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse']);
  const GEMINI_VOICES = Object.freeze(['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe',
    'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
    'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat']);
  // The first model per provider is its fallback. Never overwrite a saved choice when a key disappears.
  const MODELS = Object.freeze({
    sttModel: ['gpt-transcribe', 'gemini-transcribe-1'],
    ttsModel: ['gpt-realtime-2.1-mini', 'gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'],
    imageModel: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gemini-nano-banana-3', 'gemini-3.1-flash-lite-image']
  });
  const provider = model => model.startsWith('gemini-') ? 'gemini' : 'openai';
  function modelFor(role, saved, available) {
    const models = choices[role], choice = models.includes(saved) ? saved : models[0];
    return available.includes(provider(choice)) ? choice : models.find(m => available.includes(provider(m)));
  }
  const REALTIME_MODELS = Object.freeze(['gpt-realtime-2.1', 'gpt-realtime-2.1-mini', 'gemini-live-1']);
  const LIVE_MODELS = Object.freeze(['gpt-live-1.2', 'gemini-live-duplex-1']);
  const choices = { ...MODELS, realtimeModel: REALTIME_MODELS, liveModel: LIVE_MODELS };
  const engines = ['standard', 'realtime', 'live'], eagerness = ['low', 'medium', 'high'];
  const switches = ['pushToTalk', 'chimeIn', 'standby'];
  const DEFAULTS = Object.freeze({ siteCaptions: false, naturalVoice: true, voice: 'alloy', geminiVoice: 'Kore', speed: 1,
    sttModel: MODELS.sttModel[0], ttsModel: MODELS.ttsModel[0], imageModel: MODELS.imageModel[0],
    captionsLanguage: 'auto', translateTo: '', notesSaveTranscript: true, describeMissingAlt: false,
    voiceEngine: 'standard', realtimeModel: REALTIME_MODELS[0], realtimeVoice: 'marin', realtimeMaxMinutes: 30,
    liveModel: LIVE_MODELS[0], replyEagerness: 'medium', pushToTalk: false, chimeIn: false, standby: false });
  function validate(value, { saved = false } = {}) {
    const bad = () => { throw Error('Choose valid voice and image settings'); };
    if (!value || typeof value !== 'object' || Array.isArray(value)) bad();
    const v = { ...DEFAULTS, ...value }, out = {};
    // Migrate individual saved choices. Keep new writes strict at the IPC boundary.
    if (saved) {
      if (!engines.includes(v.voiceEngine)) v.voiceEngine = DEFAULTS.voiceEngine;
      if (!eagerness.includes(v.replyEagerness)) v.replyEagerness = DEFAULTS.replyEagerness;
      for (const k of switches) if (typeof v[k] !== 'boolean') v[k] = DEFAULTS[k];
      for (const [k, models] of Object.entries(choices)) if (!models.includes(v[k])) v[k] = DEFAULTS[k];
      for (const k of ['voice', 'realtimeVoice']) if (['fable', 'nova', 'onyx'].includes(v[k])) v[k] = DEFAULTS[k];
      if (!GEMINI_VOICES.includes(v.geminiVoice)) v.geminiVoice = DEFAULTS.geminiVoice;
    }
    for (const k of ['siteCaptions', 'naturalVoice', 'notesSaveTranscript', 'describeMissingAlt', ...switches]) { if (typeof v[k] !== 'boolean') bad(); out[k] = v[k]; }
    if (typeof v.voice !== 'string' || !(VOICES.includes(v.voice) || /^system:[^\u0000-\u001f\u007f]{1,180}$/.test(v.voice))) bad();
    out.voice = v.voice;
    if (!GEMINI_VOICES.includes(v.geminiVoice)) bad();
    out.geminiVoice = v.geminiVoice;
    if (typeof v.speed !== 'number' || !Number.isFinite(v.speed) || v.speed < .75 || v.speed > 2) bad();
    out.speed = v.speed;
    for (const [k, models] of Object.entries(choices)) { if (!models.includes(v[k])) bad(); out[k] = v[k]; }
    for (const k of ['captionsLanguage', 'translateTo']) {
      if (typeof v[k] !== 'string' || !(k === 'translateTo' && v[k] === '' || k === 'captionsLanguage' && v[k] === 'auto' || /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(v[k])) || v[k].length > 40) bad();
      out[k] = v[k];
    }
    if (!engines.includes(v.voiceEngine) || !eagerness.includes(v.replyEagerness)
      || !VOICES.includes(v.realtimeVoice) || !Number.isInteger(v.realtimeMaxMinutes) || v.realtimeMaxMinutes < 1 || v.realtimeMaxMinutes > 120) bad();
    for (const k of ['voiceEngine', 'replyEagerness', 'realtimeVoice', 'realtimeMaxMinutes']) out[k] = v[k];
    return out;
  }
  const api = { DEFAULTS, MODELS, REALTIME_MODELS, LIVE_MODELS, VOICES, GEMINI_VOICES, provider, modelFor, validate };
  if (typeof module === 'object') module.exports = api; else window.EpochMediaConfig = api;
})();
