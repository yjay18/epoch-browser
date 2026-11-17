// Hidden phase 9 (§212): pictures dropped or pasted into chat. A loopback model and fixture pictures only; the model
// setting is put back afterwards.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0, mainExports }) => {
  const store = require('../settings-store').of(P0), chat = require('../chat-store').of(P0), previous = tabs.activeId();
  const saved = { ai: store.get('ai'), pick: chat.catalog().pick }, requests = [], open = [];
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', d => raw += d); req.on('end', () => {
      requests.push(JSON.parse(raw || '{}'));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'A grey square.' }, finish_reason: 'stop' }] }) + '\n\n');
      res.end('data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    store.set('ai', { provider: 'openai-compatible', baseUrl: base + '/v1', model: 'gpt-4o-p9', mode: 'paid' });
    const png = require('electron').nativeImage.createFromBitmap(Buffer.alloc(8 * 8 * 4, 160), { width: 8, height: 8 }).toPNG().toString('base64');
    const CT = tabs.openChat(); open.push(CT); await loaded(CT);
    const C = js => tabs.wcOf(CT).executeJavaScript(js);
    await until(() => C(`typeof attachPicture === 'function'`), 5000);
    const file = (name, type, b64) => `new File([Uint8Array.from(atob(${JSON.stringify(b64)}), c => c.charCodeAt(0))], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })`;
    const drop = f => C(`(() => { const dt = new DataTransfer(); dt.items.add(${f}); document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
    const chip = () => C(`(c => c.hidden ? null : { name: c.querySelector('.selection-name')?.textContent, buttons: [...c.querySelectorAll('button')].map(b => b.textContent) })(document.getElementById('selectionChip'))`);

    // §212: a dropped picture becomes the attachment, with Ask and Remove only (no page behind it)
    await drop(file('square.png', 'image/png', png));
    check('212 a picture dropped on chat is attached with Ask and Remove', !!await until(async () => JSON.stringify(await chip()) === JSON.stringify({ name: 'square.png', buttons: ['Ask', 'Remove'] }), 5000), await chip());
    const id = await C('selection.id');
    let n = requests.length;
    const sent = await chat.send({ provider: 'custom', model: 'gpt-4o-p9', text: 'What is this?', selectionId: id });
    const parts = requests.slice(n).at(-1)?.messages?.at(-1)?.content;
    check('212 the model is sent the picture with the question', sent.ok && Array.isArray(parts) && parts.some(p => p.type === 'image_url' && p.image_url.url === 'data:image/png;base64,' + png) && parts.some(p => p.type === 'text' && p.text.includes('What is this?')), { sent, parts: JSON.stringify(parts)?.slice(0, 300) });
    const user = sent.ok ? (await chat.getChat(sent.chatId)).chat.messages.find(m => m.role === 'user') : null;
    check('212 the sent message names the picture', user?.refs?.[0]?.title === 'Image · square.png', user?.refs);

    // a model that cannot see pictures is refused before anything is sent
    await C(`selection = null; renderSelection(); true`);
    await C(`(() => { const dt = new DataTransfer(); dt.items.add(${file('pasted.png', 'image/png', png)}); document.getElementById('input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
    check('212 a pasted picture is attached too', !!await until(async () => (await chip())?.name === 'pasted.png', 5000), await chip());
    n = requests.length;
    const blind = await chat.send({ provider: 'custom', model: 'p9-text', text: 'What is this?', selectionId: await C('selection.id') });
    check('212 a model that cannot see pictures is refused, nothing sent', !blind.ok && /can.t see pictures/.test(blind.message) && requests.length === n, blind);

    // anything else dropped says what it takes
    await C(`selection = null; renderSelection(); true`);
    await drop(file('notes.txt', 'text/plain', Buffer.from('hello').toString('base64')));
    check('212 a dropped file that is not a picture is refused with a reason', !!await until(() => C(`document.getElementById('status').textContent.includes('PNG, JPEG or WebP') && document.getElementById('selectionChip').hidden`), 3000));
    await C(`status(''); true`);
    await drop(file('fake.png', 'image/png', Buffer.from('not a png').toString('base64')));
    check('212 bytes that are not a picture are refused by main', !!await until(() => C(`document.getElementById('status').textContent.includes('PNG, JPEG or WebP') && document.getElementById('selectionChip').hidden`), 3000));

    // §214: a model that takes pictures sees the board too, drawn by its open editor from what is stored
    const docs = require('../docs'), win = mainExports.windowOf(P0);
    const ds = docs.of(P0), d = ds.drawings.add(), box = { id: 'p9box001', type: 'rect', x: 0, y: 0, w: 400, h: 200, stroke: 'ink', width: 2, rough: 0, seed: 3 };
    ds.drawings.save(d.id, { ...d.scene, elements: [box] }, d.updatedAt);
    const DT = docs.openDrawing(win, d.id).tabId; open.push(DT); await loaded(DT);
    await until(() => tabs.wcOf(DT).executeJavaScript(`typeof window.DotBoards?.picture === 'function'`), 5000);
    const pic = await until(() => docs.boardPicture(P0, d.id), 5000);
    const img = pic && require('electron').nativeImage.createFromDataURL(pic), size = img?.getSize();
    check('214 the board is drawn as a picture for the model', !!size && size.width > 100 && size.height > 40 && size.width / size.height > 1.5, size);
    check('214 with no editor of it open there is no picture', (tabs.close(DT, { quiet: true }), await docs.boardPicture(P0, d.id)) === null);
  } finally {
    store.set('ai', saved.ai); if (saved.pick) chat.setModel(saved.pick.provider, saved.pick.model);
    for (const id of open) if (tabs.has(id)) tabs.close(id, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
