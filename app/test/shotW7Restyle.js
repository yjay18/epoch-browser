// Two command-catalogue scenes; no Send, provider call or page action.
'use strict';
module.exports = async ({ p, profile, S, until, shoot, sleep, settle }) => {
  const looks = require('../plugins').of(profile), theme = looks.data.theme, input = await S('cmd.value');
  try {
    for (const mode of ['dark', 'light']) {
      looks.configure({ theme: 'dot-' + mode });
      await until('W7 restyle command theme', () => S(`document.documentElement.dataset.epochTheme==='dot-${mode}'`));
      await S("focusCmd('/restyle');true");
      await until('W7 restyle command row', () => S("!menu.hidden && menu.textContent.includes('Restyle this page')"));
      await sleep(settle); await shoot(p + 'w7-restyle-command-' + mode);
    }
  } finally {
    await S(`closeMenu();cmd.value=${JSON.stringify(input)};true`).catch(() => {}); looks.configure({ theme });
  }
};
