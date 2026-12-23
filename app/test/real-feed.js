// Run by hand after a release is published; never part of the test gate, because it needs the real network.
// Epoch's own network code and updater read the live feed and download both updates in a hidden Electron with a throwaway
// profile. curl and plain Node treat a redirect differently, so they cannot show that a published update arrives.
//   test/electron-lock.sh ./node_modules/.bin/electron test/real-feed.js 0.2.1
// Area: build-install. Contract: ARCHITECTURE.md 455.
'use strict';
const { app } = require('electron'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = path.join(os.tmpdir(), 'epoch-real-feed'), want = process.argv[2];
fs.rmSync(dir, { recursive: true, force: true }); // Chromium writes here until the very end, so the next run clears it
app.setPath('userData', dir); app.setActivationPolicy?.('prohibited'); app.dock?.hide();
app.whenReady().then(async () => {
  assert.match(want || '', /^\d+\.\d+\.\d+$/, 'name the version you published');
  require('../http').install();
  const { requestFeed } = require('../updates'), { GITHUB_FEED } = require('../release-config');
  for (const platform of ['arm64', 'win-x64']) {
    const meta = await requestFeed(`epoch-update-${platform}.json`, GITHUB_FEED, 16384, true);
    assert.equal(meta.version, want);
    const file = await requestFeed(meta.file, GITHUB_FEED, 768 * 1024 * 1024);
    assert.equal(crypto.createHash('sha512').update(file).digest('hex'), meta.sha512);
    console.log(`${meta.file}: ${file.length} bytes, checksum matches`);
  }
  console.log('real feed ok');
}).then(() => app.exit(), e => { console.error(e); app.exit(1); });
