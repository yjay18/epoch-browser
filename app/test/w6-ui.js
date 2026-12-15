// Plain Node: disposable profiles, actual import controls and the consent card's shared decisions.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const chromium = require('../importers/chromium'), samples = require('../pages/import-samples'), consent = require('../shell/consent-sheet');
(async () => {
  const fx = require('../importers/fixture').fixture({ extensionStates: true, repeatedHistory: true });
  try {
    for (const browserId of ['chrome', 'edge', 'brave', 'arc', 'helium']) {
      const p = await chromium.preview({ browserId, profilePath: fx.profile });
      const enabled = Object.fromEntries(p.samples.extensions.map(r => [r.id[0], r.enabled]));
      assert.deepEqual(enabled, { a: true, c: false, d: false, e: false, f: true, g: true, h: false }, browserId + ' uses the shared Chromium keys');
      assert.equal(p.counts.history, 9, 'deduplication does not change import counts');
      assert.deepEqual(p.samples.history.map(r => r.title), ['News', 'Another page', 'Old page'], 'sample scans beyond repeats before applying its limit');
      assert.equal(p.samples.extensions[0].name, 'Fixture extension', 'Preferences metadata survives Secure Preferences merge');
    }
    const row = JSON.parse(fs.readFileSync(path.join(fx.profile, 'Secure Preferences'), 'utf8'));
    row.extensions.settings[fx.extensionId] = { state: 0, disable_reasons: [] };
    fs.writeFileSync(path.join(fx.profile, 'Secure Preferences'), JSON.stringify(row));
    assert.equal((await chromium.preview({ browserId: 'chrome', profilePath: fx.profile })).samples.extensions[0].enabled, false);
    for (const [settings, enabled] of [[{}, true], [{ disable_reasons: null }, false], [{ state: 1, disable_reasons: 0 }, true]]) {
      row.extensions.settings[fx.extensionId] = settings;
      fs.writeFileSync(path.join(fx.profile, 'Secure Preferences'), JSON.stringify(row));
      assert.equal((await chromium.preview({ browserId: 'chrome', profilePath: fx.profile })).samples.extensions[0].enabled, enabled);
    }
  } finally { fx.cleanup(); }
  assert.deepEqual(consent.permissions('add to Epoch? It can read and change everything on every site, including your sign-in cookies'), ['Read and change everything on every site', 'Read your sign-in cookies']);
  assert.deepEqual(consent.permissions('add to Epoch? It can read and change a.test, b.test, including their sign-in cookies'), ['Read and change a.test, b.test', 'Read their sign-in cookies']);
  assert.deepEqual(consent.permissions('add to Epoch? It needs no access to sites'), ['Needs no access to sites']);
  assert.equal(consent.needsSheet({ kind: 'extension', choices: [{ id: 'add' }] }, 10, 400), true);
  assert.equal(consent.needsSheet({ kind: 'permission' }, 401, 400), true);
  assert.equal(consent.needsSheet({ kind: 'permission' }, 400, 400), false);
  assert.deepEqual(samples.describe('cards', { last4: '424242420657', brand: 'Visa', expMonth: 4, expYear: 2030 }), { title: '•••• 0657', detail: 'Visa · 04/2030' });
  assert.deepEqual(samples.distinct([{ url: 'https://a.test/', title: 'One' }, { url: 'https://a.test/', title: 'Two' }, { url: 'https://a.test/other', title: 'one' }, { url: 'https://b.test/', title: 'One' }]).map(r => r.url), ['https://a.test/', 'https://b.test/']);
  await require('./wave3-ui')({ verify: ({ cat }) => {
    assert.equal(cat('history').querySelector('.samples').children.length, 2);
    assert.deepEqual(cat('extensions').querySelectorAll('.sample-badge').map(n => n.textContent), ['Off', 'On']);
    assert.ok(!cat('extensions').textContent.includes('On in Epoch after you approve'));
    assert.equal(cat('bookmarks').querySelector('.sample-title').textContent, 'Docs');
    assert.equal(cat('bookmarks').querySelector('.sample-detail').textContent, 'Bookmarks bar · docs.test');
    for (const name of ['bookmarks', 'history', 'searchEngines']) assert.ok(!cat(name).querySelector('.samples').textContent.includes('https://'));
  } });
  const masks = require('../data/consent-symbols.json'), picker = require('../pages/panel-presets'); picker.addMasks(masks);
  assert.ok(picker.symbol('consent-extension').includes('<circle') && !picker.symbol('consent-extension').includes('<path'));
  require('./w6-consent-dom')();
  console.log('w6-ui self-check ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
