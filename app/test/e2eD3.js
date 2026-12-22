// Pass D3 (ARCHITECTURE.md 42): the owner's autofill of saved addresses and cards. Local fixture pages on 127.0.0.1 (and
// localhost for a cross-origin card frame, shop.test for a plain-http shop), the throwaway profile, a fake Touch ID only,
// every window hidden. In a hidden window a sent click does not move focus, so each "owner click" is the page focusing
// the field plus a real mouse press and release sent to the tab (main's input-event), which a page script cannot send.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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
  await require('./e2eAutofillSpa')(h);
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
    if (p === '/d3/signup') return html('Sign up', `<form method="post" action="/d3/done"><label>Email <input name="email" type="email"></label><label>Password <input name="password" type="password" autocomplete="new-password"></label><label>Confirm password <input name="confirm" type="password"></label><button>Create account</button></form>`);
    if (p === '/d3/otp') return html('Code', `<form method="post" action="/d3/done"><label>Verification code <input name="code" autocomplete="one-time-code"></label><label>Security code <input name="cvc"></label><button>Verify</button></form>`);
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
  const fakeConfirm = async reason => { touch.push(reason); return allow; };
  vault._setTouchId(fakeConfirm);
  try {
    // ---------------- settings: add, list (last 4 only), edit, replace the number; channels refuse other senders ----------------
    const existing = new Set(tabs.list().tabs.map(t => t.id));
    const sid = tabs.openSettings();
    if (!existing.has(sid)) opened.push([tabs, sid]);
    await until(() => { const w = tabs.wcOf(sid); return w && !w.isLoading() && w.getURL().includes('settings.html'); }, 10000);
    const SW = tabs.wcOf(sid), I = js => SW.executeJavaScript(js, true);
    await I(`openSettingsSection('wallet'); true`);
    check('settings has a Wallet page for payment methods and addresses', await until(() => I(`(s => !!s && s.dataset.page === 'wallet' && !s.hidden
      && s.querySelector('h2').textContent.endsWith('Payment methods and addresses'))(document.getElementById('s-wallet'))`)));
    await I(`document.getElementById('addCard').click(); document.getElementById('cNumber').value = '4242 4242 4242 4242';
      document.getElementById('cMonth').value = '4'; document.getElementById('cYear').value = '2030'; document.getElementById('cName').value = 'Ann Lee';
      document.getElementById('cNick').value = 'Work'; document.getElementById('cardForm').requestSubmit(); true`);
    check('a card added in settings is listed as nickname, last 4 and expiry', !!await until(() => I(`document.getElementById('cards').innerText.includes('•••• 4242 · 04/30')`)));
    const full = '4242424242424242';
    check('the settings page never holds the full number after saving', !await I(`document.documentElement.outerHTML.includes('${full}') || document.getElementById('cNumber').value !== ''`)
      && store.cards().length === 1 && store.cardSecret(store.cards()[0].id).number === full);
    let r = await I('epochInternal.wallet.list()');
    check('wallet:list gives cards as last 4 and expiry only', r.ok && r.cards.length === 1 && r.cards[0].last4 === '4242' && !JSON.stringify(r).includes(full), r);
    const edit = await I(`[...document.querySelectorAll('#cards button')].find(b => b.textContent === 'Edit').click();
      [document.getElementById('cNumber').value, document.getElementById('cNumber').placeholder, document.getElementById('cName').value]`);
    check('editing a card shows its last 4 as a placeholder, never the number', JSON.stringify(edit) === '["","•••• 4242 · type to replace","Ann Lee"]', edit);
    await I(`document.getElementById('cNick').value = 'Work card'; document.getElementById('cMonth').value = '5'; document.getElementById('cardForm').requestSubmit(); true`);
    const cid = store.cards()[0].id;
    check('editing a card without typing a number keeps it', !!await until(() => store.cards()[0].nickname === 'Work card') && store.cards()[0].expMonth === 5
      && store.cardSecret(cid).number === full);
    r = await I(`epochInternal.wallet.saveCard({ id: ${JSON.stringify(cid)}, number: '4000 0566 5566 5556', expMonth: 4, expYear: 2030, name: 'Ann Lee', nickname: 'Work' })`);
    check('a typed number replaces it; the answer has only the last 4', r.ok && r.card.last4 === '5556' && !JSON.stringify(r).includes('4000056655665556') && store.cardSecret(cid).number === '4000056655665556', r);
    r = await I(`epochInternal.wallet.saveCard({ id: ${JSON.stringify(cid)}, number: '${full}', expMonth: 4, expYear: 2030, name: 'Ann Lee', nickname: 'Work' })`);
    r = await I(`epochInternal.wallet.saveCard({ number: '4242 4242 4242 4241', expMonth: 4, expYear: 2030 })`);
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
    // A hidden window's pages are hidden (they drop key events) and every isFocused() there is false. So these tabs run
    // unthrottled, take focus as a real click gives it, and focus is read where it lands: the page's active element, its
    // document.hasFocus() and blur events, and the list's own document. (The theft itself, Electron focusing the list's
    // page as it loads, happens only in an active window, so owner-fill's focusOnNavigation: false is not exercised here.)
    const typeKey = (wc, ch) => { for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: ch }); };
    const focusedTab = async p => { const wc = tabs.wcOf(await open(at('127.0.0.1', p))); wc.setBackgroundThrottling(false); wc.focus(); await until(() => wc.executeJavaScript('document.hasFocus()')); return wc; };
    const kept = async (wc, sel) => ({ ...await wc.executeJavaScript(`({ field: document.activeElement === document.querySelector(${JSON.stringify(sel)}), page: document.hasFocus(), blurs: __blur.slice() })`),
      list: !!pop() && await pop().view.webContents.executeJavaScript('document.hasFocus()') });
    const LIW = await focusedTab('/d3/login');
    await ownerClick(LIW, '[name=email]'); await sleep(900);
    check('a sign-in form\'s email field shows no addresses', !isOpen());
    for (const ch of 'ann') typeKey(LIW, ch);
    check('and typed characters land in it', !!await until(async () => await val(LIW, '[name=email]') === 'ann'), await val(LIW, '[name=email]'));
    const home = store.addresses()[0];
    await store.importMany('addresses', [{ ...home, id: undefined, at: undefined, label: 'Home again' }]);
    const dup = store.addresses().find(a => a.label === 'Home again');
    const SHW = await focusedTab('/d3/short');
    const beforeClick = await SHW.executeJavaScript('({ blurs: __blur.slice(), focused: document.hasFocus() })');
    check('the loaded form has focus before clicking an address', beforeClick.focused, beforeClick);
    await ownerClick(SHW, '[name=street]');
    check('a short address form shows the list on a click', !!await shown());
    check('two identical saved addresses show once', !!dup && (await until(() => pop().open && pop().open.items.length)) === 1, pop().open && pop().open.items.length);
    await popText(); await sleep(300); // the list page has loaded and painted
    let k = await kept(SHW, '[name=street]');
    check('after mouse-up the field keeps focus and the list never takes it', k.field && k.page && !k.list && !k.blurs.length, k);
    typeKey(SHW, 'Q');
    check('a typed letter lands in the field and closes the list', !!await closed() && !!await until(async () => await val(SHW, '[name=street]') === 'Q'), await val(SHW, '[name=street]'));
    await SHW.executeJavaScript(`document.querySelector('[name=street]').value = ''; true`);
    await ownerClick(SHW, '[name=street]');
    await shown(); await popText(); await sleep(300);
    k = await kept(SHW, '[name=street]');
    check('shown again by a second click, the field still keeps focus', k.field && k.page && !k.list && !k.blurs.length, k);
    key(SHW, 'Down'); await until(() => pop().open && pop().open.sel === 0); await sleep(100);
    k = await kept(SHW, '[name=street]');
    check('moving the selection keeps it there too', k.field && k.page && !k.list && !k.blurs.length, k);
    key(SHW, 'Return');
    check('ArrowDown and Enter pick and fill the section', !!await until(async () => await val(SHW, '[name=street]') === '1 High St')
      && await val(SHW, '[name=name]') === 'Ann Lee' && await val(SHW, '[name=email]') === 'ann@x.test');
    check('the page saw the typed letter but never the keys the list took', JSON.stringify(await SHW.executeJavaScript('__keys')) === '["q"]', await SHW.executeJavaScript('__keys'));
    await SHW.executeJavaScript(`document.querySelector('[name=email]').value = ''; true`);
    await ownerClick(SHW, '[name=email]');
    const et = await shown() && await popText();
    check('an email field lists the saved email, titled by it, with the name under it', /^ann@x\.test\s+Ann Lee$/.test(et), et);
    key(SHW, 'Escape'); await closed();
    if (dup) await store.remove(dup.id);
    { // §174: a code box lists codes from the owner's mail (stubbed); a pick fills only that box; a card's security code never lists them
      const MC = require('../mail-codes'), realRecent = MC.recent; let mailAsks = 0;
      MC.recent = async P => (mailAsks++, P && !P.incognito ? [{ code: '482913', from: 'Shop', at: Date.now() - 60000 }] : []);
      try {
        const OTW = await focusedTab('/d3/otp');
        await ownerClick(OTW, '[name=code]');
        const ot = await shown() && await popText();
        check('D3 a one-time code box lists the code from mail', /^482913\s+Shop · 1 min ago$/.test(ot), ot);
        key(OTW, 'Down'); await until(() => pop().open && pop().open.sel === 0); key(OTW, 'Return');
        check('D3 picking it fills only the code box', !!await until(async () => await val(OTW, '[name=code]') === '482913') && await val(OTW, '[name=cvc]') === '', await val(OTW, '[name=code]'));
        const asked = mailAsks; await ownerClick(OTW, '[name=cvc]'); await sleep(800);
        check('D3 a card security code never lists mail codes', !isOpen() && mailAsks === asked, mailAsks - asked);
      } finally { MC.recent = realRecent; }
    }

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
    const cap = await until(() => HW.executeJavaScriptInIsolatedWorld(1003, [{ code: 'window.__epochLastForm || null' }]));
    const leak = [await tabs.pageFor(ho).exec('typeof window.__epochLastForm'), await HW.executeJavaScript('typeof window.__epochLastForm')];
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
    await until(() => posts.length >= 2); await sleep(1500); // kept: a save offer would show by now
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
      await until(() => posts.some(p => p.body.includes('Hidden')), 6000); await sleep(1500); // kept: a save offer would show by now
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

    // ---------------- §332: Epoch & 1Password login autofill, OTP, Save to 1Password, Settings transfer ----------------
    const settingsStore = require('../settings-store'), onepassword = require('../onepassword');
    const vStore = vault.of(P0);
    await vStore.ready;
    const tmpOp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-e2e-op-'));
    const opShim = path.join(tmpOp, 'op'), opRunner = path.join(tmpOp, 'op-runner.js'), opStateFile = path.join(tmpOp, 'state.json'), opCallsFile = path.join(tmpOp, 'calls.log');
    const openItem = onepassword.openItem;
    const openedItems = [];
    onepassword.openItem = (P, itemId, vaultId, opts) => openItem(P, itemId, vaultId, { ...opts, open: url => openedItems.push(url) });
    const siteUrl = at('127.0.0.1', '');
    fs.writeFileSync(opStateFile, JSON.stringify({
      vaults: [{ id: 'v1', name: 'Personal' }, { id: 'v2', name: 'Work' }],
      items: [{
        id: 'opitem1', title: `127.0.0.1:${PORT}`, vault: { id: 'v1' }, additional_information: 'op@x.test',
        urls: [{ href: siteUrl, primary: true }, { href: 'https://example.com' }],
        fields: [
          { id: 'username', purpose: 'USERNAME', label: 'username', value: 'op@x.test' },
          { id: 'password', purpose: 'PASSWORD', label: 'password', value: 'op-password-1' },
          { id: 'otp', type: 'OTP', label: 'one-time password', value: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' }
        ]
      }],
      otp: { opitem1: '654321' },
      nextId: 10
    }));
    fs.writeFileSync(opRunner, `const fs = require('fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(opCallsFile)}, JSON.stringify({ args }) + '\\n');
const st = JSON.parse(fs.readFileSync(${JSON.stringify(opStateFile)}, 'utf8'));
const flag = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : ''; };
if (args[0] === '--version') console.log('2.39.0');
else if (args[0] === 'account') console.log(JSON.stringify(st.accounts || [{ account_uuid: 'account1' }]));
else if (args[0] === 'vault' && args[1] === 'list') console.log(JSON.stringify(st.vaults));
else if (args[0] === 'item' && args[1] === 'list') {
  const v = flag('--vault');
  const rows = v ? st.items.filter(x => x.vault && x.vault.id === v) : st.items;
  console.log(JSON.stringify(rows.map(({ fields, ...s }) => s)));
}
else if (args[0] === 'item' && args[1] === 'get') {
  const hit = st.items.find(x => x.id === args[2]);
  if (!hit) process.exit(1);
  if (args.includes('--otp')) { if (st.otp[hit.id]) console.log(st.otp[hit.id]); else process.exit(1); }
  else console.log(JSON.stringify(hit));
}
else if (args[0] === 'item' && args[1] === 'create') {
  if (st.delayCopy) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900);
  const payload = JSON.parse(stdin);
  const v = flag('--vault') || 'v1';
  const id = 'opcreated' + (st.nextId++);
  const uf = (payload.fields || []).find(f => f.purpose === 'USERNAME');
  const item = { ...payload, id, vault: { id: v }, additional_information: uf ? uf.value : '' };
  st.items.push(item);
  fs.writeFileSync(${JSON.stringify(opStateFile)}, JSON.stringify(st));
  console.log(JSON.stringify({ id, title: item.title, vault: { id: v }, urls: item.urls }));
}
else process.exit(1);
`);
    const sq = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
    fs.writeFileSync(opShim, `#!/bin/sh\nexec env ELECTRON_RUN_AS_NODE=1 ${sq(process.execPath)} ${sq(opRunner)} "$@"\n`, { mode: 0o755 });
    const countListCalls = () => (fs.existsSync(opCallsFile) ? fs.readFileSync(opCallsFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
      .filter(c => c.args[0] === 'item' && c.args[1] === 'list').length : 0);

    try {
      allow = true;
      await vStore.save({ origin: siteUrl, username: 'epoch@x.test', password: 'epoch-password-1' });
      const lo1 = await open(at('127.0.0.1', '/d3/login')), L1 = tabs.wcOf(lo1);
      const postsBeforeLoginFill = posts.length;
      await ownerClick(L1, '[name=email]');
      check('epoch login field shows saved Epoch vault entry', !!await shown() && (await popText()).includes('epoch@x.test'));
      key(L1, 'Down'); key(L1, 'Return');
      check('picking Epoch login fills username and password without submitting', !!await until(async () => await val(L1, '[name=email]') === 'epoch@x.test'
        && await val(L1, '[name=password]') === 'epoch-password-1') && posts.length === postsBeforeLoginFill);
      const evLogin = await evs(L1);
      check('login fill emits input and change events', ['input:email', 'change:email', 'input:password', 'change:password'].every(e => evLogin.includes(e)), evLogin);

      // Enable 1Password with cold cache -> Fill from 1Password without op item list on focus
      onepassword._setVerifier(async () => ({ ok: true }));
      onepassword._setOpPath(opShim);
      settingsStore.of(P0).set('vault', { enabled: true, onepassword: true, onepasswordVault: '' });
      const lo2 = await open(at('127.0.0.1', '/d3/login')), L2 = tabs.wcOf(lo2);
      const listBeforeCold = countListCalls();
      await ownerClick(L2, '[name=email]');
      const coldOpen = !!await shown();
      check('cold 1Password cache offers unlock row with zero op item list on focus', coldOpen
        && (await popText()).includes('Fill from 1Password') && countListCalls() === listBeforeCold);
      if (coldOpen) {
        const unlockIdx = pop().open.items.findIndex(x => x.kind === 'op-unlock');
        for (let step = 0; step <= unlockIdx; step++) key(L2, 'Down');
        await until(() => pop().open && pop().open.sel === unlockIdx);
        key(L2, 'Return');
      }
      check('unlocking single 1Password match fills credential at once', !!await until(async () => await val(L2, '[name=email]') === 'op@x.test'
        && await val(L2, '[name=password]') === 'op-password-1', 6000));

      // Warm cache: second focus shows cached account directly without op item list
      const listBeforeWarm = countListCalls();
      const lo2b = await open(at('127.0.0.1', '/d3/login')), L2b = tabs.wcOf(lo2b);
      await ownerClick(L2b, '[name=email]');
      check('warm cache lists 1Password account without re-running op item list', !!await shown()
        && pop().open.items.some(x => x.kind === 'op-login' && x.title === 'op@x.test') && countListCalls() === listBeforeWarm);
      key(L2b, 'Escape'); await closed();

      await L2b.executeJavaScript("document.querySelector('[name=password]').remove(); true");
      await ownerClick(L2b, '[name=email]');
      check('email-first shows saved usernames', !!await shown() && pop().open.items.some(x => x.kind === 'op-login'));
      const beforePick = fs.readFileSync(opCallsFile, 'utf8');
      await require('../owner-fill').pick(Wm.win, pop().open.items.findIndex(x => x.kind === 'op-login'));
      check('email-first fills username without a CLI read', await val(L2b, '[name=email]') === 'op@x.test' && fs.readFileSync(opCallsFile, 'utf8') === beforePick);
      const relatedRows = await require('../owner-fill').buildLoginItems(P0, 'https://login.example.com');
      check('subdomain group precedes related item', relatedRows[0]?.title === 'Other logins for example.com' && relatedRows[1]?.sub === 'example.com');

      // OTP field: live 1Password --otp fills verification box
      const otpTab = await open(at('127.0.0.1', '/d3/otp')), OT = tabs.wcOf(otpTab);
      await ownerClick(OT, '[name=code]');
      check('OTP box shows 1Password 2FA entry', !!await shown() && (await popText()).includes('1Password'));
      const otpIdx = pop().open.items.findIndex(x => x.kind === 'op-otp');
      for (let step = 0; step <= otpIdx; step++) key(OT, 'Down');
      await until(() => pop().open && pop().open.sel === otpIdx);
      key(OT, 'Return');
      check('picking 1Password 2FA fills live --otp code', !!await until(async () => await val(OT, '[name=code]') === '654321', 6000));

      // Post-sign-in prompt -> Save to 1Password primary, secret never in prompt or argv
      const lo3 = await open(at('127.0.0.1', '/d3/login')), L3 = tabs.wcOf(lo3);
      await L3.executeJavaScript(`document.querySelector('[name=email]').value = 'fresh@x.test'; document.querySelector('[name=password]').value = 'NewTopSecret!99'; document.querySelector('form').requestSubmit(); true`);
      const askOp = await until(() => prompts(Wm).find(p => p.kind === 'login'), 8000);
      check('save offer with 1Password on puts Save to 1Password first and hides secret', !!askOp
        && JSON.stringify(askOp.choices.map(c => c.id)) === '["op-save","save","not-now"]'
        && askOp.safe === 'not-now' && !JSON.stringify(askOp).includes('NewTopSecret!99'), askOp);
      await answer(askOp, 'op-save');
      check('answering op-save creates item in 1Password via stdin', !!await until(() => JSON.parse(fs.readFileSync(opStateFile, 'utf8')).items.some(x => x.additional_information === 'fresh@x.test'), 6000));

      const editTab = await open(at('127.0.0.1', '/d3/login')), editPage = tabs.wcOf(editTab);
      await editPage.executeJavaScript(`document.querySelector('[name=email]').value = 'op@x.test'; document.querySelector('[name=password]').value = 'changed-fixture'; document.querySelector('form').requestSubmit(); true`);
      const openCard = await until(() => prompts(Wm).find(p => p.kind === 'login' && p.choices[0]?.id === 'op-open'), 8000);
      check('existing login offers to open in 1Password', !!openCard);
      await answer(openCard, 'op-open');
      check('open choice sends the item to the recorder', !!await until(() => openedItems.includes('onepassword://view-item?a=account1&v=v1&i=opitem1')));
      // Settings transfer (copy by default) + duplicate skip + two-step verified cleanup
      const epochEntry = vStore.listFor(`127.0.0.1:${PORT}`).find(x => x.username === 'epoch@x.test');
      await vStore.setTotp(epochEntry.id, 'JBSWY3DPEHPK3PXP');
      await vStore.save({ origin: siteUrl, username: 'op@x.test', password: 'dup-password' });
      tabs.activate(sid); await sleep(150);
      await I(`openSettingsSection('vault'); true`);
      check('settings 1Password controls appear when enabled', !!await until(() => I(`!document.getElementById('opControls').hidden`)));
      const beforeRead = touch.length;
      const controls = () => I(`(async () => {
        await Promise.all([loadVault(), loadOpStatus()]);
        return { export: !document.getElementById('opExportCsv').hidden, transfer: !document.getElementById('opTransfer').hidden,
          labels:[...document.querySelectorAll('#logins button')].map(b => b.textContent) };
      })()`);
      vault._setTouchId(null);
      try {
        const off = await controls();
        check('376 no device confirmation hides reveal, codes, transfer and export but keeps login editing',
          !off.export && !off.transfer && off.labels.includes('Edit') && !off.labels.some(label => label.startsWith('Show')));
      } finally { vault._setTouchId(fakeConfirm); }
      if (process.platform === 'darwin') {
        const on = await controls();
        check('376 available confirmation restores those controls without starting authentication',
          on.export && on.transfer && on.labels.includes('Show') && on.labels.includes('Show code') && touch.length === beforeRead);
      }
      const accountState = JSON.parse(fs.readFileSync(opStateFile, 'utf8'));
      accountState.delayCopy = true;
      accountState.accounts = [{ account_uuid: 'account1' }, { account_uuid: 'account2' }];
      fs.writeFileSync(opStateFile, JSON.stringify(accountState));
      await I(`document.getElementById('opRefresh').click(); true`);
      check('settings asks for an account', !!await until(() => I(`!document.getElementById('opAccountRow').hidden && document.getElementById('st-op').textContent.includes('Choose')`)));
      await I(`document.getElementById('opAccount').value = 'account1'; document.getElementById('opAccount').dispatchEvent(new Event('change')); true`);
      check('vault dropdown loads Personal and Work vaults on refresh', !!await until(() => I(`[...document.getElementById('opVault').options].some(o => o.textContent === 'Work')`), 6000));
      await I(`window.copyCounts = [];
        window.stopCopyCounts = epochInternal.on('onepassword:copy-progress', p => copyCounts.push(p));
        document.getElementById('opTransfer').click(); true`);
      check('active copy offers cancellation', !!await until(() => I(`document.getElementById('opTransfer').textContent === 'Cancel'`)));
      check('the copy starts on the selected Settings tab', tabs.activeId() === sid, { visibility: await I('document.visibilityState'), active: tabs.activeId(), sid });
      const progressSeen = !!await until(() => I(`/^Copying \\d+ of \\d+$/.test(document.getElementById('st-op').textContent)`), 6000); // other suites in the same run may have saved logins too
      check('copy progress reports the current item and total', progressSeen, await I(`document.getElementById('st-op').textContent`));
      const copied = !!await until(() => I(`/^Copied \\d+ to 1Password · \\d+ already in 1Password/.test(document.getElementById('st-op').textContent)`), 60000);
      const counts = await I('stopCopyCounts(); copyCounts');
      check('the initiating Settings page gets only item numbers and total', counts[0]?.done === 1 && counts.at(-1)?.done === counts[0].total &&
        counts.every((p, i) => Object.keys(p).sort().join() === 'done,total' && Number.isInteger(p.total) && p.total === counts[0].total &&
          Number.isInteger(p.done) && (!i || counts[i - 1].done < p.done)));
      check('transfer copies Epoch login+TOTP to 1Password and skips duplicate', copied
        && vStore.listFor(`127.0.0.1:${PORT}`).length === 2
        && JSON.parse(fs.readFileSync(opStateFile, 'utf8')).items.some(it => it.additional_information === 'epoch@x.test' && it.fields.some(f => f.type === 'OTP' && f.value.includes('JBSWY3DPEHPK3PXP')))
        && JSON.parse(fs.readFileSync(opStateFile, 'utf8')).items.filter(it => it.additional_information === 'op@x.test').length === 1,
        { status: await I(`document.getElementById('st-op').textContent`), epoch: vStore.listFor().map(l => l.site) });
      check('remove transferred button becomes visible after transfer', !!await until(() => I(`!document.getElementById('opClearTransferred').hidden`)));
      await I(`document.getElementById('opClearTransferred').click(); true`);
      check('first clear click arms confirmation without deleting', !!await until(() => I(`document.getElementById('opClearTransferred').textContent.includes('Confirm removal')`))
        && vStore.listFor(`127.0.0.1:${PORT}`).length === 2);
      await I(`document.getElementById('opClearTransferred').click(); true`);
      check('second clear click removes only verified transferred login from Epoch', !!await until(() => I(`document.getElementById('opClearTransferred').hidden`), 6000)
        && vStore.listFor(`127.0.0.1:${PORT}`).map(x => x.username).join(',') === 'op@x.test');

      const allOpCalls = fs.readFileSync(opCallsFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
      check('Epoch never edits an existing item', allOpCalls.every(c => c.args[0] !== 'item' || c.args[1] !== 'edit'));
      check('1Password passwords never appear in op argv', allOpCalls.every(c => !JSON.stringify(c.args).includes('NewTopSecret!99')
        && !JSON.stringify(c.args).includes('epoch-password-1') && !JSON.stringify(c.args).includes('dup-password')));
    } finally {
      onepassword.openItem = openItem;
      onepassword._setVerifier(null);
      onepassword._setOpPath('op');
      settingsStore.of(P0).set('vault', { enabled: true, onepassword: false, onepasswordVault: '' });
      for (const l of vStore.listFor(`127.0.0.1:${PORT}`)) await vStore.remove(l.id).catch(() => {});
      fs.rmSync(tmpOp, { recursive: true, force: true });
    }

    // ---------------- Password generator (page fill, presave + submit dedupe, Settings Generate) ----------------
    try {
      const su = await open(at('127.0.0.1', '/d3/signup')), SU = tabs.wcOf(su);
      await ownerClick(SU, '[name=password]');
      const genShown = !!await shown();
      const firstRow = genShown && pop().open.items[0];
      const genPw = firstRow && firstRow.sub || '';
      const genText = genShown ? await popText() : '';
      check('new-password field offers Use strong password with generated value', genShown && firstRow?.kind === 'generate'
        && firstRow.title === 'Use strong password' && genPw.length === 20 && genText.includes('Use strong password') && genText.includes(genPw), { firstRow, genText });
      key(SU, 'Down'); key(SU, 'Return');
      check('picking Use strong password fills both password fields', !!await until(async () => await val(SU, '[name=password]') === genPw
        && await val(SU, '[name=confirm]') === genPw, 4000));
      const preRows = await until(() => { const rows = vStore.listFor(`127.0.0.1:${PORT}`); return rows.length ? rows : null; }, 4000) || [];
      check('generated password is presaved to Epoch vault at pick time', preRows.length === 1 && preRows[0].username === ''
        && (await vStore.secret(preRows[0].id)) === genPw, preRows);
      const postsBeforeSignup = posts.length;
      await SU.executeJavaScript(`document.querySelector('[name=email]').value = 'gen@x.test'; document.querySelector('form').requestSubmit(); true`);
      await until(() => posts.length > postsBeforeSignup, 6000);
      const afterRows = await until(() => { const rows = vStore.listFor(`127.0.0.1:${PORT}`); return rows.some(r => r.username === 'gen@x.test') ? rows : null; }, 6000) || [];
      await sleep(500);
      check('submitting updates presaved login username without duplicate or save prompt', afterRows.length === 1
        && afterRows[0].id === preRows[0]?.id && afterRows[0].username === 'gen@x.test'
        && (await vStore.secret(afterRows[0].id)) === genPw && !prompts(Wm).some(p => p.kind === 'login'), afterRows);

      // Settings Generate button + sender checks on vault:generate
      const genForb = await Promise.all([invoke('vault:generate', shell), invoke('vault:generate', tabs.wcOf(web0))]);
      check('vault:generate refuses non-settings senders', genForb.every(x => x && x.error === 'forbidden'), genForb);
      tabs.activate(sid); await sleep(150);
      await I(`openSettingsSection('vault'); true`);
      await I(`document.getElementById('addLogin').click(); document.getElementById('lGenerate').click(); true`);
      const setGen = await until(() => I(`(el => el.value.length === 20 ? { val: el.value, type: el.type } : null)(document.getElementById('lPass'))`), 4000);
      check('Settings Generate fills and shows a generated password', !!setGen && setGen.type === 'text' && /^[a-hjkmnp-zA-HJKMNP-Z2-9]{6}-[a-hjkmnp-zA-HJKMNP-Z2-9]{6}-[a-hjkmnp-zA-HJKMNP-Z2-9]{6}$/.test(setGen.val), setGen);
      await I(`document.getElementById('lOrigin').value = 'https://gen.test'; document.getElementById('lUser').value = 'maker@gen.test'; document.getElementById('loginForm').requestSubmit(); true`);
      const savedGen = await until(() => vStore.listFor('gen.test')[0], 4000);
      check('saving the Settings login stores the generated password and clears the input', !!savedGen
        && (await vStore.secret(savedGen.id)) === setGen?.val
        && await I(`document.getElementById('lPass').value === '' && document.getElementById('lPass').type === 'password'`), savedGen);
    } finally {
      for (const site of [`127.0.0.1:${PORT}`, 'gen.test']) {
        for (const l of vStore.listFor(site)) await vStore.remove(l.id).catch(() => {});
      }
    }
  } finally {
    for (const p of prompts(Wm)) await answer(p, p.safe); // saving a login also offers it to the agent
    vault._setTouchId(null);
    for (const [m, id] of opened) { try { if (m.wcOf(id)) m.close(id); } catch {} }
    server.close();
  }
};
