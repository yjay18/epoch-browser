// Top bar UI. OWNER: UI builder. Contract: ../ARCHITECTURE.md (13 for pass 2, 14.10 for pass 3, 16.8 for pass 4).
// Talks to main only through window.dot (preload-shell.js). No other globals, no network.
'use strict';
// `dot` is the global from preload-shell.js; contextBridge makes it non-configurable, so redeclaring it is a SyntaxError.
const $ = s => document.querySelector(s);
// Titles, URLs and agent text only ever reach the DOM through textContent.
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
// Every dot call should resolve to a Result; this also covers a handler or preload method main never registered.
const call = p => Promise.resolve(p).then(r => r || { ok: false, error: 'internal' }, () => ({ ok: false, error: 'internal' }));

const bar = $('.bar'), tabsEl = $('#tabs'), address = $('#address'), urlBox = $('.url'), cmd = $('#cmd'), term = $('#term'), menu = $('#menu');
const keyEl = $('#key'), stopBtn = $('#stop');
const panel = $('#agent'), agentQ = $('#agentQ'), agentLog = $('#agentLog'), agentOut = $('#agentOut'), confirmEl = $('#confirm');
const spaceBtn = $('#space'), blockedBtn = $('#blocked'), zoomBtn = $('#zoom'), suggest = $('#suggest');
const findEl = $('#find'), findTools = $('#findTools'), findCount = $('#findCount');
const promptEl = $('#prompt'), promptText = $('#promptText'), promptChoices = $('#promptChoices'), promptMore = $('#promptMore');
const dlChip = $('#dl'), list = $('#list'), listTitle = $('#listTitle'), listItems = $('#listItems'), listFoot = $('#listFoot');
const chatBtn = $('#chat'), ghostsBtn = $('#ghosts'), modeBtn = $('#mode'), spendBtn = $('#spend'), bmEl = $('#bookmarks');
document.documentElement.classList.toggle('mac', dot.platform === 'darwin');

let tabs = [], activeId = 0, space = 'home', spaces = [], homeCmds = [], homeLoading = null;
let agentBusy = false, overlayOn = false, keyMode = false, findMode = false;
const active = () => tabs.find(t => t.id === activeId);
const norm = s => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
const isEditable = n => !!n && n.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
// Mirrors URL rules 3-6 in tabs.normalizeInput: scheme://…, localhost, IPv4, name.tld; never anything with spaces.
const looksLikeUrl = s => !/\s/.test(s) &&
  /^(?:[a-z][a-z0-9+.-]*:\/\/\S+|(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|[^/:?#]+\.[a-z]{2,})(?::\d+)?(?:[/?#]\S*)?)$/i.test(s);
// Same as main's guard: a pasted key never becomes a search, an address, a suggestion or a prompt.
const KEYISH = /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:gsk|fw|hf)_[A-Za-z0-9]{20,}|(?:xai|pplx)-[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,})/;

// ---------- feedback ----------
const ERR = {
  'no-keychain': 'the macOS Keychain is not available',
  'key-in-text': 'that looks like an API key · use /key',
  stopped: 'stopped',
  'blocked-url': 'blocked · only http, https and project files',
  'bad-input': 'that does not look like an address',
  'unknown-command': 'unknown command · type / to see the menu',
  'no-home': 'no home tab is open',
  'no-tab': 'that tab is gone',
  timeout: 'that took too long',
  busy: 'the agent is busy · one task at a time',
  refused: 'declined · the model would not do that',
  'step-limit': 'stopped · step limit reached',
  'no-page': 'open a web page first',
  cancelled: 'cancelled',
  'not-found': 'that is gone',
  paused: 'paused · a spend cap was reached',
  'not-approved': 'not approved',
  expired: 'that API key has expired · /key replaces it'
};
// no-key and no-model: main's message names the provider or the fix, so it wins over ours.
const errText = r => (r.error === 'no-key' && (r.message || 'no API key · type /key to add one')) ||
  (r.error === 'no-model' && (r.message || 'no model set · type /model')) ||
  (r.error === 'quota' && (r.message || 'the provider is rate-limiting · try again shortly')) ||   // free tier: main names the provider
  ERR[r.error] || r.message || r.error || 'something went wrong';

const PLACEHOLDER = cmd.placeholder, FIND_PH = findEl.placeholder;
// name: provider label ('Anthropic', 'OpenRouter', …) or '' while unknown.
const keyPhFor = (name, set) => (set ? `your ${name ? name + ' ' : ''}key is set · paste a new one to replace it · esc cancels`
  : `paste your ${name ? name + ' ' : ''}API key · enter saves to Keychain · esc cancels`);
let keyPh = keyPhFor('', false), echoTimer = 0;
// road.html's echo line is hidden in embed mode, so short feedback lives in the placeholder of row 2's visible field.
function echo(text, ms = 2200) {
  clearTimeout(echoTimer); unecho();
  (keyMode ? keyEl : findMode ? findEl : cmd).placeholder = text; term.classList.add('echo');
  echoTimer = setTimeout(unecho, ms);
}
function unecho() { cmd.placeholder = PLACEHOLDER; keyEl.placeholder = keyPh; findEl.placeholder = FIND_PH; term.classList.remove('echo'); }

// The shell view can only paint below the bar while main has stretched it over the whole window.
// Only the menu, the agent panel (which holds the confirm card), the omnibox list and the list panel ask for it.
function syncOverlay() {
  const want = !menu.hidden || !panel.hidden || !suggest.hidden || !list.hidden;
  document.body.classList.toggle('overlay', want);
  if (want !== overlayOn) { overlayOn = want; call(dot.ui.overlay(want)); }
}

// ---------- tabs ----------
const tabNodes = new Map();
const favOk = u => typeof u === 'string' && u.startsWith('data:image/png;base64,');   // main draws every favicon (never a page's URL)
function makeTab(id) {
  const n = el('div', 'tab'); n.setAttribute('role', 'tab'); n.dataset.id = id;
  const x = el('button', 'x', '×'); x.tabIndex = -1; x.setAttribute('aria-label', 'Close tab');
  n.append(el('span', 'ico'), el('span', 't'), x);
  return n;
}
function setIcon(n, fav) {
  if (n.fav === fav) return;
  n.fav = fav;
  const ico = n.querySelector('.ico');
  if (!fav) return ico.replaceChildren(el('i', 'led'));
  const img = el('img'); img.alt = ''; img.src = fav;
  img.onerror = () => img.replaceWith(el('i', 'led'));
  ico.replaceChildren(img);
}
let shownActive = 0;
// Keyed update, so a click is not lost when a load event re-renders mid-press. Only this space's tabs arrive.
function renderTabs() {
  tabs.forEach((t, i) => {
    let n = tabNodes.get(t.id);
    if (!n) tabNodes.set(t.id, n = makeTab(t.id));
    if (tabsEl.children[i] !== n) tabsEl.insertBefore(n, tabsEl.children[i] || null);
    const on = t.id === activeId, title = t.title || t.url || 'new tab';
    n.setAttribute('aria-selected', String(on)); n.tabIndex = on ? 0 : -1;
    n.classList.toggle('loading', !!t.loading); n.classList.toggle('home', !!t.isHome); n.classList.toggle('err', !!t.error);
    n.title = t.error === 'crash' ? title + ' · stopped working' : t.error ? title + ' · did not load' : title;
    n.querySelector('.t').textContent = title;
    setIcon(n, !t.loading && favOk(t.favicon) ? t.favicon : '');   // the LED pulses while loading
  });
  const live = new Set(tabs.map(t => t.id));
  for (const [id, n] of tabNodes) if (!live.has(id)) { n.remove(); tabNodes.delete(id); }
  if (activeId !== shownActive) { shownActive = activeId; tabNodes.get(activeId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
tabsEl.addEventListener('mousedown', e => {
  const n = e.target.closest('.tab');
  if (n && e.button === 0 && !e.target.closest('.x') && +n.dataset.id !== activeId) call(dot.tabs.activate(+n.dataset.id));
});
tabsEl.addEventListener('click', e => { const n = e.target.closest('.x') && e.target.closest('.tab'); if (n) call(dot.tabs.close(+n.dataset.id)); });
tabsEl.addEventListener('auxclick', e => { const n = e.button === 1 && e.target.closest('.tab'); if (n) call(dot.tabs.close(+n.dataset.id)); });
tabsEl.addEventListener('keydown', e => {
  const n = e.target.closest('.tab'); if (!n) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); call(dot.tabs.activate(+n.dataset.id)); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); call(dot.tabs.close(+n.dataset.id)); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') (e.key === 'ArrowRight' ? n.nextElementSibling : n.previousElementSibling)?.focus();
});
function newTab() { call(dot.tabs.new()).then(() => focusCmd()); }

// ---------- row 1: space, navigation, address ----------
let shown = { id: 0, url: '' }, submitted = false, freshClick = false;
function restoreAddress() { const t = active(); shown = { id: t?.id || 0, url: t?.url || '' }; address.value = shown.url; }
function renderNav() {
  const t = active();
  $('#back').disabled = !t?.canGoBack; $('#forward').disabled = !t?.canGoForward; $('#reload').disabled = !t;
  urlBox.classList.toggle('busy', !!t?.loading); urlBox.classList.toggle('home', !!t?.isHome); urlBox.classList.toggle('err', !!t?.error);
  bar.classList.toggle('loading', !!t?.loading);   // the dotted hairline sweeps while the active tab loads
  spaceBtn.textContent = space; spaceBtn.classList.toggle('away', space !== 'home');
  const b = t?.blocked > 0 ? t.blocked : 0;
  blockedBtn.hidden = !b;
  if (b) { blockedBtn.textContent = '⦸ ' + b; blockedBtn.title = `${b} blocked on this page · click to stop blocking on this site`; }
  const z = Number(t?.zoom) || 100;
  zoomBtn.hidden = z === 100;
  if (z !== 100) zoomBtn.textContent = z + '%';
  // Never overwrite while focused; otherwise only when the tab or its URL changed, so a just-typed address
  // is not flashed back to the old URL by did-start-loading.
  if (document.activeElement !== address && (t?.id !== shown.id || t?.url !== shown.url)) restoreAddress();
}
// The field was a <label>; a press on its padding or LED still focuses the address.
urlBox.addEventListener('mousedown', e => { if (e.target === urlBox || e.target.classList.contains('led')) { e.preventDefault(); address.focus(); } });
address.addEventListener('focus', () => address.select());
address.addEventListener('mousedown', () => { freshClick = document.activeElement !== address; });
address.addEventListener('mouseup', e => { if (freshClick) { e.preventDefault(); address.select(); freshClick = false; } });
address.addEventListener('input', updateSuggest);
address.addEventListener('keydown', async e => {
  if (e.key === 'Escape') { if (suggest.hidden) restoreAddress(); return; }   // then the global Esc ladder runs
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && sugItems.length) {
    e.preventDefault();
    const n = sugItems.length;   // -1 = no highlight: Enter does what the typed text says
    sugSel = e.key === 'ArrowDown' ? (sugSel + 1 >= n ? -1 : sugSel + 1) : (sugSel < 0 ? n - 1 : sugSel - 1);
    renderSuggest(); $('#sug' + sugSel)?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  const pick = sugSel >= 0 ? sugItems[sugSel] : null;
  closeSuggest();
  if (pick) return openSuggestion(pick);
  const v = address.value.trim();
  if (KEYISH.test(v)) { restoreAddress(); address.blur(); return echo(ERR['key-in-text'], 4000); }
  if (v.startsWith('/')) { restoreAddress(); address.blur(); return run(v); }
  submitted = true;
  if (await go(v)) address.blur(); else submitted = false;   // keep focus on a blocked address so it can be fixed
});
address.addEventListener('blur', () => { closeSuggest(); if (!submitted) restoreAddress(); submitted = false; });
$('#back').onclick = () => call(dot.nav.back());
$('#forward').onclick = () => call(dot.nav.forward());
$('#reload').onclick = () => call(dot.nav.reload());
$('#newtab').onclick = newTab;
spaceBtn.onclick = () => (listKind === 'spaces' ? closeList() : showSpaces());
blockedBtn.onclick = toggleBlock;
zoomBtn.onclick = async () => { const r = await call(dot.zoom.set('reset')); if (!r.ok) echo(errText(r)); };

async function go(input) {
  const r = await call(dot.nav.go(input));
  if (!r.ok) echo(errText(r));
  return r.ok;
}

// ---------- omnibox: suggestions under the address field ----------
const KIND = { url: 'open', search: 'web', tab: 'tab', bookmark: 'bookmark', history: 'history' };   // main's kinds; 'command' is the shell's own
let sugItems = [], sugSel = -1, sugTimer = 0, sugSeq = 0;
function renderSuggest() {
  suggest.replaceChildren(...sugItems.map((s, i) => {
    const li = el('li'); li.id = 'sug' + i; li.dataset.i = i; li.dataset.kind = s.kind;
    li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(i === sugSel));
    li.append(el('span', 'k', KIND[s.kind] || ''), el('span', 't', s.title), el('span', 'u', s.url));
    return li;
  }));
  suggest.hidden = !sugItems.length;
  address.setAttribute('aria-expanded', String(!suggest.hidden));
  if (sugSel >= 0 && sugItems.length) address.setAttribute('aria-activedescendant', 'sug' + sugSel); else address.removeAttribute('aria-activedescendant');
  syncOverlay();
}
function closeSuggest() {
  clearTimeout(sugTimer); sugSeq++;
  if (!sugItems.length && suggest.hidden) return;
  sugItems = []; sugSel = -1; renderSuggest();
}
function updateSuggest() {
  clearTimeout(sugTimer);
  const text = address.value.trim(), seq = ++sugSeq;
  if (!text || text.length > 200 || KEYISH.test(text) || document.activeElement !== address) return closeSuggest();
  if (text.startsWith('/')) {   // the shell's own commands; main is not asked
    const q = norm(text);
    if (active()?.isHome) loadHomeCmds();
    sugItems = commands().filter(x => x.c.startsWith(q)).slice(0, 8).map(x => ({ kind: 'command', title: x.c, url: x.d, cmd: x }));
    sugSel = -1; return renderSuggest();
  }
  sugTimer = setTimeout(async () => {
    const r = await call(dot.omni.suggest(text));
    if (seq !== sugSeq || document.activeElement !== address) return;   // the text changed or the field was left meanwhile
    sugItems = r.ok && Array.isArray(r.items)
      ? r.items.filter(s => s && typeof s.title === 'string' && typeof s.url === 'string' && Object.hasOwn(KIND, s.kind)).slice(0, 8) : [];
    sugSel = sugItems[0]?.complete === true ? 0 : -1;   // a visited site the text starts: Enter opens it (↑ for the typed text)
    renderSuggest();
  }, 80);
}
async function openSuggestion(s) {
  if (s.kind === 'command') { restoreAddress(); address.blur(); return run(s.title, s.cmd); }
  if (s.kind === 'tab' && Number.isInteger(s.tabId)) { address.blur(); return call(dot.tabs.activate(s.tabId)); }
  address.value = s.url; submitted = true;
  if (await go(s.url)) address.blur(); else submitted = false;
}
suggest.addEventListener('mousedown', e => e.preventDefault());   // keep focus in the address
suggest.addEventListener('click', e => {
  const li = e.target.closest('li'); if (!li) return;
  const s = sugItems[+li.dataset.i];
  closeSuggest();
  if (s) openSuggestion(s);
});

// ---------- row 2: commands ----------
const BROWSER = [
  { c: '/new', d: 'open a new tab', run: newTab },
  { c: '/close', d: 'close this tab', run: () => activeId && call(dot.tabs.close(activeId)) },
  { c: '/reload', d: 'reload this page', run: () => call(dot.nav.reload()) },
  { c: '/home', d: 'back to the road', run: () => go('dot://home') },
  { c: '/ask', arg: 'question', d: 'ask about this page · @2 or @name adds another tab' },
  { c: '/do', arg: 'task', d: 'let the agent do a task here' },
  { c: '/tldr', d: 'the gist of this page', run: () => agent('tldr', '') },
  { c: '/history', opt: 'text', d: 'search what you visited in this space', run: showHistory },
  { c: '/downloads', d: 'show downloads', run: showDownloads },
  { c: '/space', opt: 'name', d: 'switch space · home, work, personal, studio', run: spaceCmd },
  { c: '/block', d: 'turn tracker blocking off or on for this site', run: toggleBlock },
  { c: '/model', opt: 'provider model', d: 'choose the AI provider and model', run: modelCmd },
  { c: '/key', d: 'add or replace the API key for the current provider', run: enterKeyMode },
  { c: '/key clear', d: 'remove the stored key', run: clearKey },
  { c: '/mode', opt: 'free|paid', d: 'free-tier models only ($0), or your paid keys', run: modeCmd },
  { c: '/chat', d: 'chat beside this page', run: opener(() => dot.chat.open()) },
  { c: '/ghosts', d: 'watch the ghost tabs AIs are working in', run: opener(() => dot.ghosts.open()) },
  { c: '/usage', d: 'what Dot has spent on AI · today, this month, by provider', run: showUsage },
  { c: '/bookmarks', opt: 'text', d: 'your bookmarks in this space · ⌘D adds this page', run: showBookmarks },
  { c: '/import', d: 'bring passwords, bookmarks and history over from Chrome, Arc, Brave…', run: opener(() => dot.import.open()) },
  { c: '/settings', d: 'open settings', run: openSettings }
];
const WITH_ARGS = /^\/(space|history|model|mode|bookmarks)\s+(\S[\s\S]*)$/i;
function setHomeCmds(state) {
  if (!Array.isArray(state?.commands)) return;
  homeCmds = state.commands
    .filter(x => typeof x?.c === 'string' && norm(x.c) !== '/tweak')   // the tweak panel is hidden in embed mode
    .map(x => ({ c: norm(x.c), d: String(x.d || ''), home: true }));
}
function loadHomeCmds() {
  if (homeCmds.length || homeLoading) return;
  homeLoading = call(dot.home.state()).then(r => {
    homeLoading = null;
    if (r.ok) { setHomeCmds(r.state); if (document.activeElement === cmd) renderMenu(); }
  });
}
// Home commands are listed only on the home tab, where its own /home (leave a dashboard) replaces ours.
function commands() {
  const home = active()?.isHome ? homeCmds : [];
  return [...home, ...BROWSER.filter(b => !home.some(h => h.c === b.c))];
}

let matches = [], sel = 0;
function renderMenu() {
  const q = norm(cmd.value);
  if (q.startsWith('/') && active()?.isHome) loadHomeCmds();
  matches = q.startsWith('/') && document.activeElement === cmd ? commands().filter(x => x.c.startsWith(q)) : [];
  sel = Math.min(sel, Math.max(0, matches.length - 1));
  menu.replaceChildren(...matches.map((x, i) => {
    const li = el('li'); li.id = 'opt' + i; li.dataset.i = i;
    li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(i === sel));
    if (i && !!x.home !== !!matches[i - 1].home) li.classList.add('sep');
    const c = el('span', 'c', x.c);
    if (x.arg) c.append(el('span', 'arg', ' <' + x.arg + '>'));
    else if (x.opt) c.append(el('span', 'arg', ' [' + x.opt + ']'));
    li.append(c, el('span', 'd', x.d));
    return li;
  }));
  menu.hidden = !matches.length;
  cmd.setAttribute('aria-expanded', String(!menu.hidden));
  if (matches.length) cmd.setAttribute('aria-activedescendant', 'opt' + sel); else cmd.removeAttribute('aria-activedescendant');
  syncOverlay();
}
function closeMenu() {
  matches = []; menu.hidden = true; menu.replaceChildren();
  cmd.setAttribute('aria-expanded', 'false'); cmd.removeAttribute('aria-activedescendant');
  syncOverlay();
}
function focusCmd(text) {
  leaveKeyMode(); leaveFind();
  cmd.focus();
  if (typeof text === 'string') { cmd.value = text; cmd.setSelectionRange(text.length, text.length); }
  sel = 0; renderMenu();
}

// pick = the highlighted menu item when Enter was pressed, used for a partial command.
// Returns the agent's Result for /ask, /do and /tldr (e2e awaits it), else whatever the command returns.
async function run(raw, pick) {
  const text = String(raw).trim(), q = norm(text);
  if (!text) return;
  // "/key <anything>": the argument may be the key itself, so it is dropped unread and the hidden field opens.
  if (/^\/key\s/i.test(text) && q !== '/key clear') { enterKeyMode(); return echo('paste the key into the hidden field'); }
  if (KEYISH.test(text)) return echo(ERR['key-in-text'], 4000);   // sent nowhere, shown nowhere
  const m = /^\/(ask|do)\s+(\S[\s\S]*)$/i.exec(text);
  if (m) return agent(m[1].toLowerCase(), m[2].trim());
  const a = WITH_ARGS.exec(text);
  if (a) return BROWSER.find(b => b.c === '/' + a[1].toLowerCase()).run(a[2].trim());
  const hit = commands().find(x => x.c === q) || homeCmds.find(x => x.c === q) || (q.startsWith('/') ? pick : null);
  if (!hit) {
    if (q.startsWith('/')) return echo(ERR['unknown-command']);
    return looksLikeUrl(text) ? go(text) : agent('ask', text);
  }
  if (hit.arg) return focusCmd(hit.c + ' ');   // /ask and /do need their text first
  if (hit.home) return homeCommand(hit.c);
  return hit.run('');
}
async function homeCommand(c) {
  const r = await call(dot.home.command(c));   // main switches to (or opens) a home tab first; /work etc. switch space
  if (r.ok) setHomeCmds(r.state);
  echo(r.ok ? '✓ ' + c : errText(r));
}

cmd.addEventListener('input', () => { sel = 0; renderMenu(); });
cmd.addEventListener('focus', renderMenu);
cmd.addEventListener('blur', e => { if (!term.contains(e.relatedTarget)) closeMenu(); });
cmd.addEventListener('keydown', e => {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && matches.length) {
    e.preventDefault();
    sel = (sel + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
    renderMenu(); $('#opt' + sel)?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    const v = cmd.value, pick = matches[sel];
    cmd.value = ''; closeMenu(); run(v, pick);
  }
});
menu.addEventListener('mousedown', e => e.preventDefault());   // keep focus in the box
menu.addEventListener('click', e => {
  const li = e.target.closest('li'); if (!li) return;
  const pick = matches[+li.dataset.i];
  cmd.value = ''; closeMenu(); run(pick.c, pick);
});

// ---------- browser commands ----------
// An internal page or panel main opens (settings, chat, ghosts, import); only a failure is worth a word.
function opener(open) { return async () => { const r = await call(open()); if (!r.ok) echo(errText(r)); return r; }; }
function openSettings() { return opener(() => dot.settings.open())(); }   // a declaration: BROWSER above refers to it
async function toggleBlock() {
  const r = await call(dot.blocker.toggleSite());
  if (!r.ok) return echo(errText(r));
  echo(r.blocking ? '✓ blocking on · ' + r.site : '✓ blocking off · ' + r.site + ' · reloaded', 3200);
}
async function spaceCmd(name) {
  if (!name) return showSpaces();
  const r = await call(dot.spaces.switch(name.toLowerCase()));
  if (!r.ok) return echo(r.error === 'bad-input' ? 'unknown space · ' + (spaces.map(s => s.name).join(', ') || 'type /space') : errText(r), 3200);
  closeList();
  echo('✓ space · ' + r.space);
}
const spaceRows = () => spaces.map(s => ({
  key: s.name, title: s.name, sub: s.tabs ? s.tabs + (s.tabs === 1 ? ' tab' : ' tabs') : 'no tabs yet', current: s.name === space,
  open: () => spaceCmd(s.name)
}));
function showSpaces() { openList('spaces', 'spaces', spaceRows(), 'no spaces', '/work, /personal and /studio also drive there on the road'); }

function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (!(s >= 0)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 86400 * 30) return Math.floor(s / 86400) + ' d ago';
  return new Date(ms).toLocaleDateString();
}
async function showHistory(text = '') {
  if (KEYISH.test(text)) return echo(ERR['key-in-text'], 4000);
  const r = await call(dot.history.search(text, 50));
  if (!r.ok) return echo(errText(r));
  const rows = (Array.isArray(r.items) ? r.items : []).filter(h => typeof h?.url === 'string').map(h => ({
    key: h.url, title: h.title || h.url, sub: h.url.replace(/^https?:\/\//, ''), meta: ago(h.last),
    open: () => { closeList(); go(h.url); },
    actions: [{ act: 'del', label: '×', aria: 'Delete from history', fn: async () => {
      const d = await call(dot.history.delete(h.url));
      if (!d.ok) return echo(errText(d));
      renderList(listRows.filter(x => x.key !== h.url));
    } }]
  }));
  openList('history', text ? 'history · ' + text : 'history', rows, text ? 'nothing matches' : 'nothing visited in this space yet');
}

// ---------- AI provider and model ----------
const PRESET = { openai: 'OpenAI', openrouter: 'OpenRouter', ollama: 'Ollama' };
function providerLabel(cur) {
  if (!cur || cur.provider === 'anthropic') return 'Anthropic';
  let u; try { u = new URL(cur.baseUrl); } catch { return 'OpenAI-compatible'; }
  if (u.hostname === 'api.openai.com') return 'OpenAI';
  if (u.hostname === 'openrouter.ai' || u.hostname.endsWith('.openrouter.ai')) return 'OpenRouter';
  if (u.port === '11434') return 'Ollama';
  return u.host;
}
const describe = cur => providerLabel(cur) + ' · ' + (cur?.model || 'no model set');
async function pickModel(provider, model, baseUrl) {
  const r = await call(dot.ai.setModel(provider, model, baseUrl));
  if (!r.ok) return echo(r.error === 'bad-input' ? r.message || 'unknown provider or model · type /model' : errText(r), 4000);
  closeList();
  echo(r.current?.model ? '✓ ' + describe(r.current) : `✓ ${providerLabel(r.current)} · now pick a model: /model ${provider} <model>`, 4000);
}
async function modelCmd(args = '') {
  if (args) { const [p, m, b] = args.split(/\s+/); return pickModel(p.toLowerCase(), m, b); }
  const r = await call(dot.ai.models());
  if (!r.ok) return echo(errText(r));
  const cur = r.current || {}, rows = [];
  for (const p of Array.isArray(r.providers) ? r.providers : []) {
    const key = p.needsKey === false ? 'no key needed' : p.keySet ? 'key set' : 'no key · /key';
    for (const m of Array.isArray(p.models) ? p.models : []) {
      if (typeof m !== 'string') continue;
      rows.push({ key: p.id + ' ' + m, title: m, sub: String(p.label || p.id) + (cur.provider === p.id ? ' · ' + key : ''),
        current: cur.provider === p.id && cur.model === m, open: () => pickModel(p.id, m) });
    }
    if (p.id !== 'openai-compatible') continue;
    if (cur.provider === p.id && !(p.models || []).includes(cur.model)) {
      rows.push({ key: 'current', title: cur.model || 'no model set', sub: providerLabel(cur) + ' · ' + key, current: true });
    }
    for (const pr of Array.isArray(p.presets) ? p.presets : []) {
      if (typeof pr?.id !== 'string') continue;
      rows.push({ key: 'preset ' + pr.id, title: PRESET[pr.id] || pr.id, sub: String(pr.baseUrl || ''), open: () => pickModel(pr.id) });
    }
  }
  openList('model', 'model · ' + describe(cur), rows, 'no providers', '/model openrouter <model> · /model ollama <model> · /key adds a key');
}

// ---------- AI mode (free / paid) and Dot's own spend ----------
let mode = '', spend = null;   // spend = { today, session } in USD, Dot's own counters
const keyWarns = new Map();    // host -> our own sentence, this run only (never a key, never main's message)
const usdOf = v => Math.max(0, typeof v === 'number' ? v : Number(v?.usd) || 0);
const money = n => (!n ? '$0' : n < 0.01 ? '<$0.01' : '$' + n.toFixed(2));
function renderMeter() {
  modeBtn.hidden = !mode; modeBtn.textContent = mode;
  modeBtn.classList.toggle('warn', keyWarns.size > 0);
  modeBtn.title = ['AI mode · click to switch', ...keyWarns.values()].join('\n');
  spendBtn.hidden = !spend;
  if (spend) {
    spendBtn.textContent = money(spend.today);
    spendBtn.title = `spent today ${money(spend.today)} · this session ${money(spend.session)} · /usage`;
  }
}
function takeUsage(u) {
  if (!u || typeof u !== 'object' || u.today == null) return false;
  spend = { today: usdOf(u.today), session: usdOf(u.session) };
  renderMeter();
  return true;
}
async function loadUsage() { const r = await call(dot.usage?.get()); if (r.ok) takeUsage(r); }
async function loadMode() {
  const r = await call(dot.ai?.mode());
  if (r.ok && (r.mode === 'free' || r.mode === 'paid')) { mode = r.mode; renderMeter(); }
}
const MODES = [
  { id: 'free', sub: 'free-tier providers and free models only · every cost $0' },
  { id: 'paid', sub: 'your paid keys · any model · spend is counted and capped' }
];
function showModes() {
  const warns = [...keyWarns].map(([host, text]) => ({ key: 'warn ' + host, title: host + ' key', sub: text, open: () => { closeList(); openSettings(); } }));
  openList('mode', 'AI mode · ' + (mode || 'unknown'),
    [...MODES.map(m => ({ key: m.id, title: m.id, sub: m.sub, current: m.id === mode, open: () => setMode(m.id) })), ...warns],
    '', 'keys, Ollama (local), caps and plans are in /settings');
}
async function setMode(m) {
  const r = await call(dot.ai.mode(m));
  if (!r.ok) return echo(errText(r), 4000);
  mode = r.mode === 'free' || r.mode === 'paid' ? r.mode : m; renderMeter(); closeList();
  echo(mode === 'free' ? '✓ free mode · free-tier models only, $0' : '✓ paid mode · your keys, spend counted against your caps', 3200);
}
function modeCmd(arg = '') {
  if (!arg) return showModes();
  const m = arg.toLowerCase();
  return m === 'free' || m === 'paid' ? setMode(m) : echo('the mode is free or paid · /mode free', 3200);
}
modeBtn.onclick = () => (listKind === 'mode' ? closeList() : showModes());
spendBtn.onclick = () => (listKind === 'usage' ? closeList() : showUsage());

// /usage: Dot's own spend counters (no provider-reported usage); plans, caps and the rest live in settings.
async function showUsage() {
  const r = await call(dot.usage.get());
  if (!r.ok) return echo(errText(r));
  takeUsage(r);
  const row = (key, title, v, sub) => ({ key, title, sub, meta: money(usdOf(v)) });
  const by = (axis, o) => Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {})
    .sort((a, b) => usdOf(b[1]) - usdOf(a[1])).map(([k, v]) => row(axis + ' ' + k, k, v, 'by ' + axis));
  const rows = [row('today', 'today', r.today), ...(r.month != null ? [row('month', 'this month', r.month)] : []), row('session', 'this session', r.session),
    ...by('provider', r.byProvider), ...by('feature', r.byFeature),
    { key: 'settings', title: 'plans & usage', sub: 'allowances, caps and every counter · settings', open: () => { closeList(); openSettings(); } }];
  openList('usage', 'usage · what Dot has spent', rows, '', 'Dot counts its own calls · free mode costs $0');
}

// ---------- key warnings: our own words only, never the key or the provider's message ----------
const hostOf = d => (typeof d?.host === 'string' && d.host && d.host.length <= 200 ? d.host : 'a provider');
function keyWarn(host, text) { keyWarns.set(host, text); renderMeter(); echo(text, 6000); }
dot.on('key:expiring', d => keyWarn(hostOf(d), `your ${hostOf(d)} key expires ${/^\d{4}-\d{2}-\d{2}$/.test(d?.expires) ? d.expires : 'soon'} · replace it in /settings`));
dot.on('key:rejected', d => keyWarn(hostOf(d), `${hostOf(d)} refused its key · /key or /settings replaces it`));
dot.on('usage:update', d => {
  if (d?.mode === 'free' || d?.mode === 'paid') { mode = d.mode; renderMeter(); }
  if (!takeUsage(d)) loadUsage();
});

// ---------- ghost tabs: the badge says how many AIs are working out of sight ----------
function renderGhosts(g) {
  if (!Array.isArray(g)) return;
  const n = g.length, who = [...new Set(g.map(x => String(x?.owner || x?.ownerKind || '')).filter(Boolean))].join(', ');
  ghostsBtn.hidden = !n;
  ghostsBtn.textContent = '◌ ' + n;
  ghostsBtn.title = `${n} ghost tab${n === 1 ? '' : 's'}${who ? ' · ' + who : ''} · click to watch, stop or take over`;
}
dot.on('ghosts:update', d => renderGhosts(Array.isArray(d) ? d : d?.ghosts));
ghostsBtn.onclick = opener(() => dot.ghosts.open());

// ---------- chat: the icon opens and closes the side panel ----------
let chatOpen = false;
const renderChat = () => chatBtn.setAttribute('aria-pressed', String(chatOpen || active()?.internal === 'chat'));
chatBtn.onclick = async () => {
  const r = await opener(() => dot.chat.toggle())();
  if (r.ok && typeof r.open === 'boolean') { chatOpen = r.open; renderChat(); }
};
dot.on('chat:update', d => { if (typeof d?.open === 'boolean') { chatOpen = d.open; renderChat(); } });

// ---------- bookmarks: storage is main's (per space); here the panel, the optional bar and ⌘D's feedback ----------
let bms = [], bmBar = false, bmSpace = null;
const bmKey = u => String(u).replace(/#.*$/, '');
// fromEvent: a change main announced (⌘D, an import, another page); only then is a flip on the active page said aloud.
async function loadBookmarks(fromEvent = false) {
  const at = space, r = await call(dot.bookmarks?.list());   // the space the answer belongs to
  if (!r.ok) return;
  const items = (Array.isArray(r.items) ? r.items : []).filter(b => typeof b?.url === 'string' && /^https?:/i.test(b.url));
  const t = active(), u = t && !t.internal && !t.isHome && t.url ? bmKey(t.url) : '';
  const had = !!u && bms.some(b => bmKey(b.url) === u), has = !!u && items.some(b => bmKey(b.url) === u);
  if (fromEvent && bmSpace === at && had !== has) echo(has ? '✓ bookmarked · ⌘D again removes it' : 'bookmark removed', 2600);
  bms = items; bmSpace = at;
  if (typeof r.bar === 'boolean') bmBar = r.bar;
  renderBookmarks();
  if (listKind === 'bookmarks') renderList(bmRows(listFilter));
}
// The bar shows an imported "Bookmarks bar" folder's own items and every bookmark made in Dot (no folder), newest first.
const BAR_FOLDER = /^(bookmarks|favorites|favourites)[ _-]?(bar|toolbar)$/i;
function renderBookmarks() {
  document.documentElement.classList.toggle('bmbar', bmBar);
  bmEl.hidden = !bmBar;
  const bar = bms.filter(b => !b.folder || BAR_FOLDER.test(b.folder)).sort((a, b) => (b.at || 0) - (a.at || 0));
  bmEl.replaceChildren(...(!bmBar ? [] : bar.length ? bar.slice(0, 60).map(b => {
    const n = el('button', 'bm', b.title || b.url.replace(/^https?:\/\//, '')); n.type = 'button'; n.dataset.url = b.url; n.title = b.url;
    return n;
  }) : [el('span', 'empty', '⌘D bookmarks this page')]));
}
bmEl.addEventListener('click', e => { const n = e.target.closest('.bm'); if (n) go(n.dataset.url); });
bmEl.addEventListener('auxclick', e => { const n = e.button === 1 && e.target.closest('.bm'); if (n) call(dot.tabs.new(n.dataset.url)); });
let listFilter = '';
const BM_ROWS = 300;   // the panel shows the first 300 matches; /bookmarks <text> narrows
function bmRows(text = '') {
  const q = text.toLowerCase(), hits = q ? bms.filter(b => b.url.toLowerCase().includes(q) || String(b.title || '').toLowerCase().includes(q)) : bms;
  return hits.slice(0, BM_ROWS).map(b => ({
    key: b.url, title: b.title || b.url, sub: b.url.replace(/^https?:\/\//, ''), meta: typeof b.folder === 'string' ? b.folder : '',
    open: () => { closeList(); go(b.url); },
    actions: [{ act: 'del', label: '×', aria: 'Remove bookmark', fn: async () => {
      const d = await call(dot.bookmarks.remove(b.url));
      if (!d.ok) return echo(errText(d));
      bms = bms.filter(x => x.url !== b.url); renderBookmarks(); renderList(bmRows(listFilter));
    } }]
  }));
}
async function showBookmarks(text = '') {
  if (KEYISH.test(text)) return echo(ERR['key-in-text'], 4000);
  await loadBookmarks();
  listFilter = text;
  openList('bookmarks', text ? 'bookmarks · ' + text : 'bookmarks', bmRows(text), text ? 'nothing matches' : 'no bookmarks in this space yet',
    (bms.length > BM_ROWS && !text ? `first ${BM_ROWS} of ${bms.length} · /bookmarks <text> narrows · ` : '') + '⌘D bookmarks this page · /import brings them over');
}
dot.on('bookmarks:update', () => loadBookmarks(true));

// ---------- import: a passwords .csv or bookmarks .html dropped on the bar opens the import preview ----------
const IMPORTABLE = /\.(csv|html?)$/i;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });   // never navigate the bar to a file
addEventListener('dragenter', e => { if (hasFiles(e) && !shownPrompt) echo('drop a passwords .csv or a bookmarks .html to import it', 1500); });
addEventListener('drop', async e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files].filter(f => IMPORTABLE.test(f.name));
  if (!files.length) return echo('only a passwords .csv or a bookmarks .html can be imported', 4000);
  const r = await call(dot.import.files(files));   // the preload turns each File into its path; nothing is read here
  if (!r.ok) return echo(errText(r), 4000);
  call(dot.import.open());   // the preview lives on the import page; nothing is imported until ticked there
  echo('✓ ' + (files.length === 1 ? files[0].name : files.length + ' files') + ' · tick what to import', 3200);
});

// ---------- downloads ----------
const dls = new Map();   // id -> DownloadState, this run only (main keeps the last 100 too)
const running = d => d.state === 'progressing' || d.state === 'paused';
function size(n) {
  n = Number(n) || 0;
  return n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' B';
}
const pct = d => (d.total > 0 ? Math.min(100, Math.floor(d.received / d.total * 100)) + '%' : size(d.received));
function keepDownload(d) {
  if (!d || !Number.isInteger(d.id) || d.id < 1 || typeof d.state !== 'string') return null;
  const prev = dls.get(d.id);
  dls.set(d.id, { ...d, filename: String(d.filename || 'download'), host: String(d.host || '') });
  if (dls.size > 100) dls.delete(Math.min(...dls.keys()));
  return prev || {};
}
function dlRows() {
  return [...dls.values()].sort((a, b) => b.id - a.id).map(d => {
    const state = d.state === 'progressing' ? pct(d) + (d.total > 0 ? ' of ' + size(d.total) : '')
      : d.state === 'completed' ? 'saved' : d.state === 'interrupted' ? 'failed' + (d.error ? ' · ' + d.error : '') : d.state;
    const act = (a, ok) => ({ act: a, label: a, fn: async () => { const r = await call(dot.downloads[a](d.id)); if (!r.ok) echo(errText(r)); else ok?.(r); } });
    const actions = running(d) ? [act('cancel')] : d.state === 'completed'
      ? [act('open', r => r.revealed && echo('shown in Finder · this kind of file does not open from here', 4000)), act('reveal')] : [];
    return { key: String(d.id), title: d.filename, sub: [d.host, state].filter(Boolean).join(' · '), actions };
  });
}
function renderDl() {
  const live = [...dls.values()].filter(running);
  dlChip.hidden = !live.length;
  if (live.length) dlChip.textContent = '↓ ' + (live.length > 1 ? live.length : pct(live[0]));
  if (listKind === 'downloads') renderList(dlRows(), 'no downloads yet');
}
async function showDownloads() {
  const r = await call(dot.downloads.list());
  if (r.ok && Array.isArray(r.items)) for (const d of r.items) keepDownload(d);
  openList('downloads', 'downloads', dlRows(), 'no downloads yet', 'every download asks first · the folder is in /settings');
  renderDl();
}
dlChip.onclick = () => (listKind === 'downloads' ? closeList() : showDownloads());

// ---------- list panel: downloads, history, /model, spaces ----------
// row = { key, title, sub?, meta?, current?, open?(), actions?: [{act, label, aria?, fn}] }
let listKind = '', listRows = [], listEmpty = '';
function renderList(rows, empty = listEmpty) {
  listRows = rows; listEmpty = empty;
  const f = document.activeElement, li = list.contains(f) && f.closest('li');   // keep focus across live updates
  const again = li ? [li.dataset.key, f.dataset.act || 'main'] : null;
  listItems.replaceChildren(...rows.map(r => {
    const n = el('li'); n.dataset.key = r.key;
    if (r.current) { n.classList.add('current'); n.setAttribute('aria-current', 'true'); }
    const main = el(r.open ? 'button' : 'div', 'main');
    main.append(el('span', 't', r.title));
    if (r.sub) main.append(el('span', 's', r.sub));
    if (r.meta) main.append(el('span', 'm', r.meta));
    if (r.open) main.onclick = r.open;
    n.append(main);
    for (const a of r.actions || []) {
      const b = el('button', 'act', a.label); b.dataset.act = a.act; b.onclick = a.fn;
      if (a.aria) b.setAttribute('aria-label', a.aria);
      n.append(b);
    }
    return n;
  }));
  if (!rows.length) listItems.append(el('li', 'empty', empty));
  if (again) [...listItems.children].find(n => n.dataset.key === again[0])
    ?.querySelector(again[1] === 'main' ? '.main' : `[data-act="${again[1]}"]`)?.focus();
}
function openList(kind, title, rows, empty, foot = '') {
  if (!panel.hidden && !agentBusy && !pending) closePanel();   // a running agent keeps its panel; the list sits beside it
  listKind = kind; listTitle.textContent = title; listFoot.textContent = foot;
  renderList(rows, empty);
  list.hidden = false;
  spaceBtn.setAttribute('aria-expanded', String(kind === 'spaces')); modeBtn.setAttribute('aria-expanded', String(kind === 'mode'));
  syncOverlay();
}
function closeList() {
  if (list.hidden) return;
  listKind = ''; listRows = []; list.hidden = true; listItems.replaceChildren();
  spaceBtn.setAttribute('aria-expanded', 'false'); modeBtn.setAttribute('aria-expanded', 'false');
  syncOverlay();
}
$('#listClose').onclick = closeList;

// ---------- find in page (⌘F): takes the command box's place, no overlay ----------
let findTab = 0, findTimer = 0, findLive = false;
function enterFind() {
  if (shownPrompt) return;   // the card has row 2 until it is answered
  leaveKeyMode(); closeMenu(); closeSuggest();
  if (!findMode) {
    findMode = true; findTab = activeId; findCount.textContent = '';
    term.classList.add('findmode'); cmd.hidden = true; findEl.hidden = false; findTools.hidden = false;
  }
  findEl.focus(); findEl.select();
  if (findEl.value.trim()) startFind(false);
}
function leaveFind() {
  if (!findMode) return;
  findMode = false; clearTimeout(findTimer); findTimer = 0;
  term.classList.remove('findmode'); findEl.hidden = true; findTools.hidden = true; cmd.hidden = false; findCount.textContent = '';
  if (findLive) { findLive = false; call(dot.find.stop()); }
}
function startFind(next, back = false) {
  clearTimeout(findTimer); findTimer = 0;
  const text = findEl.value.trim();
  if (!text) { findCount.textContent = ''; if (findLive) { findLive = false; call(dot.find.stop()); } return; }
  findLive = true;
  call(dot.find.start(text, next ? { forward: !back, findNext: true } : {})).then(r => {
    if (!r.ok && findMode && r.error !== 'bad-input') findCount.textContent = ERR[r.error] || 'cannot search here';
  });
}
findEl.addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(() => startFind(false), 120); });
findEl.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  if (findTimer) startFind(false);   // typed but not searched yet: search first, then Enter steps
  else startFind(true, e.shiftKey);
});
// Leaving find inside the bar closes it; a click into the page keeps it (the matches stay lit, ⌘F comes back).
findEl.addEventListener('blur', () => setTimeout(() => { if (findMode && document.hasFocus() && !term.contains(document.activeElement)) leaveFind(); }, 0));
for (const [id, back] of [['#findPrev', true], ['#findNext', false]]) {
  $(id).addEventListener('mousedown', e => e.preventDefault());   // keep focus in the field
  $(id).onclick = () => startFind(true, back);
}
$('#findClose').onclick = leaveFind;
dot.on('find:result', d => {
  if (!findMode || !d || d.tabId !== findTab) return;
  const n = Number(d.matches) || 0;
  findCount.textContent = n ? (Number(d.active) || 0) + '/' + n : d.final ? 'no matches' : '';
});

// ---------- prompt card: a site asks (download, permission). Oldest first, one at a time. ----------
const prompts = [];
let shownPrompt = null, promptAt = 0;
// Clicks land only once a card has been up this long: the second half of a double-click on one card must never answer
// the next one that takes its place (a page can queue a download and then a permission request behind it).
const PROMPT_ARM_MS = 500;
// Pass-4 cards are labelled by the shell itself, so a name an outside agent or a page picked cannot pose as Dot.
const KIND_TAG = { cap: 'spend cap', login: 'save login', mcp: 'outside agent', key: 'api key', data: 'dot data' };
function renderPrompt() {
  const p = prompts[0] || null;
  if (!p) {
    shownPrompt = null; promptEl.hidden = true; term.classList.remove('prompting'); promptChoices.replaceChildren();
    return;
  }
  if (p !== shownPrompt) {
    if (!shownPrompt) {   // taking row 2 over: whatever was typed in the box waits; a half-typed key is dropped
      leaveKeyMode(); leaveFind(); closeMenu();
      if (document.activeElement === cmd) cmd.blur();
    }
    shownPrompt = p; promptAt = performance.now();
    promptText.replaceChildren(...(KIND_TAG[p.kind] ? [el('span', 'tag', KIND_TAG[p.kind])] : []), el('b', null, p.origin), ' ' + p.text);
    promptEl.dataset.kind = p.kind;
    let lead = false;
    promptChoices.replaceChildren(...p.choices.map(c => {
      const b = el('button', 'btn', c.label); b.type = 'button'; b.dataset.choice = c.id;
      if (c.id === p.safe) b.classList.add('quiet');
      else if (!lead) { lead = true; b.classList.add('lead'); }
      return b;
    }));
    term.classList.add('prompting'); promptEl.hidden = false;   // never focused: the page keeps the keyboard
  }
  promptMore.textContent = prompts.length > 1 ? '+' + (prompts.length - 1) : '';
}
function dropPrompt(id) {
  const i = prompts.findIndex(p => p.id === id);
  if (i > -1) { prompts.splice(i, 1); renderPrompt(); }
}
async function replyPrompt(p, choice) {
  if (!p || p.answered) return;
  p.answered = true;
  const r = await call(dot.prompt.reply(p.id, choice));
  if (!r.ok) { if (r.error === 'unknown-id') dropPrompt(p.id); else p.answered = false; }
  // on success prompt:settled removes the card
}
promptChoices.addEventListener('click', e => {
  const b = e.target.closest('button[data-choice]');
  if (b && shownPrompt && performance.now() - promptAt >= PROMPT_ARM_MS) replyPrompt(shownPrompt, b.dataset.choice);
});
dot.on('prompt:ask', p => {
  if (typeof p?.id !== 'string' || !Array.isArray(p.choices) || prompts.some(x => x.id === p.id)) return;
  const choices = p.choices.filter(c => typeof c?.id === 'string' && typeof c?.label === 'string');
  if (!choices.length) return;
  prompts.push({ id: p.id, kind: String(p.kind || ''), origin: String(p.origin || ''), text: String(p.text || ''), choices,
    safe: choices.some(c => c.id === p.safe) ? p.safe : choices[choices.length - 1].id });
  renderPrompt();
});
dot.on('prompt:settled', d => dropPrompt(d?.id));

// ---------- /key: the key goes from this field straight to main, and nowhere else ----------
function enterKeyMode() {
  if (shownPrompt) return;
  closeMenu(); leaveFind();
  keyMode = true; keyEl.value = ''; keyPh = keyPhFor('', false); unecho();
  keyEl.setAttribute('aria-label', 'API key');
  cmd.hidden = true; keyEl.hidden = false; term.classList.add('keymode');
  keyEl.focus();
  // Name the provider the key is for (provider omitted = the current one, here and in keys.set).
  Promise.all([call(dot.ai?.models()), call(dot.keys?.status())]).then(([m, s]) => {
    if (!keyMode) return;
    const name = m.ok ? providerLabel(m.current) : '';
    keyEl.setAttribute('aria-label', (name ? name + ' ' : '') + 'API key');
    keyPh = keyPhFor(name, s.ok && s.set);
    if (!term.classList.contains('echo')) keyEl.placeholder = keyPh;
  });
}
function leaveKeyMode() {
  keyEl.value = '';
  if (!keyMode) return;
  keyMode = false; keyEl.hidden = true; cmd.hidden = false; term.classList.remove('keymode');
}
keyEl.addEventListener('keydown', async e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  const value = keyEl.value;
  keyEl.value = ''; leaveKeyMode();   // cleared before anything else happens
  if (!value.trim()) return;
  const r = await call(dot.keys?.set(value));
  // Our own wording only: the shell never shows anything main says back about a key.
  echo(r.ok ? '✓ key saved to Keychain' : r.error === 'bad-input' ? 'that does not look like an API key' : errText(r), r.ok ? 2200 : 4000);
});
keyEl.addEventListener('blur', leaveKeyMode);
async function clearKey() {
  const r = await call(dot.keys?.clear());
  if (!r.ok) return echo(errText(r));
  echo(r.set ? '✓ stored key removed · ANTHROPIC_API_KEY from the environment is still used' : '✓ stored key removed', r.set ? 4500 : 2200);
}

// ---------- agent panel ----------
let pending = null, pendingAt = 0, pendingTimer = 0;
function showPanel() { closeList(); panel.hidden = false; syncOverlay(); }
function closePanel() { answer(false); panel.hidden = true; syncOverlay(); }   // closing with a confirm open means no
function clearConfirm() { pending = null; clearTimeout(pendingTimer); confirmEl.hidden = true; }
function note(kind, text) { agentLog.append(el('li', kind, text)); agentLog.lastChild.scrollIntoView({ block: 'nearest' }); }
function setBusy(on) { agentBusy = on; term.classList.toggle('busy', on); stopBtn.hidden = !on; stopBtn.disabled = false; }
// Main aborts the run and settles any open confirm with "no"; the run's own result then says "stopped".
function stopRun() {
  if (!agentBusy) return;
  clearConfirm(); stopBtn.disabled = true;
  call(dot.agent.stop?.());
}
stopBtn.onclick = stopRun;

// Setup problems say what to do in the bar instead of opening an empty panel.
const SETUP = new Set(['no-key', 'no-model', 'no-page']);
// kind: 'ask' | 'do' | 'tldr'
async function agent(kind, text) {
  if (agentBusy) return echo(ERR.busy);
  setBusy(true);
  agentQ.textContent = kind === 'do' ? '/do ' + text : kind === 'tldr' ? '/tldr' : text;
  agentLog.replaceChildren(); clearConfirm();
  const wait = el('p', 'thinking'); wait.append(el('i', 'led'), kind === 'do' ? 'working' : kind === 'tldr' ? 'reading' : 'thinking');
  agentOut.replaceChildren(wait);
  showPanel();
  const r = await call(kind === 'do' ? dot.agent.do(text) : kind === 'tldr' ? dot.agent.tldr() : dot.agent.ask(text));
  setBusy(false); clearConfirm();   // main has settled any confirm by now
  agentOut.replaceChildren();
  if (!r.ok && SETUP.has(r.error)) { closePanel(); echo(errText(r), 4500); return r; }
  if (r.error === 'stopped') {
    if (panel.hidden) { echo(ERR.stopped); return r; }   // stopped from the bar with the panel closed: say it there
    if (agentLog.lastChild?.textContent !== 'stopped') agentOut.append(el('p', 'meta', ERR.stopped));   // main usually logged it already
    return r;
  }
  if (!r.ok) agentOut.append(el('p', 'err', errText(r)));
  else {
    agentOut.append(el('div', 'answer', String((kind === 'do' ? r.summary : r.answer) || 'done')));
    const n = Array.isArray(r.steps) ? r.steps.length : Number(r.steps) || 0;
    const meta = [kind === 'do' && n ? n + (n === 1 ? ' step' : ' steps') : '', typeof r.usd === 'number' ? money(usdOf(r.usd)) : ''].filter(Boolean);
    if (meta.length) agentOut.append(el('p', 'meta', meta.join(' · ')));
  }
  loadUsage();   // the run's spend, in case no usage:update arrived
  showPanel();   // reopen if it was closed mid-run: the answer was asked for
  return r;
}

const VERB = { click: 'click', type: 'type into', navigate: 'go to', login: 'sign in on' };
function answer(ok) {
  const req = pending; if (!req) return;
  clearConfirm();
  call(dot.agent.confirmReply(req.id, ok));
  if (ok) note('info', 'allowed · ' + (VERB[req.action] || req.action) + ' ' + req.target);   // a "no" is logged by the agent
  if (!panel.hidden) panel.focus();
}
$('#allow').onclick = () => answer(true);
$('#deny').onclick = () => answer(false);
$('#agentClose').onclick = closePanel;
confirmEl.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.target.id === 'deny') return;
  e.preventDefault();
  if (performance.now() - pendingAt > 400) answer(true);   // an Enter already on its way while typing is not a yes
});

// ---------- main → shell ----------
function onTabs() {
  if (findMode && activeId !== findTab) leaveFind();   // a tab switch ends the search
  renderTabs(); renderNav(); renderChat();
  if (bmSpace !== null && bmSpace !== space) loadBookmarks();   // bookmarks are per space
  if (tabs.some(t => t.isHome)) loadHomeCmds();
  if (!menu.hidden) renderMenu();
}
dot.on('tabs:update', d => {
  tabs = Array.isArray(d?.tabs) ? d.tabs : []; activeId = d?.activeId ?? activeId;
  if (typeof d?.space === 'string') space = d.space;
  if (Array.isArray(d?.spaces)) spaces = d.spaces.filter(s => typeof s?.name === 'string');
  onTabs();
  if (listKind === 'spaces') renderList(spaceRows());
});
dot.on('tab:active', d => { activeId = d?.id ?? activeId; onTabs(); loadMode(); });   // back from settings: the mode may have changed
dot.on('ui:focus', d => {
  if (d?.target === 'address') { address.focus(); address.select(); }
  else if (d?.target === 'command') focusCmd(d.text);
  else if (d?.target === 'find') enterFind();
});
dot.on('agent:log', e => {
  if (agentBusy && typeof e?.text === 'string') note(['step', 'tool', 'info', 'error'].includes(e.kind) ? e.kind : 'info', e.text);
});
dot.on('agent:confirm', req => {
  if (typeof req?.id !== 'string') return;
  answer(false);   // only one question at a time; an older one counts as no
  pending = req; pendingAt = performance.now();
  const leave = req.action === 'navigate', target = String(req.target);
  // navigate: target is the destination host and reason is "leaves <host> · <url>"
  $('#confirmWhat').replaceChildren((VERB[req.action] || String(req.action)) + ' ', el('b', null, leave ? target : '“' + target + '”'));
  $('#confirmWhy').textContent = req.reason ? String(req.reason) : '';
  confirmEl.classList.toggle('leave', leave);
  confirmEl.hidden = false; showPanel(); confirmEl.focus();
  // main counts no answer within 60 s as no; drop the card at the same time
  pendingTimer = setTimeout(() => { if (pending === req) { clearConfirm(); note('info', 'no answer in 60 s'); } }, 60000);
});
dot.on('downloads:update', d => {
  const prev = keepDownload(d);
  if (!prev) return;
  if (prev.state !== d.state && d.state === 'completed') echo('✓ saved “' + String(d.filename || 'download') + '”', 3200);
  if (prev.state !== d.state && d.state === 'interrupted') echo('download failed · ' + String(d.error || 'interrupted'), 4000);
  renderDl();
});

// ---------- global keys and clicks ----------
// Esc, anywhere in the shell; the first match wins (contract 13.2 + 14.10). Leaving /key mode comes first.
function onEscape() {
  if (keyMode) return leaveKeyMode();
  if (shownPrompt) return replyPrompt(shownPrompt, shownPrompt.safe);
  if (findMode) return leaveFind();
  if (!suggest.hidden) return closeSuggest();
  if (!menu.hidden) { cmd.value = ''; return closeMenu(); }
  if (!list.hidden) return closeList();
  if (pending) return answer(false);
  if (agentBusy) return stopRun();   // the panel stays open to show "stopped"
  if (!panel.hidden) return closePanel();
  document.activeElement?.blur();
}
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!e.isComposing) { e.preventDefault(); onEscape(); } return; }
  if (e.defaultPrevented) return;
  if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable(document.activeElement)) { e.preventDefault(); focusCmd('/'); }
});
// A press on the empty, transparent part of the overlay closes whatever hangs below the bar.
document.addEventListener('mousedown', e => { if (!e.target.closest('.bar')) { closeMenu(); closeSuggest(); closeList(); closePanel(); } });

// ---------- start: pass-4 state that no tabs:update carries ----------
loadMode(); loadUsage(); loadBookmarks();
call(dot.ghosts?.list()).then(r => { if (r.ok) renderGhosts(r.ghosts); });
