// Owner-selected effort at the provider edge. Auto leaves each caller's existing body untouched.
'use strict';
const LEVELS = Object.freeze(['auto', 'low', 'medium', 'high']);
const DEFAULTS = Object.freeze({ chat: 'auto', agent: 'auto', translation: 'auto', dashboard: 'auto' });
const rejected = new Set();
function validate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !Object.hasOwn(DEFAULTS, k))) throw new Error('Choose a reasoning level');
  const out = { ...DEFAULTS, ...value };
  if (Object.values(out).some(v => !LEVELS.includes(v))) throw new Error('Choose a reasoning level');
  return out;
}
function metadata(row) {
  if (Array.isArray(row?.supported_parameters)) return { reasoning: row.supported_parameters.some(p => ['reasoning', 'reasoning_effort', 'output_config.effort'].includes(p)) };
  const value = [row?.reasoning, row?.supports_reasoning, row?.capabilities?.reasoning, row?.capabilities?.reasoning?.supported,
    row?.capabilities?.effort?.supported, row?.capabilities?.thinking?.supported, row?.thinking].find(v => typeof v === 'boolean');
  return typeof value === 'boolean' ? { reasoning: value } : {};
}
function supports(model, row) {
  if (typeof row?.reasoning === 'boolean') return row.reasoning;
  const id = String(model).toLowerCase().split('/').at(-1);
  return /^claude-(?:(?:opus|sonnet|haiku)-(?:4[.-][5-9]|5(?:[.-]|$))|(?:4[.-][5-9]|5)(?:[.-]|$))/.test(id)
    || /^(?:gpt-[56](?:[.-]|$)|o[1-9](?:[.-]|$)|gemini-(?:2[.-][5-9]|[3-9](?:[.-]|$))|deepseek-reasoner(?:[.-]|$)|qwen3(?:[.-]|$)|qwq(?:[.-]|$)|kimi-k2[.-]thinking|glm-4[.-][5-9])/.test(id);
}
function capable(provider, model) {
  const row = require('./providers').modelsFor(provider, 'paid').find(r => r.id === model);
  return supports(model, row);
}
function level(profile, job) {
  const settings = require('./settings-store');
  return (profile ? settings.of(profile) : settings).get('reasoning')?.[job] || 'auto';
}
const keyOf = (url, model) => url + '\n' + model;
function apply(body, { provider, model = body.model, route, url, level: effort = 'auto' }) {
  if (effort === 'auto' || !LEVELS.includes(effort) || !capable(provider, model) || rejected.has(keyOf(url, model))) return null;
  const field = route === 'anthropic' ? 'output_config' : provider === 'openrouter' ? 'reasoning' : 'reasoning_effort';
  body[field] = field === 'reasoning_effort' ? effort : { effort };
  return field;
}
function omit(body, field, url) {
  if (!field || !Object.hasOwn(body, field)) return false;
  delete body[field]; rejected.add(keyOf(url, body.model));
  return true;
}
async function post(body, options, send) {
  const field = apply(body, options);
  try { return await send(body); }
  catch (e) {
    if (e.status !== 400 || /reasoning_content/.test(String(e.detail || e.message)) || !omit(body, field, options.url)) throw e;
    return send(body);
  }
}
module.exports = { LEVELS, DEFAULTS, validate, metadata, supports, capable, level, apply, omit, post };
