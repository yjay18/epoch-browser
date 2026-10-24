// Encrypted local chat storage + the chat send/stream IPC. Chats are saved with safeStorage (like keys.bin), auto-deleted
// after a retention window (default 7 days), and can be searched, renamed and deleted. Main process; Electron (safeStorage)
// is required inside functions, so `node chat-store.js` runs the pure parts. OWNER: CHAT builder (pass 4). Contract: ARCHITECTURE.md 16.
// Self-check: node chat-store.js
'use strict';

const RETENTIONS = Object.freeze(['1d', '7d', '30d', 'forever', 'never']); // 'never' = do not save to disk at all
const DAY = 86400000;
const FILE = 'chats.bin'; // safeStorage-encrypted JSON: { v:1, chats:[Chat] }

/** @typedef {{ id:string, title:string, at:number, provider:string, model:string,
 *             messages:{ role:'user'|'assistant', text:string, at:number, model?:string, usd?:number, inTokens?:number, outTokens?:number }[] }} Chat */

let dir = null;

/** How long a retention keeps a chat, in ms; Infinity = forever; 0 = never saved. */
function windowMs(retention) {
  return retention === 'forever' ? Infinity : retention === 'never' ? 0 : ({ '1d': DAY, '7d': 7 * DAY, '30d': 30 * DAY })[retention] ?? 7 * DAY;
}
/** Drop chats older than the retention window. Pure. @returns {Chat[]} */
function purge(chats, retention, now = Date.now()) {
  const w = windowMs(retention);
  if (w === Infinity) return chats.slice();
  if (w === 0) return [];
  return chats.filter(c => now - (c.at || 0) <= w);
}

/** TODO(CHAT): decrypt <userData>/chats.bin (safeStorage), drop malformed chats, purge by the settings retention. */
async function load() {}
/** TODO(CHAT): create / append / get / list / rename / delete, each persisted (encrypted) unless retention is 'never'. */
function list() { return []; }

/**
 * TODO(CHAT): register the chat IPC, all from the chat page ('chat') except open/toggle (those are shell-side, in main):
 *   chat:send {chatId?, provider?, model?, text, refs?} -> streams assistant deltas as 'chat:delta' events, then resolves
 *     { ok, chatId, messageId, usd, inTokens, outTokens }. Respects Free/Paid, per-chat/task caps (usage.js), @page/@tab n.
 *   chat:list {}, chat:get {id}, chat:rename {id, title}, chat:delete {id}, chat:history {} (sidebar), chat:retention {}.
 * Markdown is rendered safely in the page (no raw HTML); the store keeps plain text only.
 */
function register(ctx) {
  dir = ctx.userData;
  ctx.handle('chat:send', () => ({ ok: false, error: 'internal', message: 'chat not built yet' }), 'chat');
  ctx.handle('chat:list', () => ({ ok: true, chats: list() }), 'chat');
  ctx.handle('chat:get', () => ({ ok: false, error: 'not-found', message: 'that is gone' }), 'chat');
  ctx.handle('chat:rename', () => ({ ok: false, error: 'not-found' }), 'chat');
  ctx.handle('chat:delete', () => ({ ok: true }), 'chat');
  ctx.handle('chat:history', () => ({ ok: true, chats: list() }), 'chat');
}

module.exports = { RETENTIONS, windowMs, purge, load, list, register };

// node chat-store.js : the pure retention/purge logic (encryption is built by the CHAT builder).
if (require.main === module) {
  const assert = require('node:assert/strict');
  assert.equal(windowMs('7d'), 7 * DAY);
  assert.equal(windowMs('forever'), Infinity);
  assert.equal(windowMs('never'), 0);
  assert.equal(windowMs('bogus'), 7 * DAY);
  const now = 1_000 * DAY;
  const chats = [{ id: 'a', at: now - 2 * DAY }, { id: 'b', at: now - 10 * DAY }];
  assert.deepEqual(purge(chats, '7d', now).map(c => c.id), ['a']);
  assert.deepEqual(purge(chats, 'forever', now).map(c => c.id), ['a', 'b']);
  assert.deepEqual(purge(chats, 'never', now), []);
  console.log('chat-store stub self-check ok');
}
