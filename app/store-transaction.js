// Vault/wallet writes and pre-import snapshots share one profile transaction.
'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage(), queues = new Map();
function run(key, fn) {
  const current = context.getStore();
  if (current?.key === key && current.active) return Promise.resolve().then(fn);
  const token = { key, active: true };
  const pending = (queues.get(key) || Promise.resolve()).then(() => context.run(token, async () => { try { return await fn(); } finally { token.active = false; } }));
  const tail = pending.catch(() => {}).finally(() => { if (queues.get(key) === tail) queues.delete(key); });
  queues.set(key, tail);
  return pending;
}
module.exports = { run };
