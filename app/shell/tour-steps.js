// Tour content is data. Routes only navigate; targets name stable hooks on real controls.
'use strict';
(function (root) {
  const step = (target, title, text, ai = false, route = 'shell', placement = 'bottom') => Object.freeze({ target, title, text, ai, route, placement });
  const quick = [
    step('address', 'Address and search', 'Type an address or search the web. Use bangs such as !w to search Wikipedia.'),
    step('tabs', 'Tabs', 'New tab and ⌘T open Home in a new tab. Ctrl+Tab switches tabs in recent order.'),
    step('space', 'Home and spaces', 'Click the space name to return Home. The spaces button beside it switches your tab sets.'),
    step('address', 'Notes and drawing', 'Type /notes for Notes, or /draw for a drawing canvas.'),
    step('sidebar', 'Sidebar', 'Keep Notes and web panels beside your page. The Sidebar button shows or hides them.'),
    step('shield', 'Site settings', 'The shield shows blocking and site switches. This page is a built in example.', false, 'shield')
  ];
  const ai = [
    step('ask', 'Ask mode', 'Switch to Ask in the bar to send a question to Chat. Addresses and commands still work.', true),
    step('chat', 'Chat', 'Open Chat for a conversation. Epoch stores keys on this device. Requests go to the provider you chose.', true),
    step('ghosts', 'Ghost tabs', 'Agents work in background tabs. You approve steps that need consent, including sensitive access and irreversible actions.', true),
    step('commands', '/do and page tools', 'Use /do for browser tasks. Screenshot and ask lets you ask about an image of the page.', true),
    step('ai-settings', 'Settings › AI', 'Choose providers and models in Settings › AI. Set spending limits in Settings › Usage › Spending.', true, 'ai', 'right')
  ];
  const end = step('commands', 'Take the tour again', 'Type /tour, use Take the tour in Settings › About, or open Help › Take the tour.');
  const restyle = step('address', 'Restyle a page', 'Try /restyle make this page dark with bigger text. This page and its new look are a built in example.', true, 'restyle', 'bottom-end');
  const commands = step('commands', 'Commands and shortcuts', 'The / button lists commands. ⌘/ opens Keyboard shortcuts.');
  const steps = enabled => [...quick, ...(enabled ? [restyle] : []), commands, ...(enabled ? ai : []), end];
  const model = { steps };
  if (typeof module !== 'undefined') module.exports = model;
  else root.EpochTour = model;
})(typeof window === 'undefined' ? globalThis : window);
