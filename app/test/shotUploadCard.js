// §324: the outside-agent upload card in both themes, with synthetic paths; runs only via EPOCH_SHOT_PASSES=passUploadCard.
'use strict';
module.exports = async ({ p, profile, until, shoot, sleep, settle, shell }) => {
  const main = require('../main'), plugins = require('../plugins').of(profile), theme = plugins.data.theme;
  const S = code => shell.executeJavaScript(code);
  const files = ['01-home.png (1.2\u00a0MB)', '02-search.png (986\u00a0KB)', '03-detail.png (1.1\u00a0MB)'].map(f => '/Users/sample/Pictures/App Store/6.7-inch/' + f);
  let pending, stop;
  try {
    await until('consent module', () => S('!!window.epochConsent'));
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      stop = new AbortController();
      pending = main.promptIn(profile, { kind: 'mcp-upload', origin: 'Claude Code', text: ['wants to upload 3 files to https://appstoreconnect.apple.com. Allow?', ...files].join('\n'),
        choices: [{ id: 'once', label: 'Allow once' }, { id: 'always', label: 'Always allow /Users/sample/Pictures/App Store/6.7-inch' }, { id: 'deny', label: 'Deny' }],
        safe: 'expired' }, { timeoutMs: 0, signal: stop.signal });
      await until('upload card', () => S(`window.epochConsent.open() && document.querySelector('#prompt[data-kind="mcp-upload"]')?.hidden === false`));
      await sleep(settle); await shoot(p + 'upload-card-' + mode);
      stop.abort(); await pending; pending = null;
    }
  } finally {
    if (pending) { stop.abort(); await pending; }
    plugins.configure({ theme });
  }
};
