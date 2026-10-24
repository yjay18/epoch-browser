// Ghost-tab price / free-flag lookup: when the owner presses "refresh", a cheap model reads a provider's own official
// pricing/models page (never the model's memory) in a ghost tab and extracts per-1M input/output prices and free flags.
// Sanity-checked, stored with the source URL + date + "from pricing page"; the lookup's own cost is counted (usage.js).
// Main process; no Electron at the top level. OWNER: AI builder (pass 4). Contract: ARCHITECTURE.md 16. Self-check: node pricing-lookup.js
'use strict';

const MAX_PER_1M = 1000;  // sanity ceiling; a parsed price above this (or below 0) is dropped
const MIN_PER_1M = 0;

/**
 * Sanity-check one extracted price row. Units are USD per 1,000,000 tokens.
 * @returns {{in:number,out:number}|null} null when the numbers are out of range or not finite
 */
function sane(row) {
  const i = Number(row && row.in), o = Number(row && row.out);
  if (![i, o].every(n => Number.isFinite(n) && n >= MIN_PER_1M && n <= MAX_PER_1M)) return null;
  return { in: i, out: o };
}

/**
 * TODO(AI): open the preset's pricing/models page in a ghost tab (ghost.js), read it with a cheap model, and extract
 * { [modelId]: { free:boolean, in:number, out:number } } (USD per 1M tokens). Then, per model:
 *   store { inPrice, outPrice, free, priceSource:'pricing-page', source:<url>, at:<ms> } into providers.cache, dropping
 *   any row that fails sane(). Count the lookup's own token cost through usage.record({feature:'price-lookup'}).
 * @param {{ preset:object, ghost:object, model:string, log?:Function, signal?:AbortSignal }} opts
 * @returns {Promise<{ok:true, models:object, source:string, at:number}|{ok:false, error:string, message:string}>}
 */
async function lookup(/* opts */) { return { ok: false, error: 'internal', message: 'pricing lookup not built yet' }; }

module.exports = { sane, lookup, MAX_PER_1M };

// node pricing-lookup.js : the sanity filter only (the ghost-tab read is built by the AI builder).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.deepEqual(sane({ in: 3, out: 15 }), { in: 3, out: 15 });
  assert.equal(sane({ in: -1, out: 2 }), null);
  assert.equal(sane({ in: 2, out: 99999 }), null);
  assert.equal(sane({ in: 'x', out: 1 }), null);
  console.log('pricing-lookup stub self-check ok');
}
