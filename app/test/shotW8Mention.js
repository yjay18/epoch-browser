// One dark picker scene with renderer-only inventory. No Send, reads or network.
'use strict';
module.exports = async ({ p, profile, tabs, loaded, until, fit, unfit, shoot, sleep, settle }) => {
  const plugins = require('../plugins').of(profile), settings = require('../settings-store').of(profile), spaces = require('../spaces').of(profile);
  const theme = plugins.data.theme, layout = settings.get('chatLayout'), active = tabs.activeId(), previousSpace = tabs.currentSpace(); let id, wc, space;
  const rows = [
    { kind: 'page', id: 1, section: 'This page', title: 'Design notes', host: 'notes.test' },
    { kind: 'tab', id: 2, section: 'Tabs', title: 'Claude Platform', host: 'platform.claude.test', space: 'work', spaceName: 'Work' },
    { kind: 'tab', id: 3, section: 'Tabs', title: 'Model library', host: 'models.test', space: 'work', spaceName: 'Work' },
    { kind: 'group', id: 1, section: 'Groups', title: 'AI', color: '#ff6a2b', count: 2 },
    { kind: 'space', id: 'work', section: 'Spaces', title: 'Work', count: 3 },
    { kind: 'space', id: 'personal', section: 'Spaces', title: 'Personal', count: 4 },
    { kind: 'panel', id: 'messages', section: 'Side panels', title: 'Messages', host: 'messages.test' }
  ];
  try {
    space = spaces.create('Mention picker'); tabs.setSpace(space);
    id = tabs.openChat(); await loaded(id); wc = tabs.wcOf(id); await until('W8 mention renderer', () => wc.executeJavaScript("typeof mention!=='undefined'&&!!mention"));
    plugins.configure({ theme: 'dot-dark' }); await until('W8 mention dark theme', () => wc.executeJavaScript("document.documentElement.dataset.epochTheme==='dot-dark'"));
    await fit(wc, tabs.viewOf(id).getBounds());
    await wc.executeJavaScript(`(async()=>{newChat();chatList.setOpen(false);mention.reset();$('mentionPicker').remove();
      const demo=EpochChatMention.mount({input:$('input'),api:{mentions:async()=>({ok:true,rows:${JSON.stringify(rows)}})},changed:()=>{}});
      $('input').value='@';$('input').setSelectionRange(1,1);autosize();await demo.update();return true;})()`);
    await until('W8 mention all sections', () => wc.executeJavaScript("!$('mentionPicker').hidden&&$('mentionPicker').querySelectorAll('.mention-heading').length===5"));
    await sleep(settle); await shoot(p + 'w8-mention-picker-dark');
  } finally {
    if (wc && !wc.isDestroyed()) await unfit(wc).catch(() => {});
    if (space) {
      const mine = tabs.listAll().spaces[space]?.tabs || []; tabs.setSpace(previousSpace); spaces.remove(space);
      for (const t of mine) if (tabs.has(t.id)) tabs.close(t.id, { quiet: true });
    }
    if (tabs.has(active)) tabs.activate(active); plugins.configure({ theme }); settings.set('chatLayout', layout);
  }
};
