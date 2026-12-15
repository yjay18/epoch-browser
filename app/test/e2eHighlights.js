// Hidden highlights (§179): select, Highlight, reload, it comes back; hit test and menu items; loopback page only.
'use strict';
const http = require('node:http');
module.exports = async ({ check, until, tabs, loaded, P0 }) => {
  const H = require('../highlights'), nav = require('../nav-extras');
  const body = '<p id="one">The harbour was quiet at dawn.</p><p id="two">Then the tide came in slowly over the stones.</p><p>Then the tide came in again.</p>';
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Harbour notes</title><body style="font:20px sans-serif">' + body + '</body>'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/harbour', previous = tabs.activeId();
  let tab;
  try {
    tab = tabs.create({ url }); await loaded(tab);
    const wc = tabs.wcOf(tab); wc.setBackgroundThrottling(false);
    // select "the tide came in" in the second paragraph (the third has the same words, so prefix and suffix must pick it)
    await wc.executeJavaScript("(() => { const t = document.getElementById('two').firstChild, r = document.createRange(); r.setStart(t, 5); r.setEnd(t, 21); getSelection().removeAllRanges(); getSelection().addRange(r); return getSelection().toString(); })()");
    const h = await H.highlight(P0, wc);
    check('179 Highlight stores the selected words with their page', !!h && h.quote === 'the tide came in' && h.url === url && H.of(P0).forUrl(url).length === 1, h);
    const painted = () => wc.executeJavaScript("CSS.highlights.has('epoch-highlight') ? [...CSS.highlights.get('epoch-highlight')].map(r => r.toString() + '@' + r.startContainer.parentElement.id) : []");
    check('179 it is painted without changing the page', JSON.stringify(await painted()) === '["the tide came in@two"]' && await wc.executeJavaScript("document.body.innerHTML.includes('<mark') === false"));
    wc.reload(); await until(() => !wc.isLoading());
    check('179 it comes back on the next visit, on the right occurrence', !!await until(async () => JSON.stringify(await painted()) === '["the tide came in@two"]', 5000), await painted());
    const box = await wc.executeJavaScript("(() => { const t = document.getElementById('two').firstChild, r = document.createRange(); r.setStart(t, 9); r.setEnd(t, 10); const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()");
    const hit = await H.at(wc, box.x, box.y);
    check('179 a right-click on it finds it', hit === h.id, { hit, box });
    const labels = (p, x) => nav.contextMenuItems(tab, { editFlags: { canCopy: !!p.selectionText }, ...p }, P0, x).map(i => i.label).filter(Boolean);
    check('179 the page menu offers Highlight and Copy link on selected text, Remove highlight on one', labels({ selectionText: 'quiet' }).includes('Highlight') && labels({ selectionText: 'quiet' }).includes('Copy link to highlight') && labels({}, hit).includes('Remove highlight') && !labels({}).includes('Highlight'));
    await H.remove(P0, wc, h.id);
    check('179 Remove highlight takes it off the page and out of the store', JSON.stringify(await painted()) === '[]' && !H.of(P0).forUrl(url).length);
  } finally {
    H.of(P0).removeUrl(url);
    if (tab && tabs.has(tab)) tabs.close(tab, { quiet: true });
    if (tabs.has(previous)) tabs.activate(previous);
    server.closeAllConnections(); await new Promise(r => server.close(r));
  }
};
