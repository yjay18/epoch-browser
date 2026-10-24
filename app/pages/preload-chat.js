// Preload for the chat internal page (pages/chat.html) only. Web tabs never get a preload. OWNER: CHAT builder (pass 4).
// Contract: ARCHITECTURE.md 16. Main checks every call's sender too (tabs.isInternalSender(e, 'chat')).
const { contextBridge, ipcRenderer } = require('electron');

// Defense in depth: expose nothing unless this document is the chat page itself.
if (location.protocol === 'file:' && /\/pages\/chat\.html$/.test(location.pathname)) {
  const EVENTS = ['chat:delta', 'chat:update', 'usage:update']; // streamed assistant text, chat-list changes, spend updates
  const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
  contextBridge.exposeInMainWorld('dotChat', {
    // send streams 'chat:delta' events, then resolves with the final message's cost
    send: (text, opts = {}) => call('chat:send', { text: typeof text === 'string' ? text : '', ...(opts && typeof opts === 'object' ? opts : {}) }),
    list: () => call('chat:list', {}),
    get: id => call('chat:get', { id }),
    rename: (id, title) => call('chat:rename', { id, title }),
    delete: id => call('chat:delete', { id }),
    history: () => call('chat:history', {}),
    ai: { models: () => call('ai:models', {}), providers: () => call('ai:providers', {}), setModel: (p, m, b) => call('ai:set-model', { provider: p, model: m, baseUrl: b }) },
    usage: () => call('usage:get', {}),
    on(event, cb) {
      if (!EVENTS.includes(event)) throw new Error('dotChat.on: unknown event ' + event);
      const handler = (_e, data) => cb(data);
      ipcRenderer.on(event, handler);
      return () => ipcRenderer.removeListener(event, handler);
    }
  });
}
