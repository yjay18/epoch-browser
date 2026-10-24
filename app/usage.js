// Spend tracking: per-call tokens + USD, rolled up by task, chat, session, today, provider, model and feature;
// per-task / monthly / whole-browser caps with a pause flow; per-provider plan allowances. Main process; no Electron
// at the top level (require it inside functions). OWNER: AI builder (pass 4). Contract: ARCHITECTURE.md 16.
// None of this is secret, so it is plain JSON (store.js), not encrypted. Self-check: node usage.js
'use strict';

const FILE = 'usage.json'; // { v:1, month:'YYYY-MM', spend:[...], caps:{...}, plans:{...} }
let dir = null;

// A recorded call. feature: 'chat' | 'agent' | 'price-lookup'.
/** @typedef {{ at:number, provider:string, model:string, feature:string, inTokens:number, outTokens:number, usd:number, taskId?:string, chatId?:string }} Spend */

const DEFAULT_CAPS = Object.freeze({ task: 0.25, month: 0, browser: 0 }); // USD; 0 = no cap. per-task is Dot's own agents.
// Owner's prefilled plan allowances (EUR unless noted), editable in settings (ARCHITECTURE.md 16, SETTINGS §Plans & usage).
const DEFAULT_PLANS = Object.freeze({
  commandcode: { allowance: 80, currency: 'EUR', reset: 'monthly', warnAt: 0.8 },
  opencode: { allowance: 60, currency: 'EUR', reset: 'monthly', warnAt: 0.8 },
  anthropic: { allowance: 200, currency: 'USD', reset: 'none', warnAt: 0.8 }
});
const USD_EUR = 0.92; // owner-editable in settings; remaining = allowance − tracked spend (converted)

/** TODO(AI): append one Spend row, persist (debounced), fire a cap check, emit usage:update. */
function record(/* spend */) {}
/** TODO(AI): totals by the requested axis ('task'|'chat'|'session'|'today'|'provider'|'model'|'feature'). */
function totals(/* { by, id? } */) { return { usd: 0, inTokens: 0, outTokens: 0 }; }
/** TODO(AI): the plan allowances with remaining computed from tracked spend. */
function plans() { return { ...DEFAULT_PLANS }; }
/** TODO(AI): the current caps. */
function caps() { return { ...DEFAULT_CAPS }; }
/**
 * TODO(AI): would this spend cross a cap? Returns the cap to pause on, else null. The caller (agent/chat) pauses the
 * run, calls ctx.notify + ctx.prompt({kind:'cap', choices:[continue (raise cap)/take over/stop]}), and resumes or stops.
 */
function checkCap(/* { kind, taskId, usd } */) { return null; }

/**
 * TODO(AI): register usage:get {} (counters for settings + the bar/chat), usage:caps get/set, usage:plans get/set.
 * '/usage' in the bar reads usage:get. Plans & usage live on the settings page (both senders).
 */
function register(ctx) {
  dir = ctx.userData;
  ctx.handle('usage:get', () => ({ ok: true, today: { usd: 0 }, session: { usd: 0 }, byProvider: {}, byModel: {}, byFeature: {} }), 'both');
  ctx.handle('usage:caps', ({ caps: next } = {}) => ({ ok: true, caps: next ? { ...DEFAULT_CAPS } : caps() }), 'both');
  ctx.handle('usage:plans', ({ plans: next } = {}) => ({ ok: true, plans: next ? plans() : plans(), rate: USD_EUR }), 'both');
}

module.exports = { DEFAULT_CAPS, DEFAULT_PLANS, record, totals, plans, caps, checkCap, register };

// node usage.js : the pure defaults only (the rest needs a userData dir and is built by the AI builder).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.equal(DEFAULT_CAPS.task, 0.25);
  assert.equal(DEFAULT_PLANS.anthropic.reset, 'none');
  assert.deepEqual(Object.keys(totals({ by: 'today' })).sort(), ['inTokens', 'outTokens', 'usd']);
  assert.equal(checkCap({ kind: 'task', usd: 1 }), null); // stub never pauses
  console.log('usage stub self-check ok');
}
