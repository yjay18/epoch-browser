// Synthetic loopback audio + tool-free fake chat for Listen tests and shots. No real keys or remote requests.
'use strict';
const summary = { title: 'Launch review', summary: ['Reviewed the launch schedule', 'Checked the copy and art', 'Agreed on the next review'], decisions: ['Keep the Friday review'], actionItems: [{ text: 'Review the copy', owner: 'Ada', date: 'Friday' }], openQuestions: ['Who reviews the art?'] };
async function create() {
  const fake = await require('./media-fake').create(), media = require('../media-ai'), providers = require('../providers'), calls = [], usage = [];
  media._setBase(fake.base);
  media._setDeps({ providers: { ...providers, mode: () => 'paid', cheapPick: () => ({ id: 'openai', model: 'gpt-4o-mini' }), keyAccepted() {}, keyRejected() {} },
    keys: { get: () => 'synthetic-listen-key' },
    settings: { of: P => ({ get: k => k === 'ai' ? { provider: 'openai', model: 'gpt-4o-mini', mode: 'paid' } : require('../settings-store').of(P).get(k) }) },
    usage: { FEATURES: require('../usage').FEATURES, capGate: async () => 'ok', record: row => usage.push(row) },
    chat: { requestMedia: async opts => { calls.push({ system: opts.system, question: opts.question, model: opts.sel.model }); return { text: opts.system.includes('Summarise a meeting') ? JSON.stringify(summary) : 'Nous révisons le texte vendredi.', inTokens: 40, outTokens: 30, tools: [], stop: 'end_turn' }; } }
  });
  return { fake, calls, usage, summary, async close() { media._setDeps(null); media._setBase(null); await fake.close(); } };
}
module.exports = { create, summary };
