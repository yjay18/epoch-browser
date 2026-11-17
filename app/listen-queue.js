// §197: the listen queue. /listen reads the reading list's unread articles aloud one after another, oldest first, in one
// tab: when the player finishes an article it is marked read and the next one loads there and plays. Closing the player,
// going elsewhere in that tab or closing it ends the queue. Not in a private window (it has no reading list).
'use strict';
const queues = new WeakMap(); // W -> { tab, ids, at, advancing, off }
const BAD = message => ({ ok: false, error: 'bad-input', message });

function end(W) { const q = queues.get(W); if (!q) return; queues.delete(W); q.off?.(); }
function waitLoad(wc) {
  return new Promise(resolve => {
    if (wc.isDestroyed()) return resolve(false);
    const done = ok => { clearTimeout(timer); wc.removeListener('did-finish-load', yes); wc.removeListener('did-fail-load', no); resolve(ok); };
    const yes = () => done(true), no = (_e, code, _d, _u, main) => { if (main !== false && code !== -3) done(false); };
    const timer = setTimeout(() => done(false), 30000);
    wc.on('did-finish-load', yes); wc.on('did-fail-load', no);
  });
}
async function play(W, q) {
  const wc = W.tabs.wcOf(q.tab);
  if (!wc || !(await waitLoad(wc)) || queues.get(W) !== q) { if (queues.get(W) === q) end(W); return BAD('The article did not load'); }
  q.advancing = false;
  const r = await require('./read-aloud').start(W, q.tab, { listen: true });
  if (!r.ok && queues.get(W) === q) end(W);
  return r;
}
/** /listen: the unread articles, oldest first, in a new tab. */
async function begin(W) {
  if (W.profile.incognito) return { ok: false, error: 'incognito', message: 'Not in a private window' };
  const list = require('./reading-list').of(W.profile), items = list.list().filter(x => !x.read).reverse();
  if (!items.length) return { ok: false, error: 'not-found', message: 'Nothing unread in your reading list' };
  end(W);
  const tab = W.tabs.create({ url: items[0].url, activate: true }), wc = W.tabs.wcOf(tab);
  const q = { tab, ids: items.map(x => x.id), at: 0, advancing: true };
  const nav = (e, _u, inPlace, main) => { if ((e?.isMainFrame ?? main) && !(e?.isSameDocument ?? inPlace) && !q.advancing && queues.get(W) === q) end(W); };
  const gone = () => { if (queues.get(W) === q) end(W); };
  wc.on('did-start-navigation', nav); wc.once('destroyed', gone);
  q.off = () => { if (!wc.isDestroyed()) { wc.removeListener('did-start-navigation', nav); wc.removeListener('destroyed', gone); } };
  queues.set(W, q);
  const r = await play(W, q);
  return r.ok ? { ok: true, count: items.length } : r;
}
/** The player finished an article: mark it read, then the next one, or the queue ends. */
async function finished(W) {
  const q = queues.get(W);
  if (!q) return { ok: true, done: true };
  const list = require('./reading-list').of(W.profile);
  list.update(q.ids[q.at], { read: true });
  let next = null;
  while (++q.at < q.ids.length && !(next = list.get(q.ids[q.at])));
  const wc = W.tabs.wcOf(q.tab);
  if (!next || !wc) { end(W); return { ok: true, done: true }; }
  q.advancing = true;
  wc.loadURL(next.url).catch(() => {});
  const r = await play(W, q);
  return r.ok ? { ok: true, done: false } : r;
}
/** The player was closed: the queue ends with it. */
function stopped(W) { end(W); }
function register(ctx) {
  ctx.handle('reading-list:listen', (_p, { W }) => begin(W), ['shell']);
}
module.exports = { begin, finished, stopped, end, register, _queue: W => queues.get(W) };
