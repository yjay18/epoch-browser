// Two schedule confirmation scenes. Main-shaped synthetic cards only; nothing is saved or run.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), oldTheme = plugins.data.theme, previous = tabs.activeId(), Q = require('../schedules-chat');
  let id, wc;
  try {
    id = tabs.openChat(); await loaded(id); wc = tabs.wcOf(id);
    await until('W6 schedule renderer', () => wc.executeJavaScript("typeof renderLog === 'function' && !!window.EpochChatSchedules"));
    await fit(wc, tabs.viewOf(id).getBounds());
    for (const mode of ['dark', 'light']) {
      plugins.configure({ theme: 'dot-' + mode });
      await until('W6 schedule theme ' + mode, () => wc.executeJavaScript(`document.documentElement.dataset.epochTheme === 'dot-${mode}'`));
      const draft = Q.draft({ name: 'Morning fixture check', goal: 'Check the example fixture and summarize what changed.', trigger: { kind: 'weekday', time: '09:00', zone: 'Europe/Lisbon' } });
      const card = { token: 'f'.repeat(48), action: 'create_schedule', name: draft.name, goal: draft.goal, trigger: Q.phrase(draft.triggers[0]), caps: Q.capsText(draft.budgets), tainted: true, status: 'pending', symbols: Q.SYMBOLS };
      const reply = { id: 'w6-schedule-card', role: 'assistant', text: '', at: Date.now(), model: 'epoch-demo', scheduleCards: [card] };
      await wc.executeJavaScript(`newChat();S.chatId='shot-w6-schedule';S.messages=[{id:'w6-owner',role:'user',text:'Check the example fixture every weekday at 9',at:Date.now()},${JSON.stringify(reply)}];$('title').textContent='Morning check';renderLog();true`);
      await until('W6 schedule card', () => wc.executeJavaScript("!!document.querySelector('.schedule-card button')"));
      if (!await wc.executeJavaScript("document.querySelector('.schedule-taint').textContent === 'From page content' && !document.querySelector('.schedule-note')")) throw Error('Schedule contains helper copy');
      await sleep(settle); await shoot(p + 'w6-sched-confirm-' + mode);
    }
  } finally {
    if (wc && !wc.isDestroyed()) { await wc.executeJavaScript('newChat();true').catch(() => {}); await unfit(wc).catch(() => {}); }
    if (id && tabs.has(id)) tabs.close(id); if (tabs.has(previous)) tabs.activate(previous);
    plugins.configure({ theme: oldTheme });
  }
};
