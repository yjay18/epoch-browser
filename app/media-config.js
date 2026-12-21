// Shared settings data for voice and images; no keys, network or platform access.
'use strict';
(function () {
  const VOICES = Object.freeze(['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse']);
  // GPT-Live publishes Marin as its default separately from the language and regional influence table.
  const LIVE_VOICE_INFO = Object.freeze({
    marin: ['Marin', 'Default'],
    yomna: ['Yomna', 'Arabic', 'Egyptian'], nader: ['Nader', 'Arabic', 'Egyptian'],
    pearl: ['Pearl', 'English', 'Australian'], quartz: ['Quartz', 'English', 'Australian'], ripple: ['Ripple', 'English', 'Australian'],
    halo: ['Halo', 'English', 'British'], vesper: ['Vesper', 'English', 'British'], aabha: ['Aabha', 'English', 'Indian'],
    willow: ['Willow', 'English', 'Irish'], stone: ['Stone', 'English', 'Irish'],
    gleam: ['Gleam', 'English', 'North American'], meridian: ['Meridian', 'English', 'North American'],
    bossa: ['Bossa', 'Portuguese', 'Brazilian'], tempo: ['Tempo', 'Portuguese', 'Brazilian'],
    beacon: ['Beacon', 'English', 'Filipino'], delta: ['Delta', 'English', 'Southern U.S.'], cinder: ['Cinder', 'English', 'Southern U.S.'],
    calandria: ['Calandria', 'Spanish', 'Argentine'], compas: ['Compás', 'Spanish', 'Argentine'], hornero: ['Hornero', 'Spanish', 'Argentine'],
    luciernaga: ['Luciérnaga', 'Spanish', 'Mexican'], destello: ['Destello', 'Spanish', 'Mexican'],
    senda: ['Senda', 'Spanish', 'Spain'], lino: ['Lino', 'Spanish', 'Spain'],
    nuri: ['Nuri', 'German'], juni: ['Juni', 'German'], flitz: ['Flitz', 'German'],
    brise: ['Brise', 'French'], sillage: ['Sillage', 'French'], nira: ['Nira', 'Hindi'],
    harema: ['Harema', 'Japanese'], shida: ['Shida', 'Japanese'], noeul: ['Noeul', 'Korean'], sandeul: ['Sandeul', 'Korean'],
    bailin: ['Bailin', 'Mandarin Chinese'], tanyang: ['Tanyang', 'Mandarin Chinese'], yaz: ['Yaz', 'Turkish'], orkun: ['Orkun', 'Turkish']
  });
  const LIVE_VOICES = Object.freeze(Object.keys(LIVE_VOICE_INFO));
  const PERSONALITIES = Object.freeze(['default', 'warm', 'concise', 'playful', 'coach', 'custom']);
  const STYLE_LIMIT = 600;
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
    liveModel: LIVE_MODELS[0], liveVoice: 'marin', replyEagerness: 'medium', pushToTalk: false, chimeIn: false, standby: false,
    personality: 'default', customPersonality: '' });
  const voiceChoices = { voice: VOICES, realtimeVoice: VOICES, liveVoice: LIVE_VOICES, geminiVoice: GEMINI_VOICES };
  // Only Settings and main need the owner's description.
  function playbackSettings({ customPersonality, ...rest }) { return rest; }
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
    }
    for (const [k, names] of Object.entries(voiceChoices)) {
      const local = k === 'voice' && typeof v[k] === 'string' && /^system:[^\u0000-\u001f\u007f]{1,180}$/.test(v[k]);
      if (!local && !names.includes(v[k])) {
        if (!saved) bad();
        v[k] = DEFAULTS[k];
      }
      out[k] = v[k];
    }
    if (!saved && !PERSONALITIES.includes(v.personality)) bad();
    out.personality = PERSONALITIES.includes(v.personality) ? v.personality : DEFAULTS.personality;
    const raw = v.customPersonality;
    if (typeof raw !== 'string' || raw.length > STYLE_LIMIT) {
      if (!saved) bad();
      out.customPersonality = '';
    } else {
      const stripped = raw.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, '');
      const clean = raw.replace(/[\t\r\n\u2028\u2029]+/g, ' ').replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim();
      const secret = require('./media-text');
      if (saved) out.customPersonality = [raw, stripped, clean].some(secret.has) ? '' : clean;
      else { secret.reject(raw, stripped, clean); out.customPersonality = clean; }
    }
    for (const k of ['siteCaptions', 'naturalVoice', 'notesSaveTranscript', 'describeMissingAlt', ...switches]) { if (typeof v[k] !== 'boolean') bad(); out[k] = v[k]; }
    if (typeof v.speed !== 'number' || !Number.isFinite(v.speed) || v.speed < .75 || v.speed > 2) bad();
    out.speed = v.speed;
    for (const [k, models] of Object.entries(choices)) { if (!models.includes(v[k])) bad(); out[k] = v[k]; }
    for (const k of ['captionsLanguage', 'translateTo']) {
      if (typeof v[k] !== 'string' || !(k === 'translateTo' && v[k] === '' || k === 'captionsLanguage' && v[k] === 'auto' || /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(v[k])) || v[k].length > 40) bad();
      out[k] = v[k];
    }
    if (!engines.includes(v.voiceEngine) || !eagerness.includes(v.replyEagerness)
      || !Number.isInteger(v.realtimeMaxMinutes) || v.realtimeMaxMinutes < 1 || v.realtimeMaxMinutes > 120) bad();
    for (const k of ['voiceEngine', 'replyEagerness', 'realtimeMaxMinutes']) out[k] = v[k];
    return out;
  }
  const api = { DEFAULTS, MODELS, REALTIME_MODELS, LIVE_MODELS, VOICES, GEMINI_VOICES, LIVE_VOICES, LIVE_VOICE_INFO,
    PERSONALITIES, STYLE_LIMIT, provider, modelFor };
  if (typeof module === 'object') module.exports = { ...api, validate, playbackSettings }; else window.EpochMediaConfig = api;
})();
