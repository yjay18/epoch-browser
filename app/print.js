// Print, Save as PDF, the built-in PDF viewer flag and the macOS spellchecker in web forms (with its context-menu entries).
// OWNER: PRINT+SPELL builder (pass D1). Contract: ARCHITECTURE.md 25.6 and 25.7. Electron is required inside functions only.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fileURLToPath } = require('node:url');

/** Extra webPreferences for every web tab and pop-up (tabs.js spreads it first; the security ones always win).
    plugins: Chromium's built-in PDF viewer. Checked on Electron 45 with sandbox on: PDFs show inline with or without
    this flag, it adds no preload, and attachment PDFs still download; kept as the explicit opt-in. */
const TAB_PREFS = Object.freeze({ plugins: true });
const NO_PAGE = { ok: false, error: 'no-page', message: 'nothing to print here' };
const CANCELLED = { ok: false, error: 'cancelled' };
const MAX_SUGGESTIONS = 5;

let printer = null, saveDialog = null, dictionary = null; // test hooks; under ctx.isTest fakes are the defaults
let fake = false, ctxRef = null;
const printed = [], added = []; // what the fakes recorded (tests read them through _hooks())

// the real OS surfaces (never reached in a test)
const realPrinter = ({ wc }) => new Promise(resolve => wc.print({ silent: false, printBackground: true }, (ok, reason) =>
  resolve(ok ? { ok: true } : reason === 'cancelled' ? CANCELLED : { ok: false, error: 'internal', message: String(reason || 'print failed') })));
const realSave = (win, o) => { const { dialog } = require('electron'); return win ? dialog.showSaveDialog(win, o) : dialog.showSaveDialog(o); };
const realAdd = (ses, word) => ses.addWordToSpellCheckerDictionary(word); // writes the macOS learned-words list
// the fakes (the defaults under ctx.isTest)
const fakePrinter = ({ tabId, url }) => { printed.push({ tabId, url }); return { ok: true }; };
const fakeSave = (_win, o) => ({ canceled: false, filePath: o.defaultPath });
const fakeAdd = (_ses, word) => { added.push(word); return true; };
const pick = (hook, f, real) => hook || (fake ? f : real);

/** file: path inside dir (no ../ escapes). */
function inside(dir, url) {
  let f; try { f = fileURLToPath(url); } catch { return false; }
  const rel = path.relative(dir, f);
  return !!rel && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}
/** Web pages and project files only: never home, internal pages, error pages or plugin views. */
function printable(url) {
  const t = require('./tabs');
  if (typeof url !== 'string') return false;
  if (/^https?:\/\//i.test(url)) return true;
  if (!/^file:/i.test(url) || t.isHomeUrl(url) || t.isInternalUrl(url) || t.errorOf(url)) return false;
  return inside(t.PROJECT_DIR, url) && !inside(require('./paths').PAGES_DIR, url);
}
function managerFor(P, tabId) {
  const t = require('./tabs'), byTab = Number.isInteger(tabId) ? t.managerOf(tabId) : null;
  if (byTab) return !P || (byTab.profile && byTab.profile.id === P.id) ? byTab : null;
  return P ? t.of(P) : null;
}
/** P's printable tab, else null (P's own windows only). */
function pageOf(P, tabId) {
  const m = P && Number.isInteger(tabId) ? managerFor(P, tabId) : null, wc = m && m.wcOf(tabId);
  return wc && !wc.isDestroyed() && printable(wc.getURL()) ? wc : null;
}

/** <title>.pdf, cleaned like a download name; slashes and colons become dashes instead of cutting the title. */
function pdfName(title, url) {
  let host = ''; try { host = new URL(url).hostname; } catch {}
  let t = String(title || '');
  if (t === String(url) || t === String(url).replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')) t = ''; // an untitled page: Chromium's title is its URL
  const s = t.replace(/\s*[/\\:]+\s*/g, ' - ').trim() || host;
  const name = require('./downloads').cleanName(s).replace(/\.pdf$/i, '').slice(0, 196).trim();
  return (name && name !== 'download' ? name : host || 'page') + '.pdf';
}

/** ⌘P, /print, the context menu: the system print dialog for one of P's printable tabs. @returns {Promise<object>} Result */
async function print(P, tabId) {
  const wc = pageOf(P, tabId);
  if (!wc) return NO_PAGE;
  try { return await pick(printer, fakePrinter, realPrinter)({ tabId, url: wc.getURL(), wc }); }
  catch (e) { return { ok: false, error: 'internal', message: String(e && e.message || e) }; } // ⌘P ignores the result: never reject
}

/** /pdf, the context menu, Page › Save as PDF…: printToPDF into a file the owner picks. @returns {Promise<object>} {ok, file} */
async function savePdf(P, tabId) {
  const wc = pageOf(P, tabId);
  if (!wc) return NO_PAGE;
  const settings = require('./settings-store');
  const dir = (P && settings.of(P).get('downloads').dir) || (ctxRef && ctxRef.app ? ctxRef.app : require('electron').app).getPath('downloads');
  const win = ctxRef && P && ctxRef.forProfile ? ctxRef.forProfile(P).win() : null;
  const r = await pick(saveDialog, fakeSave, realSave)(win, { defaultPath: path.join(dir, pdfName(wc.getTitle(), wc.getURL())),
    filters: [{ name: 'PDF', extensions: ['pdf'] }], properties: ['createDirectory', 'showOverwriteConfirmation'] });
  const file = r && !r.canceled && typeof r.filePath === 'string' && path.isAbsolute(r.filePath) ? r.filePath : null;
  if (!file) return CANCELLED;
  if (wc.isDestroyed()) return NO_PAGE;
  let data;
  try { data = await wc.printToPDF({ printBackground: true, preferCSSPageSize: true }); }
  catch { return { ok: false, error: 'internal', message: 'could not make the PDF' }; }
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(4).toString('hex')}.part`);
  try {
    await fs.promises.writeFile(tmp, data, { flag: 'wx', mode: 0o644 }); // a document for the owner, not private app data
    await fs.promises.rename(tmp, file); // the save panel already asked before replacing a file
  } catch (e) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    return { ok: false, error: 'internal', message: `could not save the PDF (${e.code || 'error'})` };
  }
  return { ok: true, file: path.basename(file) };
}

/** Add to dictionary: the session's spellchecker (macOS: the system learned-words list). */
function addWord(ses, word) {
  if (typeof word !== 'string' || !word || word.length > 100 || /\s/.test(word) || !ses || !ses.isPersistent()) return false;
  return !!pick(dictionary, fakeAdd, realAdd)(ses, word);
}

/** nav-extras: spelling suggestions and Add to dictionary on top, Print… / Save as PDF… at the bottom. */
function menuItems(tabId, params, P) {
  const p = params && typeof params === 'object' ? params : {}, top = [], bottom = [];
  const m = managerFor(P, tabId), wc = m && m.wcOf(tabId);
  if (!wc || wc.isDestroyed()) return { top, bottom };
  const live = fn => () => { const x = managerFor(P, tabId), w = x && x.wcOf(tabId); if (w && !w.isDestroyed()) fn(w); }; // the tab may close while the menu is open
  const word = typeof p.misspelledWord === 'string' ? p.misspelledWord : '';
  if (word) {
    const list = (Array.isArray(p.dictionarySuggestions) ? p.dictionarySuggestions : [])
      .filter(s => typeof s === 'string' && s && s.length <= 100).slice(0, MAX_SUGGESTIONS);
    for (const s of list) top.push({ label: s, click: live(w => w.replaceMisspelling(s)) });
    if (!list.length) top.push({ label: 'No suggestions', enabled: false });
    const ses = wc.session, incognito = (P && P.incognito) || require('./profiles').ofWebContents(wc)?.incognito;
    if (ses && ses.isPersistent() && !incognito) top.push({ label: 'Add to dictionary', click: live(w => addWord(w.session, word)) }); // never in incognito
  }
  // the plain page menu only: not on a link, an image or video, a text field or a selection (a calm menu)
  const plain = !p.linkURL && (!p.mediaType || p.mediaType === 'none') && !p.isEditable && !p.selectionText;
  if (plain && printable(wc.getURL())) bottom.push({ label: 'Print…', click: () => { print(P, tabId).catch(() => {}); } },
    { label: 'Save as PDF…', click: () => { savePdf(P, tabId).catch(() => {}); } });
  return { top, bottom };
}

function _setPrinter(fn) { printer = typeof fn === 'function' ? fn : null; }
function _setSaveDialog(fn) { saveDialog = typeof fn === 'function' ? fn : null; }
function _setDictionary(fn) { dictionary = typeof fn === 'function' ? fn : null; }

/** IPC (shell): print:print, print:pdf on the sender's window's active (focused) tab; spellcheck on every space session. */
function register(ctx) {
  ctxRef = ctx;
  if (ctx.isTest) fake = true;
  const active = (profile, W) => (W && W.tabs ? W.tabs : require('./tabs').of(profile))?.activeId();
  ctx.handle('print:print', (_p, { profile, W }) => print(profile, active(profile, W)));
  ctx.handle('print:pdf', (_p, { profile, W }) => savePdf(profile, active(profile, W)));
  const settings = require('./settings-store');
  const sessions = new Map(); // profile id -> its space sessions (incognito ones included)
  const apply = (ses, P) => { try { ses.setSpellCheckerEnabled(settings.of(P).get('spellcheck').enabled !== false); } catch {} };
  require('./spaces').onSession((ses, _id, P) => {
    if (!sessions.has(P.id)) sessions.set(P.id, new Set());
    sessions.get(P.id).add(ses);
    apply(ses, P);
  });
  settings.onAnyChange((P, key) => { if (key === 'spellcheck') for (const ses of sessions.get(P.id) || []) apply(ses, P); });
}

module.exports = { TAB_PREFS, print, savePdf, menuItems, register, _setPrinter, _setSaveDialog, _setDictionary,
  printable, pdfName, addWord, _hooks: () => ({ printer, saveDialog, dictionary, printed, added }) };

// node print.js : name cleaning, printable pages, menu items, the fakes, Save as PDF through a temp file, spellcheck hooks.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const { pathToFileURL } = require('node:url');
  const paths = require('./paths');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-print-'));
  // fake Electron for this check only: space sessions that record the spellchecker switch
  const mkSes = persistent => ({ spell: null, persistent, isPersistent() { return this.persistent; }, setSpellCheckerEnabled(v) { this.spell = v; } });
  require.cache[require.resolve('electron')] = { id: 'electron', filename: require.resolve('electron'), loaded: true,
    exports: { session: { fromPartition: p => mkSes(p.startsWith('persist:')) } } };
  // a fake window (tab manager) behind the real tabs module's URL rules: a web tab, a home tab and a settings tab
  const tabs = require('./tabs'), settings = require('./settings-store');
  const P = { id: 'aaaaaaaa', name: 'a', dir: path.join(tmp, 'p') }; fs.mkdirSync(P.dir);
  const wcs = new Map(), wcs2 = new Map();
  const mkWc = (url, title = '') => { const wc = { url, title, destroyed: false, session: mkSes(true), replaced: [], isDestroyed: () => wc.destroyed,
    getURL: () => wc.url, getTitle: () => wc.title, replaceMisspelling: x => wc.replaced.push(x),
    printToPDF: async o => { wc.pdfOpts = o; return Buffer.from('%PDF-1.4\n%fake\n'); } }; return wc; };
  let activeTab = 3;
  const m = { profile: P, wcOf: id => wcs.get(id) || null, activeId: () => activeTab, activate: id => { activeTab = id; } };
  const m2 = { profile: P, wcOf: id => wcs2.get(id) || null, activeId: () => 4 };
  const home = 1, web = 2, set = 3, web2 = 4;
  wcs.set(home, mkWc(tabs.HOME_URL)); wcs.set(web, mkWc('https://a.example/page', 'A page')); wcs.set(set, mkWc(tabs.SETTINGS_URL));
  wcs2.set(web2, mkWc('https://b.example/second', 'Second window'));
  require.cache[require.resolve('./tabs')].exports = { ...tabs, of: x => (x && x.id === P.id ? m : null), managerOf: id => (wcs.has(id) ? m : wcs2.has(id) ? m2 : null) };
  const h = {};
  const dl = path.join(tmp, 'downloads'); fs.mkdirSync(dl);
  register({ isTest: true, app: { getPath: k => (k === 'downloads' ? dl : tmp) }, handle: (ch, fn) => { h[ch] = fn; } });
  assert.deepEqual(Object.keys(h).sort(), ['print:pdf', 'print:print']);
  assert.ok(Object.isFrozen(TAB_PREFS) && TAB_PREFS.plugins === true && !('preload' in TAB_PREFS) && Object.keys(TAB_PREFS).length === 1);

  // names: cleaned like a download, one .pdf, slashes kept as dashes, a host when the title is empty
  assert.equal(pdfName('Quarterly report', 'https://a.example/x'), 'Quarterly report.pdf');
  assert.equal(pdfName('News / Today: Rain', 'https://a.example/'), 'News - Today - Rain.pdf');
  assert.equal(pdfName('', 'https://docs.example/x'), 'docs.example.pdf');
  assert.equal(pdfName('names.test:64626/notitle', 'http://names.test:64626/notitle'), 'names.test.pdf', 'an untitled page: its host');
  assert.equal(pdfName('https://docs.example/x', 'https://docs.example/x'), 'docs.example.pdf');
  assert.equal(pdfName('manual.PDF', 'https://a.example/manual.pdf'), 'manual.pdf');
  assert.equal(pdfName('..\u202eevil\u0007', 'x'), 'evil.pdf');
  assert.equal(pdfName('', 'nonsense'), 'page.pdf');
  assert.ok(pdfName('x'.repeat(400), 'https://a.example/').length <= 200);

  // printable: web pages and project files, never home, internal or error pages, plugin views or other files
  const proj = pathToFileURL(tabs.PROJECT_DIR).href;
  for (const u of ['https://a.example/', 'http://127.0.0.1:8080/doc.pdf', proj + '/gallery.html']) assert.ok(printable(u), u);
  for (const u of [tabs.HOME_URL, tabs.SETTINGS_URL, tabs.CHAT_URL, tabs.errorPageUrl({ kind: 'dns', code: -105, url: 'https://x.example/' }),
    pathToFileURL(path.join(paths.PAGES_DIR, 'start.html')).href, 'dot-plugin://x/__epoch_home__.html', 'file:///etc/hosts',
    proj + '/../x.html', 'about:blank', 'data:text/html,x', '', null]) assert.ok(!printable(u), String(u));

  (async () => {
    // print: the fake printer gets the tab; home and settings are refused
    assert.deepEqual(await print(P, web), { ok: true });
    assert.deepEqual(printed, [{ tabId: web, url: 'https://a.example/page' }]);
    for (const id of [home, set, 999, undefined]) assert.equal((await print(P, id)).error, 'no-page');
    assert.equal((await print({ id: 'bbbbbbbb' }, web)).error, 'no-page', 'another profile never reaches this window');
    _setPrinter(() => { throw new Error('gone'); }); assert.equal((await print(P, web)).error, 'internal'); _setPrinter(null);
    assert.deepEqual(await h['print:print']({}, { profile: P }), NO_PAGE, 'the active tab is settings');
    // a custom printer hook, and a cancelled print
    _setPrinter(() => CANCELLED); assert.equal((await print(P, web)).error, 'cancelled'); _setPrinter(null);
    // Save as PDF: the fake dialog answers <downloads>/<title>.pdf; written through a temp file, starts with %PDF-
    const r = await savePdf(P, web);
    assert.deepEqual(r, { ok: true, file: 'A page.pdf' });
    assert.ok(fs.readFileSync(path.join(dl, 'A page.pdf'), 'latin1').startsWith('%PDF-'));
    assert.deepEqual(m.wcOf(web).pdfOpts, { printBackground: true, preferCSSPageSize: true });
    assert.deepEqual(fs.readdirSync(dl), ['A page.pdf'], 'no temp file left');
    assert.ok(await savePdf(P, web) && fs.readdirSync(dl).length === 1, 'the panel asked before replacing: one file');
    let asked = null;
    _setSaveDialog((_w, o) => { asked = o; return { canceled: true }; });
    assert.deepEqual(await savePdf(P, web), CANCELLED);
    assert.deepEqual(asked.properties, ['createDirectory', 'showOverwriteConfirmation']); assert.deepEqual(asked.filters[0].extensions, ['pdf']);
    _setSaveDialog(() => ({ canceled: false, filePath: 'relative.pdf' })); assert.deepEqual(await savePdf(P, web), CANCELLED);
    _setSaveDialog(() => ({ canceled: false, filePath: path.join(tmp, 'missing', 'x.pdf') }));
    assert.equal((await savePdf(P, web)).error, 'internal', 'a failed write says so');
    _setSaveDialog(null);
    assert.equal((await savePdf(P, home)).error, 'no-page');
    m.activate(web); assert.equal((await h['print:pdf']({}, { profile: P })).ok, true, 'print:pdf acts on the active tab');
    // second window of the same profile: menu, print, savePdf, and IPC all target that window's tab
    assert.deepEqual(await print(P, web2), { ok: true }, 'print reaches a second window of the same profile');
    assert.equal((await print({ id: 'bbbbbbbb' }, web2)).error, 'no-page', 'another profile never reaches the second window');
    assert.deepEqual(await savePdf(P, web2), { ok: true, file: 'Second window.pdf' }, 'savePdf reaches a second window of the same profile');
    assert.deepEqual(await h['print:print']({}, { profile: P, W: { tabs: m2 } }), { ok: true });
    assert.equal(printed.at(-1).tabId, web2, 'print:print IPC acts on the sending window active tab');
    assert.deepEqual(menuItems(web2, {}, P).bottom.map(i => i.label), ['Print…', 'Save as PDF…'], 'context menu reaches a second window of the same profile');
    assert.deepEqual(menuItems(web2, {}, { id: 'bbbbbbbb' }), { top: [], bottom: [] }, 'context menu refuses another profile');

    // menu items: print entries on printable pages only
    const labels = g => g.map(i => i.label);
    assert.deepEqual(labels(menuItems(web, {}, P).bottom), ['Print…', 'Save as PDF…']);
    for (const q of [{ linkURL: 'https://a.example/' }, { mediaType: 'image' }, { mediaType: 'video' }, { isEditable: true }, { selectionText: 'x' }])
      assert.deepEqual(menuItems(web, q, P).bottom, [], `the plain page menu only, not ${JSON.stringify(q)}`);
    assert.deepEqual(menuItems(home, {}, P), { top: [], bottom: [] }); assert.deepEqual(menuItems(999, {}, P), { top: [], bottom: [] });
    assert.deepEqual(menuItems(web, null, P).top, []);
    // spelling: up to five suggestions, each replaces the word; Add to dictionary on a persistent session only
    const sp = menuItems(web, { isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'tech', 'ten', 'tea', 'Tet', 'eh', 7] }, P);
    assert.deepEqual(labels(sp.top), ['the', 'tech', 'ten', 'tea', 'Tet', 'Add to dictionary']);
    sp.top[0].click(); assert.deepEqual(m.wcOf(web).replaced, ['the']);
    sp.top[5].click(); assert.deepEqual(added, ['teh'], 'the fake dictionary got the word');
    const none = menuItems(web, { isEditable: true, misspelledWord: 'qzx', dictionarySuggestions: [] }, P).top;
    assert.deepEqual(none.map(i => [i.label, i.enabled]), [['No suggestions', false], ['Add to dictionary', undefined]]);
    m.wcOf(web).session.persistent = false; // an incognito (in-memory) session cannot keep words
    assert.deepEqual(labels(menuItems(web, { misspelledWord: 'teh', dictionarySuggestions: ['the'] }, P).top), ['the']);
    assert.equal(addWord(m.wcOf(web).session, 'teh'), false); m.wcOf(web).session.persistent = true;
    // an incognito window's internal pages run in a saved session: the profile decides, not only the session
    assert.deepEqual(labels(menuItems(web, { misspelledWord: 'teh', dictionarySuggestions: ['the'] }, { ...P, incognito: true }).top), ['the']);
    for (const w of ['', 'two words', 'x'.repeat(101), 5]) assert.equal(addWord(m.wcOf(web).session, w), false);
    assert.deepEqual(added, ['teh'], 'nothing else reached the dictionary');
    let real = 0; _setDictionary(() => { real++; return true; }); assert.ok(addWord(m.wcOf(web).session, 'dotty') && real === 1); _setDictionary(null);
    // nav-extras folds the entries in: suggestions first, print before Inspect
    const all = require('./nav-extras').contextMenuItems(web, { isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the'], editFlags: {} }, P);
    assert.deepEqual(all.map(i => i.label || i.type), ['the', 'Add to dictionary', 'separator', 'Rewrite with AI', 'separator', 'Inspect element']); // 70: editable spots offer Rewrite with AI
    assert.deepEqual(require('./nav-extras').contextMenuItems(web, { editFlags: {} }, P).map(i => i.label || i.type), ['Print…', 'Save as PDF…', 'separator', 'Hide element', 'Identify font', 'Inspect element']); // §186, §200

    // spellcheck: every space session follows the profile's switch, re-applied on change
    const spaces = require('./spaces');
    const s1 = spaces.of(P).sessionFor('home');
    assert.equal(s1.spell, true);
    settings.of(P).set('spellcheck.enabled', false);
    assert.equal(s1.spell, false, 'turning it off reaches the open session');
    settings.of(P).set('spellcheck', { enabled: true }); assert.equal(s1.spell, true);
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log('print self-check ok');
  })().catch(e => { fs.rmSync(tmp, { recursive: true, force: true }); console.error(e); process.exit(1); });
}
