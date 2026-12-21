// Owner feedback capture, payload construction and cookie-less submission (ARCHITECTURE.md §245, §253–§256, §365, §442).
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const releaseConfig = require('./release-config');

const MAX_NOTE = 5000;
const MAX_URL = 2048;
const MAX_REPLY_TO = 254;
const MAX_ERROR_LINES = 20;
const MAX_ERROR_LINE = 300;
const MAX_ERRORS_CHARS = 8192;
const MAX_BOXES = 20;
const BOX_PAD_PX = 4;
const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const MAX_CAPTURE_WIDTH = 1600;
const THUMB_WIDTH = 360;
const TIMEOUT_MS = 30_000;

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const REPORT_ID_RE = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const CTRL_RE = /[\x00-\x1f\x7f-\x9f]/;
const EMAIL_RE = /^[^\s@,;<>"\x00-\x1f\x7f-\x9f]+@[^\s@,;<>"\x00-\x1f\x7f-\x9f]+\.[^\s@,;<>"\x00-\x1f\x7f-\x9f]+$/;
const SEND_KEYS = new Set(['note', 'screenshot', 'address', 'replyTo', 'errors', 'boxes']);
const CHANNELS = new Set(['regular', 'early', 'manual']);

let cachedMacVersion = null;
function macVersion() {
  if (cachedMacVersion) return cachedMacVersion;
  try {
    const plist = fs.readFileSync('/System/Library/CoreServices/SystemVersion.plist', 'utf8');
    const m = /<key>(?:ProductUserVisibleVersion|ProductVersion)<\/key>\s*<string>([^<]+)<\/string>/.exec(plist);
    if (m && m[1].trim()) return (cachedMacVersion = m[1].trim());
  } catch {}
  return (cachedMacVersion = os.release());
}

function archLabel(arch = process.arch) {
  if (arch === 'arm64') return 'Apple chip';
  if (arch === 'x64') return 'Intel chip';
  return arch;
}

function metaInfo(overrides = {}) {
  const version = overrides.version || require('./package.json').version;
  const build = releaseConfig.revision(overrides.revision ?? require('./package.json').epochRevision).slice(0, 12);
  const channel = typeof overrides.channel === 'string' && CHANNELS.has(overrides.channel) ? overrides.channel : '';
  const platform = overrides.platform || process.platform;
  const osText = overrides.os || (platform === 'darwin' ? `macOS ${macVersion()}` : platform === 'win32' ? `Windows ${Number((overrides.release || os.release()).split('.')[2]) >= 22000 ? 11 : 10}` : platform);
  const arch = overrides.arch || process.arch;
  return {
    version,
    os: osText,
    arch,
    ...(build ? { build } : {}),
    ...(channel ? { channel } : {}),
    metaLine: `Epoch Browser ${version}${build ? ' · ' + build : ''}${channel ? ' · ' + channel : ''} · ${osText} · ${platform === 'win32' ? arch : archLabel(arch)}`
  };
}

function configured(opts) {
  return !!releaseConfig.load(opts).feedbackURL;
}

function makeReportId() {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) out += CROCKFORD[bytes[i] & 31];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

function isHttpUrl(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw)) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch { return false; }
}

function sanitizePageUrl(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.username = '';
    u.password = '';
    if (u.href.length > MAX_URL) {
      u.search = '';
      u.hash = '';
    }
    if (u.href.length > MAX_URL) return null;
    return u.href;
  } catch { return null; }
}

function isValidEmail(raw) {
  if (typeof raw !== 'string' || CTRL_RE.test(raw)) return false;
  const s = raw.trim();
  if (!s || s.length > MAX_REPLY_TO || !EMAIL_RE.test(s)) return false;
  const domain = s.slice(s.indexOf('@') + 1);
  return !domain.startsWith('.') && !domain.endsWith('.') && !domain.includes('..');
}

function isValidBoxes(boxes) {
  if (!Array.isArray(boxes) || boxes.length > MAX_BOXES) return false;
  for (const b of boxes) {
    if (!Array.isArray(b) || b.length !== 4) return false;
    const [x, y, w, h] = b;
    if (![x, y, w, h].every(v => typeof v === 'number' && Number.isFinite(v))) return false;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x > 1 || y > 1 || w > 1 || h > 1) return false;
    if (x + w > 1.000001 || y + h > 1.000001) return false;
  }
  return true;
}

function redactBitmap(src, width, height, boxes) {
  const buf = Buffer.from(src);
  for (const [x, y, w, h] of boxes) {
    const x0 = Math.max(0, Math.floor(x * width) - BOX_PAD_PX);
    const y0 = Math.max(0, Math.floor(y * height) - BOX_PAD_PX);
    const x1 = Math.min(width, Math.ceil((x + w) * width) + BOX_PAD_PX);
    const y1 = Math.min(height, Math.ceil((y + h) * height) + BOX_PAD_PX);
    for (let py = y0; py < y1; py++) {
      let i = (py * width + x0) * 4;
      for (let px = x0; px < x1; px++, i += 4) {
        buf[i] = 0; buf[i + 1] = 0; buf[i + 2] = 0; buf[i + 3] = 255;
      }
    }
  }
  return buf;
}

// In-memory ring of the last 20 sanitized error lines (§254, §256). Never written to disk.
const errorRing = [];
const installedProcs = new WeakSet();
const installedApps = new WeakSet();
const sessionProfiles = new WeakMap();
let sessionHookInstalled = false;

function ownerOfWebContents(wc) {
  if (!wc) return { profileId: null, incognito: false };
  let ses = null;
  try { ses = wc.session; } catch {}
  if (ses) {
    const bySes = sessionProfiles.get(ses);
    if (bySes) return bySes;
  }
  try {
    const P = require('./profiles').ofWebContents(wc);
    if (P) return { profileId: P.id || null, incognito: !!P.incognito };
  } catch {}
  try {
    if (ses && typeof ses.isPersistent === 'function' && !ses.isPersistent()) {
      return { profileId: null, incognito: true };
    }
  } catch {}
  return { profileId: null, incognito: false };
}

function sanitizeErrorLine(text, homeDir = os.homedir()) {
  let s = String(text ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/\b(?:https?|wss?):\/\/[^\s"'<>)\]]+/gi, match => {
    const trail = /[.,;:!?]+$/.exec(match)?.[0] || '';
    const core = trail ? match.slice(0, -trail.length) : match;
    try {
      const u = new URL(core);
      if (u.origin && u.origin !== 'null') return u.origin + trail;
    } catch {}
    return match;
  });
  if (homeDir && homeDir.length > 1) {
    const cleanHome = homeDir.replace(/[\\/]+$/, '');
    // §283: a Windows home also appears with forward slashes (file:///C:/Users/…) and in any case
    const win = cleanHome.includes('\\'), forms = [...new Set([cleanHome, ...(win ? [cleanHome.replace(/\\/g, '/')] : [])].flatMap(h => [h, encodeURI(h)]))];
    for (const h of forms) s = win ? s.replace(new RegExp(h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '~') : s.split(h).join('~');
  }
  return s.length > MAX_ERROR_LINE ? s.slice(0, MAX_ERROR_LINE) : s;
}

function recordError(kind, detail, opts) {
  const homeDir = typeof opts === 'string' ? opts : opts?.homeDir;
  const profile = typeof opts === 'object' && opts ? opts.profile : null;
  const profileId = typeof opts === 'object' && opts && 'profileId' in opts
    ? (typeof opts.profileId === 'string' && opts.profileId ? opts.profileId : null)
    : (typeof profile?.id === 'string' && profile.id ? profile.id : null);
  const incognito = typeof opts === 'object' && opts && 'incognito' in opts
    ? !!opts.incognito
    : !!profile?.incognito;
  if (incognito) return null;
  const code = ['uncaughtException', 'unhandledRejection', 'render-process-gone', 'child-process-gone'].includes(kind)
    ? kind : 'main-process-error';
  let line = code;
  if (profileId) {
    const raw = detail instanceof Error ? (detail.stack || detail.message) : String(detail ?? '');
    line = sanitizeErrorLine(`${code}: ${raw}`, homeDir);
  }
  if (!line) return null;
  errorRing.push({ line, profileId, incognito });
  if (errorRing.length > MAX_ERROR_LINES) errorRing.splice(0, errorRing.length - MAX_ERROR_LINES);
  return line;
}

function recentErrorsText(profile = null) {
  if (profile && typeof profile === 'object' && profile.incognito) return '';
  const pid = typeof profile === 'string' ? profile : (typeof profile?.id === 'string' && profile.id ? profile.id : null);
  const lines = [];
  for (const entry of errorRing) {
    if (entry.incognito) continue;
    if (entry.profileId !== null && entry.profileId !== pid) continue;
    lines.push(entry.line);
  }
  if (!lines.length) return '';
  const joined = lines.join('\n');
  return joined.length > MAX_ERRORS_CHARS ? joined.slice(-MAX_ERRORS_CHARS) : joined;
}

function installErrorRing(appObj, proc = process) {
  if (!sessionHookInstalled) {
    sessionHookInstalled = true;
    try {
      require('./spaces').onSession((ses, _id, P) => {
        if (ses && P) sessionProfiles.set(ses, { profileId: P.id || null, incognito: !!P.incognito });
      });
    } catch {}
  }
  if (proc && typeof proc.on === 'function' && !installedProcs.has(proc)) {
    installedProcs.add(proc);
    // Persist only fixed event names and trusted app source coordinates. Error messages may contain secrets.
    const log = (event, error) => {
      if (proc.platform !== 'win32' || !appObj?.isPackaged) return;
      try {
        const fs = require('node:fs'), path = require('node:path');
        const dir = path.join(appObj.getPath('userData'), 'logs');
        const file = path.join(dir, 'main.log');
        const stack = typeof error?.stack === 'string' ? error.stack : '';
        // only real stack frames ("    at …"), never message lines that merely look like one; subfolders count (§283)
        const frames = stack.split('\n').slice(1).filter(line => /^\s+at /.test(line)).flatMap(line => {
          const match = /app\.asar[\\/]((?:[a-z0-9-]+[\\/])*[a-z0-9-]+\.js:\d+:\d+)\)?$/i.exec(line);
          return match ? [match[1].replace(/\\/g, '/')] : [];
        }).slice(0, 5);
        fs.mkdirSync(dir, { recursive: true });
        if ((fs.statSync(file, { throwIfNoEntry: false })?.size || 0) > 128 * 1024) fs.rmSync(file);
        fs.appendFileSync(file, `${new Date().toISOString()} ${event} ${frames.join(' ')}\n`);
      } catch {}
    };
    proc.on('uncaughtExceptionMonitor', err => { log('uncaughtException', err); recordError('uncaughtException', err); });
    proc.on('unhandledRejection', reason => {
      log('unhandledRejection', reason);
      const line = recordError('unhandledRejection', reason);
      if (line) console.error(line);
    });
  }
  if (appObj && typeof appObj.on === 'function' && !installedApps.has(appObj)) {
    installedApps.add(appObj);
    appObj.on('render-process-gone', (_e, wc, d) => {
      if (d?.reason === 'clean-exit') return;
      const code = Number.isInteger(d?.exitCode) ? ` (${d.exitCode})` : '';
      recordError('render-process-gone', `${d?.reason || 'unknown'}${code}`, ownerOfWebContents(wc));
    });
    appObj.on('child-process-gone', (_e, d) => {
      if (d?.reason === 'clean-exit') return;
      const code = Number.isInteger(d?.exitCode) ? ` (${d.exitCode})` : '';
      recordError('child-process-gone', `${d?.type || 'process'} ${d?.reason || 'unknown'}${code}`);
    });
  }
}

function buildPayload(input, prep, meta = metaInfo(), isPrivate = false) {
  const rawNote = typeof input?.note === 'string' ? input.note : '';
  const note = rawNote.trim();
  if (!note) return { ok: false, error: 'bad-input', message: 'Enter feedback first' };
  if (rawNote.length > MAX_NOTE || note.length > MAX_NOTE) return { ok: false, error: 'bad-input', message: 'Feedback is too long' };
  if (input?.replyTo !== undefined && typeof input.replyTo !== 'string') return { ok: false, error: 'bad-input' };
  if (typeof input?.replyTo === 'string' && CTRL_RE.test(input.replyTo)) return { ok: false, error: 'bad-input', message: 'Enter a valid email address' };
  const replyTo = typeof input?.replyTo === 'string' ? input.replyTo.trim() : '';
  if (replyTo && !isValidEmail(replyTo)) return { ok: false, error: 'bad-input', message: 'Enter a valid email address' };
  if (!isPrivate && input?.screenshot === true && !prep?.image) return { ok: false, error: 'bad-input' };
  if (!isPrivate && input?.errors === true && !prep?.errors) return { ok: false, error: 'bad-input' };
  const id = typeof prep?.id === 'string' && REPORT_ID_RE.test(prep.id) ? prep.id : makeReportId();
  const payload = {
    id,
    note,
    version: String(meta.version || ''),
    os: String(meta.os || ''),
    arch: String(meta.arch || '')
  };
  if (typeof meta.build === 'string' && /^[a-f0-9]{12}$/.test(meta.build)) payload.build = meta.build;
  if (typeof meta.channel === 'string' && CHANNELS.has(meta.channel)) payload.channel = meta.channel;
  if (replyTo) payload.replyTo = replyTo;
  if (!isPrivate) {
    const safeUrl = input?.address === true ? sanitizePageUrl(prep?.url) : null;
    if (input?.address === true && !safeUrl) return { ok: false, error: 'bad-input' };
    if (safeUrl) payload.url = safeUrl;
    if (input?.screenshot === true && typeof prep?.image === 'string' && prep.image.length > 0) {
      payload.image = prep.image;
    }
    if (input?.errors === true && typeof prep?.errors === 'string' && prep.errors.length > 0) {
      payload.errors = prep.errors.slice(0, MAX_ERRORS_CHARS);
    }
  }
  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body, 'utf8') > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: 'bad-input', message: 'Feedback is too large' };
  }
  return { ok: true, payload, body };
}

const prepared = new WeakMap();
let reveal = () => {};
function closeWindow(W) {
  if (!W) return;
  W.feedbackModal = false;
  prepared.delete(W);
}
async function open(W) {
  if (!W || W.welcomeModal || !configured()) return { ok: false, error: 'not-found' };
  await W.shellReady;
  const result = await W.shellView.webContents.executeJavaScript('window.epochFeedback.open()');
  if (result?.ok) W.shellView.webContents.focus();
  return result;
}
function register(ctx, deps = {}) {
  reveal = ctx.reveal || (() => {});
  const loadConfig = () => releaseConfig.load(deps.configOpts);
  const currentMeta = () => {
    const channel = typeof deps.channel === 'function' ? deps.channel() : (loadConfig().updateFeed ? 'regular' : undefined);
    return metaInfo(channel && !deps.meta?.channel ? { ...deps.meta, channel } : deps.meta);
  };
  // Hidden test windows have no display surface ("Current display surface not available"), so their suite swaps in a
  // stand-in image; masking stays page-capture's own and the passFeedback shot shows it.
  const capturePage = wc => (captureOverride || deps.capture || (w => require('./page-capture').capture(w)))(wc);
  const encodeBitmap = deps.encodeBitmap || ((buf, size) => require('electron').nativeImage.createFromBitmap(buf, size).toJPEG(82).toString('base64'));
  const shellSender = m => !!m.W && m.sender === m.W.shellView?.webContents;
  ctx.handle('feedback:status', (_p, m) => shellSender(m) ? { ok: true, configured: !!loadConfig().feedbackURL } : { ok: false, error: 'forbidden' });
  ctx.handle('feedback:visible', ({ open }, m) => {
    if (!shellSender(m)) return { ok: false, error: 'forbidden' };
    if (typeof open !== 'boolean' || open && (m.W.welcomeModal || !loadConfig().feedbackURL)) return { ok: false, error: 'bad-input' };
    if (open) {
      m.W.feedbackModal = true;
      require('./navigation').close(m.W, false, false);
      reveal(m.W);
    } else closeWindow(m.W);
    m.sender.setIgnoreMenuShortcuts(open);
    return { ok: true };
  });
  // Opening the sheet does not read page pixels. Bind later opt-in to this report and this
  // document, including the exact location for in-page routes. A reload can keep the same URL.
  const doc = require('./page-document');
  function page(W) {
    const id = W.tabs.activeId(), wc = W.tabs.wcOf(id);
    if (!wc || wc.isDestroyed() || require('./welcome-example').current(W)?.id === id ||
        require('./safe-browsing').warningOf(wc) || !isHttpUrl(wc.getURL())) return null;
    return wc;
  }
  async function screenshot(W, prep) {
    const wc = page(W);
    const current = () => wc && page(W) === wc && !doc.navigating(wc) &&
      doc.current(wc, prep.source) && wc.getURL() === prep.source.url;
    if (!current()) return { ok: false, error: 'page-changed' };
    const job = {};
    prep.pending = job;
    try {
      const captured = await capturePage(wc);
      if (prepared.get(W) !== prep || prep.pending !== job || !W.feedbackModal) return { ok: false, error: 'cancelled' };
      if (!current()) return { ok: false, error: 'page-changed' };
      const size = captured.getSize();
      const full = size.width > MAX_CAPTURE_WIDTH ? captured.resize({ width: MAX_CAPTURE_WIDTH }) : captured;
      const imageSize = full.getSize(), bitmap = full.toBitmap();
      const image = full.toJPEG(82).toString('base64');
      if (!image || image.length > MAX_PAYLOAD_BYTES - 65536 || bitmap.length !== imageSize.width * imageSize.height * 4) {
        return { ok: false, error: 'capture' };
      }
      const thumb = size.width > THUMB_WIDTH ? captured.resize({ width: THUMB_WIDTH }) : captured;
      const thumbnail = 'data:image/jpeg;base64,' + thumb.toJPEG(74).toString('base64');
      // Keep exactly this image for editing and retries. Switching it off and back on must not lose masks.
      Object.assign(prep, { image, bitmap: Buffer.from(bitmap), bitmapSize: imageSize });
      return { ok: true, thumbnail, preview: 'data:image/jpeg;base64,' + image, imageSize };
    } catch { return { ok: false, error: 'capture' }; }
    finally { if (prep.pending === job) prep.pending = null; }
  }
  ctx.handle('feedback:prepare', async (input, m) => {
    if (!shellSender(m) || !m.W.feedbackModal) return { ok: false, error: 'forbidden' };
    if (!loadConfig().feedbackURL) return { ok: false, error: 'not-found' };
    const invalid = { ok: false, error: 'bad-input' };
    const prev = prepared.get(m.W);
    if (prev?.sending || !input || typeof input !== 'object' || Array.isArray(input)) return invalid;
    if (Object.keys(input).length) {
      if (Object.keys(input).length !== 2 || typeof input.capture !== 'boolean' || !prev?.source ||
          input.report !== prev.id || m.profile.incognito) return invalid;
      if (!input.capture) { prev.pending = null; return { ok: true }; }
      return prev.pending || prev.image ? invalid : screenshot(m.W, prev);
    }
    const wc = !m.profile.incognito && page(m.W);
    const source = wc ? doc.snapshot(wc) : null;
    const url = source ? sanitizePageUrl(source.url) : null;
    const errors = m.profile.incognito ? null : recentErrorsText(m.profile) || null;
    const prep = { id: makeReportId(), source, url, errors, pending: null, sending: false };
    prepared.set(m.W, prep);
    return {
      ok: true, id: prep.id, ...currentMeta(),
      canScreenshot: !!source, canAddress: !!url, address: url, canErrors: !!errors, errors
    };
  });
  ctx.handle('feedback:send', async (input, m) => {
    if (!shellSender(m) || !m.W.feedbackModal) return { ok: false, error: 'forbidden' };
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'bad-input' };
    if (Object.keys(input).some(k => !SEND_KEYS.has(k))) return { ok: false, error: 'bad-input' };
    if (typeof input.note !== 'string' || typeof input.screenshot !== 'boolean' || typeof input.address !== 'boolean') return { ok: false, error: 'bad-input' };
    if ('replyTo' in input && typeof input.replyTo !== 'string') return { ok: false, error: 'bad-input' };
    if ('errors' in input && typeof input.errors !== 'boolean') return { ok: false, error: 'bad-input' };
    if ('boxes' in input && !isValidBoxes(input.boxes)) return { ok: false, error: 'bad-input' };
    const cfg = loadConfig(), prep = prepared.get(m.W);
    if (!cfg.feedbackURL || !prep || prep.pending || prep.sending) return { ok: false, error: 'bad-input' };
    let sendPrep = prep;
    if (!m.profile.incognito && input.screenshot && Array.isArray(input.boxes) && input.boxes.length > 0) {
      if (!prep.bitmap || !prep.bitmapSize) return { ok: false, error: 'bad-input' };
      try {
        const redacted = redactBitmap(prep.bitmap, prep.bitmapSize.width, prep.bitmapSize.height, input.boxes);
        sendPrep = { ...prep, image: encodeBitmap(redacted, prep.bitmapSize) };
      } catch { return { ok: false, error: 'bad-input' }; }
    }
    const built = buildPayload(input, sendPrep, currentMeta(), !!m.profile.incognito);
    if (!built.ok) return built;
    prep.sending = true;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.feedbackKey) headers['x-epoch-feedback'] = cfg.feedbackKey;
      // main installs http.js's cookie-less epoch-http fetch before registering these handlers;
      // credentials: 'omit' enforces cookie-less POST even outside http.js.
      const res = await (deps.fetch || globalThis.fetch)(cfg.feedbackURL, {
        method: 'POST', headers, credentials: 'omit',
        body: built.body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      await res.body?.cancel();
      if (!res.ok || res.redirected) return { ok: false, error: 'api', message: "Couldn't send" };
      if (prepared.get(m.W) === prep) prepared.delete(m.W);
      return { ok: true, id: prep.id };
    } catch { return { ok: false, error: 'api', message: "Couldn't send" }; }
    finally { prep.sending = false; }
  });
}
let captureOverride = null;
function _setCapture(fn) { captureOverride = typeof fn === 'function' ? fn : null; }
function _clearErrors() { errorRing.length = 0; }
module.exports = {
  MAX_NOTE, MAX_URL, MAX_REPLY_TO, MAX_ERROR_LINES, MAX_ERROR_LINE, MAX_ERRORS_CHARS, MAX_BOXES, BOX_PAD_PX,
  MAX_PAYLOAD_BYTES, MAX_CAPTURE_WIDTH, REPORT_ID_RE,
  metaInfo, configured, makeReportId, isHttpUrl, sanitizePageUrl, isValidEmail, isValidBoxes, redactBitmap,
  sanitizeErrorLine, recordError, recentErrorsText, installErrorRing,
  buildPayload, closeWindow, open, register, _setCapture, _clearErrors
};
