// Raw HTTP prompt caching. Automatic placement rolls forward without changing old message blocks.
'use strict';
const ephemeral = ttl => ({ type: 'ephemeral', ...(ttl === '1h' ? { ttl } : {}) });
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
}
const toolsOf = tools => (tools || []).map(stable).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
function anthropic(body, { cacheTtl = '5m', cachePrefix = false } = {}) {
  const out = { ...body, messages: JSON.parse(JSON.stringify(body.messages || [])) };
  // Own all breakpoints, including histories restored from disk. Never mark thinking blocks.
  for (const m of out.messages) if (Array.isArray(m.content)) for (const b of m.content) delete b.cache_control;
  out.system = (typeof body.system === 'string' ? (body.system ? [{ type: 'text', text: body.system }] : []) : body.system || [])
    .map(({ cache_control, ...b }) => ({ ...b }));
  if (out.system.length) out.system.at(-1).cache_control = ephemeral(cacheTtl);
  if (body.tools?.length) {
    out.tools = toolsOf(body.tools).map(({ cache_control, ...t }) => t);
    out.tools.at(-1).cache_control = ephemeral(cacheTtl);
  }
  if (cachePrefix && out.messages[0]?.content?.[0]?.type === 'text') out.messages[0].content[0].cache_control = ephemeral(cacheTtl);
  out.cache_control = ephemeral('5m'); // last cacheable message block, at most four including tools/system/recipe
  return out;
}
const count = v => typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(Math.min(v, 1e9)) : 0;
function usageOf(u = {}) {
  const writes = count(u.cache_creation_input_tokens), reads = count(u.cache_read_input_tokens);
  const cacheReadTokens = reads || count(u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens);
  const cacheWrite1hTokens = Math.min(writes, count(u.cache_creation?.ephemeral_1h_input_tokens));
  const cache = { ...(cacheReadTokens ? { cacheReadTokens } : {}), ...(writes ? { cacheWriteTokens: writes } : {}),
    ...(cacheWrite1hTokens ? { cacheWrite1hTokens } : {}) };
  return { inTokens: count(u.input_tokens) + writes + reads + count(u.prompt_tokens), ...cache };
}
/** One line for the end of a system prompt: without it a model assumes its training-era date ("upcoming", "today"). Day precision keeps the prompt stable all day. */
function today(now = new Date()) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return `\nToday is ${new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(now)} ${new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)} (${zone}).`;
}

module.exports = { today, anthropic, stable, toolsOf, usageOf };
