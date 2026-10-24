// Provider registry, free/paid presets, live model lists (cache + manual refresh), free flags, base-URL probing and
// per-model-family routing. Main process; no Electron at the top level (require it inside functions).
// OWNER: AI builder (pass 4). Contract: ARCHITECTURE.md 16 (AI builder). STUB: replace the TODO bodies, keep the exports.
// Self-check (plain node, no network): node providers.js
'use strict';

// Each preset: { id, label, kind, baseUrl, modelsUrl?, pricingUrl?, docsUrl?, free, needsKey, probe? }.
// kind: 'anthropic' (Messages API), 'openai-compatible' (/chat/completions), 'mixed' (route by model family, Command Code).
// Base URLs marked "unverified" must be confirmed against official docs before shipping.
const PRESETS = Object.freeze([
  // --- paid ---
  { id: 'anthropic', label: 'Anthropic', kind: 'anthropic', baseUrl: '', free: false, needsKey: true,
    docsUrl: 'https://docs.anthropic.com', pricingUrl: 'https://www.anthropic.com/pricing' },
  { id: 'openai', label: 'OpenAI', kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', free: false, needsKey: true,
    modelsUrl: '/models', pricingUrl: 'https://openai.com/api/pricing' },
  { id: 'openrouter', label: 'OpenRouter', kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', free: false, needsKey: true,
    modelsUrl: '/models', pricingUrl: 'https://openrouter.ai/models' }, // OpenRouter /models exposes per-token prices and ":free" ids
  { id: 'deepseek', label: 'DeepSeek', kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', free: false, needsKey: true,
    modelsUrl: '/models', pricingUrl: 'https://api-docs.deepseek.com/quick_start/pricing' },
  { id: 'opencode', label: 'OpenCode', kind: 'openai-compatible', baseUrl: 'https://opencode.ai/zen/v1', free: false, needsKey: true,
    modelsUrl: '/models', docsUrl: 'https://opencode.ai/auth',
    probe: ['https://opencode.ai/zen/go/v1', 'https://opencode.ai/zen/v1'] }, // Go/Zen base disagree in sources; probe /models on both
  { id: 'commandcode', label: 'Command Code', kind: 'mixed', baseUrl: 'https://api.commandcode.ai/provider/v1', free: false, needsKey: true,
    modelsUrl: '/models', docsUrl: 'https://commandcode.ai' }, // Anthropic /messages for claude* models, openai /chat/completions otherwise
  // --- free-tier (owner's free keys); base URLs are the OpenAI-compatible endpoints ---
  { id: 'gemini', label: 'Google Gemini', kind: 'openai-compatible', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', free: true, needsKey: true,
    modelsUrl: '/models', pricingUrl: 'https://ai.google.dev/pricing' }, // unverified: confirm the OpenAI-compatible base from official docs
  { id: 'groq', label: 'Groq', kind: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1', free: true, needsKey: true,
    modelsUrl: '/models', pricingUrl: 'https://groq.com/pricing' },
  { id: 'cerebras', label: 'Cerebras', kind: 'openai-compatible', baseUrl: 'https://api.cerebras.ai/v1', free: true, needsKey: true,
    modelsUrl: '/models', pricingUrl: 'https://inference-docs.cerebras.ai' }, // unverified
  { id: 'mistral', label: 'Mistral', kind: 'openai-compatible', baseUrl: 'https://api.mistral.ai/v1', free: true, needsKey: true,
    modelsUrl: '/models', pricingUrl: 'https://mistral.ai/technology/#pricing' },
  { id: 'github-models', label: 'GitHub Models', kind: 'openai-compatible', baseUrl: 'https://models.github.ai/inference', free: true, needsKey: true,
    modelsUrl: '/models', docsUrl: 'https://docs.github.com/github-models' }, // unverified
  { id: 'ollama', label: 'Ollama (local)', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', free: true, needsKey: false,
    modelsUrl: '/models' } // local option, never the default
]);
const BY_ID = new Map(PRESETS.map(p => [p.id, p]));

const FREE_IDS = Object.freeze(PRESETS.filter(p => p.free).map(p => p.id));
const PAID_IDS = Object.freeze(PRESETS.filter(p => !p.free).map(p => p.id));

/** @returns {object|null} the preset for an id, else null. */
function preset(id) { return BY_ID.get(String(id)) || null; }

/**
 * Which HTTP shape to use for a model under a preset. For 'mixed' (Command Code): Anthropic Messages for claude*,
 * openai chat completions otherwise. @returns {'anthropic'|'openai-compatible'}
 */
function routeFor(model, presetOrId) {
  const p = typeof presetOrId === 'string' ? preset(presetOrId) : presetOrId;
  if (!p || p.kind !== 'mixed') return p && p.kind === 'anthropic' ? 'anthropic' : 'openai-compatible';
  return /(^|\/)claude|anthropic/i.test(String(model)) ? 'anthropic' : 'openai-compatible';
}

// Cached model lists: <userData>/models.json. Shape per preset id:
// { models:[{id, free, inPrice, outPrice, priceSource:'provider'|'pricing-page'|'est'|'manual'}], at:<ms>, source:<url> }
const CACHE_FILE = 'models.json';
let dir = null;

/** TODO(AI): read the cached model lists from <userData>/models.json via store.readJson. */
function cache() { return {}; }
/** TODO(AI): live-fetch a preset's /models endpoint; write-through to the cache with a timestamp. Refresh only on demand. */
async function fetchModels(/* { id, key, baseUrl, signal } */) { throw Object.assign(new Error('not built'), { code: 'internal' }); }
/** TODO(AI): probe a preset's `probe` base-URL candidates with the key; keep the one whose /models answers. */
async function probeBaseUrl(/* { id, key, signal } */) { throw Object.assign(new Error('not built'), { code: 'internal' }); }

/**
 * TODO(AI): register ai:providers (list + free/paid + keySet per preset + cached models),
 * ai:refresh-models {provider} (live fetch, then the ghost-tab pricing lookup for free flags/prices), ai:mode {}/{mode}.
 * Both the shell and settings page are senders.
 */
function register(ctx) {
  dir = ctx.userData;
  ctx.handle('ai:providers', () => ({ ok: true, mode: 'free', free: [...FREE_IDS], paid: [...PAID_IDS], presets: PRESETS.map(p => ({ ...p })) }), 'both');
  ctx.handle('ai:refresh-models', () => ({ ok: false, error: 'internal', message: 'model refresh not built yet' }), 'both');
  ctx.handle('ai:mode', () => ({ ok: true, mode: 'free' }), 'both');
}

module.exports = { PRESETS, FREE_IDS, PAID_IDS, preset, routeFor, cache, fetchModels, probeBaseUrl, register };

// node providers.js : the pure parts (presets table, routing). No network, no Electron.
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.ok(preset('anthropic') && preset('opencode').probe.length === 2 && preset('nope') === null);
  assert.ok(FREE_IDS.includes('groq') && FREE_IDS.includes('ollama') && PAID_IDS.includes('anthropic'));
  assert.equal(routeFor('claude-sonnet-5-5', 'commandcode'), 'anthropic');
  assert.equal(routeFor('gpt-4o-mini', 'commandcode'), 'openai-compatible');
  assert.equal(routeFor('x', 'anthropic'), 'anthropic');
  assert.equal(routeFor('x', 'groq'), 'openai-compatible');
  console.log('providers stub self-check ok');
}
