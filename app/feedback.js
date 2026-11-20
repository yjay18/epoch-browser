// Owner feedback capture, payload construction and cookie-less submission (ARCHITECTURE.md §245).
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const releaseConfig = require('./release-config');

const MAX_NOTE = 5000;
const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const MAX_CAPTURE_WIDTH = 1600;
const THUMB_WIDTH = 360;
const TIMEOUT_MS = 30_000;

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
  const platform = overrides.platform || process.platform;
  const osText = overrides.os || (platform === 'darwin' ? `macOS ${macVersion()}` : platform);
  const arch = overrides.arch || process.arch;
  return {
    version,
    os: osText,
    arch,
    metaLine: `Dot ${version} · ${osText} · ${archLabel(arch)}`
  };
}

function configured(opts) {
  return !!releaseConfig.load(opts).feedbackURL;
}

function sanitizePageUrl(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.username = '';
    u.password = '';
    return u.href;
  } catch { return null; }
}

function buildPayload(input, prep, meta = metaInfo(), isPrivate = false) {
  const rawNote = typeof input?.note === 'string' ? input.note : '';
  const note = rawNote.trim();
  if (!note) return { ok: false, error: 'bad-input', message: 'Enter feedback first' };
  if (rawNote.length > MAX_NOTE || note.length > MAX_NOTE) return { ok: false, error: 'bad-input', message: 'Feedback is too long' };
  if (!isPrivate && input?.screenshot === true && !prep?.image) return { ok: false, error: 'bad-input' };
  const payload = {
    note,
    version: String(meta.version || ''),
    os: String(meta.os || ''),
    arch: String(meta.arch || '')
  };
  if (!isPrivate) {
    const safeUrl = input?.address === true ? sanitizePageUrl(prep?.url) : null;
    if (safeUrl) payload.url = safeUrl;
    if (input?.screenshot === true && typeof prep?.image === 'string' && prep.image.length > 0) {
      payload.image = prep.image;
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
  const result = await W.shellView.webContents.executeJavaScript('window.dotFeedback.open()');
  if (result?.ok) W.shellView.webContents.focus();
  return result;
}
function register(ctx, deps = {}) {
  reveal = ctx.reveal || (() => {});
  const loadConfig = () => releaseConfig.load(deps.configOpts);
  // Hidden test windows have no display surface ("Current display surface not available"), so their suite swaps in a
  // stand-in image; masking stays page-capture's own and the passFeedback shot shows it.
  const capturePage = wc => (captureOverride || deps.capture || (w => require('./page-capture').capture(w)))(wc);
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
  ctx.handle('feedback:prepare', async (_p, m) => {
    if (!shellSender(m) || !m.W.feedbackModal) return { ok: false, error: 'forbidden' };
    if (!loadConfig().feedbackURL) return { ok: false, error: 'not-found' };
    const prep = { url: null, image: null, sending: false, ready: false };
    prepared.set(m.W, prep);
    const meta = metaInfo(deps.meta);
    let thumbnail = null;
    if (!m.profile.incognito) {
      const id = m.W.tabs.activeId(), wc = m.W.tabs.wcOf(id);
      if (wc && !wc.isDestroyed() && require('./welcome-example').current(m.W)?.id !== id && !require('./safe-browsing').warningOf(wc)) {
        prep.url = sanitizePageUrl(wc.getURL());
        if (prep.url) {
          try {
            const captured = await capturePage(wc);
            if (wc.isDestroyed() || sanitizePageUrl(wc.getURL()) !== prep.url || m.W.tabs.activeId() !== id) throw new Error('Page changed');
            const size = captured.getSize();
            const full = size.width > MAX_CAPTURE_WIDTH ? captured.resize({ width: MAX_CAPTURE_WIDTH }) : captured;
            prep.image = full.toJPEG(82).toString('base64');
            if (prep.image.length > MAX_PAYLOAD_BYTES - 65536) prep.image = null;
            if (prep.image) thumbnail = 'data:image/jpeg;base64,' + (size.width > THUMB_WIDTH ? captured.resize({ width: THUMB_WIDTH }) : captured).toJPEG(74).toString('base64');
          } catch { prep.image = null; }
          if (wc.isDestroyed() || sanitizePageUrl(wc.getURL()) !== prep.url || m.W.tabs.activeId() !== id) { prep.url = null; prep.image = null; thumbnail = null; }
        }
      }
    }
    if (prepared.get(m.W) !== prep || !m.W.feedbackModal) return { ok: false, error: 'cancelled' };
    prep.ready = true;
    return { ok: true, ...meta, canScreenshot: !!prep.image, canAddress: !!prep.url, thumbnail };
  });
  ctx.handle('feedback:send', async (input, m) => {
    if (!shellSender(m) || !m.W.feedbackModal) return { ok: false, error: 'forbidden' };
    if (Object.keys(input).some(k => !['note', 'screenshot', 'address'].includes(k)) || typeof input.screenshot !== 'boolean' || typeof input.address !== 'boolean') return { ok: false, error: 'bad-input' };
    const cfg = loadConfig(), prep = prepared.get(m.W);
    if (!cfg.feedbackURL || !prep?.ready || prep.sending) return { ok: false, error: 'bad-input' };
    const built = buildPayload(input, prep, metaInfo(deps.meta), !!m.profile.incognito);
    if (!built.ok) return built;
    prep.sending = true;
    try {
      // main installs http.js's cookie-less dot-http fetch before registering these handlers.
      const res = await (deps.fetch || globalThis.fetch)(cfg.feedbackURL, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dot-feedback': cfg.feedbackKey || '' },
        body: built.body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      await res.body?.cancel();
      if (!res.ok || res.redirected) return { ok: false, error: 'api', message: "Couldn't send" };
      if (prepared.get(m.W) === prep) prepared.delete(m.W);
      return { ok: true };
    } catch { return { ok: false, error: 'api', message: "Couldn't send" }; }
    finally { prep.sending = false; }
  });
}
let captureOverride = null;
function _setCapture(fn) { captureOverride = typeof fn === 'function' ? fn : null; }
module.exports = { MAX_NOTE, MAX_PAYLOAD_BYTES, MAX_CAPTURE_WIDTH, metaInfo, configured, sanitizePageUrl, buildPayload, closeWindow, open, register, _setCapture };
