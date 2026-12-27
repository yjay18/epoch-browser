// Hide AI-marked content (§431): built-in and user AI sites on search results, HTTP-cache-only image tags and verified platform labels.
'use strict';
const fs = require('node:fs');
const zlib = require('node:zlib');
const P = require('./paths');
const { siteOf } = require('./agent');
const settings = require('./settings-store');
const profiles = require('./profiles');
const blocker = require('./blocker');

const MAX_IMAGE_BYTES = 512 * 1024;
const CACHE_LIMIT = 2000;
const RATE_WINDOW_MS = 10000;
const RATE_MAX = 60;
const MAX_CONCURRENT = 6;
const REQ_TIMEOUT_MS = 3000;
const MAX_INFLATE = 1024 * 1024;

// Verified public-page platform label rules.
const PLATFORM_RULES = Object.freeze([
  // Verified 2026-12-18 on https://www.youtube.com/watch?v=Qqc0pav5wEI
  // answer/15447836 is YouTube's altered/synthetic disclosure (distinct from auto-dubbing answer/15569972)
  {
    host: 'youtube.com',
    item: 'ytd-watch-flexy',
    target: '#movie_player',
    action: 'blur',
    mark: 'how-this-was-made-section-view-model a[href*="support.google.com/youtube/answer/15447836"]'
  },
  // Verified 2026-12-18 on https://www.youtube.com/shorts/3wHHSYxka74
  {
    host: 'youtube.com',
    item: 'ytd-shorts',
    target: '#shorts-player',
    action: 'blur',
    mark: 'how-this-was-made-section-view-model a[href*="support.google.com/youtube/answer/15447836"]'
  },
  // Verified 2026-12-18 on https://www.pixiv.net/en/tags/AI
  {
    host: 'pixiv.net',
    item: 'li',
    require: 'a[href*="/artworks/"], a[href*="/novel/"]',
    mark: 'a[href*="pixiv.help/hc/articles/11866167926809"]'
  },
  // Verified 2026-12-18 on https://www.pixiv.net/en/artworks/153289822
  {
    host: 'pixiv.net',
    item: 'main section',
    target: 'figure',
    action: 'blur',
    mark: 'figcaption a[href*="pixiv.help/hc/articles/11866167926809"]'
  }
]);

const web = url => /^https?:\/\//i.test(String(url || ''));
let builtInCache = null;
let isTestMode = false;
let testHosts = { search: null, platforms: null };

/** Parse the bundled AI-sites list (`!` comments and blanks ignored; leading `.` stripped). @returns {string[]} */
function parseAiSites(text) {
  const out = [];
  const seen = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const s = raw.trim().toLowerCase().replace(/^\.+/, '');
    if (!s || s[0] === '!' || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function builtInSites() {
  if (!builtInCache) {
    try { builtInCache = Object.freeze(parseAiSites(fs.readFileSync(P.AI_SITES_FILE, 'utf8'))); }
    catch { builtInCache = Object.freeze([]); }
  }
  return builtInCache;
}

function hostOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase().replace(/\.$/, '') : '';
  } catch { return ''; }
}

/** Search engine identifier for Google, Bing, and DuckDuckGo hosts (plus test overrides). */
function searchEngineOf(url) {
  const host = hostOf(url);
  if (!host) return null;
  if (testHosts.search && Object.hasOwn(testHosts.search, host)) return testHosts.search[host];
  if (/^(?:www\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/.test(host)) return 'google';
  if (/^(?:www\.)?bing\.com$/.test(host)) return 'bing';
  if (/^(?:(?:www|noai|html|lite)\.)?duckduckgo\.com$/.test(host)) return 'ddg';
  return null;
}

/** Platform label rules matching `url`'s host (plus test overrides). */
function platformsFor(url) {
  const rawHost = hostOf(url);
  if (!rawHost) return [];
  const host = (testHosts.platforms && Object.hasOwn(testHosts.platforms, rawHost)) ? testHosts.platforms[rawHost] : rawHost;
  return PLATFORM_RULES.filter(r => host === r.host || host.endsWith('.' + r.host));
}

/** Decode Google/Bing/DDG redirect wrappers so "Mark site as AI" records the real destination site. */
function unwrapUrl(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return String(rawUrl || ''); }
  if (!/^https?:$/.test(u.protocol)) return String(rawUrl || '');
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  const httpTarget = s => { try { const t = new URL(s); return /^https?:$/.test(t.protocol) ? t.href : null; } catch { return null; } };
  if (/^(?:www\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/.test(h) || testHosts.search?.[h] === 'google') {
    if (u.pathname === '/url') return httpTarget(u.searchParams.get('q') || u.searchParams.get('url')) || u.href;
    if (u.pathname === '/imgres') return httpTarget(u.searchParams.get('imgrefurl') || u.searchParams.get('imgurl')) || u.href;
  }
  if (/^(?:www\.)?bing\.com$/.test(h) || testHosts.search?.[h] === 'bing') {
    if (u.pathname.startsWith('/ck/a')) {
      const val = u.searchParams.get('u');
      if (val && val.startsWith('a1') && val.length > 2) {
        try {
          const b64 = val.slice(2).replace(/-/g, '+').replace(/_/g, '/');
          const decoded = Buffer.from(b64, 'base64').toString('utf8');
          const t = httpTarget(decoded);
          if (t) return t;
        } catch {}
      }
    }
    if (u.pathname.startsWith('/images/')) {
      const t = httpTarget(u.searchParams.get('mediaurl') || u.searchParams.get('imgurl'));
      if (t) return t;
    }
  }
  if (/^(?:(?:www|noai|html|lite)\.)?duckduckgo\.com$/.test(h) || testHosts.search?.[h] === 'ddg') {
    if (u.pathname === '/l/' || u.pathname === '/l') return httpTarget(u.searchParams.get('uddg')) || u.href;
  }
  return u.href;
}

/**
 * Per-frame policy returned inside `epoch:page-policy` (main's own facts only).
 * Returns null when off, blocking disabled, excepted, ghost-owned or on a challenge document.
 * Site lists are included only on search engine hosts.
 */
function forFrame(wc, frame) {
  try {
    if (!wc || !frame || wc.isDestroyed()) return null;
    if (require('./ghost').ownerOf(wc) || require('./cloudflare').forFrame(wc, frame)) return null;
    const url = String(frame.url || ''), top = String((frame.top || frame).url || '');
    if (!web(url) || !web(top)) return null;
    const P = profiles.ofWebContents(wc);
    const cfg = P ? settings.of(P).get('blocker') : settings.get('blocker');
    if (!cfg || !cfg.enabled || !cfg.aiMarked) return null;
    if (!blocker.blockingFor(P, top, wc)) return null;
    const search = searchEngineOf(url);
    return {
      search,
      builtIn: search ? builtInSites() : null,
      userSites: search ? (Array.isArray(cfg.aiSites) ? cfg.aiSites : []) : null,
      platforms: platformsFor(url),
      images: true
    };
  } catch { return null; }
}

// ---- image file AI metadata inspection ----
function isImageMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return false;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true; // PNG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return true; // WebP
  const sig4 = buf.subarray(0, 4).toString('ascii');
  if (sig4 === 'GIF8' || sig4 === 'II*\0' || sig4 === 'MM\0*') return true; // GIF / TIFF
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return true; // AVIF / HEIF
  if ((buf[0] === 0xff && buf[1] === 0x0a) || (buf.length >= 12 && buf.subarray(0, 12).equals(Buffer.from([0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a])))) return true; // JPEG XL
  return false;
}

/** One picture's compressed text shares one allowance, so thousands of small chunks cannot each unpack to a megabyte. */
function inflater() {
  let room = MAX_INFLATE;
  return data => {
    if (room <= 0) return null;
    try { const raw = zlib.inflateSync(data, { maxOutputLength: room }); room -= raw.length; return raw; }
    catch (e) { if (e.code === 'ERR_BUFFER_TOO_LARGE') room = 0; return null; }
  };
}

/** Parse PNG tEXt, zTXt and iTXt chunks cleanly, stopping safely on 512 KB truncation. */
function parsePngTextChunks(buf) {
  const out = [], inflateChunk = inflater();
  if (buf.length < 8 || !buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return out;
  let pos = 8;
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const dataStart = pos + 8;
    const availEnd = Math.min(buf.length, dataStart + len);
    const payload = buf.subarray(dataStart, availEnd);
    if (type === 'tEXt') {
      const nul = payload.indexOf(0);
      if (nul > 0) out.push({ key: payload.subarray(0, nul).toString('latin1'), text: payload.subarray(nul + 1).toString('latin1') });
    } else if (type === 'zTXt' && availEnd === dataStart + len) {
      const nul = payload.indexOf(0);
      if (nul > 0 && nul + 2 <= payload.length && payload[nul + 1] === 0) {
        const raw = inflateChunk(payload.subarray(nul + 2));
        if (raw) out.push({ key: payload.subarray(0, nul).toString('latin1'), text: raw.toString('latin1') });
      }
    } else if (type === 'iTXt') {
      const nul = payload.indexOf(0);
      if (nul > 0 && nul + 3 <= payload.length) {
        const key = payload.subarray(0, nul).toString('latin1');
        const compFlag = payload[nul + 1], compMethod = payload[nul + 2];
        const langEnd = payload.indexOf(0, nul + 3);
        const transEnd = langEnd >= 0 ? payload.indexOf(0, langEnd + 1) : -1;
        if (transEnd >= 0) {
          const rest = payload.subarray(transEnd + 1);
          if (compFlag === 1) {
            if (compMethod === 0 && availEnd === dataStart + len) {
              const raw = inflateChunk(rest);
              if (raw) out.push({ key, text: raw.toString('utf8') });
            }
          } else {
            out.push({ key, text: rest.toString('utf8') });
          }
        }
      }
    } else if (type === 'IEND') {
      break;
    }
    if (dataStart + len + 4 > buf.length) break;
    pos = dataStart + len + 4;
  }
  return out;
}

/** Read EXIF tag 0x0131 (Software) from a TIFF header buffer, if present. */
function readExifSoftware(tiff) {
  if (tiff.length < 8) return '';
  const endian = tiff.subarray(0, 2).toString('ascii');
  if (endian !== 'II' && endian !== 'MM') return '';
  const le = endian === 'II';
  const u16 = off => (off + 2 <= tiff.length ? (le ? tiff.readUInt16LE(off) : tiff.readUInt16BE(off)) : 0);
  const u32 = off => (off + 4 <= tiff.length ? (le ? tiff.readUInt32LE(off) : tiff.readUInt32BE(off)) : 0);
  if (u16(2) !== 42) return '';
  const ifd = u32(4);
  if (ifd < 8 || ifd + 2 > tiff.length) return '';
  const count = Math.min(u16(ifd), 256);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > tiff.length) break;
    if (u16(e) !== 0x0131 || u16(e + 2) !== 2) continue;
    const len = u32(e + 4);
    if (!len || len > 1024) continue;
    const slice = len <= 4
      ? tiff.subarray(e + 8, Math.min(tiff.length, e + 8 + len))
      : (() => { const off = u32(e + 8); return off < tiff.length ? tiff.subarray(off, Math.min(tiff.length, off + len)) : Buffer.alloc(0); })();
    return slice.toString('utf8').replace(/\0.*$/, '').trim();
  }
  return '';
}

/** Extract EXIF Software strings and XMP/metadata text blocks from JPEG and WebP headers. */
function extractMetadataInfo(buf) {
  const texts = [], exifSoftware = [];
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let pos = 2;
    while (pos + 4 <= buf.length && buf[pos] === 0xff) {
      const marker = buf[pos + 1];
      if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) { pos += 2; continue; }
      const segLen = buf.readUInt16BE(pos + 2);
      if (segLen < 2) break;
      const body = buf.subarray(pos + 4, Math.min(buf.length, pos + 2 + segLen));
      if (marker === 0xe1) {
        if (body.subarray(0, 6).equals(Buffer.from('Exif\0\0'))) {
          const sw = readExifSoftware(body.subarray(6));
          if (sw) exifSoftware.push(sw);
        } else {
          texts.push(body.toString('utf8'));
        }
      } else if (marker === 0xeb || marker === 0xed || marker === 0xfe) {
        texts.push(body.toString('utf8'));
      }
      if (pos + 2 + segLen > buf.length) break;
      pos += 2 + segLen;
    }
  } else if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    let pos = 12;
    while (pos + 8 <= buf.length) {
      const fourcc = buf.subarray(pos, pos + 4).toString('ascii');
      const len = buf.readUInt32LE(pos + 4);
      const body = buf.subarray(pos + 8, Math.min(buf.length, pos + 8 + len));
      if (fourcc === 'EXIF') {
        const tiff = body.subarray(0, 6).equals(Buffer.from('Exif\0\0')) ? body.subarray(6) : body;
        const sw = readExifSoftware(tiff);
        if (sw) exifSoftware.push(sw);
      } else if (fourcc === 'XMP ') {
        texts.push(body.toString('utf8'));
      }
      const padded = len + (len & 1);
      if (pos + 8 + padded > buf.length) break;
      pos += 8 + padded;
    }
  }
  return { texts, exifSoftware };
}

function hasComfyClassType(text) {
  if (typeof text !== 'string' || !text.includes('"class_type"')) return false;
  try {
    const root = JSON.parse(text);
    const stack = [root];
    let seen = 0;
    while (stack.length && seen < 5000) {
      const cur = stack.pop();
      seen++;
      if (!cur || typeof cur !== 'object') continue;
      if (Array.isArray(cur)) { for (const v of cur) if (v && typeof v === 'object') stack.push(v); continue; }
      if (Object.hasOwn(cur, 'class_type')) return true;
      for (const v of Object.values(cur)) if (v && typeof v === 'object') stack.push(v);
    }
    return false;
  } catch {
    return /^\s*\{/.test(text) && /"class_type"\s*:\s*"/.test(text);
  }
}

function hasSoftwareNovelAI(meta) {
  if (meta.exifSoftware.some(s => s === 'NovelAI')) return true;
  return meta.texts.some(t =>
    /<(?:tiff:Software|xmp:CreatorTool)>NovelAI<\/(?:tiff:Software|xmp:CreatorTool)>|(?:tiff:Software|xmp:CreatorTool)=["']NovelAI["']/.test(t)
  );
}

const IMAGE_MARKERS = Object.freeze([
  { id: 'iptc-trained-algorithmic', match: ({ buf }) => buf.includes('rainedAlgorithmicMedia') },
  { id: 'sd-parameters', match: ({ png }) => png.some(c => c.key === 'parameters' && c.text.includes('Steps:') && c.text.includes('Sampler:')) },
  { id: 'comfyui', match: ({ png }) => png.some(c => (c.key === 'prompt' || c.key === 'workflow') && hasComfyClassType(c.text)) },
  { id: 'novelai', match: ({ png, meta }) => png.some(c => c.key === 'Software' && c.text.trim() === 'NovelAI') || hasSoftwareNovelAI(meta) },
  { id: 'invokeai', match: ({ png, buf }) => png.some(c => c.key === 'invokeai_metadata') || buf.includes('invokeai_metadata') }
]);

/** Deterministic metadata check on an image byte buffer (up to 512 KB). */
function hasAiImageTag(buf) {
  if (!isImageMagic(buf)) return false;
  const png = parsePngTextChunks(buf);
  const meta = png.length ? { texts: [], exifSoftware: [] } : extractMetadataInfo(buf);
  const ctx = { buf, png, meta };
  return IMAGE_MARKERS.some(m => m.match(ctx));
}

// ---- HTTP-cache-only image reader + per-session LRU + per-tab rate limit ----
const sessionCache = new WeakMap(); // Session -> Map<url, boolean>
const inflight = new WeakMap();     // Session -> Map<url, Promise<Buffer|null>>
const tabRates = new WeakMap();     // WebContents -> { windowStart, count, active }

function lruGet(ses, url) {
  const m = sessionCache.get(ses);
  if (!m || !m.has(url)) return undefined;
  const v = m.get(url);
  m.delete(url);
  m.set(url, v);
  return v;
}
function lruSet(ses, url, val) {
  let m = sessionCache.get(ses);
  if (!m) sessionCache.set(ses, m = new Map());
  if (m.has(url)) m.delete(url);
  else if (m.size >= CACHE_LIMIT) m.delete(m.keys().next().value);
  m.set(url, val);
}

/** Read at most 512 KB of `url` from `ses`'s HTTP cache only. Never touches the network. */
function readCachedImage(ses, url, origin, netMod = require('electron').net) {
  if (!ses || !netMod || typeof netMod.request !== 'function') return Promise.resolve(null);
  return new Promise(resolve => {
    let settled = false, req = null, timer = null;
    const done = val => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(val);
    };
    try {
      req = netMod.request({
        url,
        session: ses,
        cache: 'only-if-cached',
        credentials: 'include',
        ...(origin ? { origin } : {})
      });
    } catch { return done(null); }
    timer = setTimeout(() => { try { req.abort(); } catch {} done(null); }, REQ_TIMEOUT_MS);
    if (timer.unref) timer.unref();
    req.on('response', res => {
      if (res.statusCode !== 200) { try { req.abort(); } catch {} return done(null); }
      const rawCt = res.headers && (res.headers['content-type'] || res.headers['Content-Type']);
      const ct = String(Array.isArray(rawCt) ? rawCt[0] : (rawCt || '')).split(';')[0].trim().toLowerCase();
      if (ct && !ct.startsWith('image/') && ct !== 'application/octet-stream') { try { req.abort(); } catch {} return done(null); }
      const chunks = [];
      let total = 0;
      res.on('data', chunk => {
        if (settled) return;
        const need = MAX_IMAGE_BYTES - total;
        if (need > 0) {
          const part = chunk.length > need ? chunk.subarray(0, need) : chunk;
          chunks.push(part);
          total += part.length;
        }
        if (total >= MAX_IMAGE_BYTES) {
          try { req.abort(); } catch {}
          done(Buffer.concat(chunks, total));
        }
      });
      res.on('end', () => done(total ? Buffer.concat(chunks, total) : null));
      res.on('error', () => done(null));
    });
    req.on('error', () => done(null));
    try { req.end(); } catch { done(null); }
  });
}

async function checkImageForFrame(wc, frame, rawUrl, opts = {}) {
  try {
    if (!forFrame(wc, frame)) return false;
    if (typeof rawUrl !== 'string' || rawUrl.length > 4096) return false;
    let u;
    try { u = new URL(rawUrl); } catch { return false; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const href = u.href, ses = wc.session;
    if (!ses) return false;
    const cached = lruGet(ses, href);
    if (cached !== undefined) return cached;

    let rate = tabRates.get(wc);
    const now = Date.now();
    if (!rate) tabRates.set(wc, rate = { windowStart: now, count: 0, active: 0 });
    if (now - rate.windowStart >= RATE_WINDOW_MS) { rate.windowStart = now; rate.count = 0; }
    if (rate.count >= RATE_MAX || rate.active >= MAX_CONCURRENT) return false;
    rate.count++; rate.active++;

    let pending = inflight.get(ses);
    if (!pending) inflight.set(ses, pending = new Map());
    let job = pending.get(href);
    if (!job) {
      let origin = '';
      try { origin = new URL(frame.url).origin; } catch {}
      job = readCachedImage(ses, href, origin, opts.net).finally(() => pending.delete(href));
      pending.set(href, job);
    }
    try {
      const buf = await job;
      if (!buf) return false;
      const marked = hasAiImageTag(buf);
      lruSet(ses, href, marked);
      return marked;
    } finally {
      rate.active = Math.max(0, rate.active - 1);
    }
  } catch { return false; }
}

// ---- context menu ("Mark site as AI") ----
function addSite(P, rawUrl, wc) {
  if (!P || typeof rawUrl !== 'string') return { ok: false, error: 'bad-input' };
  const target = unwrapUrl(rawUrl), site = siteOf(target);
  if (!site) return { ok: false, error: 'bad-input' };
  const store = settings.of(P), cur = store.get('blocker');
  if (!cur || !cur.enabled || !cur.aiMarked) return { ok: false, error: 'disabled' };
  const aiSites = cur.aiSites.includes(site) ? cur.aiSites : [...cur.aiSites, site];
  const r = store.set('blocker', { ...cur, aiSites });
  if (r.ok && wc && !wc.isDestroyed()) {
    try { wc.send('epoch:ai-sites', r.value.aiSites); } catch {}
  }
  return r;
}

function menuItems(tabId, p, P, m) {
  if (!p || typeof p.linkURL !== 'string' || !web(p.linkURL)) return [];
  const cfg = P ? settings.of(P).get('blocker') : settings.get('blocker');
  if (!cfg || !cfg.enabled || !cfg.aiMarked) return [];
  const site = siteOf(unwrapUrl(p.linkURL));
  if (!site) return [];
  return [{
    label: 'Mark site as AI',
    click: () => {
      const wc = m?.wcOf(tabId);
      addSite(P, p.linkURL, wc);
    }
  }];
}

function register(ctx) {
  isTestMode = !!ctx.isTest;
  const { ipcMain } = require('electron');
  if (ipcMain && typeof ipcMain.handle === 'function') {
    ipcMain.handle('epoch:ai-image-check', (e, url) => checkImageForFrame(e.sender, e.senderFrame, url));
  }
}

module.exports = {
  PLATFORM_RULES, IMAGE_MARKERS, MAX_IMAGE_BYTES,
  parseAiSites, builtInSites, searchEngineOf, platformsFor, unwrapUrl, forFrame,
  isImageMagic, parsePngTextChunks, hasComfyClassType, hasAiImageTag,
  readCachedImage, checkImageForFrame, addSite, menuItems, register,
  _setTestHosts(map) {
    if (!isTestMode) throw new Error('test mode only');
    testHosts = { search: map?.search || null, platforms: map?.platforms || null };
  },
  _clearCache() { builtInCache = null; }
};

if (require.main === module) (async () => {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const path = require('node:path');
  const vm = require('node:vm');
  const { EventEmitter } = require('node:events');

  // 1. Bundled ai-sites.txt parsing
  const list = builtInSites();
  assert.equal(list.length, 1648, 'shipped ai-sites.txt deduplicates .play.ht and play.ht to 1,648 entries');
  assert.ok(list.includes('play.ht') && list.includes('udio.com'), 'leading dots stripped');
  assert.ok(list.includes('civitai.com') && list.includes('adobe.com/products/firefly'));
  assert.ok(list.every(s => s && s === s.toLowerCase() && !s.startsWith('!') && !s.startsWith('.')));

  // 2. Redirect unwrapping
  assert.equal(unwrapUrl('https://www.google.com/url?q=https%3A%2F%2Fcivitai.com%2Fmodels&sa=U'), 'https://civitai.com/models');
  assert.equal(unwrapUrl('https://www.google.com/imgres?imgurl=https://cdn.example/a.jpg&imgrefurl=https%3A%2F%2Flexica.art%2Fprompt'), 'https://lexica.art/prompt');
  const b64 = Buffer.from('https://midjourney.com/showcase').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(unwrapUrl(`https://www.bing.com/ck/a?!&&u=a1${b64}&ntb=1`), 'https://midjourney.com/showcase');
  assert.equal(unwrapUrl('https://www.bing.com/images/search?view=detailV2&mediaurl=https%3A%2F%2Fcivitai.com%2Fa.png'), 'https://civitai.com/a.png');
  assert.equal(unwrapUrl('https://duckduckgo.com/l/?uddg=https%3A%2F%2Fopenart.ai%2Fhome'), 'https://openart.ai/home');
  assert.equal(unwrapUrl('https://example.com/plain'), 'https://example.com/plain');

  // 3. Synthetic image metadata tests (PNG tEXt, zTXt, iTXt, JPEG EXIF/XMP, WebP, non-image)
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : (c >>> 1); t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const ty = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([ty, data])), 0);
    return Buffer.concat([len, ty, data, crc]);
  };
  const PNG_HEAD = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
  const PNG_TAIL = Buffer.from('0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
  const makePng = (...chunks) => Buffer.concat([PNG_HEAD, ...chunks, PNG_TAIL]);
  const tEXt = (k, v) => chunk('tEXt', Buffer.from(`${k}\0${v}`, 'latin1'));
  const zTXt = (k, v) => chunk('zTXt', Buffer.concat([Buffer.from(`${k}\0`, 'latin1'), Buffer.from([0]), zlib.deflateSync(Buffer.from(v, 'latin1'))]));
  const iTXt = (k, v, comp = false) => {
    const body = Buffer.from(v, 'utf8');
    return chunk('iTXt', Buffer.concat([Buffer.from(`${k}\0`, 'latin1'), Buffer.from([comp ? 1 : 0, 0, 0, 0]), comp ? zlib.deflateSync(body) : body]));
  };

  assert.equal(hasAiImageTag(makePng()), false, 'clean PNG');
  assert.equal(hasAiImageTag(makePng(tEXt('XML:com.adobe.xmp', '<xmp>trainedAlgorithmicMedia</xmp>'))), true, 'IPTC trainedAlgorithmicMedia');
  assert.equal(hasAiImageTag(makePng(tEXt('XML:com.adobe.xmp', '<xmp>compositeWithTrainedAlgorithmicMedia</xmp>'))), true, 'IPTC compositeWithTrainedAlgorithmicMedia');
  assert.equal(hasAiImageTag(makePng(tEXt('parameters', 'cat\nSteps: 20, Sampler: Euler a, CFG scale: 7'))), true, 'SD tEXt');
  assert.equal(hasAiImageTag(makePng(zTXt('parameters', 'cat\nSteps: 20, Sampler: DPM++ 2M'))), true, 'SD zTXt');
  assert.equal(hasAiImageTag(makePng(tEXt('parameters', 'Steps: 20, CFG scale: 7'))), false, 'SD missing Sampler:');
  assert.equal(hasAiImageTag(makePng(tEXt('prompt', '{"3":{"class_type":"KSampler"}}'))), true, 'ComfyUI prompt');
  assert.equal(hasAiImageTag(makePng(zTXt('workflow', '{"nodes":[{"class_type":"CLIPTextEncode"}]}'))), true, 'ComfyUI workflow zTXt');
  assert.equal(hasAiImageTag(makePng(tEXt('prompt', '{"3":{"node":"KSampler"}}'))), false, 'JSON without class_type');
  assert.equal(hasAiImageTag(makePng(iTXt('Software', 'NovelAI'))), true, 'NovelAI iTXt');
  assert.equal(hasAiImageTag(makePng(tEXt('Software', 'Adobe Photoshop'))), false, 'other Software');
  assert.equal(hasAiImageTag(makePng(tEXt('invokeai_metadata', '{"model":"sdxl"}'))), true, 'InvokeAI');
  assert.equal(hasAiImageTag(Buffer.from('<html>rainedAlgorithmicMedia</html>')), false, 'non-image HTML rejected');

  // JPEG EXIF Software=NovelAI + XMP
  const makeJpegExif = sw => {
    const str = Buffer.from(sw + '\0', 'ascii');
    const tiff = Buffer.concat([Buffer.from('II*\0', 'ascii'), Buffer.from([8, 0, 0, 0]), Buffer.from([1, 0]), Buffer.from([0x31, 0x01, 2, 0]), Buffer.from([str.length, 0, 0, 0]), Buffer.from([26, 0, 0, 0]), Buffer.from([0, 0, 0, 0]), str]);
    const payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
    const len = Buffer.alloc(2); len.writeUInt16BE(payload.length + 2, 0);
    return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, payload, Buffer.from([0xff, 0xd9])]);
  };
  assert.equal(hasAiImageTag(makeJpegExif('NovelAI')), true, 'JPEG EXIF Software=NovelAI');
  assert.equal(hasAiImageTag(makeJpegExif('Canon EOS')), false, 'JPEG other EXIF Software');

  // Truncated 512 KB PNG with ComfyUI partial JSON
  const bigTail = Buffer.concat([makePng(tEXt('prompt', '{"1":{"class_type":"KSampler","inputs":{}}')), Buffer.alloc(600 * 1024, 0x41)]);
  assert.equal(hasAiImageTag(bigTail.subarray(0, MAX_IMAGE_BYTES)), true, 'truncated 512 KB PNG with ComfyUI JSON still matches');

  // 4. forFrame, menuItems, checkImageForFrame with fake settings/net/profiles
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-aimarked-'));
  const P = { id: 'p-ai', dir: tmp };
  const realOf = settings.of, realProf = profiles.ofWebContents, realBlock = blocker.blockingFor;
  let stored = { enabled: true, annoyances: true, aiMarked: false, aiSites: [], exceptions: [] };
  settings.of = () => ({ get: () => JSON.parse(JSON.stringify(stored)), set: (_k, v) => { stored = v; return { ok: true, value: v }; } });
  profiles.ofWebContents = () => P;
  blocker.blockingFor = (_pr, top) => !stored.exceptions.includes(siteOf(top));
  try {
    const sent = [];
    const ses = {};
    const wc = { session: ses, isDestroyed: () => false, send: (...a) => sent.push(a) };
    const mkFrame = (url, top) => ({ url, top: top ? { url: top } : null });
    assert.equal(forFrame(wc, mkFrame('https://www.google.com/search?q=cat')), null, 'off by default');
    assert.deepEqual(menuItems(1, { linkURL: 'https://civitai.com/x' }, P, { wcOf: () => wc }), [], 'menu item hidden while off');

    stored.aiMarked = true;
    const g = forFrame(wc, mkFrame('https://www.google.com/search?q=cat&udm=2'));
    assert.equal(g.search, 'google');
    assert.equal(g.builtIn.length, 1648, 'search frame receives builtIn list');
    assert.deepEqual(g.platforms, []);

    const other = forFrame(wc, mkFrame('https://www.pixiv.net/en/artworks/153289822'));
    assert.equal(other.search, null);
    assert.equal(other.builtIn, null, 'non-search host never receives site lists');
    assert.equal(other.userSites, null);
    assert.equal(other.platforms.length, 2, 'pixiv platform rules included');

    stored.exceptions = ['google.com'];
    assert.equal(forFrame(wc, mkFrame('https://www.google.com/search?q=cat')), null, 'per-site blocking exception turns off AI hiding');
    stored.exceptions = [];

    stored.enabled = false;
    assert.equal(forFrame(wc, mkFrame('https://www.google.com/search?q=cat')), null, 'master blocker off disables AI hiding');
    assert.deepEqual(menuItems(1, { linkURL: 'https://civitai.com/x' }, P, { wcOf: () => wc }), [], 'menu hidden when blocking off');
    stored.enabled = true;

    const mItems = menuItems(1, { linkURL: `https://www.bing.com/ck/a?!&&u=a1${b64}` }, P, { wcOf: () => wc });
    assert.equal(mItems.length, 1);
    assert.equal(mItems[0].label, 'Mark site as AI');
    mItems[0].click();
    assert.deepEqual(stored.aiSites, ['midjourney.com'], 'Mark site as AI unwraps redirect and adds siteOf');
    assert.deepEqual(sent.at(-1), ['epoch:ai-sites', ['midjourney.com']], 'notifies active tab');

    // Fake net.request proving only-if-cached + 512 KB cap + LRU + miss non-poisoning
    const reqOpts = [];
    const markedPng = makePng(tEXt('parameters', 'cat\nSteps: 20, Sampler: Euler'));
    let serverBytes = markedPng;
    const fakeNet = {
      request(opts) {
        reqOpts.push(opts);
        const emitter = new EventEmitter();
        emitter.abort = () => { emitter.aborted = true; };
        emitter.end = () => {
          setImmediate(() => {
            if (opts.url.endsWith('/miss.png')) return emitter.emit('error', new Error('net::ERR_CACHE_MISS'));
            const res = new EventEmitter();
            res.statusCode = opts.url.endsWith('/404.png') ? 404 : 200;
            res.headers = { 'content-type': opts.url.endsWith('/html.png') ? 'text/html' : 'image/png' };
            emitter.emit('response', res);
            if (res.statusCode === 200 && res.headers['content-type'] === 'image/png') {
              res.emit('data', serverBytes);
              if (!emitter.aborted) res.emit('end');
            }
          });
        };
        return emitter;
      }
    };
    const f = mkFrame('https://example.org/page');
    assert.equal(await checkImageForFrame(wc, f, 'https://cdn.example/miss.png', { net: fakeNet }), false);
    assert.equal(reqOpts[0].cache, 'only-if-cached');
    assert.equal(await checkImageForFrame(wc, f, 'https://cdn.example/404.png', { net: fakeNet }), false);
    assert.equal(await checkImageForFrame(wc, f, 'https://cdn.example/html.png', { net: fakeNet }), false);
    assert.equal(await checkImageForFrame(wc, f, 'https://cdn.example/ok.png', { net: fakeNet }), true);
    const beforeCached = reqOpts.length;
    assert.equal(await checkImageForFrame(wc, f, 'https://cdn.example/ok.png', { net: fakeNet }), true, 'LRU hit skips net.request');
    assert.equal(reqOpts.length, beforeCached);
    assert.equal(await checkImageForFrame(wc, f, 'file:///tmp/x.png', { net: fakeNet }), false, 'file: URL refused');
    // Oversized image aborts at 512 KB and ignores tag beyond cap
    const tailMarked = Buffer.concat([makePng().subarray(0, -12), Buffer.alloc(600 * 1024, 0x41), Buffer.from('rainedAlgorithmicMedia')]);
    serverBytes = tailMarked;
    assert.equal(await checkImageForFrame(wc, f, 'https://cdn.example/tail.png', { net: fakeNet }), false, 'tag past 512 KB is not read');
  } finally {
    settings.of = realOf; profiles.ofWebContents = realProf; blocker.blockingFor = realBlock;
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // 5. Preload matching and DOM behavior in vm
  {
    const { unwrapSearchUrl, compileAiSites, matchAiSite, isSearchImages, aiMarkedPage } = require('./preload-page');
    const comp = compileAiSites(['civitai.com', '.play.ht', 'adobe.com/products/firefly', 'play.google.com/store/apps/details?id=ai.art.anime', 'twitter.com/si12o2/']);
    assert.equal(matchAiSite('https://www.civitai.com/models/1', comp), true);
    assert.equal(matchAiSite('https://images.civitai.com/x.png', comp), true);
    assert.equal(matchAiSite('https://notcivitai.com/x', comp), false);
    assert.equal(matchAiSite('https://app.play.ht/studio', comp), true);
    assert.equal(matchAiSite('https://www.adobe.com/products/firefly/overview', comp), true);
    assert.equal(matchAiSite('https://www.adobe.com/products/firefly-fake', comp), false);
    assert.equal(matchAiSite('https://eviladobe.com/products/firefly', comp), false);
    assert.equal(matchAiSite('https://play.google.com/store/apps/details?id=ai.art.anime&hl=en', comp), true);
    assert.equal(matchAiSite('https://twitter.com/si12o2', comp), true);
    assert.equal(matchAiSite('https://twitter.com/si12o2?s=20', comp), true);
    assert.equal(matchAiSite('https://twitter.com/si12o2/', comp), true);
    assert.equal(matchAiSite('https://twitter.com/si12o2other', comp), false);
    assert.equal(isSearchImages('google', { pathname: '/search', search: '?q=cat&udm=2' }), true);
    assert.equal(isSearchImages('google', { pathname: '/search', search: '?q=cat&udm=14' }), false);
    assert.equal(isSearchImages('bing', { pathname: '/images/search', search: '?q=cat' }), true);
    assert.equal(isSearchImages('bing', { pathname: '/search', search: '?q=cat' }), false);
    assert.equal(isSearchImages('ddg', { pathname: '/', search: '?q=cat&iax=images&ia=images' }), true);
    assert.equal(isSearchImages('ddg', { pathname: '/', search: '?q=cat&ia=web' }), false);
    assert.equal(typeof unwrapSearchUrl, 'function');
    { // §457: a page with more large pictures than the page keeps answers for asks about each one once, then rests
      const queue = [], asked = [], real = { setTimeout: global.setTimeout, document: global.document, MutationObserver: global.MutationObserver };
      const imgs = Array.from({ length: 2100 }, (_, i) => ({ hasAttribute: () => false, closest: () => null, complete: true, naturalWidth: 9, currentSrc: 'https://a.test/' + i, getBoundingClientRect: () => ({ width: 300, height: 300 }) }));
      Object.assign(global, { document: { readyState: 'complete', documentElement: {}, querySelectorAll: s => (s === 'img' ? imgs : []), addEventListener() {} },
        MutationObserver: class { observe() {} }, setTimeout: fn => queue.push(fn) });
      try {
        aiMarkedPage({ images: true }, src => { asked.push(src); return Promise.resolve(false); });
        for (let i = 0; i < 1100; i++) { for (const fn of queue.splice(0)) fn(); await new Promise(setImmediate); }
        assert.deepEqual([asked.length, new Set(asked).size, queue.length], [2100, 2100, 0]);
        imgs[0].currentSrc = 'https://a.test/other'; asked.length = 0;
      } finally { Object.assign(global, real); if (real.document === undefined) { delete global.document; delete global.MutationObserver; } }
    }
  }

  console.log('ai-marked self-check ok');
})().catch(e => { console.error(e); process.exit(1); });
