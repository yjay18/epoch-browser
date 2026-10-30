// Shared names and help for the bar and the model's command index.
'use strict';
const DotCommands = Object.freeze([
  { c: '/start', d: 'Start page settings', secret: true },
  { c: '/space delete', d: 'Delete a space', opt: 'space', secret: true, changes: true },
  { c: '/teach', d: 'Teach Dot · Record steps to make a reusable task', secret: true },
  { c: '/run', d: 'Run a routine', arg: 'routine', secret: true },
  { c: '/reader', d: 'Reader mode', secret: true },
  { c: '/translate', d: 'Translate this page', opt: 'language', secret: true },
  { c: '/sidebar', d: 'Show or hide the sidebar', changes: true },
  {
    c: '/new',
    d: 'Open a new tab'
  },
  {
    c: '/close',
    d: 'Close this tab',
    changes: true
  },
  {
    c: '/reload',
    d: 'Reload this page'
  },
  // the tab pass (ARCHITECTURE.md 27.10): commands that close tabs or open a window ask first when the agent runs them
  {
    c: '/close others',
    d: 'Close other tabs',
    changes: true
  },
  {
    c: '/close right',
    d: 'Close tabs to the right',
    changes: true
  },
  {
    c: '/tabs',
    d: 'Search open tabs',
    opt: 'text'
  },
  {
    c: '/pin',
    d: 'Pin this tab'
  },
  {
    c: '/unpin',
    d: 'Unpin this tab'
  },
  {
    c: '/mute',
    d: 'Mute this tab'
  },
  {
    c: '/unmute',
    d: 'Unmute this tab'
  },
  {
    c: '/duplicate',
    d: 'Duplicate this tab'
  },
  {
    c: '/group',
    d: 'Group the tabs that match, or this tab',
    opt: 'tabs'
  },
  {
    c: '/ungroup',
    d: 'Ungroup this tab’s group, or one by name',
    opt: 'group'
  },
  {
    c: '/move window',
    d: 'Move this tab to a new window',
    changes: true,
    secret: true // the owner's own: a task's tab is busy, and a window is the owner's to open (as /incognito)
  },
  // pass D1 (ARCHITECTURE.md 25.2)
  {
    c: '/incognito',
    d: 'Open an incognito window',
    secret: true
  },
  {
    c: '/split',
    d: 'Show this tab beside another',
    opt: 'tab',
    changes: true
  },
  {
    c: '/pip',
    d: 'Picture in picture for this video'
  },
  {
    c: '/print',
    d: 'Print this page',
    secret: true
  },
  {
    c: '/pdf',
    d: 'Save this page as a PDF',
    secret: true
  },
  {
    c: '/home',
    d: 'Back to the start page'
  },
  {
    c: '/watch',
    d: 'Pick a page value to watch',
    opt: 'note'
  },
  {
    c: '/widget',
    d: 'Create an AI widget',
    arg: 'idea',
    changes: true
  },
  {
    c: '/dash',
    d: 'Build a dashboard with AI',
    arg: 'goal',
    changes: true
  },
  {
    c: '/undo dashboard',
    d: 'Undo the last dashboard change',
    changes: true
  },
  {
    c: '/dash new',
    d: 'Create an empty dashboard',
    arg: 'name',
    changes: true
  },
  {
    c: '/look',
    d: 'Change the look',
    arg: 'change',
    changes: true
  },
  {
    c: '/ask',
    d: 'Ask about this page',
    arg: 'question'
  },
  {
    c: '/do',
    d: 'Run a task',
    arg: 'task'
  },
  {
    c: '/lab',
    d: 'Lab · Run code and work with files',
    arg: 'task'
  },
  {
    c: '/files',
    d: 'Open workspace files'
  },
  {
    c: '/tldr',
    d: 'Summarize this page'
  },
  {
    c: '/history',
    d: 'Search history',
    opt: 'text'
  },
  {
    c: '/downloads',
    d: 'Show downloads'
  },
  {
    c: '/space',
    d: 'Switch space',
    opt: 'name'
  },
  {
    c: '/space new',
    d: 'Add a space to this profile',
    arg: 'name',
    changes: true
  },
  {
    c: '/space rename',
    d: 'Rename the current space',
    arg: 'name',
    changes: true
  },
  {
    c: '/block',
    d: 'Toggle blocking for this site',
    changes: true
  },
  {
    c: '/model',
    d: 'Choose the AI provider and model',
    opt: 'provider model',
    changes: true
  },
  {
    c: '/key',
    d: 'Add or replace the API key for the current provider',
    secret: true
  },
  {
    c: '/key clear',
    d: 'Remove the API key',
    secret: true
  },
  {
    c: '/chat',
    d: 'Chat beside this page'
  },
  { c: '/resume', d: 'Resume a past session' },
  {
    c: '/ghosts',
    d: 'Ghost tabs · Background tabs where agents work for you'
  },
  {
    c: '/pause',
    d: 'Pause the agent'
  },
  {
    c: '/see',
    d: 'Show the agent what I do'
  },
  {
    c: '/usage',
    d: 'Show AI spending'
  },
  {
    c: '/bookmarks',
    d: 'Open bookmarks',
    opt: 'text'
  },
  {
    c: '/import',
    d: 'Import browser data',
    secret: true
  },
  {
    c: '/settings',
    d: 'Open settings'
  }
]);
if (typeof module !== 'undefined') module.exports = DotCommands;
