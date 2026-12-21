#!/usr/bin/env node
// Verify Mac and Windows releases, prepare GitHub drafts and maintain the legacy Blob feed.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');
const releaseConfig = require('../release-config');
const updates = require('../updates');

const APP_DIR = path.resolve(__dirname, '..');
const BLOB_FREE_NOTE = "Vercel Blob's free plan serves about 10 GB a month.";
const POLL_TIMEOUT_MS = 3 * 60 * 1000;
const POLL_INTERVAL_MS = 5000;

function formatMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function defaultRun(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', cwd: opts.cwd, env: opts.env });
}

function defaultAsk(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, answer => { rl.close(); resolve(answer); }));
}

function envFirst(env, newKey, oldKey) {
  for (const k of [newKey, oldKey]) {
    if (typeof env[k] === 'string' && env[k].trim()) return env[k].trim();
  }
  return '';
}

function loadOwnerConfig(appDir, env, fsImpl = fs) {
  const envLocal = envFirst(env, 'EPOCH_RELEASE_LOCAL', 'DOT_RELEASE_LOCAL');
  const localFile = envLocal || path.join(appDir, 'build', 'release.local.json');
  if (!fsImpl.existsSync(localFile)) throw new Error('Owner release config is missing (set EPOCH_RELEASE_LOCAL or create app/build/release.local.json)');
  let raw;
  try { raw = JSON.parse(fsImpl.readFileSync(localFile, 'utf8')); }
  catch { throw new Error('Owner release config is not valid JSON'); }
  const cfg = releaseConfig.validate(raw);
  if (!releaseConfig.hasAllFields(cfg)) throw new Error('Owner release config must include valid updateFeed, feedbackURL, feedbackKey and updateKey');
  return cfg;
}

function loadSigningKey(env, expectedPublicKey, fsImpl = fs) {
  const keyPath = envFirst(env, 'EPOCH_UPDATE_SIGNING_KEY', 'DOT_UPDATE_SIGNING_KEY');
  if (!keyPath) throw new Error('EPOCH_UPDATE_SIGNING_KEY is required');
  if (!fsImpl.existsSync(keyPath)) throw new Error('Update signing key file not found');
  const priv = crypto.createPrivateKey(fsImpl.readFileSync(keyPath, 'utf8'));
  if (priv.asymmetricKeyType !== 'ed25519') throw new Error('Update signing key must be Ed25519');
  const pubBase64 = crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).toString('base64');
  if (expectedPublicKey && pubBase64 !== expectedPublicKey) throw new Error('Update signing key does not match updateKey in release config');
  return priv;
}

function parseReleaseArgs(argv, defaultArch = process.arch) {
  let github = false, verifyOnly = false, explicitArch = false;
  let win = false, feed = false, early = false, noBuild = false, replace = false, arch = defaultArch, notes = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--arch' || a.startsWith('--arch=') || a === 'arm64' || a === 'x64') explicitArch = true;
    if (a === '--win') win = true;
    else if (a === '--github') github = true;
    else if (a === '--verify-only') verifyOnly = true;
    else if (a === '--feed') feed = true;
    else if (a === '--early') early = true;
    else if (a === '--no-build') noBuild = true;
    else if (a === '--replace') replace = true;
    else if (a === '--arch') { if (i + 1 >= argv.length) throw new Error('Missing value for --arch'); arch = argv[++i]; }
    else if (a.startsWith('--arch=')) arch = a.slice('--arch='.length);
    else if (a === '--notes') { if (i + 1 >= argv.length) throw new Error('Missing value for --notes'); notes = argv[++i]; }
    else if (a.startsWith('--notes=')) notes = a.slice('--notes='.length);
    else if (a === 'arm64' || a === 'x64') arch = a;
    else throw new Error('Unknown argument: ' + a);
  }
  if (!['arm64', 'x64'].includes(arch)) throw new Error('Use arm64 or x64');
  const cleanedNotes = updates.cleanNotes(notes);
  if (cleanedNotes.length > 500) throw new Error('Release notes must be at most 500 characters');
  if (github && (win || feed || explicitArch))
    throw new Error('Choose one target. GitHub always includes Mac arm64 and Windows x64.');
  if (github && replace) throw new Error('GitHub drafts cannot replace assets');
  if (verifyOnly && !github) throw new Error('--verify-only requires --github');
  return { github, verifyOnly, win, feed, early, noBuild, replace, arch: win ? 'x64' : arch, notes: cleanedNotes };
}

function shellQuote(s) {
  return /^[A-Za-z0-9._:/-]+$/.test(s) ? s : "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function buildResumeCommand({ win, early, arch, notes, replace }) {
  const parts = ['npm', 'run', 'release', '--', win ? '--win' : '--feed', '--no-build'];
  if (early) parts.push('--early');
  parts.push('--arch', arch);
  if (replace) parts.push('--replace');
  if (notes) parts.push('--notes', shellQuote(notes));
  return parts.join(' ');
}

function keygen(targetPath, opts = {}) {
  if (!targetPath || typeof targetPath !== 'string') throw new Error('Usage: node bin/release.js keygen <privateKeyPath>');
  const fsImpl = opts.fs || fs;
  const write = opts.write || (s => process.stdout.write(s));
  const full = path.resolve(targetPath);
  fsImpl.mkdirSync(path.dirname(full), { recursive: true });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  try {
    fsImpl.writeFileSync(full, pem, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if (e && e.code === 'EEXIST') throw new Error('Refusing to overwrite existing key file');
    throw e;
  }
  write(pub + '\n');
  return pub;
}

function feedPrefix(updateFeed) {
  return new URL(updateFeed).pathname.replace(/^\/+/, '');
}

async function fetchJsonStrict(url, fetchImpl) {
  try {
    const meta = await updates.requestFeed(url, new URL('.', url).href, 16384, true, fetchImpl);
    if (!meta || typeof meta.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(meta.version)) throw new Error('Invalid live manifest');
    return meta;
  } catch (e) {
    if (e.status === 404 && !e.afterRedirect) return null;
    throw e;
  }
}

async function urlExists(url, fetchImpl) {
  const res = await fetchImpl(url, { method: 'HEAD', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) });
  if (res.redirected || (res.status >= 300 && res.status < 400)) throw new Error('Unexpected redirect checking asset');
  if (res.status === 404) return false;
  if (res.ok) return true;
  throw new Error(`Asset existence check failed (${res.status})`);
}

function digest(bytes, algorithm = 'sha256') {
  return crypto.createHash(algorithm).update(bytes).digest('hex');
}

async function fetchBytesStrict(url, fetchImpl) {
  const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (res.redirected || (res.status >= 300 && res.status < 400)) throw new Error('Unexpected redirect fetching DMG');
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`DMG fetch failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

function dmgProofPayload(meta, tag = 'epoch-release-dmg-v1') {
  return Buffer.from(JSON.stringify([tag, meta.sig, meta.dmgSha256]));
}

function verifyDmgProof(meta, dmgBuf, privKey) {
  const pubKey = crypto.createPublicKey(privKey);
  const sig = typeof meta.dmgSig === 'string' ? Buffer.from(meta.dmgSig, 'base64') : null;
  const ok = typeof meta.dmgSha256 === 'string' && /^[a-f0-9]{64}$/.test(meta.dmgSha256) && !!sig && (
    crypto.verify(null, dmgProofPayload(meta, 'epoch-release-dmg-v1'), pubKey, sig) ||
    crypto.verify(null, dmgProofPayload(meta, 'dot-release-dmg-v1'), pubKey, sig)
  );
  if (!ok) {
    throw new Error('Missing or invalid signed DMG digest');
  }
  if (crypto.createHash('sha256').update(dmgBuf).digest('hex') !== meta.dmgSha256) {
    throw new Error('DMG checksum does not match signed digest');
  }
}

async function updateSiteVault({ env, fsImpl, run, ask, log, cfg, arch, version, dmgFile, dmgBuf }) {
  const siteDir = envFirst(env, 'EPOCH_SITE_DIR', 'DOT_SITE_DIR');
  const secretDir = envFirst(env, 'EPOCH_SECRET_DIR', 'DOT_SECRET_DIR');
  if (!siteDir) throw new Error('EPOCH_SITE_DIR is required; site was not updated');
  if (!secretDir) throw new Error('EPOCH_SECRET_DIR is required; site was not updated');
  const secretPayload = path.resolve(secretDir, 'payload.json');
  const sitePayload = path.resolve(siteDir, 'payload.json');
  const payloadPath = fsImpl.existsSync(secretPayload) ? secretPayload : fsImpl.existsSync(sitePayload) ? sitePayload : '';
  if (!payloadPath) throw new Error('Site payload.json not found in EPOCH_SECRET_DIR or EPOCH_SITE_DIR; site was not updated');
  const payload = JSON.parse(fsImpl.readFileSync(payloadPath, 'utf8'));
  if (!payload.downloads || typeof payload.downloads !== 'object') payload.downloads = {};
  const entry = {
    url: new URL(dmgFile, cfg.updateFeed).href,
    version,
    bytes: dmgBuf.length,
    sha256: crypto.createHash('sha256').update(dmgBuf).digest('hex'),
    notarised: true
  };
  payload.downloads['mac-' + arch] = entry;
  if (payload.downloads['mac-arm64']) payload.download = { ...payload.downloads['mac-arm64'] };
  fsImpl.writeFileSync(payloadPath, JSON.stringify(payload, null, 2) + '\n');

  const constellationPath = path.join(secretDir, 'constellation.txt');
  if (!fsImpl.existsSync(constellationPath)) throw new Error('constellation.txt not found in EPOCH_SECRET_DIR; site was not updated');
  const stars = fsImpl.readFileSync(constellationPath, 'utf8').trim();
  if (!stars) throw new Error('constellation.txt is empty; site was not updated');
  run(process.execPath, ['tools/seal.mjs'], { cwd: siteDir, env: { ...env, SEAL_STARS: stars, SEAL_PAYLOAD: payloadPath } });

  const diffStat = String(run('git', ['diff', '--stat'], { cwd: siteDir, capture: true }) || '').trim();
  if (diffStat) log(diffStat);
  const answer = String(await ask('Commit and push site? [y/N] ') || '').trim();
  if (!/^y(?:es)?$/i.test(answer)) {
    throw new Error('Site commit and push declined; site was not updated and manifest was not uploaded');
  }
  run('git', ['add', '-u'], { cwd: siteDir });
  run('git', ['commit', '-m', `Release Epoch Browser ${version} (${arch})`], { cwd: siteDir });
  run('git', ['push'], { cwd: siteDir });
}

async function pollLiveManifest(url, expectedSha512, opts = {}) {
  const fetchImpl = opts.fetch || globalThis.fetch;
  const sleep = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const timeoutMs = opts.pollTimeoutMs ?? POLL_TIMEOUT_MS;
  const intervalMs = opts.pollIntervalMs ?? POLL_INTERVAL_MS;
  const now = opts.now || Date.now;
  const deadline = now() + timeoutMs;
  const target = expectedSha512.toLowerCase();
  while (true) {
    try {
      const live = await fetchJsonStrict(url, fetchImpl);
      if (live && typeof live.sha512 === 'string' && live.sha512.toLowerCase() === target) return live;
    } catch {}
    if (now() >= deadline) throw new Error('Timed out waiting for live manifest sha512 to match');
    await sleep(intervalMs);
  }
}

function blobPut(run, env, localPath, pathname, cacheMaxAge, replace = true) {
  const bin = env.VERCEL_BIN || 'vercel';
  const token = env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN is required');
  const args = ['blob', 'put', localPath, '--access', 'public', '--pathname', pathname];
  if (replace) args.push('--force');
  if (cacheMaxAge != null) args.push('--cache-control-max-age', String(cacheMaxAge));
  run(bin, args, { env: { ...env, BLOB_READ_WRITE_TOKEN: token } });
}

async function promote(argv, opts = {}) {
  const env = opts.env || process.env;
  const fsImpl = opts.fs || fs;
  const run = opts.run || defaultRun;
  const fetchImpl = opts.fetch || globalThis.fetch;
  const ask = opts.ask || defaultAsk;
  const log = opts.log || (s => console.log(s));
  const appDir = opts.appDir || APP_DIR;
  let version = '', arch = process.arch;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--arch') { if (i + 1 >= argv.length) throw new Error('Missing value for --arch'); arch = argv[++i]; }
    else if (a.startsWith('--arch=')) arch = a.slice('--arch='.length);
    else if (!a.startsWith('-') && !version) version = a;
    else throw new Error('Unknown argument: ' + a);
  }
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Usage: node bin/release.js promote <version> [--arch arm64|x64]');
  if (!['arm64', 'x64'].includes(arch)) throw new Error('Use arm64 or x64');
  const cfg = loadOwnerConfig(appDir, env, fsImpl);
  if (cfg.updateFeed === releaseConfig.GITHUB_FEED) throw new Error('Promote is for Blob only');
  const privKey = loadSigningKey(env, cfg.updateKey, fsImpl);
  if (!env.BLOB_READ_WRITE_TOKEN) throw new Error('BLOB_READ_WRITE_TOKEN is required');
  if (!envFirst(env, 'EPOCH_SITE_DIR', 'DOT_SITE_DIR')) throw new Error('EPOCH_SITE_DIR is required; site was not updated');
  if (!envFirst(env, 'EPOCH_SECRET_DIR', 'DOT_SECRET_DIR')) throw new Error('EPOCH_SECRET_DIR is required; site was not updated');

  const earlyUrl = new URL(`epoch-update-early-${arch}.json`, cfg.updateFeed).href;
  const earlyRaw = await fetchJsonStrict(earlyUrl, fetchImpl);
  if (!earlyRaw) throw new Error(`Early manifest not found for ${arch}`);
  const { meta } = updates.validateFeedManifest(earlyRaw, '0.0.0', { arch, channel: 'early', updateKey: cfg.updateKey });
  if (meta.version !== version) throw new Error(`Live early manifest is ${meta.version}, expected ${version}`);

  const manifestName = `epoch-update-${arch}.json`;
  const regularUrl = new URL(manifestName, cfg.updateFeed).href;
  const liveRegular = await fetchJsonStrict(regularUrl, fetchImpl);
  if (liveRegular && typeof liveRegular.version === 'string' && !updates.newer(version, liveRegular.version)) {
    throw new Error(`Version ${version} is not newer than live regular ${liveRegular.version}`);
  }

  const dmgFile = `Epoch-Browser-${version}-${arch}.dmg`;
  const dmgUrl = new URL(dmgFile, cfg.updateFeed).href;
  const dmgBuf = await fetchBytesStrict(dmgUrl, fetchImpl);
  if (!dmgBuf) throw new Error(`DMG ${dmgFile} not found on feed; site was not updated`);

  verifyDmgProof(earlyRaw, dmgBuf, privKey);

  const regularMeta = {
    platform: 'darwin', arch, channel: 'regular', version: meta.version,
    file: meta.file, sha512: meta.sha512.toLowerCase(), vmp: meta.vmp === true, notes: meta.notes
  };
  regularMeta.sig = updates.signManifest(regularMeta, privKey);
  updates.verifyManifestSignature(regularMeta, cfg.updateKey);

  const distDir = path.join(appDir, 'dist');
  fsImpl.mkdirSync(distDir, { recursive: true });
  const manifestPath = path.join(distDir, manifestName);
  fsImpl.writeFileSync(manifestPath, JSON.stringify(regularMeta, null, 2) + '\n');

  let manifestUploaded = false;
  try {
    await updateSiteVault({ env, fsImpl, run, ask, log, cfg, arch, version, dmgFile, dmgBuf });
    blobPut(run, env, manifestPath, feedPrefix(cfg.updateFeed) + manifestName, 60);
    manifestUploaded = true;
  } catch (err) {
    if (!manifestUploaded) {
      log(`Manifest was not uploaded. Resume with: node bin/release.js promote ${version} --arch ${arch}`);
    }
    throw err;
  }
  await pollLiveManifest(regularUrl, regularMeta.sha512, { ...opts, fetch: fetchImpl });
  log(`Promoted ${version} (${arch}) to regular channel.`);
  return regularMeta;
}

// A draft needs a pre-existing, owner-managed tag, including for early.
// Neither tag creation nor replacing an existing release is a recovery path.
function githubDraft({ run, repoDir, version, early, notes, expectedRevision, files }) {
  const repo = releaseConfig.GITHUB_REPO, tag = early ? 'early' : 'v' + version;
  const gh = (...args) => String(run('gh', args, { cwd: repoDir, capture: true }) || '').trim();
  const api = (resource, ...args) => gh('api', '--hostname', 'github.com', 'repos/' + repo + '/' + resource, ...args);
  const releaseId = () => api('releases', '--paginate', '--jq', `.[] | select(.tag_name == "${tag}") | .id`);
  function checkTag() {
    let ref = JSON.parse(api('git/ref/tags/' + tag)).object;
    if (ref?.type === 'tag' && releaseConfig.revision(ref.sha)) ref = JSON.parse(api('git/tags/' + ref.sha)).object;
    if (ref?.type !== 'commit' || ref.sha !== expectedRevision) throw new Error('Remote tag does not match the release commit');
  }
  checkTag();
  if (releaseId()) throw new Error('Tag already has a release or draft. Inspect it before proceeding');
  gh('release', 'create', tag, '--repo', 'github.com/' + repo, '--verify-tag', '--draft',
    ...(early ? ['--prerelease'] : []), '--title', 'Epoch Browser ' + version, '--notes=' + notes,
    ...files.map(f => f.path));
  const id = releaseId();
  if (!/^[1-9]\d*$/.test(id)) throw new Error('Could not identify a unique GitHub draft');
  const draft = JSON.parse(api('releases/' + id));
  if (draft.draft !== true || draft.tag_name !== tag || draft.prerelease !== early ||
      !Array.isArray(draft.assets) || draft.assets.length !== files.length) throw new Error('Unexpected GitHub draft or asset count');
  for (const file of files) {
    const asset = draft.assets.find(a => a.name === file.name);
    if (!asset || asset.state !== 'uploaded' || asset.size !== file.size || asset.digest !== 'sha256:' + file.sha256)
      throw new Error('Missing or mismatched GitHub draft asset: ' + file.name);
  }
  checkTag();
  return id;
}

async function runRelease(opts = {}) {
  const argv = opts.argv ?? process.argv.slice(2);
  const env = opts.env ?? process.env;
  const fsImpl = opts.fs || fs;
  const run = opts.run || defaultRun;
  const fetchImpl = opts.fetch || globalThis.fetch;
  const ask = opts.ask || defaultAsk;
  const log = opts.log || (s => console.log(s));
  const appDir = opts.appDir || APP_DIR;
  const repoDir = opts.repoDir || path.resolve(appDir, '..');

  if (argv[0] === 'keygen') return keygen(argv[1], opts);
  if (argv[0] === 'promote') return promote(argv.slice(1), opts);

  const parsed = parseReleaseArgs(argv, opts.defaultArch || process.arch);
  const { github, verifyOnly, early, noBuild, replace, notes } = parsed;
  const channel = early ? 'early' : 'regular';

  // Step 1: clean git tree on main.
  const branch = String(run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir, capture: true }) || '').trim();
  if (branch !== 'main') throw new Error(`Release must run on main (currently on ${branch || 'unknown'})`);
  const dirty = String(run('git', ['status', '--porcelain'], { cwd: repoDir, capture: true }) || '').trim();
  if (dirty) throw new Error('Git working tree is not clean');
  const source = () => releaseConfig.revision(String(run('git', ['rev-parse', '--verify', 'HEAD'], { cwd:repoDir, capture:true })).trim());
  const expectedRevision = source();
  if (!expectedRevision) throw new Error('Cannot identify release commit');

  // Step 2: refuse before building if owner config or credentials/keys are missing.
  const cfg = loadOwnerConfig(appDir, env, fsImpl);
  if (!parsed.win && !noBuild && !(env.APPLE_KEYCHAIN_PROFILE || env.EPOCH_NOTARY_PROFILE || env.DOT_NOTARY_PROFILE || (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) || (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER))) {
    throw new Error('Release needs Apple notarization credentials');
  }
  const privKey = loadSigningKey(env, cfg.updateKey, fsImpl);
  if (github !== (cfg.updateFeed === releaseConfig.GITHUB_FEED))
    throw new Error('Use the regular GitHub feed for --github, and Blob for legacy releases');
  if (!github && !env.BLOB_READ_WRITE_TOKEN) throw new Error('BLOB_READ_WRITE_TOKEN is required');
  if (!github && !early && !parsed.win) {
    if (!envFirst(env, 'EPOCH_SITE_DIR', 'DOT_SITE_DIR')) throw new Error('EPOCH_SITE_DIR is required');
    if (!envFirst(env, 'EPOCH_SECRET_DIR', 'DOT_SECRET_DIR')) throw new Error('EPOCH_SECRET_DIR is required');
  }

  const version = JSON.parse(fsImpl.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid package.json version');
  const dist = path.join(appDir, 'dist');
  const feed = cfg.updateFeed;
  function target(win, arch) {
    const suffix = win ? 'win-x64' : arch, platform = win ? 'win32' : 'darwin';
    const manifest = c => `epoch-update-${c === 'early' ? 'early-' : ''}${suffix}.json`;
    const assetFile = win ? `Epoch-Browser-${version}-x64-setup.exe` : `Epoch-Browser-${version}-${arch}.zip`;
    const dmgFile = win ? null : `Epoch-Browser-${version}-${arch}.dmg`;
    return { win, arch, platform, manifest, assetFile, dmgFile };
  }
  const targets = github ? [target(false, 'arm64'), target(true, 'x64')] : [target(parsed.win, parsed.arch)];

  async function checkLiveAssets(checkExistence = false) {
    for (const { win, arch, platform, manifest, assetFile, dmgFile } of targets) {
      for (const liveChannel of ['regular', 'early']) {
        const url = new URL(manifest(liveChannel), releaseConfig.channelFeed(feed, liveChannel));
        const raw = await fetchJsonStrict(url.href, fetchImpl);
        if (!raw) continue;
        if (liveChannel === channel && !updates.newer(version, raw.version)) {
          throw new Error(`Version ${version} is not newer than live ${raw.version}`);
        }
        // Older regular Mac Blob manifests may be unsigned. Protect their asset names too.
        if (github || win || raw.sig !== undefined) {
          updates.validateFeedManifest(raw, version, { platform, arch, channel: liveChannel, updateKey: cfg.updateKey });
        }
        if (raw.version === version || raw.file === assetFile) {
          throw new Error(`Refusing to replace assets referenced by the live ${liveChannel} manifest`);
        }
      }
      if (!github && checkExistence) {
        for (const file of (win ? [assetFile] : [assetFile, dmgFile])) {
          if (await urlExists(new URL(file, feed).href, fetchImpl) && !replace) {
            throw new Error(`Asset ${file} already exists on feed; pass --replace to overwrite`);
          }
        }
      }
    }
  }
  if (!verifyOnly) await checkLiveAssets(true);
  if (replace) log('Using --replace: a CDN may serve the old bytes for up to 60 s.');

  // Step 3: build through dist path (unless --no-build), then verify app, DMG and baked epoch-release.json.
  if (!noBuild) for (const { win, arch } of targets) {
    run('npm', ['run', 'dist', '--', win ? '--win' : '--' + arch], { cwd: appDir, env });
  }
  fsImpl.mkdirSync(dist, { recursive: true });
  const stage = fsImpl.mkdtempSync(path.join(dist, '.release-'));
  const ready = [];
  try {
    return await prepare(0);
  } finally { fsImpl.rmSync(stage, { recursive: true, force: true }); }

  // Keep the Windows verifier's private installer alive until all uploads finish.
  async function prepare(index) {
    const { win, arch, platform, manifest, assetFile, dmgFile } = targets[index];
    const bundle = win ? path.join(dist, 'win-unpacked') : path.join(dist, arch === 'arm64' ? 'mac-arm64' : 'mac', 'Epoch Browser.app');
    if (!fsImpl.existsSync(bundle)) throw new Error(`Built app not found: ${bundle}`);
    const dmg = win ? null : path.join(stage, dmgFile);
    const resources = path.join(bundle, win ? 'resources' : 'Contents/Resources');
    const builtConfigPath = path.join(resources, releaseConfig.FILE);
    if (!fsImpl.existsSync(builtConfigPath)) throw new Error('Built bundle is missing epoch-release.json');
    let builtCfg;
    try { builtCfg = releaseConfig.validate(JSON.parse(fsImpl.readFileSync(builtConfigPath, 'utf8'))); }
    catch { throw new Error('Built bundle has invalid epoch-release.json'); }
    if (!releaseConfig.hasAllFields(builtCfg)) throw new Error('Built bundle epoch-release.json is missing required fields');

    const packaged = JSON.parse(require('@electron/asar').extractFile(path.join(resources, 'app.asar'), 'package.json'));
    const builtVersion = win ? packaged.version : run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(bundle, 'Contents/Info.plist')], { capture: true });
    if (packaged.version !== version || String(builtVersion).trim() !== version) throw new Error('Built bundle version does not match release version');
    if (releaseConfig.revision(packaged.epochRevision) !== expectedRevision || source() !== expectedRevision)
      throw new Error('Built app does not match the current release commit. Rebuild from clean main.');
    if (builtCfg.updateFeed !== cfg.updateFeed || builtCfg.updateKey !== cfg.updateKey) {
      throw new Error('Built bundle updateFeed or updateKey does not match owner config');
    }

    const assetPath = path.join(win ? dist : stage, assetFile);
    if (!win) {
      run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { cwd: appDir });
      run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', bundle], { cwd: appDir });
      run('/usr/bin/xcrun', ['stapler', 'validate', bundle], { cwd: appDir });
      if (!fsImpl.existsSync(path.join(dist, dmgFile))) throw new Error(`DMG not found: ${dmgFile}`);
      fsImpl.copyFileSync(path.join(dist, dmgFile), dmg);
      run('/usr/bin/xcrun', ['stapler', 'validate', dmg], { cwd: appDir });
      run('/usr/bin/ditto', ['-c', '-k', '--keepParent', bundle, assetPath], { cwd: appDir });
    }

    // Step 4: check the exact installer we'll sign. The setup wrapper itself is
    // a 32-bit process, so check the x64 app inside it, including --no-build.
    const assetBytes = fsImpl.readFileSync(assetPath);
    if (!assetBytes.length || assetBytes.length > 768 * 1024 * 1024) throw new Error('Invalid update asset size');
    if (win) return require('../build/verify-windows').withVerifiedInstaller(bundle, assetFile, assetBytes, signedRelease, opts.archiveTools);
    return signedRelease(assetPath);

    async function signedRelease(verifiedPath) {
      let vmp = false;
      try { vmp = JSON.parse(fsImpl.readFileSync(path.join(resources, 'epoch-vmp.json'), 'utf8')).vmp === true; } catch {}
      const meta = { platform, arch, channel, version, file: assetFile, sha512: digest(assetBytes, 'sha512'), vmp, notes };
      meta.sig = updates.signManifest(meta, privKey);
      updates.validateFeedManifest(meta, '0.0.0', { platform, arch, channel, updateKey: cfg.updateKey });
      const assets = [fileInfo(verifiedPath, assetBytes)];
      if (!win) {
        const dmgBuf = fsImpl.readFileSync(dmg);
        if (!dmgBuf.length) throw new Error('Empty DMG');
        const image = fileInfo(dmg, dmgBuf);
        assets.push(image);
        if (github || early) {
          meta.dmgSha256 = image.sha256;
          meta.dmgSig = crypto.sign(null, dmgProofPayload(meta), privKey).toString('base64');
          verifyDmgProof(meta, dmgBuf, privKey);
        }
      }
      const manifestName = manifest(channel);
      const manifestPath = path.join(stage, manifestName);
      const data = Buffer.from(JSON.stringify(meta, null, 2) + '\n');
      fsImpl.writeFileSync(manifestPath, data, { flag: 'wx' });
      ready.push({ meta, assets, manifest: fileInfo(manifestPath, data), win, arch, dmgFile });
      return index + 1 < targets.length ? prepare(index + 1) : finish();
    }
  }

  function fileInfo(filename, bytes) {
    return { name: path.basename(filename), path: filename, size: bytes.length, sha256: digest(bytes) };
  }

  async function finish() {
    if (github) {
      // Nothing externally visible until both builds have passed the same checks.
      const files = [...ready.flatMap(r => r.assets), ...ready.map(r => r.manifest)];
      const result = ready.map(r => r.meta);
      if (!verifyOnly) await checkLiveAssets(false);
      if (source() !== expectedRevision ||
          String(run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir, capture: true })).trim() !== 'main' ||
          String(run('git', ['status', '--porcelain'], { cwd: repoDir, capture: true }) || '').trim())
        throw new Error('Release checkout changed during verification');
      for (const f of files) {
        if (digest(fsImpl.readFileSync(f.path)) !== f.sha256) throw new Error('Release file changed: ' + f.name);
        if (f.name.endsWith('.json') || f.name.endsWith('.zip')) fsImpl.copyFileSync(f.path, path.join(dist, f.name));
        log(f.sha256 + '  ' + f.name);
      }
      if (verifyOnly) {
        log('Verified both local builds. No remote release checks or uploads.');
        return result;
      }
      const id = githubDraft({ run, repoDir, version, early, notes, expectedRevision, files });
      log('Verified GitHub draft ' + id + ' for ' + version + '. Stopped before publication.');
      return result;
    }

    // Step 5 (legacy Blob): upload zip, upload DMG, update/seal/push site vault, then upload manifest last.
    const { meta, assets, manifest, win, arch, dmgFile } = ready[0];
    const manifestName = manifest.name;
    const manifestPath = manifest.path;
    fsImpl.copyFileSync(manifestPath, path.join(dist, manifestName));
    if (!win) fsImpl.copyFileSync(assets[0].path, path.join(dist, assets[0].name));
    const liveUrl = new URL(manifestName, feed).href;
    const prefix = feedPrefix(feed);
    await checkLiveAssets(false);
    let assetUploaded = false;
    let manifestUploaded = false;
    try {
      blobPut(run, env, assets[0].path, prefix + assets[0].name, 60, replace);
      assetUploaded = true;
      if (!win) {
        const dmgBuf = fsImpl.readFileSync(assets[1].path);
        blobPut(run, env, assets[1].path, prefix + dmgFile, 60, replace);
        log(`Download size: ${formatMB(assets[0].size)} zip, ${formatMB(dmgBuf.length)} DMG. ${BLOB_FREE_NOTE}`);
        if (!early) {
          await updateSiteVault({ env, fsImpl, run, ask, log, cfg, arch, version, dmgFile, dmgBuf });
        }
      }
      blobPut(run, env, manifestPath, prefix + manifestName, 60);
      manifestUploaded = true;
    } catch (err) {
      if (!manifestUploaded) {
        const resume = buildResumeCommand({ win, early, arch, notes, replace: replace || assetUploaded });
        log(`Manifest was not uploaded. Resume with: ${resume}`);
      }
      throw err;
    }

    // Step 6: poll live manifest until sha512 matches (up to 3 minutes).
    await pollLiveManifest(liveUrl, meta.sha512, { ...opts, fetch: fetchImpl });
    log(`Release ${version} (${channel}, ${arch}) is live.`);
    return meta;
  }
}

module.exports = { runRelease, keygen, promote, parseReleaseArgs, pollLiveManifest, buildResumeCommand, BLOB_FREE_NOTE };

if (require.main === module) {
  runRelease().catch(e => { console.error(e && e.message ? e.message : e); process.exitCode = 1; });
}
