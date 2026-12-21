// Shared settings data for voice and images; no keys, network or platform access.
'use strict';
(function () {
  const VOICES = Object.freeze(['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse']);
  const MODELS = Object.freeze({ sttModel: ['gpt-transcribe'], ttsModel: ['gpt-realtime-2.1-mini'], imageModel: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] });
  const REALTIME_MODELS = Object.freeze(['gpt-realtime-2.1', 'gpt-realtime-2.1-mini']);
  const choices = { ...MODELS, realtimeModel: REALTIME_MODELS };
  const DEFAULTS = Object.freeze({ siteCaptions: false, naturalVoice: true, voice: 'alloy', speed: 1,
    sttModel: MODELS.sttModel[0], ttsModel: MODELS.ttsModel[0], imageModel: MODELS.imageModel[0],
    captionsLanguage: 'auto', translateTo: '', notesSaveTranscript: true, describeMissingAlt: false,
    voiceEngine: 'standard', realtimeModel: REALTIME_MODELS[0], realtimeVoice: 'marin', realtimeMaxMinutes: 30 });
  function validate(value, { saved = false } = {}) {
    const bad = () => { throw Error('Choose valid voice and image settings'); };
    if (!value || typeof value !== 'object' || Array.isArray(value)) bad();
    const v = { ...DEFAULTS, ...value }, out = {};
    // Migrate individual saved choices. Keep new writes strict at the IPC boundary.
    if (saved) {
      for (const [k, models] of Object.entries(choices)) if (!models.includes(v[k])) v[k] = DEFAULTS[k];
      for (const k of ['voice', 'realtimeVoice']) if (['fable', 'nova', 'onyx'].includes(v[k])) v[k] = DEFAULTS[k];
    }
    for (const k of ['siteCaptions', 'naturalVoice', 'notesSaveTranscript', 'describeMissingAlt']) { if (typeof v[k] !== 'boolean') bad(); out[k] = v[k]; }
    if (typeof v.voice !== 'string' || !(VOICES.includes(v.voice) || /^system:[^\u0000-\u001f\u007f]{1,180}$/.test(v.voice))) bad();
    out.voice = v.voice;
    if (typeof v.speed !== 'number' || !Number.isFinite(v.speed) || v.speed < .75 || v.speed > 2) bad();
    out.speed = v.speed;
    for (const [k, models] of Object.entries(choices)) { if (!models.includes(v[k])) bad(); out[k] = v[k]; }
    for (const k of ['captionsLanguage', 'translateTo']) {
      if (typeof v[k] !== 'string' || !(k === 'translateTo' && v[k] === '' || k === 'captionsLanguage' && v[k] === 'auto' || /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(v[k])) || v[k].length > 40) bad();
      out[k] = v[k];
    }
    if (!['standard', 'realtime'].includes(v.voiceEngine)
      || !VOICES.includes(v.realtimeVoice) || !Number.isInteger(v.realtimeMaxMinutes) || v.realtimeMaxMinutes < 1 || v.realtimeMaxMinutes > 120) bad();
    for (const k of ['voiceEngine', 'realtimeVoice', 'realtimeMaxMinutes']) out[k] = v[k];
    return out;
  }
  const api = { DEFAULTS, MODELS, REALTIME_MODELS, VOICES, validate };
  if (typeof module === 'object') module.exports = api; else window.EpochMediaConfig = api;
})();
