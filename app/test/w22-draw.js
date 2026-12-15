// Node checks for the whiteboard (§159): geometry, strokes, undo, the note block, the Notes store's drawing rules and the page bridge.
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const C = require('../pages/draw-core'), M = require('../pages/docs-blocks'), docs = require('../docs'), drawings = require('../drawings'), backup = require('../backup');
const el = (type, x, y, w, h, extra = {}) => ({ id: C.id(), type, x, y, w, h, stroke: 'ink', width: 2, rough: 1, seed: 11, ...extra });
(async () => {
  {
    const plain=el('text',0,0,100,20,{size:16,text:'North'});
    a.deepEqual(C.paint(plain),[{t:'text',lines:['North'],x:0,y:15.36,size:16,lh:20,align:'left',colour:'ink'}]);
    a.deepEqual(C.element({...plain,lh:1.25,rich:C.plainBlocks(plain.text)}),plain);
    const rich=[{style:'heading',list:'number',runs:[{text:'North',b:true,i:true,u:true,strike:true,hl:'yellow'}]},
      {list:'number',runs:[{text:'West ridge'}]},{list:'check',done:true,runs:[{text:'Camp'}]}];
    const e=C.element({...plain,rich,text:C.plainText(rich),lh:2,font:'round'});
    a.equal(C.element({...e,text:'South'}).rich,undefined);
    for(const invalid of [{rich:[{style:['title'],runs:[{text:'North'}]}]},{lh:4},{rich:[{runs:[{text:'x',scale:10}]}]},{rich:[{done:true,runs:[]}]}])a.throws(()=>C.element({...e,...invalid}));
    const layout=C.richLayout(e,75);a.deepEqual(layout.lines.filter(l=>l.marker).map(l=>l.marker.type==='check'?'check':l.marker.text),['1.','2.','check']);
    a.ok(layout.lines.length>3);a.ok(layout.lines.every(l=>l.segs.every(s=>s.x>0)));
    a.equal(layout.lines[0].h,48);
    const across=C.richLayout({...plain,size:1,rich:[{runs:[{text:'abc'},{text:'def',i:true}]}]},4,text=>text.length);
    a.deepEqual(across.lines.map(l=>l.segs.map(s=>s.text).join('')),['abcd','ef']);
    const paint=C.paint(e);a.ok(paint.some(p=>p.it&&p.wt===700));a.ok(paint.some(p=>p.alpha===.32));a.ok(paint.filter(p=>p.t==='stroke').length>=4);
    a.match(C.toSVG([e],C.WHITE),/font-weight="700" font-style="italic"/);
    const md='#### Log\n1. North\n  1. **West**\n  1. [East](https://ridge.test)\n1. Camp\n    - [x] ## Done\n\\# literal \\* and ~~unfinished';
    const blocks=C.fromMarkdown(md), item={...plain,rich:blocks,text:C.plainText(blocks)};
    a.deepEqual(C.fromMarkdown(C.toMarkdown(blocks)),blocks);
    a.deepEqual(C.listMarkers(blocks).slice(1,5),['1.','a.','b.','2.']);
    a.deepEqual(C.listMarkers([0,1,2].map(indent=>({indent,list:'bullet'}))),['•','◦','▪']);
    const nested=C.richLayout(item,null).lines[2];a.equal(nested.segs[0].x,2*1.3*16);a.equal(nested.marker.x,1.3*16);
    for(const block of [{indent:1},{list:'bullet',indent:0},{list:'number',indent:1.5},{list:'check',indent:5}])
      a.throws(()=>C.normalizeRich([{...block,runs:[]}],''));
    const link='https://ridge.test';
    a.throws(()=>C.normalizeRich([{runs:[{text:'x',link:'javascript:void(0)'}]}],'x'));
    a.equal(C.normalizeRich([{runs:[{text:'a',link},{text:'b',link},{text:'c'}]}],'abc')[0].runs.length,2);
    a.ok(C.paint(item).some(op=>op.link===link && op.colour==='accent'));
    a.ok(C.paint(item).some(op=>op.t==='stroke' && op.alpha===.55));
    a.ok(C.toSVG([item],C.WHITE).includes('<a href="'+link+'">'));
    a.equal((C.toSVG([{...item,link}],C.WHITE).match(/<a href=/g)||[]).length,1);
    a.ok(!C.toSVG([{...item,rich:C.fromMarkdown('[East](epoch://docs/0123456789abcdef)')}],C.WHITE).includes('<a href='));
    const board=require('../board-tools');
    const added=board.edit({v:2,elements:[]},{add:[{type:'text',x:0,y:0,markdown:md}]}).scene;
    a.equal(board.view('board',added).elements[0].markdown,C.toMarkdown(blocks));
    const change={id:added.elements[0].id,markdown:'*changed*'};
    a.equal(board.edit(added,{change:[change]}).scene.elements[0].rich[0].runs[0].i,true);
    a.throws(()=>board.edit(added,{change:[{...change,text:'both'}]}),/Send text or markdown/);
    const patched=require('../board-tools').edit(C.scene({v:2,elements:[e]}),{change:[{id:e.id,text:e.text}]}).scene.elements[0];
    a.equal(patched.rich,undefined);a.equal(patched.lh,2);
    a.equal(C.toExcalidraw({elements:[e]}).elements[0].text,e.text);
  }
  {
    const link='https://example.test/?a=1&b=2', node=el('diamond',0,0,100,60,{text:'A "quote"; arrow -->',size:16,link});
    for (const value of [link,'epoch://docs/0123456789abcdef','epoch://draw/0123456789abcdef#abcd1234']) a.equal(C.element({...node,link:value}).link,value);
    for (const value of ['javascript:alert(1)','file:///tmp/x','epoch://docs/0123456789abcdef#abcd1234','https://','https://example.test/'+ 'x'.repeat(2048)]) a.equal(C.element({...node,link:value}).link,undefined);
    a.match(C.toSVG([node],C.WHITE,{}),/<a href="https:\/\/example.test\/\?a=1&amp;b=2">/);
    const ex=C.toExcalidraw({elements:[node]});
    a.ok(ex.elements.some(e=>e.link===link));
    a.ok(C.fromExcalidraw(ex).elements.some(e=>e.link===link));
    const graph=C.toMermaid([node]);
    a.match(graph,/click n1 href/); a.equal(C.mermaid(graph).nodes[0].label,node.text);
    const items=[node,el('diamond',180,5,105,63),el('diamond',410,-3,98,57)], ids=items.map(e=>e.id);
    const tidy=C.tidy(items,ids);
    a.deepEqual(tidy,C.tidy(items,ids)); a.equal(new Set(tidy.map(e=>e.y)).size,1); a.equal(new Set(tidy.map(e=>e.w)).size,1);
    a.equal(tidy[1].x-tidy[0].x,tidy[2].x-tidy[1].x);
    const pair=[el('rect',0,0,100,60,{g:'grp1'}),el('text',10,20,80,20,{g:'grp1'})], lone=el('rect',90,10,100,60);
    const [box,label,near]=C.tidy([...pair,lone],[pair[0].id,lone.id]);
    a.equal(label.x-box.x,10); a.equal(label.y-box.y,20); a.equal(box.y,near.y);
    a.ok(near.x-(box.x+box.w)>=24,'tidied neighbours never overlap');
    const row=[0,1,2].map(i=>el('rect',185*i,[0,8,-4][i],136,70)), card={...el('rect',430,40,180,83,{k:.752}),type:'card'};
    const after=C.tidy([...row,card],[...row,card].map(e=>e.id)), on=(l,r)=>l.x<r.x+r.w&&r.x<l.x+l.w&&l.y<r.y+r.h&&r.y<l.y+l.h;
    a.equal(new Set(after.slice(0,3).map(e=>e.y)).size,1); a.notDeepEqual(after[3],card,'a card dropped at 133% is tidied too');
    a.ok(after.every((l,i)=>after.every((r,j)=>i===j||!on(l,r))),'nothing is left on top of another');
  }
  // ---- geometry ----
  const box = el('rect', 0, 0, 100, 60), ring = el('ellipse', 200, 0, 100, 100), line = { ...el('line', 0, 0, 0, 0), ...C.fromPoints([0, 100, 100, 200]) }, word = el('text', 0, 300, 80, 25, { text: 'Hi', size: 20 });
  a.equal(C.hit(box, 50, 30), false, 'an outline is not hit in its middle'); a.equal(C.hit(box, 50, 2), true); a.equal(C.hit({ ...box, fill: 'ink' }, 50, 30), true, 'a filled shape is');
  a.equal(C.hit(ring, 250, 2), true); a.equal(C.hit(ring, 203, 3), false, 'the corner of an ellipse box is empty');
  a.equal(C.hit(line, 50, 150), true); a.equal(C.hit(line, 90, 110), false); a.equal(C.hit(word, 40, 310), true, 'text takes its whole box');
  a.equal(C.pick([box, { ...box, id: 'zzzzzzzz' }], 50, 2).id, 'zzzzzzzz', 'the topmost element wins');
  a.equal(C.enclosed(box, { x: -1, y: -1, w: 102, h: 62 }), true); a.equal(C.enclosed(box, { x: 10, y: -1, w: 102, h: 62 }), false);
  a.deepEqual(C.union([box, ring]), { x: 0, y: 0, w: 300, h: 100 }); a.equal(C.union([]), null);
  const grown = C.scale(line, { x: 0, y: 100, w: 100, h: 100 }, { x: 0, y: 100, w: 200, h: 50 }); a.deepEqual(C.absolute(grown), [0, 100, 200, 150], 'a resize moves a line\'s points with its box');
  a.equal(C.scale(word, C.bounds(word), { ...C.bounds(word), h: 50 }).size, 40, 'text grows with its box'); a.equal(C.scale(word, C.bounds(word), { ...C.bounds(word), h: 25e9 }).size, C.LIMITS.size[1]);
  a.deepEqual(C.translate(box, 5, -5).x, 5); a.equal(C.snap(37, 24), 48); a.equal(C.snap(37, 0), 37);
  { // §215: a turned shape is hit, bounded, bound to and exported turned; frames and connectors never turn; the hand font is a scene switch
    const tall = el('rect', 0, 0, 100, 20, { fill: 'ink', r: Math.PI / 2 });
    a.equal(C.hit(tall, 50, 5), true, 'its turned body'); a.equal(C.hit(tall, 5, 10), false, 'not where it was before the turn');
    const b = C.bounds(tall); a.ok(Math.abs(b.x - 40) < 1e-9 && Math.abs(b.y + 40) < 1e-9 && Math.abs(b.w - 20) < 1e-9 && Math.abs(b.h - 100) < 1e-9, JSON.stringify(b));
    a.equal(C.enclosed(tall, { x: 35, y: -45, w: 30, h: 110 }), true); a.equal(C.enclosed(tall, { x: -1, y: -1, w: 102, h: 22 }), false);
    const right = C.sides(tall, 0)[0]; a.ok(Math.abs(right.x - 50) < 1e-9 && Math.abs(right.y - 60) < 1e-9, 'its right side middle turns with it');
    a.equal(C.element(tall).r, Math.PI / 2); a.equal('r' in C.element({ ...tall, r: 0 }), false);
    for (const bad of [{ ...tall, r: 4 }, { ...el('frame', 0, 0, 10, 10), r: 1 }, { ...line, r: 1 }]) a.throws(() => C.element(bad), /Invalid drawing/);
    a.ok(C.toSVG([tall], C.WHITE).includes('rotate(90 50 10)'));
    a.equal(C.scene({ v: 2, elements: [], hand: true }).hand, true); a.equal('hand' in C.scene({ v: 2, elements: [], hand: 'yes' }), false);
  }
  // ---- strokes: one element always draws the same; clean is exact ----
  const lines = e => C.paint(e).filter(p => p.t === 'stroke');
  a.deepEqual(C.paint(box), C.paint({ ...box })); a.notDeepEqual(C.paint(box), C.paint({ ...box, seed: 12 }));
  a.deepEqual(lines({ ...box, rough: 0 })[0].pts, [0, 0, 100, 0, 100, 60, 0, 60]); a.equal(lines({ ...box, rough: 2 }).length, 8, 'sketchy draws each edge twice');
  a.equal(lines({ ...line, type: 'arrow', rough: 0 }).length, 2, 'an arrow has a head'); a.deepEqual(lines(word), []);
  { // §181: a board card validates what it points at, lists its snapshot as an asset and draws from the shared parts
    const shot = 'epoch-asset:' + 'c'.repeat(32) + '.png', card = { ...el('card', 0, 0, 240, 200), card: { kind: 'link', url: 'https://trip.test/hotel', title: 'Harbour hotel', sub: 'trip.test', shot } };
    a.deepEqual(C.element(card).card, card.card);
    for (const bad of [{ kind: 'link', url: 'javascript:alert(1)', title: 'x' }, { kind: 'note', id: 'nope', title: 'x' }, { kind: 'tab', title: 'x' }, { kind: 'draw', id: 'a'.repeat(16), title: 'x', shot: 'https://x.test/a.png' }]) a.throws(() => C.element({ ...card, card: bad }), JSON.stringify(bad));
    a.deepEqual(C.assets({ elements: [card] }), [shot], 'a snapshot is kept with the drawing and its backups');
    const parts = C.paint(card), pic = parts.find(p => p.t === 'image');
    a.ok(pic && pic.x === 10 && pic.y === 10 && pic.ref === shot && parts.some(p => p.t === 'text' && p.lines[0] === 'Harbour hotel'), 'snapshot then title');
    a.ok(C.hit(card, 120, 150), 'the whole card answers a click'); a.ok(C.toSVG([card], C.WHITE, { [shot]: 'data:image/png;base64,AA' }).includes('<image x="10" y="10"'));
  }
  { // §183: labelled boxes become a 12-column dashboard layout in reading order; unlabelled shapes and frames are left out
    const box = (x, y, w, h, text) => ({ ...el('rect', x, y, w, h), ...(text ? { text, size: 16 } : {}) });
    a.deepEqual(C.sketchLayout([box(0, 220, 1200, 300, 'Game releases'), box(400, 0, 800, 200, 'Inbox'), box(0, 0, 400, 200, 'Weather'), box(0, 600, 50, 50), { ...box(-50, -50, 1300, 700, 'Plan'), type: 'frame' }]),
      [{ label: 'Weather', x: 0, y: 0, w: 4, h: 3 }, { label: 'Inbox', x: 4, y: 0, w: 8, h: 3 }, { label: 'Game releases', x: 0, y: 3, w: 12, h: 4 }]);
    a.deepEqual(C.sketchLayout([box(0, 0, 10, 10)]), []);
  }
  for (const type of C.TYPES.filter(t => !['text', 'image', 'card'].includes(t))) for (const rough of C.ROUGH) {
    const e = C.linear(type) ? { ...line, type } : el(type, 0, 0, 80, 60);
    for (const p of C.paint({ ...e, rough, text: C.closed(e) ? 'Label' : undefined, size: 16 })) if (p.pts) a.ok(p.pts.every(Number.isFinite) && /^M[-\d.]/.test(C.pathData(p)), type);
  }
  const svg = C.toSVG([box, { ...word, text: '<b>&"' }], { ...C.WHITE, ink: '"><script>' });
  a.ok(svg.startsWith('<svg xmlns=') && svg.includes('&lt;b&gt;&amp;&quot;') && !svg.includes('<b>') && !svg.includes('<script>'), 'text and colours are escaped in SVG');
  // ---- 161: connectors follow their shapes; hold-to-tidy; pasted flows; the camera, the grid and zoom text; merging two edits ----
  {
    const A = el('rect', 0, 0, 100, 60), B = el('ellipse', 300, 0, 100, 60), link = { ...el('arrow', 0, 0, 0, 0), a: A.id, b: B.id, ...C.fromPoints([50, 30, 350, 30]) };
    let scene = C.rebind([A, B, link]), ends = C.absolute(scene[2]);
    a.ok(Math.abs(ends[0] - 104) < 1 && Math.abs(ends[2] - 296) < 1 && ends[1] === 30, 'a bound arrow stops at each outline');
    scene = C.rebind(scene.map(e => e.id === B.id ? C.translate(e, 0, 400) : e)); ends = C.absolute(scene[2]);
    a.ok(ends[3] > 350 && ends[1] > 30, 'and re-aims when a shape moves'); a.equal(C.rebind(scene), scene, 'nothing moved: the same array');
    const elbow = C.rebind([A, B, { ...link, route: 'elbow' }])[2], path = C.route(elbow).pts; a.ok(path.length >= 4 && C.absolute(elbow)[0] === 104, 'an elbow leaves the facing side');
    a.equal(C.scene({ v: 2, elements: [A, { ...link, b: 'gonegone' }] }).elements[1].b, undefined, 'a binding to a missing shape is dropped');
    a.equal(C.walk(scene, A.id, 0, 1)?.id, B.id); a.equal(C.walk(scene, A.id, -1, 0), null);
    const boxy = []; for (const [x0, y0, x1, y1] of [[0, 0, 120, 2], [120, 2, 122, 80], [122, 80, 2, 82], [2, 82, 0, 3]]) for (let i = 0; i < 10; i++) boxy.push(x0 + (x1 - x0) * i / 10, y0 + (y1 - y0) * i / 10);
    a.equal(C.recognise(boxy).type, 'rect'); const round = []; for (let i = 0; i <= 40; i++) round.push(50 + Math.cos(i / 40 * 6.4) * 50, 40 + Math.sin(i / 40 * 6.4) * 40); a.equal(C.recognise(round).type, 'ellipse');
    a.equal(C.recognise([0, 0, 30, 1, 60, -1, 100, 0]).type, 'line'); a.equal(C.recognise([0, 0, 10, 40, 30, 5, 50, 45, 70, 0, 90, 50]), null, 'a scribble stays a scribble');
    const graph = C.flow('Cart -> Signed in? -> Pay\nSigned in? -> Sign in'); a.deepEqual(graph.nodes, ['Cart', 'Signed in?', 'Pay', 'Sign in']); a.equal(graph.edges.length, 3); a.equal(C.flow('just a sentence'), null);
    const laid = C.flowElements(graph, { stroke: 'ink', width: 2, rough: 1 }, 1, { x: 0, y: 0 }); a.equal(laid.filter(C.closed).length, 4); a.equal(laid.find(e => e.text === 'Signed in?').type, 'diamond'); a.ok(laid.filter(C.connector).every(e => e.a && e.b));
    C.scene({ v: 2, elements: laid }); C.scene({ v: 2, elements: C.flowElements(graph, { stroke: 'ink', width: 2, rough: 1 }, .001, { x: 5, y: 5 }) });
    const cam = C.fit({ x: 100, y: 100, w: 200, h: 100 }, 1000, 800, .8); a.equal(cam.x, 200); a.equal(cam.z, 4); a.equal(C.clampZoom(1e9), C.LIMITS.zoom[1]); a.equal(C.clampZoom(0), C.LIMITS.zoom[0]);
    const mid = C.between({ x: 0, y: 0, z: 1 }, { x: 10, y: 0, z: 100 }, .5); a.ok(Math.abs(mid.z - 10) < 1e-9 && mid.x > 9, 'a flight zooms evenly and closes on its target early');
    a.deepEqual([.004, .5, 1, 9.99, 12, 1500, 1e5].map(C.zoomText), ['0.4%', '50%', '100%', '999%', '12×', '1.5k×', '100k×']);
    a.deepEqual(C.gridLevel(1), { step: 24, fine: 0 }); a.equal(C.gridLevel(1000).step, 24 / 512); a.equal(C.gridLevel(.001).step, 24 * 1024);
    a.equal(C.hit({ ...box, x: 0, y: 0, w: 1e-4, h: 6e-5, k: 1e-6 }, 5e-5, 0, 6e-6), true, 'hit-testing works at any depth with a tolerance in world units');
    const inside = C.crumbs([{ ...box, w: 1000, h: 800, x: -500, y: -400 }, box], { x: 10, y: 10, z: 1 }, 1000, 800); a.equal(inside.length, 1, 'only a shape that nearly fills the window is one you are inside of');
    const base = [A, B], mine = [A, { ...B, x: 999 }, el('rect', 5, 5, 5, 5, { id: 'minemine' })], theirs = [{ ...A, text: 'theirs', size: 16 }, B, el('rect', 9, 9, 9, 9, { id: 'theirsth' })];
    a.deepEqual(C.merge(base, mine, theirs).map(e => [e.id, e.x, e.text]), [[A.id, 0, 'theirs'], [B.id, 999, undefined], ['theirsth', 9, undefined], ['minemine', 5, undefined]], 'two edits join by element');
    a.deepEqual(C.merge(base, [A], [A, B]).map(e => e.id), [A.id], 'what I removed stays removed');
    a.equal(C.palette('white', { bg: '#000000', fg: '#fff', muted: '#888', accent: '#f60' }).paper, '#ffffff'); a.equal(C.palette('look', { bg: '#0a0a0a', fg: '#eee', muted: '#888', accent: '#f60' }).blue, '#6ea3ff');
  }
  // ---- undo ----
  const h = C.History(['a']); h.record(['a', 'b']); h.record(['a', 'b', 'c'], 'nudge'); h.record(['a', 'b', 'd'], 'nudge'); a.equal(h.canRedo, false);
  a.deepEqual(h.undo(), ['a', 'b'], 'a run of nudges is one step'); a.deepEqual(h.undo(), ['a']); a.equal(h.undo(), null); a.equal(h.canUndo, false); a.deepEqual(h.redo(), ['a', 'b']); h.record(['x']); a.equal(h.redo(), null, 'a new change drops redo');
  // ---- the note block: an image block whose reference is the drawing ----
  const id = 'ab'.repeat(8), note = 'Before\n\n![](epoch-draw:' + id + ')\n\nAfter\n', model = M.parse(note);
  a.equal(model.blocks[1].type, 'image'); a.equal(model.blocks[1].text, 'epoch-draw:' + id); a.equal(M.serialize(model), note, 'the block round-trips');
  const legacyNote = 'Before\n\n![](dot-draw:' + id + ')\n\n![](dot-asset:' + 'c'.repeat(32) + '.png)\n';
  a.equal(M.parse(legacyNote).blocks[1].text, 'dot-draw:' + id); a.equal(M.parse(legacyNote).blocks[2].text, 'dot-asset:' + 'c'.repeat(32) + '.png');
  for (const bad of ['![](epoch-draw:nothex)', '![](epoch-draw:' + id + 'ff)', '![x](epoch-draw:' + id + ')', '![](epoch-draw:' + id + ') tail']) a.notEqual(M.parse(bad).blocks[0].type, 'image', bad);
  // ---- Notes store: a listed drawing is a note; a drawing lives while Markdown names it ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-w22-draw-')), P = { id: 'w22-draw', dir };
  try {
    let s = docs.create(P);
    const made = s.addDrawing({ title: 'Sketch' }), listed = s.list().find(d => d.id === made.doc.id);
    a.equal(listed.drawing, made.drawing); a.equal(s.get(made.doc.id).kind, 'drawing'); a.equal(s.drawingDoc(made.drawing).title, 'Sketch');
    a.throws(() => s.update(made.doc.id, { markdown: 'rewritten' }), /Invalid doc update/, 'a drawing\'s note is never rewritten'); a.throws(() => s.update(made.doc.id, { append: 'x' }), /Invalid doc update/);
    a.equal(s.update(made.doc.id, { title: 'Renamed' }).title, 'Renamed'); a.equal(s.drawingDoc(made.drawing).title, 'Renamed');
    const scene = { v: 1, elements: [el('rect', 0, 0, 10, 10)] }, saved = s.drawings.save(made.drawing, scene, s.drawings.get(made.drawing).updatedAt);
    a.ok(fs.existsSync(path.join(dir, 'docs', 'drawings', made.drawing + '.json')));
    // in a note: the drawing stays while the note, or one of its revisions, names it
    const inline = s.drawings.add(), holder = s.add({ title: 'Holder', markdown: '![](' + drawings.reference(inline.id) + ')' });
    s.update(holder.id, { markdown: 'Block removed' }); s.purgeTrash(); a.ok(s.drawings.has(inline.id), 'a revision still names it');
    // Trash keeps it; restore brings it back; a hard delete removes the drawing with its note
    s.remove(made.doc.id); s.purgeTrash(); a.ok(s.drawings.has(made.drawing), 'Trash keeps the drawing'); a.equal(s.drawingDoc(made.drawing), null);
    s.trashRestore(made.doc.id); a.equal(s.drawingDoc(made.drawing).title, 'Renamed');
    s.remove(made.doc.id); s.hardDelete(made.doc.id); a.equal(s.drawings.has(made.drawing), false, 'a hard delete takes the drawing at once'); a.equal(fs.existsSync(path.join(dir, 'docs', 'drawings', made.drawing + '.json')), false);
    s.remove(holder.id); s.hardDelete(holder.id); a.equal(s.drawings.has(inline.id), false);
    // an orphan (a block inserted, then the note never saved) survives a sweep until it is an hour old
    const orphan = s.drawings.add(); s.purgeTrash(); a.ok(s.drawings.has(orphan.id));
    // reload from disk
    const kept = s.addDrawing({ title: 'Kept' }); s.drawings.save(kept.drawing, scene, s.drawings.get(kept.drawing).updatedAt); s.dispose(); s = docs.create(P);
    a.equal(s.drawings.get(kept.drawing).scene.elements.length, 1); a.equal(s.list().find(d => d.title === 'Kept').drawing, kept.drawing);
    a.throws(() => docs.validate({ ...s.get(s.drawingDoc(kept.drawing).id), markdown: 'not a drawing' }), /Invalid doc/, 'kind drawing requires exactly one reference');
    s.dispose();
    // cardSources separates plain notes from saved drawings (s.list() exposes .drawing, not .kind/.markdown)
    const cp = { id: 'w22-cards', dir }, cs = docs.of(cp), plainNote = cs.add({ title: 'Plain note', markdown: 'Body' });
    const fakeW = { profile: cp, tabs: { list: () => ({ tabs: [] }) } };
    const sources = docs.cardSources(fakeW);
    a.ok(sources.notes.some(n => n.ref === plainNote.id && n.title === 'Plain note'), 'plain notes appear in cardSources.notes');
    a.ok(!sources.notes.some(n => n.title === 'Kept'), 'saved drawings do not leak into cardSources.notes');
    a.ok(sources.drawings.some(d => d.ref === kept.drawing && d.title === 'Kept'), 'saved drawings appear in cardSources.drawings');
    docs.of.drop(cp.id);
    // private: nothing on disk
    const privateP = { id: 'w22-private', dir: path.join(dir, 'must-not-exist'), incognito: true }, memory = docs.create(privateP), m = memory.addDrawing({ title: 'Private' });
    memory.drawings.save(m.drawing, scene, memory.drawings.get(m.drawing).updatedAt); a.equal(fs.existsSync(privateP.dir), false); memory.dispose();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  { // §178: a capture goes right of the drawing at the zoom it was last viewed; the camera frames its top
    const empty = docs.placement({ elements: [] }, { width: 800, height: 400 });
    a.deepEqual(empty.box, { x: -400, y: -200, w: 800, h: 400 }); a.deepEqual(empty.camera, { x: 0, y: 0, z: 1 });
    const busy = docs.placement({ elements: [{ x: 0, y: 10, w: 100, h: 50 }], camera: { x: 0, y: 0, z: 2 } }, { width: 1000, height: 4000 });
    a.equal(busy.k, .5); a.deepEqual(busy.box, { x: 140, y: 10, w: 500, h: 2000 }); a.deepEqual(busy.camera, { x: 390, y: 190, z: 2 }, 'a tall capture is shown from its top at the same zoom');
    a.equal(docs.placement({ elements: [] }, { width: 2200, height: 900 }).camera.z, .5, 'a wide capture is fitted by width');
  }
  // ---- backups carry drawings, and nothing else under that folder ----
  a.equal(backup.allowed('Profiles/default/docs/drawings/' + id + '.json'), true); a.equal(backup.allowed('Profiles/default/docs/drawings/library.json'), true, 'the library travels too (§175)');
  for (const name of ['Profiles/default/docs/drawings/' + id + '.txt', 'Profiles/default/docs/drawings/../x.json', 'Profiles/default/docs/drawings/' + id + '/x.json', 'Profiles/default/docs/drawings/short.json']) a.equal(backup.allowed(name), false, name);
  // ---- IPC: draw channels admit only the draw page (new only the shell); every one refuses unknown fields; export swaps references for pictures ----
  const handlers = new Map(); docs.register({ handle: (name, fn, from) => handlers.set(name, { fn, from }), windows: () => [] });
  const draw = [...handlers].filter(([name]) => name.startsWith('draw:'));
  a.deepEqual(draw.map(([name]) => name.slice(5)).sort(), ['ai-action', 'boards', 'card-add', 'card-open', 'card-sources', 'copy', 'draft', 'export', 'fresh', 'get', 'image-add', 'image-read', 'library', 'library-save', 'new', 'rename', 'save', 'sketch-dashboard']);
  for (const [name, h] of draw) a.deepEqual(h.from, ['draw:new', 'draw:boards'].includes(name) ? 'shell' : ['draw:ai-action', 'draw:fresh', 'draw:library', 'draw:library-save', 'draw:card-sources', 'draw:card-add', 'draw:card-open', 'draw:sketch-dashboard'].includes(name) ? 'draw' : ['draw', 'chat'], name); // board cards: §181 // 161: the chat's viewer shows boards, but never opens tabs
  a.deepEqual(handlers.get('docs:drawing-new').from, ['docs', 'notes-panel']);
  for (const name of ['docs:drawing-create', 'docs:drawing-open', 'docs:drawing-preview']) a.deepEqual(handlers.get(name).from, ['docs', 'chat', 'notes-panel'], name); // 161: the note editor inside chat
  const { EventEmitter } = require('node:events'), privateP = { id: 'w22-ipc', dir: path.join(os.tmpdir(), 'epoch-w22-must-not-exist'), incognito: true }, meta = { profile: privateP, sender: new EventEmitter() };
  for (const [name, h] of draw) a.equal((await h.fn({ unknown: true }, meta)).ok, false, name + ' rejects unknown fields');
  const created = await handlers.get('docs:drawing-create').fn({}, meta); a.equal(created.ok, true);
  const got = await handlers.get('draw:get').fn({ id: created.id }, meta); a.equal(got.ok, true); a.equal(got.private, true); a.equal(got.title, undefined, 'a drawing made inside a note has no listed name'); a.ok(got.symbols['draw-pen']);
  a.equal((await handlers.get('draw:save').fn({ id: created.id, scene: { v: 1, elements: [el('rect', 0, 0, 1, 1, { junk: 1 })] }, expected: got.drawing.updatedAt + 1 }, meta)).error, 'conflict');
  a.equal((await handlers.get('draw:save').fn({ id: created.id, scene: { v: 1, elements: [{ id: 'x' }] }, expected: got.drawing.updatedAt }, meta)).message, 'Invalid drawing');
  a.equal((await handlers.get('draw:save').fn({ id: created.id, scene: { v: 1, elements: [] }, expected: got.drawing.updatedAt, preview: 'data:image/png;base64,AAAA' }, meta)).message, 'Invalid drawing', 'a picture that is not a PNG is refused');
  const ok = await handlers.get('draw:save').fn({ id: created.id, scene: { v: 1, elements: [el('rect', 0, 0, 1, 1)] }, expected: got.drawing.updatedAt }, meta); a.equal(ok.ok, true); a.ok(ok.updatedAt > got.drawing.updatedAt);
  a.equal((await handlers.get('docs:drawing-preview').fn({ id: created.id }, meta)).url, null, 'no picture yet');
  for(const extra of [{paper:'grey'},{scale:0},{scale:'2'},{scale:1.5},{clear:1},{copy:'true'},{format:'html'}]) {
    const result=await handlers.get('draw:export').fn({id:created.id,format:'svg',...extra},meta);
    a.equal(result.message,'Invalid drawing');
  }
  a.equal((await handlers.get('draw:export').fn({ id: created.id, format: 'svg' }, meta)).message, 'Export unavailable', 'a private window exports nothing');
  a.equal((await handlers.get('draw:rename').fn({ id: created.id, title: 'x' }, meta)).ok, false);
  const action = handlers.get('draw:ai-action').fn, store = docs.of(privateP), settings = require('../settings-store'), previous = settings.aiOn;
  const aiMeta = { ...meta, W: { tabs: { idOf: () => 1 } } };
  meta.sender.getURL = () => 'file:///draw.html?id=' + created.id;
  const eid = store.drawings.get(created.id).scene.elements[0].id;
  a.equal((await action({action:'clean',ids:[eid]},aiMeta)).ok,false);
  const oldPrivate=privateP.incognito;
  try {
    privateP.incognito=false;settings.aiOn=()=>true;
    for(const payload of [{action:'unknown',ids:[]},{action:'critique',ids:['missing']},{action:'html',ids:Array(501).fill(eid)},{action:'clean',ids:[eid],text:'words'}]) a.equal((await action(payload,aiMeta)).ok,false);
    settings.aiOn=()=>false;
    a.equal((await action({action:'critique',ids:[eid]},aiMeta)).ok,false);
  } finally {privateP.incognito=oldPrivate;settings.aiOn=previous;}
  docs.of.drop(privateP.id); a.equal(fs.existsSync(privateP.dir), false);
  // ---- the page bridge exists only on the installed draw page ----
  const bridge = url => { const exposed = []; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/preload-draw.js'), 'utf8'), { require: () => ({ contextBridge: { exposeInMainWorld: name => exposed.push(name) }, ipcRenderer: { sendSync: () => require('../internal-pages').pageOf(url), invoke() {}, on() {} } }) }); return exposed; };
  a.deepEqual(bridge(require('node:url').pathToFileURL(path.join(__dirname, '../pages/draw.html')).href + '?id=' + id), ['epochDraw']);
  for (const url of ['https://draw.example/pages/draw.html', 'file:///tmp/pages/draw.html', require('node:url').pathToFileURL(path.join(__dirname, '../pages/docs.html')).href]) a.deepEqual(bridge(url), [], url);
  // every toolbar glyph is a 7x7 dot mask the shared symbol code accepts
  const symbols = require('../data/draw-symbols.json'); for (const [name, rows] of Object.entries(symbols)) a.ok(/^draw-[a-z0-9-]+$/.test(name) && rows.length === 7 && rows.every(r => /^[#.]{7}$/.test(r)), name);
  for (const name of ['select', 'pen', 'rect', 'ellipse', 'diamond', 'line', 'arrow', 'text', 'eraser', 'grid', 'colour', 'undo', 'redo', 'more', 'width-1', 'width-2', 'width-4', 'rough-0', 'rough-1', 'rough-2']) a.ok(symbols['draw-' + name], name);
  // §169: an end pinned to a corner or side middle stays on that point when either shape moves; an unpinned end re-aims
  { const C = require('../pages/draw-core'), A = { id: 'aaaaaaaa', type: 'rect', x: 0, y: 0, w: 100, h: 60, stroke: 'ink', width: 2, rough: 0, seed: 1 }, B = { ...A, id: 'bbbbbbbb', x: 300, y: 200 };
    a.deepEqual(C.anchorAt(A, 99, 31, 6), [1, .5]); a.equal(C.anchorAt(A, 60, 30, 6), null);
    const arrow = { id: 'cccccccc', type: 'arrow', stroke: 'ink', width: 2, rough: 0, seed: 1, a: A.id, b: B.id, pa: [1, .5], pb: [0, 0], ...C.fromPoints([0, 0, 1, 1]) };
    const valid = C.scene({ v: 2, elements: [A, B, arrow] }).elements; a.deepEqual(valid[2].pa, [1, .5]); a.deepEqual(valid[2].pb, [0, 0]);
    a.throws(() => C.scene({ v: 2, elements: [A, B, { ...arrow, pa: [2, 0] }] }));
    a.equal(C.scene({ v: 2, elements: [A, B, { ...arrow, a: undefined }] }).elements[2].pa, undefined, 'a pin never outlives its binding');
    const near = (p, x, y) => Math.abs(p[0] - x) < 6 && Math.abs(p[1] - y) < 6;
    let p = C.absolute(C.rebind([A, B, arrow])[2]); a.ok(near(p, 100, 30) && near([p[2], p[3]], 300, 200));
    const moved = { ...B, y: -400 }; p = C.absolute(C.rebind([A, moved, arrow])[2]);
    a.ok(near(p, 100, 30) && near([p[2], p[3]], 300, -400), 'both pins hold when a shape moves');
    const free = C.absolute(C.rebind([A, moved, { ...arrow, pa: undefined, pb: undefined }])[2]); a.ok(!near(free, 100, 30), 'an unpinned end slides to face the other shape'); }
  // §309: expanded colours + 6-digit hex, hachure/cross-hatch fills, rounded corners, opacity, per-element font/align/wrap, intersect marquee, rotated local resize & flip
  {
    a.equal(C.COLOURS.length, 12);
    const styled = C.element(el('rect', 10, 20, 140, 80, { stroke: '#1e293b', fill: '#38bdf8', fillStyle: 'hachure', round: true, op: .75, font: 'mono', align: 'right', text: 'API', size: 16 }));
    a.deepEqual([styled.stroke, styled.fill, styled.fillStyle, styled.round, styled.op, styled.font, styled.align], ['#1e293b', '#38bdf8', 'hachure', true, .75, 'mono', 'right']);
    for (const bad of [{ stroke: '#fff' }, { fill: '#123' }, { fill: 'blue', fillStyle: 'dots' }, { op: 0 }, { op: 1.5 }, { font: 'comic' }, { align: 'justify' }]) a.throws(() => C.element(el('rect', 0, 0, 10, 10, bad)), /Invalid drawing/);
    const hPrims = C.paint(styled), cPrims = C.paint({ ...styled, fillStyle: 'cross' });
    a.ok(hPrims.filter(p => p.t === 'stroke' && p.colour === '#38bdf8').length >= 4, 'hachure emits clipped hatch strokes');
    a.ok(cPrims.filter(p => p.t === 'stroke' && p.colour === '#38bdf8').length > hPrims.filter(p => p.t === 'stroke' && p.colour === '#38bdf8').length, 'cross-hatch doubles hatch passes');
    const svg = C.toSVG([styled], C.WHITE);
    a.ok(svg.includes('opacity="0.75"') && svg.includes('text-anchor="end"') && svg.includes('Geist Mono') && svg.includes('#38bdf8'), 'SVG exports opacity, align, per-element font and custom hex');
    const wrapped = C.element(el('text', 0, 0, 90, 60, { text: 'alpha beta gamma delta epsilon', size: 16, wrap: true, align: 'center', font: 'hand' }));
    const wt = C.paint(wrapped)[0];
    a.ok(wt.lines.length >= 2 && wt.align === 'center' && wt.x === 45 && wt.font === 'hand', 'wrapped text breaks lines inside box width');
    const r = { x: 0, y: 0, w: 100, h: 60 };
    a.equal(C.enclosed(box, { x: 80, y: 40, w: 50, h: 50 }), false);
    a.equal(C.intersects(box, { x: 80, y: 40, w: 50, h: 50 }), true, 'intersect marquee catches partially overlapped shapes');
    a.equal(C.intersects(box, { x: 120, y: 80, w: 50, h: 50 }), false);
    const turned = el('rect', 100, 100, 120, 60, { r: Math.PI / 4 });
    const leftLocal = { x: 100, y: 130 }, beforeAnchor = C.turn(turned, leftLocal.x, leftLocal.y);
    const resized = C.localScale(turned, leftLocal, C.turn(turned, 260, 130), 'x', false, 1);
    const afterAnchor = C.turn(resized, resized.x, resized.y + resized.h / 2);
    a.ok(Math.abs(resized.w - 160) < 1e-6 && Math.abs(resized.h - 60) < 1e-6 && Math.hypot(beforeAnchor.x - afterAnchor.x, beforeAnchor.y - afterAnchor.y) < 1e-6, 'rotated local-space resize pins opposite world anchor');
    const fl = C.flip(el('para', 0, 0, 100, 60), 'x'); a.equal(fl.flipX, true); a.equal(C.flip(fl, 'x').flipX, undefined);
    const grp = C.rotateGroup([el('rect', 0, 0, 40, 40), el('rect', 100, 0, 40, 40)], 70, 20, Math.PI / 2);
    a.ok(Math.abs(grp[0].r - Math.PI / 2) < 1e-6 && Math.abs(C.centre(grp[0]).x - 70) < 1e-6, 'multi-select rotation orbits around shared centre');
  }
  { // §310 Wave 2: multi-point curved & polyline connectors, stub-exiting elbows, clipped frames, native Mermaid & Excalidraw v2 I/O
    const multi = C.element({ id: C.id(), type: 'arrow', stroke: 'blue', width: 2, rough: 0, seed: 7, route: 'curve', ...C.fromPoints([0, 0, 80, -40, 160, 0]) });
    a.equal(multi.points.length, 6, 'multi-point curved arrow keeps interior control point');
    a.ok(C.route(multi).pts.length > 20 && C.route(multi).smooth === true, 'Catmull-Rom curve interpolates smoothly through interior points');
    const a1 = el('rect', 0, 0, 80, 60), b1 = el('rect', 240, 0, 80, 60);
    const boundMulti = C.rebind([a1, b1, { ...multi, a: a1.id, b: b1.id }])[2];
    const movedMulti = C.rebind([a1, C.translate(b1, 40, 20), boundMulti])[2];
    const absM = C.absolute(movedMulti);
    a.equal(absM.length, 6, 'rebind preserves interior waypoints when bound shapes move');
    a.ok(Math.abs(absM[2] - 80) < 1e-6 && Math.abs(absM[3] - (-40)) < 1e-6, 'interior waypoint stays fixed during rebind');
    a.throws(() => C.element({ id: C.id(), type: 'line', stroke: 'ink', width: 2, rough: 0, seed: 1, x: 0, y: 0, w: 10, h: 10, points: new Array(202).fill(0) }), /Invalid drawing/);

    // stub-exiting orthogonal elbows for pinned anchors
    const stubbed = C.routedPts('elbow', [0, 0, 100, 100], 0, [1, 0], [0, -1]);
    a.ok(stubbed.pts.length >= 8 && stubbed.pts[2] > 0 && stubbed.pts[3] === 0, 'pinned elbow leaves source horizontally along its normal stub');

    const frame = el('frame',0,0,200,200,{clip:true}), child=el('rect',50,50,40,40);
    a.ok(C.carried([frame,child],new Set([frame.id])).has(child.id));
    a.equal(C.clipFrameOf([frame,child],1),frame);
    const outside=C.translate(child,220,0);
    a.ok(!C.carried([frame,outside],new Set([frame.id])).has(child.id));
    a.equal(C.clipFrameOf([frame,outside],1),null);
    // §328: a shape carries what was put on it; connectors end on text boxes or just outside outlines; a label's own box
    const box = el('rect', 0, 0, 300, 200), under = el('text', 20, 20, 60, 20, { size: 16, text: 'Under' }), far = el('text', 400, 20, 80, 20, { size: 16, text: 'Far' });
    const t1 = el('text', 20, 20, 80, 20, { size: 16, text: 'One' }), t2 = el('text', 20, 120, 80, 20, { size: 16, text: 'Two' });
    const rides = C.carried([under, box, t1, t2, far], new Set([box.id]));
    a.ok(rides.has(t1.id) && rides.has(t2.id), 'a box carries the text boxes on it');
    a.ok(!rides.has(under.id) && !rides.has(far.id), 'but not what lies under it or outside it');
    a.ok(!C.carried([box, t1], new Set([t1.id])).has(box.id), 'moving a text box leaves its box');
    const textLink = C.scene({ v: 2, elements: [box, t1, t2, { ...el('arrow', 0, 0, 0, 0), a: t1.id, b: t2.id, ...C.fromPoints([60, 30, 60, 130]) }] }).elements[3];
    a.ok(textLink.a === t1.id && textLink.b === t2.id, 'a connector keeps its text box ends');
    a.equal(C.attachAt([box, t1, t2], 30, 25)?.id, t1.id, 'an end over a text box attaches to it');
    a.equal(C.attachAt([box, t1, t2], 200, 100)?.id, box.id, 'elsewhere in the box, to the box');
    a.equal(C.attachAt([box], 308, 100, Infinity, 12)?.id, box.id, 'just outside the outline, to the box');
    a.equal(C.attachAt([box], 330, 100, Infinity, 12), null, 'further out, to nothing');
    const lb = C.labelBox({ ...box, text: 'Hi', size: 16 });
    a.ok(lb.x > 100 && lb.x + lb.w < 200 && lb.y > 80 && lb.y + lb.h < 120, 'a short label covers only the middle of its shape');
    a.equal(C.labelBox(box), null);
    const pinnedElbow = el('arrow',0,0,100,80,{points:[0,0,100,80],route:'elbow',a:'aaaaaaaa',b:'bbbbbbbb',pa:[1,.5],pb:[0,.5]});
    for(const k of [.001,1000]) {
      const scaled={...pinnedElbow,k,w:100*k,h:80*k,points:pinnedElbow.points.map(v=>v*k)};
      a.deepEqual(C.route(scaled).pts.map(v=>Math.round(v/k)),C.route(pinnedElbow).pts);
    }
    const aLine=el('arrow',0,0,100,0,{points:[0,0,100,0],route:'elbow'}), bLine={...aLine,id:C.id(),x:30};
    a.ok(C.route(aLine,[aLine,bLine]).pts.some((v,i)=>i%2 && v<0));
    a.ok(C.route(bLine,[aLine,bLine]).pts.some((v,i)=>i%2 && v>0));
    const obstacle=el('rect',140,-30,70,60);
    const link=el('arrow',0,0,350,0,{points:[0,0,350,0],route:'elbow'});
    const detour=C.route(link,[link,obstacle]).pts;
    a.deepEqual(detour,C.route(link,[link,obstacle]).pts);
    a.ok(detour.some((v,i)=>i%2 && Math.abs(v)>=42));
    const sceneWithObstacle=[link,obstacle], mid=C.midpoint(detour);
    a.ok(C.hit(link,mid.x,mid.y,1,sceneWithObstacle));
    a.ok(C.intersects(link,{x:mid.x-1,y:mid.y-1,w:2,h:2},sceneWithObstacle));
    a.deepEqual(C.drawingBounds([link],sceneWithObstacle),C.bounds(C.fromPoints(detour)));
    const exportedOnly=C.toExcalidraw([link],C.WHITE,sceneWithObstacle).elements[0];
    a.equal(exportedOnly.points.length,detour.length/2);
    a.ok(!C.pick([link,obstacle],175,0)?.points);
    a.deepEqual(C.route(link,Array(49).fill(obstacle)).pts,C.route(link).pts);
    const pair=[{...link,a:'aaaaaaaa',b:'bbbbbbbb'},{...link,id:'cccccccc',a:'aaaaaaaa',b:'bbbbbbbb'}];
    a.notDeepEqual(C.route(pair[0],pair).pts,C.route(pair[1],pair).pts);
    for(const head of C.HEADS) {
      const element=C.element({...link,ha:head,hb:head});
      const imported=C.fromExcalidraw(C.toExcalidraw([element])).elements[0];
      const mapped=head==='crowfoot_zero_or_many'?'crowfoot_many':head==='crowfoot_zero_or_one'?'crowfoot_one':head;
      a.deepEqual(C.heads(imported),{ha:mapped,hb:mapped});
    }
    for(const source of ['sequenceDiagram\nautonumber\nA-->>B: done','erDiagram\nA {\n int id PK\n}\nA ||..o{ B : owns']){
      const parsed=C.mermaid(source), build=()=>C.mermaidElements(parsed,{},1,{x:0,y:0});
      const first=build(), second=build();
      a.ok(C.scene({v:2,elements:first}).elements.some(e=>e.type==='arrow'));
      a.deepEqual(first.map(C.bounds),second.map(C.bounds));
    }
    for(const source of ['A->>+B: request\nB-->>-A: response','A->>B: request\nactivate B\nB-->>A: response\ndeactivate B']) {
      const parts=C.mermaidElements(C.mermaid('sequenceDiagram\n'+source),{},1,{x:0,y:0});
      const [request,response]=parts.filter(e=>e.type==='arrow'), bar=parts.find(e=>e.fill==='muted');
      a.equal(bar.y,request.y); a.equal(bar.y+bar.h,response.y);
    }
    const tables=C.mermaidElements(C.mermaid('erDiagram\nA {\n int id PK\n}\nA ||--o{ B : owns'),{},1,{x:0,y:0});
    const [leftTable,rightTable]=tables.filter(e=>e.type==='rect');
    a.ok(rightTable.x-leftTable.x-leftTable.w>110);
    a.ok(tables.some(e=>e.g===leftTable.g && e.text==='PK' && e.stroke==='muted'));
    a.ok(tables.some(e=>e.g===leftTable.g && e.type==='line'));
    // frame clipping (including protruding shapes whose centre lies inside the frame, excluding cross-frame arrows)
    const fr = C.element(el('frame', 0, 0, 200, 150, { text: 'Viewport', size: 12, clip: true, fill: 'blue', round: true }));
    const insideBox = el('rect', 140, 40, 100, 60, { fill: 'green' }); // centre (190, 70) inside fr, sticks out 40px right
    const outsideBox = el('rect', 280, 40, 80, 60);
    const crossArrow = { id: C.id(), type: 'arrow', stroke: 'ink', width: 2, rough: 0, seed: 2, ...C.fromPoints([150, 70, 290, 70]) };
    const sceneEls = [fr, insideBox, outsideBox, crossArrow];
    a.equal(C.clipFrameOf(sceneEls, 1)?.id, fr.id, 'protruding shape centred in clipping frame is clipped');
    a.equal(C.clipFrameOf(sceneEls, 2), null, 'shape outside clipping frame is not clipped');
    a.equal(C.clipFrameOf(sceneEls, 3), null, 'connector leaving clipping frame is not clipped');
    const cSvg = C.toSVG(sceneEls, C.WHITE);
    a.ok(cSvg.includes(`<clipPath id="clip-${fr.id}">`) && cSvg.includes(`clip-path="url(#clip-${fr.id})"`), 'SVG emits clipPath for clipping frames');

    // native Mermaid parser + subgraph -> frame layout
    const mText = 'flowchart LR\n  subgraph Auth\n    A([Client]) -->|HTTP| B{Valid?}\n  end\n  B -->|yes| C[(DB)]\n  B -. no .-> D[Error]';
    const parsed = C.mermaid(mText);
    a.ok(parsed && parsed.dir === 'LR' && parsed.nodes.length === 4 && parsed.edges.length === 3 && parsed.groups.length === 1, 'Mermaid parses direction, shapes, edge labels, dashed arrows and subgraph');
    a.deepEqual(parsed.nodes.map(n => n.type), ['pill', 'diamond', 'cylinder', 'rect']);
    a.equal(parsed.edges[1].label, 'yes'); a.equal(parsed.edges[2].dash, 'dashed');
    const mEls = C.mermaidElements(parsed, { stroke: 'ink', width: 2, rough: 1 }, 1, { x: 0, y: 0 });
    a.equal(mEls.filter(e => e.type === 'frame').length, 1, 'Mermaid subgraph becomes an Epoch frame');
    a.equal(mEls.filter(e => e.type === 'arrow').length, 3, 'Mermaid edges become bound Epoch arrows');
    a.equal(C.mermaid('not a diagram at all'), null);

    // lossless .excalidraw v2 round-trip (including bound labels, multi-point curves, bindings, hachure/cross-hatch)
    const exPayload = C.toExcalidraw({ v: 2, paper: 'white', hand: true, elements: [fr, insideBox, multi, el('text', 20, 200, 100, 24, { text: 'Caption', size: 18, font: 'mono' })] }, C.WHITE);
    a.equal(exPayload.type, 'excalidraw'); a.equal(exPayload.version, 2);
    const back = C.fromExcalidraw(exPayload);
    a.equal(back.elements.length, 4, 'Excalidraw v2 round-trips frame, shape, multi-point arrow and text');
    const backArrow = back.elements.find(e => e.type === 'arrow');
    a.equal(backArrow.points.length, 6, 'Excalidraw import preserves multi-point arrow waypoints');
    a.equal(backArrow.route, 'curve', 'Excalidraw roundness maps back to curved route');
    const backText = back.elements.find(e => e.type === 'text');
    a.equal(backText.text, 'Caption'); a.equal(backText.font, 'mono');
    a.throws(() => C.fromExcalidraw({ type: 'other', elements: [] }), /Invalid drawing/);
  }
  console.log('w22-draw: geometry, strokes, undo, note block, store rules, backup, IPC and bridge passed');
})().catch(e => { console.error(e); process.exit(1); });
