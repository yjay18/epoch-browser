// Shared settings data for voice and images; no keys, network or platform access.
'use strict';
(function () {
  const VOICES = Object.freeze(['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse']);
  const MODELS = Object.freeze({ sttModel: ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'whisper-1'], ttsModel: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'], imageModel: ['gpt-image-1.5'] });
  const DEFAULTS = Object.freeze({ siteCaptions: false, naturalVoice: true, voice: 'alloy', speed: 1, sttModel: 'gpt-4o-mini-transcribe', ttsModel: 'gpt-4o-mini-tts', imageModel: 'gpt-image-1.5', captionsLanguage: 'auto', translateTo: '', notesSaveTranscript: true, describeMissingAlt: false, voiceEngine: 'standard', realtimeModel: 'gpt-realtime', realtimeVoice: 'marin', realtimeMaxMinutes: 30 });
  function validate(value) {
    const bad = () => { throw Error('Choose valid voice and image settings'); };
    if (!value || typeof value !== 'object' || Array.isArray(value)) bad();
    const v = { ...DEFAULTS, ...value }, out = {};
    for (const k of ['siteCaptions', 'naturalVoice', 'notesSaveTranscript', 'describeMissingAlt']) { if (typeof v[k] !== 'boolean') bad(); out[k] = v[k]; }
    if (typeof v.voice !== 'string' || !(VOICES.includes(v.voice) || /^system:[^\u0000-\u001f\u007f]{1,180}$/.test(v.voice))) bad();
    out.voice = v.voice;
    if (typeof v.speed !== 'number' || !Number.isFinite(v.speed) || v.speed < .75 || v.speed > 2) bad();
    out.speed = v.speed;
    for (const [k, models] of Object.entries(MODELS)) { if (!models.includes(v[k])) bad(); out[k] = v[k]; }
    for (const k of ['captionsLanguage', 'translateTo']) {
      if (typeof v[k] !== 'string' || !(k === 'translateTo' && v[k] === '' || k === 'captionsLanguage' && v[k] === 'auto' || /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(v[k])) || v[k].length > 40) bad();
      out[k] = v[k];
    }
    if (!['standard', 'realtime'].includes(v.voiceEngine) || !['gpt-realtime', 'gpt-realtime-mini'].includes(v.realtimeModel)
      || !['marin', 'cedar', ...VOICES].includes(v.realtimeVoice) || !Number.isInteger(v.realtimeMaxMinutes) || v.realtimeMaxMinutes < 1 || v.realtimeMaxMinutes > 120) bad();
    for (const k of ['voiceEngine', 'realtimeModel', 'realtimeVoice', 'realtimeMaxMinutes']) out[k] = v[k];
    return out;
  }
  const api = { DEFAULTS, MODELS, VOICES, validate };
  if (typeof module === 'object') module.exports = api; else window.EpochMediaConfig = api;
})();
