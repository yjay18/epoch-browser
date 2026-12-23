# Testing

Root [AGENTS.md](../../AGENTS.md) owns the non-negotiable test safety contract.
Use only disposable data/download/workspace folders, synthetic inputs and local fake providers.
The standard Node gate does not launch Electron:

```sh
cd app
npm run check
npm run check:docs
npm run docs:generate
```

`npm run check` runs the commands in `test/checks.json` one at a time; each check must end its output with a line saying ok or passed, so a check that stops early fails the gate.
`check:docs` compares generated output in memory and never repairs it.
`docs:generate` writes only the decision index and generated area file blocks.
Enable the optional fast pre-commit guard from the repository root:

```sh
git config core.hooksPath .githooks
```

The hook exports the staged snapshot to a disposable checkout and runs `node bin/generate-docs.js --check` there. It validates staged source, catalog and generated docs without dependencies, self-tests or unstaged repairs; run the full Node gate before delivery. `check:docs` additionally runs in-memory regression tests and disposable Git/symlink fixtures, leaving your Git index untouched.
For focused Node checks, use the relevant area page’s commands, then the required gate.
Do not run the legacy real-key driver: only `node test/real-keys.js --selftest` is fixture-only.
The key-file path mentioned in that script is never an approved test input.

Run `node port-dot.js` for the packaged Mac migration logic. It uses disposable folders and a fake Keychain runner. The Node gate includes it. Never test the port on a real profile or Keychain.

## Hidden native checks

Only run these when native execution is in scope; a Node-only task stops above.
Never run e2e while another process edits the same checkout, even with the shared lock.
The lock serializes Electron runs; it cannot freeze source files.
From `app/`, select comma-separated suite names from [e2e-suites.js](../test/e2e-suites.js):

```sh
node test/run-parallel.js --only <suites> [--no-shots]
node test/run-parallel.js --serial --only <suites> --no-shots
test/electron-lock.sh npm run smoke
test/electron-lock.sh npm run shot -- <dir>
```

`run-parallel.js` acquires the shared lock itself; do not wrap it in a second lock.
Intel checks run the same suites on upstream Intel Electron under Rosetta (§282), one chunk at a time because
translated renderers load the machine heavily:
`ELECTRON_OVERRIDE_DIST_PATH="$(node build/electron-dist.js x64)" node test/run-parallel.js --max 1 --only <suites> --no-shots`.
The quick Intel launch check is the same override with `test/electron-lock.sh npm run smoke`; it allows 5 min under Rosetta (§337).
Use an absolute output directory for screenshots. See [shot.js](../shot.js) `EXPECTED_PNGS`
for the current expected count; do not copy a count into documentation.
`e2e.js`'s `shot` suite runs the full sweep as four sequential `EPOCH_SHOT_CHUNK=k/4` processes into one output directory (without setting `EPOCH_SHOT_PASSES`) and verifies the combined inventory. Manual `npm run shot -- <dir>` accepts `EPOCH_SHOT_CHUNK=k/n` to keep one process under `SHOT_TIMEOUT_MS`.
`shot.js`, `e2e.js` and `test/run-parallel.js` count `MaxListenersExceededWarning` lines and report per-chunk counts, totals and top sources; set `EPOCH_E2E_MAX_LISTENER_WARNINGS=<n>` to fail above a threshold (off by default).
`--no-shots` skips screenshot coverage; report that limitation explicitly.

For steering, queued questions, approvals, site prompts, docked chat and Ghost tabs, set `EPOCH_SHOT_PASSES=passAgentControl` on the locked shot command. This opt-in pass stages synthetic tasks on loopback pages with no model or permission grant. It also checks the bar at 760px and Ghost tab controls down to 390px. Pair it with `asks,ui,chatui,yescards,mention,devtoolschat,pass6,phaseD,pass45` for real actions, focus, replay and delivery.
The `packaged` suite inspects package paths/fuses; it never launches the packaged application.
Native harnesses must retain hidden windows, mock Keychain, device stubs and throwaway paths.
Do not run live camera, microphone, picture-in-picture or real macOS full-screen experiments as tests.

## Suite routing by area

These are exact names, not inferred from filenames; [the suite table](../test/e2e-suites.js) is canonical.
The runner expands a requested suite to its whole dependency group in serial order.
`main` and `chattail` are group identifiers, not selectable suite names.

| Area | Suites to consider for the changed behavior |
| --- | --- |
| shell-ipc | `everyday,core,pass45,pass5d,panels,ui,performance,quick,w2keys,polish,sidetabs` |
| tabs-navigation | `everyday,tabpass,tabsfix,w6tabs,tabs2,browse,wave2nav,fs,w2apps,relaunch,sidetabs` |
| chat-agent | `pass4,pass46,pass5b,pass6,context,wait,asks,permissions,chat,steps,markdown,chattabs,chatui,yescards,devtoolschat,stuck,ctx,tabsread,mention,bgread,titles` |
| ghost-viewer | `phaseD,pass45,chatview,viewer2,bgread` |
| internal-pages-docs | `notes16a,notes16b,notes16c,docs,notes,notespanel,draw,file,siterestyle,restyle,restyle2,restylemotion,phaseB` |
| privacy-blocking | `core,safe,scriptlets,w3guard,permissions,google,aimarked` |
| profiles-spaces | `pass45,spaces,d1,migration,relaunch` |
| downloads | `everyday,core,downloads,dl` |
| lab | `pass5c,labclean` |
| dashboards-widgets | `dash,pass5f,widgets60,widget,wview,wcar,wdesign,w4layout,w4sources,w4local` |
| voice-media | `base,listen,stt,image,voice,stream,d1,copy` |
| extensions-plugins | `pass5a,ext,store` |
| identity-autofill | `fill,phaseC,google,onepassword` |
| providers-spend | `pass4,pass46,pass5e,aiset,reasoning,base` |
| storage-import-recovery | `migration,crash,phaseF,w3import` |
| schedules-memory | `phaseE,w3ai,mem,sched,schedpanel` |
| build-install | `mcp,packaged,phaseF` |
| tests | `core,shot,phaseA,r4` plus every changed harness’s suite |

`home18` covers persistent Home, legacy session cleanup, lazy spaces, save/relaunch and the Home design picker.

`notes16a` covers shared note formatting, find/replace, code colours, word count and session focus mode in both surfaces.
Its Node counterpart is `node test/w16-notes-a.js`; its four dark/light captures run through `shotW16NotesA.js`.
`notes` exercises the full Notes workspace; `notespanel` independently exercises the native sidebar panel.
`stt` uses loopback streaming and fake capture for transcription and site-caption restoration.
Passkey native regressions (`test/e2eW10Passkey.js`) run through `google`; no `passkey` suite name exists.
Focused Node entry points are `node test/w10-notes.js`, `node test/w10-notes-panel.js`,
`node test/w10-passkey.js`, `node test/w10-stt.js` and `node test/w10-stt-regressions.js`;
the required gate includes all five plus the existing downloads checks.

`node test/wave2-keys.js` checks legacy shortcut preservation and clipboard refusal for warnings/app-owned files. `node importers/chromium.js` and `node test/wave3-import.js` enforce the Helium service/account with synthetic login decryption; the importer self-check also mocks both security CLI lookups.

`w2keys` also covers bundled bang suggestions, native MRU cycling from page/bar and copy-link input with an in-memory clipboard. `w3import` covers the synthetic Helium picker/preview. Existing `shot.js` passes `passWave2Keys` and `passWave3Import` capture the IMDB suggestion, shared shortcut rows and Helium source list. Select those two capture passes with `EPOCH_SHOT_PASSES=passWave2Keys,passWave3Import test/electron-lock.sh npm run shot -- /tmp/epoch-keys-import-shots`. No additional suite or capture count is introduced.

Light depth selects affected checks; full depth includes boundary consumers and broad regressions.
The mandatory Node gate stays the same. Native omissions must remain visible in the report.
`test/lab-native-probes.js --native` is a separate macOS sandbox probe, not a Node-safe command.
Read its fixture setup and security limitations in §21 before a separately authorized native run.

## Load-sensitive failures and cleanup

§113 defines adaptive concurrency and a single isolated rerun after high-load failures.
§116 amends stale-lock reclamation and descendant process cleanup.
The lock uses `/tmp/dot-electron.lock` with PID/start-time identity and ordered tickets.
Do not delete a live lock or kill unrelated Electron processes to make progress.
The runner’s default idle limits are eight minutes per chunk and twenty for screenshots.
`EPOCH_E2E_IDLE_MIN` can explicitly change that timeout; it is not a correctness fix.
Known timing-sensitive checks include `test/w9-bgread.js` (300 ms races),
`test/wave5-base.js` (25/80 ms abort race) and Electron readiness/animation captures.
If a check fails under load, retain the failure, rerun it alone after work settles and report both results.
A repeatable isolated failure is a real failure; do not loosen assertions or add sleeps blindly.
Hidden captures omit native traffic lights and cannot prove real window dragging/full-screen transitions.

`node test/aioff.js` (already in `test/checks.json`) checks AI disable, retry/cancellation races, retained Teach state, local watch/computed refresh, local Recall and IPC names without Electron. `node chat-store.js` covers translation cap/accounting refusal after disable; `node looks.js` covers installed Home AI stamps on load and live refresh. Hidden suite `aioff` and captures `passAiOff` cover the minimal shell, Settings and Home.

`node test/quiet-launch.js` covers §§238–239 without Electron, including legacy migration exclusion and launch-time restart retries with deferred network checks. `node test/wave2-apps.js` checks the site-app page/chrome gate boundary. Hidden `core` checks the first-web-page gate against its loopback fixture; `welcome` covers the sheets, Minimal, provider setup with loopback model lists, tour navigation, Skip, Finish, Escape and reopening; `aioff` retains AI-off surfaces. `passAiOff` captures welcome, provider setup, quick and AI tour steps as well as AI-off surfaces. Test modes never show welcome automatically. Node `test/welcome.js` covers tour content, sender checks and key validation. The stream suite checks that component downloads are disabled and tests media policy with built-in Clear Key.

`node test/welcome-modal.js` covers the welcome modal's shortcut, native view, AI-off key and capture cleanup regressions without Electron. `passAiOff` uses named waits; its handoff does not restore address focus. Its fixture cleanup closes partial HTTP connections, and shot wait deadlines include pending renderer promises.

`node test/welcome-example.js` checks the packaged offline response, protocol/session lifetime, transient tab and CSS behavior, navigation gate reporting and Recall exclusion. `tourtargets` is the hidden matrix for every step in both quick and AI tours, starting from one Home tab or ten background tabs plus an active Home tab, with Sidebar closed. It requires a visible spotlight at every step and verifies original tab restoration on Finish, Skip and Escape, plus cleanup on window close. `passAiOff` includes the premade Restyle demonstration; use shot.js for the current full count.

Tour follow up regressions: `test/welcome-example.js` covers per demonstration
cancellation, stale CSS keys, Back restoration, focus calls and dark text
contrast; `test/w7-chattabs.js`, `test/w8-mention.js`, `tab-actions.js`,
`tab-groups.js`, `tabs.js`, `page-context.js` and `test/wave2-apps.js` cover the
agent inventory, mutation, search, mention and Handoff boundaries. Hidden
`tourtargets` reads real Chromium document focus after native activation and
sends native Tab and Escape, without focusing the shell from the test. Its
hidden shell and example are unthrottled for this check. `passAiOff` waits for
the completed restyle transition, visible spotlight and dark body before capture.

§242 expands `welcome` with native arrow/Enter selection, Paid-before-Free order,
reduced motion and wide/narrow welcome geometry. `tourtargets` records quick-tour
activations, URLs, CSS insertion calls and callout route changes, including Back
from Shield. It requires the plain example only at Shield and no inserted example
styles. Node `test/welcome-modal.js` holds route cleanup promises to verify that
the callout cannot advance early; `test/welcome-example.js` asserts restoration
before close. `passAiOff` adds welcome-dark and welcome-narrow-light/dark scenes
over Dotted Home, and uses paid rows for its connected/error provider capture.
Run `node test/run-parallel.js --only welcome,tourtargets,aioff --no-shots` and
`EPOCH_SHOT_PASSES=passAiOff test/electron-lock.sh npm run shot -- /tmp/epoch-welcome-shots`
for separate hidden interaction and visual evidence. Do not run them during edits.


§§243–245 Node checks: `node test/release.js`, `node test/updatefeed.js`,
`node test/feedback.js` (all included in `npm run check`). Build/sign/notary runners
are fakes; configuration uses disposable files. Hidden `feedback,updatefeed`
use a temporary EPOCH_RELEASE_CONFIG and a local HTTP receiver; test mode refuses
update staging. Run separately after edits:

```sh
node test/run-parallel.js --only feedback,updatefeed --no-shots
EPOCH_SHOT_PASSES=passFeedback test/electron-lock.sh npm run shot -- /tmp/epoch-feedback-shots
```

The shot sends nothing. It adds one image to shot.js's expected count. Native
regression coverage for shared modal guards: `welcome,tourtargets,w2keys`.

§§247–252 expand `node test/release.js`, `node test/updatefeed.js`, `node test/quiet-launch.js`, `node keys.js`, `node build/after-pack.js` (all in `npm run check`) and hidden `updatefeed` (including two-profile single-download/single-prompt and install-lock checks using injected fakes, never real moves or quits). §443 adds `node test/github-feed.js` (in `npm run check`) for offline GitHub redirect, early-channel, draft release, no-bridge and `0.2.0 alpha` label checks over in-memory streams and mocked CLI runners. Capture Settings › About and update cards with `EPOCH_SHOT_PASSES=passF test/electron-lock.sh npm run shot -- /tmp/epoch-about-shots`.

§257 hidden suite `visualizer` exercises owner entry points and capture lifetime.
§339 adds band isolation, gain, decay and frame-rate checks to `node test/visualizer-sync.js`. The design capture writes 52 PNGs. For each design inspect calm, build, drop, verse and chorus, then check mini and the Home clock against the music.

§338 also exercises the gallery, picker, local lyric file and seek on a disposable song with AI disabled. The reader capture uses invented lyrics. Pass `--tiles` after the output directory to regenerate the single gallery WebP from the real designs in menu order. Inspect the output before replacing `pages/visualizer/scenes.webp`.

Its native probe plays a −80 dBFS fixture through Epoch's tab capture handler,
checks restored playback and mute, and records the permission details.
Microphone exercises use device-free fixtures. The §259 native panel
probe is a separate opt-in for a normal, unsandboxed macOS session. It checks the hidden
panel's native bounds against every display before calling `showInactive()`
and skips the show if macOS clamps those bounds onto any display. It compares
focused window and WebContents and checks that hiding the panel releases
capture. The regular gate keeps all panels hidden. To run the offscreen probe
in a normal, unsandboxed macOS session, add `EPOCH_VIZ_PANEL_NATIVE=1` to a visualizer-only run.
§260 exercises the registered
permission handler, the listener’s MediaRecorder on a synthetic stream, and a
loopback ElevenLabs endpoint for lyric policy, cancellation and accounting. From `app/`:

```sh
env -u ELECTRON_RUN_AS_NODE node test/run-parallel.js --only visualizer,listen,stt --no-shots
test/electron-lock.sh env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron test/visualizer-shots.js /tmp/epoch-visualizer-shots
test/electron-lock.sh env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron test/visualizer-reader-shots.js /tmp/epoch-reader-shots
```

§412. Compare the live Paradox handovers with the clock at 30, 60 and 120 Hz. Run each rate in its own output directory. This uses synthetic beats and hidden Electron. Dwell frames advance at 10 Hz. The three seconds before the scheduled exit and the handover run at the selected rate. It saves the adjacent rendered images on both sides for comparison, checks for lost or black frames and measures average per-channel change on an 80 × 45 sample. The 12-level bound applies to the exposures that should match, including the night desk, drawn sheet, entrance and eclipse. The script does not measure realtime throughput.

```sh
test/electron-lock.sh env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron test/paradox-shots.js /tmp/epoch-journey-30 --journey 30
```

§295 adds `node test/paradox-act4-geometry.js` to the Node gate. It samples the same part layout that the Act IV renderer consumes, including the shared front-face projection and exploded layers. The test checks rendered tooth outlines, pitch-center distance, inverse tooth speeds and the escape wheel’s beat lock without WebGL.

§297 adds `node test/paradox-act5-score.js` to check all eight cathedral cues at review and live pace. The hidden Paradox capture script includes Act V and the watch handover.

§327 checks the Pop-up book score with `node test/paradox-act7-score.js` and its fold geometry with `node test/paradox-act7-geometry.js`. The hidden menu check jumps to Act VII and inspects its entry chapter.

§302 adds `node test/paradox-act6-score.js` for the eight Shadow play cues at 72, 128, 360 and 480 beats, camera motion, and the two-sided paper screen. The hidden visualizer suite checks that the Act menu jumps to Shadow play. Use the `acts=360` hash override for the full standalone score and the default clock for the six-act review journey.

§306 extends the Shadow play score check to both tessellated city casts, the stair gap and exact fixture drop events at beats 96 and 288, including quiet-clock fallback. The Act menu assertion also checks the opening cue and clears the release history on entry.

§303 adds lamp-axis camera coverage to the Act VI score check.

§305 extends the Act VI score check to all seven chapter boundaries and samples the full 180-second camera path at 30 Hz. It checks eye and lens continuity, viewing distance, per-frame travel and rotation, and clearance around the paper on both crossings.

§304 also checks that the classic sculpture's projective chart preserves the two silhouette coordinates along each lamp ray.

Physical output and playback on real media services remain manual checks.

The hidden `draw` suite covers Library search, placement and saved selections. Select `passDrawLibrary` with `EPOCH_SHOT_PASSES` for the light and dark Library captures.

§330 checks the plotter score and projected geometry with the two paradox-act8 Node checks.

§444 adds `node test/restyle-motion.js` (in `test/checks.json`) and hidden suite `restylemotion` (`test/e2eRestyleMotion.js`). Run `node test/run-parallel.js --serial --only restylemotion,restyle,restyle2,wdesign --no-shots` for native restyle motion and widget-filter coverage.

§447 adds the hidden `everyday` suite (`test/e2eEveryday.js`): closing and quitting, windows, app windows, private downloads, documents a page builds, app links, outside agents, menus, local files and the rail. `EPOCH_EVERYDAY_PART="local files" node test/run-parallel.js --only everyday --no-shots` runs one part. Its `quitting` part starts a child run that really quits. Select the rail pictures with `EPOCH_SHOT_PASSES=passTabs`.

The bar shows one question at a time, so one a suite leaves open blocks every later suite in the same process. `e2e.js` fails the suite that left it ("… leaves no question open"); answer it in the suite's `finally`.
