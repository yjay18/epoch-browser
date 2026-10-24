// The ghost panel (dot://ghosts): one card per ghost tab with a live thumbnail, who owns it, its current step and cost,
// and Stop / Take over / Peek. OWNER: GHOST builder (pass 4). Contract: ../ARCHITECTURE.md 16.4.
// Every string here (owner names, steps, URLs, titles) can come from a model or a page: textContent only, never innerHTML.
'use strict';

const api = window.dotGhost;
const $ = id => document.getElementById(id);
const KIND = { agent: 'dot agent', plugin: 'plugin', mcp: 'outside agent' };
const cards = new Map(); // ghost id -> { li, img, kind, owner, url, step, cost, space, iso, peek }
let ghosts = [], peekId = null, sayTimer = null;

const money = usd => (!(usd > 0) ? '$0' : usd < 0.0001 ? '<$0.0001' : '$' + (usd < 1 ? String(+usd.toFixed(4)) : usd.toFixed(2)));
const where = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? (u.host + u.pathname).replace(/\/$/, '') : 'blank page'; } catch { return 'blank page'; } };
const who = g => (KIND[g.ownerKind] || g.ownerKind) + ' · ' + g.owner;

function say(text) {
  $('status').textContent = text;
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { $('status').textContent = ''; }, 4000);
}

function card(g) {
  let c = cards.get(g.id);
  if (!c) {
    const li = $('card').content.firstElementChild.cloneNode(true), q = s => li.querySelector(s);
    c = { li, img: q('img'), kind: q('.kind'), owner: q('.owner'), url: q('.url'), step: q('.step'),
      cost: q('.cost'), space: q('.space'), iso: q('.iso'), peek: q('[data-act=peek]') };
    li.addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b) act(b.dataset.act, g.id); });
    cards.set(g.id, c);
  }
  c.kind.textContent = KIND[g.ownerKind] || g.ownerKind;
  c.owner.textContent = g.owner;
  c.url.textContent = where(g.url);
  c.url.title = g.title || g.url || '';
  c.step.textContent = g.step || 'starting';
  c.cost.textContent = money(g.cost);
  c.space.textContent = g.space;
  c.iso.textContent = g.isolated ? 'isolated session' : '';
  c.peek.textContent = peekId === g.id ? 'un-peek' : 'peek';
  c.li.classList.toggle('peeked', peekId === g.id);
  return c.li;
}

/** s = { ghosts, cap, peek } from ghosts:list or ghosts:update. Cards are kept, so thumbnails do not flash. */
function render(s) {
  if (!s || !Array.isArray(s.ghosts)) return;
  ghosts = s.ghosts;
  peekId = s.peek ?? null;
  const ids = new Set(ghosts.map(g => g.id)), list = $('list');
  for (const [id, c] of cards) if (!ids.has(id)) { c.li.remove(); cards.delete(id); }
  for (const g of ghosts) list.appendChild(card(g)); // appendChild moves a kept card into order
  $('empty').hidden = ghosts.length > 0;
  $('count').textContent = ghosts.length ? String(ghosts.length) : '';
  $('cap').textContent = `dot agents: up to ${Number(s.cap) || 4} ghost tabs per task · outside agents: no limit`;
  const p = ghosts.find(g => g.id === peekId);
  $('normal').hidden = !!p;
  $('peekbar').hidden = !p;
  if (p) { $('peekWho').textContent = who(p); $('peekUrl').textContent = where(p.url); }
}

const refresh = () => api.list().then(r => { if (r && r.ok) render(r); });

async function act(what, id) {
  const r = what === 'stop' ? await api.stop(id) : what === 'take' ? await api.takeOver(id) : await api.peek(id, peekId !== id);
  if (!r || !r.ok) say((r && r.message) || 'that did not work');
  else if (what === 'take') say(r.adopted ? 'it is a normal tab now' : 'opened as a normal tab');
  refresh();
}

if (!api) {
  $('empty').textContent = 'open this page from dot to see ghost tabs';
} else {
  api.on('ghosts:update', render);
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
