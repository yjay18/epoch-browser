// Pass D3 (ARCHITECTURE.md 42): the owner's autofill of saved addresses and cards. Local fixture pages on 127.0.0.1 (and
// localhost for a cross-origin card frame, shop.test for a plain-http shop), the throwaway profile, a fake Touch ID only,
// every window hidden. In a hidden window a sent click does not move focus, so each "owner click" is the page focusing
// the field plus a real mouse press and release sent to the tab (main's input-event), which a page script cannot send.
'use strict';
const http = require('node:http');

const EVENTS = `<script>window.__ev = []; window.__keys = [];
for (const t of ['input', 'change']) document.addEventListener(t, e => __ev.push(t + ':' + (e.target.name || e.target.id)), true);
document.addEventListener('keydown', e => __keys.push(e.key), true);
window.__blur = []; addEventListener('blur', e => __blur.push(e.target === window ? 'window' : e.target.name), true);</script>`;
const COUNTRIES = '<option value="">Choose</option><option value="US">United States</option><option value="GB">United Kingdom</option><option value="FR">France</option>';
const ADDRESS = (sec = 'shipping') => `
  <label>Full name <input name="${sec}-name" autocomplete="${sec} name"></label>
  <label>Company <input name="${sec}-org" autocomplete="${sec} organization"></label>
  <label>Address <input name="${sec}-line1" autocomplete="${sec} address-line1"></label>
  <label>Line 2 <input name="${sec}-line2" autocomplete="${sec} address-line2"></label>
  <label>City <input name="${sec}-city" autocomplete="${sec} address-level2"></label>
  <label>Postcode <input name="${sec}-zip" autocomplete="${sec} postal-code"></label>
  <label>Country <select name="${sec}-country" autocomplete="${sec} country">${COUNTRIES}</select></label>
  <label>Phone <input name="${sec}-tel" autocomplete="${sec} tel"></label>
  <label>Email <input name="${sec}-email" autocomplete="${sec} email"></label>`;
const CARD = `
  <label>Name on card <input name="ccname" autocomplete="cc-name"></label>
  <label>Card number <input name="ccnumber" autocomplete="cc-number" inputmode="numeric"></label>
  <label>Expiry <input name="ccexp" autocomplete="cc-exp" placeholder="MM / YY"></label>
  <label>CVC <input name="cccsc" autocomplete="cc-csc"></label>`;
const PLAIN = `
  <label for=f1>First name</label><input id=f1 name="fname"><label for=f2>Last name</label><input id=f2 name="lname">
  <label for=s1>Street address</label><input id=s1 name="street1"><label for=c1>City</label><input id=c1 name="town">
  <label for=z1>ZIP code</label><input id=z1 name="zip"><label for=k1>Country</label><select id=k1 name="land">${COUNTRIES}</select>
  <label for=n1>Card number</label><input id=n1 name="cardnumber" type="tel">
  <label for=m1>Expiry month</label><select id=m1 name="exp-month"><option value="">MM</option>${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${String(i + 1).padStart(2, '0')} - month</option>`).join('')}</select>
  <label for=y1>Expiry year</label><select id=y1 name="exp-year"><option value="">YYYY</option>${Array.from({ length: 10 }, (_, i) => `<option>${2026 + i}</option>`).join('')}</select>
  <label for=h1>Name on card</label><input id=h1 name="cardholder"><label for=v1>CVC</label><input id=v1 name="cvc">`;

module.exports = async h => {
  const { check, until, sleep, P0, mainExports, invoke } = h;
  const wallet = require('../wallet'), ownerFill = require('../owner-fill'), vault = require('../vault'), agent = require('../agent');
  const incognito = require('../incognito');
  const store = wallet.of(P0), Wm = mainExports.windowOf(P0), shell = Wm.shellView.webContents, tabs = Wm.tabs; // P0's window, whatever ran before
  const answer = (ask, choice) => invoke('prompt:reply', shell, { id: ask.id, choice }); // the bar's own reply channel
  const posts = [];
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0], port = server.address().port;
    const html = (title, body) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(`<!doctype html><title>${title}</title>${EVENTS}${body}`); };
    if (req.method === 'POST') { let b = ''; req.on('data', d => (b += d)); req.on('end', () => { posts.push({ url: req.url, body: b }); html('Done', '<p>thanks</p>'); }); return; }
    if (p === '/d3/address') return html('Address', `<form method="post" action="/d3/done">${ADDRESS()}<button>Continue</button></form>`);
    if (p === '/d3/checkout') return html('Checkout', `<form method="post" action="/d3/done">${CARD}${ADDRESS('billing')}<button>Pay</button></form>`);
    if (p === '/d3/hold') return html('Hold', `<form method="post" action="/d3/done">${CARD}<button>Pay</button></form><script>document.addEventListener('submit', e => e.preventDefault())</script>`);
    if (p === '/d3/login') return html('Sign in', `<form method="post" action="/d3/done"><label>Email <input name="email"></label><label>Password <input name="password" type="password"></label><button>Login</button></form>`);
    if (p === '/d3/short') return html('Short', `<form method="post" action="/d3/done"><label>Full name <input name="name"></label><label>Street address <input name="street"></label><label>Email <input name="email"></label><button>Go</button></form>`);
    if (p === '/d3/plain') return html('Plain checkout', `<form method="post" action="/d3/done">${PLAIN}<button>Pay</button></form>`);
    if (p === '/d3/parent') return html('Parent', `<label>Name on card <input name="ccname" autocomplete="cc-name"></label>
      <iframe src="http://localhost:${port}/d3/frame" style="width:520px;height:120px;border:4px solid #888"></iframe>`);
    if (p === '/d3/frame') return html('Card frame', `<label>Card number <input name="fnumber" autocomplete="cc-number"></label><label>Expiry <input name="fexp" autocomplete="cc-exp" placeholder="MM/YY"></label>`);
    // a page that focuses a card field and "clicks" it by script: no list
    if (p === '/d3/scripted') return html('Scripted', `${CARD}<script>addEventListener('load', () => { const n = document.querySelector('[name=ccnumber]'); n.focus(); n.click();
      for (const t of ['mousedown', 'mouseup']) n.dispatchEvent(new MouseEvent(t, { bubbles: true })); });</script>`);
    html('D3', '<p>d3</p>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port, at = (host, p) => `http://${host}:${PORT}${p}`;
  const opened = [];
  const open = async (url, m = tabs) => { const id = m.create({ url }); opened.push([m, id]); await until(() => { const w = m.wcOf(id); return w && !w.isLoading() && w.getURL().startsWith('http'); }, 10000); await sleep(150); return id; };
  const pop = (win = Wm.win) => ownerFill._popup(win);
  const isOpen = (win = Wm.win) => { const p = pop(win); return !!(p && p.open && p.view.getVisible()); };
  // The list paints on a fill:show message that can land after the view turns visible; wait for its text.
  const popText = async (win = Wm.win) => await until(() => pop(win).view.webContents.executeJavaScript('document.body.innerText.trim()'), 4000) || '';
  const val = (wc, sel, frame) => (frame || wc).executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).value`);
  const evs = wc => wc.executeJavaScript('window.__ev.slice()');
  /** The owner's click on a field (in a frame: frame index path from the top). Returns the click point. */
  async function ownerClick(wc, sel, frame = null) {
    let x = 0, y = 0;
    if (frame) {
      const f = await wc.executeJavaScript(`(f => { const b = f.getBoundingClientRect(); return { x: b.left + f.clientLeft, y: b.top + f.clientTop }; })(document.querySelector('iframe'))`);
      x = f.x; y = f.y;
    }
    const r = await (frame || wc).executeJavaScript(`(e => { e.focus(); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })(document.querySelector(${JSON.stringify(sel)}))`);
    x += r.x; y += r.y;
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
    return { x, y };
  }
  const key = (wc, keyCode) => { wc.sendInputEvent({ type: 'keyDown', keyCode }); wc.sendInputEvent({ type: 'keyUp', keyCode }); };
  const shown = (win = Wm.win) => until(() => isOpen(win), 4000);
  const closed = (win = Wm.win) => until(() => !isOpen(win), 4000);
  const prompts = W => [...W.prompts.values()].map(p => p.ask);
  const touch = [];
  let allow = false;
  vault._setTouchId(async reason => { touch.push(reason); return allow; });
  try {
    // ---------------- settings: add, list (last 4 only), edit, replace the number; channels refuse other senders ----------------
    const sid = tabs.openSettings();
    await until(() => { const w = tabs.wcOf(sid); return w && !w.isLoading() && w.getURL().includes('settings.html'); }, 10000);
    const SW = tabs.wcOf(sid), I = js => SW.executeJavaScript(js, true);
    await I(`openSettingsSection('wallet'); true`);
    check('settings has a payment methods and addresses section beside passwords', await until(() => I(`(s => !!s && s.previousElementSibling.id === 's-vault'
      && s.querySelector('h2').textContent.endsWith('Payment methods and addresses'))(document.getElementById('s-wallet'))`)));
    await I(`document.getElementById('addCard').click(); document.getElementById('cNumber').value = '4242 4242 4242 4242';
      document.getElementById('cMonth').value = '4'; document.getElementById('cYear').value = '2030'; document.getElementById('cName').value = 'Ann Lee';
      document.getElementById('cNick').value = 'Work'; document.getElementById('cardForm').requestSubmit(); true`);
    check('a card added in settings is listed as nickname, last 4 and expiry', !!await until(() => I(`document.getElementById('cards').innerText.includes('•••• 4242 · 04/30')`)));
    const full = '4242424242424242';
    check('the settings page never holds the full number after saving', !await I(`document.documentElement.outerHTML.includes('${full}') || document.getElementById('cNumber').value !== ''`)
      && store.cards().length === 1 && store.cardSecret(store.cards()[0].id).number === full);
    let r = await I('dotInternal.wallet.list()');
    check('wallet:list gives cards as last 4 and expiry only', r.ok && r.cards.length === 1 && r.cards[0].last4 === '4242' && !JSON.stringify(r).includes(full), r);
    const edit = await I(`[...document.querySelectorAll('#cards button')].find(b => b.textContent === 'Edit').click();
      [document.getElementById('cNumber').value, document.getElementById('cNumber').placeholder, document.getElementById('cName').value]`);
    check('editing a card shows its last 4 as a placeholder, never the number', JSON.stringify(edit) === '["","•••• 4242 · type to replace","Ann Lee"]', edit);
    await I(`document.getElementById('cNick').value = 'Work card'; document.getElementById('cMonth').value = '5'; document.getElementById('cardForm').requestSubmit(); true`);
    const cid = store.cards()[0].id;
    check('editing a card without typing a number keeps it', !!await until(() => store.cards()[0].nickname === 'Work card') && store.cards()[0].expMonth === 5
      && store.cardSecret(cid).number === full);
    r = await I(`dotInternal.wallet.saveCard({ id: ${JSON.stringify(cid)}, number: '4000 0566 5566 5556', expMonth: 4, expYear: 2030, name: 'Ann Lee', nickname: 'Work' })`);
    check('a typed number replaces it; the answer has only the last 4', r.ok && r.card.last4 === '5556' && !JSON.stringify(r).includes('4000056655665556') && store.cardSecret(cid).number === '4000056655665556', r);
    r = await I(`dotInternal.wallet.saveCard({ id: ${JSON.stringify(cid)}, number: '${full}', expMonth: 4, expYear: 2030, name: 'Ann Lee', nickname: 'Work' })`);
    r = await I(`dotInternal.wallet.saveCard({ number: '4242 4242 4242 4241', expMonth: 4, expYear: 2030 })`);
    check('a number failing Luhn is refused', !r.ok && r.error === 'bad-input' && store.cards().length === 1, r);
    await I(`document.getElementById('addAddress').click(); const v = (id, x) => { document.getElementById(id).value = x; };
      v('aLabel', 'Home'); v('aName', 'Ann Lee'); v('aStreet', '1 High St\\nFlat 2'); v('aCity', 'Leeds'); v('aPostcode', 'LS1 1AA'); v('aCountry', 'GB');
      v('aPhone', '+44 113 000 0000'); v('aEmail', 'ann@x.test'); document.getElementById('addressForm').requestSubmit(); true`);
    check('an address added in settings is listed', !!await until(() => I(`document.getElementById('addresses').innerText.includes('1 High St, Leeds, LS1 1AA')`)) && store.addresses().length === 1);
    const web0 = await open(at('127.0.0.1', '/d3/address'));
    const forb = await Promise.all([invoke('wallet:list', shell), invoke('wallet:list', tabs.wcOf(web0)), invoke('wallet:save-card', tabs.wcOf(web0), { card: { number: full, expMonth: 1, expYear: 2030 } }),
      invoke('fill:pick', shell, { i: 0 }), invoke('fill:pick', tabs.wcOf(web0), { i: 0 })]);
    check('wallet channels refuse the bar and web pages; fill:pick refuses everything but the list', forb.every(x => x && x.error === 'forbidden'), forb);

    // ---------------- an address form (autocomplete tokens): the list, keys, fill, events ----------------
    const AW = tabs.wcOf(web0);
    await ownerClick(AW, '[name=shipping-line1]');
    check('a real click in an address field shows the list', !!await shown());
    const field = await AW.executeJavaScript(`(b => ({ x: b.left, bottom: b.bottom }))(document.querySelector('[name=shipping-line1]').getBoundingClientRect())`);
    const pb = pop().view.getBounds(), vb = tabs.viewOf(web0).getBounds();
    check('the list hangs under the field', Math.abs(pb.y - (vb.y + field.bottom + 2)) <= 2 && Math.abs(pb.x - (vb.x + field.x)) <= 2 && pb.height === 2 * 6 + 44, { pb, vb, field });
    check('the list shows the saved address', /Home/.test(await popText()) && /1 High St, Leeds, LS1 1AA/.test(await popText()));
    key(AW, 'Down');
    check('ArrowDown selects the first entry', !!await until(() => pop().open && pop().open.sel === 0)
      && !!await until(() => pop().view.webContents.executeJavaScript(`document.querySelector('li').getAttribute('aria-selected') === 'true'`)));
    key(AW, 'Return');
    check('Enter fills the whole address section', !!await until(async () => await val(AW, '[name=shipping-line1]') === '1 High St'), await val(AW, '[name=shipping-line1]'));
    const filled = await AW.executeJavaScript(`Object.fromEntries([...document.querySelectorAll('input,select')].map(e => [e.name, e.value]))`);
    check('every address field gets its value (country by code, line 2, phone, email)', filled['shipping-name'] === 'Ann Lee' && filled['shipping-line2'] === 'Flat 2'
      && filled['shipping-city'] === 'Leeds' && filled['shipping-zip'] === 'LS1 1AA' && filled['shipping-country'] === 'GB' && filled['shipping-tel'] === '+44 113 000 0000'
      && filled['shipping-email'] === 'ann@x.test' && filled['shipping-org'] === '', filled);
    const ev = await evs(AW);
    check('input and change events fire for frameworks', ['input:shipping-line1', 'change:shipping-line1', 'input:shipping-country', 'change:shipping-country'].every(e => ev.includes(e)), ev);
    check('the list closed and the page never saw the keys it took', !isOpen() && !(await AW.executeJavaScript('__keys')).some(k => k === 'ArrowDown' || k === 'Enter'), await AW.executeJavaScript('__keys'));
    await AW.executeJavaScript(`document.querySelector('[name=shipping-name]').value = ''; true`);
    await ownerClick(AW, '[name=shipping-name]');
    await shown(); key(AW, 'Escape');
    check('Escape closes the list; the page does not get the Escape', !!await closed() && !(await AW.executeJavaScript('__keys')).includes('Escape') && await val(AW, '[name=shipping-name]') === '');
    await ownerClick(AW, '[name=shipping-name]');
    await shown(); AW.sendInputEvent({ type: 'mouseDown', x: 600, y: 400, button: 'left', clickCount: 1 });
    check('a click elsewhere closes it', !!await closed());
    AW.sendInputEvent({ type: 'mouseUp', x: 600, y: 400, button: 'left', clickCount: 1 });
    await ownerClick(AW, '[name=shipping-name]');
    await shown(); key(AW, 'A');
    check('typing closes it', !!await closed());

    // ---------------- the field keeps the keys (the list never takes focus); sign-in forms; email lists; duplicates once ----------------
    // A hidden window has no OS focus (every isFocused() is false), so focus is read in the pages: the field is the active
    // element of a page that has focus and saw no blur, and the list's page never has focus.
    const typeKey = (wc, ch) => { for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: ch }); };
    const kept = async (wc, sel) => ({ ...await wc.executeJavaScript(`({ field: document.activeElement === document.querySelector(${JSON.stringify(sel)}), page: document.hasFocus(), blurs: __blur.slice() })`),
      list: !!pop() && (pop().view.webContents.isFocused() || await pop().view.webContents.executeJavaScript('document.hasFocus()')) });
    if (process.env.X_EXP) {
      const xx = await open(at('127.0.0.1', '/d3/short')), XW = tabs.wcOf(xx);
      const st = async m => console.log('XP', m, JSON.stringify(await XW.executeJavaScript(`[document.hasFocus(), __blur.slice(), document.activeElement && document.activeElement.name, __keys.slice(), document.querySelector('[name=street]').value]`)));
      await XW.executeJavaScript(`document.querySelector('[name=street]').focus(); true`); await sleep(300); await st('focused');
      await XW.executeJavaScript(`window.__md = []; addEventListener('mousedown', e => __md.push(e.isTrusted), true); true`);
      for (const type of ['mouseDown', 'mouseUp']) XW.sendInputEvent({ type, x: 5, y: 5, button: 'left', clickCount: 1 });
      await sleep(300);
      console.log('XP vis', JSON.stringify(await XW.executeJavaScript('[document.visibilityState, __md]')), JSON.stringify(await shell.executeJavaScript('document.visibilityState')));
      return;
    }
    const li = await open(at('127.0.0.1', '/d3/login')), LIW = tabs.wcOf(li);
    console.log('DBG0', JSON.stringify(await LIW.executeJavaScript(`[document.hasFocus(), __blur.slice(), document.activeElement.name]`)));
    await ownerClick(LIW, '[name=email]'); await sleep(900);
    console.log('DBG1', JSON.stringify(await LIW.executeJavaScript(`[document.hasFocus(), __blur.slice(), document.activeElement.name]`)));
    check('a sign-in form\'s email field shows no addresses', !isOpen());
    LIW.sendInputEvent({ type: 'char', keyCode: 'x' }); await sleep(200);
    console.log('DBG3', JSON.stringify(await LIW.executeJavaScript(`[document.querySelector('[name=email]').value, __keys.slice()]`)));
    LIW.sendInputEvent({ type: 'keyDown', keyCode: 'y' }); LIW.sendInputEvent({ type: 'char', keyCode: 'y' }); LIW.sendInputEvent({ type: 'keyUp', keyCode: 'y' }); await sleep(200);
    console.log('DBG4', JSON.stringify(await LIW.executeJavaScript(`[document.querySelector('[name=email]').value, __keys.slice()]`)));
    LIW.focus(); await sleep(200); LIW.sendInputEvent({ type: 'keyDown', keyCode: 'z' }); LIW.sendInputEvent({ type: 'char', keyCode: 'z' }); LIW.sendInputEvent({ type: 'keyUp', keyCode: 'z' }); await sleep(200);
    console.log('DBG5', JSON.stringify(await LIW.executeJavaScript(`[document.querySelector('[name=email]').value, __keys.slice(), document.hasFocus()]`)));
    for (const ch of 'ann') typeKey(LIW, ch);
    check('and typed characters land in it', !!await until(async () => await val(LIW, '[name=email]') === 'ann'), await val(LIW, '[name=email]'));
    const home = store.addresses()[0];
    await store.importMany('addresses', [{ ...home, id: undefined, at: undefined, label: 'Home again' }]);
    const dup = store.addresses().find(a => a.label === 'Home again');
    const sh = await open(at('127.0.0.1', '/d3/short')), SHW = tabs.wcOf(sh);
    await ownerClick(SHW, '[name=street]');
    check('a short address form shows the list on a click', !!await shown());
    check('two identical saved addresses show once', !!dup && (await until(() => pop().open && pop().open.items.length)) === 1, pop().open && pop().open.items.length);
    await sleep(300);
    let k = await kept(SHW, '[name=street]');
    check('after mouse-up the field keeps focus and the list never takes it', k.field && k.page && !k.blurs.length && !k.list, k);
    typeKey(SHW, 'Q'); await closed(); await sleep(300);
    console.log('DBG2', JSON.stringify(await SHW.executeJavaScript(`[document.hasFocus(), __blur.slice(), document.activeElement.name, __keys.slice()]`)));
    check('a typed letter lands in the field and closes the list', !!await closed() && !!await until(async () => await val(SHW, '[name=street]') === 'Q'), await val(SHW, '[name=street]'));
    await SHW.executeJavaScript(`document.querySelector('[name=street]').value = ''; true`);
    await ownerClick(SHW, '[name=street]');
    await shown(); await sleep(300);
    k = await kept(SHW, '[name=street]');
    check('shown again by a second click, the field still keeps focus', k.field && k.page && !k.blurs.length && !k.list, k);
    key(SHW, 'Down'); key(SHW, 'Return');
    check('ArrowDown and Enter pick and fill the section', !!await until(async () => await val(SHW, '[name=street]') === '1 High St')
      && await val(SHW, '[name=name]') === 'Ann Lee' && await val(SHW, '[name=email]') === 'ann@x.test');
    await SHW.executeJavaScript(`document.querySelector('[name=email]').value = ''; true`);
    await ownerClick(SHW, '[name=email]');
    const et = await shown() && await popText();
    check('an email field lists the saved email, titled by it, with the name under it', /^ann@x\.test\s+Ann Lee$/.test(et), et);
    key(SHW, 'Escape'); await closed();
    if (dup) await store.remove(dup.id);

    // ---------------- the page cannot open it: scripted focus and clicks, a click off the field ----------------
    const sc = await open(at('127.0.0.1', '/d3/scripted'));
    await sleep(800);
    check('a page focusing and clicking a card field by script shows nothing', !isOpen() && await tabs.wcOf(sc).executeJavaScript(`document.activeElement.name === 'ccnumber'`));
    for (const type of ['mouseDown', 'mouseUp']) tabs.wcOf(sc).sendInputEvent({ type, x: 700, y: 450, button: 'left', clickCount: 1 });
    await sleep(800);
    check('a real click elsewhere while the page holds focus in a card field shows nothing', !isOpen());

    // ---------------- a checkout with autocomplete tokens: Touch ID deny / allow, CVC untouched ----------------
    const co = await open(at('127.0.0.1', '/d3/checkout')), CW = tabs.wcOf(co);
    await ownerClick(CW, '[name=ccnumber]');
    check('a card field shows saved cards', !!await shown() && pop().open.card === true);
    const ct = await popText();
    check('the list shows nickname, •••• last 4 and expiry, never the number', /Work/.test(ct) && /•••• 4242 · 04\/30/.test(ct) && !ct.includes(full)
      && !(await pop().view.webContents.executeJavaScript('document.documentElement.outerHTML')).includes(full), ct);
    touch.length = 0; allow = false;
    key(CW, 'Down'); key(CW, 'Return');
    await until(() => touch.length === 1);
    await sleep(300);
    check('Touch ID is asked before a card fill; a denial fills nothing', touch[0] === `fill the card ending 4242 on 127.0.0.1:${PORT}` && await val(CW, '[name=ccnumber]') === '' && await val(CW, '[name=ccname]') === '', touch);
    allow = true;
    await ownerClick(CW, '[name=ccnumber]');
    await shown();
    const PW = pop().view.webContents;
    const listClick = () => { PW.sendInputEvent({ type: 'mouseDown', x: 30, y: 6 + 22, button: 'left', clickCount: 1 }); PW.sendInputEvent({ type: 'mouseUp', x: 30, y: 6 + 22, button: 'left', clickCount: 1 }); };
    listClick(); await sleep(200);
    check('a click on the list right after it shows picks nothing (a page cannot time a second click onto it)', isOpen() && touch.length === 1 && await val(CW, '[name=ccnumber]') === '');
    await sleep(400); listClick();
    check('a click on the list picks; Touch ID again (every fill)', !!await until(async () => await val(CW, '[name=ccnumber]') === full) && touch.length === 2);
    check('the card section fills: name, number, expiry in the field\'s format; the CVC stays empty', await val(CW, '[name=ccname]') === 'Ann Lee'
      && await val(CW, '[name=ccexp]') === '04 / 30' && await val(CW, '[name=cccsc]') === '');
    check('a card pick never fills the address fields', await val(CW, '[name=billing-line1]') === '' && await val(CW, '[name=billing-name]') === '');
    await ownerClick(CW, '[name=billing-line1]');
    check('the billing address fields show addresses', !!await shown() && pop().open.card === false);
    key(CW, 'Down'); key(CW, 'Return');
    check('and fill only the address section', !!await until(async () => await val(CW, '[name=billing-line1]') === '1 High St') && await val(CW, '[name=ccname]') === 'Ann Lee');

    // ---------------- no autocomplete: name and label heuristics, selects ----------------
    const pl = await open(at('127.0.0.1', '/d3/plain')), LW = tabs.wcOf(pl);
    await ownerClick(LW, '#n1');
    await shown(); key(LW, 'Down'); key(LW, 'Return');
    check('heuristics: card number, month and year selects, name on card; CVC empty', !!await until(async () => await val(LW, '#n1') === full)
      && await val(LW, '#m1') === '4' && await val(LW, '#y1') === '2030' && await val(LW, '#h1') === 'Ann Lee' && await val(LW, '#v1') === '',
      await LW.executeJavaScript(`[...document.querySelectorAll('input,select')].map(e => e.id + '=' + e.value)`));
    await ownerClick(LW, '#s1');
    await shown(); key(LW, 'Down'); key(LW, 'Return');
    check('heuristics: first and last name, street, city, ZIP, country select', !!await until(async () => await val(LW, '#s1') === '1 High St')
      && await val(LW, '#f1') === 'Ann' && await val(LW, '#f2') === 'Lee' && await val(LW, '#c1') === 'Leeds' && await val(LW, '#z1') === 'LS1 1AA' && await val(LW, '#k1') === 'GB');

    // ---------------- a cross-origin card iframe: only that frame gets the values ----------------
    const pa = await open(at('127.0.0.1', '/d3/parent')), PWc = tabs.wcOf(pa);
    const fr = await until(() => PWc.mainFrame.frames[0] && PWc.mainFrame.frames[0].url.includes('/d3/frame') && PWc.mainFrame.frames[0]);
    await sleep(200);
    check('the card frame is cross-origin', !!fr && fr.origin === `http://localhost:${PORT}` && PWc.mainFrame.origin === `http://127.0.0.1:${PORT}`);
    await ownerClick(PWc, '[name=fnumber]', fr);
    check('a card field inside a cross-origin frame shows the list', !!await shown() && pop().open.card === true);
    const pfb = pop().view.getBounds(), pvb = tabs.viewOf(pa).getBounds();
    const fieldIn = await fr.executeJavaScript(`document.querySelector('[name=fnumber]').getBoundingClientRect().bottom`);
    const frameTop = await PWc.executeJavaScript(`(f => f.getBoundingClientRect().top + f.clientTop)(document.querySelector('iframe'))`);
    check('under the field inside the frame', Math.abs(pfb.y - (pvb.y + frameTop + fieldIn + 2)) <= 2, { pfb, frameTop, fieldIn });
    key(PWc, 'Down'); key(PWc, 'Return');
    check('the frame\'s card fields fill (after Touch ID); the parent\'s name on card does not', !!await until(async () => await val(PWc, '[name=fnumber]', fr) === full)
      && await val(PWc, '[name=fexp]', fr) === '04/30' && await val(PWc, '[name=ccname]') === '' && touch.at(-1) === `fill the card ending 4242 on localhost:${PORT}`);

    // ---------------- a plain-http shop: no cards, addresses still ----------------
    const ins = await open(at('shop.test', '/d3/checkout')), IWc = tabs.wcOf(ins);
    await ownerClick(IWc, '[name=ccnumber]');
    await sleep(900);
    check('cards are never offered on a plain-http page', !isOpen());
    await ownerClick(IWc, '[name=billing-line1]');
    check('addresses are', !!await shown());
    key(IWc, 'Escape'); await closed();

    // ---------------- the capture: autofill's own world only, never the CVC ----------------
    const ho = await open(at('127.0.0.1', '/d3/hold')), HW = tabs.wcOf(ho);
    await HW.executeJavaScript(`(v => { for (const [n, x] of Object.entries(v)) document.querySelector('[name=' + n + ']').value = x; })({ ccname: 'Di Hold', ccnumber: '6011 1111 1111 1117', ccexp: '01/29', cccsc: '321' });
      document.querySelector('form').requestSubmit(); true`);
    const cap = await until(() => HW.executeJavaScriptInIsolatedWorld(1003, [{ code: 'window.__dotLastForm || null' }]));
    const leak = [await tabs.pageFor(ho).exec('typeof window.__dotLastForm'), await HW.executeJavaScript('typeof window.__dotLastForm')];
    check('a submitted card is captured in world 1003 without its CVC', !!cap && cap.card.number === '6011111111111117' && cap.card.expMonth === 1 && cap.card.expYear === 29
      && !JSON.stringify({ ...cap, at: 0, origin: '' }).includes('321'), cap); // the timestamp and port may hold 321 by chance
    check('an agent snippet (world 1001) and the page cannot read the capture', JSON.stringify(leak) === '["undefined","undefined"]', leak);

    // ---------------- save offers: a new card then a new address, never the CVC; once only ----------------
    const sv = await open(at('127.0.0.1', '/d3/checkout')), SVW = tabs.wcOf(sv);
    const fillNew = `(v => { for (const [n, x] of Object.entries(v)) document.querySelector('[name=' + n + ']').value = x; })(${JSON.stringify({ ccname: 'Bo Ray',
      ccnumber: '5555 5555 5555 4444', ccexp: '12 / 31', cccsc: '987', 'billing-name': 'Bo Ray', 'billing-line1': '9 Low Rd', 'billing-city': 'York', 'billing-zip': 'YO1 7AA', 'billing-country': 'GB' })}); document.querySelector('form').requestSubmit(); true`;
    await SVW.executeJavaScript(fillNew);
    const ask1 = await until(() => prompts(Wm).find(p => p.kind === 'autofill'), 8000);
    check('after a checkout: "Save card ending 4444?" first', !!ask1 && ask1.text === 'Save card ending 4444?' && ask1.origin === `127.0.0.1:${PORT}`
      && JSON.stringify(ask1.choices) === '[{"id":"save","label":"Save"},{"id":"not-now","label":"Not now"}]', ask1);
    await answer(ask1, 'save');
    const ask2 = await until(() => prompts(Wm).find(p => p.kind === 'autofill' && p.id !== ask1.id), 8000);
    check('then "Save this address?"', !!ask2 && ask2.text === 'Save this address?', ask2);
    await answer(ask2, 'save');
    const k4 = await until(() => store.cards().find(c => c.last4 === '4444'));
    const sec = k4 && store.cardSecret(k4.id);
    check('the card is saved without its CVC', !!sec && sec.number === '5555555555554444' && sec.expMonth === 12 && sec.expYear === 2031 && sec.name === 'Bo Ray'
      && !Object.values(sec).some(v => v === '987' || v === 987) && JSON.stringify(Object.keys(sec).sort()) === '["at","expMonth","expYear","id","name","nickname","number"]', sec && Object.keys(sec));
    check('the address is saved', !!await until(() => store.addresses().find(a => a.street[0] === '9 Low Rd' && a.city === 'York' && a.country === 'GB')));
    const nCards = store.cards().length, nAddr = store.addresses().length;
    await until(() => !prompts(Wm).length);
    const sv2 = await open(at('127.0.0.1', '/d3/checkout'));
    await tabs.wcOf(sv2).executeJavaScript(fillNew);
    await until(() => posts.length >= 2); await sleep(1500);
    check('the same card and address are never offered again', !prompts(Wm).some(p => p.kind === 'autofill') && store.cards().length === nCards && store.addresses().length === nAddr, prompts(Wm));

    // ---------------- incognito: fills saved entries, never offers to save ----------------
    const Pi = await incognito.open(P0).then(() => incognito.childOf(P0));
    const IWin = Pi && mainExports.windowOf(Pi);
    if (IWin) {
      await IWin.shellReady;
      const it = await open(at('127.0.0.1', '/d3/address'), IWin.tabs), ITW = IWin.tabs.wcOf(it);
      await ownerClick(ITW, '[name=shipping-line1]');
      check('incognito: the list shows the profile\'s saved addresses', !!await shown(IWin.win));
      key(ITW, 'Down'); key(ITW, 'Return');
      check('incognito: and fills them', !!await until(async () => await val(ITW, '[name=shipping-line1]') !== ''));
      await ITW.executeJavaScript(`(v => { for (const [n, x] of Object.entries(v)) document.querySelector('[name=' + n + ']').value = x; })(${JSON.stringify({ 'shipping-name': 'Cy Incog',
        'shipping-line1': '7 Hidden Ln', 'shipping-city': 'Bath', 'shipping-zip': 'BA1' })}); document.querySelector('form').requestSubmit(); true`);
      await until(() => posts.some(p => p.body.includes('Hidden')), 6000); await sleep(1500);
      check('incognito: a new address is never offered or saved', !prompts(IWin).length && !store.addresses().some(a => a.street[0] === '7 Hidden Ln'), prompts(IWin));
      const gone = new Promise(res => IWin.win.once('closed', res)); IWin.win.close(); await gone;
    } else check('an incognito window opened', false);

    // ---------------- agents never touch cards ----------------
    tabs.activate(co); await sleep(200);
    const browser = agent.browserTools({ profile: P0, goal: 'Read this page, use this tab', confirm: async () => true, onStop: () => {} });
    const refused = [];
    for (const into of ['Card number', 'Expiry', 'Name on card', 'CVC']) {
      try { await browser.call('type', { into, text: '4111111111111111' }); refused.push(into + ':typed'); } catch (e) { refused.push(/password or payment/.test(e.message) ? 'refused' : into + ':' + e.message); }
    }
    check('an agent cannot type into any card field, cardholder name and expiry included', refused.every(x => x === 'refused'), refused);
    let read = '';
    try { const x = await browser.call('read_page', {}); read = JSON.stringify(x); } catch (e) { read = String(e.message); }
    check('an agent reading the checkout learns no card value', !read.includes(full) && !read.includes('4242'), read.slice(0, 300));
    browser.close();
  } finally {
    vault._setTouchId(null);
    for (const [m, id] of opened) { try { if (m.wcOf(id)) m.close(id); } catch {} }
    server.close();
  }
};
