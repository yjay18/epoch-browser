// Reuse the four transcript captures for the list, menu, inline rename, collapsed list and compact voice action.
'use strict';
module.exports = async h => {
  const settings = require('../settings-store').of(h.profile), saved = settings.get('chatLayout');
  const chats = ['Terra max versus Terra pro', 'A weekend by the coast', 'Design notes', 'A second conversation'].map((title, i) => ({ id: i ? 'shot-chat-' + i : 'shot-w6', title, at: Date.now() - i * 3600000, usd: .019, spend: { usd: .019, planUsd: .019, calls: 1 } }));
  try {
    await require('./shotW6Chat')({ ...h, beforeShot: async (wc, mode, kind) => {
      await wc.executeJavaScript(`(async()=>{
        await chatList.ready;await voice.ready;await loadModels();
        S.chats=${JSON.stringify(chats)};S.chatId='shot-w6';renderList();
        chatList.width(${kind === 'summary' ? 320 : 420});chatList.setOpen(${kind === 'summary' || mode === 'light'});
        $('input').value='';autosize();S.provider='fixture';S.model='epoch-demo';mediaStt=true;renderAction();
        $('modelBtn').querySelector('.mn').textContent='epoch-demo';$('modelBtn').querySelector('.mp').textContent='';
        ${kind === 'summary' ? mode === 'dark' ? "$('chats').querySelector('.chat-more').click();" : "renameRow($('chats').querySelector('li'),S.chats[0]);" : ''}
        return true;
      })()`);
    } });
  } finally { settings.set('chatLayout', saved); }
};
