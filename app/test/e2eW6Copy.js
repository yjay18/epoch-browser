// Existing hidden fixture windows only. No model calls or owner data.
'use strict';
module.exports = async ({ check, until, tabs, loaded }) => {
  const previous = tabs.activeId(); let settings, chat;
  try {
    settings = tabs.openSettings(); await loaded(settings); const I = code => tabs.wcOf(settings).executeJavaScript(code);
    await until(() => I("!!window.EpochAISettings && !!document.querySelector('#media-voice [data-engine]')"));
    await I("openSettingsSection('media');true");
    check('W6 Copy voice and images has labels without helper lines', await I("!document.querySelector('#s-media .section-summary, #s-media small, #mediaProvider, #mediaSampleCost') && !/Captions stay in memory|Private pages are never sent|estimates shown before/.test(document.getElementById('s-media').textContent) && !!document.querySelector('label[for=imageModel]') && !!document.getElementById('notesSaveTranscript')"));
    await I("openSettingsSection('ai');true");
    check('W6 Copy AI keeps freshness without explanatory copy', await I("!document.getElementById('modeNote') && !/Stars appear first|Off uses free models|Prices are input \\/ output/.test(document.getElementById('s-ai').textContent) && !!document.querySelector('#aiDefaults [aria-label=Chat]') && !!document.querySelector('.ai-catalog-status')"));
    chat = tabs.openChat(); await loaded(chat); const C = code => tabs.wcOf(chat).executeJavaScript(code);
    await until(() => C('!!window.EpochChatSchedules'));
    const Q = require('../schedules-chat'), value = Q.draft({ name: 'Copy fixture', goal: 'Review the fixture', trigger: { kind: 'weekday', time: '09:00', zone: 'Europe/Lisbon' } });
    const card = { token: 'c'.repeat(48), action: 'create_schedule', name: value.name, goal: value.goal, trigger: Q.phrase(value.triggers[0]), caps: Q.capsText(value.budgets), note: 'Legacy helper must not render', tainted: true, status: 'pending', symbols: Q.SYMBOLS };
    check('W6 Copy schedule retains decision values and short origin', await C(`(() => {
      const card = ${JSON.stringify(card)}, [box] = EpochChatSchedules.render({id:'copy',scheduleCards:[card]},'copy');
      return [card.name,card.goal,card.trigger,card.caps,'From page content'].every(text=>box.textContent.includes(text)) && !box.querySelector('.schedule-note') && !box.textContent.includes(card.note) && [...box.querySelectorAll('button')].map(b=>b.textContent).join('|')==='Save schedule|Cancel';
    })()`));
    check('W6 Copy voice engine menu has labels only', await C("[...document.querySelectorAll('#voiceEngineMenu button')].map(b=>b.textContent).join('|')==='Standard|Realtime|Live' && !document.querySelector('#voiceEngineMenu small')"));
  } finally {
    for (const id of [chat, settings]) if (id && tabs.has(id)) tabs.close(id);
    if (tabs.has(previous)) tabs.activate(previous);
  }
};
