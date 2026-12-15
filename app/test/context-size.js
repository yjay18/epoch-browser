'use strict';
const before = require('./context-before5c.json'),
  skills = require('../skills');
function measure(P) {
  const plugins = require('../plugins'),
    F = require('../plugin-format'),
    s = plugins.of(P);
  const context = JSON.stringify({
    selectedTheme: s.data.theme,
    plugins: s
      .list()
      .filter(p => p.enabled && !p.provides.includes('skill'))
      .map(p => ({ id: p.id, provides: p.provides, surfaces: Object.keys(p.entries?.skin || {}) })),
    knownTokens: F.TOKENS
  });
  const session = skills.session(P),
    messages = [{ role: 'user', content: 'Hello' }];
  const chat = {
    model: 'claude-haiku-5-5',
    max_tokens: 8192,
    system: session.system,
    messages,
    stream: true,
    tools: skills.TOOLS,
    tool_choice: { type: 'auto' }
  };
  const run = {
    model: 'claude-sonnet-5-5',
    max_tokens: 16000,
    system: session.system,
    messages: [
      {
        role: 'user',
        content:
          'Goal: Find the headline\n\nThe tab is empty; navigate first. You work in a ghost tab: a hidden tab the user can watch and take over.'
      }
    ],
    tools: skills.TOOLS,
    tool_choice: { type: 'auto' },
    output_config: { effort: 'medium' }
  };
  const bytes = x => Buffer.byteLength(JSON.stringify(x));
  return {
    chat: {
      before: bytes({
        ...chat,
        system:
          before.chatSystem +
          '\nYou may use change_look when the user explicitly asks to change Epoch. Public look context: ' +
          context,
        tools: before.chatTools
      }),
      after: bytes(chat)
    },
    do: { before: bytes({ ...run, system: before.runSystem, tools: before.runTools }), after: bytes(run) }
  };
}
module.exports = { measure };
