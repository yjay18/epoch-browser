// Build-time public update feed, signing key and feedback configuration (ARCHITECTURE.md §244, §245, §248).
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'epoch-release.json';
const BLOB_SUFFIX = '.public.blob.vercel-storage.com';
const GITHUB_REPO = 'yjay18/epoch-browser';
const GITHUB_RELEASES = `https://github.com/${GITHUB_REPO}/releases/`;
const GITHUB_FEED = GITHUB_RELEASES + 'latest/download/';
const GITHUB_EARLY = GITHUB_RELEASES + 'download/early/';

// The build stores one regular feed. Early access changes both the manifest
// and the asset base on GitHub. Blob keeps the original shared directory.
function channelFeed(feed, channel) {
  return feed === GITHUB_FEED && channel === 'early' ? GITHUB_EARLY : feed;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost']);
const REQUIRED_FIELDS = Object.freeze(['updateFeed', 'feedbackURL', 'feedbackKey', 'updateKey']);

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
      const validGitHub = raw.updateFeed.trim() === GITHUB_FEED;
      if ((validGitHub || validBlob || validLoop) && u.pathname.endsWith('/') && !u.username && !u.password && !u.href.includes('?') && !u.href.includes('#')) {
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

  if (typeof raw.updateKey === 'string' && raw.updateKey.trim()) {
    const trimmed = raw.updateKey.trim();
    if (/^[A-Za-z0-9+/]+=*$/.test(trimmed) && trimmed.length <= 256) {
      try {
        const der = Buffer.from(trimmed, 'base64');
        const pub = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
        if (pub.asymmetricKeyType === 'ed25519' && pub.export({ format: 'der', type: 'spki' }).equals(der)) {
          out.updateKey = der.toString('base64');
        }
      } catch {}
    }
  }

  return out;
}

function hasAllFields(cfg) {
  return !!cfg && typeof cfg === 'object' && REQUIRED_FIELDS.every(k => typeof cfg[k] === 'string' && cfg[k].length > 0);
}

function releaseConfigEnv(env = process.env) {
  for (const k of ['EPOCH_RELEASE_CONFIG', 'DOT_RELEASE_CONFIG']) {
    if (typeof env[k] === 'string' && env[k].trim()) return env[k].trim();
  }
  return '';
}

function configPath(opts = {}) {
  const env = opts.env || process.env;
  const packaged = opts.packaged ?? (!!process.resourcesPath && !process.defaultApp);
  if (packaged) {
    const res = opts.resourcesPath ?? process.resourcesPath;
    return res ? path.join(res, FILE) : '';
  }
  return releaseConfigEnv(env);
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
  return !!releaseConfigEnv(env) && (process.argv.includes('--smoke') || process.argv.includes('--shot'));
}

// Only a full object id qualifies. Never put a branch, local path or
// environment override in a user-visible support report.
function revision(value) {
  return typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value) ? value : '';
}

module.exports = { testLoopback, FILE, BLOB_SUFFIX, GITHUB_REPO, GITHUB_RELEASES, GITHUB_FEED, GITHUB_EARLY, channelFeed,
  REQUIRED_FIELDS, hasAllFields, validate, configPath, load, revision };
