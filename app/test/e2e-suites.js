// The e2e suites in their serial order (ARCHITECTURE.md 113). Plain Node: e2e.js and test/run-parallel.js both read it.
// [name, file in test/ (null: inline in e2e.js), the "ran to the end" check a throw records, group]
// Suites with the same group read state an earlier one left (tabs, spaces, the second profile, settings), so a chunk
// always holds the whole group, in this order. A suite without a group needs only e2e.js's shared setup.
const SUITES = [
  ['core', null, 'core checks ran to the end', 'main'],
  ['pass4', 'e2e4.js', 'pass 4 checks ran to the end', 'main'],
  ['siterestyle', 'e2eRestyle.js', 'site restyle checks ran to the end'],
  ['file', 'e2eW9File.js', 'local file checks ran to the end'],
  ['context', 'e2eContext.js', 'page context checks ran to the end'],
  ['wait', 'e2eWait.js', 'chat wait and view_page checks ran to the end'],
  ['phaseD', 'e2eD.js', 'Phase D checks ran to the end'],
  ['phaseE', 'e2eE.js', 'Phase E checks ran to the end'],
  ['pass45', 'e2e45.js', 'pass 4.5 checks ran to the end', 'main'],
  ['pass46', 'e2e46.js', 'pass 4.6 checks ran to the end', 'main'],
  ['pass5a', 'e2e5a.js', 'pass 5a checks ran to the end', 'main'],
  ['pass5b', 'e2e5b.js', 'pass 5b checks ran to the end', 'main'],
  ['widgets60', 'e2eWidgets.js', 'editable widgets and types ran to the end', 'main'],
  ['dash', 'e2eDash.js', 'dashboard round one checks ran to the end'],
  ['pass5c', 'e2e5c.js', 'pass 5c checks ran to the end', 'main'],
  ['pass5d', 'e2e5d.js', 'pass 5d checks ran to the end', 'main'],
  ['pass5e', 'e2e5e.js', 'pass 5e checks ran to the end', 'main'],
  ['home18', 'e2eW18Home.js', 'W18 persistent Home checks ran to the end'],
  ['settingsglass', 'e2eSettingsGlass.js', 'Settings glass checks ran to the end'],
  ['dotted', 'e2eDotted.js', 'Dotted checks ran to the end'],
  ['pass5f', 'e2e5f.js', 'pass 5f checks ran to the end'],
  ['d1', 'e2eD1.js', 'pass D1 checks ran to the end', 'main'],
  ['pass6', 'e2e6.js', 'pass 6 checks ran to the end'],
  ['tabpass', 'e2eTabs.js', 'tab pass checks ran to the end'],
  ['tabsfix', 'e2eTabsFix.js', 'tab pass review-fix checks ran to the end'],
  ['fs', 'e2eFS.js', 'pass FS checks ran to the end'],
  ['phaseC', 'e2eC.js', 'Phase C checks ran to the end', 'main'],
  ['permissions', 'e2ePermissions.js', 'agent permission checks ran to the end', 'main'],
  ['asks', 'e2eAsks.js', 'agent question regression checks ran to the end'],
  ['safe', 'e2eSafe.js', 'safe browsing checks ran to the end', 'main'],
  ['stream', 'e2eStream.js', 'pass Streaming checks ran to the end'],
  ['scriptlets', 'e2eScriptlets.js', 'scriptlet checks ran to the end'],
  ['ext', 'e2eExt.js', 'extension checks ran to the end', 'main'],
  ['store', 'e2eStore.js', 'store button checks ran to the end'],
  ['fill', 'e2eD3.js', 'pass D3 autofill checks ran to the end'],
  ['phaseA', 'e2eA.js', 'phase A checks ran to the end', 'main'],
  ['panels', 'e2ePanels.js', 'overlay panel checks ran to the end'],
  ['w2apps', 'e2eWave2Apps.js', 'Wave 2 apps checks ran to the end', 'main'],
  ['phaseB', 'e2eB.js', 'phase B checks ran to the end', 'main'],
  ['w3import', 'e2eWave3Import.js', 'Wave 3 import checks ran to the end', 'main'],
  ['ui', 'e2eW6Ui.js', 'W6 UI checks ran to the end'],
  ['w2keys', 'e2eWave2.js', 'Wave 2 keys checks ran to the end', 'main'],
  ['w3guard', 'e2eWave3Guard.js', 'Wave 3 guard checks ran to the end'],
  ['w3ai', 'e2eWave3Ai.js', 'Wave 3 recall and AI checks ran to the end'],
  ['w4layout', 'e2eWave4Layout.js', 'Wave 4 Layout checks ran to the end'],
  ['w4sources', 'e2eWave4Sources.js', 'Sources checks ran to the end'],
  ['w4local', 'e2eWave4Local.js', 'Wave 4 Local checks ran to the end'],
  ['base', 'e2eWave5Base.js', 'Wave 5 Base checks ran to the end'],
  ['listen', 'e2eWave5Listen.js', 'Wave 5 Listen checks ran to the end'],
  ['stt', 'e2e-stt.js', 'STT checks ran to the end'],
  ['image', 'e2eWave5Image.js', 'Wave 5 Image checks ran to the end'],
  ['highlights', 'e2eHighlights.js', 'highlights checks ran to the end'],
  ['trail', 'e2eTrail.js', 'trail checks ran to the end'],
  ['sketch', 'e2eSketch.js', 'sketch checks ran to the end'],
  ['sitesw', 'e2eSiteSwitches.js', 'site switches checks ran to the end'],
  ['httpauth', 'e2eHttpAuth.js', 'http auth checks ran to the end'],
  ['temptab', 'e2eTempTab.js', 'temporary tab checks ran to the end'],
  ['phase6', 'e2ePhase6.js', 'phase 6 checks ran to the end'],
  ['phase7', 'e2ePhase7.js', 'phase 7 checks ran to the end'],
  ['phase9', 'e2ePhase9.js', 'phase 9 checks ran to the end'],
  ['phase10', 'e2ePhase10.js', 'phase 10 checks ran to the end'],
  ['phase10b', 'e2ePhase10b.js', 'phase 10b checks ran to the end'],
  ['voice', 'e2eWave5Voice.js', 'Wave 5 Voice checks ran to the end'],
  ['w6tabs', 'e2eW6Tabs.js', 'W6 Tabs checks ran to the end'],
  ['spaces', 'e2eW6Spaces.js', 'W6 Spaces checks ran to the end'],
  ['downloads', 'e2eW6Downloads.js', 'W6 Downloads checks ran to the end'],
  ['browse', 'e2eW6Browse.js', 'W6 Browse checks ran to the end'],
  ['chat', 'e2eW6Chat.js', 'W6 Chat checks ran to the end'],
  ['performance', 'e2eW6Performance.js', 'W6 Performance checks ran to the end'],
  ['quick', 'e2eW6QuickSettings.js', 'W6 Quick settings checks ran to the end'],
  ['widget', 'e2eW6Widget.js', 'W6 Widget checks ran to the end'],
  ['mem', 'e2eW6Mem.js', 'W6 Mem checks ran to the end'],
  ['aiset', 'e2eW6Aiset.js', 'W6 Aiset checks ran to the end'],
  ['reasoning', 'e2eW6Reasoning.js', 'W6 reasoning checks ran to the end'],
  ['sched', 'e2eW6Sched.js', 'W6 Schedules checks ran to the end'],
  ['schedpanel', 'e2eW6SchedPanel.js', 'W6 Schedules panel checks ran to the end'],
  ['copy', 'e2eW6Copy.js', 'W6 Copy checks ran to the end'],
  ['steps', 'e2eW6Steps.js', 'W6 Steps checks ran to the end'],
  ['markdown', 'e2eW6Markdown.js', 'W6 Markdown checks ran to the end'],
  ['chattabs', 'e2eW7ChatTabs.js', 'W7 Chat tabs checks ran to the end', 'chattail'],
  ['chatui', 'e2eW6ChatUi.js', 'W6 Chat UI checks ran to the end', 'chattail'],
  ['wview', 'e2eW7Wview.js', 'W7 Wview checks ran to the end', 'chattail'],
  ['wcar', 'e2eW7Wcar.js', 'W7 Wcar checks ran to the end', 'chattail'],
  ['polish', 'e2eW7Polish.js', 'W7 Polish checks ran to the end', 'chattail'],
  ['dl', 'e2eW7Dl.js', 'W7 Downloads checks ran to the end', 'chattail'],
  ['labclean', 'e2eW7LabClean.js', 'W7 Lab cleanup checks ran to the end', 'chattail'],
  ['devtoolschat', 'e2eDevtoolsChat.js', 'Developer tools chat checks ran to the end'],
  ['yescards', 'e2eW7YesCards.js', 'W7 Yes cards checks ran to the end', 'chattail'],
  ['restyle', 'e2eW7Restyle.js', 'W7 Restyle checks ran to the end', 'chattail'],
  ['wdesign', 'e2eW8Widgets.js', 'W8 widget design checks ran to the end', 'chattail'],
  ['stuck', 'e2eW7Stuck.js', 'W7 Stuck checks ran to the end', 'chattail'],
  ['ctx', 'e2eW8Ctx.js', 'W8 Ctx checks ran to the end', 'chattail'],
  ['restyle2', 'e2eW8Restyle.js', 'W8 Restyle checks ran to the end', 'chattail'],
  ['restylemotion', 'e2eRestyleMotion.js', 'Restyle motion checks ran to the end'],
  ['tabsread', 'e2eW8TabsRead.js', 'W8 Tabs read checks ran to the end'],
  ['mention', 'e2eW8Mention.js', 'W8 Mention checks ran to the end'],
  ['google', 'e2eW8Google.js', 'W8 Google checks ran to the end'], // includes W10 passkey fallback in a page and child frame
  ['onepassword', 'e2e1Password.js', '1Password worker checks ran to the end'],
  ['chatview', 'e2eW8ChatView.js', 'W8 Chatview checks ran to the end'],
  ['docs', 'e2eW9Docs.js', 'W9 Docs checks ran to the end'],
  ['notes16b', 'e2eW16NotesB.js', 'W16 Notes B checks ran to the end'],
  ['notes16c', 'e2eW16NotesC.js', 'W16C Notes capture and output checks ran to the end'],
  ['notes', 'e2eW10Notes.js', 'W10 Notes checks ran to the end'],
  ['notes16a', 'e2eW16NotesA.js', 'W16 Notes A checks ran to the end'],
  ['notespanel', 'e2eW10NotesPanel.js', 'W10 Notes panel checks ran to the end'],
  ['draw', 'e2eW22Draw.js', 'W22 Draw checks ran to the end'],
  ['tabs2', 'e2eW8Tabs2.js', 'W8 Tabs2 checks ran to the end'],
  ['bgread', 'e2eW9BgRead.js', 'W9 bgread checks ran to the end'],
  ['viewer2', 'e2eW9Viewer2.js', 'W9 Viewer2 checks ran to the end'],
  ['everyday', 'e2eEveryday.js', 'everyday checks ran to the end'],
  ['mcp', null, 'MCP checks ran to the end'],
  ['packaged', null, 'packaged path checks ran to the end'],
  ['crash', null, 'crash recovery checks ran to the end'],
  ['r4', 'e2eR4.js', 'phase R4 checks ran to the end'],
  ['titles', 'e2eTitles.js', 'chat title checks ran to the end'],
  ['phaseF', 'e2eF.js', 'phase F checks ran to the end'],
  ['wave2nav', null, 'Wave 2 checks ran to the end', 'main'],
  ['tourtargets', 'e2eTourTargets.js', 'tour targets checks ran to the end'],
  ['visualizer', 'e2eVisualizer.js', 'visualizer checks ran to the end'],
  ['feedback', 'e2eFeedback.js', 'feedback checks ran to the end'],
  ['updatefeed', 'e2eUpdatefeed.js', 'updatefeed checks ran to the end'],
  ['welcome', 'e2eWelcome.js', 'welcome checks ran to the end'],
  ['aimarked', 'e2eAiMarked.js', 'AI-marked checks ran to the end'],
  ['sidetabs', 'e2eSideTabs.js', 'side tab checks ran to the end'],
  ['aioff', 'e2eAiOff.js', 'AI off checks ran to the end'], // after the suites that assume a fresh browser (tab ids, first tabs)
  ['relaunch', null, 'relaunch checks ran to the end', 'main'],
  ['migration', null, 'migration checks ran to the end'],
  ['shot', null, 'screenshot checks ran to the end']
].map(([name, file, label, group], index) => ({ name, file, label, group: group || name, index }));

// Shortcut names from before the table (EPOCH_E2E_ONLY=wave5 and so on).
const ALIASES = { wave5: ['base', 'listen', 'image', 'voice'], aiset: ['aiset', 'reasoning'], sched: ['sched', 'schedpanel'] };
// EPOCH_E2E_UNTIL=<mark> runs the full order up to and including this suite.
const MARKS = { E: 'phaseE', '5c': 'pass5c', 6: 'pass6', panels: 'panels', w6: 'tabs2' };
// Checks every process makes once (shared setup and whole-run checks): a merge counts each of them once.
const SHARED = new Set(['(setup)', '(final)']);

/** The suite names a comma list stands for, in serial order (exact: no aliases). Throws on an unknown name. */
function expand(list, exact = false) {
  const want = new Set();
  for (const n of String(list).split(',').map(s => s.trim()).filter(Boolean)) {
    const names = (!exact && ALIASES[n]) || [n];
    for (const x of names) { if (!SUITES.some(s => s.name === x)) throw new Error('unknown e2e suite: ' + x); want.add(x); }
  }
  return SUITES.filter(s => want.has(s.name)).map(s => s.name);
}

/** Groups in serial order: [{ group, names, ms }], ms from a timings map (name -> ms; unknown suites count 60 s). */
function groups(names = SUITES.map(s => s.name), ms = {}) {
  const out = new Map();
  for (const s of SUITES) if (names.includes(s.name)) {
    const g = out.get(s.group) || { group: s.group, names: [], ms: 0 };
    g.names.push(s.name); g.ms += ms[s.name] ?? 60000; out.set(s.group, g);
  }
  return [...out.values()];
}

/** Splits groups into n chunks, longest group first onto the lightest chunk. Each chunk's names keep serial order. */
function chunks(n, ms = {}, names) {
  const bins = Array.from({ length: n }, () => ({ names: [], ms: 0 }));
  for (const g of groups(names, ms).sort((a, b) => b.ms - a.ms)) {
    const bin = bins.reduce((a, b) => (b.ms < a.ms ? b : a));
    bin.names.push(...g.names); bin.ms += g.ms;
  }
  const order = new Map(SUITES.map(s => [s.name, s.index]));
  for (const b of bins) b.names.sort((a, b2) => order.get(a) - order.get(b2));
  return bins.filter(b => b.names.length);
}

/** Recorded per-suite wall times (test/e2e-timings.json, written by EPOCH_E2E_TIMINGS), as name -> ms. */
function timings(file = require('node:path').join(__dirname, 'e2e-timings.json')) {
  try { return Object.fromEntries(JSON.parse(require('node:fs').readFileSync(file, 'utf8')).suites.map(s => [s.name, s.ms])); } catch { return {}; }
}

module.exports = { SUITES, ALIASES, MARKS, SHARED, expand, groups, chunks, timings };

if (require.main === module) { // node test/e2e-suites.js: self-check
  const a = require('node:assert');
  a.deepStrictEqual(expand('wave5,ui'), ['ui', 'base', 'listen', 'image', 'voice']);
  a.deepStrictEqual(expand('aiset', true), ['aiset']);
  a.deepStrictEqual(expand('notespanel', true), ['notespanel']);
  a.equal(SUITES.find(s => s.name === 'notespanel').file, 'e2eW10NotesPanel.js');
  a.deepStrictEqual(expand('stt', true), ['stt']);
  a.strictEqual(SUITES.find(s => s.name === 'stt').file, 'e2e-stt.js');
  a.throws(() => expand('nope'));
  const all = SUITES.map(s => s.name), c = chunks(3, { core: 500000 });
  a.deepStrictEqual(c.flatMap(b => b.names).sort(), [...all].sort(), 'every suite in exactly one chunk');
  for (const b of c) for (const g of groups(b.names)) a.deepStrictEqual(g.names, groups().find(x => x.group === g.group).names, 'a group is never split');
  a.ok(Object.values(MARKS).every(m => all.includes(m)));
  for (const x of SUITES) if (x.group !== x.name) a.ok(!SUITES.some(y => y.name === x.group), 'a group name is never also a suite name: ' + x.group);
  console.log('e2e-suites ok');
}
