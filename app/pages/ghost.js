// The ghost panel (dot://ghosts): one card per ghost tab with a live thumbnail, who owns it, its current step and cost,
// and Watch (pass 6: the old Peek, shows it live without pausing) / Take over (pause, optionally Show what I do) / Keep this tab, end task / Stop. While its task is paused the card says so
// and Take over turns into Hand back with an optional note. OWNER: PAGES builder (pass 4.5). Contract: ../ARCHITECTURE.md
// 16.4 and 17.6.4. Every string here (owner names, steps, URLs, titles, reasons) can come from a model or a page:
// textContent only, never innerHTML.
'use strict';
const sentence=window.DotCopy?.sentence||(text=>text);

const api = window.dotGhost;
let panelOpen = true;
const $ = id => document.getElementById(id);
const KIND = { agent: 'Dot agent', plugin: 'Plugin', mcp: 'Outside agent' };
const cards = new Map(); // stable nodes, draft and pending operation per ghost id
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
  if (state !== 'paused') return window.DotCopy.toolStatus(g.step || 'Starting');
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
  c.kind.textContent = String(g.owner).toLowerCase() === String(kind).toLowerCase() || (g.ownerKind === 'agent' && /^dot\b/i.test(g.owner)) ? '' : kind; // "Dot agent" once, not "dot agent Dot agent"
  c.owner.textContent = g.owner;
  c.url.textContent = where(g.url);
  c.url.title = g.title || g.url || '';
  c.step.textContent = statusLine(g, t, state);
  c.cost.textContent = costText(g);
  c.space.textContent = g.space;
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
    if (fresh) setTimeout(() => n.classList.remove('inserting'), window.DotPageMotion?.time('--t-slow') || 0);
  }
  window.DotPageMotion?.rows(list);
  $('empty').hidden = ghosts.length > 0;
  const count=$('count'),value=ghosts.length?String(ghosts.length):'',changed=count.textContent&&count.textContent!==value;count.textContent=value;if(changed)window.DotPageMotion?.pop(count);
  const needs = [...cards.values()].filter(c => c.attention).length;
  const filter = $('waiting');
  if (!needs || needs === ghosts.length) filtering = false;
  filter.hidden = !needs || needs === ghosts.length;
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

const refresh = () => {
  if (!panelOpen) return;
  const gv = ++ghostsVersion, tv = ++tasksVersion;
  api.list().then(r => { if (gv === ghostsVersion && r?.ok) render(r); });
  // takeover:list for the ghost panel is an integrator addition (dotGhost.tasks); without it the events and ghosts:list's paused flag carry the state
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
  $('empty').textContent = 'Open in Dot';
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
  $('waiting').onclick = () => { filtering = !filtering; draw(); };
  document.addEventListener('pointerdown', e => {
    for (const c of cards.values()) if (!c.seg.hidden && !c.seg.contains(e.target) && !c.options.contains(e.target)) options(c, false);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
    e.preventDefault();
    if (e.repeat) return;
    if (peekId != null) return act('peek', peekId);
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
function replayNode(tag, text) { const n = document.createElement(tag); if (text) n.textContent = text; return n; }
function replayPlayer(run) {
  let p = players.get(run.id);
  if (!p) {
    const root = replayNode('article'); root.className = 'replay'; root.id = 'replay-' + run.id;
    const title = replayNode('h3'), body = replayNode('div'); body.className = 'replay-body';
    const left = replayNode('div'), screen = replayNode('div'); screen.className = 'replay-screen';
    const img = replayNode('img'); img.alt = 'Replay frame'; img.hidden = true;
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
    controls.append(play, track, speed, live); left.append(screen, controls); body.append(left, steps); root.append(title, body); $('replayList').append(root);
    p = { root, title, img, placeholder, play, range, speed, live, markers, steps, run, index: 0, following: run.live, playing: false, request: 0, shown: null };
    p.seek = async index => {
      if (!p.run.frames.length) { ++p.request; p.loading = null; p.img.hidden = true; p.img.removeAttribute('src'); p.shown = null; p.placeholder.textContent = 'Waiting for the first replay frame…'; p.placeholder.hidden = false; return; }
      p.index = Math.max(0, Math.min(p.run.frames.length - 1, index)); p.range.value = String(p.index);
      const f = p.run.frames[p.index];
      const current = p.run.frames.findLastIndex((x, i) => i <= p.index && x.step);
      for (const b of p.steps.querySelectorAll('button')) b.setAttribute('aria-current', String(Number(b.dataset.frame) === current));
      const key = p.run.id + ':' + f.n;
      // Repeated index polls must not restart a slow decode. But returning to
      // the visible frame must still invalidate any different one in flight.
      if (p.loading === key) return;
      const request = ++p.request;
      if (p.shown === key) { p.loading = null; return; }
      p.loading = key;
      // Decode offscreen so initial, missing or corrupt frames never paint a broken image.
      try {
        const result = await api.replayFrame(p.run.id, f.n);
        if (request !== p.request) return;
        if (!result?.image?.startsWith('data:image/jpeg;base64,')) throw Error('missing frame');
        const frame = new Image();
        frame.src = result.image; await frame.decode();
        if (request !== p.request) return;
        p.img.src = frame.src; p.img.hidden = false; p.placeholder.hidden = true; p.shown = key;
      } catch {
        if (request !== p.request) return;
        p.img.hidden = true; p.img.removeAttribute('src'); p.shown = null;
        p.placeholder.textContent = 'This replay frame is unavailable'; p.placeholder.hidden = false;
      } finally { if (request === p.request) p.loading = null; }
    };
    const playback = (playing, following = false) => {
      clearTimeout(p.timer);
      p.playing = playing; p.following = following;
      play.textContent = playing ? 'Pause' : 'Play';
      play.setAttribute('aria-label', play.textContent + ' replay');
    };
    p.jump = (index, follow = false) => { playback(false, follow); p.seek(index); };
    p.suspend = () => { playback(false, p.following); ++p.request; p.loading = null; };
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
  const old = p.run.frames[p.index]?.n;
  p.run = run; p.title.textContent = run.owner + (run.live ? ' · Live' : ' · Recent'); p.live.hidden = !run.live;
  p.range.max = String(Math.max(0, run.frames.length - 1)); p.range.disabled = !run.frames.length; p.play.disabled = !run.frames.length;
  // The index is polled every second: rebuild steps only when frames change, so a focused step keeps its focus.
  const shape = run.frames.length + ':' + (run.frames[0]?.n ?? '');
  if (p.shape !== shape) { p.shape = shape; p.steps.replaceChildren(); p.markers.replaceChildren(); }
  if (p.steps.childElementCount === 0 && p.markers.childElementCount === 0) run.frames.forEach((f, i) => { if (!f.step) return;
    const li = replayNode('li'), b = replayNode('button', ((f.at - run.at) / 1000).toFixed(1) + 's · ' + window.DotCopy.toolStatus(f.step)); b.type = 'button'; b.dataset.frame = String(i);
    const jump = () => p.jump(i); b.addEventListener('click', jump); li.append(b); p.steps.append(li);
    const marker = replayNode('button'); marker.type = 'button'; marker.title = window.DotCopy.toolStatus(f.step); marker.setAttribute('aria-label', window.DotCopy.toolStatus(f.step)); marker.style.left = (run.frames.length > 1 ? i / (run.frames.length - 1) * 100 : 0) + '%'; marker.addEventListener('click', jump); p.markers.append(marker);
  });
  p.seek(p.following ? run.frames.length - 1 : Math.max(0, run.frames.findIndex(f => f.n === old)));
  return p;
}
let replayLoading = false, replayGeneration = 0, replayTimer, runsTimer;
async function refreshReplays(force = false) {
  if (!api?.replays || !panelOpen || replayLoading || document.hidden && force !== true) return;
  const generation = replayGeneration;
  replayLoading = true;
  try {
    const result = await api.replays(); if (!result?.ok || generation !== replayGeneration) return;
    const ids = new Set(result.runs.map(r => r.id));
    for (const [id, p] of players) if (!ids.has(id)) { clearTimeout(p.timer); ++p.request; p.root.remove(); players.delete(id); }
    for (const run of result.runs) replayPlayer(run);
    $('replays').hidden = !result.runs.length;window.DotPageMotion?.rows($('replayList'));
  } finally { replayLoading = false; }
}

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
      link.onclick = async e => { e.preventDefault(); await refreshReplays(); const player = players.get(id); if (player) player.root.scrollIntoView({ block: 'start' }); else say('Replay expired or recording is off'); };
      row.append(link);
    }
    return row;
  }));
  $('routineRuns').hidden = !r.runs.length;
  if (r.runs.length) window.DotPageMotion?.rows($('routineRunList'));
}
// A retained WebContentsView may still report visible after its drawer closes. Respect
// both signals and keep the scrub position, without playing or decoding while away.
function syncReplayVisibility() {
  clearInterval(replayTimer); clearInterval(runsTimer);
  replayTimer = runsTimer = null;
  if (!panelOpen || document.hidden) {
    ++replayGeneration; ++runsVersion;
    for (const player of players.values()) player.suspend();
    return;
  }
  if (api?.replays) { refreshReplays(); replayTimer = setInterval(refreshReplays, 1000); }
  if (api?.runs) { refreshRoutineRuns(); runsTimer = setInterval(refreshRoutineRuns, 2000); }
}
if (api?.runs) api.on('routines:update', refreshRoutineRuns);
api?.on('ghosts:view', ({ open }) => {
  if (panelOpen === open) return;
  panelOpen = open;
  if (open) refresh();
  syncReplayVisibility();
});
document.addEventListener('visibilitychange', syncReplayVisibility);
syncReplayVisibility();

$('manageSchedules').onclick = () => api.schedules();

api.on('schedules:replay', async ({ id }) => { while (replayLoading) await new Promise(resolve => setTimeout(resolve, 50)); await refreshReplays(true); const player = players.get(id); if (player) player.root.scrollIntoView({ block: 'start' }); else say('Replay expired or recording is off'); });
