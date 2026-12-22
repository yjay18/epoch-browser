// Shared names and help for the bar and the model's command index.
'use strict';
const epochMac = (typeof process !== 'undefined' ? process.platform : (window.epoch?.platform || window.epochInternal?.platform)) === 'darwin';
const EpochCommands = [
  { c: '/feedback', d: 'Send feedback', secret: true, group: 'Help', feedback: true },
  { c: '/tour', d: 'Take the tour', secret: true, group: 'Help' },
  { c: '/new doc', d: 'New doc', secret: true },
  { c: '/reading save', d: 'Save to reading list', secret: true, shortcut: 'CmdOrCtrl+Shift+D', group: 'Reading' },
  { c: '/reading list', d: 'Reading list', secret: true },
  { c: '/tasks', d: 'Task manager', secret: true },
  { c: '/recall', d: 'Recall · Search pages you read', opt: 'text', secret: true },
  { c: '/rewrite', d: 'Rewrite with AI', secret: true, shortcut: 'CmdOrCtrl+J', group: 'Page' },
  { c: '/ask space', d: 'Ask about this space', arg: 'question', secret: true },
  { c: '/summarise video', d: 'Summarise video', secret: true },
  { c: '/shortcuts', d: 'Keyboard shortcuts', secret: true, shortcut: 'CmdOrCtrl+/' , group: 'Help' },
  { c: '/location', d: 'Open location', secret: true, shortcut: 'CmdOrCtrl+L' },
  { c: '/back', d: 'Back', secret: true, shortcut: epochMac ? 'CmdOrCtrl+[' : 'Alt+Left', shortcutFallback: true, group: 'Page' },
  { c: '/forward', d: 'Forward', secret: true, shortcut: epochMac ? 'CmdOrCtrl+]' : 'Alt+Right', shortcutFallback: true, group: 'Page' },
  { c: '/find', d: 'Find in page', secret: true, shortcut: 'CmdOrCtrl+F', group: 'Page' },
  { c: '/bookmark', d: 'Bookmark this page', secret: true, shortcut: 'CmdOrCtrl+D', group: 'Reading' },
  { c: '/copy link', d: "Copy this page's link", secret: true, shortcut: 'CmdOrCtrl+Shift+C', shortcutFallback: true, group: 'Tabs' },
  { c: '/previous tab', d: 'Previous recent tab', secret: true, shortcut: 'Ctrl+Tab', shortcutFallback: true, group: 'Tabs' },
  { c: '/next tab', d: 'Next recent tab', secret: true, shortcut: 'Ctrl+Shift+Tab', shortcutFallback: true, group: 'Tabs' },
  { c: '/reopen', d: 'Reopen closed tab', secret: true, shortcut: 'CmdOrCtrl+Shift+T', group: 'Tabs' },
  { c: '/zoom in', d: 'Zoom in', secret: true, shortcut: 'CmdOrCtrl+Plus', group: 'Page' },
  { c: '/zoom out', d: 'Zoom out', secret: true, shortcut: 'CmdOrCtrl+-', group: 'Page' },
  { c: '/zoom reset', d: 'Actual size', secret: true, shortcut: 'CmdOrCtrl+0', group: 'Page' },
  { c: '/fullscreen', d: 'Full screen', secret: true, shortcut: epochMac ? 'CmdOrCtrl+Ctrl+F' : 'F11', group: 'Page' },
  { c: '/devtools', d: 'Developer tools', secret: true, shortcut: 'CmdOrCtrl+Alt+I', group: 'Page' },
  { c: '/start', d: 'Start page settings', secret: true },
  { c: '/space delete', d: 'Delete a space', opt: 'space', secret: true, changes: true },
  { c: '/teach', d: 'Teach Epoch · Record steps to make a reusable task', secret: true },
  { c: '/run', d: 'Run a routine', arg: 'routine', secret: true },
  { c: '/reader', shortcut: 'CmdOrCtrl+Shift+R', group: 'Reading', d: 'Reader mode', secret: true },
  { c: '/translate', d: 'Translate this page', opt: 'language', secret: true },
  { c: '/sidebar', shortcut: 'CmdOrCtrl+Shift+S', group: 'View', d: 'Show or hide the sidebar', changes: true },
  {
    c: '/new', shortcut: 'CmdOrCtrl+T', group: 'Tabs',
    d: 'Open a new tab'
  },
  {
    c: '/new window', shortcut: 'CmdOrCtrl+N', shortcutFallback: true, group: 'Tabs',
    d: 'Open a new window',
    secret: true
  },
  { c: '/temporary', d: 'New temporary tab' }, // §189: its cookies and storage go when it closes
  { c: '/outline', d: 'Page outline' }, // §194: the page's headings; where you stopped
  { c: '/listen', d: 'Listen to the reading list' }, // §197: unread articles read aloud one after another
  { c: '/tile', d: 'Pin part of this page as a live tile', group: 'Page' }, // §198
  { c: '/present', d: 'Presentation mode' }, // §199: on by itself while a page here shares the screen
  { c: '/eyedropper', d: 'Pick a colour from the screen', group: 'Page' }, // §200
  { c: '/ruler', d: 'Measure part of this page', group: 'Page' }, // §200
  { c: '/collect', d: 'Collect these tabs into a note', group: 'Tabs' }, // §201
  {
    c: '/close', shortcut: 'CmdOrCtrl+W', group: 'Tabs',
    d: 'Close this tab',
    changes: true
  },
  {
    c: '/reload', shortcut: 'CmdOrCtrl+R', group: 'Page',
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
    c: '/print', shortcut: 'CmdOrCtrl+P', group: 'Page',
    d: 'Print this page',
    secret: true
  },
  {
    c: '/pdf',
    d: 'Save this page as a PDF',
    secret: true
  },
  {
    c: '/open file',
    d: 'Open a file',
    secret: true,
    win: true // §283: Windows only, where there is no File menu in a menu bar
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
  { c: '/rehearse', d: 'Plan a task, edit the steps, then run it', arg: 'task' }, // §206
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
    d: 'Downloads',
    shortcut: 'CmdOrCtrl+Shift+J'
  },
  {
    c: '/space',
    d: 'Switch space',
    opt: 'name'
  },
  {
    c: '/space new',
    d: 'Add a set of tabs',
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
    c: '/settings', shortcut: 'CmdOrCtrl+,', shortcutFallback: true,
    d: 'Open settings'
  },
  {c:'/capture',d:'Capture to inbox',secret:true},
  { c: '/captions', d: 'Live captions', secret: true, shortcut: 'CmdOrCtrl+Alt+Shift+C', group: 'Voice' },
  { c: '/meeting notes', d: 'Take meeting notes', secret: true, shortcut: 'CmdOrCtrl+Alt+Shift+N', group: 'Voice' },
  { c: '/notes', d: 'Notes', secret: true },
  ...['', ' mic', ' pip'].flatMap(mode => ['', 'constellation', 'glyph-rain', 'ink', 'kaleidoscope', 'liquid-metal', 'orbit', 'paradox', 'topography', 'tunnel', 'vinyl'].map(design => ({
    c: '/visualize' + mode + (design ? ' ' + design : ''),
    d: mode === ' mic' ? 'Visualize microphone audio' : mode === ' pip' ? 'Visualize tab audio in picture in picture' : 'Visualize tab audio', visualizer: true,
    secret: true, group: 'Voice',
    ...(!mode && !design ? { shortcut: 'CmdOrCtrl+Alt+V', shortcutFallback: true } : {})
  }))),
  { c: '/draw', d: 'Open your canvas', secret: true },
  { c: '/boards', d: 'Open your boards', secret: true },
  { c: '/meetings', d: 'Meeting notes', secret: true },
  { c: '/screenshot ask', d: 'Screenshot and ask', secret: true, shortcut: 'CmdOrCtrl+Alt+Shift+S', group: 'Page' },
  { c: '/screenshot page', d: 'Screenshot whole page', secret: true, group: 'Page' },
  { c: '/sketch', d: 'Sketch a change', secret: true, group: 'Page' },
  { c: '/art', d: 'Make art', secret: true },
  { c: '/describe images', d: 'Describe images on this page', secret: true },
  { c: '/talk', d: 'Talk to Epoch', secret: true, shortcut: 'Alt+Space', group: 'Voice' },
  { c: '/handsfree', d: 'Hands-free', secret: true, shortcut: 'Alt+Shift+Space', group: 'Voice' },
  { c: '/read aloud', d: 'Read aloud', secret: true, shortcut: 'CmdOrCtrl+Alt+R', group: 'Voice' },
  { c: '/schedules', d: 'Schedules', category: 'AI', secret: true },
  { c: '/extensions', d: 'Extensions', secret: true },
  { c: '/restyle', d: 'Restyle this page', opt: 'change', secret: true }
];
const AI_COMMANDS = new Set('/model|/key clear|/files|/watch|/dash new|/rewrite|/ask space|/summarise video|/teach|/run|/translate|/ask|/do|/tldr|/chat|/ghosts|/pause|/see|/usage|/key|/captions|/meeting notes|/screenshot ask|/sketch|/art|/describe images|/talk|/handsfree|/schedules|/restyle|/rehearse|/widget|/dash|/look|/lab|/skills|/memory'.split('|'));
for (const row of EpochCommands) if (AI_COMMANDS.has(row.c)) row.ai = true;
Object.defineProperty(EpochCommands, 'available', { value: (on, feedback = false) => EpochCommands.filter(row => (!['/lab', '/files'].includes(row.c) || (typeof process !== 'undefined' ? process.platform : (window.epoch?.platform || window.epochInternal?.platform)) !== 'win32') && (on || !row.ai) && (!row.feedback || feedback)) });
Object.freeze(EpochCommands);
if (typeof module !== 'undefined') module.exports = EpochCommands;
