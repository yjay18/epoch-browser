// Profile-local whiteboard scenes beside Notes (§159); private profiles keep them in memory and never get a path.
// §161: one of them is the profile's canvas, the board /draw always opens. It has a fixed id and is never swept.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), store = require('./store'), core = require('./pages/draw-core');
const ID = /^[a-f0-9]{16}$/, MAIN = 'ca11ab1e00000000', BOARDS = 'b0a4d5b0a4d50000', /* §181 */ FRESH_MS = 60 * 60 * 1000, CHANGED = 'Drawing changed. Your edits are kept', LARGE = 'Drawing is too large', MISSING = 'Drawing not found';
const PREVIEW = /^(?:epoch|dot)-asset:[a-f0-9]{32}\.png$/, MEMORY_PREVIEW = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const reference = id => 'epoch-draw:' + id;
/** Drawing ids named in Markdown (`![](epoch-draw:<id>)` or legacy `![](dot-draw:<id>)`). */
const refs = markdown => [...new Set([...String(markdown).matchAll(/(?:epoch|dot)-draw:([a-f0-9]{16})\b/g)].map(m => m[1]))];
const idOK = id => typeof id === 'string' && ID.test(id);
const stamp = v => Number.isSafeInteger(v) && v >= 0;
function validate(d, memory = false) {
  if (!d || typeof d !== 'object' || !idOK(d.id) || !stamp(d.createdAt) || !stamp(d.updatedAt) || d.updatedAt < d.createdAt) throw Error('Invalid drawing');
  if (d.preview != null && !(typeof d.preview === 'string' && (PREVIEW.test(d.preview) || memory && MEMORY_PREVIEW.test(d.preview)))) throw Error('Invalid drawing');
  return { id: d.id, createdAt: d.createdAt, updatedAt: d.updatedAt, scene: core.scene(d.scene), ...(d.preview ? { preview: d.preview } : {}) };
}
/** dir: the profile's docs folder, or null for a private profile. */
function create(dir) {
  const folder = dir && path.join(dir, 'drawings'), all = new Map();
  const files = folder && fs.existsSync(folder) ? fs.readdirSync(folder) : [];
  // false when a file could not be read, or one was moved aside: its images must not be swept
  let complete = !files.some(f => f.includes('.json.bad')), unreadable = 0;
  for (const file of files.filter(f => /^[a-f0-9]{16}\.json$/.test(f))) {
    const at = path.join(folder, file), data = store.readJson(at, core.LIMITS.bytes + 65536);
    try { const d = validate(data); if (file !== d.id + '.json') throw Error('Invalid drawing'); all.set(d.id, d); }
    catch {
      complete = false; unreadable++;
      // §457: the canvas and Boards have fixed ids, so a new empty one would replace this file: a newer Epoch's stays untouched, any other is moved aside
      if (data && [MAIN + '.json', BOARDS + '.json'].includes(file)) data.scene?.v > 2 ? store.leaveAlone(at) : store.setAside(at);
    }
  }
  const write = d => {
    const json = JSON.stringify(d);
    if (Buffer.byteLength(json) > core.LIMITS.bytes) throw Error(LARGE);
    if (folder) { fs.mkdirSync(folder, { recursive: true, mode: 0o700 }); store.savePrivate(path.join(folder, d.id + '.json'), json); }
    all.set(d.id, d); return structuredClone(d);
  };
  const raw = id => { const d = idOK(id) && all.get(id); if (!d) throw Error(MISSING); return d; };
  let library; // undefined: not read yet
  const readLibrary = () => {
    const file = folder && path.join(folder, 'library.json'), j = file && store.readJson(file, core.LIMITS.bytes + 1024);
    if (!j) return null;
    try { if (j.v !== 1) throw Error('Invalid library'); return j.items.slice(0, 60).map(it => ({ name: String(it.name).slice(0, 60), elements: core.scene({ v: 2, elements: it.elements }).elements })).filter(it => it.elements.length); }
    catch { j.v > 1 ? store.leaveAlone(file) : store.setAside(file); return null; } // §457: never written over
  };
  const assetText = d => [d.preview, ...core.assets(d.scene)].filter(r => r && /^(?:epoch|dot)-asset:/.test(r)).join('\n');
  return {
    complete: () => complete, unreadable: () => unreadable,
    list: () => [...all.values()].sort((a,b)=>b.updatedAt-a.updatedAt).map(({id,preview,scene})=>({id,preview,paper:scene.paper})),
    add(id = crypto.randomBytes(8).toString('hex')) { const at = Date.now(); return write({ id, createdAt: at, updatedAt: at, scene: core.scene({ v: 2, elements: [] }) }); },
    /** The profile's one canvas, made the first time it is asked for. */
    main() { return all.has(MAIN) ? structuredClone(all.get(MAIN)) : this.add(MAIN); },
    /** §181: the profile's one Boards canvas, made the first time it is asked for. */
    boards() { return all.has(BOARDS) ? structuredClone(all.get(BOARDS)) : this.add(BOARDS); },
    has: id => idOK(id) && all.has(id), get: id => structuredClone(raw(id)),
    /** preview: undefined keeps the stored one. Refuses when the drawing changed since `expected`. */
    save(id, scene, expected, preview) {
      const old = raw(id);
      if (!Number.isSafeInteger(expected) || expected !== old.updatedAt) throw Error(CHANGED);
      return write(validate({ ...old, scene, updatedAt: Math.max(Date.now(), old.updatedAt + 1), ...(preview !== undefined ? { preview } : {}) }, !folder));
    },
    /** §175: the owner's library pieces ([{ name, elements }], at most 60), or null before the first save. */
    library() { return library === undefined ? (library = readLibrary()) && structuredClone(library) : library && structuredClone(library); },
    setLibrary(list) {
      if (!Array.isArray(list) || list.length > 60) throw Error('Invalid library');
      const clean = list.map(it => { if (!it || typeof it.name !== 'string' || it.name.length > 60) throw Error('Invalid library'); const elements = core.scene({ v: 2, elements: it.elements }).elements; if (!elements.length) throw Error('Invalid library'); return { name: it.name, elements }; });
      const json = JSON.stringify({ v: 1, items: clean });
      if (Buffer.byteLength(json) > core.LIMITS.bytes) throw Error(LARGE);
      if (folder) { fs.mkdirSync(folder, { recursive: true, mode: 0o700 }); store.savePrivate(path.join(folder, 'library.json'), json); }
      library = clean; return structuredClone(clean);
    },
    remove(id) { if (!all.delete(id)) return; if (folder) { fs.rmSync(path.join(folder, id + '.json'), { force: true }); fs.rmSync(path.join(dir, 'board-drafts', id + '.json'), { force: true }); } }, // §224: and its pending AI edit (docs.js §213)
    /** The image references every stored drawing still needs, as text for the Notes image sweep. */
    assetText: () => [...all.values()].map(assetText).join('\n'),
    /**
     * Drop drawings no note names any more: at once when a deleted note or template (`gone`) held the last reference,
     * otherwise once untouched for an hour, so a block inserted before its note's first autosave survives.
     * @returns {string[]} the image references the removed drawings held
     */
    sweep(used, gone = new Set(), now = Date.now()) {
      const freed = [];
      for (const d of [...all.values()]) if (d.id !== MAIN && d.id !== BOARDS && !used.has(d.id) && (gone.has(d.id) || now - d.updatedAt >= FRESH_MS)) { freed.push(assetText(d)); this.remove(d.id); }
      return freed;
    },
    dispose() { all.clear(); }
  };
}
module.exports = { create, validate, refs, reference, idOK, MAIN, BOARDS, CHANGED, LARGE, MISSING, FRESH_MS };

if (require.main === module) {
  const assert = require('node:assert/strict'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-drawings-')), el = (id, extra = {}) => ({ id, type: 'rect', x: 0, y: 0, w: 10, h: 10, stroke: 'ink', width: 2, rough: 1, seed: 7, ...extra });
  try {
    const s = create(dir), d = s.add();
    assert.equal(fs.statSync(path.join(dir, 'drawings', d.id + '.json')).mode & 0o777, 0o600);
    const saved = s.save(d.id, { v: 1, elements: [el('aaaaaaaa'), el('bbbbbbbb', { type: 'image', ref: 'epoch-asset:' + 'a'.repeat(32) + '.png', junk: 1 })] }, d.updatedAt, 'epoch-asset:' + 'b'.repeat(32) + '.png');
    assert.ok(saved.updatedAt > d.updatedAt); assert.equal('junk' in saved.scene.elements[1], false, 'unknown fields never reach disk');
    assert.throws(() => s.save(d.id, saved.scene, d.updatedAt), /Drawing changed/, 'a stale save is refused');
    // caps and shapes
    for (const scene of [{ v: 3, elements: [] }, { v: 2, elements: [], paper: 'blue' }, { v: 2, elements: [], camera: { x: 0, y: 0, z: 1e9 } }, { v: 2, elements: [], cover: { x: 0, y: 0, w: 0, h: 1 } }, { v: 1, elements: [el('aaaaaaaa'), el('aaaaaaaa')] }, { v: 1, elements: [el('cccccccc', { x: 1e10 })] }, { v: 2, elements: [el('cccccccc', { k: 0 })] }, { v: 2, elements: [el('cccccccc', { type: 'arrow', points: [0, 0, 1, 1], a: 'not an id' })] }, { v: 2, elements: [el('cccccccc', { type: 'pen', points: [0, 0, 1, 1], pr: [.5] })] }, { v: 1, elements: [el('cccccccc', { stroke: '#fff' })] },
      { v: 1, elements: [el('cccccccc', { type: 'text', text: 'x'.repeat(5001), size: 20 })] }, { v: 1, elements: [el('cccccccc', { type: 'pen', points: Array(40002).fill(0) })] },
      { v: 1, elements: [el('cccccccc', { type: 'image', ref: 'https://example.test/a.png' })] }, { v: 1, elements: Array.from({ length: 5001 }, (_, i) => el(String(i).padStart(8, 'a'))) }])
      assert.throws(() => s.save(d.id, scene, saved.updatedAt), /Invalid drawing/);
    const big = { v: 1, elements: Array.from({ length: 120 }, (_, i) => el(String(i).padStart(8, 'a'), { type: 'pen', points: Array(40000).fill(123456.789) })) };
    assert.throws(() => s.save(d.id, big, saved.updatedAt), /too large/);
    assert.equal(s.get(d.id).updatedAt, saved.updatedAt, 'a refused save changes nothing');
    assert.throws(() => s.save(d.id, saved.scene, saved.updatedAt, 'data:image/png;base64,AAAA'), /Invalid drawing/, 'only a private profile keeps a preview in memory');
    assert.deepEqual(refs('a ![](epoch-draw:' + d.id + ') b ![](dot-draw:' + 'c'.repeat(16) + ') c ![](epoch-draw:nothex)'), [d.id, 'c'.repeat(16)]);
    assert.ok(s.assetText().includes('a'.repeat(32)) && s.assetText().includes('b'.repeat(32)));
    const leg = s.add();
    const legSaved = s.save(leg.id, { v: 1, elements: [el('dddddddd', { type: 'image', ref: 'dot-asset:' + 'd'.repeat(32) + '.png' })] }, leg.updatedAt, 'dot-asset:' + 'e'.repeat(32) + '.png');
    assert.ok(legSaved.preview.startsWith('dot-asset:') && s.assetText().includes('d'.repeat(32)) && s.assetText().includes('e'.repeat(32)), 'legacy dot-asset refs resolve');
    s.remove(leg.id);
    // reload from disk; a damaged file is kept and marks the inventory incomplete
    fs.writeFileSync(path.join(dir, 'drawings', 'f'.repeat(16) + '.json'), '{"id":"x"}');
    const again = create(dir); assert.equal(again.get(d.id).scene.elements.length, 2); assert.equal(again.complete(), false); assert.ok(fs.existsSync(path.join(dir, 'drawings', 'f'.repeat(16) + '.json')));
    { // §457: a canvas or library this build cannot use is never replaced by an empty one: a newer Epoch's stays as it is, any other is moved aside
      const at = (name, file, data) => { const d = path.join(dir, name), f = path.join(d, 'drawings', file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data)); return [create(d), f, d]; };
      const canvas = scene => ({ id: MAIN, createdAt: 1, updatedAt: 2, scene }), write = process.stderr.write; process.stderr.write = () => true;
      try {
        const [newer, f1] = at('newer', MAIN + '.json', canvas({ v: 3, elements: [{ made: 'later' }] }));
        assert.throws(() => newer.main(), /not saved/); assert.equal(JSON.parse(fs.readFileSync(f1)).scene.v, 3); assert.equal(newer.unreadable(), 1);
        const [odd, f2, d2] = at('odd', MAIN + '.json', canvas({ v: 2, elements: [{ type: 'rect', x: 'oops' }] }));
        assert.equal(odd.main().scene.elements.length, 0); assert.match(fs.readFileSync(f2 + '.bad', 'utf8'), /oops/); assert.equal(create(d2).complete(), false, 'the pictures of the one moved aside are not swept later either');
        const [lib, f3] = at('lib', 'library.json', { v: 1, items: [{ name: 'Mine', elements: [{ type: 'rect', x: 'oops' }] }] });
        assert.equal(lib.library(), null); lib.setLibrary([]); assert.match(fs.readFileSync(f3 + '.bad', 'utf8'), /oops/);
      } finally { process.stderr.write = write; }
    }
    // sweep: named drawings stay; an unnamed fresh one stays an hour; a deleted note's goes at once
    const fresh = s.add(), old = s.add(), draft = path.join(dir, 'board-drafts', old.id + '.json');
    fs.mkdirSync(path.dirname(draft), { recursive: true }); fs.writeFileSync(draft, '{}');
    assert.deepEqual(s.sweep(new Set([d.id])), []); assert.ok(s.has(fresh.id));
    assert.equal(s.sweep(new Set([d.id]), new Set([old.id])).length, 1); assert.equal(s.has(old.id), false); assert.equal(fs.existsSync(path.join(dir, 'drawings', old.id + '.json')), false); assert.equal(fs.existsSync(draft), false, 'its draft goes too');
    assert.equal(s.sweep(new Set([d.id]), new Set(), Date.now() + FRESH_MS + 1).length, 1); assert.equal(s.has(fresh.id), false); assert.ok(s.has(d.id));
    // 161: the canvas has one fixed id, is made once, outlives every sweep, and keeps its paper, camera and cover
    const board = s.main(); assert.equal(board.id, MAIN); assert.equal(s.main().createdAt, board.createdAt); assert.equal(board.scene.paper, 'white');
    const kept = s.save(MAIN, { v: 2, paper: 'look', grid: true, camera: { x: 5, y: -5, z: 1000 }, cover: { x: 0, y: 0, w: 10, h: 10 }, elements: [el('aaaaaaaa', { k: .001 }), el('bbbbbbbb'), el('cccccccc', { type: 'arrow', points: [0, 0, 5, 5], a: 'aaaaaaaa', b: 'zzzzzzzz', route: 'elbow', hb: 'dot', text: 'yes', size: 12 })] }, board.updatedAt).scene;
    assert.deepEqual([kept.paper, kept.grid, kept.camera.z, kept.cover.w, kept.elements[0].k, kept.elements[2].a, kept.elements[2].b], ['look', true, 1000, 10, .001, 'aaaaaaaa', undefined], 'a binding to a missing shape is dropped');
    assert.deepEqual(s.sweep(new Set(), new Set([MAIN]), Date.now() + FRESH_MS * 2).length >= 0 && s.has(MAIN), true, 'the canvas is never swept');
    assert.equal(validate({ id: d.id, createdAt: 1, updatedAt: 1, scene: { v: 1, elements: [el('aaaaaaaa')] } }).scene.paper, 'look', 'a version 1 scene keeps the paper it was drawn on');
    // private: memory only
    const memory = create(null), m = memory.add(); memory.save(m.id, { v: 1, elements: [el('aaaaaaaa')] }, m.updatedAt, 'data:image/png;base64,AAAA');
    assert.equal(memory.get(m.id).preview, 'data:image/png;base64,AAAA'); assert.equal(memory.assetText(), '');
    { // §175: the library is a file beside the drawings, so backups carry it; bad pieces are refused
      const lib = create(dir); assert.equal(lib.library(), null, 'nothing before the first save');
      lib.setLibrary([{ name: 'Flow', elements: [el('aaaaaaaa')] }]);
      assert.deepEqual(create(dir).library().map(it => [it.name, it.elements.length]), [['Flow', 1]], 'survives a restart');
      assert.throws(() => lib.setLibrary([{ name: 'x'.repeat(61), elements: [el('aaaaaaaa')] }])); assert.throws(() => lib.setLibrary([{ name: 'Empty', elements: [] }]));
      assert.throws(() => lib.setLibrary(Array.from({ length: 61 }, () => ({ name: 'n', elements: [el('aaaaaaaa')] }))));
      const priv = create(null); priv.setLibrary([{ name: 'Mine', elements: [el('aaaaaaaa')] }]); assert.equal(priv.library()[0].name, 'Mine', 'private windows keep it in memory');
    }
    console.log('drawings self-check ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
