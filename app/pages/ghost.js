// The ghost panel (epoch://ghosts): one card per ghost tab with a live thumbnail, who owns it, its current step and cost,
// and Watch (pass 6: the old Peek, shows it live without pausing) / Take over (pause, optionally Show what I do) / Keep this tab, end task / Stop. While its task is paused the card says so
// and Take over turns into Hand back with an optional note. OWNER: PAGES builder (pass 4.5). Contract: ../ARCHITECTURE.md
// 16.4 and 17.6.4. Every string here (owner names, steps, URLs, titles, reasons) can come from a model or a page:
// textContent only, never innerHTML.
'use strict';
const sentence=window.EpochCopy?.sentence||(text=>text);

const api = window.epochGhost;
// Wait for the main window's first view event. A reply can open this
// panel directly into a group of recordings, even on a cold load.
let panelOpen = false;
const $ = id => document.getElementById(id);
const KIND = { agent: 'Epoch agent', plugin: 'Plugin', mcp: 'Outside agent' };
const cards = new Map(); // stable nodes, draft and pending operation per ghost id
const replayLinks = new Map(); // ephemeral ghost id to a run in this profile
let ghosts = [], tasks = [], peekId = null, sayTimer = null, filtering = false;
let ghostsVersion = 0, tasksVersion = 0;

// pass 4.6: a free model's work is only "free"; a subscription-covered spend says "· plan" (pages/spend-words.js, shared)
const costText = g => (g.free ? 'Free' : window.spendWords.spendTag({ usd: g.cost, planUsd: g.planUsd, estCalls: g.est ? 1 : 0 }));
const where = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? (u.host + u.pathname).replace(/\/$/, '') : 'Blank page'; } catch { return 'Blank page'; } };
const who = g => (KIND[g.ownerKind] || g.ownerKind) + ' · ' + g.owner;

function say(text) {
  $('status').textContent = sentence(text);
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { $('status').textContent = ''; }, 4000);
}
function options(c, open) {
  c.seg.hidden = !open;
  c.options.setAttribute('aria-expanded', String(open));
  if (open) c.modes.find(b => !b.disabled)?.focus();
}
// A question may arrive while typing. Leave the textarea and selection in
// place, and allow only an explicit visit to the original decision.
function reviewPosition(c) {
  const slot = c.reviewId && !c.form.hidden ? c.send : c.steer;
  if (c.review.parentElement !== slot.parentElement) slot.before(c.review);
  c.send.hidden = !!c.reviewId;
}
function compose(c, open) {
  c.form.hidden = !open;
  reviewPosition(c);
  c.steer.textContent = !open && c.input.value.trim() ? 'Edit note' : 'Steer';
  c.steer.setAttribute('aria-expanded', String(open));
  c.li.classList.toggle('editing', open);
  if (open) c.input.focus();
}
function wireCard(c, id) {
  c.seg.id = 'modes-' + id;
  c.options.setAttribute('aria-controls', c.seg.id);
  c.form.id = 'direction-' + id;
  c.steer.setAttribute('aria-controls', c.form.id);
  c.li.addEventListener('click', e => {
    const b = e.target.closest('button[data-act], button[data-mode]');
    if (!b || b.disabled) return;
    const action = b.dataset.act;
    if (action === 'replay') return showReplay(replayLinks.get(id), id);
    if (action === 'options') return options(c, c.seg.hidden);
    if (action === 'steer') { compose(c, c.form.hidden); return; }
    if (action === 'cancel-steer') { c.input.value = ''; c.send.disabled = true; compose(c, false); (c.reviewId ? c.review : c.steer).focus(); return; }
    if (b.dataset.mode) {
      options(c, false); c.options.focus();
      pickMode(id, b.dataset.mode);
    } else act(action, id);
  });
  c.li.addEventListener('focusout', e => {
    if (!c.seg.hidden && e.relatedTarget && !c.seg.contains(e.relatedTarget) && e.relatedTarget !== c.options) options(c, false);
  });
  c.seg.addEventListener('keydown', e => {
    if (e.isComposing || !['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    e.preventDefault();
    const buttons = c.modes.filter(b => !b.disabled);
    const next = buttons.indexOf(e.target) + (e.key === 'ArrowUp' ? -1 : 1);
    buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (next + buttons.length) % buttons.length]?.focus();
  });
  c.hand.addEventListener('submit', e => { e.preventDefault(); if (!c.hand.hidden) act('hand', id); });
  c.note.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.isComposing || e.repeat)) e.preventDefault();
  });
  c.input.addEventListener('input', () => { c.send.disabled = !c.input.value.trim() || c.sending; });
  c.input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (!e.repeat) c.form.requestSubmit();
  });
  c.form.addEventListener('submit', async e => {
    e.preventDefault();
    if (c.reviewId) { say('Review the request first'); return; }
    const text = c.input.value.trim(), taskId = c.taskId;
    if (!text || !taskId || c.form.hidden || c.sending || c.pending) return;
    c.sending = true; c.send.disabled = true; c.input.readOnly = true;
    try {
      const r = await api.steer(id, taskId, text);
      if (!r?.ok) { say(r?.message || 'Could not send this note'); return; }
      if (taskId === c.taskId) {
        const focus = c.form.contains(document.activeElement);
        c.input.value = ''; compose(c, false);
        if (focus) (c.reviewId ? c.review : c.steer).focus();
      }
      say('Note sent to the task');
    } catch { say('Could not send this note'); }
    finally { c.input.readOnly = false; c.sending = false; c.send.disabled = !c.input.value.trim(); }
  });
}

/** The takeover task a ghost belongs to (TaskView, 17.6.8), if any: by the ghost's task id, else the task's ghost list. */
const taskOf = g => tasks.find(t => t.id === g.task) || tasks.find(t => Array.isArray(t.ghosts) && t.ghosts.includes(g.id)) || null;
/** running | pausing | paused, and whether it can pause at all (price lookups and the like have no task). */
function stateOf(g) {
  const t = taskOf(g);
  return { t, pausable: !!t || g.task != null, state: t ? t.state : g.paused ? 'paused' : 'running' };
}
/** The card's status line: what the agent does now, or that the owner is driving. */
function statusLine(g, t, state) {
  if (t?.why === 'verification' || g.needsYou) return 'Needs you · ' + (t?.reason || 'verification check');
  if (state === 'pausing') return 'Pausing · finishing the current step';
  if (t?.review) return 'Waiting for your decision';
  if (state !== 'paused' && t && t.waiting) return t.waiting === 'steps' ? 'Paused at the step cap · answer in the bar' : 'Paused at the spending cap · answer in the bar';
  if (state !== 'paused') return window.EpochCopy.toolStatus(g.step || 'Starting');
  if (t && g.shownAs == null) return 'Paused · waiting for you'; // "later" on its request: the tab is not out yet
  return 'Paused · you’re driving';
}
/** The accent line under it while held: why it stopped, or what See records (empty: nothing to add). */
function heldNote(g, t, state) {
  if (state !== 'paused' || !t) return '';
  if (t.why === 'request') return typeof t.needs === 'string' ? t.needs : 'Needs you' + (t.reason ? ' · ' + t.reason : '');
  if (t.why === 'cap') return 'Stopped at the spend cap · hand back raises it';
  if (t.why === 'steps') return 'Stopped at the step cap · hand back adds 50 steps';
  if (t.mode === 'see') return 'Sees what you do · never passwords';
  return '';
}

function card(g) {
  let c = cards.get(g.id);
  if (!c) {
    const li = $('card').content.firstElementChild.cloneNode(true), q = s => li.querySelector(s);
    c = { li, img: q('img'), kind: q('.kind'), owner: q('.owner'), url: q('.url'), step: q('.step'), cost: q('.cost'), space: q('.space'),
      iso: q('.iso'), peek: q('[data-act=peek]'), take: q('[data-act=take]'), keep: q('[data-act=keep]'), modes: [...li.querySelectorAll('[data-mode]')],
      paused: q('.paused'), hand: q('.hand'), handBtn: q('[data-act=hand]'), note: q('.hand input'), mode: 'pause' };
    Object.assign(c, { goal: q('.goal'), phase: q('.phase'), options: q('[data-act=options]'), seg: q('.seg'), show: q('[data-act=show]'),
      review: q('[data-act=review]'), steer: q('[data-act=steer]'), form: q('.steer'), input: q('.steer textarea'), send: q('.steer [type=submit]') });
    c.replay = q('[data-act=replay]');
    wireCard(c, g.id);
    cards.set(g.id, c);
  }
  const { t, pausable, state } = stateOf(g), held = state === 'paused' || state === 'pausing';
  const verification = t?.why === 'verification' || g.needsYou;
  if (c.taskId && t?.id !== c.taskId) {
    c.input.value = c.note.value = ''; c.mode = 'pause'; c.send.disabled = true;
    compose(c, false); options(c, false);
  }
  c.taskId = t?.id;
  c.replay.hidden = !replayLinks.has(g.id);
  c.reviewId = !held && !verification && !t?.waiting && typeof api.review === 'function' ? t?.review : null;
  const attention = !!(held || verification || t?.waiting || c.reviewId);
  c.attention = attention;
  c.li.classList.toggle('attention', attention);
  c.phase.textContent = verification ? 'Verification' : state === 'pausing' ? 'Pausing' : c.reviewId ? 'Approval' : t?.waiting ? 'Waiting' :
    held ? t?.mode === 'see' ? 'Showing actions' : g.shownAs == null ? 'Needs you' : 'Your turn' : t?.idle ? 'Idle' : 'Working';
  c.goal.textContent = t?.label || g.title || where(g.url);
  c.goal.title = c.goal.textContent;
  c.steer.hidden = !t?.canSteer || attention || typeof api.steer !== 'function';
  c.review.hidden = !c.reviewId;
  if (c.reviewId) c.review.textContent = t.reviewIn === 'chat' ? 'Review in Chat' : 'Review in bar';
  c.take.classList.toggle('primary', !c.reviewId);
  if (c.steer.hidden && !c.reviewId) compose(c, false);
  else reviewPosition(c);
  const kind = KIND[g.ownerKind] || g.ownerKind;
  c.kind.textContent = String(g.owner).toLowerCase() === String(kind).toLowerCase() || (g.ownerKind === 'agent' && /^epoch\b/i.test(g.owner)) ? '' : kind; // "Epoch agent" once, not "dot agent Epoch agent"
  c.owner.textContent = g.owner;
  c.url.textContent = where(g.url);
  c.url.title = g.title || g.url || '';
  c.step.textContent = statusLine(g, t, state);
  c.cost.textContent = costText(g);
  c.space.textContent = g.spaceLabel || '';
  c.iso.textContent = g.shownAs != null ? 'Visible tab' : g.isolated ? 'Isolated session' : '';
  c.peek.textContent = peekId === g.id ? 'Stop watching' : 'Watch';
  c.peek.title = peekId === g.id ? 'Back to this panel' : 'Show this tab here, live · the agent keeps working';
  c.peek.hidden = held; // while paused it is a visible tab: no need to watch it
  c.show.hidden = state !== 'paused' || g.shownAs == null || !t;
  // until the first picture arrives the card names the page (never "No preview" while one is loaded)
  c.li.querySelector('.nothumb').textContent = /^https?:/i.test(g.url || '') ? where(g.url).split('/')[0] : 'Blank page';
  // paused but still hidden (the owner said "later" to its request): take over turns into "go to its tab"
  const hidden = state === 'paused' && g.shownAs == null && !!t;
  c.take.hidden = !pausable || (held && !hidden);
  // pause | see: before a take over it says how the next one pauses; while paused it shows the mode, and See can still
  // be turned on (recording runs until hand back, so it never goes back to pause)
  if (held && t) c.mode = t.mode === 'see' ? 'see' : 'pause';
  else if (c.wasHeld && !held) c.mode = 'pause'; // handed back (here or in the bar): the next take over starts as a plain pause
  c.wasHeld = held;
  c.take.textContent = hidden ? 'Go to its tab' : c.mode === 'see' ? 'Take over & show' : 'Take over';
  c.take.title = hidden ? "Bring the agent's tab to the front" : c.mode === 'see' ? 'Record your actions' : 'Pause and take control';
  c.options.hidden = !pausable || state === 'pausing' || verification || (held && (hidden || c.mode === 'see'));
  if (c.options.hidden) options(c, false);
  for (const b of c.modes) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === c.mode));
    b.disabled = state === 'pausing' || (state === 'paused' && (c.mode === 'see' || b.dataset.mode === 'pause'));
  }
  const note = heldNote(g, t, state);
  c.paused.hidden = !note;
  c.paused.textContent = note;
  // Verification resumes without a note or demonstration. Do not offer
  // an input whose contents would be discarded, especially at sign-in.
  c.hand.hidden = state !== 'paused' || verification;
  if (c.hand.hidden) c.note.value = '';
  c.handBtn.hidden = state !== 'paused';
  c.handBtn.classList.toggle('primary', !hidden);
  c.handBtn.textContent = verification ? 'Resume' : t && t.why === 'cap' ? 'Hand back · raises the cap' : t && t.why === 'steps' ? 'Hand back · +50 steps' : 'Hand back';
  c.li.classList.toggle('peeked', peekId === g.id);
  c.li.classList.toggle('held', held);
  return c.li;
}

/** s = { ghosts, cap, peek } from ghosts:list or ghosts:update. Cards are kept, so thumbnails do not flash. */
function render(s) {
  if (!s || !Array.isArray(s.ghosts)) return;
  ghostsVersion++;
  ghosts = s.ghosts;
  peekId = s.peek ?? null;
  draw();
}
function draw() {
  const ids = new Set(ghosts.map(g => g.id)), list = $('list');
  for (const [id, c] of cards) if (!ids.has(id)) { c.li.remove(); cards.delete(id); }
  for (const [i, g] of ghosts.entries()) {
    const fresh = !cards.has(g.id), n = card(g);
    if (fresh) n.classList.add('inserting');
    if (list.children[i] !== n) list.insertBefore(n, list.children[i] || null);
    if (fresh) setTimeout(() => n.classList.remove('inserting'), window.EpochPageMotion?.time('--t-slow') || 0);
  }
  window.EpochPageMotion?.rows(list);
  $('empty').hidden = ghosts.length > 0;
  const count=$('count'),value=ghosts.length?String(ghosts.length):'',changed=count.textContent&&count.textContent!==value;count.textContent=value;if(changed)window.EpochPageMotion?.pop(count);
  const needs = [...cards.values()].filter(c => c.attention).length;
  const filter = $('waiting');
  if (!needs || needs === ghosts.length) filtering = false;
  filter.hidden = !needs || (needs === ghosts.length && !document.body.classList.contains('task-replay'));
  filter.textContent = 'Waiting · ' + needs;
  filter.title = filtering ? 'Show all ghost tabs' : 'Only show tabs waiting for you';
  filter.setAttribute('aria-pressed', String(filtering));
  for (const c of cards.values()) c.li.hidden = filtering && !c.attention;
  const p = ghosts.find(g => g.id === peekId);
  $('normal').hidden = !!p;
  $('peekbar').hidden = !p;
  if (p) {
    $('peekWho').textContent = who(p); $('peekUrl').textContent = where(p.url);
    $('peekTake').hidden = !stateOf(p).pausable;
    $('peekTake').textContent = cards.get(p.id).take.textContent;
  }
}
/** takeover:update {tasks} and takeover:list / pause results: this profile's TaskView[] */
function setTasks(list) {
  if (!Array.isArray(list)) return;
  tasksVersion++;
  tasks = list.filter(t => t && typeof t.id === 'string');
  draw();
}

const refresh = (previews = false) => {
  if (!panelOpen) return;
  const gv = ++ghostsVersion, tv = ++tasksVersion;
  api.list(previews === true).then(r => { if (gv === ghostsVersion && r?.ok) render(r); });
  // takeover:list for the ghost panel is an integrator addition (epochGhost.tasks); without it the events and ghosts:list's paused flag carry the state
  if (typeof api.tasks === 'function') api.tasks().then(r => { if (tv === tasksVersion && r?.ok) setTasks(r.tasks); });
};

/** pause | see: how the next take over pauses; while paused in pause mode, see starts recording from now. */
function pickMode(id, mode) {
  const c = cards.get(id), g = ghosts.find(x => x.id === id);
  if (!c || !g || (mode !== 'pause' && mode !== 'see')) return;
  if (stateOf(g).state === 'paused') { if (mode === 'see' && c.mode !== 'see') act('see', id); return; }
  c.mode = mode;
  draw();
}

async function act(what, id) {
  const c = cards.get(id);
  if (!c || (c.pending && (what !== 'stop' || c.pending === 'stop'))) return;
  c.pending = what;
  c.li.setAttribute('aria-busy','true');
  try { await perform(what, id, c); }
  catch { say('That did not work'); }
  finally {
    if (c.pending === what) { c.pending = null; c.li.removeAttribute('aria-busy'); }
    refresh();
  }
}
async function perform(what, id, c) {
  let r;
  if (what === 'review') {
    if (c.reviewId && (await api.review(id, c.taskId, c.reviewId))?.ok) return;
    say('This request is no longer available');
    return;
  }
  if (what === 'stop') r = await api.stop(id);
  else if (what === 'keep') r = await api.takeOver(id); // pass 4's take over: the page becomes a normal tab and the task ends
  else if (what === 'show' || what === 'take' && stateOf(ghosts.find(x => x.id === id) || {}).state === 'paused') { // already paused: bring it out
    const t = stateOf(ghosts.find(x => x.id === id) || {}).t;
    r = t && typeof api.show === 'function' ? await api.show(t.id) : null;
    if (r && r.ok) { say('Tab opened'); return; }
  }
  else if (what === 'take') r = await api.pause(id, c && c.mode === 'see' ? 'see' : 'pause');
  else if (what === 'see') r = await api.pause(id, 'see'); // already paused: only the mode changes, recording starts now
  else if (what === 'hand') r = await api.handBack(id, c.hand.hidden ? '' : c.note.value.trim(), c.taskId);
  else r = await api.peek(id, peekId !== id);
  if (!r || !r.ok) { say((r && r.message) || 'That did not work'); if (what === 'see' && c) { c.mode = 'pause'; draw(); } }
  else if (what === 'keep') say('Task ended');
  else if (what === 'take') say(c && c.mode === 'see' ? 'Paused · the agent sees what you do' : 'Paused');
  else if (what === 'see') say('The agent sees what you do');
  else if (what === 'hand') { if (c) c.note.value = ''; say('Handed back'); }
  if (r && r.ok && Array.isArray(r.tasks)) setTasks(r.tasks);
}

if (!api) {
  $('empty').textContent = 'Open in Epoch';
} else {
  api.on('ghosts:update', render);
  api.on('takeover:update', d => setTasks(d && d.tasks));
  api.on('ghosts:thumb', d => {
    const c = d && cards.get(d.id);
    if (!panelOpen || document.body.classList.contains('task-replay') || !c || typeof d.dataUrl !== 'string' || !d.dataUrl.startsWith('data:image/jpeg;base64,')) return;
    c.img.src = d.dataUrl;
    c.li.classList.add('has-thumb');
  });
  $('peekBack').addEventListener('click', () => act('peek', peekId));
  $('peekTake').addEventListener('click', () => act('take', peekId));
  $('peekStop').addEventListener('click', () => act('stop', peekId));
  $('waiting').onclick = () => {
    if (taskRecordings) return showActivity(true);
    filtering = !filtering; draw();
  };
  $('closeGhosts').onclick = () => api.close();
  document.addEventListener('pointerdown', e => {
    for (const c of cards.values()) if (!c.seg.hidden && !c.seg.contains(e.target) && !c.options.contains(e.target)) options(c, false);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
    e.preventDefault();
    if (e.repeat) return;
    if (inspection) return closeFrame();
    if (peekId != null) return act('peek', peekId);
    if (taskRecordings) return api.close();
    for (const c of cards.values()) {
      if (!c.seg.hidden) { options(c, false); c.options.focus(); return; }
      if (e.target === c.note) { c.note.blur(); return; }
      if (!c.form.hidden && c.li.contains(e.target)) { compose(c, false); (c.reviewId ? c.review : c.steer).focus(); return; }
    }
    if (filtering) { filtering = false; draw(); return; }
    api.close();
  });
  // back on screen: fresh list and fresh pictures (main captures only while this page is the tab on screen)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', refresh);
  refresh();
}

// Replay indexes contain no image bytes; request only the frame being viewed.
const players = new Map();
const replayRows = new Map();
const stamp = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const todayStamp = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
function elapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function replayTitle(run) {
  const g = run.live && ghosts.find(g => g.id === run.ghostId);
  if (!run.live && taskRecordings?.has(run.id)) {
    const cue = run.frames.find(f => f.step);
    if (cue) return window.EpochCopy.toolStatus(cue.step);
  }
  return g && taskOf(g)?.label || run.owner || 'Recorded task';
}
function replayNode(tag, text) { const n = document.createElement(tag); if (text) n.textContent = text; return n; }
// Inspect the exact, already decoded image. No new sample or live page, and
// no image copy left behind when the viewer, panel or recording goes away.
const viewer = $('inspectFrame'), stage = $('inspectStage'), zoom = $('inspectZoom');
let inspection = null;
function inspectFrame(p) {
  const f = p.run.frames[p.index];
  if (!f || p.img.hidden || p.loading || inspection || p.shown !== p.run.id + ':' + f.n) return;
  p.jump(p.index);
  inspection = { player: p, frame: f.n };
  $('inspectTitle').textContent = p.title.textContent;
  const step = p.run.frames.findLast((x, i) => i <= p.index && x.step);
  $('inspectStep').textContent = [elapsed(f.at - p.run.at), step && window.EpochCopy.toolStatus(step.step)].filter(Boolean).join(' · ');
  stage.append(p.img);
  viewer.showModal();
}
function closeFrame() {
  if (!inspection) return;
  const { player } = inspection;
  inspection = null;
  viewer.close();
  player.img.style.removeProperty('width');
  player.screen.prepend(player.img);
  stage.classList.remove('enlarged');
  zoom.textContent = 'Zoom in';
  $('inspectTitle').textContent = $('inspectStep').textContent = '';
}
function zoomFrame(event) {
  if (!inspection) return;
  const { img } = inspection.player;
  const box = img.getBoundingClientRect();
  const enlarge = stage.classList.toggle('enlarged');
  zoom.textContent = enlarge ? 'Fit' : 'Zoom in';
  if (!enlarge) { img.style.removeProperty('width'); return; }
  // The dialog can change height. Calculate the point in the fitted picture,
  // excluding any letterboxing, then pan to it in the new viewport.
  const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
  const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
  img.style.width = Math.max(w * 2, Math.min(w * 3, img.naturalWidth)) + 'px';
  if (event.target === img) {
    const x = (event.clientX - box.left - (box.width - w) / 2) / w;
    const y = (event.clientY - box.top - (box.height - h) / 2) / h;
    const next = img.getBoundingClientRect();
    stage.scrollBy(next.left + next.width * x - event.clientX, next.top + next.height * y - event.clientY);
  } else {
    stage.scrollTo(0, 0);
    stage.focus({ preventScroll: true });
  }
}
zoom.onclick = zoomFrame;
$('inspectClose').onclick = closeFrame;
viewer.addEventListener('cancel', e => { e.preventDefault(); closeFrame(); });
viewer.addEventListener('click', e => { if (e.target === viewer) closeFrame(); });
function replayPlayer(run, jump) {
  let p = players.get(run.id);
  const resume = !p && replayRows.get(run.id)?.cursor;
  if (!p) {
    const root = replayNode('article'); root.className = 'replay'; root.id = 'replay-' + run.id;
    const heading = replayNode('div'); heading.className = 'replay-info';
    const title = replayNode('h3'), position = replayNode('span'), body = replayNode('div'); body.className = 'replay-body';
    const inspect = replayNode('button', 'Inspect');
    inspect.type = 'button'; inspect.className = 'btn'; inspect.disabled = true;
    inspect.setAttribute('aria-haspopup', 'dialog'); inspect.setAttribute('aria-label', 'Inspect replay frame');
    inspect.onclick = () => inspectFrame(p);
    title.tabIndex = -1; heading.append(title, position, inspect);
    const left = replayNode('div'), screen = replayNode('div'); screen.className = 'replay-screen';
    const img = replayNode('img'); img.alt = 'Replay frame'; img.hidden = true;
    img.onclick = e => inspection ? zoomFrame(e) : inspectFrame(p);
    const placeholder = replayNode('p', 'Waiting for the first replay frame…'); placeholder.className = 'replay-placeholder'; placeholder.setAttribute('role', 'status'); screen.append(img, placeholder);
    const controls = replayNode('div'); controls.className = 'replay-controls';
    const play = replayNode('button', 'Play'); play.type = 'button'; play.className = 'btn small'; play.setAttribute('aria-label', 'Play replay');
    const range = replayNode('input'); range.type = 'range'; range.min = '0'; range.step = '1'; range.setAttribute('aria-label', 'Replay timeline');
    const speed = replayNode('select'); speed.setAttribute('aria-label', 'Replay speed');
    for (const n of [1, 2, 4]) { const opt = replayNode('option', n + '×'); opt.value = String(n); speed.append(opt); }
    const live = replayNode('button', 'Live'); live.type = 'button'; live.className = 'btn small';
    const markers = replayNode('div'); markers.className = 'replay-markers'; markers.setAttribute('aria-label', 'Step markers');
    const steps = replayNode('ol'); steps.className = 'replay-steps'; steps.setAttribute('aria-label', 'Replay steps');
    const track = replayNode('div'); track.className = 'replay-track'; track.append(range, markers); // markers share the range's width
    controls.append(play, track, speed, live); left.append(screen, controls); body.append(left, steps); root.append(heading, body); $('replayList').append(root);
    p = { root, title, screen, inspect, img, placeholder, controls, play, range, speed, live, markers, steps, run, index: 0, following: resume?.following ?? run.live, playing: false, request: 0, shown: null, position };
    p.clear = () => {
      if (inspection?.player === p) closeFrame();
      inspect.disabled = true;
      ++p.request; p.loading = p.shown = p.failed = null;
      p.img.hidden = true; p.img.removeAttribute('src'); p.placeholder.hidden = false;
    };
    p.seek = async index => {
      if (!p.run.frames.length) {
        p.clear();
        p.placeholder.textContent = p.run.live ? 'Waiting for the first replay frame…' : 'No frames recorded';
        p.range.removeAttribute('aria-valuetext'); p.position.textContent = '';
        return;
      }
      p.index = Math.max(0, Math.min(p.run.frames.length - 1, index)); p.range.value = String(p.index);
      const f = p.run.frames[p.index];
      if (inspection?.player === p && inspection.frame !== f.n) closeFrame();
      const progress = elapsed(f.at - p.run.at) + ' / ' + elapsed(p.run.frames.at(-1).at - p.run.at);
      p.position.textContent = p.run.frames.length === 1 ? (p.run.live ? 'Live · 1 frame' : '1 frame') : progress;
      p.range.setAttribute('aria-valuetext', progress + (f.step ? ' · ' + window.EpochCopy.toolStatus(f.step) : ''));
      p.live.setAttribute('aria-pressed', String(p.following));
      const current = p.run.frames.findLastIndex((x, i) => i <= p.index && x.step);
      for (const b of p.steps.querySelectorAll('button')) b.setAttribute('aria-current', String(Number(b.dataset.frame) === current));
      const key = p.run.id + ':' + f.n;
      // Repeated index polls must not restart a slow decode. But returning to
      // the visible frame must still invalidate any different one in flight.
      if (p.loading === key || p.failed === key) return;
      p.failed = null;
      const request = ++p.request;
      if (p.shown === key) { p.loading = null; inspect.disabled = false; return; }
      p.loading = key;
      inspect.disabled = true;
      if (p.img.hidden) p.placeholder.textContent = 'Loading frame…';
      // Decode offscreen so initial, missing or corrupt frames never paint a broken image.
      try {
        const result = await api.replayFrame(p.run.id, f.n);
        if (request !== p.request) return;
        if (!result?.image?.startsWith('data:image/jpeg;base64,')) throw Error('missing frame');
        const frame = new Image();
        frame.src = result.image; await frame.decode();
        if (request !== p.request) return;
        p.img.src = frame.src; p.img.hidden = false; p.placeholder.hidden = true; p.shown = key;
        inspect.disabled = false;
      } catch {
        if (request !== p.request) return;
        p.img.hidden = true; p.img.removeAttribute('src'); p.shown = null;
        // A locked or corrupt frame should not be requested every second.
        // Retrying is explicit and still goes through the normal frame check.
        p.failed = key;
        const retry = replayNode('button', 'Retry'); retry.type = 'button'; retry.className = 'btn';
        retry.onclick = () => { if (p.failed === key) { p.failed = null; p.jump(p.index); } };
        p.placeholder.textContent = 'This replay frame is unavailable';
        p.placeholder.append(retry); p.placeholder.hidden = false;
      } finally { if (request === p.request) p.loading = null; }
    };
    const playback = (playing, following = false) => {
      clearTimeout(p.timer);
      p.playing = playing; p.following = following; live.setAttribute('aria-pressed', String(following));
      play.textContent = playing ? 'Pause' : 'Play';
      play.setAttribute('aria-label', play.textContent + ' replay');
    };
    p.jump = (index, follow = false) => { playback(false, follow); p.seek(index); };
    p.suspend = () => { playback(false, p.following); p.clear(); };
    range.addEventListener('input', () => p.jump(Number(range.value)));
    live.addEventListener('click', () => p.jump(p.run.frames.length - 1, true));
    p.tick = () => {
      if (!p.playing) return;
      if (p.index >= p.run.frames.length - 1) return playback(false, p.run.live);
      const delay = Math.max(50, p.run.frames[p.index + 1].at - p.run.frames[p.index].at) / Number(speed.value);
      p.timer = setTimeout(() => { p.seek(p.index + 1); p.tick(); }, Math.min(delay, 30000));
    };
    play.addEventListener('click', () => {
      playback(!p.playing);
      if (p.playing && p.index === p.run.frames.length - 1) p.seek(0);
      p.tick();
    });
    speed.addEventListener('change', () => { clearTimeout(p.timer); p.tick(); });
    players.set(run.id, p);
  }
  const old = resume?.n ?? p.run.frames[p.index]?.n;
  p.run = run; p.title.textContent = replayTitle(run); p.title.title = p.title.textContent; p.live.hidden = !run.live;
  p.range.max = String(Math.max(0, run.frames.length - 1)); p.range.disabled = run.frames.length < 2;
  p.play.disabled = run.frames.length < 2; p.live.disabled = !run.frames.length;
  p.speed.disabled = p.play.disabled;
  p.controls.hidden = p.play.disabled;
  // Frames append, or are trimmed from the start by retention. Keep every surviving
  // step button mounted so a live update cannot drop keyboard focus or scroll.
  const shape = run.frames.length + ':' + (run.frames[0]?.n ?? '');
  if (p.shape !== shape) {
    p.shape = shape;
    p.cues ||= new Map();
    const first = run.frames[0]?.n ?? Infinity;
    for (const [n, cue] of p.cues) if (n < first) {
      cue.li.remove(); cue.marker.remove(); p.cues.delete(n);
    }
    run.frames.forEach((f, index) => {
      if (!f.step) return;
      let cue = p.cues.get(f.n);
      if (!cue) {
        const name = window.EpochCopy.toolStatus(f.step), li = replayNode('li');
        const b = replayNode('button'), marker = replayNode('button');
        b.type = marker.type = 'button';
        b.append(replayNode('span', elapsed(f.at - run.at)), replayNode('span', name));
        marker.tabIndex = -1; marker.title = name; marker.setAttribute('aria-label', name);
        const jump = () => p.jump(Number(b.dataset.frame));
        b.addEventListener('click', jump); marker.addEventListener('click', jump);
        li.append(b); p.steps.append(li); p.markers.append(marker);
        cue = { b, li, marker }; p.cues.set(f.n, cue);
      }
      cue.b.dataset.frame = String(index);
      cue.marker.style.left = (run.frames.length > 1 ? index / (run.frames.length - 1) * 100 : 0) + '%';
    });
  }
  // One snapshot with its step as the title needs the whole picture,
  // not a second column repeating the same label as a one-item timeline.
  p.steps.hidden = !p.cues.size || run.frames.length === 1 && p.title.textContent === window.EpochCopy.toolStatus(run.frames[0].step);
  if (jump >= 0 && run.frames[jump]) p.jump(jump);
  else p.seek(p.following ? run.frames.length - 1 : Math.max(0, run.frames.findIndex(f => f.n === old)));
  return p;
}
let replayLoading = false, replayGeneration = 0, replayTimer, runsTimer;
let replayRuns = [], selectedReplay = null, replayIntent = 0;
let taskRecordings = null, pendingTask = null;
let replayError = false;
const replaySearch = $('replaySearch');
function focusReplay() {
  const p = players.get(selectedReplay);
  if (!p) return;
  replayRows.get(selectedReplay)?.b.scrollIntoView({ block: 'nearest', container: 'nearest' });
  (p.play.disabled ? p.title : p.play).focus({ preventScroll: true });
  p.root.scrollIntoView({ block: 'nearest' });
}
function chooseReplay(id, focus = false) {
  if (!panelOpen || !replayRuns.some(r => r.id === id)) return;
  ++replayIntent;
  selectedReplay = id;
  paintReplays(replayRows.get(id)?.match);
  if (focus) focusReplay();
}
function replayRow(run, index, query) {
  const list = $('replayIndex');
  let row = replayRows.get(run.id);
  if (!row) {
    const b = replayNode('button'), title = replayNode('strong'), meta = replayNode('span'), step = replayNode('span');
    b.type = 'button'; b.dataset.replay = run.id; b.setAttribute('aria-controls', 'replayList');
    b.append(title, meta, step);
    b.addEventListener('click', () => chooseReplay(b.dataset.replay));
    row = { b, title, meta, step }; replayRows.set(run.id, row);
  }
  const { b, title, meta, step } = row;
  if (list.children[index] !== b) list.insertBefore(b, list.children[index] || null);
  const name = replayTitle(run);
  const time = stamp.format(run.at);
  const length = elapsed((run.frames.at(-1)?.at ?? run.at) - run.at);
  const today = new Date(run.at).toDateString() === new Date().toDateString();
  const when = (run.live ? 'Live · ' : '') + (today ? todayStamp.format(run.at) : time) + (length === '0:00' ? '' : ' · ' + length);
  const matches = text => !!text && String(text).toLocaleLowerCase().includes(query);
  const whole = !query || [name, run.owner, when, time].some(matches);
  // Match the visible wording as well as the stored step. Only a deliberate
  // selection jumps to the cue, never a keystroke or an index refresh.
  row.match = whole ? -1 : run.frames.findIndex(f => f.step && (matches(f.step) || matches(window.EpochCopy.toolStatus(f.step))));
  const label = (run.frames[row.match] || run.frames.findLast(f => f.step))?.step;
  const detail = label ? window.EpochCopy.toolStatus(label) : '';
  const description = name === detail && run.owner && name !== run.owner ? run.owner + ' · ' + when : when;
  if (title.textContent !== name) title.textContent = name;
  if (meta.textContent !== description) meta.textContent = description;
  if (step.textContent !== detail) step.textContent = detail;
  step.hidden = !detail || name === detail;
  b.title = [name, !step.hidden && detail, time].filter(Boolean).join(' · ');
  b.classList.toggle('live', !!run.live);
  b.setAttribute('aria-pressed', String(run.id === selectedReplay));
  b.hidden = (taskRecordings && !taskRecordings.has(run.id)) || (!whole && row.match < 0);
  return !b.hidden;
}
function paintReplays(jump) {
  const query = replaySearch.value.trim().toLocaleLowerCase();
  const ids = new Set(replayRuns.map(r => r.id));
  for (const [id, row] of replayRows) if (!ids.has(id)) { row.b.remove(); replayRows.delete(id); }
  // An empty refresh is still part of the same view. Keep the selection and
  // query through an empty or failed list so the next arrival cannot take over.
  if (!selectedReplay) selectedReplay = replayRuns.find(r => r.live && r.frames.length)?.id || replayRuns[0]?.id || null;
  let visible = 0;
  for (const [i, run] of replayRuns.entries()) if (replayRow(run, i, query)) visible++;
  const active = replayRuns.find(r => r.id === selectedReplay && !replayRows.get(r.id).b.hidden);
  for (const [id, p] of players) {
    if (active?.id === id) continue;
    p.suspend();
    if (id !== selectedReplay || !ids.has(id)) {
      // Keep just the cursor when changing tasks. The image and step DOM go away.
      const row = replayRows.get(id);
      if (row) row.cursor = { n: p.run.frames[p.index]?.n, following: p.following };
      p.root.remove(); players.delete(id);
    }
  }
  const total = taskRecordings ? replayRuns.filter(r => taskRecordings.has(r.id)).length : replayRuns.length;
  setReplayScope(!!taskRecordings);
  $('replays').hidden = !taskRecordings && !replayRuns.length && !selectedReplay && !replayError;
  $('replayHeading').textContent = taskRecordings ? 'Task replays' : 'Replays';
  $('allReplays').hidden = !taskRecordings;
  $('replayCount').textContent = replayError ? '' : query ? visible + ' / ' + total : String(total);
  $('replayIndex').hidden = (total < 2 && !!active) || !visible;
  replaySearch.hidden = replayError || (total < 2 && !query && document.activeElement !== replaySearch);
  $('replayBlank').hidden = !!active;
  const hint = replayError ? 'Couldn’t load replays' : !total ? 'This replay has expired' :
    !visible ? 'No matching replays' : ids.has(selectedReplay) ? 'Choose a replay' : 'The selected replay has expired';
  if (!active && $('replayHint').textContent !== hint) $('replayHint').textContent = hint;
  $('retryReplays').hidden = !replayError;
  $('replayList').hidden = !active;
  if (active) replayPlayer(active, jump);
}
async function refreshReplays(force = false, target = null) {
  if (!api?.replays || !panelOpen || (replayLoading || document.hidden || replayError) && force !== true) return;
  const generation = ++replayGeneration, intent = replayIntent;
  replayLoading = true;
  try {
    const result = await api.replays().catch(() => null);
    if (generation !== replayGeneration) return;
    if (replayIntent !== intent) target = null;
    replayError = !result?.ok || !Array.isArray(result.runs);
    pendingTask = replayError ? target : null;
    replayRuns = replayError ? [] : result.runs;
    if (result?.off) {
      // Disabling recording deliberately forgets the entire replay view.
      target = taskRecordings = selectedReplay = null;
      replaySearch.value = '';
    }
    replayLinks.clear();
    for (const run of replayRuns) if (run.live && Number.isInteger(run.ghostId)) replayLinks.set(run.ghostId, run.id);
    for (const [id, c] of cards) c.replay.hidden = !replayLinks.has(id);
    const found = target && replayRuns.find(r => target.ids ? target.ids.has(r.id) :
      r.id === target.id && (target.ghostId == null || r.ghostId === target.ghostId));
    if (target) {
      // The selected task may finish or expire before the view refreshes.
      // A stale link must never reveal the previously selected task instead.
      taskRecordings = target.ids || null;
      selectedReplay = found ? found.id : 'expired';
      replaySearch.value = '';
    }
    paintReplays();
    if (target && !replayError) {
      if (found) focusReplay();
      else say('Replay expired or recording is off');
    }
  } finally { if (generation === replayGeneration) replayLoading = false; }
}
function showReplay(id, ghostId) {
  return refreshReplays(true, { id, ghostId });
}
$('retryReplays').onclick = async function () {
  if (replayLoading) return;
  this.setAttribute('aria-busy', 'true');
  await refreshReplays(true, pendingTask);
  this.removeAttribute('aria-busy');
  if (!panelOpen || replayError || document.activeElement !== document.body) return;
  if (players.has(selectedReplay)) focusReplay();
  else ($('replayIndex').querySelector('button:not([hidden])') || $('closeGhosts')).focus();
};
// An opened result is a recording, even when other tasks are live. Keep
// their controls and drafts mounted, out of the picture and out of tab order.
function setReplayScope(on) {
  if (document.body.classList.contains('task-replay') === on) return;
  document.body.classList.toggle('task-replay', on);
  $('backToGhosts').hidden = !on;
  if (on) { filtering = false; window.scrollTo(0, 0); }
  else if (panelOpen) refresh(true);
  draw();
}
function showActivity(waiting) {
  ++replayIntent; pendingTask = taskRecordings = null; replaySearch.value = '';
  filtering = waiting; paintReplays();
  window.scrollTo(0, 0);
  const first = [...$('list').querySelectorAll('button:enabled')].find(el => el.getClientRects().length);
  (first || $('closeGhosts')).focus({ preventScroll: true });
}
$('backToGhosts').onclick = () => showActivity(false);
$('allReplays').onclick = () => {
  ++replayIntent; pendingTask = taskRecordings = null; replaySearch.value = '';
  paintReplays();
  if ($('replays').hidden) return showActivity(false);
  $('replays').scrollIntoView({ block: 'start' });
  if (!replaySearch.hidden) replaySearch.focus({ preventScroll: true });
  else focusReplay();
};
replaySearch.addEventListener('input', () => { ++replayIntent; paintReplays(); });
replaySearch.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (e.key === 'Escape' && replaySearch.value) {
    e.preventDefault(); ++replayIntent; replaySearch.value = ''; paintReplays();
  } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
    e.preventDefault();
    const b = $('replayIndex').querySelector('button:not([hidden])');
    if (b && e.key === 'Enter') chooseReplay(b.dataset.replay, true);
    else b?.focus();
  }
});
$('replayIndex').addEventListener('keydown', e => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const all = [...$('replayIndex').querySelectorAll('button:not([hidden])')];
  const index = all.indexOf(e.target);
  if (index < 0) return;
  e.preventDefault();
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : index + (e.key === 'ArrowDown' ? 1 : -1);
  all[Math.max(0, Math.min(next, all.length - 1))].focus();
});

let runsVersion = 0, lastRuns;
async function refreshRoutineRuns() {
  if (!api?.runs || !panelOpen || document.hidden) return;
  const version = ++runsVersion;
  const r = await api.runs(); if (!r.ok || version !== runsVersion) return;
  // Avoid replacing a focussed replay link every two seconds.
  const signature = JSON.stringify(r.runs);
  if (signature === lastRuns) return;
  lastRuns = signature;
  $('routineRunList').replaceChildren(...r.runs.map(run => {
    const row = replayNode('article'); row.className = 'replay routine-run';
    row.append(replayNode('h3', run.name + ' · ' + run.status + (run.late ? ' · Late' : '') + (run.test ? ' · Test run' : '')),
      replayNode('p', run.summary || (run.status === 'waiting' ? 'Waiting for your answer' : 'Working…')),
      replayNode('small', new Date(run.at).toLocaleString() + ' · $' + (Number.isFinite(run.cost) ? run.cost : 0).toFixed(4)));
    for (const id of run.replays || []) {
      const link = replayNode('a', 'Replay'); link.href = '#replay-' + id;
      link.onclick = async e => { e.preventDefault(); await showReplay(id); };
      row.append(link);
    }
    return row;
  }));
  $('routineRuns').hidden = !r.runs.length;
  if (r.runs.length) window.EpochPageMotion?.rows($('routineRunList'));
}
// A retained WebContentsView may still report visible after its drawer closes. Respect
// both signals and keep the scrub position, without playing or decoding while away.
function syncReplayVisibility() {
  clearInterval(replayTimer); clearInterval(runsTimer);
  replayTimer = runsTimer = null;
  if (!panelOpen || document.hidden) {
    ++replayGeneration; ++runsVersion; replayLoading = false;
    for (const player of players.values()) player.suspend();
    return;
  }
  if (api?.replays) {
    if (pendingTask || replayError) refreshReplays(true, pendingTask);
    else refreshReplays();
    replayTimer = setInterval(refreshReplays, 1000);
  }
  if (api?.runs) { refreshRoutineRuns(); runsTimer = setInterval(refreshRoutineRuns, 2000); }
}
if (api?.runs) api.on('routines:update', refreshRoutineRuns);
api?.on('ghosts:view', ({ open, recordings }) => {
  if (panelOpen === open && !recordings?.length) return;
  panelOpen = open;
  if (!open) { pendingTask = taskRecordings = null; setReplayScope(false); }
  else if (recordings?.length) {
    ++replayIntent;
    for (const p of players.values()) p.suspend();
    setReplayScope(true);
    $('replays').hidden = true;
    pendingTask = { ids: new Set(recordings) };
  }
  if (open) refresh();
  syncReplayVisibility();
});
document.addEventListener('visibilitychange', syncReplayVisibility);
syncReplayVisibility();

$('manageSchedules').onclick = () => api.schedules();

api.on('schedules:replay', ({ id }) => showReplay(id));
