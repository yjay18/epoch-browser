// Gemini Interactions media payloads and list prices. Only media-ai owns credentials, requests and reservations.
'use strict';
// USD per million tokens, including the January 2027 speech rates.
const rates = {
  'gemini-3.8-flash-tts': { input: 1, output: 18 },
  'gemini-3.8-flash-lite-tts': { input: 1, output: 12 },
  'gemini-transcribe-1': { input: 1.25, output: 7.5 },
  'gemini-nano-banana-3': { input: 1.5, output: 30, text: 7.5 },
  'gemini-3.1-flash-lite-image': { input: .25, output: 30, text: 1.5 }
};
const valid = n => Number.isSafeInteger(n) && n >= 0 && n <= 1e7;
function cost(model, usage) {
  const rate = rates[model], input = usage?.total_input_tokens, output = usage?.total_output_tokens;
  if (!rate || !valid(input) || !valid(output) || !input && !output) return null;
  const thoughts = usage.total_thought_tokens ?? 0;
  if (!valid(thoughts)) return null;
  let text = 0;
  const parts = usage.output_tokens_by_modality ?? usage.total_output_tokens_by_modality;
  if (rate.text && parts !== undefined) {
    if (!Array.isArray(parts) || parts.some(p => !valid(p?.tokens) || typeof p.modality !== 'string')) return null;
    let images = 0;
    for (const p of parts) {
      if (p.modality.toLowerCase() === 'image') images += p.tokens;
      else if (p.modality.toLowerCase() === 'text') text += p.tokens;
      else if (p.tokens) return null;
    }
    if (images + text !== output) return null;
  }
  const usd = (input * rate.input + (output - text) * rate.output + (text + thoughts) * (rate.text ?? rate.output)) / 1e6;
  return { usd, inTokens: input, outTokens: output + thoughts, est: false };
}

function output(response, type) {
  if (response.status !== 'completed' || response.errors?.length || !Array.isArray(response.steps)) throw Error();
  const parts = response.steps.filter(s => s?.type === 'model_output' && Array.isArray(s.content))
    .flatMap(s => s.content).filter(p => p?.type === type);
  if (!parts.length) throw Error();
  return parts;
}
function speech(model, text, voice, maxBytes, hint) {
  const seconds = Math.max(50, text.length) * 60 / 1000;
  const item = { type: 'text', text };
  if (hint) item.annotations = [{ type: 'speech_metadata', style: hint }];
  return {
    estimate: (Math.ceil(text.length / 4) * rates[model].input + Math.ceil(seconds * 25) * rates[model].output) / 1e6,
    body: { input: [{ type: 'user_input', content: [item] }],
      response_format: { type: 'audio', mime_type: 'audio/wav' }, generation_config: { speech_config: [{ voice }] } },
    read(response) {
      const [part] = output(response, 'audio');
      // The WAV header below is the real check; the docs do not pin the content block's mime_type.
      if (part.mime_type !== undefined && !/^audio\/(?:x-)?wav\b/i.test(part.mime_type) || typeof part.data !== 'string' || part.data.length > Math.ceil(maxBytes / 3) * 4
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
const editModel = 'gemini-nano-banana-3';
const ratios = { '1024x1024': '1:1', '1536x1024': '3:2', '1024x1536': '2:3' };
// 1K output, the same prompt and edit input allowances as OpenAI, plus a thinking allowance.
function imageEstimate(model, edit = false) {
  const rate = rates[model];
  return (1120 * rate.output + (edit ? 5096 : 1000) * rate.input + 512 * rate.text) / 1e6;
}
function editParts(opts, mime) {
  const { nativeImage } = require('electron');
  if (require('./image-source').sniff(opts.image) !== mime) return null;
  const { width, height } = nativeImage.createFromBuffer(opts.image).getSize();
  if (Math.min(width, height) < 512 || Math.max(width, height) > 8 * Math.min(width, height)) return null;
  require('./image-tools').dimensions(width, height);
  const base = { type: 'image', mime_type: mime, data: opts.image.toString('base64') };
  const input = [base];
  if (opts.mask) {
    const mask = nativeImage.createFromBuffer(opts.mask), size = mask.getSize();
    if (size.width !== width || size.height !== height) return null;
    // Electron bitmaps are BGRA. Only fully transparent source pixels authorise a change.
    const pixels = mask.toBitmap();
    if (pixels.length !== width * height * 4) return null;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = pixels[i + 1] = pixels[i + 2] = pixels[i + 3] === 0 ? 255 : 0;
      pixels[i + 3] = 255;
    }
    const png = nativeImage.createFromBitmap(pixels, { width, height }).toPNG();
    if (!png.length) return null;
    base.annotations = [{ type: 'image_metadata', reference_type: 'base_image' }];
    input.push({ type: 'image', mime_type: 'image/png', data: png.toString('base64'),
      annotations: [{ type: 'image_metadata', reference_type: 'mask' }] });
  }
  input.push({ type: 'text', text: opts.prompt });
  return input;
}
function image(model, opts, decode, mime) {
  const response_format = { type: 'image', aspect_ratio: ratios[opts.size || '1024x1024'], image_size: '1K', mime_type: 'image/png' };
  if (opts.background === 'transparent') {
    if (model !== editModel) return null;
    response_format.background = 'transparent';
  }
  const input = mime ? editParts(opts, mime) : opts.prompt;
  if (!input) return null;
  return {
    estimate: imageEstimate(model, !!mime), body: { input, response_format },
    read(response) {
      const [part] = output(response, 'image');
      if (part.mime_type !== 'image/png') throw Error();
      return { png: decode(part.data) };
    }
  };
}
module.exports = { cost, speech, transcription, image, editModel, imageEstimate };
