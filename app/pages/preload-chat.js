// Preload for the chat internal page (pages/chat.html) only. Web tabs never get a preload. Area: chat-agent.
// Contract: ARCHITECTURE.md 16.3. Main checks every call's sender too (tabs.isInternalSender(e, 'chat')).
// Every channel here is chat-store's own ('chat' sender), so the page never needs a shell or settings channel.
const { contextBridge, ipcRenderer } = require('electron');
const trustedPage = ipcRenderer.sendSync('epoch:internal-page');

// Defense in depth: expose nothing unless this document is the chat page itself.
if (trustedPage === 'pages/chat.html') {
  const EVENTS = ['chat:delta', 'chat:update','prompt:ask','prompt:settled','takeover:update', 'voice:realtime-ended', 'voice:realtime-output', 'voice:settings', 'voice:realtime-visibility', 'voice:closed', 'voice:handsfree', 'chat:viewer-update']; // streamed reply text; chat start/done, list, mode changes; the live step and paused state
  const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
  const s = v => (typeof v === 'string' ? v : undefined);
  const selectionRequest = n => Number.isSafeInteger(n) && n > 0 ? n : undefined;
  contextBridge.exposeInMainWorld('epochChat', {
    platform: process.platform,
    // send streams 'chat:delta' events, then resolves with the reply's cost; opts: { chatId?, provider, model, nonce? }
    send: (text, opts = {}) => {
      const o = opts && typeof opts === 'object' ? opts : {};
      return call('chat:send', { text: s(text) || '', chatId: s(o.chatId), dashboardId:s(o.dashboardId), provider: s(o.provider), model: s(o.model), nonce: s(o.nonce),lab:typeof o.lab==='boolean'?o.lab:undefined,
        continueFrom: s(o.continueFrom), selectionId: s(o.selectionId), mentions: o.mentions, mentionSpans: o.mentionSpans, background: typeof o.background === 'boolean' ? o.background : undefined });
    },
    setLab:(chatId,on)=>call('chat:lab',{chatId,on}),lab:()=>call('lab:open',{}),prompts:()=>call('prompt:list',{}),reply:(id,choice)=>call('prompt:reply',{id,choice}),
    voiceState: () => call('voice:state', {}), voiceEngine: engine => call('voice:engine', { engine }), handsFreeEnded: message => call('voice:handsfree-end', { message: s(message) }),
    dictationState: () => call('chat:dictation-state', {}),
    dictation: () => call('chat:dictation', {}),
    stop: chatId => call('chat:stop', { chatId: s(chatId) }),
    steer: (chatId, text, messageId) => call('chat:steer', { chatId: s(chatId), text: s(text), messageId: s(messageId) }),
    replay: (chatId, messageId) => call('chat:replay', { chatId: s(chatId), messageId: s(messageId) }),
    restyle: (chatId, messageId, op) => call('chat:restyle', { chatId, messageId, op }),
    undoMemory: id => call('memory:delete', { id: s(id) }),
    list: query => call('chat:list', { query: s(query) }),
    history: () => call('chat:history', {}),
    get: id => call('chat:get', { id: s(id) }),
    rename: (id, title) => call('chat:rename', { id: s(id), title: s(title) }),
    delete: id => call('chat:delete', { id: s(id) }),
    selectPage: request => call('chat:select-page', { request: selectionRequest(request) }),
    cancelSelection: request => call('chat:cancel-selection', { request: selectionRequest(request) }),
    attachFile: (bytes, name, type) => call('chat:attach-image', { bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(0), name: s(name) || '', type: s(type) || '' }),
    selectionAction: (id, action) => call('chat:selection-action', { id, action }),
    context: (text, refs = {}) => call('chat:context', { text: s(text), mentions: refs.mentions, mentionSpans: refs.mentionSpans }),   // which tabs @page / @tab n would attach (titles only)
    openLink: (url, chatId) => call('chat:open-link', { url: s(url), ...(chatId ? { chatId: s(chatId) } : {}) }),   // a link in a reply opens in a new web tab
    schedules: () => call('schedules:open', { view: 'list' }),
    schedule: (chatId, messageId, token, accept) => call('chat:schedule', { chatId, messageId, token, accept }),
    // the reply's own task (takeover, own profile only): its live step, Hand back when the owner paused it by using the tab
    takeover: {
      list: () => call('takeover:list', {}),
      handBack: taskId => call('takeover:hand-back', { taskId: s(taskId) || '' }),
      watch: (taskId, on) => call('takeover:watch', on === false ? { on: false } : { on: true, taskId: s(taskId) || '' })
    },
    expand: (chatId, draft) => call('chat:expand', { chatId: typeof chatId === 'string' ? chatId : null, draft: typeof draft === 'string' ? draft : '' }), // docked panel -> the full epoch://chat tab, same chat
    collapse: (chatId, draft) => call('chat:collapse', { chatId: typeof chatId === 'string' ? chatId : null, draft: typeof draft === 'string' ? draft : '' }), // full chat tab -> the docked panel, same chat
    settings: section => call('settings:open', s(section) ? { section: s(section) } : {}),   // the model button with no key: Settings › AI
    ai: {
      providers: () => call('chat:models', {}),
      models: () => call('chat:models', {}),
      setModel: (provider, model) => call('chat:set-model', { provider: s(provider), model: s(model) }),
      favourite: (provider, model, on) => call('ai:recommended', { provider: s(provider), model: s(model), starred: on === true }),
      mode: () => call('chat:mode', {}), // read only: Free/Paid is switched in Settings › AI
      reasoning: level => call('chat:reasoning', { level })
    },
    consent: (chatId, messageId, cardId, yes) => call('chat:consent', { chatId, messageId, cardId, yes }),
    closeConsent: chatId => call('chat:consent-close', { chatId }),
    layout: value => call('chat:layout', value === undefined ? {} : { value }),
    on(event, cb) {
      if (!EVENTS.includes(event)) throw new Error('epochChat.on: unknown event ' + event);
      const handler = (_e, data) => cb(data);
      ipcRenderer.on(event, handler);
      return () => ipcRenderer.removeListener(event, handler);
    },
    mentions: () => call('chat:mentions', {}),
    viewer: value => call('chat:viewer', value)
  });
}

// Wave 5 media bridge: fixed channels only; main validates the exact sender and every payload.
if ((trustedPage?.startsWith('shell/') || ['pages/settings.html', 'pages/chat.html', 'pages/dashboard.html'].includes(trustedPage))) {
  contextBridge.exposeInMainWorld('epochMedia', {
    sttStart: p => ipcRenderer.invoke('media:stt-start', p),
    sttAudio: p => ipcRenderer.invoke('media:stt-audio', p),
    sttCommit: (id, drain = false) => ipcRenderer.invoke('media:stt-commit', { id, drain }),
    sttStop: id => ipcRenderer.invoke('media:stt-stop', { id }),
    onSTT: fn => { const cb = (_e, p) => fn(p); ipcRenderer.on('media:stt', cb); return () => ipcRenderer.removeListener('media:stt', cb); },
    capabilities: () => ipcRenderer.invoke('media:capabilities', {}),
    transcribe: value => ipcRenderer.invoke('media:transcribe', value),
    speak: value => ipcRenderer.invoke('media:speak', value),
    see: value => ipcRenderer.invoke('media:see', value),
    generateImage: value => ipcRenderer.invoke('media:generate-image', value),
    editImage: value => ipcRenderer.invoke('media:edit-image', value),
    armMic: confirmationToken => ipcRenderer.invoke('media:arm-mic', { confirmationToken }),
    confirm: operation => ipcRenderer.invoke('media:confirm', { operation }),
    stop: () => ipcRenderer.invoke('media:stop', {}),
    realtimeConnect: (sdp, chatId, transcribeToken, speakToken, expectedModel, handsFree) => ipcRenderer.invoke('media:realtime-connect', { sdp, chatId, transcribeToken, speakToken, expectedModel, ...(handsFree === true ? { handsFree: true } : {}) }),
    realtimeAudio: (callId, audio, activity) => ipcRenderer.invoke('media:realtime-audio', { callId, audio, activity }),
    realtimeState: (callId, state) => ipcRenderer.invoke('media:realtime-state', { callId, ...state }),
    realtimeHangup: (callId, closing) => ipcRenderer.invoke('media:realtime-hangup', { callId, closing }),
    realtimeHeartbeat: callId => ipcRenderer.invoke('media:realtime-heartbeat', { callId }),
    realtimeUsage: value => ipcRenderer.invoke('media:realtime-usage', value),
    realtimeTranscript: value => ipcRenderer.invoke('media:realtime-transcript', value),
    realtimeTool: value => ipcRenderer.invoke('media:realtime-tool', value),
    realtimeConfirm: (callId, token, allow) => ipcRenderer.invoke('media:realtime-tool-confirm', { callId, token, allow }),
    realtimeVisible: visible => ipcRenderer.invoke('media:realtime-visible', { visible })
  });
}

if (trustedPage === 'pages/chat.html') {
  const call = (name, p) => ipcRenderer.invoke('docs:' + name, p);
  contextBridge.exposeInMainWorld('epochDocs', {
    linkedFrom: id => call('linked-from', { id }),
    drawingCreate: () => call('drawing-create', {}), drawingOpen: id => call('drawing-open', { id }), drawingRead: id => call('drawing-preview', { id }),
    list: query => call('list', query === undefined ? {} : { query }), get: id => call('get', { id }), create: p => call('create', p), update: p => call('update', p),
    lock: (id, dirty) => call('lock', { id, dirty }), restore: (id, index, expected) => call('restore', { id, index, expected }), remove: id => call('delete', { id }),
    copy: (id, markdown) => call('copy', { id, markdown }), save: (id, title, markdown) => call('save', { id, title, markdown }), open: id => call('open', id === undefined ? {} : { id }), link: url => call('link', { url }),
    onChange(fn) { const cb = (_e, p) => fn(p); ipcRenderer.on('docs:changed', cb); return () => ipcRenderer.removeListener('docs:changed', cb); }
  });  // 161: the whiteboard shown in the viewer while the model draws; the same channels as the draw page, minus opening tabs
  const draw = (name, p) => ipcRenderer.invoke('draw:' + name, p);
  contextBridge.exposeInMainWorld('epochDraw', {
    get: id => draw('get', { id }), save: (id, scene, expected, preview) => draw('save', preview === undefined ? { id, scene, expected } : { id, scene, expected, preview }),
    rename: (id, title) => draw('rename', { id, title }), draft: (id, what) => draw('draft', { id, what }), imageAdd: (id, bytes) => draw('image-add', { id, bytes }), imageRead: reference => draw('image-read', { reference }),
    copy: data => draw('copy', { data }), export: (id, format, extra = {}) => draw('export', { id, format, ...extra }),
    onChange(fn) { const cb = (_e, p) => fn(p); ipcRenderer.on('draw:changed', cb); return () => ipcRenderer.removeListener('draw:changed', cb); }
  });
}
