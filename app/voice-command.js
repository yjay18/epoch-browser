// Speech routing is deterministic. Only owner surfaces can prepare/execute a plan; models cannot confirm one.
'use strict';
(function (root) {
  function routeUtterance(raw, ctx = {}) {
    if (typeof raw !== 'string' || raw.length > 4000) return { kind: 'ignore' };
    const text = raw.replace(/\s+/g, ' ').trim(), q = text.toLowerCase().replace(/[.!?]+$/, '');
    if (!q || !/[\p{L}\p{N}]/u.test(q) || /^(?:\[.*\]|\(.*\)|uh+|um+|hmm+|silence|noise|thank you for watching)$/i.test(q)) return { kind: 'ignore' };
    const commands = { 'new tab': '/new', 'open a new tab': '/new', 'close this tab': '/close', 'close tab': '/close', 'go back': 'back', 'go forward': 'forward', 'open settings': '/settings', 'reopen closed tab': '/reopen', 'mute this tab': '/mute', 'unmute this tab': '/unmute', 'reload this page': '/reload', 'read aloud': '/read aloud' };
    if (commands[q]) return { kind: 'command', command: commands[q], text, destructive: commands[q] === '/close', needsConfirmation: commands[q] === '/close' };
    let m = /^close all (.+?) tabs$/.exec(q);
    if (m) {
      const words = m[1].split(' '), ids = (ctx.tabs || []).filter(t => words.every(w => (String(t.title || '') + ' ' + String(t.url || '')).toLowerCase().includes(w))).map(t => t.id);
      return { kind: 'close-tabs', text, ids, destructive: true, needsConfirmation: ids.length > 0 };
    }
    m = /^switch to (.+?)(?: space)?$/i.exec(text.replace(/[.!?]+$/, ''));
    if (m) return { kind: 'command', command: '/space ' + m[1], text };
    m = /^open (\S+\.[a-z]{2,}(?:\/\S*)?)$/i.exec(text.replace(/[.!?]+$/, ''));
    if (m && !/[@\s]/.test(m[1])) return { kind: 'navigate', input: m[1], text };
    m = /^search for (.+)$/i.exec(text);
    if (m) return { kind: 'search', input: m[1], text };
    if (/^(?:what(?:'s| is) this page about|summari[sz]e (?:this|this page)|explain this page|read this page to me)$/i.test(q)) return { kind: 'page', text };
    return { kind: 'agent', goal: text, text };
  }
  if (typeof module === 'object') module.exports = { routeUtterance, register, input }; else root.EpochVoiceCommand = { routeUtterance };
  function input(W, e, i) {
    if (!W?.shellView || W.win.isDestroyed()) return;
    const saved = require('./settings-store').of(W.profile).get('shortcuts'), shortcuts = require('./shortcuts');
    const event = { key: i.key, code: i.code, altKey: i.alt, ctrlKey: i.control, metaKey: i.meta, shiftKey: i.shift };
    let match; try { match = shortcuts.match(event, saved, process.platform); } catch {}
    const held = W.voiceHeld;
    if (i.type === 'keyDown' && match === '/talk') {
      e.preventDefault(); if (i.isAutoRepeat || held) return;
      W.voiceHeld = true; W.voiceHeldCode = i.code;
      const blur = () => { W.voiceHeld = false; W.shellView.webContents.send('voice:push', { cancel: true }); };
      W.win.removeListener('blur', W.voiceBlur || (() => {})); W.voiceBlur = blur; W.win.once('blur', blur);
      W.shellView.webContents.focus();
      W.shellView.webContents.send('voice:push', { start: true });
    } else if (i.type === 'keyUp' && held && (i.code === W.voiceHeldCode || !i.alt && !i.meta && !i.control)) {
      e.preventDefault(); W.voiceHeld = false; W.shellView.webContents.send('voice:push', { start: false });
    }
  }
  function register(ctx) {
    const { playbackSettings } = require('./media-config');
    require('./settings-store').onAnyChange((P, key, value) => { if (key === 'media') ctx.forProfile?.(P)?.sendTo?.('chat', 'voice:settings', { settings: playbackSettings(value) }); });
    const plans = new WeakMap();
    const bad = message => ({ ok: false, error: 'bad-input', message });
    const snapshot = W => ({ active: W.tabs.activeId(), tabs: W.tabs.list().tabs.map(t => ({ id: t.id, url: t.url, title: t.title })) });
    const prepare = ({ text }, { W, sender }) => {
      if (typeof text !== 'string' || text.length > 4000 || require('./history').KEYISH.test(text)) return bad('Choose a short voice command');
      const current = snapshot(W), route = routeUtterance(text, current), token = require('node:crypto').randomUUID();
      plans.set(sender, { route, token, current, W, until: Date.now() + 60000 });
      return { ok: true, route, token };
    };
    const execute = async ({ token, tapped }, { W, sender, profile: P }) => {
      const plan = plans.get(sender); plans.delete(sender);
      if (!plan || plan.W !== W || plan.token !== token || plan.until < Date.now()) return bad('Say it again');
      const r = plan.route;
      if (r.needsConfirmation && tapped !== true) return bad('Tap to confirm');
      if (r.destructive && JSON.stringify(snapshot(W)) !== JSON.stringify(plan.current)) return bad('The tabs changed · say it again');
      if (r.kind === 'ignore') return { ok: true, summary: 'Nothing to run' };
      if (r.kind === 'close-tabs') {
        if (!r.ids.length) return { ok: true, summary: 'No matching tabs' };
        const edits = require('./tab-actions').chatTurn(P, W.tabs, { tainted: () => true, confirm: async () => tapped === true });
        const result = await edits.call('close_tabs', { ids: r.ids }); edits.keep();
        return { ...result, summary: 'Closed ' + result.closed + ' tabs' };
      }
      if (r.kind === 'navigate' || r.kind === 'search') {
        const value = r.kind === 'search' ? require('./settings-store').of(P).searchTemplate().replace('%s', encodeURIComponent(r.input)) : r.input;
        const n = require('./tabs').normalizeInput(value, { search: require('./settings-store').of(P).searchTemplate() });
        if (!n.ok || !/^https?:/.test(n.url)) return bad('Choose a web address');
        return { ok: !!W.tabs.navigate(W.tabs.activeId(), n.url), summary: r.kind === 'search' ? 'Searching for ' + r.input : 'Opened ' + r.input };
      }
      if (r.kind === 'command' && ['back', 'forward'].includes(r.command)) return { ok: !!W.tabs[r.command](W.tabs.activeId()), summary: r.text };
      if (r.kind === 'page') { await ctx.openVoiceChat(W); return require('./chat-store').of(P).barSend('@page ' + r.text, W.tabs); }
      const result = await require('./command-sources').inShell(P, r.kind === 'agent' ? '/do ' + r.goal : r.command);
      if (r.kind === 'agent') {
        await ctx.openVoiceChat(W);
        const user = await require('./chat-store').of(P).voiceMessage({ role: 'user', text: r.text });
        const last = await require('./chat-store').of(P).voiceMessage({ chatId: user.chatId, role: 'assistant', tainted: true, text: result.summary || result.answer || result.message || (result.ok ? 'Task finished' : 'Task stopped') });
        return { ...result, chatId: last.chatId };
      }
      return { ...result, summary: result.summary || r.text };
    };
    Object.assign(module.exports, { prepare, execute });
    ctx.handle('voice:prepare', prepare, ['shell', 'chat']); ctx.handle('voice:execute', execute, ['shell', 'chat']);
    ctx.handle('voice:dictation', async (_p, { W, sender }) => {
      if (!require('./dictation').capability().supported) return bad('Turn on Dictation in System Settings › Keyboard');
      sender.focus(); await sender.executeJavaScript("document.getElementById('cmd').focus();true");
      try { require('electron').Menu.sendActionToFirstResponder('startDictation:'); return { ok: true }; } catch { return bad(require('./dictation').HELP); }
    });
    ctx.handle('voice:state', (_p, { profile }) => ({ ok: true, settings: playbackSettings(require('./settings-store').of(profile).get('media')), dictation: require('./dictation').capability().supported, realtime: !!require('./media-ai').capabilities(profile).realtime }), ['shell', 'chat']);
    ctx.handle('voice:engine', ({ engine }, { profile: P }) => {
      if (!['standard', 'realtime', 'live'].includes(engine)) return bad('Choose a voice engine');
      if (engine !== 'standard' && !require('./media-ai').capabilities(P).realtime) return { ok: false, error: 'no-key', message: 'Add an OpenAI or Gemini key in Settings › AI' };
      const result = require('./settings-store').of(P).set('media.voiceEngine', engine);
      return result.ok ? { ok: true, value: playbackSettings(result.value) } : result;
    }, 'chat');
  }
})(typeof window === 'undefined' ? globalThis : window);
