// Browser-wide AI gate checks with memory-only profiles and inert provider transports.
'use strict';
const assert = require('node:assert/strict');
const settings = require('../settings-store');
(async () => {
  const A = settings.create({ profile: { id: 'ai-a' } }), B = settings.create({ profile: { id: 'ai-b', incognito: true } });
  assert.deepEqual(settings.DEFAULTS.aiFeatures, { enabled: true });
  assert(settings.SHARED_KEYS.includes('aiFeatures'));
  assert.equal(A.set('aiFeatures', { enabled: 'false' }).ok, false);
  const changes = []; B.onChange((key, value) => changes.push({ key, value }));
  let calls = 0; const agent = require('../agent');
  agent.setProvider({ name: 'ai-off-fixture', available: () => true, complete: async () => { calls++; throw Error('unexpected model call'); } });
  const usage = require('../usage'), oldCap = usage.capGate, oldRecord = usage.record; let caps = 0, spends = 0;
  usage.capGate = async () => { caps++; throw Error('unexpected cap prompt'); }; usage.record = () => { spends++; };
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => { calls++; throw Error('unexpected provider request'); };
  try {
    assert(A.set('aiFeatures', { enabled: false }).ok);
    assert.equal(B.get('aiFeatures.enabled'), false);
    assert(changes.some(c => c.key === 'aiFeatures' && c.value.enabled === false));
    assert.throws(() => settings.requireAI(), /AI features are off/);
    assert.equal((await require('../agent').oneShot({ prompt: 'fixture' })).error, 'ai-off');
    assert.equal((await require('../media-ai').text({ id: 'fixture' }, { text: 'fixture' })).error, 'ai-off');
    await assert.rejects(require('../providers').fetchModels({ id: 'anthropic' }), /AI features are off/);
    const commands = require('../command-list');
    assert(!commands.available(false).some(c => c.ai));
    assert(commands.available(false).some(c => c.c === '/reader'));
    assert(commands.available(true).some(c => c.c === '/ask'));
    assert.equal(calls, 0); assert.equal(caps, 0); assert.equal(spends, 0);
  } finally { usage.capGate = oldCap; usage.record = oldRecord; agent.setProvider(null); globalThis.fetch = oldFetch; settings.shared.set('aiFeatures', { enabled: true }); A.dispose(); B.dispose(); }
  console.log('AI off checks passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
