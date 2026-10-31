// Image fetches use the chosen tab's Chromium session through http.js/globalThis.fetch. Never execute SVG.
'use strict';
const MAX_IMAGE = 20 * 1024 * 1024;
function sniff(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_IMAGE) throw Error('Images must be 20 MB or less');
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw Error('Choose a PNG, JPEG or WebP image');
}
function webURL(value) {
  try { const u = new URL(value); return typeof value === 'string' && value.length <= 8192 && ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : null; } catch { return null; }
}
function lensURL(value) { const url = webURL(value); return url ? 'https://lens.google.com/uploadbyurl?url=' + encodeURIComponent(url) : null; }
async function readResponse(response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_IMAGE) { await response.body?.cancel(); throw Error('Image unavailable or over 20 MB'); }
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try {
    for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_IMAGE) throw Error('Images must be 20 MB or less'); chunks.push(Buffer.from(value)); }
    const bytes = Buffer.concat(chunks), mime = sniff(bytes), declared = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (declared && ![mime, 'application/octet-stream'].includes(declared)) throw Error('Image type does not match its bytes');
    return { bytes, mime };
  } catch (e) { await reader.cancel().catch(() => {}); throw e; }
  finally { reader.releaseLock(); }
}
function imageURL(value, page) {
  if (webURL(value)) return true;
  if (typeof value !== 'string') return false;
  if (value.length <= Math.ceil(MAX_IMAGE / 3) * 4 + 64 && /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(value)) return true;
  try { const u = new URL(value); return value.length <= 8192 && u.protocol === 'blob:' && u.origin === new URL(page).origin; } catch { return false; }
}
async function fetchImage(wc, url, signal) {
  if (!wc || wc.isDestroyed() || !webURL(wc.getURL()) || !imageURL(url, wc.getURL())) throw Error('Open an image on a web page first');
  const before = wc.getURL(); require('./safe-browsing').assertPage(wc);
  if (url.startsWith('data:')) { const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'); return { bytes, mime: sniff(bytes) }; }
  const r = await require('./http').fetchInSession(wc.session, url, { signal, redirect: 'error', cache: 'no-store' });
  const image = await readResponse(r);
  if (wc.isDestroyed() || wc.getURL() !== before) throw Error('Page changed · try again');
  require('./safe-browsing').assertPage(wc); return image;
}
const OCR_PROMPT = 'Transcribe the visible text exactly, keep line breaks, output text only.';
function ocrText(result) {
  if (!result?.ok || typeof result.text !== 'string' || result.text.length > 64000 || result.text.includes('\u0000')) throw Error(result?.message || 'Text could not be copied');
  // Preserve whitespace and line breaks: the model has already been asked for text only.
  return result.text.replace(/\r\n?/g, '\n');
}
module.exports = { imageURL, MAX_IMAGE, sniff, webURL, lensURL, readResponse, fetchImage, OCR_PROMPT, ocrText };
