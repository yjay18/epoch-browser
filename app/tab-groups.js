// Tab groups: names, colours, the order rules and the tab model's IPC (drag commits, group edits, the tab search list).
// OWNER: MODEL builder (the tab pass). Contract: ARCHITECTURE.md 27.2, 27.4, 27.8 and 27.11. The groups themselves live in
// each window's TabManager (tabs.js); this module holds the pure helpers and the handlers. No Electron at the top level.
'use strict';

const { PALETTE } = require('./profiles');

const NAMES = ['Orange', 'Blue', 'Green', 'Purple', 'Yellow', 'Red', 'Grey'];
/** The group colours: the profile palette, in its order, with the names the group menu shows. */
const COLORS = Object.freeze(PALETTE.map((hex, i) => Object.freeze({ hex, name: NAMES[i] || 'Colour ' + (i + 1) })));
const MAX_NAME = 40;
const MAX_GROUPS = 50; // per space
// control characters, plus the invisible ones that reorder or hide text: bidi controls, line separators, zero widths
// (ZWNJ and ZWJ stay: scripts and emoji need them)
const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
const BAD = { ok: false, error: 'bad-input' };
const NO_TAB = { ok: false, error: 'no-tab', message: 'no such tab here' };
const NOT_FOUND = { ok: false, error: 'not-found', message: 'that group is gone' };

let tabsOf = P => require('./tabs').of(P); // lazy: tabs.js requires this module; the self-check swaps in a fake

/** A group name: a string, trimmed, no control characters, at most 40 characters ('' = unnamed). @returns {string|null} */
function cleanName(v) {
  if (typeof v !== 'string' || CTRL.test(v)) return null;
  const s = v.trim();
  return s.length <= MAX_NAME ? s : null;
}
/** @returns {boolean} one of the palette's hex values */
const isColor = c => typeof c === 'string' && PALETTE.includes(c);
/** The first palette colour not in used, else the next one round. @returns {string} */
function nextColor(used = []) {
  const taken = new Set(Array.isArray(used) ? used : []);
  return PALETTE.find(c => !taken.has(c)) || PALETTE[taken.size % PALETTE.length];
}

/**
 * Pure (27.2): [{id, pinned, group, with, side}] in strip order -> the same entries (copies) in the order invariants 1-3
 * give with the least movement, each with its normalized `pinned` (boolean) and `group` (number | null):
 * a split pair (each names the other in `with`) becomes one unit, left then right, at its first member's place, sharing
 * the left side's pin and group; pinned units come first in their own order and lose their group; each group's units
 * gather at its first unit's place, so groups are contiguous and no ungrouped unit sits inside one.
 */
function order(entries) {
  if (!Array.isArray(entries)) return [];
  const list = entries.filter(e => e && typeof e === 'object');
  const byId = new Map(list.map(e => [e.id, e])), seen = new Set(), units = [];
  for (const e of list) {
    if (seen.has(e.id)) continue;
    const p = e.with != null ? byId.get(e.with) : null;
    const members = p && p !== e && !seen.has(p.id) && p.with === e.id ? (e.side === 'right' ? [p, e] : [e, p]) : [e];
    for (const x of members) seen.add(x.id);
    const pinned = members[0].pinned === true, group = pinned || members[0].group == null ? null : members[0].group;
    units.push({ pinned, group, members: members.map(x => ({ ...x, pinned, group })) });
  }
  const out = units.filter(u => u.pinned), rest = units.filter(u => !u.pinned), placed = new Set();
  for (const u of rest) {
    if (u.group === null) out.push(u);
    else if (!placed.has(u.group)) { placed.add(u.group); out.push(...rest.filter(v => v.group === u.group)); }
  }
  return out.flatMap(u => u.members);
}

const nat = v => Number.isInteger(v) && v >= 0;

/** IPC (27.11). Each handler acts on tabs.of(meta.profile), the sender's window inside a handler (27.3). */
function register(ctx) {
  const withTabs = fn => (p, meta) => { const m = tabsOf(meta.profile); return m ? fn(m, p) : NO_TAB; };

  // a drag commit: index counts the current space's strip with the unit taken out; group: a number joins, null leaves
  ctx.handle('tabs:move', withTabs((m, p) => {
    if (!Number.isInteger(p.id) || !nat(p.index) || !(p.group === undefined || p.group === null || Number.isInteger(p.group))) return BAD;
    if (!m.list().tabs.some(t => t.id === p.id)) return NO_TAB;
    if (Number.isInteger(p.group) && (m.groupOf(p.group) || {}).space !== m.currentSpace()) return BAD;
    return m.move(p.id, p.index, p.group === undefined ? {} : { group: p.group }) ? { ok: true } : BAD;
  }));

  // §311: multi-tab drag reorder within the current space's strip; index counts the strip with the dragged tabs removed
  ctx.handle('tabs:move-many', withTabs((m, p) => {
    if (!Array.isArray(p.ids) || !p.ids.length || p.ids.length > 500 || p.ids.some(x => !Number.isInteger(x)) || !nat(p.index)
      || !(p.group === undefined || p.group === null || Number.isInteger(p.group))) return BAD;
    if (Number.isInteger(p.group) && (m.groupOf(p.group) || {}).space !== m.currentSpace()) return BAD;
    const strip = m.list().tabs, set = new Set(p.ids), ordered = [];
    for (const t of strip) {
      if (!set.has(t.id) || t.homeItem || t.tour) continue;
      if (!ordered.includes(t.id)) ordered.push(t.id);
      if (t.split?.with != null && !ordered.includes(t.split.with)) ordered.push(t.split.with);
    }
    if (!ordered.length) return NO_TAB;
    const orderedSet = new Set(ordered), rest = strip.filter(t => !orderedSet.has(t.id));
    const beforeId = p.index < rest.length ? rest[p.index].id : null;
    const opt = p.group === undefined ? {} : { group: p.group };
    const moved = new Set();
    for (const id of ordered) {
      if (moved.has(id)) continue;
      const pair = m.splitOf?.(id), unit = pair ? [pair.left, pair.right] : [id];
      for (const u of unit) moved.add(u);
      const cur = m.list().tabs.filter(t => !unit.includes(t.id));
      const at = beforeId == null ? cur.length : Math.max(0, cur.findIndex(t => t.id === beforeId));
      if (!m.move(id, at, opt)) return BAD;
    }
    return { ok: true };
  }));

  ctx.handle('tabs:move-group', withTabs((m, p) => {
    if (!Number.isInteger(p.group) || !nat(p.index)) return BAD;
    if ((m.groupOf(p.group) || {}).space !== m.currentSpace()) return NOT_FOUND;
    return m.moveGroup(p.group, p.index) ? { ok: true } : BAD;
  }));

  ctx.handle('groups:update', withTabs((m, p) => {
    if (!Number.isInteger(p.group)) return BAD;
    if (!m.groupOf(p.group)) return NOT_FOUND;
    const patch = {};
    for (const k of ['name', 'color', 'collapsed']) if (p[k] !== undefined) patch[k] = p[k];
    const g = m.updateGroup(p.group, patch);
    return g ? { ok: true, group: g } : BAD;
  }));

  // The ordinary tab list remains window-local. Only the search surface in the
  // main bar can explicitly request other windows, and only for this profile.
  function rowsOf(m, otherWindow = 0) {
    const l = m.list(), all = m.listAll(), act = m.activeId(), labels = new Map(l.spaces.map(s => [s.name, s.label || s.name]));
    const out = [];
    for (const space of [l.space, ...l.spaces.map(s => s.name).filter(n => n !== l.space)]) {
      const s = all.spaces[space];
      if (!s) continue;
      const gs = new Map((s.groups || []).map(g => [g.id, g]));
      for (const t of s.tabs) {
        if (t.tour || otherWindow && t.homeItem) continue;
        const g = gs.get(t.group);
        out.push({ id: t.id, title: t.title, url: t.url, space, spaceLabel: labels.get(space) || space, current: !otherWindow && space === l.space,
          active: !otherWindow && t.id === act, ...(otherWindow ? { otherWindow } : {}),
          ...(t.pinned ? { pinned: true } : {}), ...(g ? { group: { id: g.id, name: g.name, color: g.color } } : {}),
          ...(t.audible ? { audible: true } : {}), ...(t.muted ? { muted: true } : {}), ...(t.favicon ? { favicon: t.favicon } : {}) });
      }
    }
    return out;
  }
  ctx.handle('tabs:all', withTabs(m => ({ ok: true, tabs: rowsOf(m) })));
  const isBar = ({ W, profile, sender }) => !!sender && W?.profile === profile && sender === W.shellView?.webContents;
  let audioKey = 0;
  function withAudio(owner, row, bindings, previous) {
    if (!/^https?:/.test(row.url)) return row;
    const wc = owner.tabs.wcOf?.(row.id);
    if (!wc || wc.isDestroyed()) return row;
    const player = require('./media-player'), playback = player.tabPlayback(owner,row.id);
    if (!row.audible && !row.muted && !playback) return row;
    const page = require('./page-document'), before = page.snapshot(wc);
    if (before.url !== row.url || page.navigating(wc)) return row;
    const old = previous?.get(row.id), key = old?.wc === wc && old.before.url === before.url &&
      page.same(old.before,before) ? old.key : ++audioKey;
    bindings.set(row.id, { key, wc, before, windowId:owner.win.id });
    row.audio = { key, playback, visualizing:require('./visualizer').visualizing(wc) };
    return row;
  }
  ctx.handle('tabs:search', ({ open }, meta) => {
    if (!isBar(meta)) return { ok: false, error: 'forbidden' };
    const { W, profile } = meta;
    if (open === false) { W.tabSearchResults = W.tabAudioResults = null; return { ok: true }; }
    if (open !== true) return BAD;
    const audio = new Map(), targets = new Map();
    const rows = rowsOf(W.tabs).map(row=>withAudio(W,row,audio,W.tabAudioResults));
    if (!profile.incognito) ctx.windowsOf(profile).forEach((other, index) => {
      if (other === W || other.profile !== profile || !other.tabs || other.win.isDestroyed()) return;
      for (const row of rowsOf(other.tabs, index + 1)) {
        rows.push(withAudio(other,row,audio,W.tabAudioResults));
        targets.set(row.id, other.win.id);
      }
    });
    W.tabSearchResults = targets;
    W.tabAudioResults = audio;
    return { ok: true, tabs: rows };
  });
  // Unlike the compact sidebar player these actions never fall through to the
  // latest sound. Bind to the displayed tab, its exact document and the owner.
  ctx.handle('tabs:audio-result', async ({ id, key, op }, meta) => {
    if (!isBar(meta)) return {ok:false,error:'forbidden'};
    if (!Number.isSafeInteger(id) || id<1 || !Number.isSafeInteger(key) ||
        !['mute','unmute','play','pause','visualize'].includes(op)) return BAD;
    const {W,profile} = meta, bound = W.tabAudioResults?.get(id);
    if (!bound || bound.key !== key) return NO_TAB;
    const target = ctx.windowsOf(profile).find(w=>w.profile===profile && w.win.id===bound.windowId &&
      (!profile.incognito || w===W) && !w.win.isDestroyed());
    const {wc,before} = bound, page = require('./page-document');
    const current = () => target?.profile===profile && !target.win.isDestroyed() &&
      target.tabs?.wcOf(id)===wc && page.current(wc,before) && wc.getURL()===before.url && !page.navigating(wc);
    if (!current()) return NO_TAB;
    if (op==='mute' || op==='unmute') return target.tabs.setMuted(id,op==='mute') ? {ok:true} : NO_TAB;
    const media = require('./media-player'), playback = media.tabPlayback(target,id);
    if (!playback || (op==='play' ? playback!=='paused' : playback!=='playing')) {
      return {ok:false,error:'refused',message:'Playback changed. Choose the tab again.'};
    }
    if (op!=='visualize') return media.setPlayback(wc,op,current);
    const viz = require('./visualizer');
    if (target!==W) ctx.focusWindow(target);
    if (!current()) return NO_TAB;
    await viz.open(target,{tabId:id});
    return current() && viz.visualizing(wc) ? {ok:true} : NO_TAB;
  });
  ctx.handle('tabs:focus-result', ({ id }, meta) => {
    if (!isBar(meta) || meta.profile.incognito) return { ok: false, error: 'forbidden' };
    if (!Number.isSafeInteger(id) || id < 1) return BAD;
    // Bind to the displayed result, never to a renderer-supplied window index.
    // Tab ids are application-wide and change when a tab moves between windows.
    const { W, profile } = meta, windowId = W.tabSearchResults?.get(id);
    if (windowId == null) return NO_TAB;
    const target = ctx.windowsOf(profile).find(w => w !== W && w.profile === profile && w.win.id === windowId && !w.win.isDestroyed());
    if (!target?.tabs?.has(id) || !target.tabs.activate(id)) return NO_TAB;
    ctx.focusWindow(target);
    return { ok: true };
  });
}

module.exports = { COLORS, MAX_NAME, MAX_GROUPS, CTRL, cleanName, isColor, nextColor, order, register };

// node tab-groups.js (npm run check): the helpers, order, and every handler against a fake manager.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.deepEqual(COLORS.map(c => c.hex), PALETTE); assert.equal(COLORS[0].name, 'Orange'); assert.ok(Object.isFrozen(COLORS[0]));
  assert.deepEqual(COLORS.map(c => c.name), NAMES);
  assert.equal(cleanName('  Research '), 'Research'); assert.equal(cleanName(''), ''); assert.equal(cleanName('x'.repeat(41)), null);
  assert.equal(cleanName('x'.repeat(40)), 'x'.repeat(40));
  for (const bad of [null, 3, 'a\nb', 'a\u0007', 'a\u0085', 'Work \u202egnikn\u202c', 'a\u2028b', 'a\u2066b\u2069', 'a\u200bb', '\ufeffa']) assert.equal(cleanName(bad), null, JSON.stringify(bad));
  assert.equal(cleanName('\u{1F468}\u200d\u{1F469}'), '\u{1F468}\u200d\u{1F469}', 'an emoji sequence (ZWJ) is a name');
  assert.ok(isColor(PALETTE[2]) && !isColor('#000000') && !isColor('red') && !isColor(null));
  assert.equal(nextColor([]), PALETTE[0]); assert.equal(nextColor([PALETTE[0], PALETTE[1]]), PALETTE[2]);
  assert.equal(nextColor([PALETTE[1]]), PALETTE[0], 'the first free one');
  assert.equal(nextColor(PALETTE), PALETTE[0], 'every colour in use: round again'); assert.equal(nextColor('x'), PALETTE[0]);

  // order: ids only, and the normalized fields
  const ids = es => order(es).map(e => e.id);
  const E = (id, o = {}) => ({ id, pinned: false, group: null, ...o });
  assert.deepEqual(order(null), []); assert.deepEqual(order([null, 3]), []);
  assert.deepEqual(ids([E(1), E(2), E(3)]), [1, 2, 3], 'nothing to do: nothing moves');
  assert.deepEqual(ids([E(1), E(2, { pinned: true }), E(3), E(4, { pinned: true })]), [2, 4, 1, 3], 'pins first, in their order');
  assert.deepEqual(ids([E(1, { group: 7 }), E(2), E(3, { group: 7 }), E(4, { group: 8 }), E(5, { group: 7 })]), [1, 3, 5, 2, 4], 'a group gathers at its first tab');
  assert.deepEqual(ids([E(1), E(2, { group: 7 }), E(3), E(4, { group: 7 })]), [1, 2, 4, 3], 'no ungrouped tab inside a group');
  let r = order([E(1, { pinned: true, group: 7 }), E(2, { group: 7 })]);
  assert.deepEqual(r.map(e => [e.id, e.pinned, e.group]), [[1, true, null], [2, false, 7]], 'a pinned tab loses its group');
  // split pairs: one unit, left then right, at the first member's place, with the left side's pin and group
  r = order([E(1), E(5, { with: 3, side: 'right', pinned: true }), E(2), E(3, { with: 5, side: 'left', group: 9 }), E(4, { group: 9 })]);
  assert.deepEqual(r.map(e => [e.id, e.pinned, e.group]), [[1, false, null], [3, false, 9], [5, false, 9], [4, false, 9], [2, false, null]]);
  assert.deepEqual(ids([E(1, { pinned: true, with: 2, side: 'left' }), E(3), E(2, { with: 1, side: 'right' })]), [1, 2, 3], 'the right side takes the left side\'s pin');
  assert.deepEqual(ids([E(1, { with: 9, side: 'left' }), E(2)]), [1, 2], 'a partner not in the list: a single tab');
  assert.deepEqual(ids([E(1), E(1), E(2)]), [1, 2], 'duplicates once');
  assert.equal(r[0].with, undefined); assert.ok(r[1] !== undefined && r[1].with === 5, 'other fields are kept');

  // the handlers against a fake manager (strip: 1 2 3 in home, 4 in work; group 7 = [2, 3] in home, 8 in work)
  const calls = [];
  const G = { 7: { id: 7, name: 'Read', color: PALETTE[1], collapsed: false, space: 'home', tabs: [2, 3] }, 8: { id: 8, name: '', color: PALETTE[0], collapsed: false, space: 'work', tabs: [4] } };
  const st = (id, space, o = {}) => ({ id, title: 'T' + id, url: 'https://t' + id + '.example/', space, ...o });
  const M = {
    currentSpace: () => 'home', activeId: () => 2,
    list: () => ({ space: 'home', tabs: [st(1, 'home'), st(2, 'home'), st(3, 'home')], spaces: [{ name: 'home', label: 'Home' }, { name: 'work', label: 'Work' }] }),
    listAll: () => ({ current: 'home', spaces: {
      work: { tabs: [st(4, 'work', { group: 8, muted: true })], groups: [G[8]] },
      home: { tabs: [st(1, 'home', { pinned: true, favicon: 'data:image/png;base64,x' }), st(2, 'home', { group: 7, audible: true }), st(3, 'home', { group: 7 })], groups: [G[7]] } } }),
    groupOf: gid => (Object.hasOwn(G, gid) ? G[gid] : null),
    move: (...a) => { calls.push(['move', ...a]); return true; }, moveGroup: (...a) => { calls.push(['moveGroup', ...a]); return true; },
    updateGroup: (gid, patch) => { calls.push(['updateGroup', gid, patch]); return patch.color === '#000000' ? null : { id: gid, name: 'x', color: PALETTE[1], collapsed: false }; }
  };
  const P = { id: 'aaaaaaaa' }, h = {};
  tabsOf = Q => (Q === P ? M : null);
  const windows = [], focused = [];
  register({ handle: (ch, fn) => { h[ch] = fn; }, windowsOf: () => windows, focusWindow: W => focused.push(W) });
  assert.deepEqual(Object.keys(h).sort(), ['groups:update', 'tabs:all', 'tabs:audio-result', 'tabs:focus-result', 'tabs:move', 'tabs:move-group', 'tabs:move-many', 'tabs:search']);
  const call = (ch, p = {}, Q = P) => h[ch](p, { profile: Q });
  assert.equal(call('tabs:move', { id: 1, index: 0 }, { id: 'other' }).error, 'no-tab', 'no window for that profile');
  for (const p of [{}, { id: '1', index: 0 }, { id: 1, index: -1 }, { id: 1, index: 1.5 }, { id: 1, index: 0, group: '7' }, { id: 1, index: 0, group: 8 }])
    assert.equal(call('tabs:move', p).error, 'bad-input', JSON.stringify(p));
  assert.equal(call('tabs:move', { id: 4, index: 0 }).error, 'no-tab', 'not in the current space');
  assert.equal(calls.length, 0);
  assert.deepEqual(call('tabs:move', { id: 1, index: 2 }), { ok: true }); assert.deepEqual(calls.at(-1), ['move', 1, 2, {}], 'group omitted: kept');
  call('tabs:move', { id: 1, index: 2, group: null }); assert.deepEqual(calls.at(-1), ['move', 1, 2, { group: null }]);
  call('tabs:move', { id: 1, index: 1, group: 7 }); assert.deepEqual(calls.at(-1), ['move', 1, 1, { group: 7 }]);
  for (const p of [{ group: 7 }, { group: '7', index: 0 }, { group: 7, index: -2 }]) assert.equal(call('tabs:move-group', p).error, 'bad-input', JSON.stringify(p));
  assert.equal(call('tabs:move-group', { group: 8, index: 0 }).error, 'not-found', 'another space\'s group');
  assert.equal(call('tabs:move-group', { group: 99, index: 0 }).error, 'not-found');
  assert.deepEqual(call('tabs:move-group', { group: 7, index: 0 }), { ok: true }); assert.deepEqual(calls.at(-1), ['moveGroup', 7, 0]);
  assert.equal(call('groups:update', { group: 'x' }).error, 'bad-input'); assert.equal(call('groups:update', { group: 99, name: 'a' }).error, 'not-found');
  assert.deepEqual(call('groups:update', { group: 7, name: 'Read', collapsed: true, junk: 1 }).ok, true);
  assert.deepEqual(calls.at(-1), ['updateGroup', 7, { name: 'Read', collapsed: true }], 'only the three fields go through');
  assert.equal(call('groups:update', { group: 7, color: '#000000' }).error, 'bad-input', 'the model refused it');
  // tabs:all: the current space first, then the others; the group as {id, name, color}; marks only when set
  const all = call('tabs:all');
  assert.ok(all.ok); assert.deepEqual(all.tabs.map(t => [t.id, t.space, t.spaceLabel, t.current, t.active]),
    [[1, 'home', 'Home', true, false], [2, 'home', 'Home', true, true], [3, 'home', 'Home', true, false], [4, 'work', 'Work', false, false]]);
  assert.deepEqual(all.tabs[1].group, { id: 7, name: 'Read', color: PALETTE[1] }); assert.equal(all.tabs[1].audible, true);
  assert.deepEqual([all.tabs[0].pinned, all.tabs[0].favicon, all.tabs[0].group, all.tabs[3].muted], [true, 'data:image/png;base64,x', undefined, true]);
  assert.ok(!('pinned' in all.tabs[1]) && !('muted' in all.tabs[1]) && !('favicon' in all.tabs[2]));
  const savedAll=M.listAll;M.listAll=()=>{const all=savedAll();all.spaces.home.tabs.push(st(99,'home',{tour:true}));return all;};
  assert(!call('tabs:all').tabs.some(t=>t.id===99),'tab search excludes the example');
  {
    const bar = {}, first = { profile:P, tabs:M, shellView:{webContents:bar} };
    const second = { profile:P, win:{ id:42, isDestroyed:()=>false }, tabs:{ ...M,
      listAll:()=>({ spaces:{ home:{ tabs:[st(7,'home',{homeItem:true}), st(8,'home',{tour:true}), st(9,'home',{audible:true})] } } }),
      has:id=>id===9, activate:id=>id===9 } };
    const foreign = { profile:{ id:'other' }, win:{id:5,isDestroyed:()=>false}, tabs:M };
    windows.push(first,second,foreign);
    const meta = { W:first, sender:bar, profile:P };
    assert.equal(h['tabs:search']({open:true},{...meta,sender:{}}).error, 'forbidden');
    assert.equal(h['tabs:focus-result']({id:9},meta).error,'no-tab');
    const search = h['tabs:search']({open:true},meta);
    assert.deepEqual(search.tabs.map(x=>x.id), [1,2,3,4,9]);
    assert.equal(search.tabs.at(-1).otherWindow,2); assert.equal(search.tabs.at(-1).audible,true);
    assert.equal(h['tabs:focus-result']({id:8},meta).error,'no-tab');
    assert.ok(h['tabs:focus-result']({id:9},meta).ok && focused[0]===second);
    windows.splice(1,1);
    assert.equal(h['tabs:focus-result']({id:9},meta).error,'no-tab');
    windows.push(second);
    h['tabs:search']({open:false},meta);
    assert.equal(h['tabs:focus-result']({id:9},meta).error,'no-tab');
    const incognito = { incognito:true }, priv = { ...meta, profile:incognito, W:{...first,profile:incognito} };
    assert.deepEqual(h['tabs:search']({open:true},priv).tabs.map(x=>x.id),[1,2,3,4]);
    assert.equal(h['tabs:focus-result']({id:9},priv).error,'forbidden');
  }
  // §311: tabs:move-many validation & consecutive reorder
  for (const p of [{}, { ids: [], index: 0 }, { ids: ['1'], index: 0 }, { ids: [1], index: -1 }, { ids: [1], index: 0, group: 8 }])
    assert.equal(call('tabs:move-many', p).error, 'bad-input', JSON.stringify(p));
  assert.equal(call('tabs:move-many', { ids: [999], index: 0 }).error, 'no-tab');
  calls.length = 0;
  assert.deepEqual(call('tabs:move-many', { ids: [1, 3], index: 1, group: null }), { ok: true });
  assert.equal(calls.filter(c => c[0] === 'move').length, 2, 'moves both selected tabs in strip order');
  console.log('tab-groups self-check ok');
}
