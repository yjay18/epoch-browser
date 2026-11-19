// Fresh-install detection, sampled before migration creates a profile. Legacy upgrades never show welcome.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const isFreshInstall = root => !fs.existsSync(path.join(root, 'Profiles')) && !fs.existsSync(path.join(root, 'profiles.json')) && !require('./migrate').hasLegacy(root);
module.exports = { isFreshInstall };
