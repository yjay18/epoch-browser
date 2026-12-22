// Provider registry, free/paid presets, live model lists (cache + manual refresh), prices and free flags with their
// provenance, base-URL probing, per-model-family routing, Free/Paid mode, key-expiry and rejected-key warnings.
// Main process; no Electron at the top level. Area: providers-spend. Contract: ARCHITECTURE.md 16.2.
// Model lists are fetched only when a key is added or the owner presses refresh: never polled.
// Self-check (fake fetch, temp dir, no network): node providers.js
'use strict';

const path = require('node:path');
const { readJson, writePrivate } = require('./store');
const { sane } = require('./pricing-lookup');

// Each preset: { id, label, kind, baseUrl, modelsUrl?, messagesUrl?, pricingUrl?, pricingAlt?, docsUrl?, free, needsKey, probe?, recommended }.
// pricingAlt: a second page the price lookup reads when the first one yields no price.
// kind: 'anthropic' (Messages API), 'openai-compatible' (/chat/completions), 'mixed' (route by model family).
// modelsUrl / messagesUrl: relative to baseUrl, or absolute. probe: candidate {baseUrl, modelsUrl, messagesUrl} sets.
// Endpoints checked against the providers' docs on 2026-10-24 unless marked unverified; models and prices on 2026-12-22 (§445).
// Pinned on top when the live list has them (before any fetch, they are the list). Anthropic: never Opus.
const RECOMMENDED = Object.freeze({
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-6'], openai: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'], deepseek: ['deepseek-flash'],
  commandcode: ['claude-haiku-5-5', 'deepseek/deepseek-v4.1-flash'], gemini: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'], groq: ['openai/gpt-oss-120b'],
  cerebras: ['gpt-oss-120b'], mistral: ['mistral-medium-latest', 'mistral-small-latest'], ollama: ['llama3.2']
});
const OC = 'https://opencode.ai';
const PRESETS = Object.freeze([
  // --- paid ---
  { id: 'anthropic', keysUrl: 'https://console.anthropic.com/settings/keys', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', modelsUrl: '/models', free: false, needsKey: true,
    docsUrl: 'https://docs.anthropic.com', pricingUrl: 'https://www.anthropic.com/pricing' },
  { id: 'openai', keysUrl: 'https://platform.openai.com/api-keys', label: 'OpenAI (ChatGPT)', kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', free: false, needsKey: true,
    pricingUrl: 'https://openai.com/api/pricing' },
  { id: 'openrouter', keysUrl: 'https://openrouter.ai/settings/keys', label: 'OpenRouter', kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', free: false, needsKey: true,
    pricingUrl: 'https://openrouter.ai/models' }, // /models carries per-token prices and ":free" ids
  { id: 'deepseek', keysUrl: 'https://platform.deepseek.com/api_keys', label: 'DeepSeek', kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', free: false, needsKey: true,
    pricingUrl: 'https://api-docs.deepseek.com/quick_start/pricing' },
  // OpenCode (key from opencode.ai/auth). Its docs now list /inference/... endpoints (Go and Zen); older sources say
  // /zen/go/v1 or /zen/v1. On key entry Epoch probes each candidate's /models and keeps the first that answers.
  // Claude models go to the Anthropic /messages endpoint, everything else to /chat/completions.
  { id: 'opencode', keysUrl: 'https://opencode.ai/auth', label: 'OpenCode', kind: 'mixed', baseUrl: `${OC}/inference/go/openai/v1`, modelsUrl: `${OC}/inference/go/v1/models`,
    messagesUrl: `${OC}/inference/go/anthropic/v1/messages`, free: false, needsKey: true,
    docsUrl: `${OC}/auth`, pricingUrl: `${OC}/docs/go/`,
    probe: [
      { baseUrl: `${OC}/inference/go/openai/v1`, modelsUrl: `${OC}/inference/go/v1/models`, messagesUrl: `${OC}/inference/go/anthropic/v1/messages`, pricingUrl: `${OC}/docs/go/` },
      { baseUrl: `${OC}/inference/openai/v1`, modelsUrl: `${OC}/inference/v1/models`, messagesUrl: `${OC}/inference/anthropic/v1/messages`, pricingUrl: `${OC}/docs/zen/` },
      { baseUrl: `${OC}/zen/go/v1` }, // older docs (unverified)
      { baseUrl: `${OC}/zen/v1` }     // older docs (unverified)
    ] },
  // Command Code (key from Command Code Studio): Anthropic Messages for Claude models, OpenAI chat completions otherwise;
  // a model sent to the wrong endpoint gets a request error. Bearer auth on both.
  // Its /pricing page lists plans only; /models and the pricing-limits doc page carry per-model prices (pass 4.6).
  { id: 'commandcode', label: 'Command Code', kind: 'mixed', baseUrl: 'https://api.commandcode.ai/provider/v1', messagesUrl: '/messages',
    free: false, needsKey: true, docsUrl: 'https://commandcode.ai/blog/command-code-provider-api', pricingUrl: 'https://commandcode.ai/models',
    pricingAlt: 'https://commandcode.ai/docs/resources/pricing-limits' },
  // §293: Mistral Vibe keys (Code > Vibe CLI) are MISTRAL_API_KEY keys for this same host, as Vibe itself uses; Studio keys work too.
  // §321: Vibe is a paid plan, so Mistral is billed like any paid provider: never in Free mode, never counted as $0.
  { id: 'mistral', keysUrl: 'https://chat.mistral.ai/code/extensions', label: 'Mistral', kind: 'openai-compatible', baseUrl: 'https://api.mistral.ai/v1', free: false, needsKey: true,
    pricingUrl: 'https://mistral.ai/pricing' },
  // --- free tier (the owner's free keys) ---
  { id: 'gemini', keysUrl: 'https://aistudio.google.com/apikey', label: 'Google Gemini', kind: 'openai-compatible', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', free: true, needsKey: true,
    pricingUrl: 'https://ai.google.dev/gemini-api/docs/pricing', docsUrl: 'https://ai.google.dev/gemini-api/docs/openai' },
  { id: 'groq', keysUrl: 'https://console.groq.com/keys', label: 'Groq', kind: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1', free: true, needsKey: true,
    pricingUrl: 'https://groq.com/pricing' }, // docs page refused the fetch (403); this base is Groq's long-standing one
  { id: 'cerebras', keysUrl: 'https://inference-docs.cerebras.ai/console/api-keys', label: 'Cerebras', kind: 'openai-compatible', baseUrl: 'https://api.cerebras.ai/v1', free: true, needsKey: true,
    pricingUrl: 'https://www.cerebras.ai/pricing', docsUrl: 'https://inference-docs.cerebras.ai/resources/openai' },
  // GitHub Models was retired on 2026-07-30 (docs.github.com), so it is not offered.
  { id: 'ollama', keysUrl: 'https://docs.ollama.com/quickstart', label: 'Ollama (local)', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', free: true, needsKey: false } // an option, never the default
].map(p => Object.freeze({ ...p, recommended: Object.freeze([...(RECOMMENDED[p.id] || [])]),
  ...(p.probe ? { probe: Object.freeze(p.probe.map(c => Object.freeze(c))) } : {}) })));
const BY_ID = new Map(PRESETS.map(p => [p.id, p]));
const FREE_IDS = Object.freeze(PRESETS.filter(p => p.free).map(p => p.id));
const PAID_IDS = Object.freeze(PRESETS.filter(p => !p.free).map(p => p.id));
// Free mode picks from these, in order, when the chosen model is not free (Ollama is never picked for the owner).
const FREE_ORDER = ['gemini', 'groq', 'cerebras', 'openrouter', 'opencode', 'commandcode'];
// "est." prices, USD per 1M tokens [in, out], first match wins. Anthropic from its price page (2026-12-22); the rest from
// the providers' pages where they had one, at the dearer rate when it varies by hour or date. An unknown model is priced
// like a mid-tier one so caps still protect (over-estimates cheap ones).
const EST = [
  [/claude-haiku-5/, 0.1, 0.5], [/claude-sonnet-5/, 2, 10], [/claude-opus-5-[5-9]/, 4, 20], [/claude-(opus-5|opus-4)/, 5, 25],
  [/claude-(fable|mythos)-5-[2-9]/, 8, 40], [/claude-(fable|mythos)/, 10, 50], [/claude-sonnet-4/, 3, 15], [/claude-haiku-4/, 1, 5],
  [/gpt-6[\w.-]*luna/, 0.1, 0.5], [/gpt-6[\w.-]*terra/, 1, 5], [/gpt-6[\w.-]*sol/, 2, 10], [/gpt-6\.[1-9]/, 8, 40], [/gpt-6/, 10, 50],
  [/gpt-5\.6[\w.-]*luna/, 0.2, 1.2], [/gpt-5\.6[\w.-]*terra/, 2, 12], [/gpt-5\.[56]/, 5, 30], [/gpt-5\.4[\w.-]*mini/, 0.75, 4.5], [/gpt-5\.4/, 2.5, 15],
  [/gpt-5[\w.-]*nano/, 0.05, 0.4], [/gpt-5[\w.-]*mini/, 0.25, 2], [/gpt-5/, 1.25, 10], [/gpt-4o-mini|gpt-4\.1-mini/, 0.4, 1.6],
  [/gemini-[\w.-]*flash-lite/, 0.3, 2.5], [/gemini-(?:[\w.-]*flash|4-hydrogen|helium)/, 1.5, 9], [/gemini-4-carbon/, 4, 20],
  [/deepseek-v4[\w.-]*flash/, 0.3, 1.2], [/deepseek-v4[\w.-]*pro/, 1.32, 3.96], [/deepseek/, 0.3, 1.2]
];
const EST_DEFAULT = [3, 15];
const MODEL_RE = /^[\w.:/@-]{1,200}$/;
// OpenAI's /models also lists image, voice, embedding and specialised (codex, deep research, -pro) models Epoch does not offer for chat.
// shortcut: name patterns, not capability flags (OpenAI's list has none); add a pattern when a new non-chat family appears.
const OPENAI_NOT_CHAT = /embedding|whisper|tts|transcribe|dall-e|image|moderation|sora|realtime|audio|search|davinci|babbage|computer-use|codex|deep-research|-pro(?:-|$)/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const CACHE_FILE = 'models.json'; // { [presetId]: { models:[Row], at, source, baseUrl? } }
const FETCH_MS = 20000;
const DAY = 86400000;

/** @typedef {{ id:string, free:boolean, inPrice:number|null, outPrice:number|null, priceSource:'provider'|'pricing-page'|'est'|'manual', source?:string, at?:number }} Row */

let dir = null, ctx = null, mem = null, memMode = 'free';
const overrides = new Map(); // test-only: presetId -> {baseUrl, modelsUrl?, messagesUrl?, pricingUrl?} on this machine
const fail = (code, message) => Object.assign(new Error(message), { code });
const round = (n, d = 6) => Math.round(n * 10 ** d) / 10 ** d;
const keyFor = (slot, P) => require('./agent').keyFor(slot, P); // main's key source: P's own key, else the shared one (the environment first for anthropic)
// The settings of profile P (17.9); a caller without one (plain-Node checks, deprecated callers) gets the fallback profile's.
const settingsOf = P => { const ss = require('./settings-store'); return P ? ss.of(P) : ss; };

/** @returns {object|null} the preset for an id, else null. */
function preset(id) { return BY_ID.get(String(id)) || null; }

/**
 * Which HTTP shape to use for a model under a preset. 'mixed' (Command Code, OpenCode): Anthropic Messages for Claude
 * models (claude-…, anthropic/claude-…), OpenAI chat completions otherwise. @returns {'anthropic'|'openai-compatible'}
 */
function routeFor(model, presetOrId) {
  const p = typeof presetOrId === 'string' ? preset(presetOrId) : presetOrId;
  if (!p || p.kind !== 'mixed') return p && p.kind === 'anthropic' ? 'anthropic' : 'openai-compatible';
  return /(^|\/)claude|^anthropic\//i.test(String(model)) ? 'anthropic' : 'openai-compatible';
}

// ---- endpoints ----
const norm = u => { try { const x = new URL(String(u)); return (x.origin + x.pathname).replace(/\/+$/, ''); } catch { return ''; } };
const candidates = p => (overrides.has(p.id) ? [overrides.get(p.id)] : [p, ...(p.probe || [])]);
/**
 * Everything a request needs for a base URL: which preset it is (null = custom), its chat / messages / models URLs and
 * its key slot (the base URL's own origin, so a key only ever goes back where it was saved for). null for anything but
 * https, or http to this machine, and for URLs with a user name or password.
 */
function resolve(baseUrl) {
  let u;
  try { u = new URL(String(baseUrl || '')); } catch { return null; }
  const loopback = LOOPBACK.has(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && loopback)) || u.username || u.password) return null;
  const b = norm(u.href);
  for (const p of PRESETS) for (const c of candidates(p)) if (norm(c.baseUrl) === b) return build(p, c, u, loopback);
  return build(null, { baseUrl: b }, u, loopback);
}
function build(p, c, u, loopback) {
  const base = norm(c.baseUrl);
  const abs = (x, d) => (!x ? base + d : /^https?:\/\//.test(x) ? x : base + x);
  return {
    id: p ? p.id : null, kind: p ? p.kind : 'openai-compatible', base, chat: base + '/chat/completions', messages: abs(c.messagesUrl, '/messages'),
    models: abs(c.modelsUrl, '/models'), pricing: c.pricingUrl || (p && p.pricingUrl) || '', pricingAlt: c.pricingAlt || (!c.pricingUrl && p && p.pricingAlt) || '',
    slot: p && p.kind === 'anthropic' ? 'anthropic' : 'openai-compatible@' + u.origin, host: u.host, loopback
  };
}
/** The base URL a preset uses now: a test override, else the probed one, else its default. */
function effectiveBase(id) {
  const p = preset(id);
  if (!p) return '';
  if (overrides.has(id)) return overrides.get(id).baseUrl;
  const probed = (store()[id] || {}).baseUrl;
  return probed && candidates(p).some(c => norm(c.baseUrl) === norm(probed)) ? probed : p.baseUrl;
}
/** resolve(effectiveBase(id)) */
function endpoints(id) { return resolve(effectiveBase(id)); }
/** The key slot for a preset id: 'anthropic' | 'openai-compatible@<origin>' | null. */
function slotOf(id) { const e = endpoints(id); return e ? e.slot : null; }
/** Test only: point a preset at a fake server on this machine (never a remote host). */
function _setBase(id, urls) {
  if (urls == null) { overrides.delete(id); return; }
  const e = resolve(urls.baseUrl);
  if (!preset(id) || !e || !e.loopback) throw new Error('test overrides must be http://127.0.0.1-style URLs');
  overrides.set(id, { ...urls });
}

// ---- model cache: <userData>/models.json ----
const { contextWindow } = require('./context-compact');
const priceSources = new Set(['provider', 'pricing-page', 'est', 'manual']);
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000 ? v : null);
// A measured price above zero wins over a free flag. A manual price may also have an explicit owner exemption.
const billed = r => (r.priceSource === 'provider' || r.priceSource === 'pricing-page' ||
  (r.priceSource === 'manual' && !r.free)) && (r.inPrice > 0 || r.outPrice > 0);
function cleanRow(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !MODEL_RE.test(r.id)) return null;
  const row = { id: r.id, free: r.free === true, inPrice: num(r.inPrice), outPrice: num(r.outPrice), priceSource: priceSources.has(r.priceSource) ? r.priceSource : 'est' };
  Object.assign(row, require('./reasoning').metadata(r));
  if (contextWindow(r)) row.context_length = contextWindow(r);
  if (num(r.cacheReadPrice) != null) row.cacheReadPrice = num(r.cacheReadPrice);
  if (row.free && billed(row)) row.free = false; // a contradictory cache row (or a hand-edited models.json) is not free
  if (row.priceSource === 'est' && !row.free) [row.inPrice, row.outPrice] = est(row.id); // today's estimate, not the one saved with the list (§445)
  if (typeof r.source === 'string' && /^https?:\/\//.test(r.source)) row.source = r.source.slice(0, 500);
  if (Number.isFinite(r.at)) row.at = r.at;
  return row;
}
function store() {
  if (mem) return mem;
  mem = {};
  const data = dir ? readJson(path.join(dir, CACHE_FILE), 8 * 1024 * 1024) : undefined;
  if (data && typeof data === 'object') {
    for (const p of PRESETS) {
      const e = data[p.id];
      if (!e || !Array.isArray(e.models)) continue;
      mem[p.id] = { models: e.models.map(cleanRow).filter(Boolean).slice(0, 5000), at: Number.isFinite(e.at) ? e.at : 0,
        source: typeof e.source === 'string' ? e.source.slice(0, 500) : '', ...(typeof e.baseUrl === 'string' && resolve(e.baseUrl) ? { baseUrl: e.baseUrl } : {}) };
    }
  }
  return mem;
}
function saveStore() { if (dir) writePrivate(path.join(dir, CACHE_FILE), JSON.stringify(store())); }
/** The cached model lists (a copy). */
function cache() { return JSON.parse(JSON.stringify(store())); }

const est = id => (EST.find(([re]) => re.test(id)) || [null, ...EST_DEFAULT]).slice(1);
/** Anthropic's own models on its own API: the EST row is the Claude API reference price, not a guess (a paid routine may rely on it). */
const referencePrice = (id, model) => id === 'anthropic' && EST.some(([re]) => /claude/.test(re.source) && re.test(String(model)));
/** A model id that names itself free: OpenRouter "x:free", OpenCode "beam-free", Command Code "reflection/beam:free". Pure. */
const isFreeId = id => /[-:_]free$/i.test(String(id || ''));
/** One model object from a provider's /models -> Row with provider prices and free flag when the data has them. */
function parseModel(m) {
  const id = String((m && (m.id || m.name)) || '').trim().replace(/^models\//, ''); // Gemini lists "models/<id>"
  if (!MODEL_RE.test(id)) return null;
  const pr = m.pricing && typeof m.pricing === 'object' ? m.pricing : null;
  let price = null;
  if (pr && pr.prompt != null) price = sane({ in: Number(pr.prompt) * 1e6, out: Number(pr.completion) * 1e6 }); // OpenRouter: USD per token
  else if (m.cost && typeof m.cost === 'object' && m.cost.input != null) price = sane({ in: Number(m.cost.input), out: Number(m.cost.output) }); // per 1M
  else if (pr && pr.input != null) price = sane({ in: Number(pr.input), out: Number(pr.output) }); // per 1M
  // a real price above zero wins over any free flag or "free" in the name: that model bills, so it is metered
  const free = price ? price.in === 0 && price.out === 0
    : m.free === true || m.is_free === true || isFreeId(id) || /\bfree\b/i.test(String(m.name || m.display_name || ''));
  const read = pr?.input_cache_read != null ? Number(pr.input_cache_read) * 1e6 : m.cost?.cache_read ?? pr?.cache_read;
  const cached = { ...require('./reasoning').metadata(m), ...(contextWindow(m) ? { context_length: contextWindow(m) } : {}), ...(num(read) != null ? { cacheReadPrice: round(num(read)) } : {}) };
  return price ? { ...cached, id, free, inPrice: round(price.in), outPrice: round(price.out), priceSource: 'provider' } : { ...cached, id, free, inPrice: null, outPrice: null, priceSource: null };
}
/** New live rows + the old entry: the owner's manual rows always win, provider prices next, then a looked-up price, then est. */
function merge(rows, old) {
  const prev = new Map(((old && old.models) || []).map(r => [r.id, r]));
  const out = rows.map(m => {
    const o = prev.get(m.id);
    if (o && o.priceSource === 'manual') return { ...o, ...require('./reasoning').metadata(m), ...(m.context_length ? { context_length: m.context_length } : {}) };
    if (m.priceSource === 'provider') return { ...(o?.cacheReadPrice !== undefined ? { cacheReadPrice: o.cacheReadPrice } : {}), ...m };
    if (o && o.priceSource === 'pricing-page') return { ...o, ...require('./reasoning').metadata(m), ...(m.context_length ? { context_length: m.context_length } : {}), free: (o.free || m.free) && !billed(o) }; // a price above zero wins over a list's flag
    const [i, x] = m.free ? [0, 0] : est(m.id); // a free model is never given an estimated price
    return { ...require('./reasoning').metadata(m), ...(m.context_length ? { context_length: m.context_length } : {}), id: m.id, free: m.free, inPrice: i, outPrice: x, priceSource: 'est' };
  });
  for (const o of prev.values()) if (o.priceSource === 'manual' && !out.some(r => r.id === o.id)) out.push(o);
  return out;
}

function authHeaders(e, key) {
  if (e.kind === 'anthropic') return key ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : {};
  return key ? { authorization: 'Bearer ' + key } : {};
}
async function getJson(url, headers, signal) {
  const timeout = AbortSignal.timeout(FETCH_MS);
  let res;
  try { res = await fetch(url, { headers, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout }); }
  catch (e) {
    if (signal && signal.aborted) throw fail('stopped', 'stopped');
    throw fail(e && e.name === 'TimeoutError' ? 'timeout' : 'api', e && e.name === 'TimeoutError' ? 'the provider did not answer' : 'could not reach the provider');
  }
  let body = null;
  try { body = await res.json(); } catch {}
  return { status: res.status, ok: res.ok, body };
}
// Server error text, minus the key that was sent (servers echo it) and anything else key-shaped.
const errText = (b, key) => {
  const e = b && b.error;
  const t = String((e && typeof e === 'object' ? e.message : e) || (b && b.message) || '');
  return (key ? t.split(key).join('…') : t).replace(/\bsk-[\w-]{8,}/g, 'sk-…').slice(0, 160);
};

/**
 * Live GET of a preset's model list; write-through to the cache with a timestamp and the source URL.
 * Only on demand (key added, refresh pressed). @returns {Promise<{ok:true, models:Row[], at:number, source:string}|{ok:false,error,message}>}
 */
async function fetchModels({ id, key, baseUrl, signal, probing = false, inline = false, profile } = {}) {
  require('./settings-store').requireAI();
  const p = preset(id);
  if (!p) return { ok: false, error: 'bad-input', message: 'unknown provider' };
  const e = resolve(baseUrl || effectiveBase(id));
  if (!e || e.id !== id) return { ok: false, error: 'bad-input', message: 'that base URL is not one of this provider\'s' };
  if (key === undefined) key = keyFor(e.slot, profile);
  if (p.needsKey && !key && !e.loopback) return { ok: false, error: 'no-key', message: `no API key for ${p.label} · add one in settings` };
  let r;
  try { r = await getJson(e.models, authHeaders(e, key), signal); }
  catch (err) { return { ok: false, error: err.code, message: err.message }; }
  if (!r.ok) {
    const msg = errText(r.body, key);
    if (isKeyRejection(r.status, msg)) {
      if (!probing) keyRejected(e.slot, e.host, msg || `HTTP ${r.status}`, profile, inline); // a wrong probe candidate says nothing about the key
      return { ok: false, error: /expired/i.test(msg) ? 'expired' : 'no-key', message: `${p.label} rejected the key. ${/expired/i.test(msg) ? 'Replace the expired key.' : 'Check it and try again.'}` };
    }
    if (r.status === 429) return { ok: false, error: 'quota', message: `${p.label} is rate-limiting · try again shortly` };
    return { ok: false, error: 'api', message: providerProblem(r.status, msg, true) };
  }
  const b = r.body;
  const list = Array.isArray(b) ? b : Array.isArray(b && b.data) ? b.data : Array.isArray(b && b.models) ? b.models : null;
  if (!list) return { ok: false, error: 'api', message: `${p.label} sent no model list` };
  const seen = new Set();
  const rows = list.slice(0, 5000).map(parseModel).filter(m => m && !(id === 'openai' && OPENAI_NOT_CHAT.test(m.id)) && !seen.has(m.id) && seen.add(m.id));
  const at = Date.now();
  const s = store();
  s[id] = { models: merge(rows, s[id]), at, source: e.models, ...(p.probe ? { baseUrl: e.base } : {}) };
  saveStore();
  keyAccepted(e.slot, profile);
  everyWindow(c => c.sendTo('chat', 'chat:update', { kind: 'models', provider: id })); // an open chat picker re-reads (models.json is shared)
  return { ok: true, models: s[id].models.map(x => ({ ...x })), at, source: e.models };
}

/** Try each probe candidate's /models with the key; keep (and cache) the first that answers. */
async function probeBaseUrl({ id, key, signal, inline = false, profile } = {}) {
  require('./settings-store').requireAI();
  const p = preset(id);
  if (!p || !p.probe) return { ok: false, error: 'bad-input', message: 'this provider has nothing to probe' };
  let last = null;
  for (const c of overrides.has(id) ? [overrides.get(id)] : p.probe) {
    const r = await fetchModels({ id, key, baseUrl: c.baseUrl, signal, probing: true, inline, profile });
    if (r.ok) return { ...r, baseUrl: norm(c.baseUrl) };
    if (r.error === 'stopped') return r;
    last = r;
  }
  return last && last.error !== 'api' ? last : { ok: false, error: 'api', message: `none of the ${p.label} endpoints answered` };
}

// ---- prices ----
/** A free-tier key covers unpriced models, but never overrides a known charge. */
const freeModel = r => !billed(r) && (r.free || (r.priceSource !== 'manual' && isFreeId(r.id)));
const freeEligible = (p, r) => !!(p && r && !billed(r) && (p.free || freeModel(r)));
/** The owner's view of a preset's models: recommended pinned first, then by id; Free mode shows only free ones. */
function modelsFor(id, m = mode(), P) {
  const p = preset(id);
  if (!p) return [];
  const rec = require('./ai-settings').recommended(id, P);
  const e = store()[id];
  let rows = e ? e.models.map(r => ({ ...r })) : (RECOMMENDED[id] || []).map(mid => ({ ...priceOf(id, mid) }));
  // free: only "free" is ever shown, never a price (pass 4.6); est: a paid model's price is Epoch's estimate
  rows = rows.map(r => {
    const free = freeModel(r);
    return { ...r, free, ...(free ? { inPrice: 0, outPrice: 0 } : {}), freeEligible: freeEligible(p, r),
      est: r.priceSource === 'est' && !free, pinned: rec.includes(r.id) };
  });
  if (m === 'free') rows = rows.filter(r => r.freeEligible);
  const rank = r => (r.pinned ? rec.indexOf(r.id) : rec.length);
  return rows.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}
/** Price row for a model (cached, else est). */
function priceOf(id, model) {
  const row = ((store()[id] || {}).models || []).find(r => r.id === model);
  // a model flagged free (by the provider, by its id, or by the owner) is $0, unless a measured price says it bills
  if (row && freeModel(row)) return { ...row, free: true, inPrice: 0, outPrice: 0 };
  if (row && row.inPrice != null && row.outPrice != null) return { ...row, free: false };
  if (!row && isFreeId(model)) return { id: String(model), free: true, inPrice: 0, outPrice: 0, priceSource: 'est' };
  const [i, x] = est(String(model));
  if (row && billed(row)) return { ...row, free: false, inPrice: row.inPrice ?? i, outPrice: row.outPrice ?? x };
  return { id: String(model), free: false, inPrice: i, outPrice: x, priceSource: 'est' };
}
/**
 * USD for one call at that model's own prices. Free mode, free models and anything on this machine cost $0, except a
 * model with a measured price above zero: it bills whatever its flag says, so it is counted and the caps still hold.
 */
function costOf({ provider, model, inTokens = 0, outTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, cacheWrite1hTokens = 0, local = false, mode: m = mode() }) {
  if (local) return 0;
  const p = priceOf(provider, model);
  if (!billed(p) && (m === 'free' || p.free)) return 0;
  const reads = Math.min(Math.max(0, cacheReadTokens), Math.max(0, inTokens));
  const writes = Math.min(Math.max(0, cacheWriteTokens), Math.max(0, inTokens) - reads);
  const hour = Math.min(Math.max(0, cacheWrite1hTokens), writes);
  // Messages input excludes writes/reads; Epoch's inTokens includes both. OpenAI prompt tokens already include reads.
  const anth = routeFor(model, provider) === 'anthropic';
  const readPrice = p.cacheReadPrice ?? p.inPrice * (!anth ? 1 : /claude-(?:opus|sonnet)-5-[56](?:$|[-:])/.test(model) ? 0.05
    : /(?:fable|mythos)-5-[12](?:$|[-:])/.test(model) ? 0.025 : 0.1);
  // Haiku 5.5 costs five times as much per token once a prompt passes 100,000 tokens (§445); a price the owner set stands as set
  const long = p.priceSource !== 'manual' && inTokens > 100000 && /claude-haiku-5/.test(model) ? 5 : 1;
  return round(long * ((Math.max(0, inTokens) - reads) * p.inPrice + reads * readPrice +
    (anth ? ((writes - hour) * 0.25 + hour) * p.inPrice : 0) + Math.max(0, outTokens) * p.outPrice) / 1e6, 9);
}
/**
 * What the provider itself reported about a call's cost, from either API's usage object (OpenCode adds
 * {cost, opencode:{billing_source, list_cost, allowance}}). Absent fields stay undefined. Pure.
 * @returns {{charged?:number, list?:number, allowance?:number, billing?:string}}
 */
function reportedCost(u) {
  const out = {}, oc = u && typeof u === 'object' && u.opencode && typeof u.opencode === 'object' ? u.opencode : {};
  const n = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e4 ? v : undefined);
  if (!u || typeof u !== 'object') return out;
  if (n(u.cost) !== undefined) out.charged = n(u.cost);
  if (n(oc.list_cost) !== undefined) out.list = n(oc.list_cost);
  if (n(oc.allowance) !== undefined) out.allowance = n(oc.allowance);
  if (typeof oc.billing_source === 'string' && /^[\w.-]{1,32}$/.test(oc.billing_source)) out.billing = oc.billing_source;
  return out;
}
/**
 * What one call is WORTH, the number every counter and cap counts (pass 4.6): OpenCode's own numbers when it reports
 * them (the higher of its list cost and its charge), else the price table (or est.). Only an OpenCode endpoint's report
 * counts (any other server could send the same fields), and a reported 0 never makes a paid model free: it is counted
 * at its table price. plan: OpenCode billed nothing because a subscription covered it (cost 0 with a billing source like
 * "go"); free: a free model, Free mode or this machine; est: priced at Epoch's estimate (no known price).
 * @param {{provider:string, model:string, inTokens:number, outTokens:number, local?:boolean, mode?:'free'|'paid', reported?:object, host?:string}} q
 * @returns {{usd:number, free:boolean, plan:boolean, est?:true, charged?:number, list?:number, allowance?:number, billing?:string}}
 */
function worth({ provider, model, inTokens = 0, outTokens = 0, local = false, mode: m, reported = {}, host, cacheReadTokens = 0, cacheWriteTokens = 0, cacheWrite1hTokens = 0 } = {}) {
  const r = reported && isOpenCode({ id: provider, host }) ? reported : {}, md = m === undefined ? mode() : m, p = priceOf(provider, model);
  const cached = { cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens };
  const table = costOf({ provider, model, inTokens, outTokens, ...cached, local, mode: md });
  const said = Math.max(r.list || 0, r.charged || 0);
  const usd = round(said > 0 ? said : table, 9); // one call can be worth $0.00001305
  const plan = usd > 0 && r.charged === 0 && !!r.billing && !/free/i.test(r.billing);
  const freeKind = local || (!billed(p) && (md === 'free' || p.free)); // free by model or mode, never by a zero count
  const out = { usd, free: usd === 0 && freeKind, plan, ...(!(said > 0) && usd > 0 && p.priceSource === 'est' ? { est: true } : {}) };
  if (cacheReadTokens || cacheWriteTokens) out.cacheSavings = round(costOf({ provider, model, inTokens, outTokens, local, mode: md }) - usd, 9);
  for (const k of ['charged', 'list', 'allowance', 'billing']) if (r[k] !== undefined) out[k] = r[k];
  return out;
}

// ---- OpenCode and Command Code route requests by conversation: every call carries its id (pass 4.6, §445) ----
const isAt = (e, id, host) => !!e && (e.id === id || e.preset === id || host.test(String(e.host || '').replace(/:\d+$/, '')));
/** Is this endpoint OpenCode's? e: a resolve()/endpointOf() result (preset id under `id` or `preset`, host). */
const isOpenCode = e => isAt(e, 'opencode', /(^|\.)opencode\.ai$/i);
/** A stable UUID for a conversation id (the same id always gives the same UUID; nothing to store). Pure. */
function sessionUuid(id) {
  if (typeof id !== 'string' || !id) return require('node:crypto').randomUUID();
  const h = require('node:crypto').createHash('sha256').update('epoch-session:' + id).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/** Extra request headers for one call: the conversation's id, for the two providers that refuse a call without one (session: the chat / task / lookup id). */
function sessionHeaders(e, session) {
  return isOpenCode(e) ? { 'x-opencode-session': sessionUuid(session) }
    : isAt(e, 'commandcode', /(^|\.)commandcode\.ai$/i) ? { 'CommandCode-Session-Id': sessionUuid(session) } : {};
}

/**
 * The cheapest capable model P has a key for, for one-off work like the price lookup: among each keyed preset's
 * recommended models (only ones its cached list still has) and the model P's AI settings name, the lowest price for a
 * page-sized read (about 20 input tokens per output token; free = 0). Ollama and other local endpoints are never picked.
 * Free mode: null (the caller's free selection already is the cheapest). @returns {{id, model}|null}
 */
function cheapPick(P) {
  if (mode(P) === 'free') return null;
  let ai = {};
  try { ai = settingsOf(P).get('ai') || {}; } catch {}
  const cur = currentPresetId(P), out = [];
  for (const p of PRESETS) {
    const e = endpoints(p.id);
    if (!e || p.id === 'ollama' || !keyFor(e.slot, P)) continue;
    const listed = store()[p.id] ? new Set(store()[p.id].models.map(r => r.id)) : null;
    const ids = [...require('./ai-settings').recommended(p.id, P), ...(p.id === cur && typeof ai.model === 'string' && ai.model ? [ai.model] : [])];
    for (const model of new Set(ids)) {
      if (listed && !listed.has(model)) continue;
      const pr = priceOf(p.id, model), cost = pr.free && !billed(pr) ? 0 : pr.inPrice * 20 + pr.outPrice;
      out.push({ id: p.id, model, cost, rank: p.id === cur ? 0 : 1 });
    }
  }
  out.sort((a, b) => a.cost - b.cost || a.rank - b.rank);
  return out.length ? { id: out[0].id, model: out[0].model } : null;
}

/** Is this preset + model allowed in Free mode? (custom endpoints: only on this machine) */
function isFree(id, model) { const p = preset(id); return freeEligible(p, priceOf(id, model)); }

// A paused step, cap decision or transport retry can outlive a price refresh or mode change.
// Never switch the recipient or turn a free selection into a priced request in place.
function checkPrice(id, model, startedFree, currentMode) {
  const nowFree = currentMode !== 'paid';
  if (nowFree ? !isFree(id, model) : startedFree && !priceOf(id, model).free) {
    throw fail('no-model', 'Model pricing changed. Pick a model in Settings › AI to continue.');
  }
}

/** The owner's hand-set price / free flag (priceSource 'manual', never overwritten by a refresh); clear -> back to est. */
function setPrice({ provider, model, inPrice, outPrice, free, clear } = {}) {
  if (!preset(provider)) throw fail('bad-input', 'unknown provider');
  if (typeof model !== 'string' || !MODEL_RE.test(model)) throw fail('bad-input', 'that model name is not valid');
  const s = store();
  const e = (s[provider] ||= { models: [], at: 0, source: '' });
  let row = e.models.find(r => r.id === model);
  if (clear) {
    if (row && row.priceSource === 'manual') Object.assign(row, { inPrice: est(model)[0], outPrice: est(model)[1], priceSource: 'est', free: false });
  } else {
    const i = inPrice === undefined ? (row ? row.inPrice : null) : num(inPrice), o = outPrice === undefined ? (row ? row.outPrice : null) : num(outPrice);
    if ((inPrice !== undefined && i == null) || (outPrice !== undefined && o == null)) throw fail('bad-input', 'prices are USD per 1M tokens, 0 to 1000');
    if (free !== undefined && typeof free !== 'boolean') throw fail('bad-input', 'free must be true or false');
    if (!row) { row = { id: model }; e.models.push(row); }
    Object.assign(row, { inPrice: i ?? est(model)[0], outPrice: o ?? est(model)[1], free: free === undefined ? !!row.free : free, priceSource: 'manual', at: Date.now() });
    delete row.source;
  }
  saveStore();
  return { ...priceOf(provider, model) };
}

/** Prices read from a pricing page (pricing-lookup.js): fill rows that have no provider or manual price. */
function applyLookup(id, found, source, at) {
  const e = store()[id];
  if (!e) return 0;
  const key = s => String(s).toLowerCase().replace(/^[\w.-]+\//, '');
  const byKey = new Map(Object.entries(found).map(([k, v]) => [key(k), v]));
  let n = 0;
  for (const r of e.models) {
    const f = byKey.get(key(r.id));
    if (!f) continue;
    if (r.priceSource === 'manual' || r.priceSource === 'provider') {
      if (r.cacheReadPrice === undefined && num(f.cacheReadPrice) != null) { r.cacheReadPrice = f.cacheReadPrice; n++; }
      continue;
    }
    Object.assign(r, { inPrice: f.in, outPrice: f.out, ...(f.cacheReadPrice !== undefined ? { cacheReadPrice: f.cacheReadPrice } : {}), free: !!f.free && !(f.in > 0 || f.out > 0), priceSource: 'pricing-page', source, at });
    n++;
  }
  if (n) saveStore();
  return n;
}

async function lookupPrices(id, { signal, log = () => {}, profile } = {}) {
  require('./settings-store').requireAI();
  const p = preset(id), e = endpoints(id);
  const want = ((store()[id] || {}).models || []).filter(r => r.priceSource === 'est' || (r.priceSource === 'provider' && r.cacheReadPrice === undefined)).map(r => r.id);
  if (!want.length) return { ok: true, updated: 0, message: 'every model already has a price' };
  if (!e.pricing) return { ok: false, error: 'not-found', message: `no pricing page known for ${p.label}` };
  if (ctx && ctx.isTest && !(resolve(e.pricing) || {}).loopback) return { ok: false, error: 'not-found', message: 'test mode: no real pricing pages' };
  let g;
  try {
    const P = profile || require('./profiles').fallback(), m = require('./tabs').of(P); // the ghost opens in that profile's window
    g = require('./ghost').open({ owner: `price lookup · ${p.label}`, ownerKind: 'agent', space: m ? m.currentSpace() : undefined, isolated: true, taskCount: 0, profile: P });
  } catch (err) { return { ok: false, error: 'internal', message: `no ghost tab for the price lookup: ${err.message}` }; }
  try {
    const r = await require('./pricing-lookup').lookup({ preset: { ...p, pricingUrl: e.pricing, pricingAlt: e.pricingAlt }, ghost: g, models: want, log, signal, profile });
    if (!r.ok) return r;
    return { ok: true, updated: applyLookup(id, r.models, r.source, r.at), source: r.source, at: r.at };
  } finally { try { g.close(); } catch {} }
}

/**
 * Refresh one preset: probe (OpenCode) or fetch its /models; with lookup, then read the pricing page for models still
 * priced "est." (refresh button only, never on key add).
 */
async function refresh(id, { signal, lookup = false, inline = false, profile } = {}) {
  require('./settings-store').requireAI();
  if (profile?.incognito) return { ok: false, error: 'forbidden', message: 'Refresh models in a regular window' };
  const p = preset(id);
  if (!p) return { ok: false, error: 'bad-input', message: 'unknown provider' };
  const r = p.probe && !overrides.has(id) ? await probeBaseUrl({ id, signal, inline, profile }) : await fetchModels({ id, signal, inline, profile });
  if (!r.ok) return r;
  const looked = lookup ? await lookupPrices(id, { signal, profile }) : null;
  const e = store()[id];
  const models = modelsFor(id, 'paid', profile);
  return { ok: true, provider: id, baseUrl: effectiveBase(id), at: e.at, source: e.source, models,
    ...(inline ? { mode: mode(profile) } : {}), summary: require('./ai-settings').summary(models), ...(looked ? { lookup: looked } : {}) };
}

// ---- Free / Paid ----
/** P's mode, 'free' | 'paid' (its settings key 'ai.mode', 17.9). */
function mode(P) {
  let v;
  try { const ss = settingsOf(P); v = ss.get('ai.mode'); if (v === undefined) v = (ss.get('ai') || {}).mode; } catch {}
  if (v === undefined) v = memMode;
  return v === 'paid' ? 'paid' : 'free';
}
/** setMode(P, m), or setMode(m) for the fallback profile (deprecated, pass 4.5). @returns {'free'|'paid'} */
function setMode(a, b) {
  const [P, m] = b === undefined && typeof a === 'string' ? [null, a] : [a, b];
  if (m !== 'free' && m !== 'paid') throw fail('bad-input', 'mode is free or paid');
  let r;
  try { r = settingsOf(P).set('ai.mode', m); } catch {}
  if (!r || !r.ok) memMode = m;
  return mode(P);
}
/** Free-mode fallback for P: the first free-tier preset with a key and a free model, never Ollama. @returns {{id, model}|null} */
function freePick(P) {
  for (const id of FREE_ORDER) {
    const e = endpoints(id);
    if (!e || !(keyFor(e.slot, P) || e.loopback)) continue;
    const m = modelsFor(id, 'free', P)[0];
    if (m) return { id, model: m.id };
  }
  return null;
}

// ---- key expiry and rejected keys ----
const warned = new Set();
/** Days before a key's expiry to warn: settings 'keys.warnDays' (SETTINGS), else key-meta.json's own copy. */
function warnDays() {
  try { const v = require('./settings-store').get('keys'); if (v && Number.isInteger(v.warnDays)) return v.warnDays; } catch {}
  return require('./keys').warnDays();
}
function setWarnDays(n) {
  let r;
  try { const ss = require('./settings-store'); r = ss.set('keys', { ...(ss.get('keys') || {}), warnDays: n }); } catch {}
  if (r && !r.ok && r.message !== 'unknown setting') throw fail('bad-input', r.message);
  if (!r || !r.ok) require('./keys').warnDays(n);
}
const hostOfSlot = slot => { if (slot === 'anthropic') return 'api.anthropic.com'; try { return new URL(slot.split('@')[1]).host; } catch { return slot; } };
/** fn(pctx, P) for every profile with an open window (key cards and events reach every open window, 17.9). */
function everyWindow(fn) {
  if (!ctx) return;
  const pr = require('./profiles'), open = typeof ctx.forProfile === 'function' ? pr.list().filter(P => pr.windowOf(P)) : [];
  if (!open.length) { try { fn(ctx, null); } catch {} return; }
  for (const P of open) { try { fn(ctx.forProfile(P), P); } catch {} }
}
/** Warn (bar card + notification + key:expiring) for each key within its warn window, in every open window that uses
 * it; once per key per day (the notification once per key). */
function scanExpiry(now = Date.now()) {
  if (!require('./settings-store').aiOn()) return [];
  if (!ctx) return [];
  const keys = require('./keys');
  const out = [];
  everyWindow((c, P) => {
    for (const k of keys.expiringSoon(warnDays(), now, P || undefined)) {
      const day = `${k.slot}|${k.expires}|${new Date(now).toDateString()}`, tag = `${P ? P.id : ''}|${day}`;
      if (warned.has(tag)) continue;
      warned.add(tag);
      const host = hostOfSlot(k.slot);
      const when = k.days < 0 ? `expired on ${k.expires}` : k.days === 0 ? 'expires today' : `expires in ${k.days} day${k.days === 1 ? '' : 's'} (${k.expires})`;
      const ev = { slot: k.slot, expires: k.expires, host, days: k.days };
      if (!warned.has('note|' + day)) { warned.add('note|' + day); ctx.notify({ title: 'Epoch · API key', body: `Your ${host} key ${when}` }); }
      c.send('key:expiring', ev);
      if (c.sendTo) c.sendTo('settings', 'key:expiring', ev);
      Promise.resolve(c.prompt({ kind: 'key', origin: host, text: `API key ${when} · replace it in settings`,
        choices: [{ id: 'settings', label: 'open settings' }, { id: 'dismiss', label: 'dismiss' }], safe: 'dismiss' }))
        .then(choice => { const m = P && require('./tabs').of(P); if (choice === 'settings' && m) m.openSettings(); }).catch(() => {});
      if (!out.some(x => x.slot === ev.slot && x.expires === ev.expires)) out.push(ev);
    }
  });
  return out;
}
/**
 * Does an HTTP answer say the KEY is bad? Any 401; a 403 only when its text is about the key (invalid, expired, revoked,
 * unauthorized), never one about a model, plan, region or quota ("model x is not included in your plan").
 */
function isKeyRejection(status, message) {
  const m = String(message || '');
  if (status === 401) return true;
  return status === 403 && /\b(api.?key|key|token|credential|auth\w*|expired|invalid|revoked|unauthori[sz]ed)\b/i.test(m)
    && !/\b(model|plan|region|country|quota|tier|subscription|not included|not available)\b/i.test(m);
}
// Providers can echo arbitrary input, including a prompt or a private address. Details
// inform local compatibility checks only. Show Epoch's own text and the HTTP status.
function providerProblem(status, detail = '', catalog = false) {
  const code = Number.isInteger(status) && status >= 400 && status <= 599 ? ' (' + status + ')' : '';
  let message;
  if (isKeyRejection(status, detail)) message = 'The provider rejected the key. Check it in Settings › AI';
  else if (status === 402) message = 'Check the plan or remaining credit with your provider';
  else if (status === 403) message = catalog ? 'The provider did not allow access to its model list' : 'This request was denied. Check model access or choose another model';
  else if (status === 404) message = catalog ? 'No model list was found. Check the provider address' : 'The model or its address was not found. Check Settings › AI';
  else if (status === 408 || status === 504) message = 'The provider timed out. Try again shortly';
  else if (status === 429) message = 'The provider is limiting requests. Try again shortly';
  else if (status >= 500) message = 'The provider is temporarily unavailable. Try again shortly';
  else if (catalog) message = 'Could not load models. Check the provider settings';
  else if (status === 413 || /\b(context[_ ]length|context window|too many tokens|prompt is too long)/i.test(detail))
    message = 'The request is too long. Send less context or start a new chat';
  else if (!code) message = 'The provider stopped the reply. Try again';
  else message = 'The provider could not use this request. Try a different model';
  return message + code;
}
/** A call with this key worked: a rejected mark goes, and a later rejection notifies again. */
function keyAccepted(slot, P) {
  if (!slot) return;
  let had = false;
  try { had = require('./keys').clearRejected(slot, P || undefined); } catch {}
  warned.delete('rejected|' + slot);
  if (had) everyWindow(c => { if (c.sendTo) c.sendTo('settings', 'key:rejected', { slot, host: hostOfSlot(slot), cleared: true }); });
}
/** A provider rejected a key (isKeyRejection): flag it at once (settings shows it), key:rejected, one notification per slot. */
function keyRejected(slot, host, message, P, inline = false) {
  if (!slot) return;
  const msg = /expired/i.test(message || '') ? 'Key expired' : 'Key rejected';
  try { require('./keys').flagRejected(slot, msg, P || undefined); } catch {}
  if (!ctx || inline) return;
  const ev = { slot, host: host || hostOfSlot(slot), message: msg };
  everyWindow(c => { c.send('key:rejected', ev); if (c.sendTo) c.sendTo('settings', 'key:rejected', ev); });
  if (!warned.has('rejected|' + slot)) { warned.add('rejected|' + slot); ctx.notify({ title: 'Epoch · API key', body: `${ev.host} rejected your key. Check Settings › AI.` }); }
}

// ---- IPC ----
function publicPresets(m = mode(), P, all = false) {
  const keys = require('./keys');
  return PRESETS.map(p => {
    const e = endpoints(p.id), c = store()[p.id] || {};
    const models = modelsFor(p.id, all ? 'paid' : m, P);
    return {
      id: p.id, label: p.label, kind: p.kind, free: p.free, presetNeedsKey: p.needsKey, needsKey: p.needsKey && !e.loopback, baseUrl: effectiveBase(p.id),
      keysUrl: p.keysUrl || p.docsUrl || p.pricingUrl || '', pricingUrl: e.pricing || '', docsUrl: p.docsUrl || '', keySet: !!keyFor(e.slot, P), ...keys.info(e.slot, P),
      offered: m === 'paid' || models.some(r => r.freeEligible), recommended: require('./ai-settings').recommended(p.id, P), at: c.at || 0, source: c.source || '', models
    };
  });
}
/** The preset P's AI settings point at now ('' for a custom endpoint). */
function currentPresetId(P) {
  let ai = {};
  try { ai = settingsOf(P).get('ai') || {}; } catch {}
  const pr = preset(ai.provider);
  if (ai.provider === 'anthropic' || (pr && pr.kind === 'anthropic')) return 'anthropic';
  const e = resolve(ai.baseUrl || (pr && pr.baseUrl));
  return (e && e.id) || '';
}

/** ai:providers, ai:refresh-models, ai:mode, ai:set-price, ai:key-expiry (shell and settings), on the sender's profile. */
function register(c) {
  require('./ai-settings').register(c);
  ctx = c; dir = c.root || c.userData; mem = null; // models.json is shared: the userData root (17.9)
  const providerArg = (v, P) => { const id = typeof v === 'string' && v ? v.trim().toLowerCase() : currentPresetId(P); if (!preset(id)) throw fail('bad-input', 'unknown provider'); return id; };
  c.handle('ai:providers', ({ all, only }, { profile, from } = {}) => {
    if (only !== undefined) {
      if (only !== 'agent' || from !== 'settings' || all !== undefined) return { ok: false, error: 'bad-input' };
      return { ok: true, agent: require('./agent').agentDefault(profile) };
    }
    if (all !== undefined && (typeof all !== 'boolean' || from !== 'settings')) return { ok: false, error: 'bad-input' };
    const m = mode(profile);
    let ai = {};
    try { ai = settingsOf(profile).get('ai') || {}; } catch {}
    const current = { preset: currentPresetId(profile), model: String(ai.model || '') };
    if (all === true) current.agent = require('./agent').agentDefault(profile);
    return { ok: true, symbols: require('./data/ai-settings-symbols.json'), mode: m, current,
      free: [...FREE_IDS], paid: [...PAID_IDS], presets: publicPresets(m, profile, all === true) };
  }, 'both');
  c.handle('ai:refresh-models', ({ provider, lookup, welcome }, { profile, W, sender, from } = {}) => {
    if (welcome !== undefined && typeof welcome !== 'boolean') return { ok: false, error: 'bad-input' };
    if (welcome === true && (from !== 'shell' || sender !== W?.shellView?.webContents || !W?.welcomeModal)) return { ok: false, error: 'forbidden' };
    if (lookup !== undefined && typeof lookup !== 'boolean') return { ok: false, error: 'bad-input' };
    const done = refresh(providerArg(provider, profile), { lookup: welcome === true ? false : lookup !== false, inline: welcome === true, profile });
    // a Settings page open behind Welcome heard about the key, not about the models that came after it
    return welcome === true ? done.then(r => { if (r.ok) everyWindow(x => x.sendTo('settings', 'keys:update', {})); return r; }) : done;
  }, 'both');
  // the bar reads the mode; only Settings › AI switches it
  c.handle('ai:mode', ({ mode: m }, { profile, from } = {}) => (m === undefined ? { ok: true, mode: mode(profile) }
    : from !== 'settings' ? { ok: false, error: 'forbidden', message: 'Free or Paid is set in Settings › AI' } : { ok: true, mode: setMode(profile, m) }), 'both');
  c.handle('ai:set-price', (p, { profile } = {}) => ({ ok: true, price: setPrice({ ...p, provider: providerArg(p.provider, profile) }) }), 'both');
  c.handle('ai:key-expiry', ({ provider, expires, warnDays: days }, { profile } = {}) => {
    const keys = require('./keys');
    const slot = slotOf(providerArg(provider, profile));
    if (expires !== undefined) keys.setExpiry(slot, expires === '' ? null : expires, profile);
    if (days !== undefined) setWarnDays(days);
    scanExpiry();
    return { ok: true, expires: keys.expiry(slot, profile), warnDays: warnDays() };
  }, 'both');
  // A key added for a preset: fetch its live model list (OpenCode: probe its endpoints first). Tests only reach fakes.
  require('./keys').onChange((slot, isSet, P, inline) => {
    if (inline) return; // welcome owns its one inline model list check
    if (!isSet) { everyWindow(x => x.sendTo('chat', 'chat:update', { kind: 'models' })); return; } // a cleared key: the chat picker drops it
    for (const p of PRESETS) {
      const e = endpoints(p.id);
      if (e && e.slot === slot && (!c.isTest || e.loopback)) refresh(p.id, { profile: P || undefined }).catch(() => {});
    }
  });
  const t1 = setTimeout(() => scanExpiry(), 3000), t2 = setInterval(() => scanExpiry(), DAY); // local dates only, no network
  t1.unref?.(); t2.unref?.();
}

/**
 * ARCHITECTURE.md 17.6.7: does this model take pictures? Hand-back screenshots are
 * attached only when it does. Conservative: known vision families only; anything unknown is false. Pure.
 * @param {{preset?:string, model?:string}} sel
 */
function acceptsImages({ model } = {}) {
  const m = String(model || '').toLowerCase().replace(/^[\w.-]+\//, ''); // openrouter-style "vendor/model"
  if(/^(?:o[13]-mini(?:[-:]|$)|gpt-4o(?:-mini)?-(?:tts|transcribe|audio-preview)(?:[-:]|$))/.test(m)||/^gpt-4(?:-32k|-turbo-preview|-1106-preview|-0125-preview)?(?:$|:)/.test(m))return false;
  return /^claude-/.test(m) || /^(gpt-4o|gpt-4\.1|gpt-[5-9]|o3|o4)/.test(m) || /^gemini-/.test(m);
}

module.exports = { referencePrice, acceptsImages, PRESETS, FREE_IDS, PAID_IDS, FREE_ORDER, RECOMMENDED, preset, routeFor, resolve, endpoints, effectiveBase, slotOf,
  cache, fetchModels, probeBaseUrl, refresh, modelsFor, priceOf, costOf, isFree, isFreeId, checkPrice, setPrice, applyLookup, mode, setMode, freePick,
  reportedCost, worth, isOpenCode, sessionUuid, sessionHeaders, cheapPick,
  currentPresetId, scanExpiry, isKeyRejection, providerProblem, keyRejected, keyAccepted, register, _setBase };

// node providers.js : presets, routing, endpoints + slots, model lists (cache, provenance, merge), probing, prices,
// free mode, expiry events. Fake fetch and a temp dir; no network, no Electron.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-prov-'));
  const realFetch = globalThis.fetch;
  (async () => {
    try {
      const agent = require('./agent');
      const vault = { 'openai-compatible@https://openrouter.ai': 'sk-or-v1-test-' + 'r'.repeat(30), 'openai-compatible@https://opencode.ai': 'oc-test-key-0123456789abcdef',
        'openai-compatible@https://api.groq.com': 'gsk_test_' + 'g'.repeat(30), 'openai-compatible@https://api.commandcode.ai': 'cc-test-key-0123456789abcdef' };
      agent.setKeySource(slot => vault[slot] || null);
      const handlers = {}, events = [], cards = [], notifications = [];
      register({ userData: tmp, isTest: true, handle: (ch, fn, from) => { handlers[ch] = { fn, from }; }, send: (ch, d) => events.push([ch, d]),
        sendTo: () => {}, notify: ev => notifications.push(ev), prompt: async req => { cards.push(req); return 'dismiss'; } });

      // presets, routing per family
      assert.ok(preset('anthropic') && preset('opencode').probe.length === 4 && preset('nope') === null && !preset('github-models'));
      assert.ok(FREE_IDS.includes('groq') && FREE_IDS.includes('ollama') && PAID_IDS.includes('anthropic') && !FREE_ORDER.includes('ollama'));
      assert.ok(PAID_IDS.includes('mistral') && !FREE_IDS.includes('mistral') && !FREE_ORDER.includes('mistral'), 'Mistral (Vibe keys) is paid: never Free mode, never $0 (§321)');
      assert.equal(routeFor('claude-sonnet-5-5', 'commandcode'), 'anthropic');
      assert.equal(routeFor('anthropic/claude-haiku-5-5', 'commandcode'), 'anthropic');
      assert.equal(routeFor('deepseek/deepseek-v4-flash', 'commandcode'), 'openai-compatible');
      assert.equal(routeFor('gpt-5-mini', 'commandcode'), 'openai-compatible');
      assert.equal(routeFor('claude-haiku-4-5', 'opencode'), 'anthropic');
      assert.equal(routeFor('x', 'anthropic'), 'anthropic');
      assert.equal(routeFor('claude-x', 'groq'), 'openai-compatible', 'only mixed presets route by family');
      for(const model of ['o3-mini','o3-mini-2025-01-31','openai/o3-mini','o1-mini','o1-mini-2024-09-12','gpt-4o-mini-tts','gpt-4o-mini-transcribe','gpt-4o-mini-audio-preview','gpt-4o-audio-preview','gpt-4','gpt-4-0125-preview','unknown-mini'])assert.equal(acceptsImages({model}),false,model);
      for(const model of ['o3','o3-2025-04-16','o4-mini','gpt-4o-mini','gpt-4.1-mini','gpt-5-mini','gpt-6.3-astra','claude-haiku-5-5','gemini-2.5-flash'])assert.equal(acceptsImages({model}),true,model);
      // endpoints + key slots
      assert.equal(endpoints('anthropic').messages, 'https://api.anthropic.com/v1/messages');
      assert.equal(slotOf('anthropic'), 'anthropic');
      assert.equal(endpoints('commandcode').messages, 'https://api.commandcode.ai/provider/v1/messages');
      assert.equal(endpoints('commandcode').chat, 'https://api.commandcode.ai/provider/v1/chat/completions');
      assert.equal(slotOf('commandcode'), 'openai-compatible@https://api.commandcode.ai');
      assert.equal(endpoints('opencode').models, 'https://opencode.ai/inference/go/v1/models');
      assert.equal(resolve('https://opencode.ai/zen/v1').messages, 'https://opencode.ai/zen/v1/messages');
      assert.equal(resolve('https://opencode.ai/zen/v1').id, 'opencode');
      assert.equal(resolve('https://evil.test/v1').id, null);
      assert.equal(resolve('http://evil.test/v1'), null);
      assert.equal(resolve('https://u:p@openrouter.ai/api/v1'), null);
      assert.equal(resolve('http://127.0.0.1:11434/v1').id, 'ollama');
      assert.ok(resolve('http://127.0.0.1:11434/v1').loopback);
      assert.throws(() => _setBase('groq', { baseUrl: 'https://evil.test/v1' }));

      // fetchModels: provider prices + :free flags (OpenRouter shape), write-through cache, provenance
      const calls = [];
      let answer = () => ({ status: 200, body: { data: [] } });
      globalThis.fetch = async (url, init) => {
        calls.push({ url, headers: init.headers, redirect: init.redirect });
        const a = answer(url);
        return new Response(JSON.stringify(a.body), { status: a.status });
      };
      answer = () => ({ status: 200, body: { data: [
        { id: 'meta/llama-4:free', pricing: { prompt: '0', completion: '0' } },
        { id: 'anthropic/claude-sonnet-5-5', pricing: { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000002' } },
        { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } },
        { id: 'bad id with spaces' }, { id: 'meta/llama-4:free' }
      ] } });
      const fr = await fetchModels({ id: 'openrouter' });
      assert.ok(fr.ok);
      assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/models');
      assert.equal(calls[0].redirect, 'error');
      assert.equal(calls[0].headers.authorization, 'Bearer ' + vault['openai-compatible@https://openrouter.ai']);
      const byId = Object.fromEntries(fr.models.map(m => [m.id, m]));
      assert.deepEqual(Object.keys(byId).sort(), ['anthropic/claude-sonnet-5-5', 'meta/llama-4:free', 'openrouter/auto']);
      assert.deepEqual(byId['meta/llama-4:free'], { id: 'meta/llama-4:free', free: true, inPrice: 0, outPrice: 0, priceSource: 'provider' });
      assert.deepEqual(byId['anthropic/claude-sonnet-5-5'], { id: 'anthropic/claude-sonnet-5-5', free: false, inPrice: 2, outPrice: 10, cacheReadPrice: 0.2, priceSource: 'provider' });
      assert.equal(byId['openrouter/auto'].priceSource, 'est', 'a nonsense price falls back to est');
      const disk = JSON.parse(fs.readFileSync(path.join(tmp, CACHE_FILE), 'utf8'));
      assert.ok(disk.openrouter.at > 0 && disk.openrouter.source === 'https://openrouter.ai/api/v1/models');
      assert.equal(fs.statSync(path.join(tmp, CACHE_FILE)).mode & 0o777, 0o600);
      assert.ok(!JSON.stringify(disk).includes('sk-'), 'no key in the cache');
      // Free mode lists only free models (and only free presets' models are all free)
      setMode('free');
      assert.deepEqual(modelsFor('openrouter').map(m => m.id), ['meta/llama-4:free']);
      setMode('paid');
      assert.equal(modelsFor('openrouter').length, 3);
      // manual override survives a refresh; pricing-page rows fill est ones
      setPrice({ provider: 'openrouter', model: 'openrouter/auto', inPrice: 1, outPrice: 2 });
      assert.equal(applyLookup('openrouter', { 'Auto': { in: 9, out: 9, free: false } }, 'https://openrouter.ai/models', 1), 0, 'manual wins over a lookup');
      await fetchModels({ id: 'openrouter' });
      assert.deepEqual([priceOf('openrouter', 'openrouter/auto').inPrice, priceOf('openrouter', 'openrouter/auto').priceSource], [1, 'manual']);
      setPrice({ provider: 'openrouter', model: 'openrouter/auto', clear: true });
      assert.equal(applyLookup('openrouter', { 'openrouter/AUTO': { in: 0.5, out: 1.5, free: false } }, 'https://openrouter.ai/models', 7), 1);
      const looked = priceOf('openrouter', 'openrouter/auto');
      assert.deepEqual([looked.inPrice, looked.outPrice, looked.priceSource, looked.source, looked.at], [0.5, 1.5, 'pricing-page', 'https://openrouter.ai/models', 7]);
      await fetchModels({ id: 'openrouter' });
      assert.equal(priceOf('openrouter', 'openrouter/auto').priceSource, 'pricing-page', 'a refresh keeps a looked-up price');
      assert.throws(() => setPrice({ provider: 'openrouter', model: 'x', inPrice: 5000 }), e => e.code === 'bad-input');
      // cost math at each model's own prices; Free mode and free models cost $0
      assert.equal(costOf({ provider: 'openrouter', model: 'anthropic/claude-sonnet-5-5', inTokens: 1e6, outTokens: 1e5, mode: 'paid' }), 3);
      assert.equal(costOf({ provider: 'openrouter', model: 'anthropic/claude-sonnet-5-5', inTokens: 1e6, cacheReadTokens: 1e6, mode: 'paid' }), 0.2, 'provider cached rate, OpenAI-style inclusive input');
      assert.equal(cleanRow(byId['anthropic/claude-sonnet-5-5']).cacheReadPrice, 0.2, 'discount survives disk validation');
      assert.equal(costOf({ provider: 'anthropic', model: 'claude-haiku-5-5', inTokens: 1e5, outTokens: 1e5, mode: 'paid' }), 0.06, 'est table');
      assert.equal(costOf({ provider: 'anthropic', model: 'claude-haiku-5-5', inTokens: 2e5, outTokens: 1e5, mode: 'paid' }), 0.35, 'Haiku 5.5 past 100,000 prompt tokens');
      assert.deepEqual([cleanRow({ id: 'gpt-6.3-astra', inPrice: 3, outPrice: 15, priceSource: 'est' }), cleanRow({ id: 'gpt-6.3-astra', inPrice: 3, outPrice: 15, priceSource: 'manual' })].map(r => r.inPrice), [8, 3], 'a saved estimate follows the table; the owner\'s price does not');
      for (const id of ['anthropic', 'openai', 'gemini', 'deepseek', 'commandcode']) for (const m of RECOMMENDED[id]) assert.ok(EST.some(([re]) => re.test(m)), `${m} has a price of its own`);
      assert.ok(referencePrice('anthropic', 'claude-sonnet-5-5') && !referencePrice('openrouter', 'anthropic/claude-sonnet-5-5') && !referencePrice('anthropic', 'mystery-model'), 'only Anthropic\'s own models on its API have reference prices');
      assert.equal(costOf({ provider: 'openrouter', model: 'meta/llama-4:free', inTokens: 1e6, outTokens: 1e6, mode: 'paid' }), 0);
      assert.equal(costOf({ provider: 'anthropic', model: 'claude-sonnet-5-5', inTokens: 1e6, outTokens: 1e6, mode: 'free' }), 0);
      assert.equal(costOf({ provider: '', model: 'llama3.2', inTokens: 1e6, local: true, mode: 'paid' }), 0);
      assert.equal(costOf({ provider: 'anthropic', model: 'mystery-model', inTokens: 1e6, mode: 'paid' }), EST_DEFAULT[0]);
      // cache read back from disk (new process view)
      mem = null;
      assert.equal(cache().openrouter.models.length, 3);

      // probing OpenCode: the first candidate that answers is kept
      calls.length = 0;
      answer = url => (url.startsWith('https://opencode.ai/inference/v1/') ? { status: 200, body: { data: [{ id: 'claude-haiku-4-5' }, { id: 'big-pickle', free: true }] } } : { status: 404, body: { error: 'nope' } });
      const pr = await probeBaseUrl({ id: 'opencode' });
      assert.ok(pr.ok, JSON.stringify(pr));
      assert.equal(pr.baseUrl, 'https://opencode.ai/inference/openai/v1');
      assert.deepEqual(calls.map(c => c.url), ['https://opencode.ai/inference/go/v1/models', 'https://opencode.ai/inference/v1/models']);
      assert.equal(effectiveBase('opencode'), 'https://opencode.ai/inference/openai/v1');
      assert.equal(endpoints('opencode').messages, 'https://opencode.ai/inference/anthropic/v1/messages');
      assert.equal(slotOf('opencode'), 'openai-compatible@https://opencode.ai');
      assert.ok(isFree('opencode', 'big-pickle') && !isFree('opencode', 'claude-haiku-4-5'));
      // a probe candidate answering 401 says nothing about the key; a 403 about a model or plan is not about the key either
      const ocSlot = 'openai-compatible@https://opencode.ai', ccSlot = 'openai-compatible@https://api.commandcode.ai';
      answer = url => (url.startsWith('https://opencode.ai/inference/go/') ? { status: 401, body: { error: { message: 'This key is for OpenCode Zen, not Go' } } }
        : url.startsWith('https://opencode.ai/inference/v1/') ? { status: 200, body: { data: [{ id: 'claude-haiku-4-5' }, { id: 'big-pickle', free: true }] } } : { status: 404, body: {} });
      assert.ok((await probeBaseUrl({ id: 'opencode' })).ok);
      assert.equal(require('./keys').info(ocSlot).rejected, null, 'a probe miss never flags the key');
      answer = () => ({ status: 403, body: { error: { message: 'Model gpt-5 is not included in your plan' } } });
      assert.equal((await fetchModels({ id: 'commandcode' })).ok, false);
      assert.equal(require('./keys').info(ccSlot).rejected, null, 'a plan/model 403 is not a rejected key');
      assert.ok(isKeyRejection(401, '') && isKeyRejection(403, 'Invalid API key provided') && isKeyRejection(403, 'token expired'));
      assert.ok(!isKeyRejection(403, 'Model gpt-5 is not included in your plan') && !isKeyRejection(403, 'not available in your region') && !isKeyRejection(429, 'key'));
      answer = () => ({ status: 404, body: {} });
      assert.equal((await probeBaseUrl({ id: 'opencode' })).ok, false);
      assert.equal(effectiveBase('opencode'), 'https://opencode.ai/inference/openai/v1', 'a failed probe keeps the last good base');

      // a rejected key: flagged, key:rejected, never the key in the message
      const echoed = 'opaque-error-body';
      assert.match(providerProblem(400, echoed + ' context_length_exceeded'), /request is too long.*400/);
      for (const status of [0,400,401,402,403,404,408,413,429,500,504]) {
        assert.ok(!providerProblem(status, echoed).includes(echoed));
      }
      answer = () => ({ status: 404, body: { error: { message: echoed } } });
      const missing = await fetchModels({ id:'groq' });
      assert.match(missing.message, /provider address.*404/);
      assert.ok(!missing.message.includes(echoed));
      answer = () => ({ status: 401, body: { error: { message: 'API key expired ' + echoed + ': ' + vault['openai-compatible@https://api.groq.com'] } } });
      const rj = await fetchModels({ id: 'groq' });
      assert.equal(rj.error, 'expired');
      const ev = events.find(([ch]) => ch === 'key:rejected');
      assert.ok(ev && ev[1].slot === 'openai-compatible@https://api.groq.com' && ev[1].host === 'api.groq.com');
      assert.ok(!JSON.stringify(events).includes('gggggggg') && !rj.message.includes('gggggggg'), 'no key in events or messages');
      assert.ok(require('./keys').info('openai-compatible@https://api.groq.com').rejected);
      assert.ok(!JSON.stringify([events,notifications,rj,require('./keys').info(ev[1].slot).rejected]).includes(echoed),
        'no provider echo in status, persisted rejection, events or notifications');
      keyAccepted('openai-compatible@https://api.groq.com');
      const beforeInline = [events.length, notifications.length];
      assert.equal((await fetchModels({ id: 'groq', inline: true })).error, 'expired');
      assert.deepEqual([events.length, notifications.length], beforeInline, 'welcome rejection only returns its inline error');
      assert.equal((await fetchModels({ id: 'gemini' })).error, 'no-key', 'no key: no request');
      answer = () => ({ status: 429, body: {} });
      assert.equal((await fetchModels({ id: 'openrouter' })).error, 'quota');

      // Free-mode fallback pick: the first free-tier preset with a key, never ollama
      answer = () => ({ status: 200, body: { data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'qwen-3' }] } });
      await fetchModels({ id: 'groq' });
      assert.deepEqual(freePick(), { id: 'groq', model: 'llama-3.3-70b-versatile' }, 'recommended model pinned first');
      assert.equal(require('./keys').info('openai-compatible@https://api.groq.com').rejected, null, 'a later success clears the rejected mark');

      // IPC: ai:providers never carries a key; ai:mode; ai:key-expiry fires key:expiring + a card
      const P = handlers['ai:providers'].fn({});
      assert.equal(handlers['ai:providers'].from, 'both');
      assert.ok(P.ok && P.presets.length === PRESETS.length);
      assert.ok(!JSON.stringify(P).includes('sk-or') && !JSON.stringify(P).includes('oc-test'), 'no key in ai:providers');
      assert.equal(P.presets.find(p => p.id === 'groq').keySet, true);
      assert.equal(P.presets.find(p => p.id === 'ollama').needsKey, false);
      assert.equal(handlers['ai:mode'].fn({ mode: 'free' }, { from: 'settings' }).mode, 'free');
      assert.deepEqual([handlers['ai:mode'].fn({ mode: 'paid' }, { from: 'shell' }).error, handlers['ai:mode'].fn({}, { from: 'shell' }).mode, mode()], ['forbidden', 'free', 'free'], 'the bar reads the mode, only Settings switches it');
      assert.ok(handlers['ai:providers'].fn({}).presets.find(p => p.id === 'anthropic').offered === false, 'free mode: anthropic offers nothing');
      await assert.rejects(async () => handlers['ai:mode'].fn({ mode: 'cheap' }, { from: 'settings' }), e => e.code === 'bad-input');
      const soon = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);
      const kx = handlers['ai:key-expiry'].fn({ provider: 'opencode', expires: soon });
      assert.equal(kx.expires, soon);
      const exp = events.find(([ch]) => ch === 'key:expiring');
      assert.ok(exp && exp[1].slot === 'openai-compatible@https://opencode.ai' && exp[1].host === 'opencode.ai');
      assert.equal(cards.at(-1).kind, 'key');
      assert.equal(scanExpiry().length, 0, 'warned once per day');
      handlers['ai:key-expiry'].fn({ provider: 'opencode', expires: '' });
      assert.equal(require('./keys').expiry('openai-compatible@https://opencode.ai'), null);
      // refresh with lookup: live list, then the pricing page read in a ghost tab fills the est. rows (refresh only)
      _setBase('deepseek', { baseUrl: 'http://127.0.0.1:9/v1', pricingUrl: 'http://127.0.0.1:9/pricing' });
      vault['openai-compatible@http://127.0.0.1:9'] = 'ds-test-key-0123456789';
      answer = () => ({ status: 200, body: { data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] } });
      const ghostMod = require('./ghost'), realOpen = ghostMod.open, ghostCalls = [];
      ghostMod.open = o => { ghostCalls.push(o); return { closed: false, report() {}, close() { this.closed = true; ghostCalls.push('closed'); },
        navigate: async u => ({ ok: true, url: u }), exec: async () => ({ url: 'http://127.0.0.1:9/pricing', title: 'P', text: 'deepseek-chat $0.28 in / $0.42 out per 1M' }) }; };
      agent.setProvider({ name: 'fake', available: () => true, complete: async () => ({ stop_reason: 'end_turn',
        content: [{ type: 'text', text: '{"unit":"per_1m","models":[{"id":"deepseek-chat","in":0.28,"out":0.42}]}' }], usage: { inTokens: 500, outTokens: 50 } }) });
      const rf = await handlers['ai:refresh-models'].fn({ provider: 'deepseek' });
      ghostMod.open = realOpen; agent.setProvider(null);
      assert.ok(rf.ok && rf.lookup && rf.lookup.ok, JSON.stringify(rf));
      assert.equal(rf.lookup.updated, 1);
      assert.equal(ghostCalls[0].ownerKind, 'agent'); assert.equal(ghostCalls[0].isolated, true); assert.equal(ghostCalls.at(-1), 'closed');
      const ds = priceOf('deepseek', 'deepseek-chat');
      assert.deepEqual([ds.inPrice, ds.outPrice, ds.priceSource, ds.source], [0.28, 0.42, 'pricing-page', 'http://127.0.0.1:9/pricing']);
      assert.equal(priceOf('deepseek', 'deepseek-reasoner').priceSource, 'est', 'not on the page: stays est.');
      assert.ok(require('./usage').totals({ by: 'feature', id: 'price-lookup' }).calls >= 1, "the lookup's own cost is counted");
      _setBase('deepseek', null);
      // OpenAI: only models /chat/completions accepts reach the picker
      _setBase('openai', { baseUrl: 'http://127.0.0.1:9/v1' });
      vault['openai-compatible@http://127.0.0.1:9'] = 'sk-test-key-0123456789';
      answer = () => ({ status: 200, body: { data: ['gpt-6.1-sol', 'gpt-6-luna', 'text-embedding-3-large', 'whisper-1', 'tts-1', 'dall-e-3',
        'gpt-image-1', 'omni-moderation-latest', 'gpt-realtime', 'gpt-4o-mini-transcribe', 'gpt-5-codex', 'o3-pro', 'gpt-5-pro-2025-10-06',
        'sora-2', 'davinci-002'].map(id => ({ id })) } });
      assert.deepEqual((await fetchModels({ id: 'openai' })).models.map(m => m.id).sort(), ['gpt-6-luna', 'gpt-6.1-sol']);
      _setBase('openai', null);
      // a "free" flag never zeroes a model with a real price: it is metered, in Free mode too, and not offered as free
      answer = () => ({ status: 200, body: { data: [{ id: 'premium-model', free: true, pricing: { prompt: '0.00001', completion: '0.00003' } },
        { id: 'cheap-free', pricing: { prompt: '0.000001', completion: '0.000002' } }, { id: 'meta/llama-4:free', pricing: { prompt: '0', completion: '0' } }] } });
      assert.ok((await fetchModels({ id: 'openrouter' })).ok);
      assert.deepEqual([priceOf('openrouter', 'premium-model').free, priceOf('openrouter', 'cheap-free').free], [false, false]);
      for (const m of ['paid', 'free']) assert.equal(costOf({ provider: 'openrouter', model: 'premium-model', inTokens: 1e6, outTokens: 1e6, mode: m }), 40, m);
      assert.deepEqual(modelsFor('openrouter', 'free').map(r => r.id), ['meta/llama-4:free']);
      assert.equal(cleanRow({ id: 'm', free: true, inPrice: 10, outPrice: 30, priceSource: 'provider' }).free, false, 'a tampered cache row is not free');
      assert.equal(cleanRow({ id: 'm', free: true, inPrice: 3, outPrice: 15, priceSource: 'manual' }).free, true, "the owner's own flag stands");
      // pass 4.6: free models are only ever "free" (never a price or an est. price), whatever list they came from
      for (const id of ['beam-free', 'reflection/beam:free', 'poolside/laguna-s-2.1-free', 'stealth/glyph-cluster:free', 'meta/x:free']) assert.ok(isFreeId(id), id);
      assert.ok(!isFreeId('freebie-pro') && !isFreeId('free-model-pro'));
      answer = () => ({ status: 200, body: { data: [{ id: 'reflection/beam:free' }, { id: 'poolside/laguna-s-2.1-free' }, { id: 'claude-haiku-5-5' }, { id: 'mystery-pro' }] } });
      assert.ok((await fetchModels({ id: 'commandcode' })).ok);
      const cc = Object.fromEntries(modelsFor('commandcode', 'paid').map(r => [r.id, r]));
      for (const id of ['reflection/beam:free', 'poolside/laguna-s-2.1-free']) assert.deepEqual([cc[id].free, cc[id].inPrice, cc[id].outPrice, cc[id].est], [true, 0, 0, false], id);
      assert.deepEqual([cc['mystery-pro'].free, cc['mystery-pro'].est, cc['mystery-pro'].inPrice > 0], [false, true, true], 'an unknown paid model keeps an est. price, marked est');
      assert.deepEqual([priceOf('opencode', 'beam-free').free, priceOf('opencode', 'beam-free').inPrice], [true, 0], 'free by its id before any list');
      assert.equal(costOf({ provider: 'commandcode', model: 'stealth/glyph-cluster:free', inTokens: 1e6, outTokens: 1e6, mode: 'paid' }), 0);
      // pass 4.6 review: a looked-up price above zero wins over a later list's "free" flag, before any restart
      applyLookup('commandcode', { 'mystery-pro': { free: false, in: 1, out: 2 } }, 'https://commandcode.ai/models', Date.now());
      answer = () => ({ status: 200, body: { data: [{ id: 'reflection/beam:free' }, { id: 'poolside/laguna-s-2.1-free' }, { id: 'claude-haiku-5-5' }, { id: 'mystery-pro', free: true, name: 'Mystery Pro (free tier available)' }] } });
      assert.ok((await fetchModels({ id: 'commandcode' })).ok);
      assert.deepEqual([priceOf('commandcode', 'mystery-pro').free, costOf({ provider: 'commandcode', model: 'mystery-pro', inTokens: 1e6, outTokens: 1e6, mode: 'paid' }), isFree('commandcode', 'mystery-pro')],
        [false, 3, false], 'still priced and metered, not offered in Free mode');
      store().commandcode.models.find(r => r.id === 'mystery-pro').free = true; // a contradictory row in memory
      assert.equal(priceOf('commandcode', 'mystery-pro').inPrice, 1, 'priceOf: a price above zero wins');
      // provider-reported cost: worth = its list cost; billed nothing under a plan = "plan"; reasoning is the caller's
      const oc = { prompt_tokens: 35, completion_tokens: 13, completion_tokens_details: { reasoning_tokens: 10 }, cost: 0,
        opencode: { billing_source: 'go', list_cost: 0.00001305, allowance: 0.00000979, tokens: {} } };
      assert.deepEqual(reportedCost(oc), { charged: 0, list: 0.00001305, allowance: 0.00000979, billing: 'go' });
      assert.deepEqual(reportedCost({ input_tokens: 5, output_tokens: 2 }), {}, 'Anthropic and Command Code report no cost');
      assert.deepEqual(reportedCost({ cost: -1, opencode: { list_cost: 'x', billing_source: '<b>' } }), {});
      const wp = worth({ provider: 'opencode', model: 'deepseek-flash', inTokens: 35, outTokens: 13, mode: 'paid', reported: reportedCost(oc) });
      assert.deepEqual(wp, { usd: 0.00001305, free: false, plan: true, charged: 0, list: 0.00001305, allowance: 0.00000979, billing: 'go' });
      const wt = worth({ provider: 'anthropic', model: 'claude-haiku-5-5', inTokens: 1e5, outTokens: 0, mode: 'paid' });
      assert.deepEqual(wt, { usd: 0.01, free: false, plan: false, est: true }, 'no report: the price table (Epoch\'s, so marked est)');
      // pass 4.6 review: only OpenCode's own report counts; never below what it charged; a reported 0 is not "free"
      const orTable = costOf({ provider: 'openrouter', model: 'openai/gpt-5', inTokens: 2e5, outTokens: 2e4, mode: 'paid' });
      for (const rp of [{ charged: 0, list: 0, billing: 'free' }, { charged: 0.0001 }]) assert.equal(worth({ provider: 'openrouter', model: 'openai/gpt-5', inTokens: 2e5, outTokens: 2e4, mode: 'paid', reported: rp }).usd, orTable, 'not OpenCode: its numbers are ignored');
      assert.equal(worth({ provider: 'custom', host: 'opencode.ai', model: 'x', inTokens: 1, mode: 'paid', reported: { charged: 0.02 } }).usd, 0.02, 'an opencode.ai endpoint counts');
      assert.equal(worth({ provider: 'opencode', model: 'x', inTokens: 1, mode: 'paid', reported: { charged: 5, list: 0.001 } }).usd, 5, 'never less than it charged');
      const z = worth({ provider: 'opencode', model: 'deepseek-flash', inTokens: 2e5, outTokens: 2e4, mode: 'paid', reported: { charged: 2, list: 0 } });
      assert.deepEqual([z.usd, z.free], [2, false]);
      const z0 = worth({ provider: 'opencode', model: 'deepseek-flash', inTokens: 2e5, outTokens: 2e4, mode: 'paid', reported: { charged: 0, list: 0, billing: 'go' } });
      assert.ok(z0.usd > 0 && z0.free === false && z0.plan === true, 'a reported 0 for a paid model: its table price, covered by the plan');
      assert.equal(worth({ provider: 'opencode', model: 'beam-free', inTokens: 1e5, outTokens: 1e5, mode: 'paid', reported: { charged: 0, list: 0, billing: 'go' } }).free, true);
      assert.equal(worth({ provider: 'anthropic', model: 'claude-haiku-5-5', inTokens: 0, outTokens: 0, mode: 'paid' }).free, false, 'a paid model is never "free" because it used nothing');
      // x-opencode-session: OpenCode only (its hosts, or the preset pointed at a fake), a stable UUID per conversation
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
      const h1 = sessionHeaders(resolve('https://opencode.ai/zen/v1'), 'chat-1')['x-opencode-session'];
      assert.ok(UUID.test(h1) && h1 === sessionUuid('chat-1') && h1 !== sessionUuid('chat-2'), 'stable per id, different per conversation');
      assert.equal(sessionHeaders(endpoints('opencode'), 'chat-1')['x-opencode-session'], h1);
      assert.ok(UUID.test(sessionHeaders({ host: 'api.opencode.ai' }, '')['x-opencode-session']), 'no id: still a header (a fresh one)');
      // §445 CommandCode-Session-Id: Command Code only, the same way
      for (const e of [endpoints('commandcode'), { preset: 'commandcode' }, resolve('https://api.commandcode.ai/provider/v1')]) assert.deepEqual(sessionHeaders(e, 'chat-1'), { 'CommandCode-Session-Id': h1 });
      for (const e of [endpoints('anthropic'), resolve('https://evil.test/v1'), resolve('https://opencode.ai.evil.test/v1'), resolve('https://commandcode.ai.evil.test/v1'), null]) assert.deepEqual(sessionHeaders(e, 'chat-1'), {});
      // Command Code: per-model prices from /models, then the pricing-limits doc page (its /pricing lists plans only)
      assert.deepEqual([endpoints('commandcode').pricing, endpoints('commandcode').pricingAlt], ['https://commandcode.ai/models', 'https://commandcode.ai/docs/resources/pricing-limits']);
      assert.deepEqual([resolve('https://opencode.ai/inference/go/openai/v1').pricing, endpoints('opencode').pricingAlt], ['https://opencode.ai/docs/go/', '']);
      // the cheapest capable model P has a key for: recommended ones still in the list, or the configured one; free is cheapest
      setMode('paid');
      assert.deepEqual(cheapPick(), { id: 'commandcode', model: 'claude-haiku-5-5' }, 'Haiku (est. $0.10/$0.50) beats DeepSeek, not listed here');
      setMode('free');
      assert.equal(cheapPick(), null, 'Free mode keeps its own free choice');
      setMode('paid');
      // a test override points a preset at a fake server on this machine
      _setBase('groq', { baseUrl: 'http://127.0.0.1:9/v1' });
      assert.equal(endpoints('groq').chat, 'http://127.0.0.1:9/v1/chat/completions');
      _setBase('groq', null);
      console.log('providers self-check ok');
    } finally {
      globalThis.fetch = realFetch;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  })().catch(e => { console.error(e); process.exit(1); });
}
