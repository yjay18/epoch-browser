// §434: OpenAI's newer reasoning models take function tools only on /v1/responses. Callers keep building the usual
// chat-completions body; this turns it into a Responses request, and the answer (or each stream event) back again.
// Self-check (plain Node, no network): node openai-responses.js
'use strict';

/** OpenAI's own endpoint is the only one sent to Responses. */
const uses = presetId => presetId === 'openai';
const url = chatUrl => String(chatUrl).replace(/\/chat\/completions$/, '/responses');
const text = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => (p && typeof p.text === 'string' ? p.text : '')).join('') : '');
const part = p => (p.type === 'image_url' ? { type: 'input_image', image_url: p.image_url.url } : { type: 'input_text', text: String(p.text || '') });

/** A chat-completions body -> a Responses body. store: false keeps OpenAI from storing it, as chat completions do. */
function request(b) {
  const input = [];
  for (const m of b.messages || []) {
    if (m.role === 'tool') input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: text(m.content) });
    else if (m.role === 'assistant') {
      if (text(m.content)) input.push({ role: 'assistant', content: text(m.content) });
      for (const c of m.tool_calls || []) input.push({ type: 'function_call', call_id: c.id, name: c.function.name, arguments: c.function.arguments });
    } else input.push({ role: m.role, content: typeof m.content === 'string' ? m.content : (m.content || []).map(part) });
  }
  const out = { model: b.model, input, store: false };
  if (b.stream) out.stream = true;
  if (b.tools) { // Responses tools are strict unless told otherwise; Epoch's schemas are written for the lenient mode
    out.tools = b.tools.map(t => ({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters, strict: false }));
    out.tool_choice = b.tool_choice;
  }
  if (b.max_completion_tokens) out.max_output_tokens = b.max_completion_tokens;
  if (b.reasoning_effort) out.reasoning = { effort: b.reasoning_effort };
  return out;
}

const usage = u => u && { prompt_tokens: u.input_tokens, completion_tokens: u.output_tokens,
  prompt_tokens_details: u.input_tokens_details, completion_tokens_details: u.output_tokens_details };
const finish = (r, calls) => (r?.incomplete_details?.reason === 'content_filter' ? 'content_filter'
  : r?.incomplete_details || r?.status === 'incomplete' ? 'length' : calls ? 'tool_calls' : 'stop'); // §457: a call that was cut off is not run

/** A Responses answer -> a chat completion. */
function response(r) {
  const said = [], calls = [];
  for (const o of r?.output || []) {
    if (o.type === 'function_call') calls.push({ id: o.call_id, type: 'function', function: { name: o.name, arguments: o.arguments } });
    if (o.type === 'message') for (const c of o.content || []) said.push(c.type === 'refusal' ? c.refusal : c.text || '');
  }
  return { choices: [{ message: { role: 'assistant', content: said.join(''), ...(calls.length ? { tool_calls: calls } : {}) },
    finish_reason: finish(r, calls.length) }], usage: usage(r?.usage) };
}

/** One Responses stream event -> a chat-completions chunk, or null to skip it. s: a fresh {} for each stream. */
function chunk(j, s) {
  const delta = d => ({ choices: [{ index: 0, delta: d }] });
  s.calls ||= new Map(); // output_index -> tool call index
  switch (j && j.type) {
    case 'response.output_text.delta': case 'response.refusal.delta': return delta({ content: j.delta });
    case 'response.output_item.added':
      if (j.item?.type !== 'function_call') return null;
      s.calls.set(j.output_index, s.calls.size);
      return delta({ tool_calls: [{ index: s.calls.get(j.output_index), id: j.item.call_id, type: 'function', function: { name: j.item.name, arguments: j.item.arguments || '' } }] });
    case 'response.function_call_arguments.delta':
      return s.calls.has(j.output_index) ? delta({ tool_calls: [{ index: s.calls.get(j.output_index), function: { arguments: j.delta } }] }) : null;
    case 'response.completed': case 'response.incomplete':
      return { choices: [{ index: 0, delta: {}, finish_reason: finish(j.response, s.calls.size) }], usage: usage(j.response?.usage) };
    case 'response.failed': return { error: { message: j.response?.error?.message || '' } };
    case 'error': return { error: { message: j.message || j.error?.message || '' } };
    default: return null;
  }
}

module.exports = { uses, url, request, response, chunk };

if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.equal(uses('openai'), true); assert.equal(uses('gemini'), false);
  assert.equal(url('https://api.openai.com/v1/chat/completions'), 'https://api.openai.com/v1/responses');
  const body = request({ model: 'gpt-6.3-astra', stream: true, stream_options: { include_usage: true }, max_completion_tokens: 900, reasoning_effort: 'low', tool_choice: 'auto',
    tools: [{ type: 'function', function: { name: 'read_page', description: 'Read it', parameters: { type: 'object', properties: {} } } }],
    messages: [{ role: 'system', content: 'Be brief' }, { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
      { role: 'assistant', content: 'Looking', reasoning_content: 'never sent', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_page', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'Page text' }, { role: 'assistant', content: null }] });
  assert.deepEqual(body, { model: 'gpt-6.3-astra', store: false, stream: true, max_output_tokens: 900, reasoning: { effort: 'low' }, tool_choice: 'auto',
    tools: [{ type: 'function', name: 'read_page', description: 'Read it', parameters: { type: 'object', properties: {} }, strict: false }],
    input: [{ role: 'system', content: 'Be brief' }, { role: 'user', content: [{ type: 'input_text', text: 'What is this?' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] },
      { role: 'assistant', content: 'Looking' }, { type: 'function_call', call_id: 'call_1', name: 'read_page', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'Page text' }] }, 'no stream_options, no reasoning text, nothing stored');
  assert.equal(request({ model: 'm', messages: [] }).reasoning, undefined, 'auto effort: the model decides');

  const usageIn = { input_tokens: 10, input_tokens_details: { cached_tokens: 4 }, output_tokens: 7, output_tokens_details: { reasoning_tokens: 5 } };
  const usageOut = { prompt_tokens: 10, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 4 }, completion_tokens_details: { reasoning_tokens: 5 } };
  assert.deepEqual(response({ output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: 'Hi' }, { type: 'output_text', text: ' there' }] }], usage: usageIn }),
    { choices: [{ message: { role: 'assistant', content: 'Hi there' }, finish_reason: 'stop' }], usage: usageOut });
  const called = response({ output: [{ type: 'function_call', call_id: 'c9', name: 'navigate', arguments: '{"url":"a.test"}' }] });
  assert.deepEqual(called.choices[0], { message: { role: 'assistant', content: '', tool_calls: [{ id: 'c9', type: 'function', function: { name: 'navigate', arguments: '{"url":"a.test"}' } }] }, finish_reason: 'tool_calls' });
  assert.equal(response({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }).choices[0].finish_reason, 'length');
  for (const [reason, want] of [['max_output_tokens', 'length'], ['content_filter', 'content_filter']]) {
    const cut = { status: 'incomplete', incomplete_details: { reason }, output: [{ type: 'function_call', call_id: 'c', name: 'click', arguments: '{"te' }] };
    assert.equal(response(cut).choices[0].finish_reason, want); assert.equal(chunk({ type: 'response.incomplete', response: cut }, { calls: new Map([[0, 0]]) }).choices[0].finish_reason, want);
  }
  assert.equal(response({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No' }] }] }).choices[0].message.content, 'No');

  const s = {}, events = [
    { type: 'response.created' }, { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning' } },
    { type: 'response.output_text.delta', output_index: 1, delta: 'Sure' },
    { type: 'response.output_item.added', output_index: 2, item: { type: 'function_call', call_id: 'c1', name: 'click', arguments: '' } },
    { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"text":' }, { type: 'response.function_call_arguments.delta', output_index: 2, delta: '"Go"}' },
    { type: 'response.function_call_arguments.done', output_index: 2, arguments: '{"text":"Go"}' },
    { type: 'response.completed', response: { status: 'completed', usage: usageIn } }].map(e => chunk(e, s)).filter(Boolean);
  assert.deepEqual(events, [{ choices: [{ index: 0, delta: { content: 'Sure' } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'click', arguments: '' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"text":' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"Go"}' } }] } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: usageOut }], 'done events are not repeated');
  assert.deepEqual(chunk({ type: 'response.failed', response: { error: { message: 'bad' } } }, {}), { error: { message: 'bad' } });
  assert.deepEqual(chunk({ type: 'error', message: 'worse' }, {}), { error: { message: 'worse' } });
  console.log('openai-responses ok');
}
