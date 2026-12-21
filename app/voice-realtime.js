// Chat-only Realtime authority. Call ids, tools, transcript ids and budgets are bound to one main-frame renderer.
'use strict';
const media = require('./media-ai');
const owners = new WeakMap();
const bad = message => ({ ok: false, error: 'bad-input', message });
async function stopSender(sender) {
  const s = owners.get(sender); if (!s) return;
  owners.delete(sender); s.ctrl.abort(); clearTimeout(s.limit); clearTimeout(s.hidden); clearInterval(s.caps);
  for (const [event, fn] of s.senderListeners) sender.removeListener(event, fn);
  for (const [event, fn] of s.listeners) s.W.win.removeListener(event, fn);
  if (s.callId) await media.realtimeHangup(s.P, { callId: s.callId });
}
function register(ctx) {
  function live(sender, id) { const s = owners.get(sender); return s && s.callId === id && !s.ctrl.signal.aborted ? s : null; }
  const notifyStop = async (sender, message) => { if (!sender.isDestroyed()) sender.send('voice:realtime-ended', { message }); await stopSender(sender); };
  ctx.handle('media:realtime-connect', async ({ sdp, chatId, transcribeToken, speakToken }, { sender, profile: P, W }) => {
    if (P.incognito && (!require('./media-ipc').privateUseAllowed(sender, P, 'transcribe', transcribeToken) || !require('./media-ipc').privateUseAllowed(sender, P, 'speak', speakToken))) return bad('Confirm this private voice session');
    if (typeof sdp !== 'string' || sdp.length > 128 * 1024 || !/^v=0\r?\n/.test(sdp) || chatId !== undefined && (typeof chatId !== 'string' || !/^[a-f0-9]{16}$/.test(chatId))) return bad('Choose a valid voice session');
    if (!media.capabilities(P).realtime) return { ok: false, error: 'no-key', message: 'Add an OpenAI key in Settings › AI' };
    await stopSender(sender);
    const settings = require('./settings-store').of(P).get('media'), s = { P, W, ctrl: new AbortController(), callId: null, chatId, messages: new Map(), tools: new Set(), pending: null, listeners: [], senderListeners: [], state: { tabTainted: false, dashboardTainted: false, viewTainted: false } };
    owners.set(sender, s);
    const end = () => notifyStop(sender, 'Voice mode ended');
    sender.once('destroyed', end); sender.once('did-start-navigation', end); s.senderListeners.push(['destroyed', end], ['did-start-navigation', end]);
    const hide = () => { if (!sender.isDestroyed()) sender.send('voice:realtime-visibility', { visible: false }); clearTimeout(s.hidden); s.hidden = setTimeout(() => notifyStop(sender, 'Voice mode stopped while hidden'), 60000); s.hidden.unref?.(); };
    const show = () => { clearTimeout(s.hidden); if (!sender.isDestroyed()) sender.send('voice:realtime-visibility', { visible: true }); };
    for (const [event, fn] of [['hide', hide], ['minimize', hide], ['show', show], ['restore', show], ['closed', end]]) { W.win.on(event, fn); s.listeners.push([event, fn]); }
    let result;
    try {
      result = ctx.isTest ? await media._realtimeFixture(P, { onEnd: message => { if (owners.get(sender) === s) return notifyStop(sender, message); } }) : await media.realtimeConnect(P, { sdp, feature: 'voice', signal: s.ctrl.signal, onEnd: message => { if (owners.get(sender) === s) return notifyStop(sender, message); } });
      if (s.ctrl.signal.aborted || owners.get(sender) !== s) { if (result.ok) await media.realtimeHangup(P, result); return bad('Stopped'); }
      if (!result.ok) { await stopSender(sender); return result; }
      s.callId = result.callId; s.model = settings.realtimeModel;

      return result;
    } catch { await stopSender(sender); return { ok: false, error: 'api', message: 'Realtime could not connect' }; }
  }, 'chat');
  ctx.handle('media:realtime-hangup', async ({ callId }, { sender }) => { if (!live(sender, callId)) return bad('That call ended'); await stopSender(sender); return { ok: true }; }, 'chat');
  ctx.handle('media:realtime-usage', async (p, { sender }) => {
    const s = live(sender, p.callId); if (!s) return bad('That call ended');
    const result = await media.realtimeUsage(s.P, p);
    if (result.ok && s.lastAssistant && result.usd > (s.lastUsd || 0)) {
      const a = s.lastAssistant;
      const stored = await require('./chat-store').of(s.P).voiceMessage({ chatId: s.chatId, role: 'assistant', text: a.text, messageId: a.messageId, realtime: true, model: s.model, usd: result.usd - (s.lastUsd || 0), tainted: s.state.tabTainted || s.state.dashboardTainted, broadcast: false });
      s.lastUsd = result.usd;
      if (stored.ok && !sender.isDestroyed()) sender.send('chat:update', { kind: 'voice-transcript', ...stored });
    }
    if (!result.ok && owners.get(sender) === s) await notifyStop(sender, result.message);
    return result;
  }, 'chat');
  ctx.handle('media:realtime-heartbeat', (p, { sender }) => { const s = live(sender, p.callId); return s ? media.realtimeHeartbeat(s.P, p) : bad('That call ended'); }, 'chat');
  ctx.handle('media:realtime-visible', ({ visible }, { sender }) => {
    const s = owners.get(sender); if (!s || typeof visible !== 'boolean') return bad('That call ended');
    clearTimeout(s.hidden); if (!visible) { s.hidden = setTimeout(() => notifyStop(sender, 'Voice mode stopped while hidden'), 60000); s.hidden.unref?.(); }
    return { ok: true };
  }, 'chat');
  ctx.handle('media:realtime-transcript', async (p, { sender }) => {
    const s = live(sender, p.callId);
    if (!s || !['user', 'assistant'].includes(p.role) || typeof p.itemId !== 'string' || !p.itemId || p.itemId.length > 180 || typeof p.text !== 'string' || !p.text.trim() || p.text.length > 64000 || typeof p.done !== 'boolean' || s.messages.size >= 2000) return bad('Choose a short voice transcript');
    p = { ...p, text: require('./media-text').redact(p.text) };
    const key = p.role + ':' + p.itemId;
    const r = await require('./chat-store').of(s.P).voiceMessage({ chatId: s.chatId, messageId: s.messages.get(key), role: p.role, text: p.text, done: p.done, realtime: true, model: s.model, tainted: s.state.tabTainted || s.state.dashboardTainted, broadcast: false });
    if (r.ok) { s.chatId = r.chatId; s.messages.set(key, r.messageId); if (p.role === 'assistant') s.lastAssistant = { text: p.text, messageId: r.messageId }; if (!sender.isDestroyed()) sender.send('chat:update', { kind: 'voice-transcript', ...r }); } return r;
  }, 'chat');
  async function execute(s, plan, tapped) {
    if (s.ctrl.signal.aborted || !ctx.useWindow(s.P, s.W)) return bad('That call ended');
    if (plan.name === 'browser_command') return require('./voice-command').execute({ token: plan.token, tapped }, plan.meta);
    const result = await ctx.runVoiceAgent(s.W, plan.args.goal, true);
    Object.assign(s.state, { tabTainted: true, dashboardTainted: true, viewTainted: true });
    return { ok: result.ok === true, summary: require('./media-text').redact(String(result.summary || result.message || 'Task ended').slice(0, 20000)), untrusted: true };
  }
  ctx.handle('media:realtime-tool', async ({ callId, toolId, name, args }, meta) => {
    const { sender } = meta, s = live(sender, callId);
    if (!s || typeof toolId !== 'string' || toolId.length > 180 || s.tools.has(toolId) || s.tools.size >= 2000 || !args || typeof args !== 'object' || Array.isArray(args)) return bad('Choose a voice tool');
    s.tools.add(toolId);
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
    const plan = { name, args, meta };
    if (name === 'browser_command') {
      const prepared = require('./voice-command').prepare({ text: args.utterance }, meta);
      if (!prepared.ok) return prepared;
      // Browser commands cannot silently promote a model's unknown utterance into an agent goal.
      if (!['command', 'navigate', 'search', 'close-tabs', 'ignore'].includes(prepared.route.kind)) return bad('Use ask_agent for that request');
      plan.token = prepared.token;
      if (!prepared.route.destructive && !s.state.tabTainted) return execute(s, plan, false);
    }
    const token = require('node:crypto').randomUUID(); s.pending = { ...plan, tokenId: token, until: Date.now() + 60000 };
    return { ok: true, needsTap: true, token, text: args[field] };
  }, 'chat');
  ctx.handle('media:realtime-tool-confirm', async ({ callId, token, allow }, { sender }) => {
    const s = live(sender, callId), plan = s?.pending;
    if (typeof allow !== 'boolean' || !plan || plan.tokenId !== token || plan.until < Date.now()) return bad('That command expired');
    s.pending = null; return allow ? execute(s, plan, true) : bad('Owner declined');
  }, 'chat');
}
module.exports = { register, stopSender, active: sender => !!sender && owners.has(sender) };
