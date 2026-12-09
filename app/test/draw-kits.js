// Every Library item must round-trip through the same validator as a saved drawing.
const assert = require('node:assert/strict');
const C = require('../pages/draw-core'), kits = require('../pages/draw-kits');
const names = new Set();
for (const {section,name,elements} of kits) {
  const key = section+'/'+name;
  assert(!names.has(key),key); names.add(key);
  assert(elements.length,key);
  assert.deepEqual(C.scene({v:2,elements}).elements,elements,key);
  const b = C.union(elements);
  assert(Math.abs(b.x)<=1 && Math.abs(b.y)<=1,key);
  assert(elements.every(e=>e.w<=4000 && e.h<=4000 && C.K(e)===1),key);
  if(section==='Stickers') assert(elements.length===1 && elements[0].type==='text',key);
}
assert.deepEqual(Object.fromEntries(Object.entries(Object.groupBy(kits,it=>it.section)).map(([k,v])=>[k,v.length])),{Stickers:40,Labels:24,'Sticky notes':12,Diagrams:20,Planning:14,Wireframes:23});
console.log(kits.length+' Library pieces passed');
