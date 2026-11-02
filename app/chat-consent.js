// Turn-bound owner decisions. Only chat-store's checked chat sender can settle a waiting card.
'use strict';
const { randomUUID } = require('node:crypto');
const DECLINED = 'Owner declined; do not retry this action on this target in this turn';
const INSTRUCTIONS = 'When an action was not explicitly requested, call the tool: Dot shows a Yes/No card inside your reply and waits for the owner. Never ask the owner to type a permission phrase or find a separate prompt. A decline is final for that action and target this turn.';
const text = value => String(value || '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 1200).trim();
function clean(cards) {
  return Array.isArray(cards) ? cards.slice(0, 100).filter(c => c && typeof c.id === 'string' && /^[a-f0-9-]{36}$/.test(c.id) && typeof c.question === 'string').map(c => ({ id: c.id, question: text(c.question), answer: c.answer === 'Yes' ? 'Yes' : 'No' })) : [];
}
function turn({ chatId, message, signal, running, changed, source, timeoutMs = 300000 }) {
  const decisions = new Map(), waiting = new Map();
  let ended = false;
  const active = () => !ended && !signal?.aborted && running() && message.streaming === true;
  function close() { ended = true; for (const finish of [...waiting.values()]) finish(false); }
  const abort = () => close();
  signal?.addEventListener('abort', abort, { once: true });
  source?.once?.('destroyed', abort);
  source?.on?.('dot-chat-closed', abort);
  const navigation = (_e, _url, inPlace, main) => { if (main !== false && !inPlace) close(); };
  source?.on?.('did-start-navigation', navigation);
  function ask(action, target, { fast = false, question, signal: requestSignal } = {}) {
    if (!active() || requestSignal?.aborted) return Promise.resolve(false);
    const key = JSON.stringify([action, target]);
    if (decisions.has(key)) return decisions.get(key);
    if (fast) { const yes = Promise.resolve(true); decisions.set(key, yes); return yes; }
    if ((message.consentCards?.length || 0) >= 100) return Promise.resolve(false);
    let settle;
    const result = new Promise(resolve => { settle = resolve; });
    decisions.set(key, result);
    const card = { id: randomUUID(), question: text(question || action + (target ? ' ' + target : '') + '?'), answer: null };
    (message.consentCards ||= []).push(card);
    const cancel = () => finish(false);
    const timer = setTimeout(cancel, timeoutMs); timer.unref?.();
    function finish(yes) {
      if (!waiting.delete(card.id)) return;
      clearTimeout(timer); requestSignal?.removeEventListener('abort', cancel);
      card.answer = yes === true ? 'Yes' : 'No'; changed(); settle(yes === true);
    }
    waiting.set(card.id, finish);
    requestSignal?.addEventListener('abort', cancel, { once: true });
    changed();
    return result;
  }
  return {
    ask,
    browser: req => ask(req.action, req.scope || JSON.stringify([req.target, req.question || req.reason]), { question: req.question || req.action + (req.target ? ' ' + req.target : '') + '?', signal: req.signal }),
    async prompt(req, options = {}) {
      const yes = req.choices?.find(c => ['yes', 'continue', 'allow', 'add'].includes(c.id));
      if (!yes) return req.safe;
      const question = req.kind === 'extension' ? 'Add ' + req.origin + ' to Dot (' + req.text.replace(/^add to Dot\? it /i, '') + ')?' : req.text.split('\n')[0];
      return await ask(req.kind, JSON.stringify([req.target, req.origin, req.text]), { question, signal: options.signal }) ? yes.id : (req.choices.find(c => ['no', 'stop'].includes(c.id))?.id || req.safe);
    },
    async require(action, target, options) { if (!await ask(action, target, options)) throw Error(DECLINED); },
    answer(input, trusted) {
      if (!trusted || !active() || !input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['chatId', 'messageId', 'cardId', 'yes'].includes(k)) || input.chatId !== chatId || input.messageId !== message.id || typeof input.cardId !== 'string' || typeof input.yes !== 'boolean' || !waiting.has(input.cardId)) return { ok: false, error: 'expired' };
      waiting.get(input.cardId)(input.yes); return { ok: true };
    },
    close,
    dispose() { close(); signal?.removeEventListener('abort', abort); source?.removeListener?.('destroyed', abort); source?.removeListener?.('dot-chat-closed', abort); source?.removeListener?.('did-start-navigation', navigation); }
  };
}
const creationAsked = (owner, noun) => new RegExp('(?:\\b(?:create|make|add|build|want|need)\\b[^.!?]{0,120}\\b' + noun + '\\b|^/' + noun + '\\b)', 'i').test(owner) && !/\b(?:don.t|do not|never)\s+(?:create|make|add|build)\b/i.test(owner);
async function creation(state, noun, target, id = target) {
  const fast = creationAsked(state.ownerMessage || state.goal || '', noun);
  const action = noun === 'widget' ? 'Create a widget on' : 'Create dashboard';
  if (state.consent) return state.consent.require(action, id, { fast, question: action + ' ' + target + '?' });
  if (!fast) throw Error('ask to create a ' + noun + ' first');
}
module.exports = { turn, clean, creation, creationAsked, DECLINED, INSTRUCTIONS };
