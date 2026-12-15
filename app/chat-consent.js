// Turn-bound owner decisions. Only chat-store's checked chat sender can settle a waiting card.
'use strict';
const { randomUUID } = require('node:crypto');
const DECLINED = 'Owner declined; do not retry this action on this target in this turn';
const INSTRUCTIONS = 'Restyle context and CSS drafts need no card; the owner decides with Keep, Undo or Compare in the bar. For other actions not explicitly requested, call the tool: Epoch shows a Yes/No card inside your reply and waits for the owner. Never ask the owner to type a permission phrase or find a separate prompt. An owner note that arrives mid-task overrides the current plan. A decline is final for that action and target this turn.';
const text = value => String(value || '').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 1200).trim();
const quote = value => '“' + text(value).replace(/\s+/g, ' ').trim().slice(0, 160) + '”'; // page or model words, set apart and capped
const detail = value => String(value || '').slice(0, 70000);
const host = value => { try { return new URL('https://' + value).host === value ? value : ''; } catch { return ''; } };
const icon = value => typeof value === 'string' && value.length <= 100000 && /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(value) ? value : '';
const tabs = new Set(['open_tab', 'group_tabs', 'ungroup_tabs', 'close_tabs', 'close_group', 'show_tabs']);
const lasting = new Set(['Restyle', 'Create a widget on', 'Create dashboard', 'Run routine', 'Refresh widgets', 'group_tabs', 'ungroup_tabs', 'close_tabs', 'close_group', 'show_tabs']);
function fields(c) {
  return { question: text(c.question), ...(c.reason ? { reason: text(c.reason) } : {}), ...(c.detail ? { detail: detail(c.detail) } : {}),
    ...(host(c.origin) ? { origin: host(c.origin) } : {}), ...(c.tainted === true ? { tainted: true } : {}), ...(icon(c.icon) ? { icon: icon(c.icon) } : {}) };
}
function clean(cards) {
  return Array.isArray(cards) ? cards.slice(0, 10).filter(c => c && typeof c.id === 'string' && /^[a-f0-9-]{36}$/.test(c.id) && typeof c.question === 'string').map(c => ({ id: c.id, ...(Number.isInteger(c.order) ? { order: c.order } : {}), ...(Number.isInteger(c.at) && c.at >= 0 ? { at: c.at } : {}), ...fields(c), answer: c.answer === 'Yes' ? 'Yes' : 'No' })) : [];
}
function turn({ chatId, message, signal, running, changed, source, tainted = () => false, timeoutMs = 300000 }) {
  const decisions = new Map(), waiting = new Map(), declines = new Map();
  let ended = false;
  const active = () => !ended && !signal?.aborted && running() && message.streaming === true;
  function close() { ended = true; for (const finish of [...waiting.values()]) finish(null); }
  const abort = () => close();
  signal?.addEventListener('abort', abort, { once: true });
  source?.once?.('destroyed', abort);
  source?.on?.('epoch-chat-closed', abort);
  const navigation = (d, _url, inPlace, main) => {
    const isMain = d && d.isMainFrame !== undefined ? d.isMainFrame : main;
    const same = d && d.isSameDocument !== undefined ? d.isSameDocument : inPlace;
    if (isMain && !same) close();
  };
  source?.on?.('did-start-navigation', navigation);
  function ask(action, target, { fast = false, question, signal: requestSignal, cacheYes = lasting.has(action), ...presentation } = {}) {
    if (!active() || requestSignal?.aborted) return Promise.resolve(null);
    const key = JSON.stringify([action, target]), kind = tabs.has(action) ? 'tabs' : action;
    if ((declines.get(kind) || 0) >= (kind === 'tabs' ? 1 : 2)) return Promise.resolve(false);
    if (decisions.has(key)) return decisions.get(key);
    if (fast) { if (cacheYes) decisions.set(key, Promise.resolve(true)); return Promise.resolve(true); }
    if ((message.consentCards?.length || 0) >= 10) return Promise.resolve(false);
    let settle;
    const result = new Promise(resolve => { settle = resolve; });
    if (cacheYes) decisions.set(key, result);
    const card = { id: randomUUID(), order: (message.consentCards?.length || 0) + (message.steers?.length || 0), at: (message.text || '').length, ...fields({ ...presentation, tainted: tainted(), question: question || action + (target ? ' ' + quote(target) : '') + '?' }), answer: null };
    (message.consentCards ||= []).push(card);
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, timeoutMs); timer.unref?.();
    function finish(yes) {
      if (!waiting.delete(card.id)) return;
      clearTimeout(timer); requestSignal?.removeEventListener('abort', cancel);
      if (yes !== true) decisions.set(key, Promise.resolve(false));
      if (yes === false) declines.set(kind, (declines.get(kind) || 0) + 1);
      card.answer = yes === true ? 'Yes' : 'No'; changed(); settle(yes);
    }
    waiting.set(card.id, finish);
    requestSignal?.addEventListener('abort', cancel, { once: true });
    changed();
    return result;
  }
  return {
    ask,
    declineWaiting() { for (const finish of [...waiting.values()]) finish(false); },
    browser: async req => await ask(req.action, req.scope || JSON.stringify([req.target, req.question || req.reason]), { question: req.question, detail: req.detail, reason: req.reason, origin: req.origin, signal: req.signal, cacheYes: tabs.has(req.action) && req.action !== 'open_tab' }) === true,
    async prompt(req, options = {}) {
      const yes = req.choices?.find(c => ['yes', 'continue', 'allow', 'add'].includes(c.id));
      if (!yes) return req.safe;
      const [first, ...lines] = String(req.text || '').split('\n');
      const question = req.kind === 'extension' ? 'Add ' + quote(req.origin) + ' to Epoch?' : first;
      const answer = await ask(req.kind, JSON.stringify([req.target, req.origin, req.text]), { question, detail: lines.join('\n'),
        reason: req.kind === 'extension' ? first.replace(/^add to Epoch\?\s*/i, '') : req.reason, origin: req.kind === 'extension' ? 'chromewebstore.google.com' : host(req.origin), icon: req.icon, signal: options.signal });
      if (answer === null) return req.safe;
      return answer ? yes.id : (req.choices.find(c => ['no', 'stop'].includes(c.id))?.id || req.safe);
    },
    async require(action, target, options) { if (await ask(action, target, options) !== true) throw Error(DECLINED); },
    answer(input, trusted) {
      if (!trusted || !active() || !input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['chatId', 'messageId', 'cardId', 'yes'].includes(k)) || input.chatId !== chatId || input.messageId !== message.id || typeof input.cardId !== 'string' || typeof input.yes !== 'boolean' || !waiting.has(input.cardId)) return { ok: false, error: 'expired' };
      waiting.get(input.cardId)(input.yes); return { ok: true };
    },
    close,
    dispose() { close(); signal?.removeEventListener('abort', abort); source?.removeListener?.('destroyed', abort); source?.removeListener?.('epoch-chat-closed', abort); source?.removeListener?.('did-start-navigation', navigation); }
  };
}
const nouns = noun => noun === 'widget' ? '(?:widget|' + require('./widget-kit').TYPES.filter(t => /^[a-z-]+$/.test(t) && !['ai', 'image', 'watch', 'focus', 'capture'].includes(t)).join('|') + ')' : noun; // "make a carousel" asks for a widget
const creationAsked = (owner, noun) => new RegExp('(?:\\b(?:create|make|add|build|want|need)\\b[^.!?]{0,120}\\b' + nouns(noun) + 's?\\b|^/' + noun + '\\b)', 'i').test(owner) && !/\b(?:don.t|do not|never)\s+(?:create|make|add|build)\b/i.test(owner);
async function creation(state, noun, target, id = target) {
  const fast = creationAsked(state.ownerMessage || state.goal || '', noun);
  const action = noun === 'widget' ? 'Create a widget on' : 'Create dashboard';
  if (state.consent) return state.consent.require(action, id, { fast, question: action + ' ' + quote(target) + '?' });
  if (!fast) throw Error('ask to create a ' + noun + ' first');
}
module.exports = { turn, clean, creation, creationAsked, quote, DECLINED, INSTRUCTIONS };
