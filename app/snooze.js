// §193: snooze a tab. It closes now and comes back in its space, in the background, at the chosen time; like schedules it
// only reopens the page. Per profile in snoozed.json (backups carry it); a private window has no snooze. A time that passed
// while Epoch was closed reopens at the next start.
'use strict';
const path = require('node:path'), store = require('./store'), profiles = require('./profiles');
const FILE = 'snoozed.json', MAX = 500, CHECK_MS = 30000;
const web = url => /^https?:\/\//i.test(String(url || ''));

function create(P) {
  const file = !P.incognito && P.dir ? path.join(P.dir, FILE) : null, raw = file ? store.readJson(file, 1024 * 1024) : null;
  let items = raw?.v === 1 && Array.isArray(raw.items) ? raw.items.filter(valid).slice(-MAX) : [];
  const save = () => { if (file) store.writePrivate(file, JSON.stringify({ v: 1, items })); };
  return {
    list: () => items.slice(),
    add(x) { if (!valid(x)) throw Error('Invalid snooze'); items = [...items, x].slice(-MAX); save(); return x; },
    /** The items due at now, taken out of the store. */
    take(now) { const due = items.filter(x => x.at <= now); if (due.length) { items = items.filter(x => x.at > now); save(); } return due; },
    dispose() {}
  };
}
function valid(x) {
  return !!x && web(x.url) && x.url.length <= 4096 && typeof x.title === 'string' && x.title.length <= 300 && typeof x.space === 'string' && x.space.length <= 32 && Number.isSafeInteger(x.at);
}
const of = profiles.scoped(create);

/** The menu's times, from now (local time): later today (+3 h), this evening (19:00, before 17:00 only), tomorrow 9:00, next Monday 9:00. */
function times(now = new Date()) {
  const at = (days, h) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const monday = ((8 - now.getDay()) % 7) || 7;
  return [{ id: 'later', label: 'Later today', at: now.getTime() + 3 * 3600e3 },
    ...(now.getHours() < 17 ? [{ id: 'evening', label: 'This evening', at: at(0, 19) }] : []),
    { id: 'tomorrow', label: 'Tomorrow', at: at(1, 9) }, { id: 'week', label: 'Next week', at: at(monday, 9) }];
}
/** Close tab id of manager m now; it comes back at `at`. */
function snooze(P, m, id, at) {
  const t = m?.list().tabs.find(x => x.id === id);
  if (!P || P.incognito || !t || t.homeItem || t.internal || t.error || !web(t.url) || !Number.isSafeInteger(at) || at <= Date.now()) return { ok: false, error: 'bad-input' };
  of(P).add({ url: t.url, title: String(t.title || '').slice(0, 300), space: m.spaceOf(id) || '', at });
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
  const tick = () => { const seen = new Set(); for (const W of ctx.windows()) if (W.tabs && W.profile && !seen.has(W.profile.id)) { seen.add(W.profile.id); try { wake(W.profile, W.tabs); } catch {} } };
  const timer = setInterval(tick, CHECK_MS); timer.unref?.();
  setTimeout(tick, 5000).unref?.(); // and soon after start: a time that passed while Epoch was closed
}
module.exports = { of, times, snooze, wake, menuItems, register, FILE };

if (require.main === module) {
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
    console.log('snooze self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
