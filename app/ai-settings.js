// Profile-owned model recommendations. No credentials or network; providers owns the live catalog.
'use strict';
const path = require('node:path');
const { readJson, writePrivate } = require('./store');
const FILE = 'recommended-models.json';
const modelId = v => typeof v === 'string' && /^[\w.:/@-]{1,200}$/.test(v);
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
const bad = () => ({ ok: false, error: 'bad-input', message: 'Choose a listed model' });
function read(P) {
  if (!P?.dir || P.incognito) return {};
  const data = readJson(path.join(P.dir, FILE), 256 * 1024);
  if (!plain(data) || data.v !== 1 || !plain(data.providers)) return {};
  return Object.fromEntries(Object.entries(data.providers).filter(([id, ids]) => require('./providers').preset(id) && Array.isArray(ids)
    && ids.length <= 1000 && ids.every(modelId)).map(([id, ids]) => [id, [...new Set(ids)]]));
}
function recommended(id, P) {
  return read(P)[id] ?? [...require('./providers').RECOMMENDED[id] || []];
}
function update(P, input) {
  if (P?.incognito || !P?.dir) return { ok: false, error: 'forbidden' };
  if (!plain(input) || Object.keys(input).some(k => !['provider', 'model', 'starred', 'reset'].includes(k))) return bad();
  const { provider, model, starred, reset } = input, providers = require('./providers');
  if (typeof provider !== 'string' || !providers.preset(provider)) return bad();
  if (reset !== undefined ? reset !== true || model !== undefined || starred !== undefined
    : !modelId(model) || typeof starred !== 'boolean' || !providers.modelsFor(provider, 'paid', P).some(m => m.id === model)) return bad();
  const data = read(P);
  if (reset) delete data[provider];
  else {
    const ids = new Set(recommended(provider, P));
    if (starred) ids.add(model); else ids.delete(model);
    if (ids.size > 1000) return bad();
    data[provider] = [...ids];
  }
  writePrivate(path.join(P.dir, FILE), JSON.stringify({ v: 1, providers: data }));
  return { ok: true, recommended: recommended(provider, P) };
}
function summary(models) {
  const count = models.length, free = models.filter(m => m.free).length;
  return `${count} model${count === 1 ? '' : 's'} · ${free} free`;
}
function register(ctx) {
  ctx.handle('ai:recommended', (input, { profile, ctx: local } = {}) => {
    const result = update(profile, input);
    if (result.ok) local?.sendTo('chat', 'chat:update', { kind: 'favourites' });
    return result;
  }, ['settings', 'chat']); // §435: the chat model menu stars favourites too
}
module.exports = { recommended, update, summary, register, FILE };
