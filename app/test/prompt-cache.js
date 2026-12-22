// No provider calls. Exercises raw wire shapes and money, not an imitation cache server.
'use strict';
const assert = require('node:assert/strict');
const C = require('../prompt-cache'), P = require('../providers');
const markers = b => (JSON.stringify(b).match(/"cache_control":/g) || []).length;
const prefix = (b, n = b.messages.length) => JSON.stringify({ tools: b.tools, system: b.system, messages: b.messages.slice(0, n) });
module.exports = { markers, prefix };
if (require.main === module) {
  const skills = require('../skills');
  const source = { system: skills.session(null).system, tools: skills.TOOLS, messages: [{ role: 'user', content: 'Goal' }] };
  const before = JSON.stringify(source), first = C.anthropic(source);
  assert.equal(JSON.stringify(source), before, 'markers never mutate the pinned tools or history');
  assert.equal(markers(first), 3);
  assert.deepEqual(first.tools.at(-1).cache_control, { type: 'ephemeral' });
  assert.deepEqual(first.system.at(-1).cache_control, { type: 'ephemeral' });
  assert.deepEqual(first.cache_control, { type: 'ephemeral' }, 'automatic breakpoint selects the last cacheable message block');
  const second = C.anthropic({ ...source, tools: [...source.tools].reverse(), messages: [...source.messages,
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call1', name: 'use_skill', input: { name: 'browsing' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call1', content: 'instructions' }] }] });
  assert.equal(prefix(first), prefix(second, first.messages.length), 'next loop request extends the byte-identical cached prefix');
  assert.equal(JSON.stringify(first.system), JSON.stringify(C.anthropic({ ...source, system: skills.session(null).system }).system));
  assert.equal(JSON.stringify(first.tools), JSON.stringify(second.tools), 'tool order is deterministic');
  assert.equal(JSON.stringify(C.stable({ b: 2, a: { d: 4, c: 3 } })), JSON.stringify(C.stable({ a: { c: 3, d: 4 }, b: 2 })));
  for (let turn = 0; turn < 20; turn++) {
    const b = C.anthropic({ ...source, messages: Array.from({ length: turn + 1 }, () => ({ role: 'user', content: [{ type: 'text', text: 'x', cache_control: { type: 'ephemeral' } }] })) });
    assert.equal(markers(b), 3, 'old rolling markers do not accumulate');
  }
  const hour = C.anthropic({ ...source, messages: [{ role: 'user', content: [{ type: 'text', text: 'recipe' }, { type: 'text', text: 'live outline' }] }] }, { cacheTtl: '1h', cachePrefix: true });
  assert.equal(markers(hour), 4);
  assert.equal(hour.system[0].cache_control.ttl, '1h');
  assert.equal(hour.messages[0].content[0].cache_control.ttl, '1h');
  assert.ok(!hour.messages[0].content[1].cache_control);
  assert.deepEqual(hour.cache_control, { type: 'ephemeral' }, 'volatile pages use five minutes after the hour prefix');
  assert.deepEqual(C.usageOf({ input_tokens: 10, cache_creation_input_tokens: 40, cache_read_input_tokens: 50, cache_creation: { ephemeral_1h_input_tokens: 20 } }),
    { inTokens: 100, cacheReadTokens: 50, cacheWriteTokens: 40, cacheWrite1hTokens: 20 });
  for (const u of [{ prompt_tokens_details: { cached_tokens: 80 } }, { prompt_cache_hit_tokens: 80 }]) assert.deepEqual(C.usageOf({ prompt_tokens: 100, ...u }), { inTokens: 100, cacheReadTokens: 80 });
  const base = { provider: 'anthropic', model: 'claude-sonnet-5-5', mode: 'paid', inTokens: 1e6 };
  assert.equal(P.costOf(base), 2);
  assert.equal(P.costOf({ ...base, cacheWriteTokens: 1e6 }), 2.5);
  assert.equal(P.costOf({ ...base, cacheWriteTokens: 1e6, cacheWrite1hTokens: 1e6 }), 4);
  assert.equal(P.costOf({ ...base, cacheReadTokens: 1e6 }), 0.1);
  assert.equal(P.costOf({ ...base, inTokens: 4e6, outTokens: 1e6, cacheReadTokens: 1e6, cacheWriteTokens: 2e6, cacheWrite1hTokens: 1e6 }), 18.6);
  for (const [model, price] of [['claude-opus-5-5', 0.2], ['claude-opus-5-6', 0.2], ['claude-sonnet-5-6', 0.1], ['claude-sonnet-5', 0.2], ['claude-fable-5-1', 0.25], ['claude-fable-5-2', 0.2]])
    assert.equal(P.costOf({ ...base, model, cacheReadTokens: 1e6 }), price, model);
  assert.equal(P.worth({ ...base, cacheWriteTokens: 1e6 }).cacheSavings, -0.5, 'write premiums reduce net savings');
  assert.equal(P.worth({ ...base, cacheReadTokens: 1e6 }).cacheSavings, 1.9);
  const oa = { ...base, provider: 'openai', model: 'gpt-5', cacheReadTokens: 1e6 };
  assert.equal(P.costOf(oa), P.costOf({ ...oa, cacheReadTokens: 0 }), 'unknown OpenAI discount stays at full price');
  console.log('prompt-cache self-check ok');
}
{ const { today } = require('../prompt-cache'), assert = require('node:assert'); assert.match(today(new Date(2026, 10, 11, 9)), /^\nToday is Wednesday 2026-11-11 \(.+\)\.$/); }
