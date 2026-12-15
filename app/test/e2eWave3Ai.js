// 70: hidden Electron integration for local recall and AI where you type; local pages and a local fake model only.
'use strict';
const http = require('node:http');
const ARTICLE = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Lighthouses of the west coast</title><article><h1>Lighthouses of the west coast</h1>' +
  Array.from({ length: 12 }, (_, i) => `<p>${i + 1}. Every lighthouse keeper logged the tide in a ledger. The Fresnel lens guided ships past the reef at night.</p>`).join('') + '</article></html>';
const FORM = '<!doctype html><meta charset="utf-8"><title>Write a note</title><textarea id="note" aria-label="Note to the team">helo wrld</textarea><input id="subject" value="quick hello there"><input id="pw" type="password" value="never-send-password"><input id="code" autocomplete="one-time-code" value="123456"><p>Card 4111 1111 1111 1111 is on this page text</p>';
const LOGIN = '<!doctype html><meta charset="utf-8"><title>Members</title><p>Lighthouse members area</p><input type="password" value="never-send-password">';
const VIDEO = '<!doctype html><meta charset="utf-8"><title>Harbour film</title><video id="v" width="640" height="360" style="background:#111;display:block;margin:40px auto;border-radius:10px"><track kind="captions" srclang="en" src="/w3/captions.vtt" default></video>';
const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nWelcome to the harbour\n\n00:00:20.000 --> 00:00:22.000\nThe tide turns at the lighthouse\n\n00:00:41.000 --> 00:00:43.000\nGoodbye';
const answers = { rewrite: 'Hello world', space: 'Keepers logged the tide and the lens guided ships [1].', video: '[0:01] A welcome at the harbour\n[0:20] The tide turns at the lighthouse' };

module.exports = async ({ S, check, until, sleep, tabs, W, loaded, P0, mainExports, invoke }) => {
  const R = require('../recall'), X = require('../write-ai'), store = require('../settings-store').of(P0), chat = require('../chat-store').of(P0);
  const saved = { ai: store.get('ai'), recall: store.get('recall'), pick: chat.catalog().pick }, ids = [], requests = [], initial = tabs.activeId();
  const dwell = R._setDwell(300); let inc;
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      let raw = ''; req.on('data', d => raw += d); return req.on('end', () => {
        const body = JSON.parse(raw), system = String(body.messages.find(m => m.role === 'system')?.content || ''); requests.push(body);
        const kind = system.startsWith('You rewrite') ? 'rewrite' : system.startsWith('Answer the owner') ? 'space' : system.startsWith('Summarise a video') ? 'video' : 'chat';
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const tools = (body.tools || []).map(t => t.function?.name || t.name);
        if (kind === 'chat' && tools.includes('recall_search') && !body.messages.some(m => m.role === 'tool'))
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call1', function: { name: 'recall_search', arguments: '{"query":"lighthouse ledger"}' } }] }, finish_reason: 'tool_calls' }] }) + '\n\n');
        else {
          // cite the article tab, wherever earlier suites left other tabs in this space
          const n = kind === 'space' ? JSON.parse(body.messages.at(-1).content).untrusted_tabs.find(t => t.title.startsWith('Lighthouses'))?.n : 0;
          const text = kind === 'space' ? answers.space.replace('[1]', `[${n || 1}]`) : answers[kind] || 'You read about lighthouses.';
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }) + '\n\n');
        }
        res.end('data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
      });
    }
    res.setHeader('content-type', req.url === '/w3/captions.vtt' ? 'text/vtt' : 'text/html; charset=utf-8');
    res.end({ '/w3/article': ARTICLE, '/w3/form': FORM, '/w3/login': LOGIN, '/w3/video': VIDEO, '/w3/captions.vtt': VTT }[req.url] || ARTICLE);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const open = async slug => { const id = tabs.create({ url: base + slug }); ids.push(id); await loaded(id); await until(() => !tabs.list().tabs.find(t => t.id === id)?.loading); return id; };
  const visible = sel => S(`!!document.querySelector(${JSON.stringify(sel)}) && !document.querySelector(${JSON.stringify(sel)}).hidden`);
  try {
    store.set('ai', { provider: 'openai-compatible', baseUrl: base + '/v1', model: 'w3', mode: 'paid' }); chat.setModel('custom', 'w3');
    store.set('recall', { enabled: false, paused: false, days: 90, excluded: [], offered: false });
    await until(() => S('!!window.epochAi'));
    // ---- C6 recall ----
    const offer = await S(`epoch.recall.suggest('what did I read about tides')`);
    check('W3 recall is off by default and the bar offers it once', offer.ok && offer.items.length === 1 && offer.items[0].offer === true && (await R.of(P0).status()).count === 0);
    const article = await open('/w3/article'); tabs.activate(article); await sleep(900);
    check('W3 recall off saves nothing', (await R.of(P0).status()).count === 0);
    store.set('recall', { ...store.get('recall'), enabled: true });
    const login = await open('/w3/login'); tabs.activate(login); await sleep(900);
    check('W3 password pages are never saved', (await R.of(P0).status()).count === 0);
    tabs.activate(article);
    check('W3 a page visible past the dwell is saved, encrypted', !!await until(async () => (await R.of(P0).status()).count === 1, 8000)
      && !require('node:fs').readdirSync(require('node:path').join(P0.dir, 'recall')).some(f => require('node:fs').readFileSync(require('node:path').join(P0.dir, 'recall', f), 'utf8').includes('Fresnel')));
    const rows = await S(`epoch.recall.suggest('fresnel lens')`);
    check('W3 bar shows Recall rows with snippet and highlight', rows.ok && rows.items[0]?.kind === 'recall' && rows.items[0].source === 'page' && rows.items[0].snippet.includes('Fresnel') && rows.items[0].marks.length > 0);
    await S(`(() => { const c = document.querySelector('#cmd'); c.focus(); c.value = 'fresnel lens'; c.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 's' })); return true; })()`);
    check('W3 Recall row renders in the bar suggestions', !!await until(() => S(`[...document.querySelectorAll('#suggest li[data-kind=recall]')].some(li => li.querySelector('mark') && li.textContent.includes('Recall'))`)));
    await S(`closeSuggest(); document.querySelector('#cmd').blur(); restoreBar(true); true`);
    const page = await S(`epoch.recall.open('ledger')`); ids.push(page.id); await loaded(page.id);
    const pw = W(page.id);
    check('W3 epoch://recall is a protected internal page with highlighted results', !!await until(() => pw.executeJavaScript(`document.querySelectorAll('#recallResults .recall-row').length > 0 && !!document.querySelector('#recallResults mark') && document.querySelector('#recallQuery').value === 'ledger'`))
      && tabs.pageFor(page.id) === null && await pw.executeJavaScript(`typeof epoch === 'undefined' && typeof epochInternal === 'undefined'`));
    const before = tabs.list().tabs.length;
    await pw.executeJavaScript(`document.querySelector('.recall-open').click(); true`);
    check('W3 opening a result goes through the normal tab guards', !!await until(() => tabs.list().tabs.length === before + 1 && tabs.list().tabs.some(t => t.url === base + '/w3/article' && t.id !== article)));
    for (const t of tabs.list().tabs) if (t.url === base + '/w3/article' && t.id !== article) ids.push(t.id);
    check('W3 page and web content cannot use recall IPC', !(await invoke('recall:search', W(article), { text: 'ledger' })).ok && !(await invoke('recall:search', W(login), { text: 'x' })).ok);
    // chat: the tool exists only while recall is on, returns snippets, and the turn sees them as untrusted data
    let n = requests.length;
    const sent = await chat.send({ provider: 'custom', model: 'w3', text: 'What did I read about the ledger?' });
    const toolMsg = requests.slice(n).flatMap(b => b.messages).find(m => m.role === 'tool');
    check('W3 chat gets recall_search only while recall is on and it returns snippets', sent.ok && requests[n].tools.some(t => t.function.name === 'recall_search') && /Recall results/.test(toolMsg?.content || '') && /Fresnel|ledger/.test(toolMsg?.content || ''));
    store.set('recall', { ...store.get('recall'), enabled: false, offered: false }); n = requests.length;
    const off = await chat.send({ provider: 'custom', model: 'w3', text: 'What did I read about tides?' });
    const offMsg = (await chat.getChat(off.chatId)).chat.messages.at(-1);
    check('W3 chat without recall: no tool, one-line offer once', off.ok && !requests[n].tools.some(t => t.function.name === 'recall_search') && /Recall is off/.test(offMsg.note || '') && store.get('recall').offered === true);
    store.set('recall', { ...store.get('recall'), enabled: true });
    // Settings › Recall: exclusions apply to saved pages at once; Clear all asks twice
    const st = await S(`epoch.settings.open('recall')`); ids.push(st.id); await loaded(st.id); const sw = W(st.id);
    await until(() => sw.executeJavaScript(`document.querySelector('#recallEnabled').checked === true`));
    await sw.executeJavaScript(`document.querySelector('#recallSite').value = 'https://127.0.0.1/x'; document.querySelector('#recallExclude').requestSubmit(); true`);
    check('W3 Settings excludes a site and hides its saved pages', !!await until(() => store.get('recall').excluded.includes('127.0.0.1')) && (await R.of(P0).search('fresnel')).length === 0);
    check('W3 excluding a site deletes its saved pages', (await R.of(P0).status()).count === 0);
    await sw.executeJavaScript(`document.querySelector('#recallExcluded button').click(); true`);
    await until(() => !store.get('recall').excluded.length);
    check('W3 removing the exclusion brings nothing back', (await R.of(P0).search('fresnel')).length === 0);
    await R.of(P0).add({ url: 'https://coast.example/lighthouses', title: 'Lighthouses', text: 'The Fresnel lens guided ships past the reef.' });
    await sw.executeJavaScript(`document.querySelector('#recallClear').click(); true`);
    check('W3 Clear all needs a second click', (await R.of(P0).status()).count === 1);
    await sw.executeJavaScript(`document.querySelector('#recallClear').click(); true`);
    check('W3 Clear all removes every saved page', !!await until(async () => (await R.of(P0).status()).count === 0));

    // a page that grows a password field after it was saved is taken out of recall
    tabs.activate(st.id); tabs.activate(article);
    check('W3 a page read again after Clear all is saved again', !!await until(async () => (await R.of(P0).status()).count === 1, 8000));
    await W(article).executeJavaScript(`setTimeout(() => { const i = document.createElement('input'); i.type = 'password'; document.body.append(i); setTimeout(() => i.remove(), 50); }, 100); true`);
    check('W3 a late password field revokes the saved page, even once removed', !!await until(async () => (await R.of(P0).status()).count === 0, 8000));
    await sleep(1500); // kept: past the dwell, a save would have happened
    check('W3 and it is not saved again while that document stays open', (await R.of(P0).status()).count === 0);

    // ---- C8 rewrite ----
    const form = await open('/w3/form'); tabs.activate(form); const fw = W(form);
    n = requests.length;
    await fw.executeJavaScript(`document.querySelector('#pw').focus(); true`);
    await S(`epoch.writeAi.open()`);
    check('W3 Rewrite refuses password fields without a model call', !!await until(() => S(`!document.querySelector('#aiPopover').hidden && document.querySelector('#aiMessage').textContent.includes('password')`)) && requests.length === n);
    await S('epochAi.close()');
    await fw.executeJavaScript(`document.querySelector('#code').focus(); true`);
    check('W3 Rewrite refuses one-time-code fields', !(await S(`epoch.writeAi.open()`)).ok); await S('epochAi.close()');
    check('W3 the page menu offers Rewrite with AI in editable spots', require('../nav-extras').contextMenuItems(form, { isEditable: true, editFlags: {} }, P0).some(i => i.label === 'Rewrite with AI')
      && !require('../nav-extras').contextMenuItems(form, { isEditable: true, formControlType: 'input-password', editFlags: {} }, P0).some(i => i.label === 'Rewrite with AI'));
    await fw.executeJavaScript(`document.querySelector('#note').focus(); true`);
    await S(`epoch.shortcuts.run('/rewrite')`);
    check('W3 ⌘J opens the rewrite presets for the focused field', !!await until(() => visible('#aiPresets')) && await S(`document.querySelector('#aiScope').textContent.startsWith('Whole field')`));
    check('202 the card names the field Accept will write into', await S(`document.querySelector('#aiScope').textContent.includes('into “Note to the team” on 127.0.0.1')`), await S(`document.querySelector('#aiScope').textContent`));
    await S(`document.querySelector('#aiPresets [data-preset=grammar]').click(); true`);
    await until(() => visible('#aiActions'));
    const sentText = JSON.parse(requests.at(-1).messages.at(-1).content);
    check('W3 only the field text reaches the model', sentText.untrusted_text === 'helo wrld' && !JSON.stringify(requests.at(-1)).includes('never-send') && !JSON.stringify(requests.at(-1)).includes('4111'));
    check('W3 the draft shows before anything changes, as a change (§202)', await S(`[...document.querySelectorAll('#aiDraft del')].map(n => n.textContent).join('|') === 'helo|wrld' && [...document.querySelectorAll('#aiDraft ins')].map(n => n.textContent).join('|') === 'Hello|world'`)
      && await fw.executeJavaScript(`document.querySelector('#note').value === 'helo wrld'`), await S(`document.querySelector('#aiDraft').innerHTML`));
    await S(`document.querySelector('#aiAccept').click(); true`);
    check('W3 Accept replaces the field text', !!await until(() => fw.executeJavaScript(`document.querySelector('#note').value === 'Hello world'`)) && await S(`document.querySelector('#aiPopover').hidden`));
    fw.undo();
    check('W3 undo restores the original text', !!await until(() => fw.executeJavaScript(`document.querySelector('#note').value === 'helo wrld'`)));
    await fw.executeJavaScript(`const s = document.querySelector('#subject'); s.focus(); s.setSelectionRange(6, 11); true`);
    const opened = await S(`epoch.writeAi.open()`);
    await S(`document.querySelector('#aiInstruction').value = 'Make it louder'; document.querySelector('#aiCustom').requestSubmit(); true`);
    await until(() => visible('#aiActions'));
    const custom = JSON.parse(requests.at(-1).messages.at(-1).content);
    await S(`document.querySelector('#aiAccept').click(); true`);
    check('W3 a selection sends and replaces only the selection', opened.ok && custom.untrusted_text === 'hello' && custom.instruction === 'Make it louder'
      && !!await until(() => fw.executeJavaScript(`document.querySelector('#subject').value === 'quick Hello world there'`)));
    await fw.executeJavaScript(`document.querySelector('#note').focus(); true`); await S(`epoch.writeAi.open()`);
    await S(`document.querySelector('#aiPresets [data-preset=shorter]').click(); true`); await until(() => visible('#aiActions'));
    await fw.executeJavaScript(`document.querySelector('#note').value = 'typed meanwhile'; true`);
    await S(`document.querySelector('#aiAccept').click(); true`);
    check('W3 Accept refuses when the text changed meanwhile', !!await until(() => S(`document.querySelector('#aiMessage').textContent.includes('changed')`)) && await fw.executeJavaScript(`document.querySelector('#note').value === 'typed meanwhile'`));
    await S(`document.querySelector('#aiDiscard').click(); true`);
    check('W3 Discard closes the card', await S(`document.querySelector('#aiPopover').hidden`));
    // Accept inserts only into the pinned field: a focus handler that moves focus elsewhere makes it refuse
    await fw.executeJavaScript(`(n => { n.value = 'helo wrld'; n.focus(); return true; })(document.querySelector('#note'))`); await S(`epoch.writeAi.open()`);
    await S(`document.querySelector('#aiPresets [data-preset=grammar]').click(); true`); await until(() => visible('#aiActions'));
    await fw.executeJavaScript(`(n => { n.addEventListener('focus', () => document.querySelector('#subject').focus()); n.blur(); return true; })(document.querySelector('#note'))`);
    const subjectBefore = await fw.executeJavaScript(`document.querySelector('#subject').value`);
    await S(`document.querySelector('#aiAccept').click(); true`);
    check('W3 Accept refuses when the page moves focus to another field', !!await until(() => S(`document.querySelector('#aiMessage').textContent.includes('changed')`))
      && await fw.executeJavaScript(`document.querySelector('#note').value === 'helo wrld' && document.querySelector('#subject').value === ${JSON.stringify(subjectBefore)}`));
    await S(`document.querySelector('#aiDiscard').click(); true`);

    // ---- ask about this space ----
    n = requests.length;
    await S(`run('/ask space What guided the ships?'); true`);
    check('W3 Ask about this space answers with links to source tabs', !!await until(() => S(`/\\[\\d+\\]/.test(document.querySelector('#aiDraft').textContent) && document.querySelectorAll('#aiList .ai-source').length > 0`)));
    const spaceReq = JSON.parse(requests.slice(n).find(b => String(b.messages[0].content).startsWith('Answer the owner')).messages.at(-1).content);
    check('W3 the space read skips password pages and caps each tab', spaceReq.untrusted_tabs.some(t => t.title.startsWith('Lighthouses')) && !spaceReq.untrusted_tabs.some(t => t.title === 'Members' || t.title === 'Write a note')
      && spaceReq.untrusted_tabs.every(t => t.text.length <= 6000) && !JSON.stringify(spaceReq).includes('never-send'));
    await S(`document.querySelector('#aiList .ai-source').click(); true`);
    check('W3 a source link switches to that tab', !!await until(() => tabs.activeId() === article));

    // ---- summarise video ----
    const vid = await open('/w3/video'); tabs.activate(vid);
    await S(`run('/summarise video'); true`);
    check('W3 Summarise video lists timestamped points from the page captions', !!await until(() => S(`document.querySelectorAll('#aiList .ai-point').length === 2 && document.querySelector('#aiList .ai-point .n').textContent === '0:01'`)));
    const vreq = JSON.parse(requests.at(-1).messages.at(-1).content);
    check('W3 the transcript comes from the page track', /\[0:20\] The tide turns/.test(vreq.untrusted_transcript));
    await S(`document.querySelectorAll('#aiList .ai-point')[1].click(); true`);
    check('W3 a timestamp seeks the video', !!await until(() => W(vid).executeJavaScript(`document.querySelector('video').currentTime === 20`)));
    check('W3 a seek outside the video is refused', !(await S(`epoch.writeAi.seek('x', 20)`)).ok);
    await S('epochAi.close()');
    const byFeature = require('../usage').breakdown('feature');
    check('W3 usage records rewrite, space and video like chat', ['rewrite', 'space', 'video'].every(f => Object.hasOwn(byFeature, f)));

    // ---- private windows ----
    await require('../incognito').open(P0); const Pi = require('../incognito').childOf(P0); inc = Pi && mainExports.windowOf(Pi);
    if (inc) {
      await inc.shellReady;
      require('../incognito').setAi(Pi, true);
      const shell = inc.shellView.webContents;
      const refusals = await Promise.all(['recall:suggest', 'recall:open-page', 'write-ai:open', 'write-ai:space', 'write-ai:video'].map(ch => invoke(ch, shell, { text: 'x', question: 'x' })));
      check('W3 private windows refuse recall and AI where you type, even with AI on', refusals.every(r => !r.ok && r.error === 'incognito'));
      check('W3 private windows never offer Rewrite in the page menu', X.menuItems(1, { isEditable: true }, Pi).length === 0);
      inc.win.close(); inc = null;
    } else check('W3 private window opened', false);
  } finally {
    R._setDwell(dwell);
    if (inc && !inc.win.isDestroyed()) inc.win.close();
    await S('epochAi.close()').catch(() => {});
    for (const id of ids) if (tabs.has(id)) tabs.close(id);
    if (tabs.has(initial)) tabs.activate(initial);
    await R.of(P0).clear().catch(() => {});
    store.set('ai', saved.ai); store.set('recall', saved.recall); if (saved.pick) chat.setModel(saved.pick.provider, saved.pick.model);
    server.close();
  }
};
module.exports.ARTICLE = ARTICLE; module.exports.FORM = FORM; module.exports.VIDEO = VIDEO; module.exports.VTT = VTT; module.exports.answers = answers;
