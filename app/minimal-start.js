// Fresh-install choice, sampled before migration creates a profile. No separate first-run setting is needed.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const isFreshInstall = root => !fs.existsSync(path.join(root, 'Profiles')) && !fs.existsSync(path.join(root, 'profiles.json')) && !require('./migrate').hasLegacy(root);
async function show(prompt) {
  const choice = await prompt({ kind: 'minimal-start', origin: 'Dot', text: 'Start minimal or with AI',
    choices: [{ id: 'minimal', label: 'Minimal' }, { id: 'ai', label: 'With AI' }], safe: 'ai' }, { timeoutMs: 0 });
  if (choice === 'minimal') require('./settings-store').shared.set('aiFeatures', { enabled: false });
  return choice;
}
module.exports = { isFreshInstall, show };
