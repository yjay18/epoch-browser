// Owner-only media IPC and per-use private confirmation. No media authority is added to agents or MCP.
'use strict';
const crypto = require('node:crypto'), media = require('./media-ai');
const SENDERS = Object.freeze(['shell', 'settings', 'chat', 'dashboard', 'import', 'ghosts', 'lab', 'resume', 'recall', 'captions', 'read-player']);
const denied = message => ({ ok: false, error: 'bad-input', message });
function binary(value, max) {
  if (!(value instanceof Uint8Array || value instanceof ArrayBuffer)) return null;
  const size = value.byteLength;
  return size > 0 && size <= max ? Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value) : null;
}
function register(ctx) {
  const owners = new WeakMap();
  const own = wc => {
    const event = { sender: wc, senderFrame: wc?.mainFrame };
    return !!wc && !wc.isDestroyed() && ctx.windows().some(W => [W.shellView, W.navigationView, W.tabRail, W.sidebarView, W.panelBar, W.panelDivider, W.performanceView, W.panelFrame, W.readAloudView].some(v => v?.webContents === wc) || SENDERS.slice(1).some(k => W.tabs?.isInternalSender(event, k)));
  };
  require('./permissions').media.configure({ isTest: ctx.isTest, isInternal: wc => own(wc) || require('./visualizer').isListener(wc) });
  require('./settings-store').onAnyChange?.((_P, key) => {
    if (key !== 'aiFeatures' || require('./settings-store').aiOn()) return;
    for (const W of ctx.windows()) {
      const senders = [W.shellView?.webContents, W.dock?.webContents, W.readAloudView?.webContents, ...SENDERS.slice(1).flatMap(k => W.tabs?.internalContents(k) || [])];
      for (const sender of senders) if (sender) owners.get(sender)?.stop();
    }
  });
  function session(sender) {
    if (!owners.has(sender)) {
      const s = { tokens: new Map(), calls: new Set(), spoken: 0, generation: 0 };
      owners.set(sender, s);
      const stop = () => { s.generation++; s.stt?.stop(); s.stt = null; s.sttCtrl?.abort(); for (const c of s.calls) c.abort(); s.tokens.clear(); s.spoken = 0; s.capture = false; require('./permissions').media.disarmMic(sender); };
      sender.once('destroyed', stop); sender.on('did-start-navigation', (e, _url, inPlace, main) => { if ((e?.isMainFrame ?? main) && !(e?.isSameDocument ?? inPlace)) stop(); });
      s.stop = stop;
    }
    return owners.get(sender);
  }
  module.exports.active = sender => !!sender && (!!owners.get(sender)?.calls.size || !!owners.get(sender)?.capture);
  module.exports.privateUseAllowed = (sender, P, operation, value) => {
    const token = typeof value === 'string' && session(sender).tokens.get(value);
    return !P.incognito || require('./incognito').aiOn(P) && !!token && token.P === P && token.operation === operation && token.until >= Date.now();
  };
  ctx.handle('media:capabilities', (_p, { profile }) => ({ ok: true, ...media.mediaOptions(profile), symbols: { ...require('./data/media-symbols.json'), ...require('./data/voice-symbols.json') }, isTest: !!ctx.isTest }), SENDERS);
  const action = (operation, method) => async (p, meta) => {
    const { profile: P, sender, W } = meta, s = session(sender);
    const privateReader = operation === 'speak' && sender === W?.readAloudView?.webContents && require('./read-aloud').privateAllowed(W);
    if (P.incognito && (operation === 'generate-image' || operation === 'edit-image')) return denied('Images cannot be made in a private window');
    if (P.incognito && !privateReader) {
      const token = typeof p.confirmationToken === 'string' && s.tokens.get(p.confirmationToken);
      if (!require('./incognito').aiOn(P) || !token || token.P !== P || token.operation !== operation || token.until < Date.now()) return denied('Confirm this use in your private window');
    }
    const args = { ...p, isTest: !!ctx.isTest }; delete args.confirmationToken; delete args.signal;
    if (!require('./usage').FEATURES.includes(args.feature)) return denied('Choose a media feature');
    if (operation === 'transcribe') { args.audio = binary(p.audio, media.MAX_AUDIO); if (!args.audio) return denied('Audio must be 25 MB or less'); }
    if (operation === 'edit-image') { args.image = binary(p.image, media.MAX_IMAGE); if (!args.image) return denied('Images must be 20 MB or less'); if (p.mask !== undefined) { args.mask = binary(p.mask, media.MAX_IMAGE); if (!args.mask) return denied('Masks must be 20 MB or less'); } }
    if (operation === 'speak') { if (typeof p.text !== 'string' || p.text.length > 4000 || s.spoken + p.text.length > 200000) return denied('Speak up to 200,000 characters per session, in short chunks'); s.spoken += p.text.length; }
    const ctrl = new AbortController(); args.signal = ctrl.signal; s.calls.add(ctrl);
    try {
      const r = await media[method](P, args);
      if (r.ok) for (const k of ['audio', 'png']) if (Buffer.isBuffer(r[k])) r[k] = new Uint8Array(r[k]);
      return r;
    } catch { return { ok: false, error: 'api', message: 'The media request failed · try again' }; }
    finally { s.calls.delete(ctrl); }
  };
  ctx.handle('media:stt-start', async (p, { profile: P, sender }) => {
    const s = session(sender), generation = s.generation;
    if (!s.capture || s.stt || s.sttOpening || !module.exports.privateUseAllowed(sender, P, 'transcribe', p.confirmationToken)) return denied('Start microphone input first');
    s.sttOpening = true; const id = crypto.randomUUID(), ctrl = s.sttCtrl = new AbortController();
    const send = value => { if (!sender.isDestroyed() && generation === s.generation) sender.send('media:stt', { ...value, item_id: value.id, id }); };
    try {
      const result = await media.streamTranscription(P, { isTest: !!ctx.isTest, feature: 'voice', signal: ctrl.signal, segment: value => send(value), fallback: message => send({ fallback: true, message }), end: r => send({ ended: true, message: r.message }) });
      if (generation !== s.generation) { result.stop(); return { ok: false, error: 'aborted', message: 'Stopped' }; }
      if (!result.ok) return { ok: false, error: result.error, message: result.message };
      s.stt = result; s.sttId = id; s.sttToken = p.confirmationToken; return { ok: true, id, sampleRate: result.sampleRate };
    } finally { s.sttOpening = false; }
  }, ['chat', 'shell']);
  ctx.handle('media:stt-audio', (p, { profile: P, sender }) => {
    const s = session(sender), b = binary(p.audio, 48000);
    if (!s.capture || p.id !== s.sttId || !s.stt || !b || b.length % 2 || !module.exports.privateUseAllowed(sender, P, 'transcribe', s.sttToken)) { s.stt?.stop(); return denied('Start microphone input first'); }
    const ok = s.stt.append(b); return s.stt.active ? { ok } : { ok: true, fallback: true };
  }, ['chat', 'shell']);
  ctx.handle('media:stt-commit', async (p, { sender }) => { const s = session(sender); if (p.id !== s.sttId || !s.stt) return denied('Start microphone input first'); if (p.drain === true) return s.stt.finish(); s.stt.commit(); return { ok: true }; }, ['chat', 'shell']);
  ctx.handle('media:stt-stop', (p, { sender }) => { const s = session(sender); if (p.id === s.sttId) { s.stt?.stop(); s.stt = null; s.sttId = null; } return { ok: true }; }, ['chat', 'shell']);
  ctx.handle('media:transcribe', action('transcribe', 'transcribe'), SENDERS);
  ctx.handle('media:speak', action('speak', 'speak'), SENDERS);
  ctx.handle('media:see', action('see', 'see'), SENDERS);
  ctx.handle('media:generate-image', action('generate-image', 'generateImage'), SENDERS);
  ctx.handle('media:edit-image', action('edit-image', 'editImage'), SENDERS);
  ctx.handle('media:arm-mic', async (p, { profile, sender }) => {
    if (profile.incognito) {
      const token = typeof p.confirmationToken === 'string' && session(sender).tokens.get(p.confirmationToken);
      if (!require('./incognito').aiOn(profile) || !token || token.P !== profile || token.operation !== 'transcribe' || token.until < Date.now()) return denied('Confirm this use in your private window');
    }
    const s = session(sender), r = await media.armMic(sender, 5000); if (r.ok) s.capture = true; return r;
  }, SENDERS);
  // The §50 confirmation is a main-owned bar card. Tokens never pass through page content and end on Stop/navigation.
  ctx.handle('media:confirm', async ({ operation }, { profile: P, W, sender }) => {
    if (!['transcribe', 'speak', 'see'].includes(operation)) return denied('Choose a media action');
    if (!P.incognito || operation === 'speak' && sender === W?.readAloudView?.webContents && require('./read-aloud').privateAllowed(W)) return { ok: true, confirmationToken: null };
    if (!require('./incognito').aiOn(P)) return denied('Turn on AI for this private window first');
    const s = session(sender), url = sender.getURL(), generation = s.generation;
    if (!await require('./page-selection').confirmPrivate(ctx, W, { origin: 'Voice and images', text: 'Use this private content with AI for this session?', label: 'Allow once' })) return denied('Cancelled');
    if (sender.isDestroyed() || s.generation !== generation || sender.getURL() !== url || !require('./incognito').aiOn(P)) return denied('Confirm again');
    const confirmationToken = crypto.randomBytes(24).toString('hex');
    for (const [key, token] of s.tokens) if (token.until < Date.now() || token.operation === operation) s.tokens.delete(key);
    s.tokens.set(confirmationToken, { P, operation, until: Date.now() + 30 * 60 * 1000 });
    return { ok: true, confirmationToken };
  }, SENDERS);
  ctx.handle('media:stop', (_p, { sender }) => { require('./voice-realtime').stopSender(sender); session(sender).stop(); return { ok: true }; }, SENDERS);
}
module.exports = { register, binary, SENDERS };
