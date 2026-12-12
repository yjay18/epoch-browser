// Recent downloads are profile-local. URLs and session handles never leave memory.
'use strict';
const path = require('node:path');
const { readJson, writePrivate } = require('./store');
const STATES = new Set(['progressing', 'paused', 'completed', 'cancelled', 'interrupted']);
const running = d => d.state === 'progressing' || d.state === 'paused';
const retryable = x => !!x?.ended && ['cancelled', 'interrupted'].includes(x.d.state) && !x.blocked && typeof x.url === 'string' && /^(https?:|blob:|data:|file:)/.test(x.url) && !!x.session;
const hostOf = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname : ''; } catch { return ''; } };
function record(x) {
  const d = x.d;
  return { id: d.id, filename: d.filename, path: x.file || '', host: hostOf('https://' + d.host), size: d.total || d.received || 0,
    state: d.state, at: d.at, endedAt: d.endedAt || 0 };
}
function create({ dir, private: private_ = false }) {
  const file = path.join(dir, 'downloads.json');
  const data = private_ ? null : readJson(file, 1024 * 1024);
  const items = (Array.isArray(data?.items) ? data.items : []).slice(-200).filter(d => d && Number.isSafeInteger(d.id) && d.id > 0
    && typeof d.filename === 'string' && d.filename.length <= 200 && !/[\/\\\x00-\x1f]/.test(d.filename)
    && typeof d.path === 'string' && (!d.path || path.isAbsolute(d.path)) && d.path.length < 4096
    && typeof d.host === 'string' && STATES.has(d.state) && Number.isFinite(d.size) && d.size >= 0 && Number.isFinite(d.at) && d.at > 0)
    .map(d => ({ file: d.path, d: { id: d.id, filename: d.filename, host: hostOf('https://' + d.host), total: d.size,
      received: d.state === 'completed' ? d.size : 0, at: d.at, endedAt: Number.isFinite(d.endedAt) ? d.endedAt : 0,
      state: running(d) ? 'interrupted' : d.state, ...(running(d) ? { error: 'Download interrupted' } : {}) } }));
  return { items, save(rows = items) {
    if (private_) return true;
    try { return writePrivate(file, JSON.stringify({ v: 1, items: rows.slice(-200).map(record) })) !== false; }
    catch { process.stderr.write('download list could not be saved\n'); return false; }
  } };
}
module.exports = { create, record, running, retryable, hostOf };
