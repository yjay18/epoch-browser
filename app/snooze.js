// §193: snooze a tab. It closes now and comes back in its space, in the background, at the chosen time; like schedules it
// only reopens the page. Per profile in snoozed.json (backups carry it); a private window has no snooze. A time that passed
// while Epoch was closed reopens at the next start.
'use strict';
const path = require('node:path'), store = require('./store'), profiles = require('./profiles');
const FILE = 'snoozed.json', MAX = 500, CHECK_MS = 30000;
const web = url => /^https?:\/\//i.test(String(url || ''));

function create(P) {
  const file = !P.incognito && P.dir ? path.join(P.dir, FILE) : null, raw = file ? store.readJson(file, 8 * 1024 * 1024) : null; // §457: MAX tabs with the longest addresses fit
  let items = raw?.v === 1 && Array.isArray(raw.items) ? raw.items.filter(valid).slice(-MAX) : [];
  const save = next => { if (file) store.savePrivate(file, JSON.stringify({ v: 1, items: next })); items = next; };
  return {
    list: () => items.slice(),
    /** Throws when it cannot be saved or MAX are waiting: nothing is snoozed then. */
    add(x) { if (!valid(x)) throw Error('Invalid snooze'); if (items.length >= MAX) throw Object.assign(Error('full'), { code: 'full' }); save([...items, x]); return x; },
    /** The items due at now, taken out of the store. One that cannot be taken off the disk still comes back now. */
    take(now) { const due = items.filter(x => x.at <= now), rest = items.filter(x => x.at > now); if (due.length) try { save(rest); } catch { items = rest; } return due; },
    dispose() {}
  };
}
function valid(x) {
  return !!x && web(x.url) && x.url.length <= 4096 && typeof x.title === 'string' && x.title.length <= 300 && typeof x.space === 'string' && x.space.length <= 32 && Number.isSafeInteger(x.at);
}
const of = profiles.scoped(create);
let ctxRef = null;

/** The menu's times, from now (local time): later today (+3 h), this evening (19:00, before 17:00 only), tomorrow 9:00, next Monday 9:00. */
function times(now = new Date()) {
  const at = (days, h) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const monday = ((8 - now.getDay()) % 7) || 7;
  return [{ id: 'later', label: 'Later today', at: now.getTime() + 3 * 3600e3 },
    ...(now.getHours() < 17 ? [{ id: 'evening', label: 'This evening', at: at(0, 19) }] : []),
    { id: 'tomorrow', label: 'Tomorrow', at: at(1, 9) }, { id: 'week', label: 'Next week', at: at(monday, 9) }];
}
/** Close tab id of manager m now; it comes back at `at`. A promise only while its page may ask. */
function snooze(P, m, id, at) {
  const t = m?.list().tabs.find(x => x.id === id);
  if (!P || P.incognito || !t || t.homeItem || t.internal || t.error || !web(t.url) || !Number.isSafeInteger(at) || at <= Date.now()) return { ok: false, error: 'bad-input' };
  if (m.mayLeavePages?.([id])) return m.leavePages([id]).then(ok => (ok ? snooze(P, m, id, at) : { ok: false, error: 'cancelled' })); // §457: something unsaved there: asked first
  try { of(P).add({ url: t.url, title: String(t.title || '').slice(0, 300), space: m.spaceOf(id) || '', at }); }
  catch (e) { // §457: the tab stays open, or it would be gone
    const message = e.code === 'full' ? `The tab could not be snoozed: ${MAX} are waiting already.` : 'The tab could not be snoozed. Check free space and folder access.';
    ctxRef?.forProfile(P).notify?.({ title: 'Epoch · Snooze', body: message });
    return { ok: false, error: 'write-failed', message };
  }
  m.close(id, { quiet: true }); // not in ⌘⇧T's list: it is coming back
  return { ok: true };
}
/** Reopen what is due in P's window m, in the background. */
function wake(P, m, now = Date.now()) {
  if (!P || P.incognito || !m) return 0;
  const due = of(P).take(now);
  for (const x of due) m.create({ url: x.url, space: m.spaces.has(x.space) ? x.space : m.currentSpace(), activate: false });
  return due.length;
}
/** The tab menu's Snooze submenu. */
function menuItems(P, m, id) {
  if (!P || P.incognito) return [];
  return [{ label: 'Snooze', submenu: times().map(x => ({ label: x.label, click: () => { if (m.has(id)) snooze(P, m, id, x.at); } })) }];
}
function register(ctx) {
  ctxRef = ctx;
  const tick = () => { const seen = new Set(); for (const W of ctx.windows()) if (W.tabs && W.profile && !seen.has(W.profile.id)) { seen.add(W.profile.id); try { wake(W.profile, W.tabs); } catch {} } };
  const timer = setInterval(tick, CHECK_MS); timer.unref?.();
  setTimeout(tick, 5000).unref?.(); // and soon after start: a time that passed while Epoch was closed
}
module.exports = { of, times, snooze, wake, menuItems, register, FILE };

if (require.main === module) (async () => {
  const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os');
  const t = times(new Date(2026, 10, 17, 10, 0)); // a Tuesday morning
  assert.deepEqual(t.map(x => x.id), ['later', 'evening', 'tomorrow', 'week']);
  assert.equal(new Date(t[1].at).getHours(), 19); assert.equal(new Date(t[2].at).getDate(), 18); assert.equal(new Date(t[3].at).getDay(), 1); assert.equal(new Date(t[3].at).getDate(), 23);
  assert.deepEqual(times(new Date(2026, 10, 17, 18, 0)).map(x => x.id), ['later', 'tomorrow', 'week'], 'no evening after 5 pm');
  assert.equal(new Date(times(new Date(2026, 10, 23, 8, 0)).at(-1).at).getDate(), 30, 'on a Monday: the next one');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-snooze-'));
  try {
    const s = create({ id: 'p', dir }), x = { url: 'https://a.test/x', title: 'X', space: 'home', at: 1000 };
    s.add(x); s.add({ ...x, url: 'https://b.test/', at: 5000 });
    assert.deepEqual(create({ id: 'p', dir }).take(2000).map(y => y.url), ['https://a.test/x'], 'kept on disk; only what is due');
    assert.equal(create({ id: 'p', dir }).list().length, 1, 'taken out once');
    assert.throws(() => s.add({ ...x, url: 'file:///etc/hosts' }));
    // §457: something unsaved asks first; Stay keeps the tab and stores nothing
    const P = { id: 'q', dir }, closed = []; let unsaved = true, stay = true;
    const m = { list: () => ({ tabs: [{ id: 7, url: 'https://form.test/', title: 'Form' }] }), spaceOf: () => 'home', close: id => closed.push(id),
      mayLeavePages: () => unsaved, leavePages: async () => { if (stay) return false; unsaved = false; return true; } };
    const before = of(P).list().length;
    assert.equal((await snooze(P, m, 7, Date.now() + 60000)).ok, false); assert.deepEqual([closed.length, of(P).list().length], [0, before]);
    stay = false; assert.equal((await snooze(P, m, 7, Date.now() + 60000)).ok, true); assert.deepEqual([closed, of(P).list().length], [[7], before + 1]);
    // a tab that cannot be put away stays open: a newer Epoch's file, then a full disk; what is due comes back all the same
    const N = { id: 'n', dir: path.join(dir, 'n') }, told = [], file = path.join(N.dir, FILE); fs.mkdirSync(N.dir); fs.writeFileSync(file, '{"v":2,"items":["kept"]}'); unsaved = false;
    ctxRef = { forProfile: () => ({ notify: n => told.push(n.body) }) };
    assert.equal(snooze(N, m, 7, Date.now() + 60000).error, 'write-failed'); assert.deepEqual([closed, told.length, fs.readFileSync(file, 'utf8')], [[7], 1, '{"v":2,"items":["kept"]}']);
    fs.mkdirSync(path.join(P.dir, FILE + '.tmp', 'x'), { recursive: true });
    assert.equal(snooze(P, m, 7, Date.now() + 60000).ok, false); assert.deepEqual([closed, of(P).list().length], [[7], before + 1]);
    assert.equal(of(P).take(Date.now() + 120000).length, before + 1); assert.equal(of(P).list().length, 0);
    // MAX tabs with the longest addresses are read back whole; one more is refused, and none of them makes room for it
    const F = { id: 'f', dir: path.join(dir, 'f') }, many = Array.from({ length: MAX }, (_, i) => ({ ...x, url: ('https://long.test/' + i + '?').padEnd(4096, 'x'), title: 'é'.repeat(300), at: Date.now() + 9e5 })); fs.mkdirSync(F.dir);
    fs.writeFileSync(path.join(F.dir, FILE), JSON.stringify({ v: 1, items: many }));
    assert.equal(of(F).list().length, MAX); assert.match(snooze(F, m, 7, Date.now() + 60000).message, /500 are waiting/); assert.deepEqual([closed, of(F).list()[0].url], [[7], many[0].url]);
    console.log('snooze self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
