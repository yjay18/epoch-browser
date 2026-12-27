// Top bar UI. Area: shell-ipc. Contract: ../ARCHITECTURE.md 13, 14.10, 16.8, 17.7, 17.8, 17.13, 25.9 and 27.5-27.8.
// Talks to main only through window.epoch (preload-shell.js). No other globals, no network.
'use strict';
const sentence=window.EpochCopy.sentence;
// `epoch` is the global from preload-shell.js; contextBridge makes it non-configurable, so redeclaring it is a SyntaxError.
const $ = s => document.querySelector(s);
// Titles, URLs and agent text only ever reach the DOM through textContent.
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
// Every epoch call should resolve to a Result; this also covers a handler or preload method main never registered.
const call = p => Promise.resolve(p).then(r => r || { ok: false, error: 'internal' }, () => ({ ok: false, error: 'internal' }));

const bar = $('.bar'), tabsEl = $('#tabs'), cmd = $('#cmd'), urlView = $('#urlView'), echoEl = $('#echo'), term = $('#term'), menu = $('#menu');
const keyEl = $('#key'), stopBtn = $('#stop'), reloadBtn = $('#reload');
const panel = $('#agent'), agentQ = $('#agentQ'), agentLog = $('#agentLog'), agentOut = $('#agentOut'), confirmEl = $('#confirm');
const spaceBtn = $('#space'), spaceHome = $('#spaceHome'), blockedBtn = $('#blocked'), zoomBtn = $('#zoom'), suggest = $('#suggest');
const findEl = $('#find'), findTools = $('#findTools'), findCount = $('#findCount');
const promptEl = $('#prompt'), promptText = $('#promptText'), promptChoices = $('#promptChoices'), promptMore = $('#promptMore');
const list = $('#list'), listTitle = $('#listTitle'), listItems = $('#listItems'), listFoot = $('#listFoot');
const chatBtn = $('#chat'), ghostsBtn = $('#ghosts'), modeTag = $('#mode'), spendBtn = $('#spend'), bmEl = $('#bookmarks');
const profileBtn = $('#profile'), profileMenu = $('#profileMenu'), startPanel = $('#startPanel'), startBody = $('#startBody');
const pauseBtn = $('#pause'), seeBtn = $('#see'), agentPauseBtn = $('#agentPause'), tkText = $('#takeoverText'), handNote = $('#handNote');
const keepTabBtn = $('#keepTab'), handBackBtn = $('#handBack'), showTabBtn = $('#showTab');
const pipBtn = $('#pip'), shieldMenu = $('#shieldMenu'), shieldSite = $('#shieldSite'), splitMark = $('#splitMark');   // pass D1
const takeOverBtn = $('#takeOver'), takeOverMenu = $('#takeOverMenu'), watchBtn = $('#watch'), workingEl = $('#working');
const tabSearch = $('#tabSearch'), tabQuery = $('#tabQuery'), tabResults = $('#tabResults'), tabSearchBtn = $('#tabSearchBtn'), splitDrop = $('#splitDrop');   // the tab pass
let ghostPeek = null;   // the ghost shown full size right now (ghosts:update), so Watch can say Stop watching
document.documentElement.classList.toggle('mac', epoch.platform === 'darwin');
const windows = epoch.platform === 'win32';
document.documentElement.classList.toggle('windows', windows);
const shortcutText = text => window.EpochShortcuts.display(text, epoch.platform);
if (windows) for (const node of document.querySelectorAll('[title]')) node.title = shortcutText(node.title);

let routineCmds = [], pluginCmds = [], dashboardCmds = ['/work','/personal','/studio'].map(c=>({c,d:'Open dashboard',category:'Dashboards',source:'epoch',run:()=>epoch.dashboards.open(c.slice(1))}));
let menuCommand = null;
let tabs = [], activeId = 0, space = 'home', spaceLabel = '', spaces = [], homeCmds = [], homeLoading = null;
let tasks = [], paused = [];   // this profile's takeover tasks (TaskView[]) and the paused ones among them
let overlayPage = false;
let agentBusy = false, overlayOn = false, keyMode = false, findMode = false;
const active = () => tabs.find(t => t.id === activeId);
const addressFloat = $('#addressFloat'), railAddress = $('#railAddress');
const floating = () => addressFloat.classList.contains('open');
let newAddress = false, addressEdit = 0;
const norm = s => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
const isEditable = n => !!n && n.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
// Same as main's guard: a pasted key never becomes a search, an address, a suggestion or a prompt.
const KEYISH = /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:gsk|fw|hf)_[A-Za-z0-9]{20,}|(?:xai|pplx)-[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,})/;

// ---------- feedback ----------
const ERR = {
  'no-keychain': windows ? 'Windows could not protect your saved data' : 'The macOS Keychain is not available',
  'key-in-text': 'That looks like an API key · use /key',
  stopped: 'stopped',
  'blocked-url': 'Blocked · only http, https and project files',
  'bad-input': 'That does not look like an address',
  'unknown-command': 'Unknown command · type / to see the menu',
  'no-home': 'No home tab is open',
  'no-tab': 'That tab is gone',
  timeout: 'That took too long',
  busy: 'The agent is busy · one task at a time',
  refused: 'Declined · the model would not do that',
  'step-limit': 'Stopped · step limit reached',
  'no-page': 'Open a web page first',
  cancelled: 'cancelled',
  'not-found': 'That is gone',
  paused: 'Paused · a spend cap was reached',
  'not-approved': 'Not approved',
  expired: 'That API key has expired · /key replaces it',
  locked: windows ? 'That profile is locked' : 'That profile is locked · Touch ID was not confirmed'
};
const SP_HINT = 'Start-page command · turn on Show in bar in Settings › Start page';   // = start-page.HINT, if main sends no hint
// no-key and no-model: main's message names the provider or the fix, so it wins over ours.
const errText = r => (r.error === 'no-key' && (r.message || 'No API key · type /key to add one')) ||
  (r.error === 'no-model' && (r.message || 'No model set · type /model')) ||
  (r.error === 'quota' && (r.message || 'The provider is rate-limiting · try again shortly')) ||   // free tier: main names the provider
  (r.error === 'hidden-command' && (r.message || SP_HINT)) ||
  ERR[r.error] || r.message || r.error || 'Something went wrong';

const PLACEHOLDER = cmd.placeholder, FIND_PH = findEl.placeholder;
let askMode = false,
  modeChanges = 0;
const barMode = $('#barMode');
function setAskMode(on, save = true) {
  askMode = on === true;
  if (save) {
    modeChanges++;
    call(epoch.commands.mode(askMode ? 'ask' : 'search'));
  }
  barMode.setAttribute('aria-pressed', String(askMode));
  barMode.title = askMode ? 'Switch to Search' : 'Switch to Ask';
  term.classList.toggle('ask-mode', askMode);
  barMode.querySelector('use').setAttribute('href', askMode ? '#g-chat' : '#g-search');
  unecho();
}
barMode.addEventListener('mousedown', e => e.preventDefault());   // the bar keeps focus (and its text) while the mode flips
barMode.onclick = () => {
  setAskMode(!askMode);
  cmd.value = askMode ? '' : barText();   // Ask: an empty prompt; Search: the address, selected
  if (document.activeElement === cmd) enterBar(); else focusEditor();
};
// Explicit addresses stay navigation in either mode. Words and sentences are Ask input only in Ask mode.
const fileInput = text => /^(?:file:|~\/|[a-z]:[\\/])/i.test(text) || text.startsWith('/') && text !== '/' && !['/time', ...commands().map(c => c.c.split(' ')[0]), ...homeCmds.map(c => c.c.split(' ')[0])].includes(text.split(/\s/)[0].toLowerCase());
const typedAddress = text =>
  fileInput(text) ||
  (typeof window !== 'undefined' && !!window.epochWave2?.siteSearch(text)) ||
  !!window.EpochLinkRules.typed(text);

// Only main resolves the bundled list; the shell asks about a bang-shaped input.
const bangInput = text => /(?:^|\s)![^\s!]+(?=\s|$)/.test(text);
async function siteAddress(text) {
  if (typedAddress(text)) return true;
  if (!bangInput(text) || text.startsWith('/') || KEYISH.test(text)) return false;
  return (await call(epoch.omni.suggest(text))).siteSearch === true;
}

// name: provider label ('Anthropic', 'OpenRouter', …) or '' while unknown.
const keyPhFor = (name, set) => (set ? `Replace ${name ? name + ' ' : ''}API key · Enter saves · Esc cancels`
  : `Paste ${name ? name + ' ' : ''}API key · Enter saves · Esc cancels`);
let keyPh = keyPhFor('', false), echoTimer = 0, tkEcho = false;
// road.html's echo line is hidden in embed mode, so short feedback lives in the placeholder of row 2's visible field
// (or, while the paused strip has row 2, in its text).
function echo(text, ms = 2200) {
  if (isRail) return void call(epoch.ui.say(text, ms));   // §451: the rail has no room for a message
  clearTimeout(echoTimer); unecho();
  if (paused.length && !shownPrompt) { tkEcho = true; tkText.textContent = sentence(text); }
  else (keyMode ? keyEl : findMode ? findEl : cmd).placeholder = sentence(text);
  if (!keyMode && !findMode) echoEl.textContent = sentence(text);   // shown instead while the field holds an address or words
  term.classList.add('echo');
  echoTimer = setTimeout(unecho, ms);
}
function unecho() {
  cmd.placeholder = newAddress ? 'Search, enter an address or switch tabs' : askMode ? 'Ask Epoch…' : PLACEHOLDER;
  keyEl.placeholder = keyPh; findEl.placeholder = FIND_PH; term.classList.remove('echo'); echoEl.textContent = '';
  if (tkEcho) { tkEcho = false; renderTakeover(); }
}

// The shell view can only paint below the bar while main has stretched it over the whole window.
// Only the menu, the agent panel (which holds the confirm card), the omnibox list, the list panel, the profile menu,
// the start page panel, the shield's menu, the Take over menu, tab search and a tab dragged over a split's panes ask for it
// (never the paused strip: the page underneath is the owner's then).
let overlayClose = 0;
// A hidden window renders no frames, so its transitions would freeze mid-way: shell/motion.css stills it.
{ const still = () => document.documentElement.classList.toggle('still', document.hidden); still(); document.addEventListener('visibilitychange', still); }
// Resolve calc() and reduced-motion tokens through a computed time, never a hard-coded JS duration.
function motionDuration(token) {
  const clock = el('i'); clock.style.transitionDuration = `var(${token})`; clock.hidden = true;
  document.body.append(clock);
  const value = getComputedStyle(clock).transitionDuration; clock.remove();
  return parseFloat(value) * (value.endsWith('ms') ? 1 : 1000) || 0;
}
function syncOverlay() {
  const blocking = window.epochFeedback?.active() || (window.epochWelcome?.tourOpen() || window.epochWelcome?.sheetOpen()) || window.epochConsent?.open() || window.epochExternalAppsUI?.open() || window.epochVoicePill?.open() || window.epochWave2?.sheetOpen() || $('#commandPopover')?.hidden === false || !menu.hidden || !panel.hidden || !suggest.hidden || !list.hidden || !profileMenu.hidden || !startPanel.hidden || !shieldMenu.hidden || !takeOverMenu.hidden
    || $('#imagePopover')?.hidden === false || $('#trailPopover')?.hidden === false || $('#phonePopover')?.hidden === false || $('#aiPopover')?.hidden === false || !tabSearch.hidden || $('#quickSettings')?.hidden === false || $('#panelEditor')?.hidden === false || !!drag?.overlay || $('#downloadsPanel')?.hidden === false;
  const pageOpen = !!window.epochWave2?.pageOpen() || !!window.epochWave3Import?.pageOpen();
  const pageOnly = !blocking && !floating() && pageOpen, want = !!blocking || floating() || pageOpen;
  document.body.classList.toggle('overlay', want);
  document.body.classList.toggle('dimmed', floating() || window.epochConsent?.open() || !panel.hidden || !startPanel.hidden || !tabSearch.hidden || window.epochWave2?.sheetOpen() || $('#panelEditor')?.hidden === false);
  document.body.classList.toggle('pane-drop', !!drag?.overlay);   // the panes stay undimmed under a pane drop's outline
  if (want) {
    clearTimeout(overlayClose); overlayClose = 0;
    if (!overlayOn || pageOnly !== overlayPage) { overlayOn = true; overlayPage = pageOnly; call(epoch.ui.overlay(true, pageOnly)); }
  } else if (overlayOn && !overlayClose) {
    const close = () => { overlayClose = 0; overlayOn = false; overlayPage = false; call(epoch.ui.overlay(false, false)); restBar(); };
    const ms = motionDuration('--t-quick');
    if (ms) overlayClose = setTimeout(close, ms); else close();
  }
}

// §451: with side tabs the bar has no row of its own. It asks main for one while something in it needs the owner; a short
// message only floats over the page. Once nothing is left, the page has the keys again, as the button that opened a list is in the rail.
const BAR_NEEDS = '#term > #prompt, #takeover, #key, #find, #stop, #working.here, #siteStyleDraft, #pluginPreview, #extAdd, #externalAppChip, #googleSignInBar, #resumeAI';
let barHeld = false, barNote = false, restTimer = 0;
// The wait covers what opens a moment after the list that led to it closed: find, key entry, a list main has to fill first.
const restBar = () => { clearTimeout(restTimer); if (sideTabs()) restTimer = setTimeout(() => { if (!barHeld && !overlayOn) call(epoch.ui.focus('page')); }, 150); };
function syncBar() {
  const held = [...document.querySelectorAll(BAR_NEEDS)].some(n => !n.hidden), note = !held && (term.classList.contains('echo') || !$('#routedChip').hidden);
  if (held === barHeld && note === barNote) return;
  const freed = barHeld && !held;
  barHeld = held; barNote = note; call(epoch.ui.holdBar(held, note));
  if (freed) restBar();
}

const exitClears = new WeakMap();
function clearAfterExit(n, owner = n) {
  clearTimeout(exitClears.get(n));
  const ms = motionDuration('--t-quick');
  if (!ms) { n.replaceChildren(); return; }   // no exit to show: never leave stale rows behind
  exitClears.set(n, setTimeout(() => { if (owner.hidden) n.replaceChildren(); }, ms));
}
// Reuse unchanged rows, including the selected background, across filtering and arrow keys.
function paintRows(box, rows) {
  const old = new Map([...box.children].map(n => [n.dataset.motionKey, n]));
  const next = rows.map(fresh => {
    const n = old.get(fresh.dataset.motionKey);
    if (!n || n.textContent !== fresh.textContent) return fresh;
    old.delete(fresh.dataset.motionKey);
    n.classList.toggle('sep', fresh.classList.contains('sep'));
    for (const a of [...n.attributes]) if (!fresh.hasAttribute(a.name)) n.removeAttribute(a.name);
    for (const a of fresh.attributes) n.setAttribute(a.name, a.value);
    return n;
  });
  const keep = new Set(next);
  for (const n of [...box.children]) if (!keep.has(n)) n.remove();
  next.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null); });
}

// ---------- tabs ----------
// The strip (27.6): pinned icon tabs first, then each group's label right before its tabs. Only this space's tabs arrive.
const tabNodes = new Map(), labelNodes = new Map();   // keyed DOM: tab id -> .tab, group id -> .glabel
let groupList = [], splitNow = null;   // this space's groups in strip order (tabs:update); the split on screen (split:update)
// = profiles.PALETTE (tab-groups COLORS): a group colour reaches CSS only as one of these
const GROUP_COLORS = new Map([['#ff6a2b', 'Orange'], ['#5aa9e6', 'Blue'], ['#7bc47f', 'Green'], ['#c792ea', 'Purple'],
  ['#e6c35a', 'Yellow'], ['#e06c75', 'Red'], ['#ecebe6', 'Grey']]);
function paintGroup(n, c, prop = '--gc') { if (GROUP_COLORS.has(c)) n.style.setProperty(prop, c); else n.style.removeProperty(prop); return n; }
const groupName = g => g.name || (GROUP_COLORS.get(g.color) || 'Unnamed') + ' group';
const favOk = u => typeof u === 'string' && u.startsWith('data:image/png;base64,');   // main draws every favicon (never a page's URL)
// One of the LED glyphs drawn once in index.html, by its symbol id
function glyph(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#' + id); svg.setAttribute('aria-hidden', 'true'); svg.append(use);
  return svg;
}
function makeTab(id) {
  const n = el('div', 'tab'); n.setAttribute('role', 'tab'); n.dataset.id = id;
  const x = el('button', 'x', '×'); x.tabIndex = -1; x.setAttribute('aria-label', 'Close tab'); x.title = 'Close tab';
  const pm = el('span', 'pipmark'); pm.hidden = true; pm.append(glyph('g-pip'));   // pass D1: this tab's video is in picture in picture
  const aud = el('button', 'aud'); aud.type = 'button'; aud.tabIndex = -1; aud.hidden = true; aud.append(glyph('g-sound'));   // 27.6: the speaker
  n.append(el('span', 'ico'), el('span', 't'), pm, aud, x);
  return n;
}
// A group's label: a div with the button role, so the rename field can live inside it (27.6)
function makeLabel(gid) {
  const n = el('div', 'glabel'); n.dataset.group = gid; n.setAttribute('role', 'button'); n.tabIndex = -1;
  n.append(el('i', 'gdot'), el('span', 'gn'), el('span', 'gc'));
  return n;
}
function renderLabel(n, g, count) {
  const name = groupName(g);
  n.classList.toggle('collapsed', g.collapsed);
  n.classList.toggle('grey', g.color === '#ecebe6');
  n.setAttribute('aria-haspopup', 'menu');
  n.setAttribute('aria-expanded', String(!g.collapsed));
  n.setAttribute('aria-label', g.collapsed ? name + ' · ' + plural(count, 'tab') : name);
  n.title = name;
  paintGroup(n, g.color);
  n.querySelector('.gn').textContent = g.name;
  n.querySelector('.gc').textContent = g.collapsed ? String(count) : '';
}
function setIcon(n, fav, file = '') {
  const key = fav || file;
  if (n.fav === key) return;
  n.fav = key;
  const ico = n.querySelector('.ico');
  if (!fav) return ico.replaceChildren(file ? el('span', 'file-icon', file[0].toUpperCase()) : el('i', 'led'));
  const img = el('img'); img.alt = ''; img.draggable = false; img.src = fav;   // nothing is dragged out of Epoch (27.0)
  img.onerror = () => img.replaceWith(el('i', 'led'));
  ico.replaceChildren(img);
}
let shownActive = 0, editing = 0, editPending = 0, reordering = false;   // the label being renamed; a rename asked for before its label arrived; renderTabs moving nodes
// Keyed update, so a click is not lost when a load event re-renders mid-press.
function renderTabs() {
  for (const id of picked) if (!tabs.some(t => t.id === id)) picked.delete(id); // §190: closed or moved away
  if (picked.size < 2) picked.clear();
  const gs = new Map(groupList.map(g => [g.id, g])), seq = [], entering = [];
  const order = tabs.map(t => t.id).join(','), moved = tabsEl.dataset.order && tabsEl.dataset.order !== order;
  const before = moved && !drag && !settle ? new Map([...tabsEl.children].filter(n => !n.hidden && !n.classList.contains('leaving')).map(n => [n, { x: n.offsetLeft, y: n.offsetTop }])) : null;
  tabsEl.dataset.order = order;
  const groupOf = t => (t && !t.pinned && gs.get(t.group)) || null;
  let pins = 0;   // §160: the space's fixed Home keeps its node, hidden; pins take their slots without it
  tabs.forEach((t, i) => {
    const g = groupOf(t);
    if (g && !seq.includes(labelNodes.get(g.id))) {
      let l = labelNodes.get(g.id);
      if (!l) labelNodes.set(g.id, l = makeLabel(g.id));
      renderLabel(l, g, tabs.filter(x => groupOf(x) === g).length);
      seq.push(l);
    }
    let n = tabNodes.get(t.id);
    const enters = !t.homeItem && (!n || (n.hidden && !g?.collapsed));
    if (!n) tabNodes.set(t.id, n = makeTab(t.id));
    if (enters) { n.classList.add('entering'); entering.push(n); }
    seq.push(n);
    const on = t.id === activeId, title = t.homeItem ? 'Home' : t.title || t.url || 'New tab', muted = t.muted === true;
    n.setAttribute('aria-label', title);
    n.querySelector('.x').hidden = !!t.homeItem;
    n.classList.toggle('home-item', !!t.homeItem);
    n.setAttribute('aria-selected', String(on)); n.tabIndex = on ? 0 : -1;
    n.classList.toggle('loading', !!t.loading); n.classList.toggle('home', !!t.isHome); n.classList.toggle('err', !!t.error);
    n.classList.toggle('sleeping', t.sleeping === true);
    n.classList.toggle('temporary', t.temporary === true); // §189
    n.classList.toggle('picked', picked.has(t.id)); // §190
    n.classList.toggle('pinned', t.pinned === true);   // icon only; the title lives in title=""
    n.title = (t.error === 'crash' ? title + ' · stopped working' : t.error ? title + ' · did not load' : title) + (t.pip ? ' · picture in picture' : '')
      + (t.sleeping ? ' · sleeping' : '') + (t.temporary ? ' · temporary' : '') + (muted ? ' · muted' : t.audible ? ' · playing sound' : '');
    n.querySelector('.t').textContent = title;
    n.querySelector('.pipmark').hidden = !t.pip;
    // 27.6: a group's tabs carry its colour band; a collapsed group shows only its label
    if (g) { n.dataset.group = g.id; paintGroup(n, g.color); } else { delete n.dataset.group; n.style.removeProperty('--gc'); }
    n.classList.toggle('gend', !!g && groupOf(tabs[i + 1]) !== g);
    n.hidden = !!g?.collapsed || !!t.homeItem;
    const aud = n.querySelector('.aud'), say = muted ? 'Unmute tab' : 'Mute tab';
    aud.hidden = !muted && t.audible !== true;
    aud.querySelector('use').setAttribute('href', muted ? '#g-muted' : '#g-sound');
    aud.setAttribute('aria-label', say); aud.setAttribute('aria-pressed', String(muted)); aud.title = say;
    n.classList.toggle('sounding', !aud.hidden);   // a narrow shown tab keeps room for the speaker and ×
    if (t.pinned && !t.homeItem) n.style.setProperty('--pin-x', pins++ * PIN_STEP + 'px'); else n.style.removeProperty('--pin-x');   // pins come first
    // pass D1: a split pair is one joined group (making a split puts the right tab just after the left)
    const side = t.split?.side === 'left' || t.split?.side === 'right' ? t.split.side : '';
    n.classList.toggle('split-left', side === 'left'); n.classList.toggle('split-right', side === 'right');
    n.classList.toggle('joined', side === 'left' && tabs[i + 1]?.id === t.split.with);
    if (t.pageGlyph && window.epochPanelPresets) { const key = JSON.stringify(t.pageGlyph); if (n.fav !== key) { n.fav = key; window.epochPanelPresets.addMasks({ ['page-' + (t.homeItem ? 'home' : t.internal || 'home')]: t.pageGlyph }); n.querySelector('.ico').innerHTML = window.epochPanelPresets.symbol('page-' + (t.homeItem ? 'home' : t.internal || 'home')); } }
    else { let file = ''; try { if (/^file:/i.test(t.url)) file = decodeURIComponent(new URL(t.url).pathname).split('/').pop() || '/'; } catch {} setIcon(n, favOk(t.favicon) ? t.favicon : '', file); }   // keep the real favicon while loading; a dot is the fallback
  });
  // gone nodes first, so the reorder below moves as little as it can; a label being renamed keeps its field and focus
  const live = new Set(tabs.map(t => t.id)), liveGroups = new Set(seq.filter(n => n.classList.contains('glabel')).map(n => +n.dataset.group));
  let exitTime;
  for (const [id, n] of tabNodes) if (!live.has(id)) {
    tabNodes.delete(id); n.classList.add('leaving'); n.setAttribute('aria-hidden', 'true'); n.setAttribute('aria-selected', 'false'); n.tabIndex = -1; n.inert = true;
    const ms = exitTime ??= motionDuration('--t-quick');
    if (ms && !n.hidden) setTimeout(() => { n.remove(); edges(); }, ms); else n.remove();
  }
  for (const [id, n] of labelNodes) if (!liveGroups.has(id)) { n.remove(); labelNodes.delete(id); if (editing === id) editing = 0; }
  const field = editing ? labelNodes.get(editing)?.querySelector('input') : null, typing = !!field && document.activeElement === field;
  reordering = true;
  const liveNodes = [...tabsEl.children].filter(n => !n.classList.contains('leaving'));
  seq.forEach((n, i) => { if (liveNodes[i] !== n) { tabsEl.insertBefore(n, liveNodes[i] || null); const j = liveNodes.indexOf(n); if (j >= 0) liveNodes.splice(j, 1); liveNodes.splice(i, 0, n); } });
  reordering = false;
  const visible = seq.filter(n => !n.hidden);
  if (tabs.some(t => t.homeItem && t.id === activeId)) { const first = visible.find(n => n.classList.contains('tab')); if (first) first.tabIndex = 0; }   // the strip stays reachable by Tab while Home shows
  visible.forEach((n, i) => n.classList.toggle('separator', n.classList.contains('tab') && n.getAttribute('aria-selected') !== 'true' && visible[i + 1]?.classList.contains('tab') && visible[i + 1].getAttribute('aria-selected') !== 'true'));
  if (entering.length) { const ms = motionDuration('--t-base'); for (const n of entering) { clearTimeout(n.enterTimer); if (ms) n.enterTimer = setTimeout(() => { n.classList.remove('entering'); edges(); revealActiveTab(); }, ms); else n.classList.remove('entering'); } }
  if (before) {
    const after = seq.filter(n => before.has(n) && !n.hidden).map(n => [n, n.offsetLeft, n.offsetTop]);
    const duration = motionDuration('--t-base'), easing = getComputedStyle(document.documentElement).getPropertyValue('--ease-std').trim();
    if (duration) for (const [n, x, y] of after) { const p = before.get(n); if (p.x !== x || p.y !== y) n.animate([{ transform: `translate(${p.x - x}px,${p.y - y}px)` }, { transform: 'none' }], { duration, easing }); }
  }
  if (typing && document.activeElement !== field && field.isConnected) field.focus();
  const pinsChanged = layoutPins(pins);
  if (activeId !== shownActive || pinsChanged) { shownActive = activeId; revealActiveTab(); }
  edges();
  const p = editPending; editPending = 0;
  if (p && labelNodes.has(p)) editGroup(p);
}
function layoutPins(count) {
  const width = count * PIN_STEP;
  // When the fixed buttons would cover the selected tab, let them scroll
  // with the row. Drag and fade calculations share the same visible inset.
  const flow = !isRail && width > 0 && tabsEl.clientWidth < width + 112;
  tabsEl.dataset.pinCount = count;
  const inset = (flow ? 0 : width) + 'px';
  if (tabsEl.classList.contains('flow-pins') === flow && tabsEl.style.getPropertyValue('--pins') === inset) return false;
  tabsEl.classList.toggle('flow-pins', flow);
  tabsEl.style.setProperty('--pins', inset);
  return true;
}
function revealActiveTab(animate = true) {
  const n = tabNodes.get(activeId), frame = tabsEl.getBoundingClientRect(), r = n?.getBoundingClientRect();
  const start = isRail ? frame.top : frame.left + (n?.classList.contains('pinned') ? 0 : parseFloat(tabsEl.style.getPropertyValue('--pins')) || 0);
  if (r && !n.hidden && (isRail ? r.top < start || r.bottom > frame.bottom : r.left < start || r.right > frame.right)) n.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: animate && motionDuration('--t-base') ? 'smooth' : 'instant' });
}
const PIN_STEP = 32;   // pinned width; the horizontal strip has no gap
// A soft fade at an end of the strip with tabs past it, so a long strip says it holds more than it shows.
function edges() {
  const at = isRail ? tabsEl.scrollTop : tabsEl.scrollLeft, max = isRail ? tabsEl.scrollHeight - tabsEl.clientHeight : tabsEl.scrollWidth - tabsEl.clientWidth;
  tabsEl.classList.toggle('more-start', at > 1); tabsEl.classList.toggle('more-end', at < max - 1);
}
tabsEl.addEventListener('scroll', edges, { passive: true });
tabsEl.addEventListener('transitionend', e => { if (e.target.parentElement === tabsEl) edges(); });
// The strip also changes width when a dock, profile or toolbar button changes.
// Reconcile geometry without moving a manual scroll on ordinary tab updates.
new ResizeObserver(() => {
  if (!tabsEl.clientWidth || !tabsEl.clientHeight) return;
  layoutPins(Number(tabsEl.dataset.pinCount) || 0);
  if (!drag && !settle && !editing) revealActiveTab(false);
  edges();
}).observe(tabsEl);
// A mouse wheel over the top row scrolls it sideways (a trackpad's sideways swipe already does).
tabsEl.addEventListener('wheel', e => {
  if (isRail || !e.deltaY || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  e.preventDefault();
  tabsEl.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
}, { passive: false });
// Nothing is dragged out of Epoch (27.0): a favicon or a row of tab search never starts a native drag.
for (const n of [tabsEl, tabResults]) n.addEventListener('dragstart', e => e.preventDefault(), true);
// After a drop the strip keeps its preview a moment, so the dropped tab settles into its slot before the new order draws.
function renderStrip() {
  if (settle) {
    settle.got = true;
    const left = settle.at - performance.now();
    if (left > 0) { clearTimeout(settle.timer); settle.timer = setTimeout(renderStrip, left); return; }
    unshift(false);
  }
  renderTabs();
}
// A drag that just ended swallows the click its release makes (a label would collapse).
tabsEl.addEventListener('click', e => { if (noClick) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
// With a split on screen, a press on another tab activates it on click instead: a drag of it can then still reach a pane (27.5)
const offSplit = id => !isRail && !!splitNow && splitNow.left?.id !== id && splitNow.right?.id !== id;
// §200: main says something in the bar (Identify font's answer)
// (or the tab rail: what both views heard is already on screen then)
epoch.on('ui:echo', d => { if (typeof d?.text === 'string' && !(term.classList.contains('echo') && echoEl.textContent === sentence(d.text))) echo(d.text.slice(0, 160), d.ms || 6000); });
// §199: presentation mode: other tabs' titles hide (CSS), and the bar says so with End
let presenting = false;
epoch.on('presentation:update', d => { presenting = d?.on === true; document.documentElement.classList.toggle('presenting', presenting); $('#presentChip').hidden = !presenting; });
$('#presentEnd').onclick = () => call(epoch.presentation.set(false));
// §192: a link rule moved a link elsewhere: say where, with Undo, for 8 seconds
let routedTimer = 0;
epoch.on('tabs:routed', d => {
  if (typeof d?.token !== 'string' || typeof d.label !== 'string') return;
  clearTimeout(routedTimer);
  $('#routedText').textContent = 'Opened in ' + d.label + ' ·'; $('#routedChip').hidden = false;
  $('#routedUndo').onclick = () => { $('#routedChip').hidden = true; call(epoch.tabs.unroute(d.token)); };
  routedTimer = setTimeout(() => { $('#routedChip').hidden = true; }, 8000);
});
// §190: ⌘-click picks or unpicks a tab, Shift-click picks the run from the active tab; a right-click on a picked tab acts
// on all of them; a plain click or Escape lets them go
const picked = new Set();
const pickKey = e => e.metaKey || e.ctrlKey || e.shiftKey;
function pickTabs(n, e) {
  const id = +n.dataset.id;
  if (!picked.size && activeId != null) picked.add(activeId);
  if (e.shiftKey) {
    const ids = tabs.filter(t => !t.homeItem).map(t => t.id), a = ids.indexOf(activeId), b = ids.indexOf(id);
    if (a >= 0 && b >= 0) { picked.clear(); for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(x); }
  } else if (picked.has(id) && id !== activeId) picked.delete(id); else picked.add(id);
  if (picked.size < 2) picked.clear();
  renderTabs();
}
function unpickTabs() { if (!picked.size) return false; picked.clear(); renderTabs(); return true; }
tabsEl.addEventListener('mousedown', e => {
  const n = e.target.closest('.tab:not(.leaving)');
  if (n && !n.classList.contains('home-item') && e.button === 0 && !pickKey(e) && !e.target.closest('.x, .aud') && +n.dataset.id !== activeId && !offSplit(+n.dataset.id)) call(epoch.tabs.activate(+n.dataset.id));
});
tabsEl.addEventListener('click', e => {
  if (e.target.closest('input')) return;   // the rename field
  const n = e.target.closest('.tab:not(.leaving)'), x = e.target.closest('.x'), a = e.target.closest('.aud'), l = e.target.closest('.glabel');
  if (n && !x && !a && !n.classList.contains('home-item') && pickKey(e)) return pickTabs(n, e);
  if (!x && !a) unpickTabs();
  if (n?.classList.contains('home-item') && !x && !a) call(epoch.tabs.activate(+n.dataset.id));
  else if (n && x) call(epoch.tabs.close(+n.dataset.id));
  else if (n && a) muteTab(+n.dataset.id, a.getAttribute('aria-pressed') === 'true');   // never activates the tab
  else if (l) toggleGroup(+l.dataset.group);   // click collapses or expands; right-click opens the group menu
  else if (n && +n.dataset.id !== activeId && offSplit(+n.dataset.id)) call(epoch.tabs.activate(+n.dataset.id));
});
tabsEl.addEventListener('auxclick', e => { const n = e.button === 1 && e.target.closest('.tab:not(.leaving)'); if (n) call(epoch.tabs.close(+n.dataset.id)); });
// The tab's and the group's native menus (27.7), shown by main at the mouse
tabsEl.addEventListener('contextmenu', e => {
  if (e.target.closest('input')) return;
  const l = e.target.closest('.glabel'), n = !l && e.target.closest('.tab:not(.leaving)'); if (!l && !n) return;
  e.preventDefault();
  if (drag) return;
  if (n && e.target.closest('.aud')) { call(epoch.tabs.audioMenu(+n.dataset.id)); return; }
  call(l ? epoch.groups.menu(+l.dataset.group) : epoch.tabs.menu(+n.dataset.id, picked.has(+n.dataset.id) ? [...picked] : undefined)).then(r => { if (!r.ok) echo(errText(r)); });
});
tabsEl.addEventListener('keydown', e => {
  if (e.target.closest('input')) return;
  const n = e.target.closest('.tab:not(.leaving), .glabel'); if (!n) return;
  const label = n.classList.contains('glabel');
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (label) toggleGroup(+n.dataset.group); else call(epoch.tabs.activate(+n.dataset.id)); }
  else if (!label && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); if (picked.size >= 2 && picked.has(+n.dataset.id)) { const ids = [...picked]; unpickTabs(); call(epoch.tabs.closeMany(ids)); } else call(epoch.tabs.close(+n.dataset.id)); }
  else if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
    const items = [...tabsEl.querySelectorAll('.tab:not([hidden]):not(.leaving), .glabel')], i = items.indexOf(n);
    items[i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }
});
// The reply can beat the tab:active event: the bar then still held the old page's address, selected, and showed no picks
function newTab() { call(epoch.tabs.new()).then(r => { if (r.ok && Number.isInteger(r.id)) { activeId = r.id; restoreBar(); } focusAddress(); }); }
function muteTab(id, muted) { call(epoch.tabs.act(muted ? 'unmute' : 'mute', { id })).then(r => { if (!r.ok) echo(errText(r)); }); }
function toggleGroup(gid) {
  const g = groupList.find(x => x.id === gid);
  if (g) call(epoch.groups.update(gid, { collapsed: !g.collapsed })).then(r => { if (!r.ok) echo(errText(r)); });
}
// Rename (27.6): the label becomes a field; Enter or leaving it saves, Esc keeps the old name.
function editGroup(gid) {
  const n = labelNodes.get(gid), g = groupList.find(x => x.id === gid);
  if (!n?.isConnected || !g) { editPending = gid; return; }   // the group's tabs:update is still on its way
  if (editing === gid) return n.querySelector('input')?.focus();
  if (editing) labelNodes.get(editing)?.querySelector('input')?.blur();   // the other rename saves first
  editing = gid;
  const gn = n.querySelector('.gn'), inp = el('input');
  inp.maxLength = 40; inp.value = g.name; inp.placeholder = 'Name'; inp.autocomplete = 'off'; inp.spellcheck = false;
  inp.setAttribute('aria-label', 'Group name');
  gn.hidden = true; n.classList.add('editing'); n.insertBefore(inp, gn.nextSibling);
  let done = false;
  const finish = save => {
    if (done) return;
    done = true;
    const name = inp.value.trim(), cur = groupList.find(x => x.id === gid);
    inp.remove(); gn.hidden = false; n.classList.remove('editing');
    if (editing === gid) editing = 0;
    if (!save || !cur || name === cur.name) return;
    gn.textContent = name;   // at once; tabs:update confirms it
    call(epoch.groups.update(gid, { name })).then(r => { if (!r.ok) { echo(errText(r)); renderStrip(); } });
  };
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => { if (!reordering) finish(true); });   // a redraw moving the label is not leaving the field
  inp.focus(); inp.select();
}
// Only the view that shows the strip renames: the bar, or the rail while vertical tabs are on
const showsStrip = () => isRail === document.documentElement.classList.contains('vertical-tabs');
epoch.on('tabs:edit-group', d => { if (Number.isInteger(d?.group) && showsStrip()) editGroup(d.group); });
epoch.on('docs:clipped', result => {
  echo(result.error ? 'Note could not be saved' : 'Added to note', 4500);
  if (result.id) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Open'; b.className = 'clip-open'; b.onmousedown = e => e.stopPropagation(); b.onclick = e => { e.stopPropagation(); epoch.docs.open(result.id); unecho(); }; echoEl.append(' ', b); }
});

// ---------- drag to reorder (27.5): pointer events only, nothing is draggable; main's model decides where things land ----------
// A press then 4 px of movement starts a drag. The unit (a tab, a split pair, or a group label with its tabs) follows the
// pointer along the strip (x in the top row, y in the rail, both in the rail's pinned grid); the others slide aside.
// Geometry is layout geometry (offsetLeft/Top ignore transforms) in the strip's own scrolled coordinates.
let press = null, drag = null, settle = null, noClick = false;
const isTab = n => !!n && n.classList.contains('tab') && !n.classList.contains('leaving');
const isOpenLabel = n => !!n && n.classList.contains('glabel') && !n.classList.contains('collapsed');
const tabGroup = n => (isTab(n) && n.dataset.group ? +n.dataset.group : 0);
const geo = n => ({ n, x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight });
const a0 = g => (isRail ? g.y : g.x), len = g => (isRail ? g.h : g.w), mid = g => a0(g) + len(g) / 2;
const tr = (x, y) => (x || y ? `translate(${x}px, ${y}px)` : '');
const along = v => (isRail ? tr(0, v) : tr(v, 0));
// how many strip tabs an element stands for: a tab 1, an open label 0, a collapsed label its hidden tabs
const countOf = g => (isTab(g.n) ? 1 : g.n.classList.contains('collapsed') ? tabs.filter(t => !t.pinned && t.group === +g.n.dataset.group).length : 0);
function contentPoint(e) {
  const r = tabsEl.getBoundingClientRect();
  return { x: e.clientX - r.left - tabsEl.clientLeft + tabsEl.scrollLeft, y: e.clientY - r.top - tabsEl.clientTop + tabsEl.scrollTop };
}
// The dragged unit's nodes in strip order (none: it is gone, which cancels the drag)
function unitNodes() {
  if (drag.gid) {
    const l = labelNodes.get(drag.gid);
    return l?.isConnected ? [l, ...tabs.filter(t => !t.pinned && t.group === drag.gid).map(t => tabNodes.get(t.id)).filter(n => n && !n.hidden)] : [];
  }
  if (drag.ids && drag.ids.length > 1) {
    return drag.ids.map(id => tabNodes.get(id)).filter(n => n?.isConnected && !n.hidden && !!tabs.find(t => t.id === +n.dataset.id)?.pinned === drag.pinned);
  }
  const i = tabs.findIndex(t => t.id === drag.id), t = tabs[i];
  if (!t || !!t.pinned !== drag.pinned) return [];
  const w = t.split?.with, j = !Number.isInteger(w) ? -1 : tabs[i - 1]?.id === w ? i - 1 : tabs[i + 1]?.id === w ? i + 1 : -1;   // a split pair moves as one
  return (j < 0 ? [t] : j < i ? [tabs[j], t] : [t, tabs[j]]).map(x => tabNodes.get(x.id)).filter(n => n?.isConnected);
}
const groupNow = () => { const t = tabs.find(x => x.id === drag.id); return t && !t.pinned && groupList.some(g => g.id === t.group) ? t.group : null; };
// The group a main-strip gap (before o[k]) belongs to, or null. Inside a group's span joins it; at a group's right edge the
// pointer decides: over the group's edge tab joins, past it stays out (in place: half the unit's own length).
function gapGroup(o, k, inPlace, pa, delta, unitLen, was) {
  const prev = o[k - 1]?.n, next = o[k]?.n;
  if (tabGroup(next)) return tabGroup(next);
  if (isOpenLabel(prev)) return +prev.dataset.group;   // the group's only tab is the one being dragged
  const g = tabGroup(prev);
  if (!g) return null;
  if (inPlace) return (was === g ? delta <= unitLen / 2 : delta < -unitLen / 2) ? g : null;
  return pa < a0(o[k - 1]) + len(o[k - 1]) ? g : null;
}
// A group label lands only between units outside every group: a gap inside one moves to that group's nearer edge.
function labelGap(o, i, pa) {
  const inside = k => !!tabGroup(o[k]?.n) || isOpenLabel(o[k - 1]?.n);
  if (!inside(i)) return i;
  let a = i, b = i;
  while (a > 0 && inside(a)) a--;
  while (b < o.length && inside(b)) b++;
  return pa - a0(o[a]) < a0(o[b - 1]) + len(o[b - 1]) - pa ? a : b;
}
tabsEl.addEventListener('pointerdown', e => {
  if (e.button !== 0 || drag || e.target.closest('.x, .aud, input')) return;
  const n = e.target.closest('.tab:not(.leaving), .glabel');
  if (n && !n.classList.contains('home-item') && !n.classList.contains('editing')) press = { n, screenX: e.screenX, screenY: e.screenY, pointerId: e.pointerId, x: e.clientX, y: e.clientY };
});
addEventListener('pointermove', e => {
  if (drag) { if (e.pointerId === drag.pointerId) moveDrag(e); return; }
  if (!press || e.pointerId !== press.pointerId) return;
  if (!(e.buttons & 1)) press = null;
  else if (Math.hypot(e.clientX - press.x, e.clientY - press.y) >= 4) startDrag(e);
});
addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pointerId) dropDrag(e); press = null; });
addEventListener('pointercancel', () => { press = null; cancelDrag(); });
tabsEl.addEventListener('lostpointercapture', cancelDrag);   // after a drop drag is already null
function startDrag(e) {
  const press0 = press, n = press.n; press = null;
  if (!n.isConnected) return;
  if (settle) { unshift(false); renderTabs(); }
  const label = n.classList.contains('glabel'), pinned = !label && n.classList.contains('pinned'), id = label ? 0 : +n.dataset.id;
  const multi = !label && picked.size >= 2 && picked.has(id)
    ? tabs.filter(t => picked.has(t.id) && !t.homeItem && !!t.pinned === pinned).map(t => t.id)
    : null;
  drag = { id, gid: label ? +n.dataset.group : 0, ids: multi && multi.length > 1 ? multi : null, pinned,
    startX: press0.screenX, startY: press0.screenY, pointerId: e.pointerId, from: contentPoint({ clientX: press0.x, clientY: press0.y }), pane: '', overlay: false, external: false, swap: '', land: null, settleTo: [] };
  if (!unitNodes().length) { drag = null; return; }
  try { tabsEl.setPointerCapture(e.pointerId); } catch {}
  tabsEl.classList.add('sorting');
  moveDrag(e);
}
// The dragged tabs' band shows the group they would land in (gid), or none (null).
function markJoin(nodes, gid) {
  for (const n of nodes) { n.classList.toggle('drag-in', !!gid); if (gid) paintGroup(n, groupList.find(g => g.id === gid)?.color, '--dgc'); }
}
function moveDrag(e) {
  const nodes = unitNodes();
  if (!nodes.length) return cancelDrag();
  autoScroll(e);
  const D = new Set(nodes), grid = isRail && drag.pinned, zone = n => !n.classList.contains('glabel') && n.classList.contains('pinned');
  const p = contentPoint(e), dx = p.x - drag.from.x, dy = p.y - drag.from.y, pa = isRail ? p.y : p.x, delta = isRail ? dy : dx;
  const els = [...tabsEl.children].filter(n => !n.hidden && !n.classList.contains('leaving') && zone(n) === drag.pinned).map(geo);
  const others = els.filter(g => !D.has(g.n)), dg = els.filter(g => D.has(g.n)), dIndex = els.indexOf(dg[0]);
  if (!dg.length) return cancelDrag();
  const multi = !!(drag.ids && drag.ids.length > 1), gapPx = parseFloat(getComputedStyle(tabsEl)[isRail ? 'rowGap' : 'columnGap']) || 0;
  const unitLen = multi ? dg.reduce((s, g) => s + len(g), 0) + gapPx * (dg.length - 1) : a0(dg.at(-1)) + len(dg.at(-1)) - a0(dg[0]), was = drag.gid ? null : groupNow();
  const reset = () => { for (const g of others) g.n.style.transform = ''; };
  if (multi && !grid) {
    const anchor = dg.find(g => +g.n.dataset.id === drag.id) || dg[0], base = a0(anchor) + delta;
    let off = 0;
    for (const g of dg) { g.n.classList.add('dragging'); g.n.style.transform = along(base + off - a0(g)); off += len(g) + gapPx; }
  } else {
    for (const n of nodes) { n.classList.add('dragging'); n.style.transform = grid ? tr(dx, dy) : along(delta); }
  }
  for (const n of tabsEl.querySelectorAll('.glabel.drop')) n.classList.remove('drop');
  drag.land = null; drag.swap = ''; drag.settleTo = [];
  // a split on screen: below the bar, the pane under the pointer takes this tab
  const pane = drag.id && !multi && !isRail ? paneAt(e) : '';
  if (pane !== drag.pane) { drag.pane = pane; showSplitDrop(pane); }
  // over a pane the strip holds still (the dragged tab back in its slot): the pane's outline shows where it goes
  if (pane) { for (const n of nodes) n.style.transform = ''; if (!drag.pinned) markJoin(nodes, was); drag.settleTo = nodes.map(n => [n, '']); return reset(); }
  // §311: pulled clear of the strip -> tear off into a new window or meld into another Epoch window
  if (typeof externalDrag === 'function' && externalDrag(e, nodes, others, dg, gapPx, was)) return;
  // a split pair's member dragged across its partner's middle swaps the sides; past the pair, the pair moves
  if (drag.id && !multi && dg.length === 2 && !grid) {
    const [a, b] = dg, lo = a0(a), hi = a0(b) + len(b);
    if (pa >= lo && pa <= hi) {
      const me = dg.find(g => +g.n.dataset.id === drag.id), other = me === a ? b : a, left = me === a;
      const crossed = left ? pa > mid(other) : pa < mid(other), to = left ? hi - len(me) : lo;
      me.n.style.transform = along(Math.min(Math.max(a0(me) + delta, lo), hi - len(me)) - a0(me));
      other.n.style.transform = along(crossed ? (left ? lo : hi - len(other)) - a0(other) : 0);
      drag.swap = crossed ? (left ? 'split-right' : 'split-left') : '';
      if (crossed) drag.settleTo = [[me.n, along(to - a0(me))]];
      if (!drag.pinned) markJoin(nodes, was);
      return reset();
    }
  }
  let i = grid ? others.filter(g => p.y >= g.y + g.h || (p.y >= g.y && p.x > g.x + g.w / 2)).length : others.filter(g => mid(g) < pa).length;
  let join = null, onto = null;
  if (drag.gid) { i = labelGap(others, i, pa); markJoin(nodes, drag.gid); }
  else if (!drag.pinned) {
    // onto a collapsed group's label: joins it, at its end
    onto = others.find(g => g.n.classList.contains('collapsed') && pa > a0(g) + len(g) / 4 && pa < a0(g) + len(g) * 3 / 4) || null;
    if (onto) { i = others.indexOf(onto) + 1; join = +onto.n.dataset.group; }
    else join = gapGroup(others, i, !multi && i === dIndex, pa, delta, unitLen, was);
    markJoin(nodes, join);
  }
  if (onto) { onto.n.classList.add('drop'); reset(); }
  else if (drag.pinned) {   // pinned tabs are one size: each slides into its neighbour's slot (a row, or the rail's grid)
    [...others.slice(0, i), ...dg, ...others.slice(i)].forEach((g, k) => {
      const s = els[k], t = tr(s.x - g.x, s.y - g.y);
      if (D.has(g.n)) drag.settleTo.push([g.n, t]); else g.n.style.transform = t;
    });
  } else if (multi) {
    others.forEach((g, j) => {
      const shift = j < i
        ? -dg.reduce((s, d) => s + (a0(d) < a0(g) ? len(d) + gapPx : 0), 0)
        : dg.reduce((s, d) => s + (a0(d) > a0(g) ? len(d) + gapPx : 0), 0);
      g.n.style.transform = along(shift);
    });
    const startAt = i === 0 ? (others[0] ? a0(others[0]) : a0(dg[0])) : a0(others[i - 1]) + len(others[i - 1]) + gapPx - dg.reduce((s, d) => s + (a0(d) < a0(others[i - 1]) ? len(d) + gapPx : 0), 0);
    let off = 0;
    drag.settleTo = dg.map(g => { const t = along(startAt + off - a0(g)); off += len(g) + gapPx; return [g.n, t]; });
  } else {
    const span = unitLen + gapPx;
    others.forEach((g, j) => { g.n.style.transform = along(j < dIndex ? (j >= i ? span : 0) : (j < i ? -span : 0)); });
    const to = i === dIndex ? a0(dg[0]) : i < dIndex ? a0(others[i]) : a0(others[i - 1]) + len(others[i - 1]) - unitLen;
    drag.settleTo = nodes.map(n => [n, along(to - a0(dg[0]))]);
  }
  const index = (drag.pinned ? tabs.filter(t => t.homeItem).length : tabs.filter(t => t.pinned).length) + others.slice(0, i).reduce((s, g) => s + countOf(g), 0);
  drag.land = { index, join, same: !multi && i === dIndex && (!!drag.gid || drag.pinned || join === was) };
}
// The pane of the split on screen under a pointer below the bar ('' when none). The bar then stretches over the
// window (the overlay) so it can outline that pane.
function paneAt(e) {
  const s = splitNow;
  if (!Number.isFinite(s?.right?.x) || !Number.isFinite(s?.left?.x)) return '';
  if (e.clientX < 0 || e.clientX > innerWidth || e.clientY < 0 || e.clientY > innerHeight) return '';
  const b = bar.getBoundingClientRect();
  if (document.documentElement.classList.contains('bar-bottom') ? e.clientY >= b.top : e.clientY <= b.bottom) return '';
  if (!drag.overlay) { drag.overlay = true; syncOverlay(); }
  return e.clientX < s.right.x ? 'left' : 'right';
}
function showSplitDrop(side) {
  const pane = side ? splitNow?.[side] : null;
  splitDrop.hidden = !(Number.isFinite(pane?.x) && pane.width > 0);
  if (!splitDrop.hidden) { splitDrop.style.left = pane.x + 'px'; splitDrop.style.width = pane.width + 'px'; }
}
// Near the strip's ends the strip keeps scrolling while the pointer stays there, faster nearer the end, so a drag reaches
// tabs out of sight; each step places the drop again. A still pointer sends no events, hence the timer.
function autoScroll(e) {
  const r = tabsEl.getBoundingClientRect(), v = isRail ? e.clientY - r.top : e.clientX - r.left, size = isRail ? r.height : r.width, edge = 24;
  const start = isRail || drag.pinned ? 0 : parseFloat(tabsEl.style.getPropertyValue('--pins')) || 0;   // the top row's pins cover its start
  drag.last = { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId };
  drag.speed = v < start + edge ? -Math.ceil((start + edge - Math.max(v, start)) / 2) : v > size - edge ? Math.ceil((Math.min(v, size) - size + edge) / 2) : 0;   // up to 12 px a step
  if (drag.speed && !drag.scroller) drag.scroller = setTimeout(scrollStep, 16);
}
function scrollStep() {
  if (!drag) return;
  drag.scroller = 0;
  const at = () => (isRail ? tabsEl.scrollTop : tabsEl.scrollLeft), was = at();
  if (!drag.speed) return;
  if (isRail) tabsEl.scrollTop += drag.speed; else tabsEl.scrollLeft += drag.speed;
  if (at() !== was) moveDrag(drag.last);   // it calls autoScroll again, which plans the next step; at the end the steps stop
}
// §311: cross-window tear-off & melding preview (outside motion-shell.js's sliced in-strip block)
const dropIndicator = $('#dropIndicator');
function dragIdsOf(d = drag) {
  if (!d) return [];
  if (d.gid) return tabs.filter(t => !t.pinned && t.group === d.gid).map(t => t.id);
  if (d.ids && d.ids.length > 1) return d.ids;
  const t = tabs.find(x => x.id === d.id);
  return t ? (Number.isInteger(t.split?.with) ? (t.split.side === 'right' ? [t.split.with, t.id] : [t.id, t.split.with]) : [t.id]) : [];
}
function externalDrag(e, nodes, others, dg, gapPx, was) {
  if (!Number.isFinite(e.screenX) || !Number.isFinite(e.screenY)) return false;
  const r = tabsEl.getBoundingClientRect();
  const perp = isRail
    ? (e.clientX < r.left ? r.left - e.clientX : e.clientX > r.right ? e.clientX - r.right : 0)
    : (e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0);
  // Expand transparent overlay before the pointer leaves the 80 px bar so the web page view below never steals the drag
  if (!isRail && perp >= 20 && !drag.overlay) { drag.overlay = true; syncOverlay(); }
  const outWin = e.clientX < -8 || e.clientY < -8 || e.clientX > innerWidth + 8 || e.clientY > innerHeight + 8;
  const enter = perp >= 36 || outWin, stay = perp >= 18 || outWin;
  if (!drag.external && !enter) return false;
  if (drag.external && !stay && !drag.movingWindow) {
    drag.external = false;
    clearInterval(drag.heartbeat); drag.heartbeat = null;
    for (const n of nodes) n.classList.remove('tearing');
    call(epoch.tabs.dragCancel());
    return false;
  }
  drag.external = true;
  drag.lastScreen = { x: e.screenX, y: e.screenY };
  for (const n of nodes) { n.classList.toggle('tearing', !drag.movingWindow); n.style.transform = ''; }
  if (!drag.pinned) markJoin(nodes, was);
  for (const g of others) {
    const shift = dg.reduce((sum, item) => sum + (a0(item) < a0(g) ? len(item) + gapPx : 0), 0);
    g.n.style.transform = drag.movingWindow ? '' : along(-shift);
  }
  drag.payload = { startX: drag.startX, startY: drag.startY, ids: dragIdsOf(drag), gid: drag.gid || undefined, screenX: e.screenX, screenY: e.screenY, pinned: drag.pinned };
  if (!drag.heartbeat) drag.heartbeat = setInterval(() => call(epoch.tabs.dragMove({ ...drag.payload, heartbeat: true })), 200);
  const held = drag;
  call(epoch.tabs.dragMove(held.payload)).then(r => {
    if (drag === held && held.external && !held.movingWindow) for (const n of nodes) n.classList.toggle('tearing', r.ok !== false);
    if (drag !== held || !r.movingWindow || held.movingWindow) return;
    held.movingWindow = true;
    for (const n of nodes) n.classList.remove('tearing');
    for (const g of others) g.n.style.transform = '';
  });
  return true;
}
function computeDropSlot(localX, localY, pinned, isGroup) {
  const r = tabsEl.getBoundingClientRect();
  const px = localX - r.left - tabsEl.clientLeft + tabsEl.scrollLeft;
  const py = localY - r.top - tabsEl.clientTop + tabsEl.scrollTop;
  const pa = isRail ? py : px;
  const zone = n => !n.classList.contains('glabel') && n.classList.contains('pinned');
  const els = [...tabsEl.children].filter(n => !n.hidden && !n.classList.contains('leaving') && zone(n) === !!pinned).map(geo);
  const grid = isRail && !!pinned;
  let i = grid ? els.filter(g => py >= g.y + g.h || (py >= g.y && px > g.x + g.w / 2)).length : els.filter(g => mid(g) < pa).length;
  let join = null;
  if (isGroup) i = labelGap(els, i, pa);
  else if (!pinned) {
    const onto = els.find(g => g.n.classList.contains('collapsed') && pa > a0(g) + len(g) / 4 && pa < a0(g) + len(g) * 3 / 4) || null;
    if (onto) { i = els.indexOf(onto) + 1; join = +onto.n.dataset.group; }
    else join = gapGroup(els, i, false, pa, 0, 0, null);
  }
  const index = (pinned ? tabs.filter(t => t.homeItem).length : tabs.filter(t => t.pinned).length) + els.slice(0, i).reduce((s, g) => s + countOf(g), 0);
  let bx, by, bw, bh;
  if (isRail) {
    const g = els[i], prev = els[i - 1], gy = g ? g.y - 3 : prev ? prev.y + prev.h + 2 : 6;
    bx = r.left + 8; by = Math.max(r.top + 4, Math.min(Math.max(r.top + 8, r.bottom - 4), r.top + gy - tabsEl.scrollTop));
    bw = Math.max(24, r.width - 16); bh = 3;
  } else {
    const g = els[i], prev = els[i - 1], gx = g ? g.x - 1 : prev ? prev.x + prev.w + 1 : 4;
    const hb = r.height ? r : bar.getBoundingClientRect();
    bx = r.width ? Math.max(r.left + 2, Math.min(r.right - 2, r.left + gx - tabsEl.scrollLeft)) : r.left + 2;
    by = hb.top + 6; bw = 3; bh = Math.max(20, hb.height - 12);
  }
  return { index, join, following: els.slice(i), bar: { x: bx, y: by, w: bw, h: bh } };
}
window.__epochDropSlot = (x, y, pinned, isGroup) => {
  const s = computeDropSlot(x, y, pinned, isGroup);
  return s ? { index: s.index, join: s.join } : null;
};
addEventListener('blur', () => { if (drag?.external) cancelDrag(); });
epoch.on('tabs:drag-preview', d => {
  if (d?.cancelled) { cancelDrag(); return; }
  for (const n of tabsEl.querySelectorAll('.meld-shift')) { n.classList.remove('meld-shift'); n.style.translate = ''; }
  if (!d || !d.active) {
    tabsEl.classList.remove('meld-target');
    if (dropIndicator) dropIndicator.hidden = true;
    return;
  }
  const s = computeDropSlot(d.x, d.y, !!d.pinned, !!d.isGroup);
  tabsEl.classList.add('meld-target');
  const space = isRail ? 32 : 96;
  for (const { n } of s.following) {
    n.classList.add('meld-shift');
    n.style.translate = isRail ? '0 32px' : '96px 0';
  }
  if (isRail) s.bar.h = space; else s.bar.w = space;
  if (dropIndicator && s?.bar) {
    dropIndicator.hidden = false;
    dropIndicator.style.left = s.bar.x + 'px';
    dropIndicator.style.top = s.bar.y + 'px';
    dropIndicator.style.width = s.bar.w + 'px';
    dropIndicator.style.height = s.bar.h + 'px';
  }
});

// Release: one tabs:move (a tab), tabs:move-many (picked tabs), tabs:move-group (a label), tabs:act (a split side) or tabs:drag-end (tear-off/meld).
function dropDrag(e) {
  moveDrag(e);
  const d = drag;
  if (!d) return;
  let send = null;
  if (d.external) {
    const sx = Number.isFinite(e.screenX) ? e.screenX : d.lastScreen?.x, sy = Number.isFinite(e.screenY) ? e.screenY : d.lastScreen?.y;
    const ids = dragIdsOf(d);
    if (d.ids?.length > 1) unpickTabs();
    send = () => epoch.tabs.dragEnd({ ids, gid: d.gid || undefined, screenX: sx, screenY: sy, pinned: d.pinned });
  }
  else if (d.pane) { if (splitNow?.[d.pane]?.id !== d.id) send = () => epoch.tabs.act(d.pane === 'left' ? 'split-left' : 'split-right', { id: d.id }); }
  else if (d.swap) send = () => epoch.tabs.act(d.swap, { id: d.id });
  else if (d.land && !d.land.same) {
    const { index, join } = d.land;
    send = d.gid ? () => epoch.tabs.moveGroup(d.gid, index)
      : d.ids && d.ids.length > 1 ? () => epoch.tabs.moveMany(d.ids, index, d.pinned ? undefined : join)
      : () => epoch.tabs.move(d.id, index, d.pinned ? undefined : join);
  }
  endDrag(send);
}
function cancelDrag() { if (drag) { if (drag.external) call(epoch.tabs.dragCancel()); endDrag(null); } }   // Esc, a lost capture, or the dragged tab gone: nothing is sent
function endDrag(send) {
  const d = drag;
  drag = null;
  clearTimeout(d.scroller); clearInterval(d.heartbeat);
  try { tabsEl.releasePointerCapture(d.pointerId); } catch {}
  showSplitDrop('');
  for (const n of tabsEl.querySelectorAll('.dragging, .tearing')) n.classList.remove('dragging', 'tearing');
  noClick = true; setTimeout(() => { noClick = false; }, 0);
  if (d.overlay) syncOverlay();
  if (!send) return unshift(true);
  if (d.external) {
    unshift(false);
    call(send()).then(r => { if (!r.ok) echo(errText(r)); });
    return;
  }
  for (const [n, t] of d.settleTo) n.style.transform = t;
  settle = { at: performance.now() + motionDuration('--t-base'), got: false, timer: 0 };
  call(send()).then(r => { if (settle && !settle.got) unshift(true); if (!r.ok) echo(errText(r)); });   // no redraw: nothing moved, slide back
}
// Clears every preview offset: sliding back (animate), or at once under a redraw in the new order.
function unshift(animate) {
  if (settle) { clearTimeout(settle.timer); settle = null; }
  if (!animate) tabsEl.classList.remove('sorting');
  for (const n of tabsEl.children) { n.style.transform = ''; n.classList.remove('drop', 'drag-in'); }
  if (animate) setTimeout(() => { if (!drag && !settle) tabsEl.classList.remove('sorting'); }, motionDuration('--t-base'));
}

// ---------- row 1: space and navigation; the page's address lives in the bar (row 2) ----------
let shown = { id: 0, url: '' }, submitted = false, freshClick = false;
// What the idle bar shows: a web page's full URL, an Epoch page's epoch:// name; the start page and new tabs nothing (the placeholder).
const barText = () => { const t = active(); return !t || t.isHome || !t.url || t.url === 'epoch://home' ? '' : t.url; };
// The idle address in three tones: scheme (and any user@ part) and path muted, host bright. Text nodes only.
// leaving: called on the way out of the field (focus may not have moved yet)
function paintUrl(leaving = false) {
  const idle = (leaving || document.activeElement !== cmd) && !!cmd.value && cmd.value === barText();
  term.classList.toggle('url-idle', idle);
  term.classList.toggle('bar-editing', !leaving && document.activeElement === cmd);
  if (!idle) return urlView.replaceChildren();
  let u = null; try { u = new URL(cmd.value); } catch {}
  const line = el('span');
  if (u && /^https?:$/.test(u.protocol) && u.href === cmd.value) {
    const who = u.username ? u.username + (u.password ? ':' + u.password : '') + '@' : '';
    line.append(el('span', 'url-extra', u.protocol + '//' + who), el('span', 'h', u.host),
      el('span', 'url-extra', u.pathname + u.search + u.hash));
  } else line.append(el('span', /^(?:epoch|dot):\/\//.test(cmd.value) ? 'i' : '', cmd.value));
  urlView.replaceChildren(line);
}
function restoreBar(leaving) { const t = active(); shown = { id: t?.id || 0, url: t?.url || '' }; cmd.value = barText(); paintUrl(leaving); }
function renderNav() {
  window.epochReading?.sync();
  const t = active();
  if (isRail) {
    const url = barText();
    let display = url;
    try {
      const u = new URL(url.replace(/^blob:/i, ''));
      if (u.protocol === 'https:' || u.protocol === 'http:') display = (u.protocol === 'http:' ? 'http://' : '') + u.host;
    } catch {}
    railAddress.querySelector('bdi').textContent = display || 'Search or enter address';
    railAddress.title = (display || 'Open location') + shortcutText('  ⌘L');
    railAddress.setAttribute('aria-label', display ? 'Open location, ' + display : 'Open location');
  }
  $('#back').disabled = !t?.canGoBack; $('#forward').disabled = !t?.canGoForward; reloadBtn.disabled = !t;
  const loading = !!t?.loading, say = loading ? 'Stop loading' : 'Reload';
  reloadBtn.querySelector('use').setAttribute('href', loading ? '#g-stop' : '#g-reload');
  reloadBtn.setAttribute('aria-label', say); reloadBtn.title = say + (loading ? '' : shortcutText('  ⌘R'));
  bar.classList.toggle('loading', !!t?.loading);   // the dotted hairline sweeps while the active tab loads
  spaceHome.textContent = spaceLabel || labelOf(space);
  spaceHome.setAttribute('aria-label', (spaceLabel || labelOf(space)) + ' · Home');
  spaceHome.setAttribute('aria-current', t?.homeItem ? 'page' : 'false');   // the fixed Home is on screen, also while it hosts a dashboard
  spaceBtn.setAttribute('aria-label', 'Space · ' + (spaceLabel || labelOf(space)) + ' · click to switch');
  // pass D1: the shield on every http(s) tab (blocking is set only there): the count while blocking, "off" when not
  const b = t?.blocked > 0 ? t.blocked : 0, off = t?.blocking === false;
  $('#localFile').hidden = !/^file:/i.test(t?.url || '') || !!t?.internal || !!t?.isHome;
  blockedBtn.hidden = typeof t?.blocking !== 'boolean' || !!t?.isHome || !!t?.internal || !!t?.error || !/^https?:/.test(t?.url || '');
  const paused = !!t?.blockingPaused;
  $('#blockedCount').textContent = paused ? 'Paused' : off ? 'off' : b || '';
  blockedBtn.classList.toggle('off', off && !paused);
  blockedBtn.classList.toggle('paused', paused);
  blockedBtn.title = 'Site settings · ' + (paused ? 'Blocking paused for this page' : off ? 'Blocking off' : `${b} blocked on this page`);
  blockedBtn.setAttribute('aria-label', blockedBtn.title);
  if (blockedBtn.hidden || t?.id !== shieldTab || t?.url !== shieldUrl) closeShield(); else if (!shieldMenu.hidden) renderShield();
  pipBtn.hidden = !t?.video && !t?.pip;   // a picture-in-picture-capable video plays here, or floats
  pipBtn.setAttribute('aria-pressed', String(!!t?.pip));
  const z = Number(t?.zoom) || 100;
  zoomBtn.hidden = z === 100;
  if (z !== 100) zoomBtn.textContent = z + '%';
  // Focus protects edits on this tab only; keyboard/programmatic switches can leave the shell focused.
  if ((t?.id || 0) !== shown.id) {
    if (floating()) dismissAddress();
    submitted = false; closeSuggest(); closeMenu(); window.epochTrail?.close();
    restoreBar();
  } else if (document.activeElement !== cmd && t?.url !== shown.url) restoreBar();
}
$('#back').onclick = () => call(epoch.nav.back());
$('#forward').onclick = () => call(epoch.nav.forward());
reloadBtn.onclick = () => call(active()?.loading ? epoch.nav.stop() : epoch.nav.reload());
$('#newtab').onclick = () => isRail ? call(epoch.ui.focus('new-tab')) : newTab();
railAddress.onclick = () => call(epoch.ui.focus('address'));
spaceBtn.onclick = () => (listKind === 'spaces' ? closeList() : showSpaces());
spaceHome.onclick = () => call(epoch.dashboards.home(true));   // §160: the space's Home, or its default dashboard
blockedBtn.onclick = () => (shieldMenu.hidden ? openShield() : closeShield());
pipBtn.onclick = pipToggle;
zoomBtn.onclick = async () => { const r = await call(epoch.zoom.set('reset')); if (!r.ok) echo(errText(r)); };

async function go(input, create = false) {
  const r = await call(create ? epoch.tabs.new(input) : epoch.nav.go(input));
  if (!r.ok) echo(errText(r));
  return r.ok;
}

// ---------- the bar: focus, select, type, submit ----------
// The rail is a narrow, separate native view. Keep the actual editor and its
// two lists together in the full-window shell for both ⌘L and ⌘T.
function placeAddress(vertical) {
  if (vertical === !addressFloat.hidden) return;
  if (document.activeElement === cmd || floating()) dismissAddress();
  addressFloat.hidden = !vertical;
  if (vertical) {
    const esc = addressFloat.querySelector('button');
    esc.before(cmd); if (!windows) esc.before(barMode);
    addressFloat.append(menu, suggest);
  } else {
    urlView.before(cmd); cmd.before(barMode);
    term.append(menu, suggest);
  }
}
function setDestination(create) {
  newAddress = create;
  addressFloat.querySelector('use').setAttribute('href', create ? '#g-plus' : '#g-search');
  cmd.setAttribute('aria-label', create ? 'New tab or switch tabs' : 'Address and search');
  unecho();
}
function dismissAddress(returnFocus = false) {
  cmd.blur();
  closeMenu(); closeSuggest();
  addressFloat.classList.remove('open');
  if (newAddress) setDestination(false);
  restoreBar(true); syncOverlay();
  if (returnFocus && !document.body.classList.contains('overlay')) call(epoch.ui.focus('page'));
}
addressFloat.querySelector('button').onmousedown = e => e.preventDefault();
addressFloat.querySelector('button').onclick = () => dismissAddress(true);

// Focus: Search mode selects the whole address (typing replaces it); Ask mode starts an empty "Ask Epoch…" prompt.
function enterBar() {
  if (!addressFloat.hidden) { addressFloat.classList.add('open'); syncOverlay(); }
  term.classList.add('bar-editing');
  term.classList.remove('url-idle'); urlView.replaceChildren();
  // Reactivating a window with a command open is a continuation. Keep the
  // caret (and the highlighted result) where the owner left it.
  if (!menu.hidden && cmd.value.startsWith('/')) return;
  if (newAddress) return;
  if (askMode && cmd.value === barText()) cmd.value = '';
  else if (!askMode && !cmd.value) cmd.value = barText();
  cmd.select();
  closeSuggest(); sel = 0; renderMenu();
  if (!cmd.value) updateSuggest();   // an empty bar (start page, new tab): the most visited sites as quick picks
}
function focusEditor() {
  addressEdit++; submitted = false;
  cmd.focus();
  // Returning from another native view can leave the input as the active
  // element without firing a fresh DOM focus event.
  if (!addressFloat.hidden && !floating() && document.activeElement === cmd) enterBar();
}
// ⌘L (Open location): the address, selected, in either mode
function focusAddress(create = false) {
  leaveKeyMode(); leaveFind();
  if (create || newAddress) setDestination(create);
  focusEditor();
  cmd.value = create ? '' : barText(); cmd.select(); closeSuggest(); closeMenu();
  canInline = false;
  if (!cmd.value) updateSuggest();
}
// A first click selects everything; a second click, with all of it selected, places the caret where it lands.
// Clicking the bar while a page had focus refocuses the shell first, which hands focus back to the field before the
// mousedown arrives: that click is still the first one, so it selects the address instead of placing a caret.
let barFocusedAt = -1e9;
cmd.addEventListener('focus', () => { barFocusedAt = performance.now(); });
cmd.addEventListener('mousedown', () => { freshClick = document.activeElement !== cmd || performance.now() - barFocusedAt < 400; });
cmd.addEventListener('mouseup', e => { if (freshClick) { e.preventDefault(); cmd.select(); freshClick = false; } });
cmd.addEventListener('focus', enterBar);
cmd.addEventListener('blur', e => {
  // A native view can lose activation just after "/" raises the shell. In
  // that case the field still owns DOM focus. A click away, explicit blur,
  // tab change, submission or Escape still dismisses the command as usual.
  if (!submitted && !menu.hidden && !e.relatedTarget && document.activeElement === cmd && !document.hasFocus()) return;
  if (floating()) {
    addressFloat.classList.remove('open');
    if (newAddress) setDestination(false);
    syncOverlay();
  }
  if (!term.contains(e.relatedTarget)) closeMenu();
  closeSuggest();
  if (!submitted) restoreBar(true); else paintUrl(true);   // a just-submitted address stays until the page's own URL arrives
  submitted = false;
});
cmd.addEventListener('input', e => {
  addressEdit++; submitted = false;
  sel = 0; if (term.classList.contains('echo')) unecho();
  term.classList.add('bar-editing'); // typing hides reload even when no focus event came (an unfocused window)
  // Inline completion only follows typing at the end of one word: never a paste, a drop, a deletion or text with spaces.
  canInline = e.inputType === 'insertText' && !e.isComposing && !/\s/.test(cmd.value) && atEnd();
  const was = inl; inl = null;
  if (!(canInline && was && sugSel === 0 && inline(was.full))) sugSel = -1;   // typing on into the completion keeps it at once
  if (sugItems.length) renderSuggest();   // the highlight follows at once; the rows follow when main answers
  renderMenu(); updateSuggest();
});
cmd.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && matches.length) {
    e.preventDefault();
    sel = (sel + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
    renderMenu(); $('#opt' + sel)?.scrollIntoView({ block: 'nearest' });
  } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && sugItems.length) {
    e.preventDefault();
    const n = sugItems.length;   // -1 = no highlight: Enter does what the typed text says
    sugSel = e.key === 'ArrowDown' ? (sugSel + 1 >= n ? -1 : sugSel + 1) : (sugSel < 0 ? n - 1 : sugSel - 1);
    const s = sugItems[sugSel];
    if (s?.complete && typeof s.inline === 'string' && (inl || canInline)) inline(s.inline); else uninline();   // the completion shows only on its row
    renderSuggest(); $('#sug' + sugSel)?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Delete' && e.shiftKey && !matches.length && sugItems[sugSel]?.kind === 'history') {
    e.preventDefault();   // Shift+Delete: forget the highlighted history row
    forget(sugItems[sugSel]);
  } else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    const v = cmd.value, pick = matches[sel], sug = !matches.length && sugSel >= 0 ? sugItems[sugSel] : null;
    closeMenu(); closeSuggest();
    if (sug && !typedRow(sug)) return openSuggestion(sug);
    submit(v, pick);
  }
});
// Words and addresses keep their text on a refusal (a blocked address stays, so it can be fixed); commands and keys clear it.
async function submit(v, pick) {
  const text = v.trim();
  if (newAddress && !text) { dismissAddress(); return call(epoch.tabs.new()); }
  if (document.documentElement.dataset.epochAi === 'off') askMode = false;
  if (!text || text.startsWith('/') && (!fileInput(text) || pick?.c?.startsWith(norm(text))) || KEYISH.test(text) || (!newAddress && askMode && !await siteAddress(text))) {
    cmd.value = '';
    const r = run(v, pick);
    if (document.activeElement === cmd && !cmd.value) cmd.blur();   // done: the address comes back (a command that wants more text refilled it)
    return r;
  }
  return navigateFromBar(text);
}
async function navigateFromBar(input) {
  const edit = addressEdit;
  submitted = true;
  const ok = await go(input, newAddress);
  if (edit !== addressEdit) return; // the next keyboard gesture already owns the editor
  if (ok) cmd.blur(); else submitted = false;
}

// ---------- omnibox: suggestions under the bar while typing words or an address ----------
const KIND = { url: 'Open', search: 'Search', tab: 'Tab', bookmark: 'Bookmark', history: 'History', archived: 'Archived', recall: 'Recall' };   // main's kinds
let sugItems = [], sugSel = -1, sugTimer = 0, sugSeq = 0;
// inl: the inline completion shown, { typed, full }: the bar holds typed + the rest of full, that rest selected.
let inl = null, canInline = false;
const atEnd = () => cmd.selectionStart === cmd.selectionEnd && cmd.selectionEnd === cmd.value.length;
const typedText = () => (inl ? inl.typed : cmd.value);
// The row for what was typed (a search or the address itself): Enter on it does exactly what Enter on the text does.
const typedRow = s => s.kind === 'search' || (s.kind === 'url' && !s.complete);
function inline(full) {
  const typed = typedText();
  if (!typed || !full.toLowerCase().startsWith(typed.toLowerCase())) return false;
  cmd.value = typed + full.slice(typed.length);
  cmd.setSelectionRange(typed.length, cmd.value.length);
  inl = { typed, full };
  return true;
}
function uninline() {
  if (!inl) return;
  cmd.value = inl.typed; inl = null;
  cmd.setSelectionRange(cmd.value.length, cmd.value.length);
}
const bare = u => u.replace(/^https?:\/\//, '').replace(/^([^/?#]+)\/$/, '$1');   // host and path, no scheme or lone slash
const hostIn = u => { try { return new URL(u).host; } catch { return ''; } };
function sugIcon(kind) {
  const box = el('span', 'ico');
  box.append(kind === 'search' ? glyph('g-search') : el('i', 'mark ' + kind));
  return box;
}
// one combobox, two lists: the / menu and the suggestions never show together
function syncCombo() {
  cmd.setAttribute('aria-expanded', String(!menu.hidden || !suggest.hidden));
  const id = matches.length ? 'opt' + sel : sugSel >= 0 && sugItems.length ? 'sug' + sugSel : '';
  if (id) cmd.setAttribute('aria-activedescendant', id); else cmd.removeAttribute('aria-activedescendant');
}
function renderSuggest() {
  if (sugItems.length) paintRows(suggest, sugItems.map((s, i) => {
    const li = el('li'); li.id = 'sug' + i; li.dataset.i = i; li.dataset.kind = s.kind; li.dataset.motionKey = [s.kind, s.url, s.tabId, s.title].join('\n'); li.title = [s.title, s.url].filter(Boolean).join(' · ');
    li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(i === sugSel));
    const typed = typedRow(s), title = s.kind === 'url' && !s.complete ? bare(s.url) : s.title || bare(s.url);
    if (s.kind === 'recall') li.append(sugIcon(s.kind), ...window.epochAi.recallRow(s));
    else li.append(sugIcon(s.kind), el('span', 't', title), el('span', 'u', s.kind === 'search' ? hostIn(s.url) : typed ? '' : bare(s.url)));
    const tag = { tab: floating() ? 'Switch to tab' : 'Tab', bookmark: 'Bookmark', history: 'History', archived: 'Archived', recall: 'Recall' }[s.kind];
    if (tag) li.append(el('span', 'sw', tag));
    return li;
  }));
  suggest.hidden = !sugItems.length;
  if (suggest.hidden) clearAfterExit(suggest);
  syncCombo();
  syncOverlay();
}
function closeSuggest() {
  clearTimeout(sugTimer); sugSeq++; inl = null;
  if (!sugItems.length && suggest.hidden) return;
  sugItems = []; sugSel = -1; renderSuggest();
}
// Match against the live, local strip. A history completion for the same
// address must never remove the option to switch to an existing tab.
function showDestinations(text, items = []) {
  const words = norm(text).split(' ');
  const open = tabs.filter(t => !t.homeItem && t.id !== activeId && words.every(word => norm(t.title + ' ' + t.url).includes(word)))
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt).slice(0, text ? 5 : 6)
    .map(t => ({ kind: 'tab', tabId: t.id, title: t.title || (t.isHome ? 'Home' : t.url), url: t.url || '' }));
  const direct = items.find(typedRow);
  const other = items.filter(s => s.kind !== 'tab' && s !== direct && !open.some(t => t.url === s.url));
  const selected = sugItems[sugSel];
  sugItems = [...(direct ? [direct] : []), ...open, ...other].slice(0, 8);
  sugSel = selected?.kind === 'tab' ? sugItems.findIndex(s => s.tabId === selected.tabId) : direct ? 0 : -1;
  renderSuggest();
}
function updateSuggest() {
  clearTimeout(sugTimer);
  if (suggest.hidden) suggest.replaceChildren();   // a closed list's rows wait out its exit; new typing never reuses them
  const text = typedText().trim(), seq = ++sugSeq;
  // commands have the / menu; Ask words are a question, not a place (an address typed in Ask still gets its list).
  // An empty bar in Search shows the quick picks.
  if ((!newAddress && askMode && !typedAddress(text) && !bangInput(text)) || text.startsWith('/') || (text.length > 2048 || (text.length > 200 && !window.epochWave2?.siteSearch(text))) || KEYISH.test(text) || document.activeElement !== cmd) {
    return closeSuggest();
  }
  if (newAddress) showDestinations(text);
  sugTimer = setTimeout(async () => {
    const [r, recalled] = await Promise.all([call(epoch.omni.suggest(text)), newAddress ? {} : call(epoch.recall.suggest(text))]);   // 70: Recall rows join the list
    // the text changed, the field was left, or a command or address was set without typing meanwhile
    if (seq !== sugSeq || document.activeElement !== cmd || typedText().trim() !== text) return;
    if (!newAddress && askMode && !typedAddress(text) && !r.siteSearch) return closeSuggest();
    let items = r.ok && Array.isArray(r.items)
      ? r.items.filter(s => s && typeof s.title === 'string' && typeof s.url === 'string' && Object.hasOwn(KIND, s.kind)).slice(0, 8) : [];
    if (newAddress) return showDestinations(text, items);
    const extra = recalled.ok && Array.isArray(recalled.items) ? recalled.items.filter(s => s?.kind === 'recall' && typeof s.title === 'string' && typeof s.url === 'string').slice(0, 2) : [];
    if (extra.length) items = [...items.slice(0, 8 - extra.length), ...extra];
    const c = items[0]?.complete === true && typeof items[0].inline === 'string' ? items[0] : null;
    if (c && (inl || (canInline && atEnd())) && inline(c.inline)) sugSel = 0;   // a visited site or page the text starts: shown in the bar, Enter opens it
    else {
      uninline(); sugSel = -1;
      if (c && items[1] && typedRow(items[1])) items = [items[1], c, ...items.slice(2)];   // no completion: what was typed comes first
    }
    sugItems = items;
    renderSuggest();
  }, 80);
}
async function openSuggestion(s) {
  if (s.kind === 'archived') { closeSuggest(); cmd.blur(); return call(epoch.archived.reopen(s.archiveId)); }
  if (s.kind === 'recall') { closeSuggest(); cmd.blur(); restoreBar(true); return call(s.offer ? epoch.recall.settings() : epoch.recall.pick(s.recall?.kind, s.recall?.id)); }
  if (s.kind === 'tab' && Number.isInteger(s.tabId)) {
    if (newAddress && !tabs.some(t => t.id === s.tabId)) return updateSuggest();
    cmd.blur();
    return call(epoch.tabs.activate(s.tabId));
  }
  cmd.value = s.url;
  return navigateFromBar(s.url);
}
// Wait for durable removal. Do not edit a new list if the query changed.
async function forget(s) {
  const r = await call(epoch.history.delete(s.url));
  if (!r.ok) { echo(errText(r)); if (r.error !== 'partial') return; }
  const i = sugItems.indexOf(s);
  if (i < 0) return;
  sugItems = sugItems.filter(x => x !== s);
  sugSel = Math.min(i, sugItems.length - 1);
  renderSuggest();
}
suggest.addEventListener('mousedown', e => e.preventDefault());   // keep focus in the bar
suggest.addEventListener('click', e => {
  const li = e.target.closest('li'); if (!li) return;
  const s = sugItems[+li.dataset.i];
  if (s && typedRow(s)) uninline();   // the typed row: exactly what Enter on the typed text does
  const typed = cmd.value;
  closeSuggest();
  if (s) return typedRow(s) ? submit(typed) : openSuggestion(s);
});

// ---------- the tab pass (27.10): tab commands go through tabs:act on this window's active tab ----------
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
// done(r): the echo after a success. The result goes back to the caller (the commands skill shows it to the agent).
const tabAct = (op, done) => async text => {
  const t = typeof text === 'string' ? text.trim() : '', r = await call(epoch.tabs.act(op, { id: activeId || undefined, text: t || undefined }));
  echo(r.ok ? done(r) : r.message || errText(r), r.ok ? 2200 : 4000);   // tab-actions names the reason ("this is the only tab in this window")
  return r;
};
// ---------- tab search: inventory from this profile's windows, filter text stays here ----------
let tsArchived = false, tsAudio = false;
const tsOpenBtn = $('#openTabs'), tsArchiveBtn = $('#archivedTabs'), tsAudioBtn = $('#audioTabs'), tsCount = $('#tabMatchCount');
function tabFilter(button) {
  const archived = button === tsArchiveBtn, reload = archived !== tsArchived;
  tsArchived = archived; tsAudio = button === tsAudioBtn;
  for (const b of [tsOpenBtn, tsAudioBtn, tsArchiveBtn]) b.setAttribute('aria-pressed', String(b === button));
  tabQuery.placeholder = tsArchived ? 'Search archived tabs' : tsAudio ? 'Search audio tabs' : 'Search tabs';
  tabQuery.setAttribute('aria-label', tabQuery.placeholder);
  tabQuery.setAttribute('aria-haspopup', tsAudio ? 'grid' : 'listbox');
  tabResults.setAttribute('role', tsAudio ? 'grid' : 'listbox');
  tabResults.setAttribute('aria-label', tsArchived ? 'Archived tabs' : tsAudio ? 'Playing, paused or muted tabs' : 'Open tabs');
  $('#tabAudioNote').hidden = true;
  if (reload) { tsRows = null; if (tsArchived) call(epoch.tabs.search(false)); }
  tsSelId = 0; tabResults.scrollTop = 0; tabQuery.focus(); renderTabSearch();
  if (reload) loadTabSearch();
}
for (const b of [tsOpenBtn, tsAudioBtn, tsArchiveBtn]) b.onclick = () => tabFilter(b);
let tsRows = null, tsSelId = 0, tsTimer = 0, tsSeq = 0, tsNote = '';   // tsRows null: not read yet
const noScheme = u => u.replace(/^[a-z][a-z0-9+.-]*:(?:\/\/)?/i, '');
// every word, lower case, in the title, the address without its scheme, or the group's name
const tsHits = () => {
  const words = norm(tabQuery.value).split(' ').filter(Boolean);
  return (tsRows || []).filter(r => (!tsAudio || r.audio || r.audible || r.muted) && words.every(w => r.hay.includes(w)));
};
const busyAudio = new Set();
async function tabAudioAction(row, op, button) {
  const {id, audio:{key}} = row;
  if (busyAudio.has(key) || !tsAudio || tabSearch.hidden) return;
  busyAudio.add(key);
  button.setAttribute('aria-disabled','true');
  const note = $('#tabAudioNote');
  note.hidden = true;
  const result = await call(epoch.tabs.audioResult(id,key,op));
  busyAudio.delete(key);
  button.removeAttribute('aria-disabled');
  if (!tsAudio || tabSearch.hidden || !tsRows?.some(r=>r.id===id && r.audio?.key===key)) return;
  if (!result.ok) { note.textContent = refusal(result); note.hidden = false; }
  if (result.ok && op==='visualize') closeTabSearch();
  else loadTabSearch();
}
function audioRow(li, r, ico, copy) {
  li.classList.add('tab-audio');
  li.setAttribute('role','row');
  const cell = el('div','audio-track'), go = el('button','audio-go'), audio = r.audio;
  cell.setAttribute('role','gridcell'); go.type='button'; go.dataset.slot='open';
  const host = r.where.split(/[/?#]/)[0].split('@').pop();
  const location = [r.windowLabel,r.spaceLabel,host].filter(Boolean).join(' · ');
  const state = audio?.playback === 'paused' ? 'Paused' : audio?.playback === 'playing' || r.audible ? 'Playing' : '';
  const flags = [audio?.visualizing && 'Visualizing',state,r.muted && 'Muted'].filter(Boolean).join(' · ');
  const meta = el('span','u', [flags,location].filter(Boolean).join(' · '));
  meta.title = meta.textContent;
  go.title = 'Go to tab · ' + r.title;
  go.setAttribute('aria-label', [go.title,meta.textContent].filter(Boolean).join(' · '));
  copy.append(meta); go.append(ico,copy); cell.append(go); li.append(cell);
  if (!audio) return li;
  const control = (slot,op,icon,label) => {
    const wrap = el('span','audio-cell'), b = el('button','audio-control');
    wrap.setAttribute('role','gridcell'); b.type='button'; b.dataset.slot=slot;
    b.title=label; b.setAttribute('aria-label',label + ' · ' + r.title);
    b.append(glyph(icon));
    if (slot==='visualize') b.append(el('span','',label));
    b.onclick = e => { e.stopPropagation(); tabAudioAction(r,op,b); };
    wrap.append(b); li.append(wrap);
  };
  // Keep the playback and mute buttons in place when Visualize disappears on pause.
  if (audio.playback==='playing') control('visualize','visualize','g-wave','Visualize');
  if (audio.playback==='playing') control('playback','pause','g-pause','Pause');
  else if (audio.playback==='paused') control('playback','play','g-play','Play');
  control('sound',r.muted?'unmute':'mute',r.muted?'g-muted':'g-sound',r.muted?'Unmute':'Mute');
  return li;
}
function tsRow(r, on) {
  const li = el('li'); li.id = 'ts' + r.id; li.dataset.id = r.id;
  li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(on));
  if (r.active) li.setAttribute('aria-current', 'true');
  const ico = el('span', 'ico');
  if (r.favicon) { const img = el('img'); img.alt = ''; img.draggable = false; img.src = r.favicon; img.onerror = () => img.replaceWith(el('i', 'led')); ico.append(img); }
  else ico.append(el('i', 'led'));
  const copy = el('span', 'tab-match'), title = el('span', 't', r.title);
  title.dir = 'auto'; title.title = r.title;
  copy.append(title);
  if (tsAudio) return audioRow(li,r,ico,copy);
  if (r.where && r.title.toLowerCase() !== r.where.toLowerCase()) copy.append(el('span', 'u', r.where));
  li.append(ico, copy);
  if (r.group) { const g = paintGroup(el('span', 'g'), r.group.color); g.append(el('i'), r.group.name); li.append(g); }
  if (r.spaceLabel || r.windowLabel) {
    const place = el('span', 'tab-place');
    if (r.windowLabel) place.append(el('span', 'win', r.windowLabel));
    if (r.spaceLabel) place.append(el('span', 'sp', r.spaceLabel));
    place.title = [r.windowLabel,r.spaceLabel].filter(Boolean).join(' · ');
    li.append(place);
  }
  if (r.pinned) li.append(el('span', 'mk', 'Pinned'));
  if (r.muted || r.audible) {
    const m = el('span', 'mk'); m.title = r.muted ? 'Muted' : 'Playing sound';
    m.setAttribute('role','img'); m.setAttribute('aria-label', m.title);
    m.append(glyph(r.muted ? 'g-muted' : 'g-sound')); li.append(m);
  }
  return li;
}
function selectTabRow(li, on) {
  if (!li) return;
  li.setAttribute('aria-selected', String(on));
  if (tsAudio) for (const b of li.querySelectorAll('button')) b.tabIndex = on ? 0 : -1;
}
function renderTabSearch() {
  if (tabSearch.hidden) return;
  const hits = tsHits();
  let i = hits.findIndex(r => r.id === tsSelId);
  const chooseActive = i < 0 && !tabQuery.value.trim();
  if (chooseActive) i = hits.findIndex(r => r.active);
  if (i < 0) i = 0;
  tsSelId = hits[i]?.id || 0;
  const empty = tabQuery.value.trim() ? 'No matching tabs' : tsArchived ? 'No archived tabs' : tsAudio ? 'No audio tabs' : 'No matching tabs';
  tsCount.textContent = tsRows ? String(hits.length) : '';
  const focus = tsAudio && tabResults.contains(document.activeElement) ? document.activeElement : null;
  const row = focus?.closest('li')?.id, slot = focus?.dataset.slot;
  const items = hits.map((r, k) => {
    const li = tsRow(r, k === i);
    if (tsAudio) selectTabRow(li, k === i);
    return li;
  });
  if (!hits.length && tsRows) {
    const none = el('li', 'empty', tsNote || empty);
    if (tsAudio) { none.setAttribute('role','row'); none.replaceChildren(el('span','',none.textContent)); none.firstChild.setAttribute('role','gridcell'); }
    items.push(none);
  }
  tabResults.replaceChildren(...items);
  if (slot) {
    const item = document.getElementById(row);
    (item?.querySelector('[data-slot="'+slot+'"]') || item?.querySelector('.audio-go') || tabQuery).focus({preventScroll:true});
  }
  if (tsSelId) {
    tabQuery.setAttribute('aria-activedescendant', 'ts' + tsSelId);
    if (chooseActive) document.getElementById('ts' + tsSelId)?.scrollIntoView({ block: 'nearest' });
  } else tabQuery.removeAttribute('aria-activedescendant');
}
async function loadTabSearch() {
  clearTimeout(tsTimer);
  tsTimer = 0;
  const seq = ++tsSeq, r = await call(tsArchived ? epoch.archived.list('') : epoch.tabs.search(true));
  if (seq !== tsSeq || tabSearch.hidden) return;
  tsNote = r.ok ? '' : errText(r);
  tsRows = (r.ok && Array.isArray(tsArchived ? r.items : r.tabs) ? (tsArchived ? r.items : r.tabs) : []).filter(t => (tsArchived ? typeof t?.id === 'string' : Number.isInteger(t?.id)) && typeof t.url === 'string').map(t => {
    const title = typeof t.title === 'string' && t.title ? t.title : t.url || 'New tab', url = noScheme(t.url);
    const group = t.group && typeof t.group === 'object' ? { name: typeof t.group.name === 'string' ? t.group.name.slice(0, 40) : '', color: t.group.color } : null;
    const current = typeof t.current === 'boolean' ? t.current : t.space === space;
    const windowLabel = !tsArchived && t.otherWindow ? 'Window ' + t.otherWindow : '';
    return { id: t.id, title, windowLabel, where: url.replace(/^([^/?#]+)\/$/, '$1'), group, active: t.active === true, pinned: t.pinned === true,
      audible: t.audible === true, muted: t.muted === true, audio: t.audio, favicon: favOk(t.favicon) ? t.favicon : '',
      spaceLabel: current ? '' : String(t.spaceLabel || t.space || '').slice(0, 64), hay: [title, url, group?.name || '', windowLabel].join('\n').toLowerCase() };
  });
  if (!tsArchived) tsAudioBtn.hidden = !tsAudio && !tsRows.some(r => r.audio || r.muted || r.audible);
  renderTabSearch();
}
function tabSearchChanged() {
  if (!tabSearch.hidden && !tsArchived && !tsTimer) tsTimer = setTimeout(loadTabSearch, 120);
}
epoch.on('tabs:search-changed', tabSearchChanged);
function placeTabSearch() {   // under the bar at its button, kept inside the window
  const w = tabSearch.offsetWidth, b = tabSearchBtn.getBoundingClientRect();
  tabSearch.style.left = sideTabs() ? '' : (b.width ? Math.max(12, Math.min(b.left, innerWidth - w - 12)) : 12) + 'px';
}
// /tabs [text], the button and ui:focus {target:'tabs'}; the rail has no room below it, so it asks the bar
function openTabSearch(text = '') {
  if (isRail) { call(epoch.ui.focus('tabs', text || undefined)); return { ok: true }; }
  if (!panel.hidden && !agentBusy && !pending) closePanel();   // a running agent keeps its panel
  closeMenu(); closeSuggest(); closeList(); closeShield(); closeProfileMenu(); closeStartPanel(); closeTakeOverMenu();
  const was = !tabSearch.hidden;
  if (!was) { tsArchived = tsAudio = false; tsRows = null; tsAudioBtn.hidden = true; }
  tabSearch.hidden = false; tabSearchBtn.setAttribute('aria-expanded', 'true');
  if (!was) tabFilter(tsOpenBtn);
  placeTabSearch();
  if (!was || text) { tabQuery.value = String(text || '').slice(0, 200); tsSelId = 0; }
  tabQuery.focus(); tabQuery.setSelectionRange(tabQuery.value.length, tabQuery.value.length);
  syncOverlay(); renderTabSearch(); loadTabSearch();
  return { ok: true };
}
function closeTabSearch() {
  if (tabSearch.hidden) return;
  const had = tabSearch.contains(document.activeElement);
  tabSearch.hidden = true; tabSearchBtn.setAttribute('aria-expanded', 'false');
  clearTimeout(tsTimer); tsTimer = 0; tsSeq++; tsRows = null; clearAfterExit(tabResults, tabSearch);
  call(epoch.tabs.search(false));
  if (had) document.activeElement.blur();
  syncOverlay();
}
async function pickTab(id) {   // main switches space and opens a collapsed group first
  const result = tsHits().find(r => r.id === id);
  if (!result) return;
  const pending = tsArchived ? epoch.archived.reopen(String(id)) : result.windowLabel ? epoch.tabs.focusResult(id) : epoch.tabs.activate(id);
  closeTabSearch();
  const r = await call(pending);
  if (!r.ok) echo(errText(r));
}
tabQuery.addEventListener('input', () => { $('#tabAudioNote').hidden = true; tsSelId = 0; tabResults.scrollTop = 0; renderTabSearch(); });
tabQuery.addEventListener('keydown', e => {
  if (e.isComposing) return;
  const hits = tsHits(), i = Math.max(0, hits.findIndex(r => r.id === tsSelId));
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length) {
    e.preventDefault();
    selectTabRow(document.getElementById('ts' + tsSelId), false);
    tsSelId = hits[(i + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length].id;
    const selected = document.getElementById('ts' + tsSelId);
    selectTabRow(selected, true);
    tabQuery.setAttribute('aria-activedescendant', 'ts' + tsSelId);
    selected?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (hits[i]) pickTab(hits[i].id); }
});
// Tabbing out of the field, filters or player closes the list. Losing window focus keeps it.
tabSearch.addEventListener('focusout', () => setTimeout(() => { if (document.hasFocus() && !tabSearch.contains(document.activeElement)) closeTabSearch(); }, 0));
tabResults.addEventListener('mousedown', e => e.preventDefault());   // keep focus in the field
tabResults.addEventListener('click', e => { const li = e.target.closest('li[data-id]'); if (li) pickTab(tsArchived ? li.dataset.id : +li.dataset.id); });
tabResults.addEventListener('focusin', e => {
  const li = e.target.closest('.tab-audio');
  if (!li) return;
  selectTabRow(document.getElementById('ts' + tsSelId), false);
  tsSelId = Number(li.dataset.id);
  selectTabRow(li, true);
  tabQuery.setAttribute('aria-activedescendant',li.id);
});
tabResults.addEventListener('keydown', e => {
  if (!tsAudio || e.isComposing || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return;
  const li = e.target.closest('.tab-audio');
  if (!li) return;
  e.preventDefault();
  if (e.key==='ArrowLeft' || e.key==='ArrowRight') {
    const buttons = Array.from(li.querySelectorAll('button')), index = buttons.indexOf(e.target);
    buttons[index + (e.key==='ArrowLeft' ? -1 : 1)]?.focus();
    return;
  }
  const next = e.key==='ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
  (next?.querySelector('[data-slot="'+e.target.dataset.slot+'"]') || next?.querySelector('button') || tabQuery).focus();
});
tabSearchBtn.addEventListener('mousedown', e => e.preventDefault());   // a second click closes the list (the field keeps focus)
tabSearchBtn.onclick = () => (isRail ? call(epoch.ui.focus('tabs')) : tabSearch.hidden ? openTabSearch('') : closeTabSearch());
addEventListener('resize', () => { if (!tabSearch.hidden) placeTabSearch(); });

// ---------- row 2: commands ----------
const commandHandlers = {
  '/captions': () => window.epochListenStart('captions'),
  '/new doc': () => window.epoch.docs.new(),
  '/meeting notes': () => window.epochListenStart('sheet'),
  '/notes': () => window.epoch.docs.workspace(),
  '/draw': () => window.epoch.docs.draw(),
  '/boards': () => window.epoch.docs.boards(),
  '/meetings': () => window.epochListen.openNotes(),
  '/screenshot ask': () => epoch.image.screenshot(),
  '/screenshot page': () => epoch.image.page(),
  '/eyedropper': async () => { // §200: any pixel on screen, copied as hex
    if (typeof window.EyeDropper !== 'function') return echo('The eyedropper is not available');
    try { const { sRGBHex } = await new window.EyeDropper().open(); await navigator.clipboard.writeText(sRGBHex); echo(sRGBHex + ' · copied', 4000); } catch {}
  },
  '/ruler': async () => { const r = await call(epoch.tile.start('ruler')); if (r && !r.ok) echo(r.message || errText(r)); return r; }, // §200
  '/collect': () => call(epoch.tabs.collect()).then(r => { if (!r.ok) echo(r.message || errText(r)); }), // §201
  '/present': () => call(epoch.presentation.set(!presenting)),
  '/tile': async () => { const r = await call(epoch.tile.start()); if (r && !r.ok) echo(r.message || errText(r)); return r; },
  '/sketch': async () => { const r = await call(epoch.sketch.start()); if (r && !r.ok && r.error !== 'cancelled') echo(errText(r)); return r; },
  '/art': opener(() => epoch.image.art()),
  '/describe images': () => epoch.image.describe(),
  '/capture':opener(()=>epoch.capture.page()),
  '/reading save': () => window.epochWave2.save(),
  '/reading list': opener(() => epoch.readingList.open()),
  '/tasks': opener(() => epoch.taskManager.open()),
  '/recall': text => opener(() => epoch.recall.open(text))(),
  '/summarise video': () => window.epochAi.video(),
  '/shortcuts': () => window.epochWave2.cheat(),
  '/feedback': () => window.epochFeedback?.open(),
  '/tour': () => epoch.welcome.tour(),
  ...Object.fromEntries(['/copy link', '/previous tab', '/next tab', '/rewrite', '/location','/back','/forward','/find','/bookmark','/reopen','/zoom in','/zoom out','/zoom reset','/fullscreen','/devtools'].map(id => [id, () => epoch.shortcuts.run(id)])),
  '/start': openStartPanel,
  '/space delete': name => deleteSpace(name || space),
  '/new': newTab,
  '/listen': () => call(epoch.readingListen()).then(r => { if (!r.ok) echo(r.message || errText(r)); }),
  '/outline': () => call(epoch.page.outline()).then(r => { if (!r.ok) echo(r.message || errText(r)); }),
  '/temporary': () => call(epoch.tabs.temporary()).then(r => { if (r.ok && Number.isInteger(r.id)) { activeId = r.id; restoreBar(); } focusAddress(); }),
  '/close': () => activeId && call(epoch.tabs.close(activeId)),
  '/reload': () => call(epoch.nav.reload()),
  '/home': () => call(epoch.dashboards.home()),
  '/undo dashboard': () => call(epoch.dashboards.undo()),
  '/files': () => epoch.lab.open(),
  '/tldr': () => agent('tldr', ''),
  '/history': showHistory,
  '/downloads': showDownloads,
  '/space': spaceCmd,
  '/block': toggleBlock,
  '/model': modelCmd,
  '/key': enterKeyMode,
  '/key clear': clearKey,
  '/chat': opener(() => epoch.chat.open()),
  '/resume': opener(() => epoch.resume.open()),
  '/ghosts': opener(() => epoch.ghosts.open()),
  '/pause': () => pauseTasks('pause'),
  '/see': () => pauseTasks('see'),
  '/usage': showUsage,
  '/teach': () => window.epochRoutines.teach(),
  '/run': name => window.epochRoutines.run(name),
  '/reader': () => window.epochReading.reader(),
  '/translate': text => window.epochReading.translate(text),
  '/send to phone': () => window.epochApps.sendPhone(),
  '/sidebar': opener(() => epoch.sidebar.toggle()),
  '/bookmarks': showBookmarks,
  '/import': opener(() => epoch.import.open()),
  '/settings': openSettings,
  '/schedules': () => epoch.schedules.open(),
  '/extensions': () => epoch.settings.open('extensions'),
  // pass D1 (25.2)
  '/pip': pipToggle,
  '/split': splitCmd,
  '/print': () => printPage(false),
  '/pdf': () => printPage(true),
  '/open file': opener(() => epoch.files.pick()),
  '/incognito': opener(() => epoch.incognito.open()),
  '/new window': opener(() => epoch.windows.new()),
  // the tab pass (27.10)
  '/tabs': text => openTabSearch(text),
  '/pin': tabAct('pin', () => '✓ Pinned'),
  '/unpin': tabAct('unpin', () => '✓ Unpinned'),
  '/mute': tabAct('mute', () => '✓ Muted'),
  '/unmute': tabAct('unmute', () => '✓ Unmuted'),
  '/duplicate': tabAct('duplicate', () => '✓ Duplicated'),
  '/group': tabAct('group', r => '✓ Grouped ' + plural(Number(r.count) || 0, 'tab')),
  '/ungroup': tabAct('ungroup', () => '✓ Ungrouped'),
  '/close others': tabAct('close-others', r => '✓ Closed ' + plural(Number(r.closed) || 0, 'tab')),
  '/close right': tabAct('close-right', r => '✓ Closed ' + plural(Number(r.closed) || 0, 'tab')),
  '/move window': tabAct('move-window', () => '✓ Moved to a new window'),
  '/talk': () => window.epochVoicePill?.toggle(),
  '/handsfree': () => call(epoch.voice.handsFree()),
  '/read aloud': () => epoch.readAloud.start(),
  '/restyle': async text => { const r = await call(epoch.chat.ask('/restyle' + (text ? ' ' + text : ''))); if (!r.ok) echo(r.error === 'refused' && r.message || errText(r)); return r; }
};
let feedbackAvailable = false;
epoch.feedback.status().then(r => { feedbackAvailable = r.ok && r.configured; });
const BROWSER = EpochCommands.filter(row => windows ? !['/lab', '/files'].includes(row.c) : !row.win).map(command => ({
  ...command, run: command.visualizer ? () => epoch.visualize(command.c) : commandHandlers[command.c]
}));

const WITH_ARGS = /^\/(space|history|model|bookmarks|split|tabs|group|ungroup|translate|run|settings|recall|restyle)\s+(\S[\s\S]*)$/i;
// "/mode" was the bar's switch: now one line that opens Settings › AI, where Free and Paid live
const MODE_HINT = { c: '/mode', d: 'Free or Paid is set in Settings › AI', hint: true };
const isModeCmd = q => /^\/mode(?:\s|$)/i.test(q);
function modeHint() { echo(MODE_HINT.d, 4000); return openSettings('ai'); }
// Command sources (17.8): every command has one. Epoch's own (no source, or 'epoch') always show; any other source's
// commands show and run from the bar only while its Show in bar is on for this profile (sources:list / sources:update).
const srcs = new Map();   // source id -> { on, hint }
const shownCmd = x => !x.source || x.source === 'epoch' || srcs.get(x.source)?.on === true;
const hintOf = x => srcs.get(x.source)?.hint || SP_HINT;
const hiddenFor = q => (q.length > 1 ? homeCmds.find(x => !shownCmd(x) && x.c.startsWith(q)) : null);   // typed in full or in part
function setSources(list) {
  if (!Array.isArray(list)) return;
  srcs.clear();
  for (const x of list) if (typeof x?.id === 'string') srcs.set(x.id, { on: x.showInBar === true, hint: typeof x.hint === 'string' ? x.hint.slice(0, 200) : '' });
  if (!menu.hidden || document.activeElement === cmd) renderMenu();
  renderStart();
}
// The start page is the first source: its dashboards stay Epoch's (= start-page.CORE_COMMANDS), the rest are 'start-page'.
const CORE_HOME = ['/work', '/personal', '/studio', '/home'];
// Presentation only. Main still applies the current profile's policy to every invocation.
const noPrivateCommand = new Set(['/import','/extensions','/resume','/recall','/key','/key clear','/lab','/files','/reading list','/reading save','/listen','/bookmark','/sidebar','/send to phone','/collect','/tile','/capture','/teach','/run','/schedules','/space delete','/space rename','/space new','/look','/art','/describe images','/handsfree']);
let voiceRealtime = false;
epoch.voice.state().then(r => { if (r?.ok) voiceRealtime = !!r.realtime; }).catch(() => {});
epoch.on('voice:caps', d => { voiceRealtime = !!d?.realtime; });
window.epochVoiceAvailable = () => !incog.on && voiceRealtime && document.documentElement.dataset.epochAi !== 'off';
function commandVisible(row) {
  if (row.feedback && !feedbackAvailable) return false;
  if (incog.on && (noPrivateCommand.has(row.c) || row.source && row.source !== 'epoch')) return false;
  if (row.c === '/handsfree' && !voiceRealtime) return false;
  const ai = document.documentElement.dataset.epochAi !== 'off' && (!incog.on || incog.ai);
  return ai || !(row.ai || row.category === 'AI' || EpochCommands.some(c => c.ai && (row.c === c.c || row.c.startsWith(c.c + ' '))));
}
function setHomeCmds(state) {
  if (!Array.isArray(state?.commands)) return;
  homeCmds = state.commands.filter(x => typeof x?.c === 'string').map(x => {
    const c = norm(x.c);
    // the page's tweak panel is hidden in embed mode, so /tweak is never listed and opens the start page panel instead
    if (c === '/tweak') return { c, d: 'Speed, depth, dot size and accent', source: 'start-page', unlisted: true, run: () => openStartPanel() };
    return { c, d: String(x.d || ''), home: true, source: CORE_HOME.includes(c) ? 'epoch' : 'start-page' };
  });
}
function loadHomeCmds() {
  if (homeCmds.length || homeLoading) return;
  homeLoading = call(epoch.home.state()).then(r => {
    homeLoading = null;
    if (r.ok) { setHomeCmds(r.state); if (document.activeElement === cmd) renderMenu(); }
  });
}
// Home commands are listed only on the home tab, where its own /home (leave a dashboard) replaces ours.
function commands() {
  const home = active()?.isHome ? homeCmds.filter(x => shownCmd(x) && !x.unlisted && !CORE_HOME.includes(x.c)) : [];
  return [...(windows ? [] : [{ c: '/send to phone', d: 'Send to phone', run: commandHandlers['/send to phone'] }]), ...routineCmds, ...dashboardCmds, ...home, ...pluginCmds.filter(shownCmd), ...BROWSER.filter(b => !home.some(h => h.c === b.c))].filter(commandVisible);
}

new MutationObserver(() => { closeCommands(); if (document.documentElement.dataset.epochAi === 'off') { setAskMode(false, false); closeMenu(); closeSuggest(); } else loadMode(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-epoch-ai'] });
let matches = [], sel = 0;
function renderMenu() {
  const q = norm(cmd.value);
  if (q.startsWith('/') && active()?.isHome) loadHomeCmds();
  matches = q.startsWith('/') && document.activeElement === cmd ? (isModeCmd(q) ? [MODE_HINT] : commands().filter(x => x.c.startsWith(q))) : [];
  if (q === '/') matches = window.EpochCommandMenu.first(matches);
  const hidden = !matches.length && q.startsWith('/') && document.activeElement === cmd ? hiddenFor(q) : null;
  sel = Math.min(sel, Math.max(0, matches.length - 1));
  if (matches.length || hidden) paintRows(menu, [...matches.map((x, i) => {
    const li = el('li'); li.id = 'opt' + i; li.dataset.i = i; li.dataset.motionKey = [x.c, x.source, !!x.home].join('\n'); li.title = x.c + ' · ' + x.d;
    li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(i === sel));
    if (i && !!x.home !== !!matches[i - 1].home) li.classList.add('sep');
    if (x.hint) { li.classList.add('hint'); li.append(el('span', 'd', x.d)); return li; }   // Enter or a click opens where it points
    const c = el('span', 'c', x.c);
    if (x.arg) c.append(el('span', 'arg', ' <' + x.arg + '>'));
    else if (x.opt) c.append(el('span', 'arg', ' [' + x.opt + ']'));
    li.append(c, el('span', 'd', x.d));
    return li;
  }), ...(hidden ? [Object.assign(el('li', 'note', hintOf(hidden)), { role: 'option', ariaDisabled: 'true' })] : [])]);
  menu.hidden = !matches.length && !hidden;
  if (menu.hidden) clearAfterExit(menu);
  syncCombo();
  syncOverlay();
}
function closeMenu() {
  matches = []; menu.hidden = true; clearAfterExit(menu);
  syncCombo();
  syncOverlay();
}
function focusCmd(text) {
  if (newAddress) setDestination(false);
  // The visualizer's lyrics offer never holds the bar: reaching for the bar answers it "Not now" (§277).
  const offer = shownPrompt?.kind === 'visualizer' ? shownPrompt : null;
  if (offer) { replyPrompt(offer, offer.safe); dropPrompt(offer.id); }
  leaveKeyMode(); leaveFind();
  focusEditor();
  if (typeof text === 'string') { cmd.value = text; cmd.setSelectionRange(text.length, text.length); }
  sel = 0; renderMenu();
}

// pick = the highlighted menu item when Enter was pressed, used for a partial command.
// Returns the agent's Result for /ask, /do and /tldr (e2e awaits it), else whatever the command returns.
async function run(raw, pick) {
  if (globalThis.window?.epochWelcome?.active() || globalThis.window?.epochFeedback?.active()) return { ok: false, error: 'busy' };
  const text = String(raw).trim(), q = norm(text);
  if (!text) return;
  if (document.documentElement.dataset.epochAi === 'off' && (!text.startsWith('/') || EpochCommands.some(row => row.ai && (q === row.c || q.startsWith(row.c + ' '))))) return go(text);
  // "/key <anything>": the argument may be the key itself, so it is dropped unread and the hidden field opens.
  if (/^\/key\s/i.test(text) && q !== '/key clear') { enterKeyMode(); return echo('Paste the key into the hidden field'); }
  if (KEYISH.test(text)) return echo(ERR['key-in-text'], 4000);
  const recent = [...commandRows, ...commands()].filter(row => q === row.c || q.startsWith(row.c + ' ')).sort((a, b) => b.c.length - a.c.length)[0];
  if (recent) rememberCommand(recent);
  if (menuCommand) {
    const selected = menuCommand; menuCommand = null;
    if (q === norm(selected.c) || q.startsWith(norm(selected.c) + ' ')) {
      if (selected.arg && q === norm(selected.c)) { menuCommand = selected; return focusCmd(selected.c + ' '); }
      const r = await call(epoch.sources.run(selected.source, text)); if (!r.ok) echo(errText(r)); return r;
    }
  }
  if (isModeCmd(text)) return modeHint();
  const widgetCommand = /^\/(watch|widget|dash)(?:\s+([\s\S]*))?$/i.exec(text);
  if (widgetCommand) {
    const kind=widgetCommand[1].toLowerCase(), arg=(widgetCommand[2]||'').trim();
    if(kind!=='watch'&&!arg)return focusCmd('/'+kind+' ');
    if(kind==='dash'&&arg.toLowerCase()==='new')return focusCmd('/dash new ');
    const r=await call(kind==='watch'?epoch.widgets.pick(arg):kind==='widget'?epoch.widgets.generate(arg):/^new\s+/i.test(arg)?epoch.dashboards.create(arg.replace(/^new\s+/i,'')):epoch.dashboards.generate(arg));
    echo(r.ok?(kind==='watch'?'Click a value on the page · Esc cancels':'✓ dashboard ready'):r.message||r.error,4000);return r;
  }
  const dash=dashboardCmds.find(c=>c.c===q);if(dash)return call(epoch.dashboards.open(q.slice(1)));
  if (/^\/look\s+\S/i.test(text)) { const r = await call(epoch.looks.change(text.replace(/^\/look\s+/i, ''))); echo(r.ok ? '✓ look updated · undo in Settings › Plugins' : r.message || r.error, 4000); return r; }
  const pluginCommand = pluginCmds.find(c => c.c === q);
  if (pluginCommand) { const r = await call(epoch.plugins.command(pluginCommand.id, pluginCommand.c)); echo(r.ok ? '✓ ' + q : r.message || r.error); return r; }
  const sp = /^\/ask space(?:\s+([\s\S]*))?$/i.exec(text);   // 70: before /ask, which reads only this page
  if (sp) return sp[1]?.trim() ? window.epochAi.askSpace(sp[1].trim()) : focusCmd('/ask space ');
  const rh = /^\/rehearse(?:\s+([\s\S]*))?$/i.exec(text); // §206
  if (rh) return rh[1]?.trim() ? rehearse(rh[1].trim()) : focusCmd('/rehearse ');
  const m = /^\/(ask|do|lab)\s+(\S[\s\S]*)$/i.exec(text);
  if (m) return agent(m[1].toLowerCase(), m[2].trim());
  const a = WITH_ARGS.exec(text), partial = pick && pick.c !== q && pick.c.startsWith(q);   // "/space n" + Enter on "/space new"
  if (a && !partial) return BROWSER.find(b => b.c === '/' + a[1].toLowerCase()).run(a[2].trim());
  const hit = commands().find(x => x.c === q) || homeCmds.find(x => x.c === q && shownCmd(x)) || (q.startsWith('/') ? pick : null);
  if (!hit) {
    // Search keeps plain text as web navigation; Ask sends words to the streamed chat panel.
    if (!q.startsWith('/')) {
      if(!askMode||await siteAddress(text))return go(text);
      const r=await call(epoch.chat.ask(text));
      if(!r.ok)echo(errText(r),4000);
      return r;
    }
    const hidden = hiddenFor(q);
    if (hidden) return echo(hintOf(hidden), 4000);
    // no start page loaded yet (none open in this space): main reads one and runs the command, or says it is hidden
    if (!homeCmds.length) {
      const r = await call(epoch.home.command(text));
      if (r.ok) { setHomeCmds(r.state); loadStart(); return echo('✓ ' + q); }
      if (r.error === 'hidden-command') return echo(r.message || SP_HINT, 4000);
    }
    return echo(ERR['unknown-command']);
  }
  if (hit.arg) return focusCmd(hit.c + ' ');   // /ask, /do and /space new need their text first
  if (hit.home) return homeCommand(hit.c);
  return hit.run('');
}
async function homeCommand(c) {
  const r = await call(epoch.home.command(c));   // main switches to (or opens) a home tab first; /work etc. switch space
  if (r.ok) { setHomeCmds(r.state); loadStart(); }
  echo(r.ok ? '✓ ' + c : errText(r));
}

menu.addEventListener('mousedown', e => e.preventDefault());   // keep focus in the bar
menu.addEventListener('click', e => {
  const li = e.target.closest('li'); if (!li) return;
  const pick = matches[+li.dataset.i];
  closeMenu(); submit(pick.c, pick);
});

// ---------- browser commands ----------
// An internal page or panel main opens (settings, chat, ghosts, import); only a failure is worth a word.
function opener(open) { return async () => { const r = await call(open()); if (!r.ok) echo(errText(r)); return r; }; }
// section: a settings section ('profiles'); main may ignore it. A declaration: BROWSER above refers to it.
function openSettings(section) { return opener(() => epoch.settings.open(typeof section === 'string' && section ? section : undefined))(); }
async function toggleBlock() {
  const r = await call(epoch.blocker.toggleSite());
  if (!r.ok) return echo(errText(r));
  echo(r.blocking ? '✓ blocking on · ' + r.site : '✓ blocking off · ' + r.site + ' · reloaded', 3200);
}
// ---------- pass D1 (25.9): the shield's menu, picture in picture, split, print ----------
let shieldTab = 0, shieldUrl = '', shieldDate = '', shieldRevision = 0;
function renderShield() {
  const t = active();
  const paused = !!t?.blockingPaused, retry = $('#siteRetry');
  $('#shieldCount').textContent = paused ? 'Blocking paused for this page' :
    t?.blocking === false ? 'Blocking off' : `${t?.blocked > 0 ? t.blocked : 0} blocked on this page`;
  retry.hidden = !paused && !t?.blocking;
  retry.disabled = !!t?.loading;
  retry.textContent = paused ? 'Restore blocking and reload' : 'Reload once without blocking';
  shieldSite.disabled = paused;
  shieldSite.setAttribute('aria-checked', String(t?.blocking === true));
  $('#shieldDomain').textContent = t?.url ? new URL(t.url).host : '';
  $('#shieldConnection').textContent = t?.url?.startsWith('https:') ? 'Encrypted connection' : 'Not encrypted';
  $('#shieldWhen').textContent = shieldDate ? 'Lists updated ' + shieldDate : '';
  $('#siteZoomReset').textContent = (t?.zoom || 100) + '%';
}
function openShield() {
  closeMenu(); closeSuggest(); closeList(); closeStartPanel(); closeProfileMenu(); closeTakeOverMenu(); closeTabSearch();
  shieldTab = activeId; shieldUrl = active()?.url; renderShield();
  $('#shieldGrant').hidden = $('#shieldRevoke').hidden = true;
  const revision = ++shieldRevision;
  call(epoch.signin.site()).then(r => {
    if (revision !== shieldRevision || shieldMenu.hidden) return;
    const g = r.ok && r.grant;
    $('#shieldGrant').hidden = $('#shieldRevoke').hidden = !g;
    $('#shieldGrant').textContent = g ? `Agent sign-in · ${g.site}${g.away ? ' · also when away' : ''}` : '';
  });
  shieldMenu.hidden = false; blockedBtn.setAttribute('aria-expanded', 'true'); syncOverlay();
  shieldMenu.scrollTop = 0;
  window.epochPhaseA?.loadSite({ open:true });
  $('#sitePageTab').focus();
  call(epoch.blocker.status()).then(r => {
    const at = r.ok && r.updatedAt != null ? new Date(typeof r.updatedAt === 'number' ? r.updatedAt : Date.parse(r.updatedAt)) : null;
    shieldDate = at && !isNaN(at) ? at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
    if (!shieldMenu.hidden) renderShield();
  });
}
function closeShield() {
  if (shieldMenu.hidden) return;
  const had = shieldMenu.contains(document.activeElement);
  ++shieldRevision;
  $('#siteClear').setAttribute('aria-expanded', 'false');
  $('#siteClearConfirm').hidden = true;
  $('#siteReview').hidden = true;
  $('#siteBroken').setAttribute('aria-expanded', 'false');
  shieldMenu.hidden = true; blockedBtn.setAttribute('aria-expanded', 'false'); syncOverlay();
  if (had) blockedBtn.focus();
}
$('#shieldRevoke').onclick = async () => { const r = await call(epoch.signin.revoke()); closeShield(); if (!r.ok) echo(errText(r)); };
shieldSite.onclick = () => { closeShield(); toggleBlock(); };   // main reloads the page
// A refusal's own words first: "no video to pop out here", "AI is off in this window"
const refusal = r => r.message || errText(r);
async function pipToggle() { const r = await call(epoch.pip.toggle()); if (!r.ok) echo(refusal(r)); return r; }
async function splitCmd(ref = '') { const r = await call(epoch.split.new(undefined, ref || undefined)); if (!r.ok) echo(refusal(r), 3200); return r; }
async function printPage(pdf) {
  const r = await call(pdf ? epoch.print.pdf() : epoch.print.print());
  if (r.ok && pdf) echo('✓ saved ' + (typeof r.file === 'string' ? r.file.slice(0, 120) : 'PDF'), 3200);
  else if (!r.ok && r.error !== 'cancelled') echo(errText(r));   // a cancelled dialog needs no word
  return r;
}
// Spaces belong to the profile (17.3.7): `name` is the stable id, `label` what the owner calls it.
const labelOf = id => spaces.find(s => s.name === id)?.label || id;
async function deleteSpace(name) { closeList(); const r = await call(epoch.spaces.delete(name)); if (!r.ok) echo(errText(r), 4000); return r; }
async function spaceCmd(arg) {
  if (/^delete(?:\s|$)/i.test(arg)) return deleteSpace(arg.replace(/^delete\s*/i, '') || space);
  if (!arg) return showSpaces();
  const m = /^(new|rename)(?:\s+(\S[\s\S]*))?$/i.exec(arg), verb = m?.[1].toLowerCase(), name = m?.[2]?.trim();
  if (m && !name) return focusCmd('/space ' + verb + ' ');
  if (m) {
    const r = await call(verb === 'new' ? epoch.spaces.create(name) : epoch.spaces.rename(space, name));
    if (!r.ok) return echo(errText(r), 3200);
    closeList();
    return echo((verb === 'new' ? '✓ new space · ' : '✓ space renamed · ') + name);
  }
  const r = await call(epoch.spaces.switch(arg));
  if (!r.ok) return echo(r.error === 'bad-input' ? 'Unknown space · ' + (spaces.map(s => s.label).join(', ') || 'Type /space') : errText(r), 3200);
  closeList();
  echo('✓ space · ' + labelOf(r.space));
}
const spaceRows = () => [...spaces.map(s => ({
  key: s.name, title: s.label, meta: s.tabs ? s.tabs + (s.tabs === 1 ? ' tab' : ' tabs') : '', current: s.name === space,
  open: () => spaceCmd(s.name),
  menu: [{ label: 'Rename', fn: () => renameSpaceRow(s.name) }, ...(spaces.length > 1 ? [{ label: 'Delete', fn: () => deleteSpace(s.name) }] : [])]
})), { key: ' resume', title: 'Resume', open: () => { closeList(); epoch.resume.open(); } }, { key: ' new', title: 'New space…', open: () => { closeList(); focusCmd('/space new '); } }];
function showSpaces() { openList('spaces', 'Spaces', spaceRows(), 'No spaces'); }
// Rename in place: the row's name becomes a field; Enter saves, Escape or leaving keeps the old name.
function renameSpaceRow(id) {
  const n = [...listItems.children].find(x => x.dataset.key === id), t = n?.querySelector('.t'); if (!t) return;
  const field = el('input', 'rename'); field.value = labelOf(id); field.maxLength = 24; field.setAttribute('aria-label', 'Space name');
  let done = false; const finish = async save => {
    if (done) return; done = true; const name = field.value.trim();
    if (save && name && name !== labelOf(id)) { const r = await call(epoch.spaces.rename(id, name)); if (!r.ok) echo(errText(r), 3200); }
    renderList(spaceRows());
  };
  field.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') { e.preventDefault(); finish(false); } };
  field.onblur = () => finish(false); field.onclick = e => e.stopPropagation();
  t.replaceWith(field); field.focus(); field.select();
}

function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (!(s >= 0)) return '';
  if (s < 60) return 'Just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 86400 * 30) return Math.floor(s / 86400) + ' d ago';
  return new Date(ms).toLocaleDateString();
}
async function showHistory(text = '') {
  if (KEYISH.test(text)) return echo(ERR['key-in-text'], 4000);
  return openLibrary('history', 'History', text);
}
function historyRows(items) {
  return items.filter(h => typeof h?.url === 'string').map(h => ({
    key: h.url, title: h.title || h.url, sub: h.url.replace(/^https?:\/\//, ''), meta: ago(h.last),
    open: () => { closeList(); go(h.url); },
    actions: incog.on ? [] : [{ act: 'del', label: '×', aria: 'Delete from history', fn: async () => {
      const d = await call(epoch.history.delete(h.url));
      if (!d.ok) return echo(errText(d));
    } }]
  }));
}

// ---------- AI provider and model ----------
function providerLabel(cur) {
  if (!cur || cur.provider === 'anthropic') return 'Anthropic';
  let u; try { u = new URL(cur.baseUrl); } catch { return 'OpenAI-compatible'; }
  if (u.hostname === 'api.openai.com') return 'OpenAI';
  if (u.hostname === 'openrouter.ai' || u.hostname.endsWith('.openrouter.ai')) return 'OpenRouter';
  if (u.port === '11434') return 'Ollama';
  return u.host;
}
const describe = cur => providerLabel(cur) + ' · ' + (cur?.model || 'No model set');
async function pickModel(provider, model, baseUrl) {
  const r = await call(epoch.ai.setModel(provider, model, baseUrl));
  if (!r.ok) return echo(r.error === 'bad-input' ? r.message || 'Unknown provider or model · type /model' : errText(r), 4000);
  closeList();
  echo(r.current?.model ? '✓ ' + describe(r.current) : `✓ ${providerLabel(r.current)} · now pick a model: /model ${provider} <model>`, 4000);
}
const MODEL_ROWS = 8;   // a provider's rows in /model, recommended first; /model <provider> lists them all
async function modelCmd(args = '') {
  const [named = '', model, base] = args.split(/\s+/), id = named.toLowerCase();
  if (model) return pickModel(id, model, base);
  const r = await call(epoch.ai.models());
  if (!r.ok) return echo(errText(r));
  const [own, others] = r.providers, one = others.presets.find(p => p.id === id), cur = r.current || {}, rows = [];
  if (id && !one) return pickModel(id);   // anthropic has a default; main names an unknown one
  // §457: a provider named alone shows its models: nothing is switched, and no chosen model lost, before one is picked
  if (one && !one.models.length) return echo(one.ready ? `No models listed · /model ${id} <model>` : `No key for ${one.label} · add it in Settings › AI`, 4000);
  const add = (p, models) => {
    const mine = cur.preset === p.id;
    for (const m of models) rows.push({ key: p.id + ' ' + m, title: m, sub: p.label, current: mine && cur.model === m, open: () => pickModel(p.id, m) });
  };
  if (!one) add(own, own.models);
  for (const p of one ? [one] : others.presets) {
    add(p, one ? p.models : p.models.slice(0, MODEL_ROWS));
    if (!one && p.models.length > MODEL_ROWS) rows.push({ key: 'All ' + p.id, title: 'All ' + p.label + ' models', sub: String(p.models.length), open: () => modelCmd(p.id) });
  }
  if (!one && !rows.some(x => x.current)) rows.unshift({ key: 'current', title: cur.model || 'No model set', sub: providerLabel(cur), current: true });
  if (!one) rows.push({ key: 'add', title: 'Add a provider', sub: 'Settings › AI', open: () => { closeList(); return openSettings('ai'); } });
  openList('model', 'Model · ' + describe(cur), rows, 'No models');
}

// ---------- Epoch's own spend, and a quiet "Free" tag (Free/Paid is set only in Settings › AI) ----------
let mode = '', spend = null;   // spend = { today, session } in USD, Epoch's own counters
const keyWarns = new Map();    // host -> our own sentence, this run only (never a key, never main's message)
const usdOf = v => Math.max(0, typeof v === 'number' ? v : Number(v?.usd) || 0);
// A spend as every counter says it (pages/spend-words.js, the one formatter main and every page use): "free", "· plan",
// "+ $x plan", "≈" for an estimate. v: a number, or {usd, planUsd, calls, freeCalls, estCalls}.
const { money } = window.spendWords;
const spendText = v => window.spendWords.spendTag(typeof v === 'number' ? { usd: usdOf(v) } : v || {});
function renderMeter() {
  spendBtn.hidden = !spend || usdOf(spend.today) === 0;
  spendBtn.classList.toggle('warn', keyWarns.size > 0);   // a key expiring or refused: the row is in /usage
  if (spend) spendBtn.title = [`Spent today ${spendText(spend.today)} · this session ${spendText(spend.session)} · /usage`, ...keyWarns.values()].join('\n');
  if (spend) {
    const today = usdOf(spend.today);   // a fraction of a cent reads as under a cent, never "$0.00"
    spendBtn.textContent = (today < 0.005 ? '<$0.01' : '$' + today.toFixed(2)) + ' today';
    spendBtn.setAttribute('aria-label', spendBtn.textContent + ' · usage details');
    spendBtn.setAttribute('aria-haspopup', 'dialog');
  }
  modeTag.hidden = true; // the breakdown lives in the usage popover
}
function takeUsage(u) {
  if (!u || typeof u !== 'object' || u.today == null) return false;
  spend = { today: u.today, session: u.session };
  renderMeter();
  return true;
}
async function loadUsage() { const r = await call(epoch.usage?.get()); if (r.ok) takeUsage(r); }
async function loadMode() {
  const r = await call(epoch.ai?.mode());
  if (r.ok && (r.mode === 'free' || r.mode === 'paid')) { mode = r.mode; renderMeter(); }
}
spendBtn.onclick = () => (listKind === 'usage' ? closeList() : showUsage());

// /usage: Epoch's own spend counters (no provider-reported usage); plans, caps and the rest live in settings.
async function showUsage() {
  const r = await call(epoch.usage.get());
  if (!r.ok) return echo(errText(r));
  takeUsage(r);
  const row = (key, title, v, sub) => ({ key, title, sub, meta: spendText(v) });
  const by = (axis, o) => Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {})
    .sort((a, b) => usdOf(b[1]) - usdOf(a[1])).map(([k, v]) => row(axis + ' ' + k, axis === 'feature' ? ({ voice: 'Voice', captions: 'Captions', notes: 'Notes', image: 'Images' }[k] || k) : k, v, 'By ' + axis));
  const rows = [row('today', 'Today', r.today), ...(r.month != null ? [row('month', 'This month', r.month)] : []), row('session', 'This session', r.session),
    ...by('provider', r.byProvider), ...by('feature', r.byFeature),
    { key: 'settings', title: 'Plans & usage', sub: 'Allowances and caps', open: () => { closeList(); openSettings(); } },
    ...[...keyWarns].map(([host, text]) => ({ key: 'Warn ' + host, title: host + ' key', sub: text, open: () => { closeList(); openSettings('ai'); } }))];
  openList('usage', 'Usage', rows, '', 'Epoch counts its own calls · free mode costs $0');
}

// ---------- key warnings: our own words only, never the key or the provider's message ----------
const hostOf = d => (typeof d?.host === 'string' && d.host && d.host.length <= 200 ? d.host : 'a provider');
function keyWarn(host, text) { keyWarns.set(host, text); renderMeter(); echo(text, 6000); }
epoch.on('key:expiring', d => keyWarn(hostOf(d), `your ${hostOf(d)} key expires ${/^\d{4}-\d{2}-\d{2}$/.test(d?.expires) ? d.expires : 'soon'} · replace it in /settings`));
epoch.on('key:rejected', d => keyWarn(hostOf(d), `${hostOf(d)} refused its key · /key or /settings replaces it`));
epoch.on('usage:update', d => {
  if (d?.mode === 'free' || d?.mode === 'paid') { mode = d.mode; renderMeter(); }
  if (!takeUsage(d)) loadUsage();
});

// ---------- ghost tabs: the nav signal lights while AIs work out of sight ----------
function renderGhosts(g) {
  if (!Array.isArray(g)) return;
  const n = g.length, who = [...new Set(g.map(x => String(x?.owner || x?.ownerKind || '')).filter(Boolean))].join(', ');
  ghostsBtn.classList.toggle('lit', n > 0);
  const count = ghostsBtn.querySelector('.ghost-count');
  count.hidden = !n; count.textContent = n ? String(n) : '';
  ghostsBtn.title = `${n} ghost tab${n === 1 ? '' : 's'}${who ? ' · ' + who : ''} · Background tabs where agents work for you · click to watch, stop or take over`;
  ghostsBtn.setAttribute('aria-label', ghostsBtn.title);
}
epoch.on('ghosts:update', d => { renderGhosts(Array.isArray(d) ? d : d?.ghosts); ghostPeek = Number.isInteger(d?.peek) ? d.peek : null; renderTakeover(); });
ghostsBtn.onclick = opener(() => epoch.ghosts.open());
epoch.on('ghosts:view', d => ghostsBtn.setAttribute('aria-pressed', String(d?.open === true)));

// ---------- chat: the icon opens and closes the side panel ----------
let chatOpen = false;
const renderChat = () => chatBtn.setAttribute('aria-pressed', String(chatOpen || active()?.internal === 'chat'));
chatBtn.onclick = async () => {
  const r = await opener(() => epoch.chat.toggle())();
  if (r.ok && typeof r.open === 'boolean') { chatOpen = r.open; renderChat(); }
};
epoch.on('chat:update', d => { if (typeof d?.open === 'boolean') { chatOpen = d.open; renderChat(); } });

// ---------- bookmarks: storage is main's (per space); here the panel, the optional bar and ⌘D's feedback ----------
let bms = [], bmBar = false, bmSpace = null;
const bmKey = u => String(u).replace(/#.*$/, '');
// fromEvent: a change main announced (⌘D, an import, another page); only then is a flip on the active page said aloud.
async function loadBookmarks(fromEvent = false) {
  const at = space, r = await call(epoch.bookmarks?.list());   // the space the answer belongs to
  if (!r.ok || at !== space) return false;
  const items = (Array.isArray(r.items) ? r.items : []).filter(b => typeof b?.url === 'string' && /^https?:/i.test(b.url));
  const t = active(), u = t && !t.internal && !t.isHome && t.url ? bmKey(t.url) : '';
  const had = !!u && bms.some(b => bmKey(b.url) === u), has = !!u && items.some(b => bmKey(b.url) === u);
  if (fromEvent && bmSpace === at && had !== has) echo(has ? shortcutText('✓ bookmarked · ⌘D again removes it') : 'Bookmark removed', 2600);
  bms = items; bmSpace = at;
  if (typeof r.bar === 'boolean') bmBar = r.bar;
  renderBookmarks();
  if (listKind === 'bookmarks') updateLibrary();
  return true;
}
// The bar shows an imported "Bookmarks bar" folder's own items and every bookmark made in Epoch (no folder), newest first.
const BAR_FOLDER = /^(bookmarks|favorites|favourites)[ _-]?(bar|toolbar)$/i;
function renderBookmarks() {
  const leaving = !bmBar && !bmEl.hidden;
  document.documentElement.classList.toggle('bmbar', bmBar);
  bmEl.hidden = !bmBar;
  if (!bmBar) {
    // Main already reduced the bar height; retain a full shell for the outgoing bookmark row.
    if (leaving && motionDuration('--t-quick') && !overlayOn) { overlayOn = true; overlayPage = false; call(epoch.ui.overlay(true, false)); }
    if (leaving) { clearAfterExit(bmEl); syncOverlay(); } return;
  }
  const bar = bms.filter(b => !b.folder || BAR_FOLDER.test(b.folder)).sort((a, b) => (b.at || 0) - (a.at || 0));
  bmEl.replaceChildren(...(!bmBar ? [] : bar.length ? bar.slice(0, 60).map(b => {
    const n = el('button', 'bm', b.title || b.url.replace(/^https?:\/\//, '')); n.type = 'button'; n.dataset.url = b.url; n.title = b.url;
    return n;
  }) : [el('span', 'empty', shortcutText('⌘D bookmarks this page'))]));
}
bmEl.addEventListener('click', e => { const n = e.target.closest('.bm'); if (n) go(n.dataset.url); });
bmEl.addEventListener('auxclick', e => { const n = e.button === 1 && e.target.closest('.bm'); if (n) call(epoch.tabs.new(n.dataset.url)); });
let bookmarkCopies = null;
function bmMatches(text) {
  const q = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const saved = bookmarkCopies ? bms.filter(b => b.url === bookmarkCopies) : bms;
  return q.length ? saved.filter(b => {
    const hay = [b.url, b.title, b.folder].join(' ').toLowerCase();
    return q.every(word => hay.includes(word));
  }) : saved;
}
function bmRows(hits) {
  return hits.map(b => ({
    key: 'bookmark:' + b.id, title: b.title || b.url, sub: b.url.replace(/^https?:\/\//, ''), meta: b.folder || (bookmarkCopies ? 'No folder' : ''),
    open: () => { closeList(); go(b.url); },
    actions: incog.on ? [] : [{ act: 'del', label: '×', aria: 'Remove bookmark' + (b.folder ? ' from ' + b.folder : ''), fn: async () => {
      if (b.space !== space || bmSpace !== space) return;
      const d = await call(epoch.bookmarks.remove(b.id));
      if (b.space !== space || bmSpace !== space) return;
      if (!d.ok) return echo(errText(d));
      bms = bms.filter(x => x.id !== b.id); renderBookmarks();
      if (listKind === 'bookmarks') updateLibrary();
    } }]
  }));
}
async function showBookmarks(text = '', choose = null) {
  if (KEYISH.test(text)) return echo(ERR['key-in-text'], 4000);
  const request = ++libraryVisit;
  if (!await loadBookmarks() || request !== libraryVisit) return;
  bookmarkCopies = choose ? bms.find(b => b.id === choose)?.url : null;
  if (choose && !bookmarkCopies) return;
  const ready = openLibrary('bookmarks', choose ? 'Bookmarks for this page' : 'Bookmarks', text);
  if (choose) listItems.querySelector('.main')?.focus();
  return ready;
}
epoch.on('bookmarks:update', data => Number.isInteger(data?.choose) ? showBookmarks('', data.choose) : loadBookmarks(true));

// ---------- owner files dropped on the bar or tab strip ----------
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
addEventListener('drop', async e => {
  if (!e.isTrusted || !hasFiles(e)) return;
  e.preventDefault();
  const r = await call(epoch.files.open([...e.dataTransfer.files]));
  if (!r.ok) echo(errText(r), 4000);
});

// ---------- downloads ----------
async function showDownloads() { await window.epochDownloadsPanel?.show(); }

// ---------- list panel: history, /model, spaces ----------
// row = { key, title, sub?, meta?, current?, open?(), actions?: [{act, label, aria?, fn}] }
let listKind = '', listEmpty = '';
// History belongs to the profile, bookmarks to this space. Both panels share the pager but not their data.
const libraryTools = $('#libraryTools'), libraryQuery = $('#libraryQuery'), libraryCount = $('#libraryCount');
const libraryPrev = $('#libraryPrev'), libraryNext = $('#libraryNext'), LIBRARY_PAGE = 50;
let libraryVisit = 0, libraryRequest = 0, libraryOffset = 0, libraryTimer;
function resetLibrary() {
  ++libraryVisit; ++libraryRequest; clearTimeout(libraryTimer);
  listItems.inert = false; listItems.removeAttribute('aria-busy');
  libraryTools.hidden = true; libraryOffset = 0; libraryQuery.value = ''; libraryCount.textContent = '';
  list.classList.remove('library');
}
function openLibrary(kind, title, text) {
  openList(kind, title, [], '');
  list.classList.add('library');
  libraryTools.hidden = false;
  libraryQuery.placeholder = kind === 'history' ? 'Search history' : 'Find a title, address or folder';
  libraryQuery.setAttribute('aria-label', libraryQuery.placeholder);
  libraryQuery.value = text;
  libraryPrev.hidden = libraryNext.hidden = true;
  libraryQuery.focus();
  return updateLibrary(0, true);
}
function displayLibrary(rows, total, start, resetScroll) {
  const active = document.activeElement;
  const prior = [...listItems.children].indexOf(active.closest('li'));
  const empty = listKind === 'history' ? 'No history in this profile yet' : bookmarkCopies ? 'No copies left' : 'No bookmarks in this space yet';
  renderList(rows, libraryQuery.value.trim() ? 'Nothing matches' : empty);
  libraryOffset = start;
  listItems.inert = false; listItems.removeAttribute('aria-busy');
  const end = start + rows.length;
  libraryCount.textContent = total > LIBRARY_PAGE ? (start + 1) + '–' + end + ' of ' + total.toLocaleString()
    : total + (total === 1 ? ' result' : ' results');
  libraryPrev.disabled = !start; libraryNext.disabled = end >= total;
  libraryPrev.hidden = libraryNext.hidden = total <= LIBRARY_PAGE;
  if (resetScroll) listItems.scrollTop = 0;
  if (prior >= 0 && !listItems.contains(document.activeElement)) {
    const pos = resetScroll ? 0 : Math.min(prior, rows.length - 1);
    (listItems.children[pos]?.querySelector('.main') || libraryQuery).focus();
  } else if (active === libraryPrev || active === libraryNext) {
    if (active.hidden || active.disabled) libraryQuery.focus();
  }
}
async function updateLibrary(start = libraryOffset, resetScroll = false) {
  clearTimeout(libraryTimer);
  const request = ++libraryRequest;
  const text = libraryQuery.value;
  if (KEYISH.test(text)) {
    displayLibrary([], 0, 0, true);
    listItems.firstChild.textContent = ERR['key-in-text'];
    return;
  }
  if (listKind === 'bookmarks') {
    const hits = bmMatches(text);
    const offset = Math.min(start, Math.floor(Math.max(0, hits.length - 1) / LIBRARY_PAGE) * LIBRARY_PAGE);
    return displayLibrary(bmRows(hits.slice(offset, offset + LIBRARY_PAGE)), hits.length, offset, resetScroll);
  }
  if (listKind !== 'history') return;
  listItems.setAttribute('aria-busy', 'true');
  const r = await call(epoch.history.search(text, LIBRARY_PAGE, start));
  if (request !== libraryRequest || listKind !== 'history' || libraryQuery.value !== text) return;
  if (!r.ok) {
    displayLibrary([], 0, 0, true);
    listItems.firstChild.textContent = errText(r);
    return;
  }
  displayLibrary(historyRows(r.items), r.total, r.offset, resetScroll);
}
function filterLibrary(e) {
  ++libraryRequest; clearTimeout(libraryTimer);
  listItems.inert = true; listItems.setAttribute('aria-busy', 'true');
  if (!e.isComposing) libraryTimer = setTimeout(() => updateLibrary(0, true), 120);
}
libraryQuery.oninput = filterLibrary;
libraryQuery.oncompositionend = filterLibrary;
libraryPrev.onclick = () => updateLibrary(Math.max(0, libraryOffset - LIBRARY_PAGE), true);
libraryNext.onclick = () => updateLibrary(libraryOffset + LIBRARY_PAGE, true);
list.addEventListener('keydown', e => {
  if (libraryTools.hidden || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const from = document.activeElement;
  if (e.key === 'PageDown' || e.key === 'PageUp') {
    e.preventDefault();
    if (!listItems.hasAttribute('aria-busy')) (e.key === 'PageDown' ? libraryNext : libraryPrev).click();
    return;
  }
  if (from === libraryQuery && e.key === 'Enter') {
    e.preventDefault();
    if (listItems.hasAttribute('aria-busy')) updateLibrary(0, true);
    else listItems.querySelector('.main')?.focus();
    return;
  }
  if (!['ArrowDown', 'ArrowUp'].includes(e.key) || listItems.hasAttribute('aria-busy')) return;
  const rows = [...listItems.querySelectorAll('button.main')], i = rows.indexOf(from);
  if (!rows.length || i < 0 && from !== libraryQuery) return;
  e.preventDefault();
  const next = e.key === 'ArrowDown' ? rows[i + 1] : i < 0 ? rows.at(-1) : rows[i - 1];
  (next || libraryQuery).focus();
});
epoch.on('history:changed', d => {
  if (d.cleared) closeSuggest();
  if (listKind === 'history') {
    if (d.cleared) { closeList(); listItems.replaceChildren(); }
    else updateLibrary();
  }
});


function renderList(rows, empty = listEmpty) {
  listEmpty = empty;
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
      if (a.aria) {
        b.setAttribute('aria-label', a.aria);
        if (listKind === 'history' || listKind === 'bookmarks') b.title = a.aria;
      }
      n.append(b);
    }
    if (r.menu?.length) n.append(rowMenu(r));
    return n;
  }));
  if (!rows.length) listItems.append(el('li', 'empty', empty));
  if (again) [...listItems.children].find(n => n.dataset.key === again[0])
    ?.querySelector(again[1] === 'main' ? '.main' : `[data-act="${again[1]}"]`)?.focus();
}
// A row's ⋮: a small menu under the button; Escape, a pick or a click elsewhere closes it.
function rowMenu(r) {
  const wrap = el('span', 'row-more'), b = el('button', 'more', '⋮'), menu = el('div', 'row-menu');
  b.dataset.act = 'more'; b.type = 'button'; b.setAttribute('aria-label', 'More for ' + r.title); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
  menu.setAttribute('role', 'menu'); menu.hidden = true;
  const close = () => { menu.hidden = true; b.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', outside, true); };
  const outside = e => { if (!wrap.contains(e.target)) close(); };
  for (const item of r.menu) { const i = el('button', null, item.label); i.type = 'button'; i.setAttribute('role', 'menuitem'); i.onclick = () => { close(); item.fn(); }; menu.append(i); }
  b.onclick = e => { e.stopPropagation(); const open = menu.hidden; for (const m of listItems.querySelectorAll('.row-menu')) m.hidden = true; menu.hidden = !open; b.setAttribute('aria-expanded', String(open)); if (open) { document.addEventListener('pointerdown', outside, true); menu.querySelector('button')?.focus(); } };
  menu.onkeydown = e => { const items = [...menu.querySelectorAll('button')], i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); b.focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); } };
  wrap.append(b, menu); return wrap;
}
function openList(kind, title, rows, empty, foot = '') {
  if (!panel.hidden && !agentBusy && !pending) closePanel();   // a running agent keeps its panel; the list sits beside it
  closeStartPanel(); closeProfileMenu(); closeTabSearch();
  resetLibrary();
  listKind = kind; listTitle.textContent = title; listFoot.textContent = '';
  renderList(rows, empty);
  list.hidden = false;
  spaceBtn.setAttribute('aria-expanded', String(kind === 'spaces')); spendBtn.setAttribute('aria-expanded', String(kind === 'usage'));
  syncOverlay();
}
function closeList() {
  if (list.hidden) { ++libraryVisit; return; }
  resetLibrary();
  bookmarkCopies = null;
  listKind = ''; list.hidden = true; clearAfterExit(listItems, list);
  spaceBtn.setAttribute('aria-expanded', 'false'); spendBtn.setAttribute('aria-expanded', 'false');
  syncOverlay();
}
$('#listClose').onclick = closeList;

// ---------- find in page (⌘F): takes the command box's place, no overlay ----------
let findTab = 0, findTimer = 0, findLive = false;
function enterFind() {
  if (shownPrompt || paused.length) return;   // the card, or the paused strip, has row 2 until it is answered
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
  if (findLive) { findLive = false; call(epoch.find.stop()); }
}
function startFind(next, back = false) {
  clearTimeout(findTimer); findTimer = 0;
  const text = findEl.value.trim();
  if (!text) { findCount.textContent = ''; if (findLive) { findLive = false; call(epoch.find.stop()); } return; }
  findLive = true;
  call(epoch.find.start(text, next ? { forward: !back, findNext: true } : {})).then(r => {
    if (!r.ok && findMode && r.error !== 'bad-input') findCount.textContent = ERR[r.error] || 'Cannot search here';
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
epoch.on('find:result', d => {
  if (!findMode || !d || d.tabId !== findTab) return;
  const n = Number(d.matches) || 0;
  findCount.textContent = n ? (Number(d.active) || 0) + '/' + n : d.final ? 'No matches' : '';
});

// ---------- prompt card: a site asks (download, permission). Oldest first, one at a time. ----------
const prompts = [];
let shownPrompt = null, promptAt = 0;
// Clicks land only once a card has been up this long: the second half of a double-click on one card must never answer
// the next one that takes its place (a page can queue a download and then a permission request behind it).
const PROMPT_ARM_MS = 500;
// Pass-4 cards are labelled by the shell itself, so a name an outside agent or a page picked cannot pose as Epoch.
const KIND_TAG = { permission: 'Site permission', action: 'Action', 'mcp-upload': 'Outside agent', cap: 'Spend cap', login: 'Save login', mcp: 'Outside agent', key: 'API key', data: 'Epoch data', takeover: 'Takeover',
  steps: 'Step cap', checkin: 'Check-in', visualizer: 'Visualizer', lab:'Lab · Run code and work with files', 'lab-export':'Export', 'lab-widget':'Dashboard', 'lab-network':'This Mac',
  'tab-edits': 'Tabs', background: 'Background', ghosts: 'Background tabs', extension: 'Extension', autofill: 'Autofill',
  'space-delete': 'Spaces', signin: 'Agent sign-in', passkey: 'Passkey', twofactor: '2FA code', 'http-auth': 'Sign in', 'client-cert': 'Certificate' };
function renderPrompt() {
  const p = prompts[0] || null;
  if (!p) {
    shownPrompt = null; promptEl.hidden = true; term.classList.remove('prompting'); clearAfterExit(promptChoices, promptEl); window.epochConsent?.sync(null);
    return;
  }
  if (p !== shownPrompt) {
    if (!shownPrompt) {   // taking row 2 over: whatever was typed in the box waits; a half-typed key is dropped
      leaveKeyMode(); leaveFind(); closeMenu();
      if (document.activeElement === cmd) cmd.blur();
    }
    shownPrompt = p; promptAt = performance.now();
    const request = el('span', 'request');
    request.dir = 'auto';
    const [question, ...lines] = sentence(p.text).split('\n');
    request.append(el('span', 'question', question));
    if (lines.length) request.append('\n' + lines.join('\n'));
    const source = el('b', null, p.origin);
    source.dir = 'auto';
    // Keep a one-line permission in the bar as origin + question. Expanded
    // multiline requests have room for the separate category as well.
    const tag = p.kind === 'permission' && !lines.length ? null : KIND_TAG[p.kind];
    promptText.replaceChildren(...(tag ? [el('span', 'tag', tag), ' '] : []),
      ...(p.origin && p.origin !== tag ? [source, ' '] : []), request);
    promptEl.dataset.kind = p.kind; promptText.title = p.text;
    let lead = false;
    promptChoices.replaceChildren(...p.choices.map(c => {
      const b = el('button', 'btn', sentence(c.label)); b.type = 'button'; b.dataset.choice = c.id;
      if (p.kind === 'tab-edits') b.classList.add(c.id === 'keep' ? 'lead' : 'quiet');
      else if (c.id === p.safe) b.classList.add('quiet');
      else if (!lead) { lead = true; b.classList.add('lead'); }
      return b;
    }));
    // §187: a screen request lists the screens and windows, §217 a certificate request the certificates: one select and its button
    const pick = p.kind === 'permission' ? ['src:', 'Share once'] : p.kind === 'client-cert' ? ['cert:', 'Use'] : null, sources = pick ? p.choices.filter(c => c.id.startsWith(pick[0])) : [];
    if (sources.length) {
      const select = el('select'), screen = p.kind === 'permission';
      select.setAttribute('aria-label', screen ? 'Screen or window' : pick[1]);
      if (screen) {
        const first = el('option', null, 'Choose a screen or window'); first.value = ''; first.disabled = first.selected = true;
        select.append(first);
      }
      for (const c of sources) { const o = el('option', null, c.label); o.value = c.id; select.append(o); }
      const share = el('button', 'btn lead', pick[1]); share.type = 'button';
      select.onchange = () => {
        share.disabled = !select.value;
        share.dataset.choice = select.value;
        select.title = select.selectedOptions[0]?.textContent || '';
      };
      select.onchange();
      for (const b of [...promptChoices.children]) if (b.dataset.choice.startsWith(pick[0])) b.remove();
      promptChoices.prepend(select, share);
    }
    if (p.kind === 'space-delete') {
      const moves = p.choices.filter(c => c.id.startsWith('move:'));
      if (moves.length) {
        const select = el('select'); select.setAttribute('aria-label', 'Move tabs to');
        for (const c of moves) { const o = el('option', null, c.label.replace(/^Move tabs to /, '')); o.value = c.id; select.append(o); }
        const move = el('button', 'btn lead', 'Move tabs'); move.type = 'button'; move.dataset.choice = moves[0].id;
        select.onchange = () => { move.dataset.choice = select.value; };
        for (const b of [...promptChoices.children]) if (b.dataset.choice.startsWith('move:')) b.remove();
        promptChoices.prepend(select, move);
      }
    }
    if (p.fields) { // §187: HTTP authentication; the values go to main with the reply and nowhere else
      const user = el('input'), pass = el('input');
      user.type = 'text'; user.autocomplete = 'username'; user.placeholder = 'Username'; user.setAttribute('aria-label', 'Username'); user.spellcheck = false;
      pass.type = 'password'; pass.autocomplete = 'current-password'; pass.placeholder = 'Password'; pass.setAttribute('aria-label', 'Password');
      for (const f of [user, pass]) { f.className = 'prompt-field'; f.maxLength = f === user ? 512 : 1024; f.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); replyPrompt(p, 'signin'); } }; }
      promptChoices.prepend(user, pass); p.read = () => ({ user: user.value, pass: pass.value });
    }
    term.classList.add('prompting'); promptEl.hidden = false;
    const composingNote = document.activeElement === agentFollowInput && (agentBusy || agentFollowInput.value);
    if (p.kind === 'action' && !composingNote) promptChoices.querySelector('button')?.focus();
    if (p.kind === 'signin-import' && !composingNote) promptChoices.querySelector('[data-choice="cancel"]')?.focus({ preventScroll:true });
    if (p.fields) promptChoices.querySelector('input')?.focus();
  }
  promptMore.textContent = prompts.length > 1 ? '+' + (prompts.length - 1) : '';
  promptMore.title = prompts.length > 1 ? (prompts.length === 2 ? '1 more request' : (prompts.length - 1) + ' more requests') : '';
  promptMore.setAttribute('aria-label', promptMore.title);
  window.epochConsent?.sync(p);
}
function dropPrompt(id) {
  const i = prompts.findIndex(p => p.id === id);
  if (i > -1) { prompts.splice(i, 1); renderPrompt(); }
}
async function replyPrompt(p, choice) {
  if (!p || p.answered || (choice === 'yes' && performance.now() - promptAt < 400)) return;
  p.answered = true;
  const r = await call(epoch.prompt.reply(p.id, choice, p.fields && choice !== p.safe ? p.read() : undefined));
  if (!r.ok) { if (r.error === 'unknown-id') dropPrompt(p.id); else p.answered = false; }
  // on success prompt:settled removes the card
}
promptChoices.addEventListener('click', e => {
  const b = e.target.closest('button[data-choice]');
  if (b && !b.disabled && shownPrompt && performance.now() - promptAt >= PROMPT_ARM_MS) replyPrompt(shownPrompt, b.dataset.choice);
});
epoch.on('prompt:ask', p => {
  if (typeof p?.id !== 'string' || !Array.isArray(p.choices) || prompts.some(x => x.id === p.id)) return;
  const choices = p.choices.filter(c => typeof c?.id === 'string' && typeof c?.label === 'string');
  if (!choices.length) return;
  prompts.push({ id: p.id, kind: String(p.kind || ''), origin: String(p.origin || ''), text: String(p.text || ''), choices,
    safe: choices.some(c => c.id === p.safe) ? p.safe : choices[choices.length - 1].id, icon: p.icon, symbols: p.symbols, fields: p.fields === true });
  renderPrompt();
});
epoch.on('prompt:settled', d => {if(prompts.find(p=>p.id===d?.id)?.kind==='lab'&&d.choice==='yes'){document.getElementById('agentLab').checked=true;panel.classList.add('lab-on');}dropPrompt(d?.id);});

// ---------- /key: the key goes from this field straight to main, and nowhere else ----------
function enterKeyMode() {
  if (shownPrompt || paused.length) return;
  closeMenu(); leaveFind();
  keyMode = true; keyEl.value = ''; keyPh = keyPhFor('', false); unecho();
  keyEl.setAttribute('aria-label', 'API key');
  cmd.hidden = true; keyEl.hidden = false; term.classList.add('keymode');
  keyEl.focus();
  // Name the provider the key is for (provider omitted = the current one, here and in keys.set).
  Promise.all([call(epoch.ai?.models()), call(epoch.keys?.status())]).then(([m, s]) => {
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
  const r = await call(epoch.keys?.set(value));
  // Our own wording only: the shell never shows anything main says back about a key.
  echo(r.ok ? (r.scope === 'profile' ? '✓ Key saved · this profile only' : '✓ Key saved · shared by every profile')
    : r.error === 'bad-input' ? 'That does not look like an API key' : errText(r), r.ok ? 3000 : 4000);
});
keyEl.addEventListener('blur', leaveKeyMode);
async function clearKey() {
  const was = await call(epoch.keys?.status());   // which key goes: this profile's own, or the one every profile shares
  const r = await call(epoch.keys?.clear());
  if (!r.ok) return echo(errText(r));
  const what = was.ok && was.scope === 'profile' ? "✓ this profile's key removed" : '✓ shared key removed · every profile';
  echo(r.set ? what + (r.scope === 'shared' ? ' · the shared key is used now' : ' · ANTHROPIC_API_KEY from the environment is still used') : what, r.set ? 4500 : 3000);
}

// ---------- agent panel ----------
let pending = null, pendingAt = 0, pendingTimer = 0;
function showPanel() { closeList(); closeStartPanel(); closeTabSearch(); panel.hidden = false; syncOverlay(); }
function closePanel() { answer(false); panel.hidden = true; syncOverlay(); }   // closing with a confirm open means no
function clearConfirm() { pending = null; clearTimeout(pendingTimer); confirmEl.hidden = true; syncAgentInput(); }
function note(kind, text) {
  const trail = $('#agentTrail');
  const follow = trail.scrollHeight - trail.scrollTop - trail.clientHeight < 36;
  const row = el('li', kind, kind === 'owner' ? text : sentence(text));
  row.dir = 'auto';
  agentLog.append(row);
  if (follow || kind === 'owner') row.scrollIntoView({ block: 'nearest' });
}
function setBusy(on) {
  agentBusy = on;
  if (!on) { panelTaskId = null; agentPauseBtn.hidden = true; }
  term.classList.toggle('busy', on);
  stopBtn.disabled = false;
  syncStop();
  syncAgentInput();
}
const syncStop = () => { stopBtn.hidden = !agentBusy && !paused.length; };
// Main aborts the run and settles any open confirm with "no"; the run's own result then says "stopped".
function stopRun() {
  if (!agentBusy) return;
  clearConfirm(); stopBtn.disabled = true; syncAgentInput();
  call(epoch.agent.stop?.());
}
// The bar's controls and its draft all belong to the same selected task.
stopBtn.onclick = () => {
  if (!paused.length) return stopRun();
  if (handTaskId) call(epoch.takeover.stop(handTaskId)).then(r => { if (!r.ok) echo(errText(r)); });
};

// Setup problems say what to do in the bar instead of opening an empty panel.
const SETUP = new Set(['no-key', 'no-model', 'no-page', 'incognito']);   // incognito: AI is off in this window (25.4)
// kind: 'ask' | 'do' | 'tldr'
document.getElementById('openLab').onclick=()=>call(epoch.lab.open());
document.getElementById('agentLab').onchange=e=>panel.classList.toggle('lab-on',e.target.checked);
// §166: /tldr and /ask answers take follow-ups in a small field; Lab and Files belong to /do only.
let agentThread = [];
const agentPast = document.getElementById('agentPast'), agentFollow = document.getElementById('agentFollow'), agentFollowInput = document.getElementById('agentFollowInput');
// A correction belongs to this task. A queued question is a separate
// exchange. Show pending questions until sent and keep failed drafts inert.
const pendingFollow = [], returnedFollow = [];
const agentSubmit = $('#agentSubmit'), agentQueue = $('#agentQueue');
let agentTurn = Date.now();
function syncAgentInput() {
  const running = agentBusy && panel.dataset.kind === 'do';
  const label = running ? pending ? 'Decline & steer' : 'Steer' : agentBusy ? 'Queue' : 'Send';
  const question = running ? pending ? 'Give a different instruction' : 'Steer this task' :
    agentBusy ? 'Queue a follow-up' : panel.dataset.kind === 'do' ? 'Continue the task' : 'Ask a follow-up';
  const mode = panel.dataset.kind === 'do' ? 'Task' : panel.dataset.kind === 'tldr' ? 'Summary' : 'Question';
  const state = agentBusy ? stopBtn.disabled ? 'Stopping' : pending ? 'Waiting for you' : agentFollow.hidden ? 'Planning' : panel.dataset.kind === 'do' ? 'Working' :
    panel.dataset.kind === 'tldr' ? 'Reading' : 'Thinking' : mode;
  if ($('#agentState').textContent !== state) $('#agentState').textContent = state;
  panel.classList.toggle('working-now', agentBusy);
  panel.classList.toggle('waiting', !!pending);
  $('#agentEarlier').hidden = !agentPast.childElementCount;
  agentSubmit.textContent = label;
  agentSubmit.title = label + ' (Enter)';
  agentFollowInput.placeholder = question;
  agentFollowInput.setAttribute('aria-label', question);
  const drafting = !!agentFollowInput.value.trim();
  agentSubmit.disabled = !drafting || agentBusy && stopBtn.disabled;
  for (const edit of agentQueue.querySelectorAll('.edit')) edit.disabled = drafting;
}
function showFollowQueue() {
  agentQueue.replaceChildren();
  for (const list of [pendingFollow, returnedFollow]) list.forEach((text, index) => {
    const row = el('li'), label = el('span', 'when', list === pendingFollow ? 'Queued' : 'Draft');
    const body = el('span', 'draft', text), edit = el('button', 'btn quiet edit', 'Edit'), remove = el('button', 'btn quiet remove', '×');
    body.dir = 'auto'; body.title = text;
    edit.type = remove.type = 'button';
    remove.title = 'Remove'; remove.setAttribute('aria-label', 'Remove ' + label.textContent.toLowerCase() + ' question ' + (index + 1));
    const take = () => {
      list.splice(index, 1);
      showFollowQueue();
      agentFollowInput.focus();
    };
    edit.onclick = () => {
      if (agentFollowInput.value.trim()) return;
      agentFollowInput.value = text;
      take();
      agentFollowInput.setSelectionRange(text.length, text.length);
    };
    remove.onclick = take;
    row.append(label, body, edit, remove);
    agentQueue.append(row);
  });
  agentQueue.hidden = !agentQueue.childElementCount;
  syncAgentInput();
}
function restoreFollow(texts) {
  for (const text of texts) {
    if (!agentFollowInput.value) agentFollowInput.value = text;
    else returnedFollow.push(text);
  }
  showFollowQueue();
}
agentFollowInput.addEventListener('input', syncAgentInput);
agentFollowInput.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (!e.repeat) agentFollow.requestSubmit();
});
agentFollow.addEventListener('submit', async e => {
  e.preventDefault();
  const text = agentFollowInput.value.trim();
  if (!text || agentFollow.hidden || agentBusy && stopBtn.disabled) return;
  agentFollowInput.value = '';
  syncAgentInput();
  agentFollowInput.focus();
  const turn = agentTurn;
  const kind = panel.dataset.kind === 'do' ? 'do' : 'ask';
  if (agentBusy && kind === 'do') {
    const result = await call(epoch.agent.steer(text, turn));
    if (result.ok) { if (turn === agentTurn) note('owner', text); return; }
    // A reply ending in the meantime must not turn a correction into a new run.
    restoreFollow([text]);
    echo(result.error === 'not-running' ? 'Task finished · draft kept' : errText(result));
    return;
  }
  if (agentBusy) { pendingFollow.push(text); showFollowQueue(); }
  else agent(kind, text, true);
});
async function agent(kind, text, follow = false) {
  if (agentBusy) return echo(ERR.busy);
  if(kind==='lab'){document.getElementById('agentLab').checked=true;panel.classList.add('lab-on');kind='do';}
  agentTurn++;
  panel.dataset.kind = kind; agentFollow.hidden = false;
  setBusy(true);
  if (follow && agentThread.length) {   // the answer on screen moves up into the thread
    const last = agentThread.at(-1), row = el('div', 'exchange');
    row.append(el('p', 'pq', last.q), el('div', 'answer', last.a)); agentPast.append(row);
  } else { agentThread = []; agentPast.replaceChildren(); }
  $('#agentEarlier').open = false;
  agentQ.textContent = kind === 'tldr' ? 'Summarise this page' : text;
  agentQ.scrollTop = 0;
  agentLog.replaceChildren(); clearConfirm();
  const wait = el('p', 'thinking'); wait.append(el('i', 'led'), kind === 'do' ? 'Working…' : kind === 'tldr' ? 'Reading…' : 'Thinking…');
  agentOut.replaceChildren(wait);
  showPanel();
  const r = await call(kind === 'do' ? epoch.agent.do(text,document.getElementById('agentLab').checked,false,agentThread.slice(-4),agentTurn) : kind === 'tldr' ? epoch.agent.tldr() : epoch.agent.ask(text, agentThread.slice(-4)));
  if (r.unread?.length) pendingFollow.unshift(...r.unread);
  setBusy(false); clearConfirm();   // main has settled any confirm by now
  agentOut.replaceChildren();
  if (!r.ok && pendingFollow.length) restoreFollow(pendingFollow.splice(0));
  if (!r.ok && SETUP.has(r.error)) {
    if (follow) restoreFollow([text]);
    if (agentFollowInput.value || returnedFollow.length) agentOut.append(el('p', 'err', sentence(errText(r))));
    else { closePanel(); echo(errText(r), 4500); }
    return r;
  }
  if (r.error === 'stopped') {
    if (panel.hidden) { echo(ERR.stopped); return r; }   // stopped from the bar with the panel closed: say it there
    // main logs "stopped" before it answers, but Electron does not order that event against the reply: add it here if it lags
    if (agentLog.lastChild?.textContent !== 'Stopped') note('info', ERR.stopped);
    offerReplay(r);
    return r;
  }
  if (!r.ok) agentOut.append(el('p', 'err', sentence(errText(r))));
  else {
    const box = el('div', 'answer'); box.append(...(kind === 'ask' && r.sources ? citedNodes(String(r.answer || ''), r.sources) : [String((kind === 'do' ? r.summary : r.answer) || 'Done')])); agentOut.append(box); // §205
    if (r.summary || r.answer) { agentThread.push({ q: kind === 'tldr' ? 'Summarise this page.' : String(text).slice(0, 2000), a: (r.summary || r.answer).slice(0, 12000) }); agentFollow.hidden = false; }
    for (const d of r.docs || []) { const a = el('a', 'agent-doc', '▤ ' + d.title); a.href = 'epoch://docs/' + d.id; a.onclick = e => { e.preventDefault(); call(epoch.docs.open(d.id)).then(r => { if (!r.ok) echo(errText(r)); }); }; agentOut.append(a); }
    const n = Array.isArray(r.steps) ? r.steps.length : Number(r.steps) || 0;
    const meta = [kind === 'do' && n ? n + (n === 1 ? ' step' : ' steps') : '', r.spend ? spendText(r.spend) : typeof r.usd === 'number' ? money(usdOf(r.usd)) : ''].filter(Boolean);
    if (meta.length) agentOut.append(el('p', 'meta', meta.join(' · ')));
  }
  if (kind === 'do' && r.receipt && typeof r.receipt === 'object') {
    agentOut.append(receiptOf(r.receipt)); // §203
    offerReplay(r);
  }
  if (pendingFollow.length) {
    const next = pendingFollow.shift();
    showFollowQueue();
    return agent(kind === 'do' ? 'do' : 'ask', next, true);
  }
  loadUsage();   // the run's spend, in case no usage:update arrived
  showPanel();   // reopen if it was closed mid-run: the answer was asked for
  return r;
}

/** §206: /rehearse: the plan as an editable storyboard; Run sends the goal with the edited steps to /do. */
async function rehearse(goal) {
  if (agentBusy) return echo(ERR.busy);
  panel.dataset.kind = 'do'; agentFollow.hidden = true; agentThread = []; agentPast.replaceChildren(); setBusy(true);
  agentQ.textContent = '/rehearse ' + goal; agentLog.replaceChildren(); clearConfirm();
  const wait = el('p', 'thinking'); wait.append(el('i', 'led'), 'Planning…'); agentOut.replaceChildren(wait); showPanel();
  const r = await call(epoch.agent.plan(goal));
  setBusy(false); agentOut.replaceChildren();
  if (!r.ok) { if (SETUP.has(r.error)) { closePanel(); echo(errText(r), 4500); } else if (r.error !== 'stopped') agentOut.append(el('p', 'err', sentence(errText(r)))); return r; }
  const board = el('ol', 'storyboard');
  for (const step of r.steps.slice(0, 10)) { const li = el('li', null, String(step)); li.contentEditable = 'plaintext-only'; li.spellcheck = false; board.append(li); }
  const run = el('button', 'btn lead', 'Run'), cancel = el('button', 'btn quiet', 'Cancel'), row = el('div', 'storyboard-actions');
  run.type = cancel.type = 'button';
  run.onclick = () => { const steps = [...board.children].map(li => li.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 12); agent('do', goal + '\n\nFollow this plan, and adapt when a step does not fit:\n' + steps.map((t, i) => (i + 1) + '. ' + t).join('\n')); };
  cancel.onclick = () => closePanel();
  row.append(run, cancel); agentOut.append(board, row); run.focus();
  return r;
}
/** §205: an answer as text with each checked citation [n "words"] drawn as a link that finds those words on that page. */
function citedNodes(text, links) {
  const out = [], re = /\[(\d{1,2})(?:\s+"([^"\n]{3,160})")?\]/g; let at = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(document.createTextNode(text.slice(at, m.index)));
    const url = links && links[m[1]];
    const quote = m[2];
    if (url && quote) { const b = el('button', 'cite', '[' + m[1] + ']'); b.type = 'button'; b.title = '“' + quote + '”'; b.onclick = () => call(epoch.cite.jump(url, quote)).then(r => { if (!r.ok) echo(errText(r)); }); out.push(b); }
    else out.push(document.createTextNode('[' + m[1] + ']'));
    at = re.lastIndex;
  }
  if (at < text.length) out.push(document.createTextNode(text.slice(at)));
  return out;
}
function offerReplay({ runId, receipt }) {
  const count = receipt?.recordedTabs;
  if (!count) return;
  const button = el('button', 'btn replay-result', count === 1 ? 'Replay task' : 'Replay ' + count + ' tabs');
  button.onclick = async () => {
    button.disabled = true;
    const result = await call(epoch.agent.replay(runId));
    button.disabled = false;
    if (!button.isConnected) return;
    if (result.ok) closePanel();
    else {
      if (result.error === 'unavailable') button.remove();
      echo(result.message || 'Couldn’t open replay', 3500);
    }
  };
  agentOut.append(button);
}
/** §203: what a /do run did, as plain lines: where it went, what it typed or signed into, the cards answered. */
function receiptOf(x) {
  const list = el('ul', 'receipt'), n = (k, one, many) => k === 1 ? one : k + ' ' + many;
  const sites = (Array.isArray(x.sites) ? x.sites : []).map(String);
  const rows = [
    sites.length ? 'Visited ' + sites.join(', ') + (x.moreSites > 0 ? ' and ' + x.moreSites + ' more' : '') : 'Visited no other site',
    [x.typed > 0 ? 'Typed into ' + n(x.typed, '1 field', 'fields') : 'Typed nothing', ...(Array.isArray(x.signedIn) && x.signedIn.length ? ['signed in on ' + x.signedIn.map(String).join(', ')] : [])].join(' · '),
    x.allowed || x.declined ? [x.allowed ? n(x.allowed, '1 card allowed', 'cards allowed') : '', x.declined ? n(x.declined, '1 declined', 'declined') : ''].filter(Boolean).join(' · ') : 'No cards asked'
  ];
  list.append(...rows.map(t => el('li', null, t)));
  return list;
}
const VERB = { form: 'Fill', click: 'Click', type: 'Type into', navigate: 'Go to', login: 'Sign in on', install: 'Install' };
function answer(ok) {
  const req = pending; if (!req || (ok && performance.now() - pendingAt < 400)) return;
  clearConfirm();
  call(epoch.agent.confirmReply(req.id, ok));
  if (ok) note('info', 'Allowed · ' + (VERB[req.action] || req.action) + ' ' + req.target);   // a "no" is logged by the agent
  if (!panel.hidden) panel.focus();
}
$('#allow').onclick = () => answer(true);
$('#deny').onclick = () => answer(false);
$('#agentClose').onclick = closePanel;
confirmEl.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.target.id === 'deny') return;
  e.preventDefault();
  if (!e.repeat && performance.now() - pendingAt > 400) answer(true);   // an Enter already on its way while typing is not a yes
});

// ---------- takeover (17.6, 17.13): pause, see, hand back ----------
// Tasks are this profile's pausable AI tasks (Epoch's /do run, each approved outside agent). The shell only shows their
// state and sends the owner's choices; main decides everything. Nothing here ever hands back by itself.
let keepTab = false, panelHeld = false, epochPaused = false;
const setKeep = on => { keepTab = on; keepTabBtn.setAttribute('aria-pressed', String(on)); };
const ownersOf = list => [...new Set(list.map(t => String(t.owner || 'The agent').slice(0, 60)))].join(', ');
const runningTask = $('#runningTask'), pausedTask = $('#pausedTask'), handDrafts = new Map();
let handTaskId = null, watchTaskId = null, panelTaskId = null;
function taskChoice(select, list, selected) {
  const task = list.find(t => t.id === selected) || list.find(t => t.ownerKind === 'agent') || list[0];
  select.hidden = list.length < 2;
  // Live step updates must not reset a native picker while it is open.
  if (list.length !== select.options.length || list.some((t,i) => select.options[i].value !== t.id)) {
    select.replaceChildren(...list.map(t => {
      const owner = (t.ownerKind === 'mcp' ? 'Outside · ' : '') + (t.owner || 'Epoch');
      const opt = el('option', null, [owner, t.label].filter(Boolean).join(' · '));
      opt.value = t.id;
      return opt;
    }));
  }
  if (task && select.value !== task.id) select.value = task.id;
  select.title = select.selectedOptions[0]?.textContent || '';
  return task;
}
pausedTask.onchange = () => renderTakeover(pausedTask.value);
const focusTask = $('#focusTask');
const taskLink = task => task?.returnTo === 'bar' || task?.returnTo === 'chat';
const actionFor = task => task.review ? 'Review' : 'Steer';
const placeFor = task => task.returnTo === 'chat' ? 'Chat' : 'the address bar';
function updateTaskLink(task) {
  const available = !runningTask.hidden && taskLink(task);
  if (!available && document.activeElement === focusTask) (runningTask.hidden ? pauseBtn : runningTask).focus();
  focusTask.hidden = !available;
  if (available) {
    focusTask.textContent = actionFor(task) + ' in ' + placeFor(task);
    focusTask.dataset.target = task.id + ':' + (task.review || 0);
  } else delete focusTask.dataset.target;
}
runningTask.onchange = () => {
  runningTask.title = runningTask.selectedOptions[0]?.textContent || '';
  updateTaskLink(tasks.find(t => t.id === runningTask.value));
};
function setTasks(list) {
  if (!Array.isArray(list)) return;
  tasks = list.filter(t => typeof t?.id === 'string' && typeof t.state === 'string' && t.state !== 'ended');
  renderTakeover();
}
function renderTakeover(chosen = handTaskId) {
  const running = tasks.filter(t => t.state === 'running' && !t.idle), pausing = tasks.some(t => t.state === 'pausing');   // idle: an outside agent not acting now
  const was = paused.length > 0;
  paused = tasks.filter(t => t.state === 'paused');
  const on = paused.length > 0;
  // one Take over (its menu: pause, or show the agent what you do), Watch for a task in background tabs, the live step
  takeOverBtn.hidden = on || (!running.length && !pausing);
  takeOverBtn.disabled = !running.length;   // only "pausing": nothing left to pause
  takeOverBtn.textContent = running.length ? 'Take over' : 'Pausing · finishing the current step';
  if (takeOverBtn.hidden || takeOverBtn.disabled) closeTakeOverMenu();
  if (!takeOverMenu.hidden && !running.some(t => t.id === runningTask.value)) closeTakeOverMenu();
  const lead = running.find(t => t.id === panelTaskId) || running.find(t => t.ownerKind === 'agent') || running[0];
  const choices = running.filter(taskLink), attention = choices.filter(t => t.review);
  const preferred = attention[0] || (taskLink(lead) ? lead : choices[0]) || lead;
  updateTaskLink(taskChoice(runningTask, running, takeOverMenu.hidden ? preferred?.id : runningTask.value));
  const background = running.filter(t => t.ghosts?.length && !t.surfaced);
  const bg = background.find(t => t.ghosts.includes(ghostPeek)) || background.find(t => t === lead) || background[0];
  watchTaskId = bg?.id;
  watchBtn.hidden = on || !bg;
  const watching = !!bg && ghostPeek != null && bg.ghosts.includes(ghostPeek);
  const watchText = watching ? 'Stop watching' : 'Watch';
  watchBtn.querySelector('span').textContent = watchText;
  watchBtn.setAttribute('aria-label', watchText);
  watchBtn.title = watching ? 'Stop watching and return to your tab' : "Show the agent's background tab here, live · it keeps working";
  watchBtn.setAttribute('aria-pressed', String(watching));
  workingEl.hidden = on || !lead;
  workingEl.classList.toggle('here', running.some(t => t.tabs?.length));   // §451: in a tab of the owner's, in any space, not only in the background
  term.classList.toggle('agent-at-work', !workingEl.hidden);
  workingEl.querySelector('.wt').textContent = lead ? (typeof lead.step === 'string' && lead.step ? lead.step : 'Working') : '';
  workingEl.title = lead ? `${String(lead.owner || 'The agent').slice(0, 60)} · ${String(lead.label || '').slice(0, 120)}` : '';
  const choose = running.length > 1 && choices.length > 0;
  const action = workingEl.querySelector('.task-action');
  action.hidden = workingEl.disabled = !choices.length;
  action.textContent = choose ? (attention.length ? attention.length + ' waiting' : running.length + ' tasks') :
    taskLink(lead) ? actionFor(lead) : '';
  if (choose) {
    workingEl.setAttribute('aria-haspopup', 'menu');
    workingEl.setAttribute('aria-controls', takeOverMenu.id);
    workingEl.setAttribute('aria-expanded', String(!takeOverMenu.hidden));
  } else {
    if (!takeOverMenu.hidden && taskOpener === workingEl) closeTakeOverMenu();
    for (const attr of ['aria-haspopup', 'aria-controls', 'aria-expanded']) workingEl.removeAttribute(attr);
  }
  if (choices.length) {
    workingEl.dataset.target = choose ? 'choose' : lead.id + ':' + (lead.review || 0);
    const description = choose ? 'Choose a running task' : action.textContent + ' in ' + placeFor(lead);
    workingEl.title = [description, workingEl.title].filter(Boolean).join(' · ');
    workingEl.setAttribute('aria-label', workingEl.title);
  } else {
    delete workingEl.dataset.target;
    workingEl.removeAttribute('aria-label');
  }
  agentPauseBtn.hidden = !running.some(t => t.id === panelTaskId);
  // Epoch's own run paused: its panel (and any confirm card) gets out of the owner's way, and comes back at hand back.
  const dp = paused.some(t => t.id === panelTaskId);
  if (dp && !epochPaused && !panel.hidden) { panelHeld = true; clearConfirm(); panel.hidden = true; syncOverlay(); }
  if (!dp && epochPaused) { if (panelHeld && agentBusy) showPanel(); panelHeld = false; }
  epochPaused = dp;
  if (on && !was) {   // the strip takes row 2: whatever was half-typed in the box waits, a half-typed key is dropped
    leaveKeyMode(); leaveFind(); closeMenu();
    if (document.activeElement === cmd) cmd.blur();
  }
  const selected = taskChoice(pausedTask, paused, chosen);
  for (const id of handDrafts.keys()) if (!paused.some(t => t.id === id)) handDrafts.delete(id);
  if (handTaskId !== (selected?.id || null)) {
    if (paused.some(t => t.id === handTaskId)) handDrafts.set(handTaskId, { text: handNote.value, keepTab });
    handTaskId = selected?.id || null;
    const saved = handDrafts.get(handTaskId);
    handNote.value = saved?.text || ''; setKeep(!!saved?.keepTab);
    handDrafts.delete(handTaskId);
  }
  term.classList.toggle('paused', on); $('#takeover').hidden = !on;
  handNote.hidden = selected?.why === 'verification';
  stopBtn.title = on ? 'Stop ' + pausedTask.title : 'Stop the agent';
  syncStop();
  keepTabBtn.hidden = !selected?.surfaced;   // only while a ghost is out as a visible tab
  if (keepTabBtn.hidden) setKeep(false);
  // after "later" on a request card (or a pause from elsewhere) the agent's ghost is still hidden: one click brings it out
  showTabBtn.hidden = !selected?.ghosts?.length || selected.surfaced === true;
  handBackBtn.textContent = selected?.why === 'verification' ? 'Resume' : selected?.why === 'cap' ? 'Hand back · raises the cap' : selected?.why === 'steps' ? 'Hand back · +50 steps' : 'Hand back';
  if (!on || tkEcho) return;   // an echo holds the text until it times out
  const who = ownersOf([selected]), req = selected.why === 'request' && selected.reason ? selected : null;
  const off = selected.surfaced === true;   // a ghost view never shows dialogs (made so while hidden)
  const showing = paused.filter(t => t.mode === 'see');
  tkText.classList.toggle('recording', !!showing.length);
  tkText.replaceChildren(...(showing.length
    ? paused.length > 1 ? ['Showing actions', el('span', 'tk-detail', ' to ' + ownersOf(showing) + ' · never passwords')] :
      ['Paused · ', el('b', null, ownersOf(showing)), ' sees what you do · never passwords']
    : selected.why === 'verification' ? ['Needs you · ', el('b', null, selected.reason || 'Verification')]
    : req ? ['Paused · ', el('b', null, String(req.owner || 'The agent').slice(0, 60)), ' ' + (typeof req.needs === 'string' ? req.needs : 'Needs you · ' + req.reason).slice(0, 220)]
      : paused.length > 1 ? [off ? 'Site alerts off' : 'Paused'] : ['Paused · you’re driving · ', el('b', null, who)]),
    ...(off && (paused.length === 1 || showing.length || req || selected.why === 'verification') ? [el('span', 'tk-detail', ' · site alerts off here')] : []));
  tkText.title = [tkText.textContent, pausedTask.title].filter(Boolean).join(' · ');
}
// mode 'pause' | 'see'; no taskId = every running task of this profile
async function pauseTasks(mode, taskId) {
  const r = await call(epoch.takeover.pause(mode, taskId));
  if (!r.ok) return echo(r.error === 'not-found' ? 'Nothing is running' : errText(r));
  setTasks(r.tasks);
}
// A step can change under the pointer. A press on an old task or approval
// must never open the replacement on release.
for (const button of [workingEl, focusTask]) {
  let pressed = null;
  button.onpointerdown = () => { pressed = button.dataset.target; };
  button.onpointercancel = () => { pressed = null; };
  button.onkeydown = e => { if (!e.repeat && (e.key === 'Enter' || e.key === ' ')) pressed = button.dataset.target; };
  button.onclick = async e => {
    const target = button.dataset.target;
    const valid = target && (pressed === target || (!e.detail && pressed === null));
    pressed = null;
    if (!valid) return;
    if (target === 'choose') {
      if (!takeOverMenu.hidden) closeTakeOverMenu();
      else openTakeOverMenu(workingEl);
      return;
    }
    const [taskId, review] = target.split(':');
    closeTakeOverMenu();
    const r = await call(epoch.takeover.focus(taskId, Number(review)));
    if (!r.ok) echo(r.error === 'not-found' ? 'Task changed. Try again.' : errText(r));
  };
}
let taskOpener;
function openTakeOverMenu(opener = takeOverBtn) {
  taskOpener = opener;
  takeOverMenu.setAttribute('aria-label', opener === workingEl ? 'Running tasks' : 'Take over');
  if (workingEl.hasAttribute('aria-controls')) workingEl.setAttribute('aria-expanded', 'true');
  closeSuggest(); closeProfileMenu(); closeStartPanel(); closeShield(); closeTabSearch();
  takeOverMenu.hidden = false; takeOverBtn.setAttribute('aria-expanded', 'true'); syncOverlay();
  (runningTask.hidden ? pauseBtn : runningTask).focus();
}
function closeTakeOverMenu() {
  if (takeOverMenu.hidden) return;
  const had = takeOverMenu.contains(document.activeElement);
  takeOverMenu.hidden = true; takeOverBtn.setAttribute('aria-expanded', 'false'); syncOverlay();
  if (workingEl.hasAttribute('aria-controls')) workingEl.setAttribute('aria-expanded', 'false');
  if (had && !takeOverBtn.hidden) (taskOpener === workingEl && !workingEl.disabled ? workingEl : takeOverBtn).focus();
  taskOpener = null;
}
takeOverBtn.onclick = () => (takeOverMenu.hidden ? openTakeOverMenu() : closeTakeOverMenu());
takeOverMenu.addEventListener('keydown', e => {
  if (e.target === runningTask) return;
  const items = [focusTask, pauseBtn, seeBtn].filter(b => !b.hidden), i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
});
function takeSelected(mode) {
  const id = runningTask.value;
  closeTakeOverMenu();
  if (id) pauseTasks(mode, id);
}
pauseBtn.onclick = () => takeSelected('pause');
seeBtn.onclick = () => takeSelected('see');
watchBtn.onclick = async () => {
  if (!watchTaskId) return;
  const on = watchBtn.getAttribute('aria-pressed') !== 'true';
  const r = await call(epoch.takeover.watch(watchTaskId, on));
  if (!r.ok) echo(errText(r), 4000);
};
agentPauseBtn.onclick = () => {
  if (panelTaskId && !agentPauseBtn.hidden) pauseTasks('pause', panelTaskId);
};
keepTabBtn.onclick = () => setKeep(!keepTab);
showTabBtn.onclick = async () => {
  const t = paused.find(x => x.id === handTaskId && x.ghosts?.length && x.surfaced !== true);
  if (!t) return;
  const r = await call(epoch.takeover.show(t.id));
  if (!r.ok) echo(errText(r), 4000);
};
handBackBtn.onclick = async () => {
  const taskId = handTaskId;
  if (!taskId || handBackBtn.disabled) return;
  const note = handNote.hidden ? '' : handNote.value.trim();
  if (KEYISH.test(note)) { handNote.value = ''; return echo(ERR['key-in-text'], 4000); }   // sent nowhere
  handBackBtn.disabled = handNote.readOnly = true;
  const r = await call(epoch.takeover.handBack({ taskId, note, keepTab }));
  handBackBtn.disabled = handNote.readOnly = false;
  if (!r.ok) return echo(r.error === 'not-found' ? 'Nothing is paused' : errText(r), 4000);
  handDrafts.delete(taskId);
  if (taskId === handTaskId) { handNote.value = ''; setKeep(false); }
};
epoch.on('takeover:update', d => setTasks(d?.tasks));

// ---------- start page panel (17.8.3): the start page's controls, shown from its own button on the home tab ----------
let sp = null;   // the last startpage:get answer ({prefs, options}) or {error}; null while loading
// Rows keep the start page command keys while displaying sentence case labels.
const SP_ROWS = [['time', 'Time'], ['weather', 'Weather'], ['car', 'Car'], ['pull', 'Cursor'], ['speed', 'Speed'], ['depth', 'Depth'],
  ['dot', 'Dot size'], ['force', 'Replay drive'], ['accent', 'Accent']];
const SP_TITLE = { time: '/time · the scene’s time of day', weather: '/weather', car: '/car · the car on the road', pull: '/pull · how the dots follow the cursor',
  force: 'Always play the full drive, even when repeated', dot: 'The size of the dots' };
const HEX = /^#[0-9a-f]{3,8}$/i;
const isRange = o => !!o && [o.min, o.max, o.step].every(Number.isFinite) && o.max > o.min && o.step > 0;
function spButton(cls, k, v, label, on) {
  const b = el('button', cls, label); b.type = 'button'; b.dataset.k = k; b.dataset.v = String(v); b.spValue = v;
  if (on != null) b.setAttribute('aria-pressed', String(on));
  return b;
}
function renderStart() {
  if (startPanel.hidden) return;
  const f = document.activeElement, again = startPanel.contains(f) && f.dataset.k ? [f.dataset.k, f.dataset.v] : null;
  const prefs = sp?.prefs && typeof sp.prefs === 'object' ? sp.prefs : {}, o = sp?.options && typeof sp.options === 'object' ? sp.options : null;
  const cur = sp?.current && typeof sp.current === 'object' ? sp.current : {};
  const shown = k => (prefs[k] != null ? prefs[k] : cur[k] ?? null);   // the owner's choice, else what the scene shows now
  const rows = [];
  const row = (k, label, ...ctl) => {
    const v = el('div', 'v'); v.append(...ctl);
    const l = el('span', 'l', label); if (SP_TITLE[k]) l.title = SP_TITLE[k];
    const n = el('div', 'sp-row'); n.append(l, v);
    if (k === 'showInBar') return rows.push(n);
    const reset = n.appendChild(spButton('sp-reset', k, null, 'Reset'));   // back to the page's own default
    if (prefs[k] == null) reset.style.visibility = 'hidden';   // keeps the rows aligned; not focusable while hidden
    reset.title = 'Use the start page’s own ' + label;
    rows.push(n);
  };
  for (const [k, label] of o ? SP_ROWS : []) {
    if (k === 'force') row(k, label, spButton('sp-chip', k, true, 'On', shown('force') === true), spButton('sp-chip', k, false, 'Off', shown('force') === false));
    else if (k === 'accent') {
      const cs = Array.isArray(o.accents) ? o.accents.filter(c => typeof c === 'string' && HEX.test(c)) : [];
      const a = String(shown('accent') || '').toLowerCase();
      if (cs.length) row(k, label, ...cs.map(c => { const b = spButton('sw', k, c, '', a === c.toLowerCase()); b.style.background = c; b.setAttribute('aria-label', 'Accent ' + c); return b; }));
    } else if (Array.isArray(o[k])) {
      const vs = o[k].filter(v => typeof v === 'string');
      if (vs.length) row(k, label, ...vs.map(v => spButton('sp-chip', k, v, sentence(v), shown(k) === v)));
    } else if (isRange(o[k])) {
      const r = o[k], mine = Number.isFinite(prefs[k]) ? prefs[k] : null, now = mine ?? (Number.isFinite(cur[k]) ? cur[k] : null), inp = el('input');
      inp.type = 'range'; inp.min = r.min; inp.max = r.max; inp.step = r.step; inp.dataset.k = k; inp.dataset.v = 'range';
      inp.value = now ?? (r.min + r.max) / 2; inp.setAttribute('aria-label', label);
      const num = el('span', mine == null ? 'num unset' : 'num', now == null ? 'Default' : String(now));   // muted: the page's own value
      if (mine == null && now != null) num.title = 'The start page’s own';
      inp.oninput = () => { num.textContent = inp.value; num.className = 'num'; };
      inp.onchange = () => setPref(k, Number(inp.value));
      row(k, label, inp, num);
    }
  }
  const on = srcs.get('start-page')?.on === true;
  const sw = el('input', 'switch');   // the same on/off switch as Settings › Profiles › lock
  sw.type = 'checkbox'; sw.checked = on; sw.dataset.k = 'showInBar'; sw.dataset.v = 'switch';
  sw.setAttribute('role', 'switch'); sw.setAttribute('aria-label', 'Show /time, /weather, /car and /pull in the / menu');
  sw.onchange = () => setPref('showInBar', sw.checked);
  row('showInBar', 'Show in bar', sw);
  startBody.replaceChildren(...(sp?.error ? [el('p', 'msg', sp.error)] : !sp ? [el('p', 'msg', 'Reading the start page…')]
    : !o ? [el('p', 'msg', 'Open a home tab to load controls')] : []), ...rows);
  $('#startFoot').textContent = '';
  if (again) [...startBody.querySelectorAll('[data-k]')].find(n => n.dataset.k === again[0] && n.dataset.v === again[1])?.focus();
}
async function setPref(key, value) {
  const r = await call(key === 'showInBar' ? epoch.sources.set('start-page', value) : epoch.startPage.set(key, value));
  if (!r.ok) { renderStart(); return echo(errText(r), 4000); }
  if (key === 'showInBar') return setSources(r.sources);
  if (sp?.prefs && r.prefs && typeof r.prefs === 'object') sp.prefs = r.prefs;
  if (sp && r.current && typeof r.current === 'object') sp.current = r.current;
  renderStart();
}
startBody.addEventListener('click', e => { const b = e.target.closest('button[data-k]'); if (b) setPref(b.dataset.k, b.spValue); });
async function openStartPanel() {
  const theme = await call(epoch.themes.get());
  if (theme.theme !== 'city') return call(epoch.settings.open('looks'));
  if (!panel.hidden && !agentBusy && !pending) closePanel();
  closeMenu(); closeList(); closeProfileMenu(); closeTabSearch();
  startPanel.hidden = false; syncOverlay();
  sp = null; renderStart();
  await loadStart();
}
/** Reads the panel's state again (open only): the owner's prefs, the options and what the scene shows now. */
async function loadStart() {
  if (startPanel.hidden) return;
  const r = await call(epoch.startPage.get());
  if (startPanel.hidden) return;
  sp = r.ok ? { prefs: r.prefs, options: r.options, current: r.current } : { error: errText(r) };
  if (r.ok && typeof r.showInBar === 'boolean') srcs.set('start-page', { ...srcs.get('start-page'), on: r.showInBar });
  renderStart();
}
function closeStartPanel() {
  if (startPanel.hidden) return;
  startPanel.hidden = true; clearAfterExit(startBody, startPanel); syncOverlay();
}
$('#startClose').onclick = closeStartPanel;
epoch.on('startpage:update', d => {
  if (!sp?.prefs || !d?.prefs || typeof d.prefs !== 'object') return;
  sp.prefs = d.prefs;
  if (d.current && typeof d.current === 'object') sp.current = d.current;   // the scene changed (a home tab loaded)
  renderStart();
});
epoch.on('sources:update', d => setSources(d?.sources));

// ---------- profile badge (17.13): this window's profile; the menu switches, adds and manages ----------
let profiles = [];
const COLOR = /^#[0-9a-f]{6}$/i;
const paint = (n, c) => { if (COLOR.test(c)) n.style.background = c; return n; };
function setProfiles(d) {
  if (!Array.isArray(d?.profiles)) return;
  profiles = d.profiles.filter(p => typeof p?.id === 'string' && typeof p.name === 'string')
    .map(p => ({ id: p.id, name: p.name.slice(0, 64), color: p.color, locked: p.locked === true, open: p.open === true, current: p.current === true || p.id === d.current }));
  renderBadge();
  if (!profileMenu.hidden) renderProfileMenu();
}
// pass D1 (25.4): an incognito window's state; its own pseudo-profile is never in the list, so the badge says "incognito"
let incog = { on: false, ai: false, parent: null };
function setIncognito(d) {
  if (typeof d?.incognito !== 'boolean') return;
  if (d.incognito !== incog.on || (d.ai === true) !== incog.ai) closeCommands();
  const p = d.parent;
  incog = { on: d.incognito, ai: d.ai === true,
    parent: typeof p?.id === 'string' && typeof p.name === 'string' ? { id: p.id, name: p.name.slice(0, 64), color: p.color } : null };
  document.documentElement.classList.toggle('incognito', incog.on);
  tsArchiveBtn.hidden = incog.on;
  ghostsBtn.hidden = incog.on && !incog.ai;
  renderBadge();
  if (!profileMenu.hidden) renderProfileMenu();
}
function renderBadge() {
  const me = profiles.find(p => p.current), who = incog.on ? incog.parent : me;
  profileBtn.hidden = !me && !incog.on;
  if (profileBtn.hidden) return;
  const name = incog.on ? 'incognito' : me.name;
  profileBtn.querySelector('.pn').textContent = name.length > 12 ? name.slice(0, 11) + '…' : name;
  paint(profileBtn.querySelector('.pdot'), who?.color);
  profileBtn.title = incog.on ? 'Incognito' + (who ? ' · ' + who.name : '') : 'Profile · ' + me.name + ' · click to switch';
}
function renderProfileMenu() {
  const focused = profileMenu.contains(document.activeElement) ? document.activeElement.closest('li')?.dataset : null;
  const item = (data, cls, ...kids) => {
    const li = el('li', cls), b = el('button'); b.type = 'button'; b.append(...kids); li.append(b);
    Object.assign(li.dataset, data);
    return li;
  };
  const settings = item({ act: 'settings' }, '', el('span', 'n', 'Settings'));
  let rows;
  // incognito: the AI switch and the way back to its profile, including its normal settings
  if (incog.on) {
    const ai = item({ act: 'ai' }, '', el('span', 'n', 'AI in this window'), el('i', 'mswitch'));
    ai.firstChild.setAttribute('role', 'switch'); ai.firstChild.setAttribute('aria-checked', String(incog.ai));
    const back = incog.parent ? [item({ id: incog.parent.id }, 'sep', paint(el('i', 'pdot'), incog.parent.color), el('span', 'n', 'Open ' + incog.parent.name))] : [];
    rows = [ai, ...back, settings];
  } else rows = [...profiles.map(p => {
    const li = item({ id: p.id }, p.current ? 'current' : '', paint(el('i', 'pdot'), p.color), el('span', 'n', p.name),
      el('span', 's', p.current ? 'This window' : p.locked ? 'Locked' : p.open ? 'Open' : ''));
    if (p.current) li.setAttribute('aria-current', 'true');
    return li;
  }), item({ act: 'incognito' }, 'sep', el('span', 'n', 'New incognito window')),
  item({ act: 'new' }, '', el('span', 'n', 'New profile')), item({ act: 'manage' }, '', el('span', 'n', 'Manage profiles…')), settings];
  profileMenu.replaceChildren(...rows);
  if (focused) rows.find(li => li.dataset.id === focused.id && li.dataset.act === focused.act)?.firstChild.focus();
}
function openProfileMenu() {
  closeSuggest(); closeStartPanel(); closeTabSearch();
  renderProfileMenu(); profileMenu.hidden = false; profileBtn.setAttribute('aria-expanded', 'true'); syncOverlay();
  profileMenu.querySelector('button')?.focus();
  call(epoch.profiles.list()).then(r => { if (r.ok) setProfiles(r); });
}
function closeProfileMenu() {
  if (profileMenu.hidden) return;
  const had = profileMenu.contains(document.activeElement);
  profileMenu.hidden = true; clearAfterExit(profileMenu); profileBtn.setAttribute('aria-expanded', 'false'); syncOverlay();
  if (had) profileBtn.focus();
}
profileBtn.onclick = () => (profileMenu.hidden ? openProfileMenu() : closeProfileMenu());
profileMenu.addEventListener('keydown', e => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = [...profileMenu.querySelectorAll('button')], i = items.indexOf(document.activeElement);
  items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
});
profileMenu.addEventListener('click', async e => {
  const li = e.target.closest('li'); if (!li) return;
  const { id, act } = li.dataset;
  if (act === 'ai') {   // a switch: the menu stays open
    const r = await call(epoch.incognito.setAi(!incog.ai));
    if (!r.ok) return echo(errText(r), 4000);
    incog.ai = r.ai === true; renderProfileMenu(); profileMenu.querySelector('[data-act="ai"] button')?.focus();
    return echo(incog.ai ? '✓ AI on in this window' : '✓ AI off in this window');
  }
  closeProfileMenu();
  if (act === 'settings') return openSettings();
  if (act === 'manage') return openSettings('profiles');
  if (act === 'incognito') return opener(() => epoch.incognito.open())();
  const r = await call(id ? epoch.profiles.open(id) : epoch.profiles.create({}));   // create also opens its window
  if (!r.ok) echo(errText(r), 4000);
});
epoch.on('profiles:update', setProfiles);
epoch.on('incognito:update', setIncognito);

// ---------- main → shell ----------
function onTabs() {
  if (findMode && activeId !== findTab) leaveFind();   // a tab switch ends the search
  renderStrip(); renderNav(); renderChat();

  if (bmSpace !== null && bmSpace !== space) {
    if (listKind === 'bookmarks') closeList();
    loadBookmarks();   // bookmarks are per space
  }
  if (tabs.some(t => t.isHome)) loadHomeCmds();
  if (!menu.hidden) renderMenu();
}
const syncVisualizerVisibility = () => epoch.visualizerVisibility?.(document.hidden);
document.addEventListener('visibilitychange', syncVisualizerVisibility);
syncVisualizerVisibility();
let pulseTab, fadingPulseTab;
epoch.on('viz:bar', value => {
  const next = tabNodes.get(value.id);
  if (fadingPulseTab && !value.fade) {
    fadingPulseTab.classList.remove('viz-fade');
    fadingPulseTab = null;
  }
  if (pulseTab && pulseTab !== next) {
    pulseTab.classList.toggle('viz-fade', value.fade === true);
    if (value.fade) fadingPulseTab = pulseTab;
    pulseTab.style.removeProperty('--viz-glow');
  }
  pulseTab = next;
  if (next) {
    next.classList.remove('viz-fade');
    const level = Math.min(1, Math.max(0, value.level));
    next.style.setProperty('--viz-glow', String(Math.min(1, 0.15 + level * 0.6 + (value.beat ? 0.4 : 0))));
  }
});
epoch.on('tabs:update', d => {
  document.documentElement.classList.toggle('fade-sleeping-tabs', d?.fadeSleepingTabs === true);
  tabs = Array.isArray(d?.tabs) ? d.tabs : []; activeId = d?.activeId ?? activeId;
  groupList = (Array.isArray(d?.groups) ? d.groups : []).filter(g => Number.isInteger(g?.id) && typeof g.name === 'string')
    .map(g => ({ id: g.id, name: g.name.slice(0, 40), color: g.color, collapsed: g.collapsed === true }));
  // 27.5: an update that takes the dragged tab or group away (or pins it) ends the drag; nothing is sent
  if (drag && (drag.gid ? !groupList.some(g => g.id === drag.gid) : !tabs.some(t => t.id === drag.id && !!t.pinned === drag.pinned))) cancelDrag();
  tabSearchChanged();
  if (typeof d?.space === 'string') space = d.space;
  spaceLabel = typeof d?.spaceLabel === 'string' ? d.spaceLabel : '';
  if (Array.isArray(d?.spaces)) spaces = d.spaces.filter(s => typeof s?.name === 'string')
    .map(s => ({ name: s.name, label: typeof s.label === 'string' && s.label ? s.label : s.name, tabs: Number(s.tabs) || 0 }));
  onTabs();
  if (listKind === 'spaces') renderList(spaceRows());
});
epoch.on('tab:active', d => { activeId = d?.id ?? activeId; onTabs(); loadMode(); });   // back from settings: the mode may have changed
epoch.on('ui:focus', d => {
  if (d?.target === 'new-tab') focusAddress(true);
  else if (d?.target === 'address') focusAddress();
  else if (d?.target === 'command') focusCmd(d.text);
  else if (d?.target === 'prompt') { const card = $('#prompt'); if (!card.hidden) card.querySelector('button[data-choice="no"]')?.focus(); }
  else if (d?.target === 'find') enterFind();
  else if (d?.target === 'tabs') openTabSearch(typeof d.text === 'string' ? d.text : '');   // the rail's search button (27.6)
  else if (d?.target === 'trail') window.epochTrail.open(d.text);   // §456: 'hold' while Back is still down in the rail
  else if (RAIL_ASKS.includes(d?.target)) document.getElementById(d.target).click();   // §451: its button is in the rail, its list opens here
});
epoch.on('agent:log', e => {
  if (e?.kind === 'focus') {
    if (agentBusy && !pending && !epochPaused && !agentFollow.hidden && !stopBtn.disabled &&
        e.turn === agentTurn && e.taskId === panelTaskId && panel.dataset.kind === 'do') {
      showPanel();
      agentFollowInput.focus();
    }
    return;
  }
  if (e?.kind === 'task' && agentBusy && e.turn === agentTurn && typeof e.taskId === 'string') {
    panelTaskId = e.taskId;
    renderTakeover();
    return;
  }
  if (agentBusy && typeof e?.text === 'string') note(['step', 'tool', 'info', 'error'].includes(e.kind) ? e.kind : 'info', e.text);
});
epoch.on('agent:confirm', req => {
  if (typeof req?.id !== 'string') return;
  if (req.settled) { if (pending?.id === req.id) clearConfirm(); return; }
  if (req.focus) { if (pending?.id === req.id) { showPanel(); $('#deny').focus(); } return; }
  answer(false);   // only one question at a time; an older one counts as no
  pending = req; pendingAt = performance.now();
  const leave = req.action === 'navigate', target = String(req.target);
  // Page-derived targets are already capped and scrubbed by the main-process permission boundary.
  $('#confirmWhat').replaceChildren((VERB[req.action] || String(req.action)) + ' ', el('b', null, leave ? target : '“' + target + '”'));
  if (req.question) $('#confirmWhat').textContent = sentence(String(req.question));
  $('#confirmWhy').textContent = req.reason ? sentence(String(req.reason)) : '';
  confirmEl.classList.toggle('leave', leave);
  // An approval arriving under the owner's keystrokes must not turn
  // Enter in a correction into Yes. A notification click still focuses No.
  confirmEl.hidden = false; syncAgentInput(); showPanel();
  if (document.activeElement !== agentFollowInput) confirmEl.focus();
  // main counts no answer within 60 s as no; drop the card at the same time
  pendingTimer = setTimeout(() => { if (pending === req) { clearConfirm(); note('info', 'No answer in 60 s'); } }, 60000);
});


// ---------- global keys and clicks ----------
// Esc, anywhere in the shell; the first match wins (contract 13.2, 14.10, 17.13). Leaving /key mode comes first.
// Esc never hands back and never stops a paused task: in the hand-back note it only blurs.
function onEscape() {
  menuCommand = null;
  if (floating()) return dismissAddress(true);
  if (unpickTabs()) return; // §190
  if (window.epochWave2?.closeCheat()) return;
  if (!$('#commandPopover').hidden) return closeCommands(true);
  if (document.activeElement === handNote) return handNote.blur();
  if (keyMode) return leaveKeyMode();
  if (shownPrompt) return replyPrompt(shownPrompt, shownPrompt.safe);
  if (findMode) return leaveFind();
  // in the bar with a list open or the text changed: the address comes back and the bar lets go
  if (document.activeElement === cmd && (!suggest.hidden || !menu.hidden || cmd.value !== (askMode ? '' : barText()))) {
    closeSuggest(); closeMenu(); cmd.blur(); return restoreBar(true);
  }
  if (!suggest.hidden) return closeSuggest();
  if (!tabSearch.hidden) return closeTabSearch();
  if (!profileMenu.hidden) return closeProfileMenu();
  if (!$('#phonePopover').hidden) return window.epochApps.closePhone();
  if ($('#imagePopover')?.hidden === false) return window.epochImages.close();
  if ($('#aiPopover')?.hidden === false) return window.epochAi.close();
  if (!$('#panelEditor').hidden) return window.epochPhaseA.closePanelEditor();
  if (!$('#quickSettings').hidden) return window.epochPhaseA.closeQuick();
  if (!shieldMenu.hidden) {
    if (!$('#siteReview').hidden) return $('#siteReviewCancel').click();
    if (!$('#siteClearConfirm').hidden) return $('#siteClearNo').click();
    return closeShield();
  }
  if (!takeOverMenu.hidden) return closeTakeOverMenu();
  if (!startPanel.hidden) return closeStartPanel();
  if (!menu.hidden) return closeMenu();
  if (!list.hidden) return closeList();
  if (pending) return answer(false);
  if (agentBusy && !paused.length) return stopRun();   // the panel stays open to show "stopped"
  if (!panel.hidden) return closePanel();
  document.activeElement?.blur();
}
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!e.isComposing) { e.preventDefault(); if (drag) cancelDrag(); else onEscape(); } return; }
  if (e.defaultPrevented) return;
  if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable(document.activeElement)) { e.preventDefault(); focusCmd('/'); }
});
// A press on the empty, transparent part of the overlay closes whatever hangs below the bar.
document.addEventListener('mousedown', e => {
  if (floating() && !addressFloat.contains(e.target)) dismissAddress(!e.target.closest('.bar'));
  if (!e.target.closest('#commandPopover,#commandButton')) closeCommands();
  if (!e.target.closest('.bar')) { closeMenu(); closeSuggest(); closeList(); closePanel(); closeStartPanel(); }
  if (!e.target.closest('.prof')) closeProfileMenu();
  if (!e.target.closest('#shieldMenu, #blocked')) closeShield();
  if (!e.target.closest('#phonePopover') && !e.target.closest('#siteSendPhone')) window.epochApps?.closePhone();
  if (!e.target.closest('#imagePopover')) window.epochImages?.close();
  if (!e.target.closest('#aiPopover')) window.epochAi?.close();
  if (!e.target.closest('#panelEditor')) window.epochPhaseA?.closePanelEditor();
  if (!e.target.closest('#quickSettings')) window.epochPhaseA?.closeQuick();
  if (!e.target.closest('.tkwrap, #working')) closeTakeOverMenu();
  if (!e.target.closest('#tabSearch, #tabSearchBtn')) closeTabSearch();
});

// ---------- start: pass-4 state that no tabs:update carries ----------
loadMode(); loadUsage(); loadBookmarks();
call(epoch.ghosts?.list()).then(r => { if (r.ok) renderGhosts(r.ghosts); });
// pass 4.5: this window's profile, which commands each source shows, and any task already running or paused
call(epoch.profiles?.list()).then(r => { if (r.ok) setProfiles(r); });
call(epoch.incognito?.state()).then(r => { if (r.ok) setIncognito(r); });   // pass D1
call(epoch.sources?.list()).then(r => { if (r.ok) setSources(r.sources); });
call(epoch.takeover?.list()).then(r => { if (r.ok) setTasks(r.tasks); });

// Pass 5a: core layout stays in trusted UI; no plugin script enters the shell.
const isRail = new URLSearchParams(location.search).has('rail'), isSplit = new URLSearchParams(location.search).has('split');
document.documentElement.classList.toggle('rail', isRail);
document.documentElement.classList.toggle('split', isSplit);
if(isRail)document.getElementById('tabs').setAttribute('aria-orientation','vertical');
// §451: side tabs on the Mac. The rail has the window's whole height and every control the top row had; Windows keeps that
// row, because its window buttons are in it. Buttons that only talk to main work here as they are; the rest ask the bar's view.
const RAIL_ASKS = ['space', 'blocked', 'profile', 'commandButton', 'dl', 'spend'];
const sideTabs = () => document.documentElement.classList.contains('side-tabs');
if (isRail && !windows) {
  document.documentElement.classList.add('side-tabs');
  const line = (cls, ...parts) => { const n = el('div', cls); n.append(...parts.map(p => typeof p === 'string' ? $('#' + p) : p)); return n; };
  $('.row1').append(line('rail-top', line('nav rail-head', 'railToggle', 'back', 'forward', 'reload'),
    line('rail-site', 'railAddress', 'localFile', 'pip', 'zoom', 'readerBook', 'blocked'), line('rail-space', 'space', 'spaceHome', 'ghosts'), 'exts', line('rail-new', 'newtab', 'tabSearchBtn')),
  $('#tabs'), line('rail-note', 'presentChip', 'teachRecord', 'translationOffer', $('.meter')), line('rail-foot', 'sidebarToggle', 'commandButton', 'dl', 'chat', 'profile'));
  $('.row1').addEventListener('click', e => {
    const id = e.target.closest('button')?.id;
    if (RAIL_ASKS.includes(id)) { e.stopImmediatePropagation(); call(epoch.ui.focus(id)); }
  }, true);
}
if(isRail||isSplit)window.addEventListener('keydown',e=>{if(e.key==='/'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!isEditable(document.activeElement)){e.preventDefault();e.stopImmediatePropagation();epoch.ui.focus('command','/');}},true);

// ---------- split view (25.5, 25.9) ----------
// The bar: the focused side's segment of the hairline, in window pixels (the bar spans the window).
epoch.on('split:update', d => {
  splitNow = d?.split && typeof d.split === 'object' ? d.split : null;   // 27.5: a dragged tab can drop on a pane
  const s = d?.split, side = s && (s.focused === 'left' || s.focused === 'right') ? s[s.focused] : null;
  splitMark.hidden = !(Number.isFinite(side?.x) && side.width > 0);
  if (!splitMark.hidden) { splitMark.style.left = side.x + 'px'; splitMark.style.width = side.width + 'px'; }
});
// ?split=1: this view is only the divider. Main makes it the 6 px gap, or the whole content frame while dragging,
// so there the ratio is clientX / innerWidth. Main clamps it (0.2-0.8, each pane at least 240 px).
if (isSplit) {
  const root = document.documentElement, div = $('#divider');
  let ratio = 0.5, dragging = false, x = null, frame = 0;
  const wide = () => innerWidth > 240;   // widened over the frame: two panes of 240 px or more
  const place = () => {
    div.style.left = dragging && wide() ? (x ?? ratio * innerWidth) + 'px' : '50%';
    div.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  };
  const end = event => {
    if (!dragging) return;
    // The release can be farther along than the last animation frame. Use
    // its position before the native view shrinks back to the 6 px divider.
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (event?.type === 'pointerup' && x != null && wide()) call(epoch.split.ratio(event.clientX / innerWidth));
    dragging = false; x = null; root.classList.remove('dragging');
    call(epoch.split.drag(false)); place();
  };
  addEventListener('pointerdown', e => {
    if (e.button !== 0 || dragging) return;
    dragging = true; root.classList.add('dragging'); root.setPointerCapture(e.pointerId);
    call(epoch.split.drag(true)); place();
  });
  addEventListener('pointermove', e => {
    if (!dragging) return;
    if (!(e.buttons & 1)) return end();   // the release was lost: never leave the frame covered
    if (!wide()) return;
    x = e.clientX; place();
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (dragging && x != null) call(epoch.split.ratio(x / innerWidth)); });
  });
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
  addEventListener('dblclick', () => call(epoch.split.ratio(0.5)));
  div.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); call(epoch.split.ratio(ratio + (e.key === 'ArrowLeft' ? -0.05 : 0.05))); }
  });
  addEventListener('resize', place);
  epoch.on('split:update', d => { if (Number.isFinite(d?.split?.ratio)) ratio = d.split.ratio; place(); });
  place();
}
function setLookLayout(l) {
  if (windows && l) l = { ...l, autoHide: false, position: 'top' };
  if (!l) return; const root = document.documentElement;
  if (!isRail && !isSplit && !new URLSearchParams(location.search).has('surface')) {
    const row = $('.row1'), field = $('.row2');
    placeAddress(l.verticalTabs === true);
    root.classList.toggle('side-tabs', l.verticalTabs === true && !windows);
    for (const [name, px] of [['--page-left', l.pageLeft], ['--page-right', l.pageRight], ['--rail-right', l.railRight]]) if (Number.isInteger(px)) root.style.setProperty(name, px + 'px');
    // move only on a real change: re-inserting the row blurs a focused #cmd on every layout:update
    if (l.verticalTabs === true) { if (field.nextElementSibling !== $('#newtab')) row.insertBefore(field, $('#newtab')); }
    else if (row.nextElementSibling !== field) row.after(field);
  }
  root.classList.toggle('bar-bottom', l.position === 'bottom'); root.classList.toggle('vertical-tabs', l.verticalTabs === true);
  if (typeof l.fullscreen === 'boolean') root.classList.toggle('win-fs', l.fullscreen);
  root.classList.toggle('compact', l.compact === true); root.classList.toggle('auto-hide', l.autoHide === true && !root.classList.contains('win-fs'));
  if (typeof l.revealed === 'boolean') root.classList.toggle('bar-hidden', !l.revealed);
  if (Number.isInteger(l.barHeight)) { root.style.setProperty('--bar-h',l.barHeight+'px'); const base=l.barHeight-(l.bookmarks?28:0),row1=l.verticalTabs?44:base<81?34:38,row2=l.verticalTabs?44:base-row1-1; root.style.setProperty('--row1-height',row1+'px'); root.style.setProperty('--row2-height',row2+'px'); root.style.setProperty('--term-height',Math.min(34,row2-8)+'px'); }
}
if (!isRail && !isSplit && !new URLSearchParams(location.search).has('surface'))
  new MutationObserver(syncBar).observe(bar, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });
const railToggle = $('#railToggle');
if (!isRail) railToggle.remove();
else railToggle.onclick = () => call(epoch.ui.collapseRail(!document.documentElement.classList.contains('rail-collapsed')));
epoch.on('layout:update', l => {
  setLookLayout(l);
  if (!isRail) return;
  document.documentElement.classList.toggle('rail-collapsed', l.railCollapsed);
  railToggle.setAttribute('aria-expanded', String(!l.railCollapsed));
  railToggle.setAttribute('aria-label', railToggle.title = l.railCollapsed ? 'Expand tabs' : 'Collapse tabs');
});
epoch.on('looks:update', l => { setLookLayout(l.layout); });
async function loadPluginCommands() { const r = await call(epoch.plugins.list()); if (r.ok) pluginCmds = r.commands || []; }
// a new start page brings its own commands: read them again (kept until the new list arrives; none open: read on the next one)
epoch.on('plugins:update', () => { loadPluginCommands(); if (homeCmds.length) call(epoch.home.state()).then(r => { if (r.ok) setHomeCmds(r.state); else if (r.error === 'no-home') homeCmds = []; }); call(epoch.sources.list()).then(r => {if(r.ok)setSources(r.sources);}); });
loadPluginCommands(); call(epoch.looks.get()).then(r => {if(r.ok)setLookLayout(r.layout);});
let transitionActive = false;
const skipTransition = document.createElement('button'); skipTransition.id='skipTransition'; skipTransition.className='tk'; skipTransition.textContent='Skip · Esc'; skipTransition.hidden=true; document.querySelector('.row2 .term').append(skipTransition);
skipTransition.addEventListener('click', () => epoch.transition.skip());
epoch.on('transition:update', d => {transitionActive=!!d.active;skipTransition.hidden=!transitionActive;});
window.addEventListener('keydown', e => {if(e.key==='Escape' && transitionActive){e.preventDefault();e.stopImmediatePropagation();epoch.transition.skip();}}, true);
const previewControls=document.createElement('span'); previewControls.id='pluginPreview';previewControls.className='preview-controls';previewControls.hidden=true;
for(const [label,apply] of [['Apply preview',true],['Discard',false]]){const b=document.createElement('button');b.className='tk';b.textContent=label;b.addEventListener('click',()=>epoch.plugins.resolvePreview(apply));previewControls.append(b);}
document.querySelector('.row2 .term').append(previewControls);
epoch.on('plugin:preview',d=>{previewControls.hidden=!d.active;});
let hideBarTimer;
// The bar's edge reveals it under ordinary auto-hide.
const edgeHides = () => !isSplit && !isRail && document.documentElement.classList.contains('auto-hide');
document.addEventListener('mouseenter',()=>{clearTimeout(hideBarTimer);if(edgeHides())epoch.ui.revealBar(true);});
document.addEventListener('mouseleave',()=>{if(edgeHides())hideBarTimer=setTimeout(()=>{if(edgeHides()&&!document.hasFocus())epoch.ui.revealBar(false);},500);});
window.addEventListener('blur',()=>{if(edgeHides())epoch.ui.revealBar(false);});
// §191: the vertical tab rail hides the same way, revealed while the pointer is on it
const railHides = () => isRail && document.documentElement.classList.contains('auto-hide');
let hideRailTimer;
document.addEventListener('mouseenter',()=>{clearTimeout(hideRailTimer);if(railHides())epoch.ui.revealRail(true);});
document.addEventListener('mouseleave',()=>{if(railHides())hideRailTimer=setTimeout(()=>{if(railHides())epoch.ui.revealRail(false);},500);});

async function loadDashboards(){const r=await call(epoch.dashboards.list());if(r.ok){dashboardCmds=r.dashboards.map(d=>({c:'/'+d.slug,d:'Open '+d.name+' dashboard',category:'Dashboards',source:'epoch',run:()=>epoch.dashboards.open(d.id)}));if(!menu.hidden)renderMenu();}}
epoch.on('dashboards:update',loadDashboards);epoch.on('watch:picked',r=>echo(r.ok?'✓ watch added to your dashboard':r.message||'Could not save the watch',4000));loadDashboards();

// Main selects a checked registry entry; the normal bar path keeps its validation and cards.
epoch.on('commands:execute', async ({ id, command }) => {
  let result;
  try {
    if (command === '/tweak') {
      openStartPanel();
      result = { ok: true };
    } else result = await run(command);
    if (!result) result = { ok: true };
  } catch {
    result = { ok: false, error: 'command' };
  }
  epoch.commands.result(id, result);
});

setAskMode(false, false);
call(epoch.commands.mode()).then(r => {
  if (r.ok && !modeChanges) setAskMode(r.mode === 'ask', false);
});

// ---------- Chrome extensions (ARCHITECTURE.md 31): pinned action buttons, the overflow menu, the store's Add to Epoch ----------
const extsEl = $('#exts'), extMenuBtn = $('#extMenu'), extAddBtn = $('#extAdd');
let extItems = [], extInstalled = [], extOk = false;   // extOk: the last bar state was ok (an incognito window's never is)
const boxOf = n => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
// the store's detail page of an extension: /detail/<slug>/<id> or /detail/<id> (main checks the id again)
const STORE_PAGE = /^https:\/\/chromewebstore\.google\.com\/detail\/(?:[^/?#]+\/)?([a-p]{32})(?:[/?#]|$)/;
function renderExts(st) {
  if (st) { extOk = !!st.ok; extItems = st.ok && Array.isArray(st.items) ? st.items : []; extInstalled = st.ok && Array.isArray(st.installed) ? st.installed : []; }
  const pinned = extItems.filter(x => x.pinned);
  extsEl.replaceChildren(...pinned.map(x => {
    const b = el('button', 'icon ext'); b.type = 'button'; b.dataset.id = x.id; b.title = x.title + (x.badge ? ' · extension badge: ' + x.badge : ''); b.setAttribute('aria-label', b.title);
    const img = el('img'); img.alt = ''; if (/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(x.icon || '')) img.src = x.icon;
    b.append(img);
    if (x.badge) { const s = el('span', 'xbadge', x.badge); if (/^#[0-9a-f]{3,6}$/i.test(x.badgeColor || '')) s.style.setProperty('--xb', x.badgeColor); b.append(s); }
    b.onclick = async () => { const r = await call(epoch.extensions.activate(x.id, boxOf(b))); if (!r.ok) echo(errText(r)); };
    return b;
  }));
  extsEl.hidden = !pinned.length;
  extMenuBtn.hidden = true; // owner: no extensions button in the bar; Settings › Extensions and /extensions instead
  renderExtAdd();
}
function renderExtAdd() {
  const t = active(), m = !t?.error && STORE_PAGE.exec(t?.url || '');   // not over the store's error page
  extAddBtn.hidden = !extOk || !m || extInstalled.includes(m[1]);
  extAddBtn.dataset.id = m ? m[1] : '';
}
let extRequest = 0;
const refreshExts = async () => {
  const request = ++extRequest;
  const state = await call(epoch.extensions.bar());
  if (request === extRequest) renderExts(state);
};
extMenuBtn.onclick = async () => { const r = await call(epoch.extensions.menu(boxOf(extMenuBtn))); if (!r.ok) echo(errText(r)); };
extAddBtn.onclick = async () => {
  const id = extAddBtn.dataset.id;
  if (!id || extAddBtn.disabled) return;
  extAddBtn.disabled = true; extAddBtn.textContent = 'Adding…';
  const r = await call(epoch.extensions.install(id));
  extAddBtn.disabled = false; extAddBtn.textContent = 'Add to Epoch';
  if (r.ok) { echo(r.already ? 'Already added' : '✓ Added ' + (r.name || '')); refreshExts(); }
  else if (r.error !== 'cancelled') echo(errText(r));
};
if (!isSplit && (!isRail || sideTabs())) {
  epoch.on('extensions:update', refreshExts);
  epoch.on('tab:active', refreshExts);   // this window's badges for the tab now shown
  epoch.on('tabs:update', renderExtAdd);
  refreshExts();
}

// The slash button is a compact catalog; typing slash still uses the existing completion list.
function rememberCommand(row) {
  const key = { c: row.c, source: row.source || 'epoch' };
  commandRecent = [key, ...commandRecent.filter(x => x.c !== key.c || x.source !== key.source)].slice(0, 6);
}
let commandRows = [], commandOpen = new Set(['Recent']), commandRecent = [], commandVisit = 0;
const commandPop = $('#commandPopover'), commandFilter = $('#commandFilter'), commandPlaces = $('#commandPlaces');
function closeCommands(focus = false) {
  if (commandPop.hidden) return;
  ++commandVisit;
  commandPop.hidden = true; $('#commandButton').setAttribute('aria-expanded', 'false'); syncOverlay();
  if (focus) $('#commandButton').focus();
}
function chooseCommand(row, quick = false) {
  if (commandPop.hidden || !commandRows.includes(row) || !commandVisible(row)) return;
  rememberCommand(row);
  closeCommands(); closeMenu();
  if (row.source && row.source !== 'epoch') {
    if (row.arg) { menuCommand = row; return focusCmd(row.c + ' '); }
    return call(epoch.sources.run(row.source, row.c)).then(r => { if (!r.ok) echo(errText(r)); });
  }
  const action = BROWSER.find(c => c.c === row.c);
  if (row.arg || !action) return focusCmd(row.c + (row.arg ? ' ' : ''));
  // A fixed destination is always the built-in command, even when another source uses that name.
  if (quick) return action.run('');
  run(row.c);
}
function renderCommands() {
  const q = commandFilter.value.trim(), rows = commandRows.filter(commandVisible);
  const groups = window.EpochCommandMenu.catalog(rows, q, commandRecent, tasks.some(t => t.state === 'running' && !t.idle));
  commandPlaces.hidden = !!q;
  if (!q) commandPlaces.replaceChildren(...window.EpochCommandMenu.quick(rows).map(({ row, label, icon }) => {
    const b = el('button', 'command-place'); b.type = 'button'; b.title = row.c;
    b.append(glyph('g-' + icon), el('span', null, label));
    b.onclick = () => chooseCommand(row, true);
    return b;
  }));
  $('#commandNone').hidden = !!groups.length;
  $('#commandGroups').replaceChildren(...groups.map(group => {
    const details = el('details'), summary = el('summary', null, group.name);
    details.open = !!q || commandOpen.has(group.name); details.append(summary);
    details.ontoggle = () => { if (!q && details.isConnected) { if (details.open) commandOpen.add(group.name); else commandOpen.delete(group.name); } };
    for (const row of group.rows) {
      const b = el('button', 'command-entry'); b.type = 'button';
      b.title = row.c + ' · ' + row.d;
      b.append(el('span', 'mono', row.c), el('span', 'd', row.d));
      const shortcut = window.EpochShortcuts ? window.EpochShortcuts.label(row.c, window.epochWave2?.shortcuts() || {}, epoch.platform) : window.EpochCommandMenu.shortcut(row.c, epoch.platform);
      if (shortcut) b.append(el('kbd', null, shortcut));
      b.onclick = () => chooseCommand(row);
      details.append(b);
    }
    return details;
  }));
  $('#commandScroll').scrollTop = 0;
}
$('#commandButton').onclick = async () => {
  if (!commandPop.hidden) return closeCommands(true);
  const visit = ++commandVisit;
  menuCommand = null; closeMenu(); closeSuggest(); closeList(); closeStartPanel(); closeProfileMenu();
  commandOpen = new Set(['Recent']);
  commandFilter.value = ''; commandPop.hidden = false;
  commandRows = BROWSER.filter(commandVisible);
  renderCommands();
  $('#commandButton').setAttribute('aria-expanded', 'true'); syncOverlay(); commandFilter.focus();
  const [feedback, r] = await Promise.all([call(epoch.feedback.status()), call(epoch.sources.commands())]);
  if (commandPop.hidden || visit !== commandVisit) return;
  feedbackAvailable = feedback.ok && feedback.configured;
  const all = [...dashboardCmds, ...routineCmds.map(row => ({ ...row, source: 'epoch', category: 'AI' })),
    ...EpochCommands.available(document.documentElement.dataset.epochAi !== 'off', feedbackAvailable).map(row => ({ ...row, source: 'epoch' })),
    ...(r.ok ? r.commands : [])];
  const held = document.activeElement;
  const hadPlace = commandPlaces.contains(held), parent = held.closest('details')?.querySelector('summary')?.textContent;
  const scroll = $('#commandScroll').scrollTop;
  commandRows = all.filter((row, i) => commandVisible(row) && all.findIndex(x => x.c === row.c && x.source === row.source) === i);
  renderCommands();
  if (hadPlace || parent) {
    const root = hadPlace ? commandPlaces : [...$('#commandGroups').children].find(d => d.firstChild.textContent === parent);
    const again = [...root?.querySelectorAll('summary,button') || []].find(b => b.title === held.title);
    (again || commandFilter).focus({preventScroll:true});
  }
  $('#commandScroll').scrollTop = scroll;
};
commandFilter.oninput = renderCommands;
commandPop.addEventListener('keydown', e => {
  if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  const here = document.activeElement;
  if (e.key === 'Enter' && here === commandFilter) {
    e.preventDefault();
    // Move onto the full action before executing. A loose match can be an extension or a destructive command.
    if (!e.repeat) commandPop.querySelector('#commandPlaces:not([hidden]) > button, details[open] > button')?.focus();
    return;
  }
  if (here !== commandFilter && e.key.length === 1 && e.key !== ' ') {
    e.preventDefault(); commandFilter.focus(); commandFilter.value += e.key; renderCommands(); return;
  }
  const places = commandPlaces.hidden ? [] : [...commandPlaces.children];
  const items = [...commandPop.querySelectorAll('summary,details[open] > button')];
  const keys = [commandFilter, ...places, ...items], i = keys.indexOf(here);
  if (i < 0) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const down = e.key === 'ArrowDown', col = places.indexOf(here);
    let next;
    if (col >= 0) next = down ? places[col + 3] || items[0] : places[col - 3] || commandFilter;
    else if (!down && here === items[0] && places.length) next = places[places.length - 3];
    else next = keys[(i + (down ? 1 : keys.length - 1)) % keys.length];
    next?.focus();
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (here.tagName === 'SUMMARY') { e.preventDefault(); here.parentElement.open = e.key === 'ArrowRight'; }
    else if (places.includes(here)) { e.preventDefault(); keys[i + (e.key === 'ArrowRight' ? 1 : -1)]?.focus(); }
  }
});

// Both tab layouts share the shell. Main owns the delay and the cached pixels.
for (const event of ['pointerover', 'focusin']) document.addEventListener(event, e => {
  const tab = e.target.closest('.tab:not(.leaving)[data-id]');
  if (!tab || tab.contains(e.relatedTarget)) return;
  epoch.navigation.hover(Number(tab.dataset.id), tab.getBoundingClientRect());
});
for (const event of ['pointerout', 'focusout']) document.addEventListener(event, e => {
  const tab = e.target.closest('.tab:not(.leaving)[data-id]');
  if (tab && !tab.contains(e.relatedTarget)) epoch.navigation.hideHover();
});
document.addEventListener('pointerdown', () => epoch.navigation.hideHover());

// Shared shortcut logic loads before the trusted Wave 2 surfaces; no tab gets these scripts.
(async () => {
  for (const src of ['../site-keywords.js', 'wave2.js', '../pages/import.js', 'import-view.js', '../pages/audio-capture.js', 'voice-pill.js', '../pages/import-samples.js', 'consent-sheet.js', 'external-apps.js', 'quick-settings.js', 'w6-memory-ui.js']) await new Promise((resolve, reject) => {
    const script = document.createElement('script'); script.src = src; script.onload = resolve; script.onerror = reject; document.head.append(script);
  });
  window.epochWave3Import?.sync();
})().catch(() => echo('Could not load browser controls'));

// Wave 5 listening UI lives in its own module.
{ const listenScript = document.createElement('script'); listenScript.src = 'listen.js'; document.body.append(listenScript); }

// Image lane keeps its surface and motion rules outside the shared shell implementation.
{ const style = document.createElement('link'); style.rel = 'stylesheet'; style.href = 'wave5-image.css'; document.head.append(style);
  const script = document.createElement('script'); script.src = 'wave5-image.js'; document.body.append(script); }

// Downloads owns its bar button and popover outside the shared shell.
{ const script = document.createElement('script'); script.src = 'downloads-panel.js'; document.body.append(script); }

// Built-in Schedules pin and toolbar label.
{ const script = document.createElement('script'); script.src = 'schedules.js'; document.body.append(script); }

{ const script = document.createElement('script'); script.src = 'notes-panel.js'; document.body.append(script); }
