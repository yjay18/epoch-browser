// The ghost panel (dot://ghosts): one card per ghost tab with a live thumbnail, who owns it, its current step and cost,
// and Peek / Take over (pause, optionally See) / Keep this tab, end task / Stop. While its task is paused the card says so
// and Take over turns into Hand back with an optional note. OWNER: PAGES builder (pass 4.5). Contract: ../ARCHITECTURE.md
// 16.4 and 17.6.4. Every string here (owner names, steps, URLs, titles, reasons) can come from a model or a page:
// textContent only, never innerHTML.
'use strict';

const api = window.dotGhost;
const $ = id => document.getElementById(id);
const KIND = { agent: 'dot agent', plugin: 'plugin', mcp: 'outside agent' };
const cards = new Map(); // ghost id -> { li, img, kind, owner, url, step, cost, space, iso, peek, take, see, keep, paused, hand, note }
let ghosts = [], tasks = [], peekId = null, sayTimer = null;

const money = usd => (!(usd > 0) ? '$0' : usd < 0.0001 ? '<$0.0001' : '$' + (usd < 1 ? String(+usd.toFixed(4)) : usd.toFixed(2)));
const where = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? (u.host + u.pathname).replace(/\/$/, '') : 'blank page'; } catch { return 'blank page'; } };
const who = g => (KIND[g.ownerKind] || g.ownerKind) + ' · ' + g.owner;

function say(text) {
  $('status').textContent = text;
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { $('status').textContent = ''; }, 4000);
}

/** The takeover task a ghost belongs to (TaskView, 17.6.8), if any: by the ghost's task id, else the task's ghost list. */
const taskOf = g => tasks.find(t => t.id === g.task) || tasks.find(t => Array.isArray(t.ghosts) && t.ghosts.includes(g.id)) || null;
/** running | pausing | paused, and whether it can pause at all (price lookups and the like have no task). */
function stateOf(g) {
  const t = taskOf(g);
  return { t, pausable: !!t || g.task != null, state: t ? t.state : g.paused ? 'paused' : 'running' };
}
function pausedLine(g, t, state) {
  if (state === 'pausing') return 'pausing · finishing the current step';
  if (!t) return 'paused · you have the wheel';
  if (t.why === 'request') return 'needs you' + (t.reason ? ': ' + t.reason : '') + ' · you have the wheel';
  if (t.why === 'cap') return 'paused at the spend cap · you have the wheel';
  if (t.mode === 'see') return `watching · ${g.owner} gets your clicks and typing at hand back, never passwords`;
  return 'paused · you have the wheel';
}

function card(g) {
  let c = cards.get(g.id);
  if (!c) {
    const li = $('card').content.firstElementChild.cloneNode(true), q = s => li.querySelector(s);
    c = { li, img: q('img'), kind: q('.kind'), owner: q('.owner'), url: q('.url'), step: q('.step'), cost: q('.cost'), space: q('.space'),
      iso: q('.iso'), peek: q('[data-act=peek]'), take: q('[data-act=take]'), see: q('[data-act=see]'), keep: q('[data-act=keep]'),
      paused: q('.paused'), hand: q('.hand'), handBtn: q('[data-act=hand]'), note: q('.hand input') };
    li.addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b && b.type === 'button') act(b.dataset.act, g.id); });
    c.see.addEventListener('change', () => { if (stateOf(ghosts.find(x => x.id === g.id) || g).state === 'paused' && c.see.checked) act('see', g.id); });
    c.hand.addEventListener('submit', e => { e.preventDefault(); act('hand', g.id); });
    c.note.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); c.note.blur(); } }); // Esc never hands back
    cards.set(g.id, c);
  }
  const { t, pausable, state } = stateOf(g), held = state === 'paused' || state === 'pausing';
  c.kind.textContent = KIND[g.ownerKind] || g.ownerKind;
  c.owner.textContent = g.owner;
  c.url.textContent = where(g.url);
  c.url.title = g.title || g.url || '';
  c.step.textContent = g.step || 'starting';
  c.cost.textContent = money(g.cost);
  c.space.textContent = g.space;
  c.iso.textContent = g.shownAs != null ? 'a visible tab while paused' : g.isolated ? 'isolated session' : '';
  c.peek.textContent = peekId === g.id ? 'un-peek' : 'peek';
  c.peek.hidden = held; // while paused it is a visible tab: no need to peek
  // paused but still hidden (the owner said "later" to its request): take over turns into "go to its tab"
  const hidden = state === 'paused' && g.shownAs == null && !!t;
  c.take.hidden = !pausable || (held && !hidden);
  c.take.textContent = hidden ? 'go to its tab' : 'take over';
  c.take.title = hidden ? "bring the agent's tab to the front" : 'pause the agent and drive this tab yourself, then hand back';
  c.see.closest('label').hidden = !pausable;
  c.see.disabled = state === 'pausing' || (state === 'paused' && t && t.mode === 'see'); // recording runs until hand back
  if (held && t) c.see.checked = t.mode === 'see';
  else if (c.wasHeld && !held) c.see.checked = false; // handed back (here or in the bar): the next take over starts as a plain pause
  c.wasHeld = held;
  c.paused.hidden = !held;
  c.paused.textContent = held ? pausedLine(g, t, state) : '';
  c.paused.classList.toggle('muted', state === 'pausing');
  c.hand.hidden = state !== 'paused';
  c.handBtn.textContent = t && t.why === 'cap' ? 'hand back · raises the cap' : 'hand back';
  c.li.classList.toggle('peeked', peekId === g.id);
  c.li.classList.toggle('held', held);
  return c.li;
}

/** s = { ghosts, cap, peek } from ghosts:list or ghosts:update. Cards are kept, so thumbnails do not flash. */
function render(s) {
  if (!s || !Array.isArray(s.ghosts)) return;
  ghosts = s.ghosts;
  peekId = s.peek ?? null;
  draw(s.cap);
}
let lastCap = 4;
function draw(cap = lastCap) {
  lastCap = cap;
  const ids = new Set(ghosts.map(g => g.id)), list = $('list');
  for (const [id, c] of cards) if (!ids.has(id)) { c.li.remove(); cards.delete(id); }
  for (const g of ghosts) list.appendChild(card(g)); // appendChild moves a kept card into order
  $('empty').hidden = ghosts.length > 0;
  $('count').textContent = ghosts.length ? String(ghosts.length) : '';
  $('cap').textContent = `dot agents: up to ${Number(cap) || 4} ghost tabs per task · outside agents: no limit`;
  const p = ghosts.find(g => g.id === peekId);
  $('normal').hidden = !!p;
  $('peekbar').hidden = !p;
  if (p) { $('peekWho').textContent = who(p); $('peekUrl').textContent = where(p.url); $('peekTake').hidden = !stateOf(p).pausable; }
}
/** takeover:update {tasks} and takeover:list / pause results: this profile's TaskView[] */
function setTasks(list) {
  if (!Array.isArray(list)) return;
  tasks = list.filter(t => t && typeof t.id === 'string');
  draw();
}

const refresh = () => {
  api.list().then(r => { if (r && r.ok) render(r); });
  // takeover:list for the ghost panel is an integrator addition (dotGhost.tasks); without it the events and ghosts:list's paused flag carry the state
  if (typeof api.tasks === 'function') api.tasks().then(r => { if (r && r.ok) setTasks(r.tasks); });
};

async function act(what, id) {
  const c = cards.get(id);
  let r;
  if (what === 'stop') r = await api.stop(id);
  else if (what === 'keep') r = await api.takeOver(id); // pass 4's take over: the page becomes a normal tab and the task ends
  else if (what === 'take' && stateOf(ghosts.find(x => x.id === id) || {}).state === 'paused') { // already paused: bring it out
    const t = stateOf(ghosts.find(x => x.id === id) || {}).t;
    r = t && typeof api.show === 'function' ? await api.show(t.id) : null;
    if (r && r.ok) { say('its tab is in front · you have the wheel'); refresh(); return; }
  }
  else if (what === 'take') r = await api.pause(id, c && c.see.checked ? 'see' : 'pause');
  else if (what === 'see') r = await api.pause(id, 'see'); // already paused: only the mode changes, recording starts now
  else if (what === 'hand') r = await api.handBack(id, c ? c.note.value.trim() : '');
  else r = await api.peek(id, peekId !== id);
  if (!r || !r.ok) { say((r && r.message) || 'that did not work'); if (what === 'see' && c) c.see.checked = false; }
  else if (what === 'keep') say(r.adopted ? 'it is a normal tab now · the task ended' : 'opened as a normal tab · the task ended');
  else if (what === 'take') say(c && c.see.checked ? 'paused · the agent will see your clicks and typing, never passwords' : 'paused · its tab is in front, you have the wheel');
  else if (what === 'see') say('the agent will see what you do from now on, never passwords');
  else if (what === 'hand') { if (c) c.note.value = ''; say('handed back · the agent carries on from here'); }
  if (r && r.ok && Array.isArray(r.tasks)) setTasks(r.tasks);
  refresh();
}

if (!api) {
  $('empty').textContent = 'open this page from dot to see ghost tabs';
} else {
  api.on('ghosts:update', render);
  api.on('takeover:update', d => setTasks(d && d.tasks));
  api.on('ghosts:thumb', d => {
    const c = d && cards.get(d.id);
    if (!c || typeof d.dataUrl !== 'string' || !d.dataUrl.startsWith('data:image/jpeg;base64,')) return;
    c.img.src = d.dataUrl;
    c.li.classList.add('has-thumb');
  });
  $('peekBack').addEventListener('click', () => act('peek', peekId));
  $('peekTake').addEventListener('click', () => act('take', peekId));
  $('peekStop').addEventListener('click', () => act('stop', peekId));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && peekId != null) { e.preventDefault(); act('peek', peekId); } });
  // back on screen: fresh list and fresh pictures (main captures only while this page is the tab on screen)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
}
