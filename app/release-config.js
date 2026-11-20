// Build-time public update feed and feedback configuration (ARCHITECTURE.md §244, §245).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'dot-release.json';
const BLOB_SUFFIX = '.public.blob.vercel-storage.com';
const LOOPBACK = new Set(['127.0.0.1', 'localhost']);

function validate(raw, opts = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const allowLoopback = opts.allowLoopback === true;
  const out = {};

  if (typeof raw.updateFeed === 'string' && raw.updateFeed.trim()) {
    try {
      const u = new URL(raw.updateFeed.trim());
      const host = u.hostname.toLowerCase();
      const validBlob = u.protocol === 'https:' && host.endsWith(BLOB_SUFFIX)
        && host.length > BLOB_SUFFIX.length && !host.slice(0, -BLOB_SUFFIX.length).startsWith('.');
      const validLoop = allowLoopback && u.protocol === 'http:' && LOOPBACK.has(host);
      if ((validBlob || validLoop) && u.pathname.endsWith('/') && !u.username && !u.password && !u.href.includes('?') && !u.href.includes('#')) {
        out.updateFeed = u.href;
      }
    } catch {}
  }

  if (typeof raw.feedbackURL === 'string' && raw.feedbackURL.trim()) {
    try {
      const u = new URL(raw.feedbackURL.trim());
      const host = u.hostname.toLowerCase();
      const validProto = u.protocol === 'https:' || (allowLoopback && u.protocol === 'http:' && LOOPBACK.has(host));
      if (validProto && !u.username && !u.password && !u.hash) out.feedbackURL = u.href;
    } catch {}
  }

  if (typeof raw.feedbackKey === 'string' && raw.feedbackKey.length <= 128 && !/[\r\n\0]/.test(raw.feedbackKey)) {
    out.feedbackKey = raw.feedbackKey;
  }

  return out;
}

function configPath(opts = {}) {
  const env = opts.env || process.env;
  const packaged = opts.packaged ?? (!!process.resourcesPath && !process.defaultApp);
  if (packaged) {
    const res = opts.resourcesPath ?? process.resourcesPath;
    return res ? path.join(res, FILE) : '';
  }
  return typeof env.DOT_RELEASE_CONFIG === 'string' && env.DOT_RELEASE_CONFIG.trim() ? env.DOT_RELEASE_CONFIG.trim() : '';
}

function load(opts = {}) {
  const env = opts.env || process.env;
  const packaged = opts.packaged ?? (!!process.resourcesPath && !process.defaultApp);
  const file = configPath({ ...opts, env, packaged });
  if (!file) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const allowLoopback = !packaged && testLoopback(env) && opts.allowLoopback !== false;
    return validate(raw, { allowLoopback });
  } catch { return {}; }
}

// Loopback is restricted to hidden smoke/shot fixtures; an env file alone cannot relax shipping validation.
function testLoopback(env = process.env) {
  return !!env.DOT_RELEASE_CONFIG && (process.argv.includes('--smoke') || process.argv.includes('--shot'));
}

module.exports = { testLoopback, FILE, BLOB_SUFFIX, validate, configPath, load };
