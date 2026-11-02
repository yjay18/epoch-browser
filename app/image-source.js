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
// Only global unicast is eligible. URL canonicalization also catches integer/octal IPv4 spellings.
function publicIP(address) {
  const net = require('node:net'), ip = String(address).replace(/^\[|\]$/g, '');
  if (net.isIP(ip) === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0 || b === 2) || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113);
  }
  if (net.isIP(ip) !== 6 || ip.includes('%')) return false;
  const canonical = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
  const halves = canonical.split('::'), left = halves[0] ? halves[0].split(':') : [], right = halves[1] ? halves[1].split(':') : [];
  const words = (halves.length === 2 ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left).map(x => parseInt(x, 16));
  if (words.slice(0, 5).every(x => x === 0) && words[5] === 0xffff) return publicIP([words[6] >> 8, words[6] & 255, words[7] >> 8, words[7] & 255].join('.'));
  // Reject non-global, documentation, transition/tunnel and benchmark ranges as well as ULA/link-local/multicast.
  return (words[0] & 0xe000) === 0x2000 && !(words[0] === 0x2001 && (words[1] < 0x200 || words[1] === 0xdb8)) && words[0] !== 0x2002 && !(words[0] === 0x3fff && words[1] < 0x1000);
}
async function validateImageURL(session, value) {
  const url = webURL(value); if (!url) throw Error('Choose a public http or https image');
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === 'local' || host.endsWith('.local')) throw Error('Choose a public image');
  if (require('node:net').isIP(host) && !publicIP(host)) throw Error('Choose a public image');
  const result = await session.resolveHost(host);
  if (!result?.endpoints?.length || result.endpoints.some(e => !publicIP(e.address))) throw Error('Choose a public image');
  return url;
}
async function fetchImage(wc, url, signal) {
  if (!wc || wc.isDestroyed() || !webURL(wc.getURL())) throw Error('Open an image on a web page first');
  const documents = require('./page-document'), before = documents.snapshot(wc); require('./safe-browsing').assertPage(wc);
  // All original-image requests require a public destination, including public-page → private-image PNA requests.
  url = await validateImageURL(wc.session, url);
  if (!documents.current(wc, before) || signal?.aborted) throw Error('Page changed · try again');
  // shortcut: Chromium re-resolves after resolveHost, leaving a DNS-rebinding window; upgrade when session transport can pin/attest the connected peer before sending.
  const r = await require('./http').fetchInSession(wc.session, url, { signal, redirect: 'error', cache: 'no-store' });
  const image = await readResponse(r);
  if (!documents.current(wc, before)) throw Error('Page changed · try again');
  require('./safe-browsing').assertPage(wc); return image;
}
const OCR_PROMPT = 'Transcribe the visible text exactly, keep line breaks, output text only.';
function ocrText(result) {
  if (!result?.ok || typeof result.text !== 'string' || result.text.length > 64000 || result.text.includes('\u0000')) throw Error(result?.message || 'Text could not be copied');
  // Preserve whitespace and line breaks: the model has already been asked for text only.
  return result.text.replace(/\r\n?/g, '\n');
}
module.exports = { MAX_IMAGE, sniff, webURL, lensURL, readResponse, publicIP, validateImageURL, fetchImage, OCR_PROMPT, ocrText };
