// Gemini Interactions media payloads and list prices. Only media-ai owns credentials, requests and reservations.
'use strict';
// USD per million tokens, including the January 2027 speech rates.
const rates = {
  'gemini-3.8-flash-tts': { input: 1, output: 18 },
  'gemini-3.8-flash-lite-tts': { input: 1, output: 12 },
  'gemini-transcribe-1': { input: 1.25, output: 7.5 }
};
const valid = n => Number.isSafeInteger(n) && n >= 0 && n <= 1e7;
function cost(model, usage) {
  const rate = rates[model], input = usage?.total_input_tokens, output = usage?.total_output_tokens;
  if (!rate || !valid(input) || !valid(output) || !input && !output) return null;
  return { usd: (input * rate.input + output * rate.output) / 1e6, inTokens: input, outTokens: output, est: false };
}

function output(response, type) {
  if (response.status !== 'completed' || response.errors?.length || !Array.isArray(response.steps)) throw Error();
  const parts = response.steps.filter(s => s?.type === 'model_output' && Array.isArray(s.content))
    .flatMap(s => s.content).filter(p => p?.type === type);
  if (!parts.length) throw Error();
  return parts;
}
function speech(model, text, voice, maxBytes) {
  const seconds = Math.max(50, text.length) * 60 / 1000;
  return {
    estimate: (Math.ceil(text.length / 4) + Math.ceil(seconds * 25) * rates[model].output) / 1e6,
    body: { input: [{ type: 'user_input', content: [{ type: 'text', text }] }],
      response_format: { type: 'audio', mime_type: 'audio/wav' }, generation_config: { speech_config: [{ voice }] } },
    read(response) {
      const [part] = output(response, 'audio');
      if (part.mime_type !== 'audio/wav' || typeof part.data !== 'string' || part.data.length > Math.ceil(maxBytes / 3) * 4
        || !/^[a-zA-Z0-9+/]+={0,2}$/.test(part.data)) throw Error();
      const audio = Buffer.from(part.data, 'base64');
      if (audio.length <= 44 || audio.length > maxBytes || audio.toString('ascii', 0, 4) !== 'RIFF'
        || audio.toString('ascii', 8, 16) !== 'WAVEfmt ' || audio.readUInt16LE(20) !== 1 || audio.readUInt16LE(22) !== 1
        || audio.readUInt32LE(24) !== 24000 || audio.readUInt16LE(34) !== 16) throw Error();
      return { audio, mime: 'audio/wav' };
    }
  };
}

const audioTypes = new Set(['wav', 'mp3', 'mpeg', 'ogg', 'webm', 'flac', 'aac', 'm4a', 'opus'].map(name => 'audio/' + name));
const aliases = { 'audio/x-wav': 'audio/wav', 'audio/mp4': 'audio/m4a', 'audio/x-m4a': 'audio/m4a' };
function transcription(audio, mime, language, seconds) {
  const mime_type = aliases[mime] || mime;
  if (!audioTypes.has(mime_type)) return null;
  const transcription_config = language ? { language_codes: [language] } : {};
  return {
    estimate: seconds / 60 * .0032,
    body: { input: [{ type: 'audio', mime_type, data: audio.toString('base64') }], generation_config: { transcription_config } },
    read(response) {
      const parts = output(response, 'text');
      if (parts.some(p => typeof p.text !== 'string')) throw Error();
      const text = parts.map(p => p.text).join('');
      if (text.length > 200000) throw Error();
      const word = parts.flatMap(p => Array.isArray(p.annotations) ? p.annotations : []).find(a => a?.type === 'word_info' && a.language_code);
      const code = word?.language_code;
      return { text, durationSec: seconds, ...(typeof code === 'string' && /^[a-z]{2,3}$/.test(code) ? { language: code } : {}) };
    }
  };
}
module.exports = { cost, speech, transcription };
