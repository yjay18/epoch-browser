// Chat-only Realtime authority. Call ids, tools, transcript ids and budgets are bound to one main-frame renderer.
'use strict';
const media = require('./media-ai');
const owners = new WeakMap();
const bad = message => ({ ok: false, error: 'bad-input', message });
async function stopSender(sender) {
  const s = owners.get(sender); if (!s) return;
  owners.delete(sender); s.ctrl.abort(); clearTimeout(s.pending?.timer); clearTimeout(s.closing); clearTimeout(s.hidden); clearInterval(s.caps);
  for (const [event, fn] of s.senderListeners) sender.removeListener(event, fn);
  for (const [event, fn] of s.listeners) s.W.win.removeListener(event, fn);
  if (s.callId) await media.realtimeHangup(s.P, { callId: s.callId });
}
function register(ctx) {
  function live(sender, id) { const s = owners.get(sender); return s && s.callId && s.callId === id && !s.ctrl.signal.aborted ? s : null; }
  const notifyStop = async (sender, message) => { if (!sender.isDestroyed()) sender.send('voice:realtime-ended', { callId: owners.get(sender)?.callId, message }); await stopSender(sender); };
  ctx.handle('media:realtime-connect', async ({ sdp, chatId, transcribeToken, speakToken, expectedModel }, meta) => {
    const { sender, profile: P, W } = meta;
    if (P.incognito && (!require('./media-ipc').privateUseAllowed(sender, P, 'transcribe', transcribeToken) || !require('./media-ipc').privateUseAllowed(sender, P, 'speak', speakToken))) return bad('Confirm this private voice session');
    const caps = media.mediaOptions(P), mode = caps.voiceMode;
    const model = mode === 'live' ? caps.liveModel : caps.realtimeModel;
    if (expectedModel !== undefined && expectedModel !== model) return bad('Voice settings changed');
    if (!model) return { ok: false, error: 'no-key', message: 'Add an OpenAI or Gemini key in Settings › AI' };
    const provider = require('./media-config').provider(model);
    const validOffer = model === 'gemini-live-1' ? sdp === undefined : typeof sdp === 'string' && sdp.length <= 128 * 1024 && /^v=0\r?\n/.test(sdp) && !sdp.includes('\0');
    if (!validOffer || chatId !== undefined && (typeof chatId !== 'string' || !/^[a-f0-9]{16}$/.test(chatId))) return bad('Choose a valid voice session');
    // Revoke the previous owner synchronously, even while its provider hangup is in flight.
    void stopSender(sender);
    const s = { P, W, provider, model, mode, ctrl: new AbortController(), callId: null, chatId, transcribeToken, speakToken,
      store: Promise.resolve(), messages: new Map(), tools: new Set(), pending: null, listeners: [], senderListeners: [],
      state: { tabTainted: false, dashboardTainted: false, viewTainted: false } };
    owners.set(sender, s);
    const end = () => notifyStop(sender, 'Voice mode ended');
    sender.once('destroyed', end); sender.once('did-start-navigation', end); s.senderListeners.push(['destroyed', end], ['did-start-navigation', end]);
    const hide = () => { if (!sender.isDestroyed()) sender.send('voice:realtime-visibility', { visible: false }); clearTimeout(s.hidden); s.hidden = setTimeout(() => notifyStop(sender, 'Voice mode stopped while hidden'), 60000); s.hidden.unref?.(); };
    const show = () => { clearTimeout(s.hidden); s.hidden = null; if (!sender.isDestroyed()) sender.send('voice:realtime-visibility', { visible: true }); };
    for (const [event, fn] of [['hide', hide], ['minimize', hide], ['show', show], ['restore', show], ['closed', end]]) { W.win.on(event, fn); s.listeners.push([event, fn]); }
    let result;
    try {
      const onEnd = message => { if (owners.get(sender) === s) return notifyStop(sender, message); };
      result = ctx.isTest ? await media._realtimeFixture(P, { onEnd })
        : await media.realtimeConnect(P, { sdp, expectedModel: model, feature: 'voice', signal: s.ctrl.signal, onEnd, callbacks: geminiCallbacks(s, meta, onEnd) });
      if (s.ctrl.signal.aborted || owners.get(sender) !== s) { if (result.ok) await media.realtimeHangup(P, result); return bad('Stopped'); }
      if (!result.ok) { await stopSender(sender); return result; }
      s.callId = result.callId; s.model = result.model;

      return result;
    } catch { if (owners.get(sender) === s) await stopSender(sender); return { ok: false, error: 'api', message: 'Realtime could not connect' }; }
  }, 'chat');
  ctx.handle('media:realtime-hangup', async ({ callId, closing }, { sender }) => {
    const s = live(sender, callId);
    if (!s) return bad('That call ended');
    if (closing === true && s.mode === 'live') {
      // Revoke tool authority immediately. Only final usage can arrive during the short drain.
      s.pending = null;
      s.closing ||= setTimeout(() => { if (owners.get(sender) === s) void stopSender(sender); }, 3000);
    } else await stopSender(sender);
    return { ok: true };
  }, 'chat');
  const webRTC = s => s && s.model !== 'gemini-live-1';
  function authorised(s, sender) {
    if (!s || s.ctrl.signal.aborted || owners.get(sender) !== s || !require('./settings-store').aiOn()) return false;
    const ipc = require('./media-ipc');
    return !s.P.incognito || ipc.privateUseAllowed(sender, s.P, 'transcribe', s.transcribeToken)
      && ipc.privateUseAllowed(sender, s.P, 'speak', s.speakToken);
  }
  ctx.handle('media:realtime-audio', ({ callId, audio, activity }, { sender }) => {
    const s = live(sender, callId);
    if (s?.model !== 'gemini-live-1' || s.hidden && activity !== false || !authorised(s, sender)) return bad('That call ended');
    if (activity !== undefined && audio !== undefined) return bad('Choose a voice packet');
    return media.realtimeAudio(s.P, callId, require('./media-ipc').binary(audio, 32000), activity);
  }, 'chat');
  async function saveCost(s, sender, result) {
    if (result.ok && s.lastAssistant && result.usd > (s.lastUsd || 0)) {
      const a = s.lastAssistant;
      a.usd = (a.usd || 0) + result.usd - (s.lastUsd || 0);
      const stored = await require('./chat-store').of(s.P).voiceMessage({ chatId: s.chatId, role: 'assistant', text: a.text, messageId: a.messageId, realtime: true, model: s.model, usd: a.usd, tainted: s.state.tabTainted || s.state.dashboardTainted, broadcast: false });
      s.lastUsd = result.usd;
      if (stored.ok && owners.get(sender) === s && !sender.isDestroyed()) sender.send('chat:update', { kind: 'voice-transcript', ...stored });
    }
  }
  ctx.handle('media:realtime-usage', async (p, { sender }) => {
    const s = live(sender, p.callId); if (!webRTC(s) || !authorised(s, sender)) return bad('That call ended');
    const result = await media.realtimeUsage(s.P, p);
    s.store = s.store.then(() => saveCost(s, sender, result));
    await s.store;
    if (!result.ok && owners.get(sender) === s) await notifyStop(sender, result.message);
    return result;
  }, 'chat');
  ctx.handle('media:realtime-heartbeat', (p, { sender }) => { const s = live(sender, p.callId); return authorised(s, sender) ? media.realtimeHeartbeat(s.P, p) : bad('That call ended'); }, 'chat');
  ctx.handle('media:realtime-visible', ({ visible }, { sender }) => {
    const s = owners.get(sender); if (!s || typeof visible !== 'boolean') return bad('That call ended');
    clearTimeout(s.hidden); s.hidden = null; if (!visible) { s.hidden = setTimeout(() => notifyStop(sender, 'Voice mode stopped while hidden'), 60000); s.hidden.unref?.(); }
    return { ok: true };
  }, 'chat');
  ctx.handle('media:realtime-transcript', (p, { sender }) => {
    const s = live(sender, p.callId);
    if (!webRTC(s) || s.closing || !authorised(s, sender)) return bad('That call ended');
    s.store = s.store.then(() => transcript(s, sender, p));
    return s.store;
  }, 'chat');
  async function transcript(s, sender, p) {
    if (!s || !['user', 'assistant'].includes(p.role) || typeof p.itemId !== 'string' || !p.itemId || p.itemId.length > 180 || typeof p.text !== 'string' || !p.text.trim() || p.text.length > 64000 || typeof p.done !== 'boolean' || s.messages.size >= 2000) return bad('Choose a short voice transcript');
    p = { ...p, text: require('./media-text').redact(p.text) };
    const key = p.role + ':' + p.itemId;
    const r = await require('./chat-store').of(s.P).voiceMessage({ chatId: s.chatId, messageId: s.messages.get(key), role: p.role, text: p.text, done: p.done, realtime: true, model: s.model, tainted: s.state.tabTainted || s.state.dashboardTainted, broadcast: false });
    if (r.ok) { s.chatId = r.chatId; s.messages.set(key, r.messageId); if (p.role === 'assistant') s.lastAssistant = { text: p.text, messageId: r.messageId }; if (owners.get(sender) === s && !sender.isDestroyed()) sender.send('chat:update', { kind: 'voice-transcript', ...r }); } return r;
  }
  async function execute(s, plan, tapped) {
    if (s.closing || s.ctrl.signal.aborted || !ctx.useWindow(s.P, s.W)) return bad('That call ended');
    if (plan.name === 'browser_command') return require('./voice-command').execute({ token: plan.token, tapped }, plan.meta);
    const result = await ctx.runVoiceAgent(s.W, plan.args.goal, true);
    Object.assign(s.state, { tabTainted: true, dashboardTainted: true, viewTainted: true });
    return { ok: result.ok === true, summary: require('./media-text').redact(String(result.summary || result.message || 'Task ended').slice(0, 20000)), untrusted: true };
  }
  ctx.handle('media:realtime-tool', async (p, meta) => {
    const s = live(meta.sender, p.callId);
    if (!webRTC(s) || s.closing || !authorised(s, meta.sender)) return bad('That call ended');
    if (s.model === 'gemini-live-duplex-1' && p.name === 'ask_agent') return bad('Unknown voice tool');
    const result = await tool(s, p, meta);
    return s.mode === 'live' && !result.needsTap ? toolResponse(result) : result;
  }, 'chat');
  async function tool(s, { toolId, name, args }, meta) {
    if (!s || typeof toolId !== 'string' || !toolId || toolId.length > 180 || s.tools.has(toolId) || s.tools.size >= 2000 || !args || typeof args !== 'object' || Array.isArray(args)) return bad('Choose a voice tool');
    s.tools.add(toolId);
    if (s.pending && s.pending.until < Date.now()) { clearTimeout(s.pending.timer); s.pending = null; }
    if (s.pending) return bad('Wait for the owner’s tap');
    if (name === 'read_page' && !Object.keys(args).length) {
      try {
        const read = require('./page-context').session({ tabs: s.W.tabs, enabled: () => require('./settings-store').of(s.P).get('chat').readPages, incognito: !!s.P.incognito,
          readSource: require('./agent').READ_PAGE_JS, signal: s.ctrl.signal, maxReads: 1, safetyStart: require('./safe-browsing').warningVersion(), onRead: () => { Object.assign(s.state, { tabTainted: true, dashboardTainted: true, viewTainted: true }); } });
        const r = await read.call({}, { privateConfirmed: !!s.P.incognito }); return { ok: true, untrusted: true, untrusted_page_data: { text: require('./media-text').redact(r.page.text.slice(0, 20000)), title: require('./media-text').redact(String(r.page.title || '').slice(0, 200)) } };
      } catch { return bad('This page cannot be read'); }
    }
    if (!['browser_command', 'ask_agent'].includes(name)) return bad('Unknown voice tool');
    const field = name === 'browser_command' ? 'utterance' : 'goal';
    if (Object.keys(args).length !== 1 || typeof args[field] !== 'string' || !args[field].trim() || args[field].length > 4000 || require('./history').KEYISH.test(args[field])) return bad('Choose a short voice command');
    const plan = { name, args, meta, toolId };
    if (name === 'browser_command') {
      const prepared = require('./voice-command').prepare({ text: args.utterance }, meta);
      if (!prepared.ok) return prepared;
      // Browser commands cannot silently promote a model's unknown utterance into an agent goal.
      if (!['command', 'navigate', 'search', 'close-tabs', 'ignore'].includes(prepared.route.kind)) return bad(s.model === 'gemini-live-duplex-1' ? 'Unsupported browser command' : 'Use ask_agent for that request');
      plan.token = prepared.token;
      if (!prepared.route.destructive && !s.state.tabTainted) return execute(s, plan, false);
    }
    const token = require('node:crypto').randomUUID(); s.pending = { ...plan, tokenId: token, until: Date.now() + (s.model === 'gemini-live-duplex-1' ? 12000 : 60000) };
    return { ok: true, needsTap: true, token, text: args[field] };
  }
  function geminiCallbacks(s, meta, end) {
    const { sender } = meta;
    const output = value => {
      if (owners.get(sender) === s && !sender.isDestroyed() && !(s.hidden && value.audio))
        sender.send('voice:realtime-output', { callId: s.callId, ...value });
    };
    const enqueue = operation => {
      s.store = s.store.then(operation).catch(() => end('Voice transcript unavailable'));
    };
    function cancel(id) {
      if (s.pending?.toolId !== id) return;
      clearTimeout(s.pending.timer); s.pending = null; output({ pending: null });
    }
    return {
      output, cancel,
      transcript: p => enqueue(() => transcript(s, sender, p)),
      cost(usd) { output({ usd }); enqueue(() => saveCost(s, sender, { ok: true, usd })); },
      async tool(request, active, reply) {
        if (!authorised(s, sender)) return end('Voice mode ended');
        if (s.running) {
          if (s.tools.size < 2000) s.tools.add(request.toolId);
          return reply(bad('Wait for the current tool'));
        }
        const work = tool(s, request, meta);
        s.running = true;
        let result;
        try { result = await work; } finally { s.running = false; }
        if (!active() || !authorised(s, sender)) return;
        if (!result.needsTap) return reply(toolResponse(result));
        const plan = s.pending;
        plan.reply = reply;
        plan.timer = setTimeout(() => { cancel(plan.toolId); reply(bad('That command expired')); }, 60000);
        plan.timer.unref?.();
        output({ pending: { text: result.text, token: result.token } });
      }
    };
  }
  function toolResponse(result) {
    if (result.untrusted_page_data) return result;
    return { ok: result.ok === true, untrusted: true,
      summary: require('./media-text').redact(String(result.summary || result.message || '').slice(0, 20000)) };
  }
  ctx.handle('media:realtime-tool-confirm', async ({ callId, token, allow }, { sender }) => {
    const s = live(sender, callId), plan = s?.pending;
    if (typeof allow !== 'boolean' || !plan || plan.tokenId !== token || plan.until < Date.now()) return bad('That command expired');
    if (!authorised(s, sender)) return bad('That call ended');
    s.pending = null; clearTimeout(plan.timer);
    if (webRTC(s)) {
      const result = allow ? await execute(s, plan, true) : bad('Owner declined');
      return s.mode === 'live' ? toolResponse(result) : result;
    }
    if (!plan.reply) return bad('That command expired');
    s.running = true;
    try {
      const result = allow ? await execute(s, plan, true) : bad('Owner declined');
      plan.reply(toolResponse(result));
    } catch { plan.reply(bad('The tool could not run')); }
    finally { s.running = false; }
    return { ok: true };
  }, 'chat');
}
module.exports = { register, stopSender, active: sender => !!sender && owners.has(sender) };
