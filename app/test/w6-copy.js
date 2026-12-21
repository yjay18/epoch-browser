// Copy contract only. Runtime behavior remains covered by the surface-specific checks.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const removed = {
  'shell/performance-choices.js': ['Below what Epoch uses now', 'Turn on Limit RAM', 'Turn on Limit background CPU', 'Turn on Sleep unused tabs'],
  'pages/schedules-panel.html': ['Runs only while Epoch is open', 'Or ask chat:', 'Test the draft before saving.', 'scheduleConfirmNote'],
  'pages/schedules-panel.js': ['Uses the saved version.', 'Recent runs stay in Runs.'],
  'pages/chat-schedules.js': ['card.note', 'Suggested from page content', 'check before saving'],
  'schedules-chat.js': ['const NOTE', 'note: NOTE', 'Suggested from page content'],
  'pages/ai-settings.js': ['Add a key to choose models', 'Stars appear first', 'Prices are input / output', 'Estimated price', 'From provider', 'Refresh to load models'],
  'pages/settings.html': ['modeNote', 'Off uses free models', 'mediaProvider', 'mediaSampleCost', 'Keeps saved files'],
  'pages/settings.js': ['modeNote'],
  'pages/settings-groups.js': ['Choose voices and models for speech and images.'],
  'pages/media-settings.js': ['mediaProvider', 'mediaSampleCost', 'Mac voices are free.', 'per sample.'],
  'pages/media-listen-settings.js': ['Captions stay in memory'],
  'pages/media-image-settings.js': ['Private pages are never sent.', 'estimates shown before each request'],
  'pages/media-voice-settings.js': ['Any model, your tools', 'Fastest, OpenAI only'],
  'pages/chat-voice-host.js': ['Any model, your tools', 'Fastest, OpenAI only'],
  'pages/art.html': ['id="estimate"', 'Saved in this profile', 'Epoch style is made locally.', 'A quiet orange moon above a cream sea'],
  'pages/art.js': ["$('estimate')", 'uses your OpenAI key', 'art-caption'],
  'pages/image-edit.html': ['Open an image from its menu', 'Upscale asks for twice the detail.'],
  'pages/image-edit.js': ['Local tools only in private windows'],
  'pages/import.js': ['On in Epoch after you approve'],
  'pages/downloads.html': ['Recent files from this profile'],
  'shell/captions.js': ['Let others know'],
  'shell/voice-pill.js': ['Esc to cancel', 'Release to send', "show(text, 'Understood')"],
  'shell/read-player.js': ['Play to start', 'costCopy'],
  'read-aloud.js': ['Mac voice is free', 'costCopy']
};
for (const [file, texts] of Object.entries(removed)) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const text of texts) assert.ok(!source.includes(text), `${file} still contains ${text}`);
  assert.ok(!/About[^\n]*est\./.test(source), `${file} duplicates estimate wording`);
}
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
for (const id of ['opTransfer','opExportCsv','opClearTransferred']) {
  const button = source('pages/settings.html').split('id="'+id+'"')[1].split('>')[0];
  assert.match(button,/\bhidden\b/,'owner confirmation actions start hidden');
}
for (const file of ['pages/chat.js','pages/settings.js','shell/shell.js','autofill.js','owner-fill.js','wallet.js']) {
  assert.doesNotMatch(source(file),/Keychain locked|key saved to Keychain|Not saved: the macOS Keychain/);
}
assert.ok(source('pages/chat-schedules.js').includes("'From page content'"));
assert.ok(source('pages/art.js').includes('Make 2 · est. $'));
assert.ok(source('pages/ai-settings.js').includes('ai-catalog-status'));
assert.ok(source('pages/chat-context.js').includes('Earlier steps summarized to keep going'));
assert.ok(source('shell/captions.js').includes("cost.textContent='Copied'"));
assert.ok(source('shell/voice-pill.js').includes('r.summary || r.answer || r.message'));
assert.match(source('shell/performance-choices.css'), /\.performance-choices\[hidden\]\s*\{ display:none/);
assert.match(source('pages/chat-voice.css'), /button\[hidden\]\s*\{ display:none/);
assert.match(source('pages/media-settings.css'), /button\[hidden\]\s*\{ display:none/);
console.log('W6 copy self-check ok · no helper copy, retained statuses and hidden unavailable options');
