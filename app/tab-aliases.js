// Owner words only: these aliases never come from page content or model tool arguments.
'use strict';
const ALIASES = [
  { names: ['anthropic', 'claude'], hosts: ['claude.com', 'claude.ai', 'anthropic.com'] },
  { names: ['openai', 'codex', 'chatgpt'], hosts: ['openai.com', 'chatgpt.com'] },
  { names: ['command code', 'commandcode'], hosts: ['commandcode.ai'] },
  { names: ['opencode'], hosts: ['opencode.ai'] },
  { names: ['gemini', 'google ai'], hosts: ['aistudio.google.com', 'gemini.google.com'] }
];
const words = value => String(value || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const phrase = (text, name) => name.length > 0 && (' ' + text.join(' ') + ' ').includes(' ' + name.join(' ') + ' ');
function ownerNames(text, tab, groupName = '') {
  const owner = words(String(text || '').replace(/\b(?:all (?:my |these )?tabs|these tabs|open tabs)\b/gi, '')), title = words(tab.title);
  let host;
  try { host = new URL(tab.url).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, ''); } catch { return false; }
  const group = words(groupName);
  if (group.length && ['tab group', 'group', 'tabs'].some(s => phrase(owner, [...group, ...words(s)]))) return true;
  const hosts = String(text || '').toLowerCase().match(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) || [];
  if (hosts.includes(host) || hosts.includes('www.' + host)) return true;
  const domain = require('./agent').siteOf(tab.url).split('.');
  // Public suffix labels alone (com, co, uk) do not identify the owner's site.
  if (domain[0] && /\p{L}/u.test(domain[0]) && owner.includes(domain[0])) return true;
  for (let i = 0; i < title.length; i++) {
    if (/\p{L}/u.test(title[i]) && owner.includes(title[i])) return true;
    let joined = title[i];
    for (let j = i + 1; j < title.length; j++) {
      joined += title[j];
      if (/\p{L}/u.test(joined) && owner.includes(joined)) return true;
    }
  }
  return ALIASES.some(a => a.hosts.some(h => host === h || host.endsWith('.' + h)) && a.names.some(n => phrase(owner, words(n))));
}
module.exports = { ALIASES, ownerNames };
