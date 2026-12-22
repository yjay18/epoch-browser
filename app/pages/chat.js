// epoch://chat and the docked chat panel (?dock=1): history sidebar, one model button (Free/Paid follows Settings), streaming replies,
// safe Markdown, code copy, per-message cost, a pinned per-chat spend counter, opt-in @page / @tab n context.
// Talks to main only through window.epochChat (preload-chat.js). Area: chat-agent. Contract: ../ARCHITECTURE.md 16.3.
// Safety: model, page and chat text only ever go into the DOM as textContent / createElement nodes, never as HTML.
'use strict';
let selection = null;
let attachmentJob = null, attachmentSerial = 0;
const sentence=window.EpochCopy?.sentence||(text=>text);

const api = window.epochChat;
if (api.platform === 'win32') {
  document.getElementById('labFiles').hidden = true;
  document.getElementById('lab').closest('label').hidden = true;
  const hint = document.querySelector('#selectPage .mono');
  hint.textContent = window.EpochShortcuts.display(hint.textContent, api.platform);
}
let docIds = new Set(); const docTitles = new Map();
const refreshDocs = async () => { const r = await window.epochDocs?.list(); if (!r?.ok) return; docIds = new Set(r.docs.map(d => d.id)); for (const d of r.docs) docTitles.set(d.id, d.title); for (const m of S.messages) { const node = replyNode(m.id); if (m.role === 'assistant' && node) fillReply(node, m); } };
window.epochDocs?.onChange(refreshDocs); refreshDocs();
const $ = id => document.getElementById(id);
let mention;
const DOCK = new URLSearchParams(location.search).get('dock') === '1';
const S = {
  dashboardId:null, chatId: null, chats: [], cat: null, provider: '', model: '',
  messages: [],              // the open chat's messages (as main sends them)
  live: null,                // { chatId, messageId } of the reply streaming into the open chat
  tasks: [],                 // this profile's takeover tasks (takeover:update): a reply's live step and paused state
  nonce: '', busy: false
};
const ERRORS = { forbidden: 'Not allowed here', internal: 'Something went wrong', 'not-found': 'That is gone', busy: 'Still answering' };

/** <tag class>text</tag>, children appended. Text always goes in as textContent. */
function el(tag, cls, text, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  for (const k of kids) if (k) e.append(k);
  return e;
}
function button(text, cls, label, onClick) {
  const b = el('button', cls, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}
const call = async p => { try { return await p; } catch { return { ok: false, error: 'internal' }; } };
const errText = r => (r && (r.message || ERRORS[r.error] || r.error)) || 'Something went wrong';
const status = (text, err) => { const p = $('status'); p.textContent = sentence(text || ''); p.classList.toggle('err', !!err); };
const viewer = window.EpochChatViewer?.install({ api, dock: DOCK, status });

// ---------- money and numbers ----------
// money and spend words: pages/spend-words.js, the one formatter main and every page use
const usd = v => (v == null || !Number.isFinite(v) ? '$?' : window.spendWords.money(v));
const kTok = n => (n >= 10000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));
// a free model shows only "free"; a paid one with no known price shows Epoch's estimate, marked as one
const per1M = m => (m.free ? 'free' : Number.isFinite(m.inPrice) && Number.isFinite(m.outPrice)
  ? `${m.priceSource === 'est' ? '≈' : ''}$${+m.inPrice.toFixed(3)}/$${+m.outPrice.toFixed(3)}${m.priceSource === 'est' ? ' estimated' : ''}` : '');
/** A spend as every counter says it: "free", "· plan", "+ $x plan", "≈" for an estimate. */
const spendText = t => window.spendWords.spendTag(t || {});
/** The messages' spend: {usd, planUsd, calls, freeCalls, estCalls} over the replies that cost or used something. */
function spendOf(msgs) {
  const costed = msgs.filter(m => m.role === 'assistant' && Number.isFinite(m.usd) && (m.inTokens || m.outTokens || m.usd > 0));
  return { usd: costed.reduce((t, m) => t + m.usd, 0), planUsd: costed.reduce((t, m) => t + (m.plan ? m.usd : 0), 0),
    calls: costed.length, freeCalls: costed.filter(m => m.free).length, estCalls: costed.filter(m => m.est && !m.free).length };
}
function ago(at) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm' : s < 86400 ? Math.floor(s / 3600) + 'h' : Math.floor(s / 86400) + 'd';
}

// ---------- safe Markdown and existing link/code actions ----------
function link(text, url) {
  const a = el('a', 'link', text);
  a.href = url; // the Markdown parser admits only http(s); clicks open a new web tab through main
  a.title = url;
  a.addEventListener('click', e => { e.preventDefault(); call(api.openLink(url, S.chatId)).then(r => { if (!r.ok) status(errText(r), true); }); });
  return a;
}
function codeBlock(lang, text) {
  const copy = button('Copy', 'copy mono', 'Copy code', async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; copy.dataset.copied='true'; }
    catch { const r = document.createRange(); r.selectNodeContents(pre); getSelection().removeAllRanges(); getSelection().addRange(r); copy.textContent = window.EpochShortcuts.display('Press ⌘C', api.platform); }
    setTimeout(() => { copy.textContent = 'Copy'; delete copy.dataset.copied; }, 1500);
  });
  const pre = el('pre', null, null, el('code', null, text));
  return el('div', 'code', null, el('div', 'code-head', null, el('span', 'lang mono', lang || 'Code'), copy), pre);
}
function md(src, streaming = false) {
  return window.EpochChatMarkdown.render(src, { docExists: id => docIds.has(id), document, link, codeBlock, streaming });
}

// ---------- messages ----------
const taskOf = m => (m && m.taskId ? S.tasks.find(t => t.id === m.taskId) : null);
function metaOf(m) {
  if (m.streaming) return [m.model, m.consentCards?.some(c => !c.answer) ? 'waiting for you' : taskOf(m)?.state === 'paused' ? 'paused' : 'answering…'].filter(Boolean).join(' · ');
  if (m.instant) return 'instant · no model call';
  const bits = [m.model];
  if (m.inTokens || m.outTokens) bits.push(`${kTok(m.inTokens || 0)} in · ${kTok(m.outTokens || 0)} out`);
  bits.push(m.free ? 'free' : usd(m.usd || 0) + (m.plan ? ' · plan' : '')); // free: never a price; plan: a subscription paid
  if (m.est && !m.free) bits.push('estimated');
  return bits.filter(Boolean).join(' · ');
}
function noteOf(m) {
  if (m.paused) return `paused at the ${m.paused} spending cap · the partial reply is kept`;
  if (m.error) return m.error;
  if (m.stopped) return 'stopped';
  if (m.cut) return 'The reply was cut off';
  return m.note || ''; // "Closed 2 background tabs"
}
/** While the reply's task works: its live step ("Opening youtube.com"); paused by the owner: who drives, and Hand back. */
function liveNode(m) {
  const t = m.streaming && taskOf(m);
  if (!t) return null;
  if (t.state === 'paused' || t.state === 'pausing') {
    const see = t.mode === 'see';
    const text = t.state === 'pausing' ? 'Pausing · finishing the current step'
      : t.why === 'request' && t.needs ? 'Paused · ' + t.needs : see ? 'Paused · the agent sees what you do · never passwords' : 'Paused · you’re driving';
    const hand = button('Hand back', 'btn small accent', 'Hand back to the agent', async () => {
      hand.disabled = true;
      const r = await call(api.takeover.handBack(t.id));
      if (!r.ok) { hand.disabled = false; status(errText(r), true); }
    });
    hand.disabled = t.state === 'pausing';
    return el('div', 'held', null, el('p', null, text), hand);
  }
  return null;
}
function msgNode(m) {
  if (m.role === 'user') {
    const node = el('div', 'msg user', null, el('div', 'bubble', m.text));
    if (m.refs && m.refs.length) {
      const refs = el('ul', 'refs mono');
      for (const r of m.refs) refs.append(el('li', r.ok ? '' : 'bad', (r.ok ? '' : 'Not read · ') + (r.title || r.url || 'tab')));
      node.append(refs);
    }
    return node;
  }
  const node = el('div', 'msg ai');
  node.dataset.id = m.id;
  fillReply(node, m);
  return node;
}
const undoneMemories = new Set();
function fillReply(node, m) {
  const consentFocus = document.activeElement?.closest?.('.chat-consent') && node.contains(document.activeElement) ? document.activeElement : null;
  const body = el('div', 'md');
  // §173: notes the owner sent while this reply ran sit where the model read them (or at the end until it does)
  const notes = Array.isArray(m.steers) ? m.steers.filter(n => n && typeof n.text === 'string') : [];
  const cards = window.EpochChatConsent.render(m, S.chatId, node);
  const anchors = [...cards.map((element, i) => ({ at: m.consentCards[i].at, order: m.consentCards[i].order ?? -1, element })),
    ...notes.map(n => {
      const queued = m.streaming && !Number.isInteger(n.at);
      const label = el('span', 'steer-state', queued ? 'Next step' : Number.isInteger(n.at) ? 'Steered' : 'Unsent');
      const entry = el('div', 'steer-note', null, label, el('p', 'bubble', n.text));
      entry.classList.toggle('queued', queued);
      return { at: n.at, order: n.order ?? 0, element: entry };
    })];
  let from = 0;
  const text = m.text || '';
  for (const anchor of anchors.filter(a => Number.isInteger(a.at)).sort((a, b) => a.at - b.at || a.order - b.order)) {
    const at = Math.min(Math.max(anchor.at, from), text.length);
    if (at > from) body.append(md(text.slice(from, at)));
    body.append(anchor.element);
    from = at;
  }
  if (text.length > from) body.append(md(text.slice(from), !!m.streaming));
  for (const d of m.docs || []) { const exists = docIds.has(d.id), chip = el(exists ? 'a' : 'span', 'doc-chip', '▤ ' + (docTitles.get(d.id) ?? d.title)); if (exists) { chip.href = 'epoch://docs/' + d.id; chip.onclick = e => { e.preventDefault(); api.openLink(chip.href, S.chatId); }; } body.append(chip); }
  if (m.restyle?.pass) body.append(el('p', 'restyle-progress mono', 'Restyling · pass ' + m.restyle.pass + ' of 3'));
  if (m.restyle?.ready) {
    const row = el('div', 'restyle-actions');
    for (const [op, label] of [['before', 'Before'], ['after', 'After'], ['undo', 'Undo']]) {
      const button = el('button', 'btn quiet', label);
      if (op !== 'undo') button.setAttribute('aria-pressed', String(op === (m.restyle.before ? 'before' : 'after')));
      button.disabled = !!m.streaming;
      button.onclick = async () => { const r = await api.restyle(S.chatId, m.id, op); if (!r.ok) status(errText(r), true); };
      row.append(button);
    }
    body.append(row);
  }
  if (m.streaming && !m.restyle?.pass && !m.consentCards?.some(c => !c.answer) && (m.waiting || !m.text)) body.append(el('p', 'wait', m.waiting || 'Thinking…')); // "Waiting for Anthropic…" until its first output
  const note = noteOf(m);
  node.setAttribute('aria-busy', String(!!m.streaming && !m.consentCards?.some(c => !c.answer))); // screen readers hear the reply once it is complete
  for (const id of m.memories || []) {
    if (undoneMemories.has(id)) { body.append(el('p', 'page-read mono', 'Memory removed')); continue; }
    const line = el('p', 'page-read mono', 'Saved to memory '), undo = el('button', 'btn quiet', 'Undo');
    undo.onclick = async () => { const r = await window.epochChat.undoMemory(id); if (r.ok) { undoneMemories.add(id); line.textContent = 'Memory removed'; undo.disabled = true; } };
    line.append(undo); body.append(line);
  }
  body.append(...window.EpochChatSchedules.render(m, S.chatId, node));
  if (!m.streaming && m.recordedTabs) {
    const chatId = S.chatId;
    const button = el('button', 'btn small replay-result', m.recordedTabs === 1 ? 'Replay task' : 'Replay ' + m.recordedTabs + ' tabs');
    button.onclick = async () => {
      button.disabled = true;
      const r = await call(api.replay(chatId, m.id));
      button.disabled = false;
      if (r?.ok || S.chatId !== chatId || !button.isConnected) return;
      if (r?.error === 'unavailable') { delete m.recordedTabs; button.remove(); }
      status(r?.message || 'Couldn’t open replay', true);
    };
    body.append(button);
  }
  body.append(...anchors.filter(a => !Number.isInteger(a.at)).map(a => a.element));
  const steps = window.EpochChatSteps.render(m, node);
  const live = liveNode(m);
  node.replaceChildren(...(steps ? [steps] : []), body, ...window.EpochChatContext.render(m, async button => {
    if (S.busy) return;
    const previous = S.chatId, request = S.messages.filter(x => x.role === 'user').at(-1)?.text;
    if (!previous || !request) return;
    button.disabled = true; if (!await newChat()) { button.disabled = false; return; } S.continueFrom = previous; keepDraft('new', $('input').value, mention?.take()); $('input').value = request;
    await send(); $('input').focus();
  }, node, m.id === S.messages.at(-1)?.id), ...(live ? [live] : []), ...(note ? [el('p', 'note' + (m.error ? ' err' : ''), note)] : []), el('p', 'meta mono', metaOf(m)));
  if (consentFocus?.isConnected) consentFocus.focus({ preventScroll: true });
}
const replyNode = id => document.querySelector(`.msg.ai[data-id="${CSS.escape(id)}"]`);

let emptyEl = null; // the "ask anything" note, shown while a chat has no messages
function renderLog(inserted = []) {
  const log = $('log');
  log.replaceChildren(...(S.messages.length ? S.messages.map(m=>{const node=msgNode(m);if(inserted.includes(m))window.EpochPageMotion?.animate(node,[{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}]);return node;}) : [emptyEl]));
  log.scrollTop = log.scrollHeight;
  renderSpend();
}
function renderSpend() {
  // each message at its own model's prices (a chat may switch models), as main recorded it
  const badge=$('spend'),value=spendText(spendOf(S.messages)),changed=badge.textContent&&badge.textContent!==value;badge.textContent=value;if(changed)window.EpochPageMotion?.pop(badge);
}
const near = () => { const l = $('log'); return l.scrollHeight - l.scrollTop - l.clientHeight < 80; };

let frame = 0;
function paintLive() { // coalesce chunks even when a hidden renderer draws no animation frames
  if (frame) return;
  frame = setTimeout(() => {
    frame = 0;
    const m = S.live && S.messages.find(x => x.id === S.live.messageId);
    const node = m && replyNode(m.id);
    if (!node) return;
    const stick = near();
    fillReply(node, m);
    if (stick) $('log').scrollTop = $('log').scrollHeight;
  }, 16);
}

// ---------- the sidebar ----------
async function loadList() {
  const r = await call(api.list($('search').value));
  if (!r.ok) return;
  S.chats = r.chats;
  $('kept').textContent = r.store === 'locked' ? 'Chats not saved · protected storage unavailable' : r.store === 'unsaved' ? 'Chats not saved'
    : r.store === 'reset' ? 'Older chats could not be read' : r.retention === 'never' ? 'Chats not saved' : '';
  $('kept').classList.toggle('err', r.store === 'locked' || r.store === 'unsaved');
  renderList();
}
function renderList() {
  chatList.clear();
  const ul = $('chats');
  if (!S.chats.length) { ul.replaceChildren(el('li', 'none', $('search').value ? 'No chat matches' : 'No chats yet')); return; }
  ul.replaceChildren(...S.chats.map(c => {
    const open = button(null, 'item', null, () => openChat(c.id));
    open.dataset.id = c.id;
    const sub = el('span', 'sub mono', `${ago(c.at)} · ${c.spend ? spendText(c.spend) : usd(c.usd)}`);
    if (drafts.has(c.id)) sub.prepend(el('span', 'chat-state', 'Draft · '));
    if (c.streaming) sub.prepend(el('span', 'chat-state', 'Working · '));
    open.append(el('span', 'name', c.title), sub);
    if (c.id === S.chatId) open.setAttribute('aria-current', 'true');
    const li = el('li', null, null, open);
    chatList.rowMenu(li, c);
    return li;
  }));
  window.EpochPageMotion?.rows(ul);
}
function renameRow(li, c) {
  const f = el('input', 'field');
  f.value = c.title;
  f.setAttribute('aria-label', 'Chat name');
  let finished = false;
  const done = async save => {
    if (finished || !f.isConnected) return;
    finished = true;
    if (save && f.value.trim() && f.value.trim() !== c.title) {
      const r = await call(api.rename(c.id, f.value));
      if (!r.ok) status(errText(r), true);
      else if (c.id === S.chatId) $('title').textContent = r.title;
    }
    await loadList();
    [...$('chats').querySelectorAll('.item')].find(b => b.dataset.id === c.id)?.focus();
  };
  f.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(e.key === 'Enter'); } });
  f.addEventListener('blur', () => done(true));
  li.replaceChildren(f);
  f.focus();
  f.select();
}

// Text and explicitly picked mentions belong to one conversation in this view.
// Never turn the previous chat's draft into instructions for a running reply.
const drafts = new Map();
const MAX_MESSAGE = 16000; // chat-store MAX_TEXT, per message or correction
const departedReplies = new Map(); // replies running when this view switched conversations
function keepDraft(id, text, tokens) {
  if (!id) return;
  drafts.delete(id);
  if (!text) return;
  // Several returned notes can be longer than a single send. Keep the
  // text intact so the owner can split it without losing the ending.
  drafts.set(id, { text, tokens });
  if (drafts.size > 20) drafts.delete(drafts.keys().next().value);
}
function switchComposer(id) {
  if (id && id === S.chatId) return;
  cancelAttachment();
  if (S.chatId && S.live?.messageId) {
    departedReplies.delete(S.chatId);
    departedReplies.set(S.chatId, S.live.messageId);
    if (departedReplies.size > 20) departedReplies.delete(departedReplies.keys().next().value);
  }
  // 'new': text typed before its chat exists. It waits while another chat is open; New chat pressed on a new chat starts empty.
  keepDraft(S.chatId || ((id || startingChat) && 'new'), [...(startingChat?.notes || []), $('input').value].filter(Boolean).join('\n'), mention?.take());
  S.nonce = '';
  startingChat = null;
  const saved = drafts.get(id || 'new');
  drafts.delete(id || 'new');
  mention?.reset(saved?.tokens);
  $('input').value = saved?.text || '';
  clearTimeout(ctxTimer); $('attach').replaceChildren(); $('attach').hidden = true;
  selection = null; renderSelection();
}
function returnText(id, text) {
  if (!text) return;
  if (S.chatId !== id) {
    const old = drafts.get(id);
    keepDraft(id, [text, old?.text].filter(Boolean).join('\n'), old?.tokens);
    return;
  }
  $('input').value = [text, $('input').value].filter(Boolean).join('\n');
  autosize(); previewContext();
}
let opening = 0;
// Returning to another running reply may switch conversations. Text drafts in
// named chats have their own storage. Do not lose a local selection, a fresh
// draft or a pending decision on the way back.
function canReturnTo(turn) {
  const task = S.tasks.find(t => t.id === turn.taskId && t.returnTo === 'chat' && !t.review);
  if (!task) return false;
  const warning = activeReply()?.consentCards?.some(c => !c.answer) ? 'Review the current request first' :
    selection || attachmentJob ? 'Finish the current attachment first' :
    startingChat || (!S.chatId && $('input').value) ? 'Finish the current draft first' :
    voice.active() || dictationCapture || dictationStarting ? 'Finish speaking first' : '';
  if (warning) status(warning, true);
  return !warning;
}
async function openChat(id, inserted = false, turn = null) {
  const request = ++opening;
  const r = await call(api.get(id));
  if (request !== opening) return false;
  if (!r.ok) { status(errText(r), true); return loadList(); }
  if (turn && (!r.chat.messages.some(m => m.id === turn.messageId && m.taskId === turn.taskId && m.streaming) || !canReturnTo(turn))) return false;
  // bind also checks that any open document can be saved before switching.
  if (viewer && !await viewer.bind(r.chat.id)) return;
  if (request !== opening) return false;
  if (turn && !canReturnTo(turn)) { await viewer?.bind(S.chatId); return false; }
  closeChatMenus(); status('');
  if (S.chatId && S.chatId !== id) api.closeConsent(S.chatId);
  voice.stop(); switchComposer(r.chat.id);
  S.chatId = r.chat.id;
  dashboardContext(r.chat.dashboardId, r.chat.dashboardName);
  $('lab').checked=r.chat.lab===true;document.body.classList.toggle('lab-on',$('lab').checked);
  setBg(r.chat.background === true);
  S.messages = r.chat.messages;
  const live = S.messages.find(m => m.streaming);
  S.live = live ? { chatId: S.chatId, messageId: live.id } : null;
  $('title').textContent = r.chat.title;
  if (r.chat.provider && r.chat.model) selectModel(r.chat.provider, r.chat.model);
  setBusy(!!live);
  autosize(); previewContext();
  renderLog(inserted ? S.messages.slice(-2) : []);
  renderList();
  closeSide();
  $('input').focus();
  return true;
}
function draftIn(text) { // a kept new-chat draft follows the text this one came with
  if (typeof text !== 'string' || !text || S.chatId && $('input').value) return;
  $('input').value = [text.slice(0, MAX_MESSAGE), $('input').value].filter(Boolean).join('\n'); autosize();
}
async function newChat() {
  const request = ++opening;
  let bound = true;
  // Only a Docs save can defer resetting the composer; an immediate send must see a fresh chat.
  if (viewer?.hasDocs()) { if (!await viewer.bind(null)) return false; } else if (viewer) bound = viewer.bind(null);
  if (request !== opening) return false;
  closeChatMenus(); status('');
  if (S.chatId) api.closeConsent(S.chatId);
  delete S.continueFrom;
  switchComposer(null);
  dashboardContext();
  voice.stop();
  S.chatId = null; S.messages = []; S.live = null;
  loadModels(true); // back to the saved default
  $('lab').checked=false;document.body.classList.remove('lab-on');
  setBg(false); // a new chat starts on the visible screen
  $('title').textContent = 'New chat';
  setBusy(false);
  autosize();
  renderLog();
  renderList();
  closeSide();
  $('input').focus();
  return bound;
}
// Main awaits this result before moving the docked conversation's research tabs.
window.epochShowChat = async ({ chatId, draft }) => {
  // a new chat the owner already typed in stays as it is: the draft that arrives goes above that text
  const ok = chatId ? await openChat(chatId) : !S.chatId && !startingChat && !!$('input').value || await newChat();
  if (ok) draftIn(draft);
  return ok === true;
};

// ---------- the model button and its menu ----------
// Free/Paid lives in Settings › AI: the catalog main sends already follows it, and a change there reloads it here.
// The menu lists providers that have a key (local ones need none), then the hovered or chosen provider's models.
const shortId = id => String(id).replace(/^.*\//, '');   // "deepseek/deepseek-v4-flash" reads as its model name
// A successful local model list can be the only available option. Do not select
// it on the owner's behalf, or treat a bundled Ollama suggestion as a connection.
const menuProvider = () => S.cat?.providers.find(p => p.keySet && !p.local)
  || S.cat?.providers.find(p => p.keySet && p.local && p.models.length && (p.refreshedAt || p.id === 'custom'));
const modelNeeded = () => S.provider || menuProvider() ? 'Pick a model first' :
  S.cat?.paidKey ? 'Choose a paid model in Settings › AI' : 'Add an API key in Settings › AI';
// reset: start from the saved default instead of the current pick. The current pick stays until the catalog answers,
// so a click or send in between never sees an empty provider.
async function loadModels(reset = false) {
  const r = await call(api.ai.providers());
  if (!r.ok) return status(errText(r), true);
  S.cat = r;
  window.epochPanelPresets?.addMasks(r.symbols);
  const want = [!reset && S.provider && { provider: S.provider, model: S.model }, r.pick].filter(Boolean);
  const usable = id => r.providers.find(p => p.id === id && p.keySet);
  // Ollama and other local servers are an option, never the default
  const first = r.providers.find(p => p.keySet && !p.local && p.models.length) || r.providers.find(p => p.keySet && !p.local);
  const pick = want.find(w => usable(w.provider)) || (first ? { provider: first.id, model: '' } : null);
  if (!pick || !selectModel(pick.provider, pick.model)) { S.provider = ''; S.model = ''; renderPick(); }
  if (!$('modelMenu').hidden) renderMenu();
}
function selectModel(providerId, model) {
  const p = S.cat && S.cat.providers.find(x => x.id === providerId);
  if (!p) return false;
  S.provider = p.id;
  // free mode never falls back to a remembered (maybe paid) model when a free one is listed
  S.model = p.models.some(m => m.id === model) ? model : p.models.length && (!model || S.cat.mode === 'free') ? p.models[0].id : model || '';
  renderPick();
  return true;
}
const currentModel = () => S.model;
function rememberModel() { if (S.provider && S.model) call(api.ai.setModel(S.provider, S.model)); }
function renderPick() {
  const b = $('modelBtn'), p = S.cat && S.cat.providers.find(x => x.id === S.provider), add = !p && !menuProvider();
  const setup = add && S.cat?.paidKey;
  b.classList.toggle('nokey', add);
  b.querySelector('.mn').textContent = p && S.model ? shortId(S.model) + (window.EpochReasoning?.suffix(S.cat, S.provider, S.model) || '') : setup ? 'Choose a paid model' : add ? 'Add a key' : 'Pick a model';
  b.querySelector('.mp').textContent = p ? p.label : '';
  b.title = p && S.model ? `${S.model} · ${p.label}` : add ? modelNeeded() : 'Choose a model';
  b.setAttribute('aria-label', setup ? b.title : add ? 'Add an API key in Settings' : 'Model: ' + b.title);
  renderReasoning();
  renderAction();
}
function renderReasoning() {
  window.EpochReasoning?.picker(S.cat, S.provider, S.model, async level => {
    const r = await call(api.ai.reasoning(level));
    if (!r.ok) status(errText(r), true);
    else { S.cat.reasoning = level; renderPick(); }
    return r;
  });
}

let menuProv = ''; // the provider whose models the right-hand list shows, or FAV
// §435: starred models of every provider with a key, as one list at the top of the menu (the one custom endpoint has no star)
const FAV = 'favourites';
const favs = () => S.cat.providers.filter(p => p.keySet && p.id !== 'custom').flatMap(p => p.models.filter(m => m.recommended).map(m => ({ p, m })));
const priceTag = m => per1M(m).replace(/ estimated$/, ''); // "≈" already says it is an estimate; the tooltip says it in words
function option(kind, id, text, tag, selected) {
  const li = el('li', null, null, el('span', 't', text), tag ? el('span', 'tag' + (tag === 'free' ? ' free' : ''), tag) : null);
  li.setAttribute('role', 'option'); li.tabIndex = -1; li.dataset.k = kind; li.dataset.id = id;
  li.setAttribute('aria-selected', String(!!selected));
  return li;
}
function openMenu() {
  if (!S.cat) return;
  menuProv = S.provider || menuProvider()?.id || '';
  if (!menuProv) return call(api.settings('ai'));
  $('modelFilter').value = '';
  $('modelMenu').hidden = false; $('modelBtn').setAttribute('aria-expanded', 'true');
  const trigger = $('modelBtn').getBoundingClientRect(), menu = $('modelMenu').getBoundingClientRect();
  $('modelMenu').style.transformOrigin = `${Math.max(0, Math.min(menu.width, trigger.left + trigger.width / 2 - menu.left))}px bottom`;
  renderMenu();
  window.EpochPageMotion?.rows($('provPane'),false);window.EpochPageMotion?.rows($('modelPane'),false);
  ($('provPane').querySelector('li[aria-selected="true"]') || $('provPane').querySelector('li[role="option"]'))?.focus();
}
function closeMenu(refocus) {
  if ($('modelMenu').hidden) return;
  $('modelMenu').hidden = true; $('modelBtn').setAttribute('aria-expanded', 'false');
  if (refocus) $('modelBtn').focus();
}
function renderMenu() {
  const provs = S.cat.providers.filter(p => p.keySet), focused = document.activeElement?.closest?.('#modelMenu li[role="option"]');
  const was = focused && [focused.dataset.k, focused.dataset.prov, focused.dataset.id];
  const add = el('li', 'add', null, el('span', 't', 'Add a key…'));
  add.setAttribute('role', 'option'); add.tabIndex = -1; add.dataset.k = 'add';
  const fav = favs().length ? [option('p', FAV, 'Favourites', '', false)] : [];
  if (menuProv === FAV && !fav.length) menuProv = S.provider || menuProvider()?.id || '';
  $('provPane').replaceChildren(...fav, ...provs.map(p => {
    const li = option('p', p.id, p.label, p.local ? (/local/i.test(p.label) ? '' : 'local') : p.free ? 'free' : '', p.id === S.provider);
    li.title = p.label;
    return li;
  }), add);
  for (const li of $('provPane').querySelectorAll('li[data-k="p"]')) li.classList.toggle('on', li.dataset.id === menuProv);
  renderModels();
  renderReasoning();
  // a refresh while the menu is open (a star, a list update) keeps the keyboard where it was
  if (was) optionsIn($('modelMenu')).find(li => li.dataset.k === was[0] && li.dataset.prov === was[1] && li.dataset.id === was[2])?.focus();
}
function renderModels() {
  const fav = menuProv === FAV, p = !fav && S.cat.providers.find(x => x.id === menuProv);
  const all = fav ? favs() : p ? p.models.map(m => ({ p, m })) : [], q = $('modelFilter').value.trim().toLowerCase();
  $('modelFilter').hidden = all.length <= 12;
  const ms = all.filter(({ m }) => !q || m.id.toLowerCase().includes(q));
  const row = ({ p, m }) => {
    const on = p.id === S.provider && m.id === S.model;
    const li = option('m', m.id, m.id, fav ? p.label : m.free ? 'free' : priceTag(m), on);
    li.dataset.prov = p.id;
    if (on) li.tabIndex = 0;
    li.title = m.free ? m.id + ' · free' : per1M(m) ? `${m.id} · ${per1M(m)} per 1M tokens in/out` : m.id;
    if (p.id !== 'custom') { // F toggles it from the keyboard
      const star = el('span', 'star' + (m.recommended ? ' on' : ''));
      star.innerHTML = window.epochPanelPresets?.symbol('ai-recommended', 'currentColor') || '';
      star.title = m.recommended ? 'Remove from favourites' : 'Add to favourites'; star.setAttribute('aria-hidden', 'true');
      li.append(star); li.setAttribute('aria-keyshortcuts', 'F');
      if (m.recommended) li.setAttribute('aria-description', 'Favourite');
    }
    return li;
  };
  const grp = text => Object.assign(el('li', 'grp', text), { role: 'presentation' });
  const rec = ms.filter(x => x.m.recommended), rest = ms.filter(x => !x.m.recommended);
  const rows = !fav && rec.length && rest.length ? [grp('Favourites'), ...rec.map(row), grp('All models'), ...rest.map(row)] : ms.map(row);
  $('modelPane').replaceChildren(...(rows.length ? rows : [el('li', 'none', !p && !fav ? 'No provider with a key' : q ? 'No model matches' : 'No models yet · refresh them in Settings › AI')]));
}
/** §435: star or unstar a model row; the list main sends back is the provider's new order. */
async function favourite(li) {
  const p = li && S.cat.providers.find(x => x.id === li.dataset.prov), m = p?.models.find(x => x.id === li.dataset.id);
  if (!m || !li.querySelector('.star')) return;
  const r = await call(api.ai.favourite(p.id, m.id, !m.recommended));
  if (!r.ok) return status(errText(r), true);
  const ids = new Set(r.recommended);
  for (const x of p.models) x.recommended = ids.has(x.id);
  if (!$('modelMenu').hidden) renderMenu();
}
function showProvider(id) {
  if (!id || id === menuProv) return;
  menuProv = id;
  for (const li of $('provPane').querySelectorAll('li[data-k="p"]')) li.classList.toggle('on', li.dataset.id === id);
  $('modelFilter').value = '';
  renderModels();
}
function choose(li) {
  if (!li) return;
  if (li.dataset.k === 'add') { closeMenu(); call(api.settings('ai')); return; }
  if (li.dataset.k === 'p') { showProvider(li.dataset.id); return focusModels(); }
  if (li.dataset.k === 'm' && selectModel(li.dataset.prov || menuProv, li.dataset.id)) { rememberModel(); closeMenu(); $('input').focus(); }
}
const optionsIn = pane => [...pane.querySelectorAll('li[role="option"]')];
function focusModels() {
  if (!$('modelFilter').hidden) return $('modelFilter').focus();
  const ms = optionsIn($('modelPane'));
  (ms.find(li => li.getAttribute('aria-selected') === 'true') || ms[0])?.focus();
}
function wireMenu() {
  const menu = $('modelMenu'), btn = $('modelBtn');
  btn.addEventListener('click', () => ($('modelMenu').hidden ? openMenu() : closeMenu()));
  btn.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMenu(); } });
  menu.addEventListener('mouseover', e => { const li = e.target.closest('#provPane li[data-k="p"]'); if (li) showProvider(li.dataset.id); });
  menu.addEventListener('click', e => (e.target.closest('.star') ? favourite(e.target.closest('li')) : choose(e.target.closest('li[role="option"]'))));
  menu.addEventListener('focusin', e => { const li = e.target.closest('#provPane li[data-k="p"]'); if (li) showProvider(li.dataset.id); });
  $('modelFilter').addEventListener('input', renderModels);
  menu.addEventListener('keydown', e => {
    const li = e.target.closest('li[role="option"]'), inFilter = e.target === $('modelFilter');
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return closeMenu(true); }
    if (inFilter) {
      if (e.key === 'ArrowDown') { e.preventDefault(); optionsIn($('modelPane'))[0]?.focus(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(optionsIn($('modelPane'))[0]); }
      return;
    }
    if (!li) return;
    const list = optionsIn(li.parentElement), i = list.indexOf(li);
    const to = { ArrowDown: list[i + 1], ArrowUp: list[i - 1], Home: list[0], End: list.at(-1) }[e.key];
    if (to || ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      if (to) to.focus(); else if (e.key === 'ArrowUp' && li.parentElement === $('modelPane') && !$('modelFilter').hidden) $('modelFilter').focus();
    } else if (e.key === 'ArrowRight' && li.dataset.k === 'p') { e.preventDefault(); showProvider(li.dataset.id); focusModels(); }
    else if (e.key === 'ArrowLeft' && li.dataset.k === 'm') { e.preventDefault(); $('provPane').querySelector(`li.on`)?.focus(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(li); }
    else if (e.key.toLowerCase() === 'f' && li.dataset.k === 'm' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); favourite(li); }
  });
  // leaving it for something else closes it (a list re-render that drops the focused row does not)
  menu.addEventListener('focusout', e => { if (e.relatedTarget && !menu.contains(e.relatedTarget) && e.relatedTarget !== btn) closeMenu(); });
  document.addEventListener('mousedown', e => { if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) closeMenu(); });
}

function dashboardContext(id, name) {
  S.dashboardId = id || null;
  $('dashboardContext').hidden = !id;
  $('dashboardContext').textContent = id ? 'Dashboard · ' + (name || 'Attached') : '';
  $('input').placeholder = id ? 'Add a widget, move or remove one…' : 'Message';
}

// ---------- attachments preview (@page, @tab n) ----------
let ctxTimer = 0;
function previewContext() {
  clearTimeout(ctxTimer);
  const text = $('input').value, id = S.chatId;
  if (S.busy || !text.includes('@')) { $('attach').hidden = true; return; }
  ctxTimer = setTimeout(async () => {
    const r = await call(api.context(text, mention?.payload()));
    const ul = $('attach');
    if (S.busy || S.chatId !== id || $('input').value !== text) return;
    if (!r.ok || !r.refs.length) { ul.hidden = true; return; }
    ul.replaceChildren(...r.refs.map(x => {
      const chip = el('li', 'mono' + (x.ok ? '' : ' bad'), x.ref === 'panel' ? (x.ok ? x.title : 'No open side panel') :
        x.ok ? `${x.ref === 'page' ? 'this page' : '@' + x.ref} · ${x.title}${x.host ? ' · ' + x.host : ''}`
          : `${x.ref === 'page' ? '@page' : '@' + x.ref} · ${x.ref === 'page' ? 'no web page here (open the chat beside a page, or use @tab n)' : 'no web tab there'}`);
      if (x.ref === 'panel') {
        const remove = el('button', 'btn small quiet', '×'); remove.type = 'button'; remove.setAttribute('aria-label', 'Remove side panel'); remove.title = 'Remove side panel';
        remove.onclick = () => { $('input').value = $('input').value.replace(/(^|\s)@panel\b/gi, '$1').trim(); previewContext(); autosize(); $('input').focus(); };
        chip.append(remove);
      }
      return chip;
    }));
    ul.hidden = false;
  }, 200);
}

// ---------- send / stop ----------
function setBusy(on) {
  if (on) cancelAttachment();
  S.busy = on;
  $('composer').classList.toggle('steering', on);
  $('stop').hidden = !on;
  $('addAttachment').hidden = on && api.platform === 'win32';
  $('addAttachment').setAttribute('aria-label', on ? 'Lab tools' : 'Add attachment');
  $('addAttachment').title = on ? 'Lab tools' : 'Attachments and tools';
  if (on) {
    closeChatMenus();
    clearTimeout(ctxTimer);
    $('attach').hidden = true;
  } else previewContext();
  renderAction();
}
let startingChat;
// A missing renderer pointer is recoverable from the streaming message. A
// stale reply is not permission to start a turn or steer a replacement.
const activeReply = () => S.messages.findLast(m => m.streaming && m.role === 'assistant');
async function steerReply(chatId, messageId, text) {
  const result = await call(api.steer(chatId, text, messageId));
  if (!result.ok) {
    returnText(chatId, text);
    if (S.chatId !== chatId) return;
    status(result.error === 'not-running' ? 'Reply finished · draft kept' : errText(result), true);
    if (result.error === 'not-running') resync();
  }
}
async function send() {
  if ($('attachmentPreview').open) return;
  if (attachmentJob) { $('cancelAttachment').focus(); return; }
  const text = $('input').value.trim();
  if (text.length > MAX_MESSAGE) { renderAction(); $('input').focus(); return; }
  if (text && S.busy && startingChat?.nonce === S.nonce) {
    if (!startingChat.stopped) {
      startingChat.notes.push(text);
      $('input').value = ''; autosize();
    }
    return '';
  }
  if (text && S.busy && S.chatId) {
    const message = S.live?.messageId || activeReply()?.id;
    if (!message) { resync(); return ''; }
    status('');
    $('input').value = ''; autosize(); $('input').focus();
    await steerReply(S.chatId, message, text);
    return '';
  }
  if (!text || S.busy) return;
  S.model = currentModel();
  if ((!S.provider || !S.model) && (selection || !QUICK.test(text))) return status(modelNeeded(), true);
  status('');
  S.nonce = Math.random().toString(36).slice(2);
  setBusy(true);
  const sentFor = S.chatId;
  const refs = mention?.payload(true);
  const pending = startingChat = { nonce: S.nonce, notes: [], text: $('input').value, tokens: mention?.take() };
  $('input').value = ''; autosize();
  if(/^\/lab\s/i.test(text)){$('lab').checked=true;document.body.classList.add('lab-on');}
  const r = await call(api.send(text, { ...refs, chatId: S.chatId || undefined, continueFrom: S.continueFrom, dashboardId:S.dashboardId || undefined, provider: S.provider, model: S.model, nonce: S.nonce, selectionId: selection?.id,lab:document.getElementById('lab').checked, background: $('bg').checked }));
  if (S.nonce !== pending.nonce) {
    if (!r.ok && !r.messageId && sentFor && !pending.started) returnText(sentFor, pending.text);
    return '';
  }
  if (startingChat === pending) {
    startingChat = null;
    if (!r.ok) mention?.reset(pending.tokens);
    returnText(sentFor, [r.ok ? '' : pending.text, ...pending.notes].filter(Boolean).join('\n'));
  }
  if (r.steered) {
    resync();
    return '';
  }
  if (S.chatId === (r.chatId || sentFor) && (!S.live || S.live.messageId === r.messageId)) setBusy(false); // the reply itself arrives through chat:update 'done'
  if (!r.ok && r.error !== 'stopped') status(errText(r), true);
  loadList();
  if (!r.ok) return '';
  let reply = S.messages.find(m => m.id === r.messageId);
  // The invoke reply can beat streamed events; voice needs this turn's completed answer.
  if (!reply || reply.streaming) {
    const saved = await call(api.get(r.chatId));
    reply = saved.ok ? saved.chat.messages.find(m => m.id === r.messageId) : null;
  }
  return reply?.text || '';
}
async function stop() {
  if (startingChat?.nonce === S.nonce) startingChat.stopped = true;
  const id = S.chatId; if (!id) return;
  const r = await call(api.stop(id));
  setTimeout(resync, r.stopped ? 2500 : 0); // main settles a stopped turn at once; if its final event never came, ask main
}
// Main is the truth: a missed start or done event, or a turn that ended while this page was away, never leaves it answering.
async function resync() {
  const id = S.chatId; if (!id) return;
  const r = await call(api.get(id));
  if (r.ok && S.chatId === id && (r.chat.streaming ? !S.busy : !!S.live || S.messages.some(m => m.streaming))) openChat(id);
}
// a simple command ("open youtube", "search for …") runs without a model; main decides for sure (agent.quickIntent)
const QUICK = /^\s*(?:please\s+)?(?:open|go\s+to|goto|visit|show\s+me|take\s+me\s+to|launch|bring\s+up|pull\s+up|navigate\s+to|search|google|look\s+up)\s+\S/i;
function setBg(on) { $('bg').checked = on; document.body.classList.toggle('bg-on', on); }

// ---------- events from main ----------
function focusReview(cardId) {
  const message = replyNode(activeReply()?.id || '');
  const row = [...(message?.querySelectorAll('.chat-consent[data-answer=""]') || [])].find(el => !cardId || el.dataset.consent === cardId);
  row?.scrollIntoView({ block: 'center' });
  row?.querySelector('.consent-no')?.focus({ preventScroll: true });
}
function listen() {
  api.on('voice:closed', () => { closePreview(); cancelAttachment(); closeChatMenus(); });
  api.on('chat:update', async d => {
    if (!d) return;
    if (d.kind === 'selection-ready') {
      if (attachmentJob?.kind === 'picker' && attachmentJob.request === d.request) $('attachmentProgress').textContent = 'Select on page';
      return;
    }
    if (d.kind === 'focus-turn') {
      if (d.chatId !== S.chatId && !await openChat(d.chatId, false, d)) return;
      const reply = activeReply();
      if (S.busy && d.chatId === S.chatId && d.messageId === reply?.id && d.taskId === reply.taskId && !reply.consentCards?.some(c => !c.answer)) {
        closeChatMenus(); closeSide(); $('input').focus();
      }
      return;
    }
    if (d.kind === 'review') {
      if (d.chatId === S.chatId && d.messageId === activeReply()?.id) focusReview(d.cardId);
      return;
    }
    if (d.kind === 'models') readMedia();
    if (d.kind === 'image-selection') { if (S.busy) return status('Stop the current reply before attaching an image', true); cancelAttachment(); selection = d.selection; renderSelection(); $('input').value = 'Continue discussing this image'; autosize(); $('input').focus(); return; }
    if (d.kind === 'voice-transcript' && d.message) {
      if (S.chatId !== d.chatId) { switchComposer(d.chatId); S.chatId = d.chatId; S.messages = []; $('title').textContent = d.title; autosize(); }
      const i = S.messages.findIndex(m => m.id === d.message.id); if (i >= 0) S.messages[i] = d.message; else S.messages.push(d.message);
      renderLog(); loadList(); return;
    }
    if (d.kind === 'title' && d.chatId === S.chatId) $('title').textContent = d.title;
    if (d.kind === 'dashboard-context') { if(S.busy)return status('Stop the current reply before changing dashboards',true);if(!await newChat())return;dashboardContext(d.id,d.name);if(d.request){keepDraft('new',$('input').value,mention?.take());$('input').value=d.request;}$('input').focus();return; }
    if(d.kind==='dashboard-detached'&&d.chatId===S.chatId)dashboardContext();
    if(d.kind==='dashboard-attached'&&d.chatId===S.chatId)dashboardContext(d.dashboardId,d.dashboardName);
    if (d.kind === 'start' && (d.fromBar || d.nonce && d.nonce === S.nonce)) { // our own send: adopt the chat and show both turns
      if (viewer?.hasDocs() && !await viewer.bind(d.chatId)) return;
      if(d.fromBar){if(S.chatId!==d.chatId){switchComposer(d.chatId);S.messages=[];}setBusy(true);$('lab').checked=d.lab===true;document.body.classList.toggle('lab-on',d.lab===true);}
      S.chatId = d.chatId;
      viewer?.bind(S.chatId);
      delete S.continueFrom;
      dashboardContext(d.dashboardId,d.dashboardName);
      $('title').textContent = d.title;
      if (typeof d.taskId === 'string') d.reply.taskId = d.taskId;
      S.messages.push(d.user, d.reply);
      S.live = { chatId: d.chatId, messageId: d.reply.id };
      if (startingChat && startingChat.nonce === d.nonce) {
        const pending = startingChat;
        startingChat = null;
        pending.started = true;
        if (pending.stopped) {
          $('input').value = [...pending.notes, $('input').value].filter(Boolean).join('\n');
          stop();
        } else if (pending.notes.length) steerReply(d.chatId, d.reply.id, pending.notes.join('\n'));
      }
      selection = null; renderSelection();
      autosize();
      $('attach').hidden = true;
      renderLog([d.user,d.reply]);
      return loadList();
    }
    if (d.kind === 'summarized' && d.chatId === S.chatId) { const m = S.messages.find(x => x.id === d.messageId), node = replyNode(d.messageId); if (m) { m.summarized = true; if (node) fillReply(node, m); } return; }
    if (d.kind === 'wait' && d.chatId === S.chatId) { const m = S.messages.find(x => x.id === d.messageId), node = replyNode(d.messageId); if (m && m.streaming) { m.waiting = d.text || ''; if (node) fillReply(node, m); } return; }
    if(d.kind==='lab'&&d.chatId===S.chatId){$('lab').checked=d.lab===true;document.body.classList.toggle('lab-on',$('lab').checked);}
    if (d.kind === 'consent' && d.chatId === S.chatId) {
      const m = S.messages.find(m => m.id === d.messageId), node = replyNode(d.messageId);
      if (m) {
        const stick = near();
        m.consentCards = d.consentCards;
        renderAction();
        if (node) {
          fillReply(node, m);
          if (stick) Array.from(node.querySelectorAll('.chat-consent')).at(-1)?.scrollIntoView({ block: 'nearest' });
        }
      }
      return;
    }
    if (d.kind === 'tool-steps' && d.chatId === S.chatId) { const m = S.messages.find(m => m.id === d.messageId), node = replyNode(d.messageId); if (m) { m.toolSteps = d.toolSteps; m.stepSymbols = d.stepSymbols; if (node) fillReply(node, m); } return; }
    if(d.kind==='widget-test'&&d.chatId===S.chatId){const m=S.messages.find(m=>m.id===d.messageId),node=replyNode(d.messageId);if(m){m.widgetSteps=d.widgetSteps;if(node)fillReply(node,m);}return;}
    if (d.kind === 'draft') {
      if (d.chatId === S.chatId || drafts.has(d.chatId) || d.messageId && departedReplies.get(d.chatId) === d.messageId) {
        departedReplies.delete(d.chatId);
        returnText(d.chatId, d.text);
        renderList();
      }
      return;
    }
    if (d.kind === 'steer' && d.chatId === S.chatId) { const m = S.messages.find(m => m.id === d.messageId), node = replyNode(d.messageId); if (m) { m.steers = d.steers; if (node) fillReply(node, m); } return; }
    if (d.kind === 'restyle' && d.chatId === S.chatId) { const m = S.messages.find(m => m.id === d.messageId), node = replyNode(d.messageId); if (m) { m.restyle = d.restyle; if (node) fillReply(node, m); } return; }
    if (d.kind === 'docs' && d.chatId === S.chatId) { const m = S.messages.find(m => m.id === d.messageId), node = replyNode(d.messageId); if (m) { m.docs = d.docs; for (const doc of d.docs) docIds.add(doc.id); if (node) fillReply(node, m); } return; }
    if (d.kind === 'memory' && d.chatId === S.chatId) { const m = S.messages.find(m => m.id === d.messageId), node = replyNode(d.messageId); if (m) { m.memories = d.memories; if (node) fillReply(node, m); } }
    if (d.kind === 'schedule' && d.chatId === S.chatId && d.message) {
      const i = S.messages.findIndex(m => m.id === d.message.id);
      if (i >= 0) { S.messages[i] = d.message; const node = replyNode(d.message.id); if (node) fillReply(node, d.message); }
      return;
    }
    if (d.kind === 'done' && d.chatId === S.chatId && d.message) {
      const i = S.messages.findIndex(m => m.id === d.message.id);
      if (i >= 0) { S.messages[i] = d.message; const node = replyNode(d.message.id); if (node) fillReply(node, d.message); }
      if (S.live?.messageId === d.message.id) S.live = null;
      renderSpend();
      if (!S.live && !startingChat) setBusy(false);
    }
    if (d.kind === 'start' && d.chatId === S.chatId && d.nonce !== S.nonce) return openChat(S.chatId, true); // sent from the other view
    if (d.kind === 'show' && typeof d.chatId === 'string' && /^[a-f0-9]{16}$/.test(d.chatId)) return window.epochShowChat(d); // 70: a Recall result; §121: the chat moving between dock and tab
    if (d.kind === 'show-new') return window.epochShowChat({ chatId: null, draft: d.draft });
    if (d.kind === 'mode' || d.kind === 'models') return loadModels(true); // a key added or cleared, a list refreshed
    if (d.kind === 'favourites') return loadModels(); // §435: starred here or in Settings; the pick stays
    if (d.kind === 'list' && d.deleted) {
      if (d.deleted === S.chatId) await newChat();
      drafts.delete(d.deleted);
      departedReplies.delete(d.deleted);
    }
    loadList();
  });
  api.on('takeover:update', d => { // the reply's live step, and whether the owner has the wheel
    if (!d || !Array.isArray(d.tasks)) return;
    S.tasks = d.tasks.filter(t => t && typeof t.id === 'string');
    const m = S.live && S.messages.find(x => x.id === S.live.messageId), node = m && replyNode(m.id);
    if (node) fillReply(node, m); // at once: a step or a pause is rare, unlike streamed text
  });
  api.on('chat:delta', d => {
    if (!d || !S.live || d.messageId !== S.live.messageId) return;
    const m = S.messages.find(x => x.id === d.messageId);
    if (!m) return;
    m.text += d.text;
    voice.delta?.(m.text);
    paintLive();
  });
}

// ---------- wiring ----------
function autosize() {
  const stick = near(), t = $('input'), box = $('composer'), before = box.getBoundingClientRect();
  renderAction();
  box.classList.toggle('empty-input', !t.value.length);
  t.style.height='auto';t.style.height=Math.min(t.scrollHeight,Math.min(220,innerHeight*.3))+'px';
  const after = box.getBoundingClientRect();
  if (stick && before.height !== after.height) $('log').scrollTop = $('log').scrollHeight;
  if (before.top !== after.top) window.EpochPageMotion?.animate(box,[{translate:'0px '+(before.top-after.top)+'px'},{translate:'0px 0px'}],'--t-base','--ease-std');
}
function openSide() { chatList.setOpen(true); }
function closeSide() { chatList.closeDrawer(); }
function closeChatMenus() {
  closeMenu(); mention?.close(); chatList.closeMenu();
  $('attachmentMenu').hidden = true; $('addAttachment').setAttribute('aria-expanded', 'false');
}

// Owner-picked content remains attached until Send or Remove.

const preview = $('attachmentPreview'), previewImage = $('previewImage'), previewSize = $('previewSize');
let inspecting = null;
function closePreview() {
  inspecting = null;
  if (preview.open) preview.close();
  previewImage.onload = previewImage.onerror = null;
  previewImage.removeAttribute('src');
  $('previewCrop').hidden = $('previewWords').hidden = $('previewSite').hidden = true;
  $('previewName').textContent = $('previewSite').textContent = $('previewText').textContent = $('previewState').textContent = '';
  previewSize.setAttribute('aria-pressed', 'false');
}
async function previewAttachment(event) {
  if (!selection || attachmentJob || preview.open) return;
  const task = inspecting = { target:selection };
  const name = $('previewName'), site = $('previewSite'), state = $('previewState');
  name.textContent = selection.dropped ? selection.text : 'Page selection';
  if (selection.url) {
    try { site.textContent = new URL(selection.url).host; site.hidden = !site.textContent; } catch {}
  }
  state.textContent = 'Opening…'; state.hidden = false;
  // showModal remembers this button for Done, Escape and backdrop dismissals.
  event.currentTarget.focus({ preventScroll:true });
  preview.showModal();
  preview.querySelector('.preview-content').scrollTop = 0;
  const r = await call(api.selectionAction(task.target.id, 'preview'));
  if (inspecting !== task || !preview.open || task.target !== selection) return;
  if (!r.ok) { state.textContent = errText(r); return; }
  if (r.text) {
    $('previewText').textContent = r.text;
    $('previewLabel').hidden = !!selection.dropped;
    $('previewWords').hidden = false;
  }
  if (!r.image) { state.hidden = !!r.text; state.textContent = r.text ? '' : 'Empty file'; return; }
  previewImage.onload = () => {
    if (inspecting !== task) return;
    state.hidden = true; $('previewCrop').hidden = false;
    $('previewCrop').scrollTo(0, 0);
    fitPreview();
  };
  previewImage.onerror = () => { if (inspecting === task) state.textContent = 'Image unavailable'; };
  previewImage.src = r.image;
}
function fitPreview() {
  if (!preview.open || $('previewCrop').hidden || previewSize.getAttribute('aria-pressed') === 'true') return;
  previewSize.disabled = previewImage.clientWidth >= previewImage.naturalWidth && previewImage.clientHeight >= previewImage.naturalHeight;
  previewSize.title = previewSize.disabled ? '' : 'Actual size';
}
previewSize.onclick = e => {
  const crop = $('previewCrop'), b = previewImage.getBoundingClientRect();
  const actual = previewSize.getAttribute('aria-pressed') === 'false';
  previewSize.setAttribute('aria-pressed', String(actual));
  if (!actual) { fitPreview(); return; }
  previewSize.title = 'Fit';
  const x = e.detail ? (e.clientX - b.left) / b.width : .5, y = e.detail ? (e.clientY - b.top) / b.height : .5;
  crop.scrollTo(previewImage.clientWidth * x - crop.clientWidth / 2, previewImage.clientHeight * y - crop.clientHeight / 2);
};
window.addEventListener('resize', fitPreview);
$('previewDone').onclick = closePreview;
preview.addEventListener('keydown', e => e.stopPropagation());
// A hidden view can defer the close event until a later paint. Clear the
// decoded crop immediately when Escape or a backdrop press requests dismissal.
preview.addEventListener('cancel', e => { e.preventDefault(); closePreview(); });
preview.addEventListener('close', () => { if (!preview.open) closePreview(); });
function renderSelection() {
  if (inspecting) closePreview();
  const chip = $('selectionChip'); chip.replaceChildren(); chip.hidden = !selection || !!attachmentJob;
  if (chip.hidden) return;
  const canPreview = selection.kind !== 'pdf';
  const entry = canPreview ? button('', 'attachment-open', 'Preview ' + (selection.text || 'page selection'), previewAttachment) : el('div', 'attachment-open');
  if (canPreview) entry.setAttribute('aria-haspopup', 'dialog');
  if (!selection.dropped) entry.append($('attachmentIcon').content.cloneNode(true));
  if (selection.thumbnail) {
    const img = document.createElement('img'); img.alt = '';
    img.onload = () => {
      const ratio = img.naturalWidth / img.naturalHeight;
      if (ratio > 4 || ratio < .27) img.hidden = true;
      else entry.querySelector('svg')?.remove();
    };
    img.src = selection.thumbnail; entry.append(img);
  }
  const actions = el('div', 'selection-actions');
  const name = el('span', 'selection-name', selection.text || 'Page selection');
  name.dir = 'auto'; name.title = name.textContent;
  const widgets = !selection.dropped && selection.canWidget !== false;
  chip.classList.toggle('file', !widgets);
  entry.append(name);
  if (canPreview) entry.append(el('span', 'preview-link mono', 'Preview'));
  chip.append(entry, actions);
  for (const [action, title] of [...(widgets ? [['widget', 'Make a widget'], ['watch', 'Watch this']] : []), ['ask', 'Ask'], ['remove', 'Remove']]) {
    const b = el('button', 'btn small quiet', title); b.type = 'button';
    b.addEventListener('click', async () => {
      if (action === 'ask') { $('input').focus(); return; }
      const target = selection;
      const r = await call(api.selectionAction(target.id, action));
      if (selection !== target) return;
      if (!r.ok) return status(errText(r), true);
      if (action === 'remove') { selection = null; renderSelection(); renderAction(); $('input').focus(); } else status('Review the dashboard draft');
    }); actions.append(b);
  }
}
// A draft can have no chat ID. Own the asynchronous work by this exact
// attempt, including the time spent reading a drop before it reaches main.
function startAttachment(kind, label) {
  const job = attachmentJob = { kind, request: ++attachmentSerial, previous: selection };
  $('attachmentMenu').hidden = true; $('addAttachment').setAttribute('aria-expanded', 'false');
  $('addAttachment').disabled = true;
  $('attachmentWait').hidden = false;
  $('attachmentProgress').textContent = label;
  status(''); renderSelection(); renderAction();
  return job;
}
function closeAttachment() {
  attachmentJob = null;
  $('attachmentWait').hidden = true; $('attachmentProgress').textContent = '';
  $('addAttachment').disabled = false;
  renderSelection(); renderAction();
}
function cancelAttachment(focus = false) {
  if (!attachmentJob) return;
  if (attachmentJob.kind === 'picker') void call(api.cancelSelection(attachmentJob.request));
  closeAttachment();
  if (focus) $('input').focus();
}
function finishAttachment(job, r) {
  if (job !== attachmentJob) {
    // A replacement may already have committed in main when Cancel won
    // locally. Retire only that result. Its predecessor has been pruned.
    if (r.ok && r.selection?.id) {
      void call(api.selectionAction(r.selection.id, 'remove'));
      if (selection && selection === job.previous) { selection = null; renderSelection(); }
    }
    return;
  }
  if (r.ok) selection = r.selection;
  closeAttachment();
  if (!r.ok && r.error !== 'cancelled') status(errText(r), true);
  if (!document.hidden) $('input').focus();
}
async function attachFile(file) {
  if (S.busy || attachmentJob || preview.open) return;
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const text = !pdf && (file.type.startsWith('text/') || file.type === 'application/json' || /\.(txt|md|markdown|csv|tsv|json|log|xml|yaml|yml|js|ts|py|html|css|sh|sql)$/i.test(file.name));
  if (file.size > (text ? 200 * 1024 : 20 * 1024 * 1024)) return status(pdf ? 'Choose a PDF of 20 MB or less' : text ? 'Choose a text file of 200 KB or less' : 'Images must be 20 MB or less', true);
  const job = startAttachment('file', 'Attaching file…');
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch {
    if (attachmentJob === job) { closeAttachment(); status('Couldn’t read this file', true); }
    return;
  }
  if (job !== attachmentJob) return;
  finishAttachment(job, await call(api.attachFile(bytes, file.name, file.type)));
}
document.addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', e => { const f = e.dataTransfer?.files[0]; if (!f) return; e.preventDefault(); attachFile(f); });
$('input').addEventListener('paste', e => { const f = e.clipboardData?.files[0]; if (f) { e.preventDefault(); attachFile(f); } });
async function selectOnPage() {
  if (S.busy || attachmentJob || preview.open) return;
  const job = startAttachment('picker', 'Preparing selection…');
  finishAttachment(job, await call(api.selectPage(job.request)));
}

let mediaStt = false;
// Re-read on show and on key changes: a key added while this panel is open must reveal voice without a reload.
const readMedia = () => window.epochMedia?.capabilities().then(c => { mediaStt = !!(c?.ok && c.stt); renderAction(); }).catch(() => {});
readMedia(); document.addEventListener('visibilitychange', () => { if (!document.hidden) readMedia(); });
let dictationAvailable = false, dictationHelp = '', dictationTimer, utterance, dictationCapture, dictationStarting = false, dictationGeneration = 0;
function renderAction() {
  if ($('mic')) $('mic').hidden = !(dictationAvailable || mediaStt);
  const length = $('input').value.trim().length, text = !!length;
  const over = length - MAX_MESSAGE;
  const warning = over > 0 ? 'Shorten by ' + over.toLocaleString() + (over === 1 ? ' character' : ' characters') + ' to send' : '';
  if ($('messageLimit').textContent !== warning) $('messageLimit').textContent = warning;
  $('messageLimit').hidden = !warning;
  $('input').setAttribute('aria-invalid', String(!!warning));
  const ready = !!S.provider && !!S.model;
  $('send').hidden = !text;
  const waiting = S.busy && activeReply()?.consentCards?.some(c => !c.answer);
  const placeholder = S.busy ? (waiting ? 'Give a different instruction' : 'Steer this reply') :
    S.dashboardId ? 'Add a widget, move or remove one…' : 'Message';
  if ($('input').placeholder !== placeholder) $('input').placeholder = placeholder;
  $('input').setAttribute('aria-label', S.busy ? placeholder : 'Message');
  const label = S.busy ? waiting ? 'Decline & steer' : 'Steer' : 'Send';
  $('reviewRequest').hidden = !waiting;
  $('sendLabel').hidden = !S.busy;
  if ($('sendLabel').textContent !== label) $('sendLabel').textContent = label;
  $('send').setAttribute('aria-label', label);
  const quick = !ready && !S.busy && !selection && QUICK.test($('input').value);
  $('send').disabled = !!attachmentJob || !!warning || !ready && !S.busy && !quick;
  $('send').title = warning || (attachmentJob ? 'Finish or cancel the attachment' : $('send').disabled ? modelNeeded() : label + ' (Enter)');
  $('voice').hidden = !!attachmentJob || S.busy || text || !(dictationAvailable || mediaStt) || !ready && !window.epochVoiceChat?.canStartWithoutModel?.();
  if ($('voiceEngineButton')) $('voiceEngineButton').hidden = !!attachmentJob || S.busy || !!text || !(dictationAvailable || mediaStt);
}
function stopDictation() {
  dictationGeneration++; dictationStarting = false; clearTimeout(dictationTimer);
  const capture = dictationCapture; dictationCapture = null; capture?.close(); window.EpochAudio?.close(); $('voiceState').hidden = true;
}
// The native call cannot report success: if no text arrives within 8 s, stop and say where dictation is turned on.
async function dictate() {
  if (dictationCapture || dictationStarting) { stopDictation(); return false; }
  const generation = ++dictationGeneration; dictationStarting = true;
  const caps = await window.epochMedia.capabilities(); if (generation !== dictationGeneration) return false;
  if (caps.stt) {
    const r = await window.epochMedia.confirm('transcribe'); if (generation !== dictationGeneration) return false; if (!r.ok) { dictationStarting = false; status(r.message, true); return false; }
    const armed = await window.epochMedia.armMic(r.confirmationToken); if (generation !== dictationGeneration) return false; if (!armed.ok) { dictationStarting = false; status(armed.message, true); return false; }
    let prefix = $('input').value;
    const insert = (text, done) => { if (generation !== dictationGeneration) return; clearTimeout(dictationTimer); dictationTimer = setTimeout(stopDictation, 120000); $('input').value = prefix + (prefix && !/\s$/.test(prefix) ? ' ' : '') + text; if (done) prefix = $('input').value; $('input').dispatchEvent(new Event('input', { bubbles: true })); };
    try {
      const capture = await window.EpochAudio.transcribingMic({ confirmationToken: r.confirmationToken,
        onTranscript: p => insert(p.text, p.done), onStatus: text => status(text),
        onSpeechEnd: async blob => { const result = await window.epochMedia.transcribe({ audio: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || 'audio/webm', feature: 'voice', confirmationToken: r.confirmationToken }); if (result.ok) insert(result.text, true); else { status(result.message, true); dictationCapture?.close(); } },
        onClose: () => { if (generation !== dictationGeneration) return; dictationGeneration++; dictationCapture = null; dictationStarting = false; clearTimeout(dictationTimer); $('voiceState').hidden = true; window.epochMedia.stop(); } });
      if (generation !== dictationGeneration) { capture.close(); return false; } dictationCapture = capture; dictationStarting = false; $('voiceState').prepend(capture.meter); $('voiceState').hidden = false; dictationTimer = setTimeout(stopDictation, 120000);
      return true;
    } catch (e) { if (generation === dictationGeneration) { dictationStarting = false; status(e.voiceMessage || 'Microphone could not start', true); } return false; }
  }
  dictationStarting = false;
  const before = $('input').value;
  $('input').focus();
  const r = await call(api.dictation());
  if (!r.ok) { status(errText(r), true); return false; }
  clearTimeout(dictationTimer);
  dictationTimer = setTimeout(() => { if ($('input').value === before) { voice.stop(); status(dictationHelp, true); } }, 8000);
  return true;
}
const dictationVoice = window.EpochVoice.create({
  input: () => $('input').value,
  listen: dictate,
  stopListening: () => { stopDictation(); $('input').blur(); },
  send,
  cancelSpeech: () => window.speechSynthesis?.cancel(),
  state: (active, phase) => {
    $('voiceState').hidden = !active;
    if ($('voiceMic')) $('voiceMic').hidden = !active || phase !== 'listening';
  },
  speak: text => new Promise(async resolve => {
    if ((await window.epochMedia?.capabilities())?.isTest) return resolve(true);
    const synth = window.speechSynthesis, local = synth?.getVoices().find(v => v.localService);
    if (!local) return resolve(false);
    utterance = new SpeechSynthesisUtterance(text); utterance.voice = local;
    utterance.onend = () => resolve(true); utterance.onerror = () => resolve(false); synth.speak(utterance);
  })
});
const voice = window.EpochVoiceHost ? window.EpochVoiceHost.install({ legacy: dictationVoice, input: $('input'), send, cancelSend: stop, state: active => { $('voiceState').hidden = !active; }, status, chatId: () => S.chatId, busy: () => S.busy, onEngineChange: renderAction, onCaps: c => { mediaStt = !!(c?.ok && c.stt); renderAction(); } }) : dictationVoice;
window.epochVoiceChat = voice;
const chatList = window.EpochChatList.install({ api, dock: DOCK, rename: renameRow, status, remove: async c => {
  const r = await call(api.delete(c.id));
  if (!r.ok) { status(errText(r), true); return false; }
  if (S.chatId === c.id) await newChat();
  drafts.delete(c.id);
  await loadList(); return true;
} });
addEventListener('pagehide', () => { closeChatMenus(); voice.stop(); if (S.chatId) api.closeConsent(S.chatId); });
addEventListener('pageshow', resync); document.addEventListener('visibilitychange', () => { if (!document.hidden) resync(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { closeChatMenus(); if (!voice.isRealtime?.()) voice.stop(); } });
function init() {
  if (!api) { status('This page only works inside Epoch', true); return; }
  emptyEl = $('empty');
  listen();
  document.body.classList.toggle('dock', DOCK);
  $('expand').hidden = !DOCK; $('dockChat').hidden = DOCK;
  $('expand').addEventListener('click', () => call(api.expand(S.chatId, $('input').value)));
  $('dockChat').addEventListener('click', () => call(api.collapse(S.chatId, $('input').value)));
  $('new').addEventListener('click', newChat);
  $('newTop').addEventListener('click', newChat);
  let searchTimer = 0;
  $('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadList, 150); });
  wireMenu();
  mention = window.EpochChatMention.mount({ input: $('input'), api, enabled: () => !S.busy, changed: () => { autosize(); previewContext(); } });
  $('addPage').addEventListener('click', () => {
    $('attachmentMenu').hidden = true; $('addAttachment').setAttribute('aria-expanded', 'false');
    const t = $('input');
    if (!/(^|\s)@page\b/.test(t.value)) t.value = ('@page ' + t.value).trimEnd() + ' ';
    t.focus();
    autosize();
    previewContext();
  });
  $('composer').addEventListener('submit', e => { e.preventDefault(); send(); });
  $('voice').onclick = () => voice.start();
  $('voiceState').onclick = () => { if (dictationCapture || dictationStarting) stopDictation(); else voice.stop(); };
  $('mic').onclick = () => { if (dictationCapture || dictationStarting) return stopDictation(); voice.stop(); dictate(); };
  call(api.dictationState()).then(r => { dictationAvailable = r.ok && r.supported; dictationHelp = r.help || ''; $('mic').hidden = !(dictationAvailable || mediaStt); renderAction(); });
  $('reviewRequest').onclick = () => focusReview();
  $('stop').addEventListener('click', stop);
  $('input').addEventListener('input', e => { autosize(); previewContext(); voice.changed(e.isComposing); });
  $('input').addEventListener('compositionstart', () => voice.changed(true));
  $('input').addEventListener('compositionend', () => voice.changed());
  $('input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!e.repeat) send(); }
  });
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); return; }
    if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
    if (attachmentJob) { e.preventDefault(); cancelAttachment(true); return; }
    if (voice.active()) voice.stop();
    else if (S.busy) stop();
    else if (document.body.classList.contains('side-open')) closeSide();
  });
  renderLog();
  loadList();
  loadModels();
  call(api.takeover.list()).then(r => { if (r.ok && Array.isArray(r.tasks)) S.tasks = r.tasks; });
  $('input').focus();
}
init();
$('bg').onchange = () => setBg($('bg').checked);

$('lab').onchange=()=>{document.body.classList.toggle('lab-on',$('lab').checked);if(S.chatId)call(api.setLab(S.chatId,$('lab').checked));};
$('labFiles').onclick=()=>call(api.lab());
function labCard(p){if(!(p.kind?.startsWith('lab')||p.kind==='background'||p.kind==='ghosts'||p.kind==='tab-edits'||p.kind==='action')||document.querySelector('[data-prompt="'+p.id+'"]'))return;const at=performance.now();const card=document.createElement('div');card.className=p.kind.startsWith('lab')?'lab-card':'prompt-card';card.dataset.prompt=p.id;card.dataset.kind=p.kind;const text=document.createElement('p');text.textContent=p.text;card.append(text);for(const c of p.choices){const b=document.createElement('button');b.className='btn small';b.textContent=c.label;b.onclick=()=>{if(performance.now()-at>=500)call(api.reply(p.id,c.id));};card.append(b);}if(emptyEl?.isConnected)emptyEl.remove();const log=document.getElementById('log');log.append(card);log.scrollTop=log.scrollHeight;}
api.on('prompt:ask',labCard);api.on('prompt:settled',p=>{const c=document.querySelector('[data-prompt="'+p.id+'"]');if(c?.dataset.kind==='lab'&&p.choice==='yes'){$('lab').checked=true;document.body.classList.add('lab-on');}c?.remove();});api.prompts().then(r=>(r.prompts||[]).forEach(labCard));

$('attachPanel').addEventListener('click', () => {
    if (!/(^|\s)@panel\b/i.test($('input').value)) $('input').value = ($('input').value.trimEnd() + ' @panel ').trimStart();
    $('attachmentMenu').hidden = true; $('addAttachment').setAttribute('aria-expanded', 'false'); previewContext(); autosize(); $('input').focus();
  });
function attachmentItems() {
  return [...$('attachmentMenu').querySelectorAll('button,input')].filter(item => !item.disabled && item.getClientRects().length);
}
$('addAttachment').addEventListener('click', () => {
  const menu = $('attachmentMenu');
  menu.hidden = !menu.hidden;
  $('addAttachment').setAttribute('aria-expanded', String(!menu.hidden));
  if (!menu.hidden) attachmentItems()[0]?.focus();
});
$('selectPage').addEventListener('click', selectOnPage);
$('cancelAttachment').addEventListener('click', () => cancelAttachment(true));
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); selectOnPage(); } if (e.key === 'Escape') { $('attachmentMenu').hidden = true; $('addAttachment').setAttribute('aria-expanded', 'false'); } });
document.addEventListener('mousedown', e => { if (!e.target.closest('#attachmentMenu,#addAttachment')) { $('attachmentMenu').hidden = true; $('addAttachment').setAttribute('aria-expanded', 'false'); } });

$('attachmentMenu').addEventListener('keydown', e => {
  const items = attachmentItems(), i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); $('attachmentMenu').hidden = true; $('addAttachment').setAttribute('aria-expanded', 'false'); $('addAttachment').focus(); }
});

if (typeof MutationObserver !== 'undefined') new MutationObserver(() => { if (document.documentElement.dataset.epochAi === 'off') { voice.stop(); stopDictation(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-epoch-ai'] });
