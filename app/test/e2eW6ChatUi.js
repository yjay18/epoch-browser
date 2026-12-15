// Hidden chat tab, synthetic chats and renderer-only voice availability; no media or provider calls.
'use strict';
module.exports = async ({ check, until, tabs, loaded, P0, invoke, base }) => {
  const settings = require('../settings-store').of(P0), store = require('../chat-store').of(P0);
  const previous = tabs.activeId(), existing = new Set(tabs.list().tabs.map(t => t.id)), saved = settings.get('chatLayout');
  const fixtures = ['c6a7000000000001', 'c6a7000000000002'];
  let id, wc, web, attached = false;
  const ready = () => wc.executeJavaScript("typeof chatList==='object' && chatList.ready.then(()=>true)");
  try {
    await store.ready;
    store._chats().unshift(...fixtures.map((id, i) => ({ id, title: i ? 'A second conversation' : 'Terra max versus Terra pro', at: Date.now(), messages: [], usd: 0 })));
    settings.set('chatLayout', { width: 300, open: true });
    id = tabs.openChat(); await loaded(id); wc = tabs.wcOf(id);
    await until(ready);
    if (!wc.debugger.isAttached()) { wc.debugger.attach(); attached = true; }
    await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1100, height: 720, deviceScaleFactor: 1, mobile: false });
    const D = code => wc.executeJavaScript(code);
    await D(`(async()=>{await chatList.ready;await voice.ready;await loadList();await openChat('${fixtures[0]}');return true})()`);
    check('W6 Chat UI search and new-chat plus share one row', await D("(()=>{const a=$('search').getBoundingClientRect(),b=$('new').getBoundingClientRect();return Math.abs(a.y-b.y)<1&&b.left>=a.right&&b.width===b.height&&$('new').getAttribute('aria-label')==='New chat'&&!!$('new').querySelector('svg circle')})()"));
    check('W6 Chat UI titles span the row with metadata below', await D("(()=>{const b=$('chats').querySelector('.item'),n=b.querySelector('.name'),m=b.querySelector('.sub');return b.offsetWidth>=b.closest('li').offsetWidth-1&&n.offsetWidth>=b.offsetWidth-21&&m.getBoundingClientRect().top>=n.getBoundingClientRect().bottom-1&&!b.closest('li').querySelector('.acts')})()"));
    const more = `document.querySelector('.item[data-id="${fixtures[0]}"]').closest('li').querySelector('.chat-more')`;
    await D(more + '.click();true');
    check('W6 Chat UI options opens Rename and Delete', await D("(()=>{const m=document.querySelector('.chat-row-menu:not([hidden])');return !!m&&[...m.children].map(b=>b.textContent).join(',')==='Rename,Delete'&&m.getAttribute('role')==='menu'})()"));
    await D("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));true");
    check('W6 Chat UI arrow keys move through options', await D("document.activeElement.textContent==='Delete'"));
    await D("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));true");
    check('W6 Chat UI Escape closes options and restores the trigger', await D("document.activeElement.classList.contains('chat-more')&&!document.querySelector('.chat-row-menu:not([hidden])')"));
    await D(more + ".click();document.querySelector('.chat-row-menu:not([hidden]) button').click();true");
    check('W6 Chat UI rename edits the existing row', await D("!!$('chats').querySelector('li>input[aria-label=\"Chat name\"]')&&document.activeElement.getAttribute('aria-label')==='Chat name'"));
    await D("(()=>{const f=document.activeElement;f.value='Renamed conversation';f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));return true})()");
    await until(() => D("$('chats').textContent.includes('Renamed conversation')&&!$('chats').querySelector('li>input')"));
    check('W6 Chat UI rename persists and keeps the selected title', (await store.getChat(fixtures[0])).chat.title === 'Renamed conversation' && await D("$('title').textContent==='Renamed conversation'"));
    await D(more + ".click();document.querySelector('.chat-row-menu:not([hidden]) button:last-child').click();true");
    check('W6 Chat UI delete retains its confirmation', (await store.getChat(fixtures[0])).ok && await D("document.querySelector('.chat-row-menu:not([hidden]) button:last-child').textContent==='Delete?'"));
    await D("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    const drag = async x => {
      const point = await D("(()=>{const r=$('chatListResize').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+80)}})()");
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseMove', x, y: point.y, button: 'left', modifiers: ['leftbuttondown'] });
      wc.sendInputEvent({ type: 'mouseUp', x, y: point.y, button: 'left', clickCount: 1 });
    };
    await drag(1000); await until(() => settings.get('chatLayout').width === 420);
    check('W6 Chat UI drag clamps and saves the maximum width', settings.get('chatLayout').width === 420 && await D("$('side').offsetWidth===420"));
    await drag(1); await until(() => settings.get('chatLayout').width === 200);
    check('W6 Chat UI drag clamps the minimum width', settings.get('chatLayout').width === 200);
    await D("$('chatListResize').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));true");
    await until(() => settings.get('chatLayout').width === 252);
    await D("$('chatListResize').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));true");
    await until(() => settings.get('chatLayout').width === 272);
    await D("$('sideBtn').click();true"); await until(() => settings.get('chatLayout').open === false);
    check('W6 Chat UI toggle hides and removes sidebar focus targets', await D("!chatList.isOpen()&&$('side').inert&&$('sideBtn').getAttribute('aria-expanded')==='false'"));
    wc.reload(); await loaded(id); await until(ready);
    check('W6 Chat UI sidebar size and visibility survive reload', await D("$('chatListResize').getAttribute('aria-valuenow')==='272'&&!chatList.isOpen()"));
    await D("$('sideBtn').click();true"); await until(() => settings.get('chatLayout').open);
    check('W6 Chat UI toggle restores the list', await D("chatList.isOpen()&&!$('side').inert"));
    await D("$('input').value='Draft';$('new').click();true");
    check('W6 Chat UI plus starts a new chat', await D("S.chatId===null&&$('input').value===''"));
    await D("$('input').value='Draft';document.dispatchEvent(new KeyboardEvent('keydown',{key:'n',metaKey:true,bubbles:true,cancelable:true}));true");
    check('W6 Chat UI Command N keeps the new-chat shortcut', await D("S.chatId===null&&$('input').value===''"));
    await D("newChat();$('input').value='';autosize();true");
    check('W6 Chat UI empty full-tab composer is at most 64 px', await D("$('composer').getBoundingClientRect().height<=64"));
    await D("(async()=>{await voice.ready;S.provider='fixture';S.model='fixture';mediaStt=true;renderAction();return true})()");
    check('W6 Chat UI empty action has a contrasting five-column waveform', await D("(()=>{const v=$('voice'),dots=[...v.querySelectorAll('circle')];return !v.hidden&&v.dataset.glyph==='voice-wave'&&new Set(dots.map(n=>n.getAttribute('cx'))).size===5&&getComputedStyle(dots[0]).fill!==getComputedStyle(v).backgroundColor})()"));
    await D("$('input').value='Hello';autosize();true");
    check('W6 Chat UI a draft can be sent while a reply can be stopped', await D("!$('send').hidden&&$('voice').hidden&&(setBusy(true),!$('stop').hidden&&!$('send').hidden&&$('voice').hidden)"));
    check('Chat has separate hit targets for Steer and Stop', await D(String.raw`(() => {
      const hit = id => { const b = $(id).getBoundingClientRect(); return $(id).contains(document.elementFromPoint(b.x + b.width/2, b.y + b.height/2)); };
      return $('send').getAttribute('aria-label') === 'Steer' && hit('send') && hit('stop') && $('stop').getBoundingClientRect().right <= $('send').getBoundingClientRect().left;
    })()`));
    check('Only the live Lab controls remain in the menu', await D("epochChat.platform==='win32' ? $('addAttachment').hidden : ($('addAttachment').click(), document.activeElement===$('labFiles') && attachmentItems().map(e => e.id).join(',')==='labFiles,lab')"));
    await D("closeChatMenus();$('input').focus();true");
    check('IME Enter and Escape do not steer or stop', await D("['Enter','Escape'].every(key => $('input').dispatchEvent(new KeyboardEvent('keydown',{key,isComposing:true,bubbles:true,cancelable:true}))) && $('input').value==='Hello' && S.busy"));
    await D("setBusy(false);$('input').value='';mediaStt=false;dictationAvailable=false;autosize();true");
    check('W6 Chat UI unavailable voice leaves no blank action', await D("$('voice').hidden&&$('send').hidden&&$('stop').hidden"));
    web = tabs.create({ url: base + '/?chatui' }); await loaded(web);
    check('W6 Chat UI web pages cannot change chat layout', (await invoke('chat:layout', tabs.wcOf(web), { value: { width: 420, open: true } })).error === 'forbidden');
    check('W6 Chat UI layout IPC rejects invalid widths', (await invoke('chat:layout', wc, { value: { width: 999, open: true } })).error === 'bad-input');
    const handler = require('electron').ipcMain._invokeHandlers.get('chat:layout');
    check('W6 Chat UI subframes cannot change layout', (await handler({ sender: wc, senderFrame: {} }, { value: { width: 420, open: true } })).error === 'forbidden');
  } finally {
    if (wc && !wc.isDestroyed()) {
      await wc.executeJavaScript('setBusy(false);newChat();true').catch(() => {});
      if (wc.debugger.isAttached()) { await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {}); if (attached) wc.debugger.detach(); }
    }
    for (const fixture of fixtures) await store.remove(fixture);
    settings.set('chatLayout', saved);
    if (web && tabs.has(web)) tabs.close(web);
    if (id && !existing.has(id) && tabs.has(id)) tabs.close(id);
    else if (wc && !wc.isDestroyed()) wc.reload();
    if (tabs.has(previous)) tabs.activate(previous);
  }
};
