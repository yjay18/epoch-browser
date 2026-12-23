# tests

Owns Node regressions, hidden Electron harnesses, fixture routing and screenshot capture.

## Entry points

`test/e2e-suites.js`, `test/run-parallel.js`, `test/electron-lock.js`, `test/electron-lock.sh`, `e2e.js`, `shot.js`, `test/docs-drift.js`.

## Dependencies and consumers

Consumes source modules through fakes and disposable paths. Native runs use suite routing; docs drift consumes the generator’s in-memory projection and uses a disposable Git repository for staged-hook and symlink regressions.

## Invariants and impact

Use the safety contract and commands in [testing.md](../testing.md). Keep whole suite dependency groups together. Never mistake Node evidence for native interaction or visual proof. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§451. `sidetabs` covers the Mac's side tabs: full height, the row for a question, find and a run, lists beside the side bar, messages, bookmarks, auto-hide and the collapsed width. `node motion.js` covers the same frames without Electron, and Windows, which keeps its row.

§447. The hidden `everyday` suite covers closing, windows, app windows, private downloads, page-made documents, app links, outside agents, menus, local files, the rail and quitting. `EPOCH_EVERYDAY_PART="local files"` runs one part. It answers native questions itself; other suites use the `sheet` stub in `e2e.js`, which answers Stay, so a suite that closes a window with a running download answers for itself. `e2e.js` fails a suite that leaves a question open in the bar. Select the rail pictures with `EPOCH_SHOT_PASSES=passTabs`.

§444. `shot.js` splits the 68-pass full sweep into four sequential chunks (`DEFAULT_SHOT_CHUNKS = 4`, `FULL_PASS_SPECS`, `parseChunk`, `shotChunks`) selected with `EPOCH_SHOT_CHUNK=k/n` without setting `EPOCH_SHOT_PASSES`; chunk `1/n` captures the five basic `1280x800` scenes, only chunk `n/n` runs `1440x900`, `pass46` and `pass5c` initialize `openrouter` when missing, and `e2e.js` runs all four chunks into one directory and checks the combined `EXPECTED_PNGS` inventory (extending outer `harness-timeout` to 2,400 s only for `shot`). `shot.js`, `e2e.js` and `test/run-parallel.js` count `MaxListenersExceededWarning` lines and report per-chunk counts, totals and top sources; `EPOCH_E2E_MAX_LISTENER_WARNINGS` enforces an optional cap (off by default). Extra Node regressions cover chunk partitioning and `pages/chat.js` draft/context races (`test/w9-shot-regressions.js`), failed permission saves with retry and simulated restart (`test/phase-a.js`), second-window isolation and tab-switch expiry for external-app offers (`test/w6-browse.js`), and two simultaneous chat tasks with steer/stop plus replay retention boundaries (`test/w6-chat.js`). `node test/restyle-motion.js` (in `test/checks.json`) tests the ten Restyle motion timing longhands, widget refusal, guarded animation sampling and frozen-frame review passes; hidden suite `restylemotion` (`test/e2eRestyleMotion.js`) checks computed motion timing and single-click Undo.

§443. `node test/github-feed.js` (registered in `test/checks.json`) exercises GitHub regular and early transport over in-memory Duplex streams (no sockets or network), strict redirect/host/tag/filename refusals, Windows staging/write-refusal/tamper checks, draft-only `--github` and `--verify-only --no-build` release flows with mocked `gh`, optional VMP compatibility (§425), no-bridge enforcement and the `0.2.0 alpha` label. `test/release.js` adds focused GitHub config, `channelFeed`, `--github` CLI refusal and version/label regressions.

§440. See [Voice and media](voice-media.md#verification) for request and Settings coverage. Use generated
values for custom style checks and keep session instructions out of fixture records.

§439. Run `node test/voice-live.js` for both Live relays, duration and backend costs, channel events, transcripts, manual turns and tool authority. Hidden voice covers mode controls, hold to speak and the microphone indicator.

§438. Run `node test/gemini-live.js` for constrained setup, PCM, rotation, transcript delivery, tool cancellation, taps, spend and playback interruption. The hidden base and voice suites cover keyed Settings choices, device-free Gemini microphone controls and web sender refusal.

§437. Run `node test/wave5-gemini.js` for Gemini request, failure and spend checks. Hidden `base` exercises provider groups and voice persistence. Hidden `image` checks mask pixels, image dimensions, transparency, PNG provenance and in-memory clipboard bytes. Include `aiset`, `aioff` and `aimarked` alongside the §436 suites.

§436. Use the Wave 5 Node checks and the hidden base, voice, listen, stt, image, stream and copy suites. The speech and transcription fixtures share loopback WebSocket framing. Check synthetic PCM and playback rate with the mock player, keeping native test playback muted.

§433. Use node test/schedule-background.js for clock, consent, window lifetime and fake OS scheduler checks. The hidden sched suite verifies both editors and a windowless ghost against loopback with a fake provider. Never register host jobs in tests.

§432. Run `w6tabs` for the floating address field. It exercises the real menu action, both rail widths, URL and title matching, keyboard and pointer selection, cancellation, navigation, search resolution and switching back to horizontal tabs. The search check intercepts creation before any network request.

§414. Flush pending history before deleting a disposable smoke or shot directory on exit. Keep caller-managed relaunch folders intact. A normal quit already flushes as each window closes.

§270 adds the `lyric-timer.js` Node check, clock-model checks in `visualizer-lrc.js`, and hidden checks for vocal onset accuracy on synthetic singing over kicks, pause and seek latency, the hashed timing nudge and delay compensation.

§269 adds Node checks for lyrics parsing and LRCLIB response handling, plus hidden loopback coverage for timed lyrics and iframe clip policy.

§266 extends hidden visualizer coverage with loopback lyrics, synthetic recorder and playback signals, and HTML full-screen layout. Negative upload assertions await main-process clip handling.

§268 strengthens `test/e2eSiteSwitches.js` (annoyance network rules, real `easylist-newsletters` scriptlet on `clutter.test`, `#annoyancesOn`, `#shieldAnnoyances`, and `Site broken?` clearing an active `annoyances: false` override), updates `test/visualizer-shots.js` to capture real `pages/start.html` + `pages/start.css` over `#epoch-viz-home` instead of a painted clock, adds Node checks in `usage.js`, `blocker.js` and `test/dotted.js`, and adds a separate regression block to `test/e2eVisualizer.js` covering spending rows, Settings focus/draft preservation, `WEBGL_lose_context` recovery, Home `directGL`/Dotted pause, and mini rAF idleness.

§259 extends the hidden visualizer suite with placement, rate, capture lifetime and trusted input checks and the standalone fixed-clock pass with Home and mini captures.

§§247–252 expand Node `test/release.js`, `test/updatefeed.js`, `test/quiet-launch.js`, `keys.js`, `build/after-pack.js` and hidden `updatefeed` to cover app-wide update state, one download and one prompt across two profiles, the `Already installing` lock, legacy `github-updates` token retirement/purge, Ed25519 manifest signing/tampering/key/channel checks, Move to Applications fakes and writable-parent gating, Early builds channel selection, release notes, 10-entry sanitized history, and injected-runner one-command releases (`keygen`, `promote`, site vault sealing and secret redaction). `passF` is selectable via `EPOCH_SHOT_PASSES=passF` without changing `EXPECTED_PNGS`.

§256 expands `node test/feedback.js` and hidden `feedback` to cover per-profile/private-window error-ring isolation via `webContents.session` and `profiles.tag`, rejection of `,`, `;`, `<`, `>`, `"`, whitespace and control characters in `replyTo` (main and renderer), and `console.error` logging from the `unhandledRejection` listener.

§§253–255 expand `node test/feedback.js` and hidden `feedback` to cover long page addresses (>2,048 query/hash stripping and over-long path hiding with raw-URL tracking), Crockford report IDs with retry reuse and `Sent · <id>` confirmation, `replyTo` validation, the memory-only 20-line sanitized error ring and preview, strict `feedback:send` input type checks, and screenshot redaction boxes decoded from the sent JPEG with near-black interior pixels (inset 2 px).

§246 adds deferred feedback preparation checks for disabled Send, main-process refusal, final screenshot selection and cancelled capture completion. Hidden `feedback` and `passFeedback` wait for the sheet's `data-ready="true"` before checking or using the prepared controls; thumbnail and payload assertions remain strict.

§§243–245 add Node `test/release.js`, `test/updatefeed.js` and `test/feedback.js` to the required gate. Hidden `feedback` and `updatefeed` use `test/release-fixture.js` with disposable EPOCH_RELEASE_CONFIG and loopback HTTP; the existing test/*fixture* exclusion classifies this synthetic helper. `passFeedback` adds one unsent sheet capture; shot.js owns the count. Run these suites/captures separately after edits; Node evidence does not prove native behavior or appearance. Feedback preparation uses the real tour registry in Node coverage, including example exclusion and the renderer-to-main open path; the hidden command check awaits its result and stops on failed prerequisites.

§242 adds Node keyboard and deferred transition regressions plus restore-before-close ordering. Hidden welcome adds native arrow/Enter, provider ordering, reduced motion and 1280 × 800 / 420 × 700 fit checks. Hidden tourtargets records quick-tour tab activations, navigation URLs, CSS insertions and callout route changes in fresh and crowded states, asserting example exposure only at Shield and no example styling. passAiOff adds dark welcome with keyboard focus and narrow light/dark welcome captures; provider results now use the first paid rows. These are authored checks, requiring an owner-run native/visual pass; shot.js owns the image count.

§241.1 follow up checks native focus restoration through document focus and native Tab/Escape delivery, Back restoration, delayed CSS insertion races, explicit dark text contrast, and agent/search/mention/Handoff exclusions. Restyle capture waits for finished transitions, a real spotlight and dark body.

§241.1 adds test/welcome-example.js for the offline response allowlist, temporary tab reuse, CSS ownership, late cancellation and original tab restoration. The hidden tourtargets suite checks every quick and AI step in fresh and crowded Home states, without fallback, and checks Finish, Skip, Escape and window close cleanup. passAiOff adds tour-restyle after the premade CSS is applied. The canonical image count stays in shot.js.

§241 adds Node test/welcome-modal.js for shortcut/native-view isolation, AI-off resume/save refusal, address-focus handoff and partial HTTP fixture cleanup. Provider/key self-checks cover inline error and refresh provenance. shot.js bounds even unresolved wait predicates. The welcome and AI-off capture waits are named and close without restoring address focus. Hidden welcome adds Peek, shortcut, echo and AI-off key-write checks; rerun it and passAiOff for native evidence.

§238–§239 add node test/quiet-launch.js for fresh/legacy detection, actual disposable migration, the one-shot gate and local update retries before any page. §425 disables component updates in every mode. test/wave2-apps.js also covers the site-app navigation reporter and its page/chrome boundary. Hidden core checks the unresolved gate before its first fixture navigation and resolution afterwards; §240 welcome replaces the old bar prompt acceptance with hidden sheet, key setup and tour coverage. Node test/welcome.js checks the model/copy, key validation and sender boundary. passAiOff replaces the single minimal-start capture with welcome, provider setup with connected/error rows, quick tour and AI tour captures. EXPECTED_PNGS in shot.js remains the count authority. These native additions require a later hidden run.

§234 amendment: The existing `node test/aioff.js` gate entry covers retry/abort races, retained Teach state, local watch/computed refresh, Recall and IPC names; `node chat-store.js` covers no post-disable translation caps/accounting and `node looks.js` covers Home stamps on load/live changes. AI-off captures explicitly select Dotted and return the fixed Home to its start renderer, avoiding the selected-pass City wrapper. Hidden aioff asserts a real fixed Home off stamp, a seeded hidden Plan usage card, refused dashboard chat/Looks changes and available local Recall.

AI-off acceptance and captures use a disposable space, preserving existing Home/dashboard renderers and Settings tabs. Dotted is configured on the profile store before creating the fixtures, without refreshing existing Homes. Cleanup removes the space and its fixed Home, restores the prior space/active tab, complete Home theme state and window dashboard metadata, and acceptance restores its search template and exact prior provider override. `node test/aioff.js` replays both drivers with inert renderers across success and injected failures, including an ordinary search that replaces the active renderer and failures while Recall or a dashboard is open. Native order and rendering remain separate checks.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§233 expands `passMaterials` to 74 scenes: the existing 53, sixteen opposite-mode captures, four custom-colour menus and Settings Looks. Existing material scenes pin native mode; every scenario clears unrelated overrides. Mode/colours restore with theme/auto/layout/Home/sidebar options even on failure. Two-second renderer bounds and labelled waits remain. `node colour.js` joins the required gate; review regressions cover invalid patch non-mutation, stale-theme colours/removal, legacy look defaults, live colour-history coalescing, alpha-aware best-effort nudges, active-variant edits and renewal followed by Undo/Restore; plugin/Looks/Settings/material checks cover variants, guard arithmetic, byte-identical Classic output, exact renewal and cached edits, persistence/Undo, live Home data-dotted-look, colour throttling/reset/hiding and all capture names. `pass5a` adds hidden native scheme/bg, fake appearance, owner accent/reset and Classic visibility assertions; these require the owner's separate native run.

§228–§232 add `passMaterials` / `test/shotMaterials.js`: fifty-three 1280 × 800 scenes (twelve each for Smoked, Instrument, Ink and Phosphor over local white/dark pages, one live-switched Home per material, and one Epoch light Home), selectable with `EPOCH_SHOT_PASSES=passMaterials`. Home loads under Epoch dark before any material switch; each Home capture waits for both live token and host-look datasets before freezing that verified host look to render a complete frame synchronously while hidden. Home background throttling is disabled and restored on exit; all renderer scripts are bounded to two seconds and readiness/font probes retain labelled wait failures. Auto theme selection is disabled for the pass and restored with the prior Home options. The pass waits for the material dataset and surface/overlay readiness, then restores theme/layout and closes its temporary window. `node test/materials.js` covers every selector in all four material sheets and base, token/geometry contracts, a fixed Smoked paint declaration fingerprint, reference-theme contrast arithmetic including muted labels, inverse rows and focused fields, static regressions for ID-qualified inverse rows/submenu exclusions, important primary paint and Ink badge text, and capture orchestration, hung Home probes and failure cleanup using fakes; `node looks.js` covers additional refresh targets. Native rendering and visual contrast remain separate evidence.

§34 makes readiness/history deterministic. §113 owns adaptive parallel groups and load-aware reruns; §116 amends lock reclamation, descendants and stalled-run cleanup. EXPECTED_PNGS in shot.js owns the scene count. Fixture files are excluded explicitly in catalog.json.

The full run includes the selection preview and sign-in review. It checks for distinct filenames and five basic scenes at the larger window size. A duplicate capture cannot replace a missing one. Named passes and motion frames stay separate.

`shotW22Draw.js` enables animation frames on hidden drawing tabs. The Library capture waits for three loaded thumbnails with layout boxes, including previews supplied through `srcset`. Before capturing Boards it checks for pixels at the frame and all four card outlines. Loaded scene counts alone cannot establish canvas paint readiness.

§150 adds `node test/w16-notes-a.js`, hidden suite `notes16a` and four `shotW16NotesA.js` dark/light captures through `passW9Docs`. The Node suite executes production block/tool handlers with inert DOM/range fixtures and covers source preservation, history, literal search, offline syntax tokens, counts, legacy storage and existing IPC validation. Native and visual checks remain separate.

§151 adds `node test/w16-notes-b.js`, hidden suite `notes16b` and two `shotW16NotesB.js` captures through `passW9Docs`. Node coverage includes organisation, authority, Trash, templates, the combined editor More menu and lossless replacements across tags, wiki links and highlights. Both shot modules contribute to `EXPECTED_PNGS`.

§152's merged Notes fixtures share `test/notes-harness.js`: renderer scripts retain thrown messages and state,
panel cleanup pairs Leave with Resume and returns to the tree, and panel setup waits for the canonical row's
selected URL/editor before Look readiness. Autocomplete uses native Return and waits for insertion before blur.
`w16-notes-b.js` checks retained-panel reuse; `w16-notes-c.js` covers templates across every purge path, last-reference
cleanup and literal merged inline syntax. These Node checks do not prove native input or screenshot appearance.

§149 orders Dotted shots as profile Look configuration, explicit `looks.apply` to Home, Look dataset readiness, freeze and frame readiness. Timeout errors include `frameReady`, `epochTheme` and `EpochThemeHost.status()`. `node test/dotted.js` covers throwing native surfaces and executes the shot pass with asynchronous Look application and failed readiness waits; it does not prove Electron captures or visuals.

§134 replaces the background-media bar-chip captures with clear-address-bar scenes while playback continues. The standard PNG count stays unchanged; the removed chip motion scenes use the separate generated motion manifest. W2 and W6 retain media state/action coverage, and W2 retains the visible sidebar player check.

§135 adds Node block/clipboard/undo and production editor-handler checks. `docs`, `notes` and `notespanel` share
`e2eW11Editor.js` for native in-place typing, conversions, slash menu, nesting, tasks, autosave/revisions, focus locks,
Markdown copy through an in-memory, promise-shaped clipboard, and undo/redo. It sends Electron accelerator key names
(`Right`, `Down`) and waits for each keyup, since `sendInputEvent` is queued apart from `insertText`; the whole
document, including the formatted link paragraph, must survive the later edits exactly. Existing Docs/Notes screenshot names and EXPECTED_PNGS remain unchanged.

§136 adds `test/w11-docs-regressions.js` to the Node gate: one regression per review defect and the native-style
placeholder/heading/link/slash sequence, using both production editor/save handlers for IME close/save failures.
Every numbered regression was observed failing against `e9644d1`. DOM retention and render/sync counts verify
changed-block work without timing thresholds. The native driver and its assertions remain intact.

§138 covers image clipboard completion and failures in `test/wave5-image.js` with a fake Electron module. The image e2e replaces all six supported clipboard methods with an in-memory implementation, uses async `write`/`read` and real `ClipboardItem` objects, checks PNG copies from the card and editor, and restores methods in `finally` without reading or writing the system clipboard.

The §139 restyle controller/audit regressions run through `node test/w11-restyle.js` and the required Node gate. `test/w8-restyle.js` covers guarded apply, rollback, preview and concurrent Keep with fake capture adapters; `node chat-store.js` checks streaming fake-provider calls, vision/text fallback, caps and aggregate costs. Hidden `restyle2` coverage scripts three passes, checks the progress row, feeds unreadable CSS into the audit and verifies corrected CSS plus Before/After and chat Undo. Legacy loopback providers route review calls separately from tool queues. §142 adds current hide exemptions, retained baseline coverage, protected hide scopes and empty-audit refusals, stalled-renderer removal order, and Keep during initial preflight/consent/read. Node coverage executes the yes-cards page's DOM/stylesheet rewrite callback and judges equivalent replacements ahead of fillers, rejecting unreadable replacements beyond the ordinary sample. The hidden post-navigation Undo waits for the bar's bound URL and clicks once; a Node replay must fail when that click is dropped, with stale-target refusal tested separately.

§143 adds node test/dotted.js to the Node gate and the independent hidden dotted suite. Test-only freeze pins design, shape, Look, time and moment progress. §144 separates frozen wall-clock text from animation seconds and checks Look propagation, spatial particle uploads, HDR/fallback and frompage choreography in Node. The hidden suite reads registry per-design rest-frame alpha area, bounding dimensions and occupied tiles in both Looks, so a diagonal streak cannot pass as nonblank. EPOCH_DOTTED_SHOTS composites the root/body backgrounds and respects each context’s alpha convention. Native rendering/performance is separate evidence.

§145 makes Look contracts compare recorded rendering state, with Nebula-only assertions scoped to Nebula. `test/shotDotted.js` adds 24 full Home captures (11 designs × 2 Looks plus 2 dark open moments); EXPECTED_PNGS increases by 24 to cover HTML placement and prototype layers together.

§146 makes generic Home waits follow Dotted/City readiness, scopes legacy scene suites and shots to City with theme/background restoration, and shares shot.js's EXPECTED_PNGS with the screenshot e2e. `test/home-harness.js` is harness-only; Node coverage in `test/w9-shot-regressions.js` checks renderer readiness and cleanup without Electron.

§147 adds Node regressions in `tabs.js` for geometry/unload supersession, stale dashboard playback against a newer Home, foreground/background creation before readiness, and page moments across internal tab replacement, `test/dotted.js` for hidden/superseded presentation, activation before load, host origin rejection and first-dashboard selection, and `test/plugins-settings.js` for the real theme and section controllers together. These use fake views, GPU and weather data; they do not establish native or visual behavior.

§148 adds fake-view regressions in `tabs.js` for synchronous dashboard readiness with pending geometry, renderer reuse, Home preservation, retained web/download/Settings tabs, split ratios, destination/visibility request cancellation and dashboard identity through boundary Back/Forward. `test/dotted.js` checks transferred requests against the destination host's cancellation epoch. `test/wave4-layout.js` checks delayed layout saves across dashboard switches, including a return to the same board with a newer save pending. `test/dashboard-ui.js` exercises the real load and clock handlers for editor-safe dashboard switching and timer focus. Existing native assertions remain unchanged; Electron, native timers, warning history and visual moments require separate native evidence.

Persistent Home fixtures release hosted dashboard renderers with `test/home-harness.js` before replacing store revisions; closing the fixed item cannot perform that teardown. Relaunch inspection loads Homes created while visiting previously hidden spaces before executing renderer JavaScript.

§222: `npm run check` runs `test/checks.json` through `test/run-checks.js`; a check must end by saying ok or passed.

§336: `run-parallel.js` fails a chunk whose checks pass but whose app exits non-zero or on a signal (`quit cleanly after its checks`); `run-checks.js` rejects a final `not ok` line. `--only` runs the whole chunk a suite lives in.

§337: the chunk count no longer depends on `--max`, which only sets how many chunks run at once; `--max 1` runs the same short chunks one after another, so suites stop leaking state into a single long app. `e2eDash.js` sends a themed Home item back to its start page when it finishes, and `e2eScriptlets.js` waits for the shipped blocker engine before checking lists. The hidden smoke check, which also starts every e2e app, allows 5 min instead of 15 s when the engine runs translated (Intel under Rosetta), where the shell can take over a minute to load, and the e2e harness's `until` waits are five times longer there.

## Verification

§221: `node page-selection.js`, `node chat-store.js` and `node test/w8-ctx.js` cover file validation, provider wire gating and binary retention/context fitting. Hidden suite `phase10` covers text/PDF drops, chip actions, text delivery, PDF refusal and oversized text; `phase9` retains picture coverage.

`npm run check:docs`, `node test/e2e-suites.js`, `node test/run-parallel.js --selftest`; hidden suite selection is in testing.md. Under §129, the drift check deletes every hard root rule independently, tests parser failures in memory, and verifies staged/unstaged differences and symlink rejection in disposable fixtures. It never stages or edits the owner’s index. See [test selection](../testing.md).

§130 adds staged external root-instruction symlinks, nonregular instruction files, CRLF checkout conversion with and without LF attributes, escaped header summaries, code-example links/reachability and newly named runtime skill Markdown to the Node regressions.

§153 regressions cover retained-adapter internal-page exclusion across asynchronous work, default dashboard renderer adoption and removed-space disposal. W4 normal/failure teardown switches to a surviving space, removes the fixture space and calls `forgetSpace()`. Peek waits for the target document before setting its live marker; R4 establishes its own loaded page and uses native shell focus/keys. Relaunch checks website startup separately from the implicit Home renderer.

## Files

<!-- generated:files:start -->
- [e2e.js](../../e2e.js) — End-to-end check &#40;hidden window&#41;: boots the real app via --smoke, then drives real IPC through the shell&#39;s window.epoch, the agent tool loop &#40;fake…
- [external-apps-test.js](../../external-apps-test.js) — Installed before any test window: no OS protocol handler or Finder can run.
- [shot.js](../../shot.js) — Screenshot QA mode: electron . --shot &#60;dir&#62;. Each PNG composites the tab, panels and shell. The default run repeats the five basic scenes at a…
- [test/aioff.js](../../test/aioff.js) — Browser-wide AI gate checks with memory-only profiles and inert provider transports.
- [test/autofill-spa.js](../../test/autofill-spa.js) — Execute the production isolated-world hook/fill and SPA fixture, including native request-id correlation.
- [test/chat-title.js](../../test/chat-title.js) — Checks auto-title cadence, wire handling and cache behavior.
- [test/checks.json](../../test/checks.json) — No leading header comment &#40;json&#41;.
- [test/cloudflare.js](../../test/cloudflare.js) — Checks verification URL policy, descendants and protection exemptions.
- [test/context-size.js](../../test/context-size.js) — Measures on-demand skill context against the earlier request fixture.
- [test/credential-masking.js](../../test/credential-masking.js) — Run both production screenshot descriptors, including Chromium&#39;s closed-shadow-root callback.
- [test/dashboard-chat.js](../../test/dashboard-chat.js) — Current-owner authority, dashboard-only capture and provider image blocks; no Electron or network.
- [test/dashboard-ui.js](../../test/dashboard-ui.js) — Node regressions for the production renderer&#39;s updates and native picker cancellation.
- [test/docs-drift.js](../../test/docs-drift.js) — Node-only docs regressions: in-memory mutations and disposable Git/symlink fixtures, never Electron.
- [test/dotted.js](../../test/dotted.js) — Dotted selection, persistence and real design lifecycle checks; disposable stores and a fake GPU only.
- [test/draw-kits.js](../../test/draw-kits.js) — Every Library item must round-trip through the same validator as a saved drawing.
- [test/e2e-stt.js](../../test/e2e-stt.js) — Standalone hidden Electron suite. All auth and WebSocket traffic stays on loopback.
- [test/e2e-suites.js](../../test/e2e-suites.js) — The e2e suites in their serial order &#40;ARCHITECTURE.md 113&#41;. Plain Node: e2e.js and test/run-parallel.js both read it. &#91;name, file in test/ &#40;null:…
- [test/e2e1Password.js](../../test/e2e1Password.js) — Real profile tab hooks, strict CSP and native worker sharing; loopback only, hidden like google/stream.
- [test/e2e4.js](../../test/e2e4.js) — Pass-4 end-to-end checks &#40;ARCHITECTURE.md 16.10&#41;, run by e2e.js inside its booted test-mode app with its helpers. Only local fakes: fake…
- [test/e2e45.js](../../test/e2e45.js) — Pass-4.5 end-to-end checks &#40;ARCHITECTURE.md 17.14&#41;, run by e2e.js inside its booted test-mode app with its helpers: the search-first bar, hidden…
- [test/e2e46.js](../../test/e2e46.js) — Pass-4.6 end-to-end checks &#40;ARCHITECTURE.md 18&#41;, run by e2e.js inside its booted test-mode app with its helpers. Only local fakes…
- [test/e2e5a.js](../../test/e2e5a.js) — Real-view tests for pass 5a. All files/profiles/providers are fakes.
- [test/e2e5b.js](../../test/e2e5b.js) — Native proof, run hidden under the shared lock. Local pages, fake models, throwaway profiles; no real AI or notifications.
- [test/e2e5c.js](../../test/e2e5c.js) — Native-only pass 5c proof, run hidden under the shared lock.
- [test/e2e5d.js](../../test/e2e5d.js) — Pass 5d &#40;ARCHITECTURE.md 22&#41;: the one bar, the chat model button, the one-time key import. Fixtures, fakes and the throwaway profile only: the key…
- [test/e2e5e.js](../../test/e2e5e.js) — Pass 5e &#40;ARCHITECTURE.md 23&#41;: the bar&#39;s suggestions in the real shell. The throwaway profile, the local fixture server and fixture hosts only; the…
- [test/e2e5f.js](../../test/e2e5f.js) — Pass 5f &#40;ARCHITECTURE.md 24&#41;: the Hong Kong street as start page and transition, its live signs, the weather from a local stand-in for Open-Meteo…
- [test/e2e6.js](../../test/e2e6.js) — Pass 6 &#40;ARCHITECTURE.md 26&#41;: front screen first. Chat, Ask and /do act on the visible browser; simple commands are one direct action; the owner&#39;s…
- [test/e2eA.js](../../test/e2eA.js) — Phase A integration: hidden windows, local HTTP fixtures, throwaway profiles and no real permission grants.
- [test/e2eAiMarked.js](../../test/e2eAiMarked.js) — Hidden AI-marked content and uBlock badware checks &#40;§§430-431&#41;: local loopback fixtures only.
- [test/e2eAiOff.js](../../test/e2eAiOff.js) — Hidden native AI-off acceptance; all requests use the harness fake provider and disposable profile.
- [test/e2eAsks.js](../../test/e2eAsks.js) — Permission review regressions: real focus/IPC and DOM, injected notifications and local fixtures only.
- [test/e2eAutofillSpa.js](../../test/e2eAutofillSpa.js) — Called by the fill suite. Real tab/preload/network hooks, local fixture and existing Yes/No save UI.
- [test/e2eB.js](../../test/e2eB.js) — Phase B: real DOM work in hidden, disposable Electron windows; local pages and model only.
- [test/e2eC.js](../../test/e2eC.js) — Hidden Electron fixtures only. Native sheets and notifications are faked; e2e.js runs this file.
- [test/e2eContext.js](../../test/e2eContext.js) — Chat page context beside a real fixture, with a local streaming fake model; run by e2e.js, never a live provider.
- [test/e2eD.js](../../test/e2eD.js) — Phase D: real picker view, masked captures, draft actions and replay player. Hidden harness only.
- [test/e2eD1.js](../../test/e2eD1.js) — Pass D1 &#40;ARCHITECTURE.md 25&#41;: picture in picture, incognito windows, split view, PDF and print, spellcheck, ad and tracker blocking. Only fakes…
- [test/e2eD3.js](../../test/e2eD3.js) — Pass D3 &#40;ARCHITECTURE.md 42&#41;: the owner&#39;s autofill of saved addresses and cards. Local fixture pages on 127.0.0.1 &#40;and localhost for a…
- [test/e2eDash.js](../../test/e2eDash.js) — Dashboard renderer/report/capture contract. Throwaway profile, localhost images and no model calls.
- [test/e2eDevtoolsChat.js](../../test/e2eDevtoolsChat.js) — Hidden end-to-end developer tools, using only a loopback site and scripted provider.
- [test/e2eDotted.js](../../test/e2eDotted.js) — Hidden-window Dotted acceptance: deterministic GPU frames and real navigation, disposable harness profile only.
- [test/e2eE.js](../../test/e2eE.js) — Hidden Electron integration: semantic recording, exact-draft save, owner-only channels and run surfaces.
- [test/e2eEveryday.js](../../test/e2eEveryday.js) — §447 in the running app: leaving pages, quitting, documents a page builds itself, pop-up addresses, app links, local files, menus, window places…
- [test/e2eExt.js](../../test/e2eExt.js) — Chrome extensions &#40;ARCHITECTURE.md 31&#41;, in the first profile&#39;s window: Load unpacked &#40;a fixture MV3 extension copied into the throwaway profile&#41;,…
- [test/e2eF.js](../../test/e2eF.js) — Phase F: real trusted senders in the hidden harness. No real network, app restart, dialogs or credentials.
- [test/e2eFS.js](../../test/e2eFS.js) — Pass FS &#40;ARCHITECTURE.md 28&#41;: a page&#39;s full screen and macOS full screen. Every window stays hidden: macOS full screen is never reached in a test…
- [test/e2eFeedback.js](../../test/e2eFeedback.js) — Authored hidden feedback acceptance; disposable config and loopback POST receiver only.
- [test/e2eHighlights.js](../../test/e2eHighlights.js) — Hidden highlights &#40;§179&#41;: select, Highlight, reload, it comes back; hit test and menu items; loopback page only.
- [test/e2eHttpAuth.js](../../test/e2eHttpAuth.js) — Hidden HTTP authentication &#40;§187&#41;: a loopback page that asks for a user name and password shows the bar&#39;s sign-in card; a wrong password asks…
- [test/e2ePanels.js](../../test/e2ePanels.js) — Phase 58: hidden native overlay views, local responsive pages and temporary profiles only.
- [test/e2ePermissions.js](../../test/e2ePermissions.js) — Agent permissions: real settings IPC/DOM, document-bound forms, page input and redirect policy; local fixtures only.
- [test/e2ePhase10.js](../../test/e2ePhase10.js) — §221: hidden file drops with a loopback model; no real files or providers.
- [test/e2ePhase10b.js](../../test/e2ePhase10b.js) — Hidden phase 10b &#40;§224&#41;: two views of one drawing keep both edits, and epoch:page-policy &#40;one blocking call per web frame&#41; answers fast. A…
- [test/e2ePhase6.js](../../test/e2ePhase6.js) — Hidden phase 6 &#40;§190–&#41;: picked tabs and their menu; the auto-hidden tab rail. Loopback pages only; settings put back.
- [test/e2ePhase7.js](../../test/e2ePhase7.js) — Hidden phase 7 &#40;§201–§206&#41; and §209&#39;s storage rows: collect tabs into a note, Compare tabs, answers whose citations find their words, the outside…
- [test/e2ePhase9.js](../../test/e2ePhase9.js) — Hidden phase 9 &#40;§212&#41;: pictures dropped or pasted into chat. A loopback model and fixture pictures only; the model setting is put back afterwards.
- [test/e2eR4.js](../../test/e2eR4.js) — R4 hidden app checks. Voice uses a text-only fake host; native dictation remains unavailable.
- [test/e2eRestyle.js](../../test/e2eRestyle.js) — Real chat dispatch and real DOM hit testing, with a loopback streaming model only. Runs hidden from e2e.js.
- [test/e2eRestyleMotion.js](../../test/e2eRestyleMotion.js) — Hidden /restyle with a loopback page and scripted chat provider. No animation clock required.
- [test/e2eSafe.js](../../test/e2eSafe.js) — Safe Browsing: real session interception and owner clicks; local feeds and a fake Google v4 service only.
- [test/e2eScriptlets.js](../../test/e2eScriptlets.js) — Scriptlets &#40;ARCHITECTURE.md 33&#41;: &#96;&#35;&#35;+js&#40;...&#41;&#96; rules run Epoch&#39;s own scriptlets in a real page and its frames, before their scripts, through the…
- [test/e2eSettingsGlass.js](../../test/e2eSettingsGlass.js) — Settings controls in the disposable native harness.
- [test/e2eSideTabs.js](../../test/e2eSideTabs.js) — Hidden side tabs &#40;§451&#41;: nothing stays on top of the page, and the bar takes a row only while something in it needs the owner. One loopback page…
- [test/e2eSiteSwitches.js](../../test/e2eSiteSwitches.js) — Hidden site switches &#40;§186&#41;: JavaScript, autoplay, mobile site, dark page, hidden elements, Site broken? and Global Privacy Control, on a loopback…
- [test/e2eSketch.js](../../test/e2eSketch.js) — Hidden Sketch to change &#40;§184&#41;: /sketch shows the masked page; marks and a note go to chat&#39;s /restyle with the picture.
- [test/e2eStore.js](../../test/e2eStore.js) — The Chrome Web Store&#39;s own button &#40;ARCHITECTURE.md 41&#41;, in the first profile&#39;s window: a local fixture store page whose script calls…
- [test/e2eStream.js](../../test/e2eStream.js) — Check Chrome client hints, disabled component updates and ghost media isolation with Chromium&#39;s built-in Clear Key.
- [test/e2eTabs.js](../../test/e2eTabs.js) — The tab pass &#40;ARCHITECTURE.md 27&#41;: drag to reorder &#40;the top row and the rail&#41;, groups, pinned tabs, tab search, the tab and group menus and their…
- [test/e2eTabsFix.js](../../test/e2eTabsFix.js) — The tab pass review fixes: each check reproduces one finding of the pass&#39;s security and real-use reviews and shows it fixed. A profile of its own…
- [test/e2eTempTab.js](../../test/e2eTempTab.js) — Hidden temporary tab &#40;§189&#41;: its own cookies, shared with its pop-ups, apart from the profile&#39;s; the profile&#39;s hooks run on it; it is never saved;…
- [test/e2eTitles.js](../../test/e2eTitles.js) — Normal chat IPC and renderer in the hidden harness; only a localhost fake provider.
- [test/e2eTourTargets.js](../../test/e2eTourTargets.js) — Every tour target must resolve in fresh and crowded Home states. Hidden disposable windows only.
- [test/e2eTrail.js](../../test/e2eTrail.js) — Hidden trail map &#40;§182, §456&#41;, with real presses on Back and Forward: held, greyed, slid off, let go over a page. The tabs: one that went back and…
- [test/e2eUpdatefeed.js](../../test/e2eUpdatefeed.js) — Hidden signed feed acceptance &#40;§247, §249–§252&#41;: two profiles give one download, one prompt and one install lock; no real move or quit.
- [test/e2eVisualizer.js](../../test/e2eVisualizer.js) — Hidden owner interactions with loopback media and device-free listener streams.
- [test/e2eW10Notes.js](../../test/e2eW10Notes.js) — Hidden throwaway-profile UI and a scripted loopback chat model; no owner files or live provider.
- [test/e2eW10NotesPanel.js](../../test/e2eW10NotesPanel.js) — The owner adds/removes the native Notes panel from quick settings; all content is local.
- [test/e2eW10Passkey.js](../../test/e2eW10Passkey.js) — No leading header comment &#40;js&#41;.
- [test/e2eW11Editor.js](../../test/e2eW11Editor.js) — Shared hidden-native interaction checks for the Notes workspace, native panel and chat doc host.
- [test/e2eW16NotesA.js](../../test/e2eW16NotesA.js) — The parallel runner supplies a hidden window and disposable profile; no network or system clipboard.
- [test/e2eW16NotesB.js](../../test/e2eW16NotesB.js) — Hidden harness profile only: exercise organisation in both the Notes tab and retained native panel.
- [test/e2eW16NotesC.js](../../test/e2eW16NotesC.js) — Hidden Notes capture/output checks, native print, fake dialogs and disposable profile assets.
- [test/e2eW18Home.js](../../test/e2eW18Home.js) — Hidden native acceptance for persistent Home; disposable profiles, session files and loopback pages only.
- [test/e2eW22Draw.js](../../test/e2eW22Draw.js) — Hidden throwaway-profile checks for the whiteboard &#40;§159, §161&#41;: one canvas, real key and pointer input, sticky tools, bound arrows, labels, deep…
- [test/e2eW6Aiset.js](../../test/e2eW6Aiset.js) — Hidden-window settings and picker proof against the existing local provider/pricing fake.
- [test/e2eW6Browse.js](../../test/e2eW6Browse.js) — Hidden Electron: local fake model/pages and injected app handlers.
- [test/e2eW6Chat.js](../../test/e2eW6Chat.js) — Long browsing and summary recovery in the hidden chat dock. Local fixtures and fake SSE only.
- [test/e2eW6ChatUi.js](../../test/e2eW6ChatUi.js) — Hidden chat tab, synthetic chats and renderer-only voice availability; no media or provider calls.
- [test/e2eW6Copy.js](../../test/e2eW6Copy.js) — Existing hidden fixture windows only. No model calls or owner data.
- [test/e2eW6Downloads.js](../../test/e2eW6Downloads.js) — Hidden Electron checks. The fixture is local; every file action is an injected fake.
- [test/e2eW6Markdown.js](../../test/e2eW6Markdown.js) — Real provider-to-transcript rendering in the hidden dock, using loopback SSE only.
- [test/e2eW6Mem.js](../../test/e2eW6Mem.js) — Hidden windows, a fresh temporary profile and loopback pages.
- [test/e2eW6Performance.js](../../test/e2eW6Performance.js) — Steppers in the existing hidden Performance view and throwaway profile.
- [test/e2eW6QuickSettings.js](../../test/e2eW6QuickSettings.js) — Quick settings on real tabs in the existing hidden runner; local pages only.
- [test/e2eW6Reasoning.js](../../test/e2eW6Reasoning.js) — Extends the hidden aiset suite; only the local synthetic provider receives requests.
- [test/e2eW6Sched.js](../../test/e2eW6Sched.js) — Hidden local-provider chat, trusted card clicks and profile-bound Settings. No scheduler or notifications.
- [test/e2eW6SchedPanel.js](../../test/e2eW6SchedPanel.js) — Hidden owner panel checks with the same local fake agent used by the routines suite.
- [test/e2eW6Spaces.js](../../test/e2eW6Spaces.js) — W6: real Chromium cookie migration, shared panel sign-ins and timer-driven sleep in hidden temporary windows.
- [test/e2eW6Steps.js](../../test/e2eW6Steps.js) — Real streaming and reopening in the hidden dock, against a loopback provider only.
- [test/e2eW6Tabs.js](../../test/e2eW6Tabs.js) — Hidden windows, generated loopback audio and fake external actions; no owner data or sound.
- [test/e2eW6Ui.js](../../test/e2eW6Ui.js) — Hidden shell checks. Prompts use the real guarded reply channel; imports read only synthetic profiles.
- [test/e2eW6Widget.js](../../test/e2eW6Widget.js) — Hidden dashboard chat, real recipe navigation and a loopback-only fake provider.
- [test/e2eW7ChatTabs.js](../../test/e2eW7ChatTabs.js) — Hidden dashboard research round trip, with loopback pages and a scripted streaming provider.
- [test/e2eW7Dl.js](../../test/e2eW7Dl.js) — Existing hidden runner and test-only renderer fixtures; no network or native file actions.
- [test/e2eW7LabClean.js](../../test/e2eW7LabClean.js) — Hidden settings and real workspace files, only in the harness&#39;s temporary profile tree.
- [test/e2eW7Polish.js](../../test/e2eW7Polish.js) — Hidden, bridge-free dashboard fixture; file assets only, no store or external actions.
- [test/e2eW7Restyle.js](../../test/e2eW7Restyle.js) — Hidden address-bar routing against a loopback site and a scripted provider.
- [test/e2eW7Stuck.js](../../test/e2eW7Stuck.js) — Hidden end-to-end: a restyle turn kept mid-turn always ends, and Stop always settles a turn. Loopback site and scripted model only.
- [test/e2eW7Wcar.js](../../test/e2eW7Wcar.js) — Hidden recipe, card controls, same-source display switching and gallery. Loopback traffic only.
- [test/e2eW7Wview.js](../../test/e2eW7Wview.js) — Hidden native dashboard UI and real chat tool, using loopback page/model fixtures only.
- [test/e2eW7YesCards.js](../../test/e2eW7YesCards.js) — Hidden end-to-end consent and live CSS, using only a loopback site and scripted provider.
- [test/e2eW8ChatView.js](../../test/e2eW8ChatView.js) — Scripted provider + loopback pages in the existing hidden, temporary-profile harness.
- [test/e2eW8Ctx.js](../../test/e2eW8Ctx.js) — Twelve restyle rounds and continuation recovery in the hidden, disposable dock. Loopback fixtures only.
- [test/e2eW8Google.js](../../test/e2eW8Google.js) — Hidden loopback identity fixtures and the existing disposable Chromium importer. No owner profiles or network.
- [test/e2eW8Mention.js](../../test/e2eW8Mention.js) — Hidden composer keys and attachment requests, using loopback fixtures and a fake provider only.
- [test/e2eW8Restyle.js](../../test/e2eW8Restyle.js) — Hidden live DOM, loopback chat model and an in-memory translation provider only.
- [test/e2eW8Tabs2.js](../../test/e2eW8Tabs2.js) — Hidden tab activity and docked research, with loopback pages and a scripted provider only.
- [test/e2eW8TabsRead.js](../../test/e2eW8TabsRead.js) — Hidden chat round trips: loopback fixtures and a scripted provider, with no real account or network.
- [test/e2eW8Widgets.js](../../test/e2eW8Widgets.js) — Hidden fixture-only design turn, Undo, toolbar geometry and recipe OG covers.
- [test/e2eW9BgRead.js](../../test/e2eW9BgRead.js) — Docked chat research &#40;ARCHITECTURE.md 116&#41;: tabs the chat opens &#40;new&#95;tab, open&#95;tab, background ghosts&#41; on loopback sites that redirect, load…
- [test/e2eW9Docs.js](../../test/e2eW9Docs.js) — Scripted loopback model, real owner editor and hidden private window; no live provider or native save dialog.
- [test/e2eW9File.js](../../test/e2eW9File.js) — Hidden windows, temporary local files and loopback only; no owner data or services.
- [test/e2eW9Viewer2.js](../../test/e2eW9Viewer2.js) — §121: the chat&#39;s tabs move between the strip and the full chat tab&#39;s viewer. Scripted provider, loopback pages, hidden test profile.
- [test/e2eWait.js](../../test/e2eWait.js) — The chat&#39;s first wait vs mid-reply silence, and view&#95;page, against a local fake model &#40;scaled-down clocks&#41;; run by e2e.js, never a live provider.…
- [test/e2eWave2.js](../../test/e2eWave2.js) — Hidden Electron integration; only the e2e harness&#39;s local HTTP fixture and throwaway profiles.
- [test/e2eWave2Apps.js](../../test/e2eWave2Apps.js) — Wave 2 integration: every window stays hidden and every page comes from this loopback server.
- [test/e2eWave3Ai.js](../../test/e2eWave3Ai.js) — 70: hidden Electron integration for local recall and AI where you type; local pages and a local fake model only.
- [test/e2eWave3Guard.js](../../test/e2eWave3Guard.js) — Wave 3 &#40;ARCHITECTURE.md 69&#41; hidden Electron integration: a local fixture server for every page, a fake k-anonymity range server, a fake Touch ID…
- [test/e2eWave3Import.js](../../test/e2eWave3Import.js) — Hidden native coverage: only synthetic browser profiles and the e2e harness&#39;s throwaway Epoch sessions.
- [test/e2eWave4Layout.js](../../test/e2eWave4Layout.js) — Hidden native dashboard input/IPC checks. All data belongs to the harness&#39;s temporary profiles.
- [test/e2eWave4Local.js](../../test/e2eWave4Local.js) — The shared native harness keeps every fixture hidden; no external URLs are allowed to load.
- [test/e2eWave4Sources.js](../../test/e2eWave4Sources.js) — Hidden Electron integration. All accounts point at local HTTPS/TLS fixtures; no owner data or real services.
- [test/e2eWave5Base.js](../../test/e2eWave5Base.js) — Hidden Electron integration only. No live models, capture or sound; settings use the e2e profile.
- [test/e2eWave5Image.js](../../test/e2eWave5Image.js) — Hidden Electron integration with loopback media/images, synthetic key and an in-memory clipboard.
- [test/e2eWave5Listen.js](../../test/e2eWave5Listen.js) — Hidden Electron integration. The source injects synthetic bytes; all HTTP goes to the loopback media fixture.
- [test/e2eWave5Voice.js](../../test/e2eWave5Voice.js) — Hidden Electron. Local fake providers, fake capture/transport and no device or sound APIs.
- [test/e2eWelcome.js](../../test/e2eWelcome.js) — Hidden onboarding acceptance. Disposable profiles, mocked secrets and loopback model lists only.
- [test/e2eWidgets.js](../../test/e2eWidgets.js) — Phase 60. Native renderer/IPC, Settings form and Lab template execution in the hidden test profile.
- [test/electron-lock-test.js](../../test/electron-lock-test.js) — Disposable Node/shell lock fixtures; called by run-parallel.js --selftest. No Electron or real profiles.
- [test/electron-lock.js](../../test/electron-lock.js) — Shared dev-test lock for the parallel runner and shell entry point &#40;ARCHITECTURE.md 113&#41;.
- [test/electron-lock.sh](../../test/electron-lock.sh) — Shared Node lock/leases for any Electron command &#40;ARCHITECTURE.md 113&#41;. test/electron-lock.sh ./node&#95;modules/.bin/electron e2e.js
- [test/electron-watchdog-test.js](../../test/electron-watchdog-test.js) — Advance the runner clock without waiting twenty minutes or launching Electron.
- [test/feedback.js](../../test/feedback.js) — Node feedback boundaries: payloads, long URLs, IDs, reply-to, error ring, redaction, sender, private mode and UI.
- [test/gemini-live.js](../../test/gemini-live.js) — Device-free Gemini protocol checks. Only structural counters survive the fake HTTP and socket callbacks.
- [test/github-feed.js](../../test/github-feed.js) — Offline GitHub feed, draft release and alpha-label fixtures. Run with plain Node. All commands, signing, config, packaging, launches and HTTP…
- [test/history-scale.js](../../test/history-scale.js) — CPU work, calibrated in this process: a 20x larger history gets 80x the budget; quadratic growth needs about 400x. Warm both indices first; CPU…
- [test/home-harness.js](../../test/home-harness.js) — Home readiness and scoped legacy City scenes for disposable screenshot/e2e profiles only.
- [test/lab-native-probes.js](../../test/lab-native-probes.js) — Run only in a normal, unsandboxed macOS session. Every denied file is a throwaway fixture.
- [test/make-legacy.js](../../test/make-legacy.js) — Legacy fixture maker &#40;ARCHITECTURE.md 17.5.6&#41;: runs an OLD commit&#39;s own app, in test mode, to write a realistic pass-3 or pass-4 userData folder…
- [test/manual-site.js](../../test/manual-site.js) — A tiny local site for hand-testing Epoch&#39;s sign-in grants and routines: node app/test/manual-site.js &#91;port&#93; Serves on 127.0.0.1 only. /login takes…
- [test/materials.js](../../test/materials.js) — Material contracts, contrast arithmetic and screenshot orchestration; no Electron or real profile.
- [test/media-fake.js](../../test/media-fake.js) — Loopback media fixture. Keep credentials, reading text and uploaded media out of Interactions records.
- [test/motion-pages.js](../../test/motion-pages.js) — Production motion helpers: state changes stay synchronous and refreshed lists never re-enter.
- [test/motion-shell.js](../../test/motion-shell.js) — Real renderer functions with deterministic timers; no Electron or owner data.
- [test/notes-harness.js](../../test/notes-harness.js) — Hidden disposable Notes fixtures only; preserve script errors and retained-panel lifecycle state.
- [test/onepassword-workers.js](../../test/onepassword-workers.js) — Node checks the served fixture contract and bisection/network policy; actual APIs run in Electron.
- [test/overlay-panels.js](../../test/overlay-panels.js) — Phase 58: real renderer controller in a minimal DOM; no Electron, real profiles or timers.
- [test/panel-resize.js](../../test/panel-resize.js) — Run the production divider controller against pointer events without Electron.
- [test/paradox-act2-geometry.js](../../test/paradox-act2-geometry.js) — Check the analytic thread inside the last links of Act I.
- [test/paradox-act4-geometry.js](../../test/paradox-act4-geometry.js) — Node-only geometry and kinematics checks for the Paradox watch movement.
- [test/paradox-act5-score.js](../../test/paradox-act5-score.js) — Node-only checks for the cathedral score.
- [test/paradox-act6-score.js](../../test/paradox-act6-score.js) — Node-only coverage of the eight Shadow play cues at live and review pace.
- [test/paradox-act7-geometry.js](../../test/paradox-act7-geometry.js) — Rigid cut panels, their hinges, and the swept V and parallel linkages.
- [test/paradox-act7-score.js](../../test/paradox-act7-score.js) — Pop-up book chapter coverage, continuous camera travel and stair registration.
- [test/paradox-act8-geometry.js](../../test/paradox-act8-geometry.js) — No leading header comment &#40;js&#41;.
- [test/paradox-act8-score.js](../../test/paradox-act8-score.js) — No leading header comment &#40;js&#41;.
- [test/paradox-shots.js](../../test/paradox-shots.js) — Hidden fixed-clock captures of the Paradox design &#40;§286&#41;: posed chapters, mid-transition frames, lyrics, palettes, mini. Usage:…
- [test/pass5b.js](../../test/pass5b.js) — Plain Node only: isolated stores, real widget renderer, scheduler and cap-aware oneShot with a fake provider.
- [test/pass5c-native-followup.js](../../test/pass5c-native-followup.js) — Regressions from the second native run. No native tools are executed here.
- [test/pass5c-round2.js](../../test/pass5c-round2.js) — Node-only follow-up regressions. Process tables and UI bridges are fixtures.
- [test/pass5c.js](../../test/pass5c.js) — Plain Node only: temp profiles, fake AI and sandbox runners, production worker and offline Pyodide.
- [test/phase-a.js](../../test/phase-a.js) — Phase A self-checks: temporary profiles, fake views and fake process priorities only. Never starts Electron.
- [test/phase-b.js](../../test/phase-b.js) — Checks Reader, translation, highlights and bookmark controls with fake DOM.
- [test/phase-f.js](../../test/phase-f.js) — Plain Node, disposable directories and fake encryption only. Never Electron, Keychain or a real profile.
- [test/phaseC.js](../../test/phaseC.js) — Plain Node: fake encryption/Touch ID/notifications, disposable profiles and a tiny DOM. Never Electron or Keychain.
- [test/phaseD.js](../../test/phaseD.js) — Trust boundaries and dashboard draft integration, without Electron or the Keychain.
- [test/phaseE.js](../../test/phaseE.js) — Plain Node, temporary stores, fake notifications/provider/DOM. Never a real session or Keychain.
- [test/phaseR4.js](../../test/phaseR4.js) — Phase R4 uses temporary profiles, a mock cipher, fake text ranges and fake timers. No Electron or network.
- [test/plugins-settings.js](../../test/plugins-settings.js) — Plain Node: run the actual Settings controller with a stalled scene read and profile update events.
- [test/privacy-launch.js](../../test/privacy-launch.js) — Focused offline Node tests for §442 launch privacy fixes. Synthetic fixtures only: no Electron, no network, no port binding, no real profile data.
- [test/probe-1password.js](../../test/probe-1password.js) — cd app &#38;&#38; test/electron-lock.sh ./node&#95;modules/.bin/electron test/probe-1password.js
- [test/probe-cloudflare.js](../../test/probe-cloudflare.js) — cd app &#38;&#38; test/electron-lock.sh ./node&#95;modules/.bin/electron test/probe-cloudflare.js https://frame.work/
- [test/prompt-cache.js](../../test/prompt-cache.js) — No provider calls. Exercises raw wire shapes and money, not an imitation cache server.
- [test/quiet-launch.js](../../test/quiet-launch.js) — Node-only fresh/legacy startup and local update retry checks; all filesystem inputs are disposable.
- [test/real-feed.js](../../test/real-feed.js) — Run by hand after a release is published; never part of the test gate, because it needs the real network. Epoch&#39;s own network code and updater…
- [test/real-keys-app.js](../../test/real-keys-app.js) — Real-key tasks that need the whole app &#40;real tabs, chat dock, dashboards, translation, Teach, the agent through the shell&#41;. Loaded by real-keys.js…
- [test/real-keys-realtime.js](../../test/real-keys-realtime.js) — Opt-in paid probe only. A hidden receive-only peer exchanges SDP through main; no microphone or remote audio player.
- [test/real-keys.js](../../test/real-keys.js) — Real-key test harness, run by hand only; never part of the test gate. It reads &#126;/.config/epoch/test-keys.env &#40;or fallback…
- [test/release.js](../../test/release.js) — Node-only build, config and one-command release regressions &#40;§243, §248, §251&#41;; runners are fakes and files disposable.
- [test/restyle-motion.js](../../test/restyle-motion.js) — Synthetic page in an isolated VM, memory-only styles and identical masked captures. No Electron.
- [test/restyle-review-script.js](../../test/restyle-review-script.js) — Scripted review responses for hidden loopback providers; never used by the product.
- [test/run-checks.js](../../test/run-checks.js) — §222: &#96;npm run check&#96;. Runs test/checks.json one command at a time &#40;stops at the first failure, like &#96;&#38;&#38;&#96;&#41;. A check must end its output with a…
- [test/run-parallel.js](../../test/run-parallel.js) — Adaptive parallel e2e runner &#40;ARCHITECTURE.md 113&#41;. Splits the suites of e2e.js into chunks &#40;whole dependency groups, balanced by…
- [test/schedule-background.js](../../test/schedule-background.js) — All jobs use disposable paths and an injected recorder. Never touch the OS scheduler.
- [test/settings-dom.js](../../test/settings-dom.js) — Minimal Settings document fixture for the page controllers.
- [test/settings-groups.js](../../test/settings-groups.js) — Exercise page selection, session IPC and result controls without Electron.
- [test/shotAgentControl.js](../../test/shotAgentControl.js) — Renderer fixtures for the same task in the shell, chat and Ghost tabs. Only loopback pages. No model call, no accepted action and no capture of…
- [test/shotAiOff.js](../../test/shotAiOff.js) — Welcome/tour and AI off captures using the shot harness profile only.
- [test/shotDotted.js](../../test/shotDotted.js) — Twenty-four frozen real Home scenes, including HTML clocks, weather and the design canvas; shot profile only.
- [test/shotFeedback.js](../../test/shotFeedback.js) — Hidden sheet with a disposable local page and main&#39;s actual masked preview. No submission.
- [test/shotLaunch.js](../../test/shotLaunch.js) — Seven launch-page screenshots across five looks; runs only via EPOCH&#95;SHOT&#95;PASSES=passLaunch.
- [test/shotMaterials.js](../../test/shotMaterials.js) — Hidden material captures over local white/dark pages and live-switched Home; no provider or owner data.
- [test/shotMotionNative.js](../../test/shotMotionNative.js) — Local native-view transitions. The parent owns the hidden, disposable profile and compositor.
- [test/shotMotionPages.js](../../test/shotMotionPages.js) — Uses only the shot run&#39;s disposable profile. No model calls, jobs, imports or page actions are sent.
- [test/shotMotionShell.js](../../test/shotMotionShell.js) — Supplemental motion frames; synthetic renderer data in the shot run&#39;s throwaway profile only.
- [test/shotSetup.js](../../test/shotSetup.js) — Opt-in review of the handoff from Welcome to Settings. Output is composed with the real bar and tab.
- [test/shotSketch.js](../../test/shotSketch.js) — One capture of Sketch to change &#40;§184&#41;: the page&#39;s masked picture with the owner&#39;s marks and the note bar.
- [test/shotTrail.js](../../test/shotTrail.js) — One capture of the trail map &#40;§182&#41; under Back: a tab that went back and took another way.
- [test/shotUploadCard.js](../../test/shotUploadCard.js) — §324: the outside-agent upload card in both themes, with synthetic paths; runs only via EPOCH&#95;SHOT&#95;PASSES=passUploadCard.
- [test/shotW10Notes.js](../../test/shotW10Notes.js) — One dark workspace scene with a nested tree and the production rendered editor.
- [test/shotW10NotesPanel.js](../../test/shotW10NotesPanel.js) — Exactly one light scene of the native Notes editor beside a local web page.
- [test/shotW16NotesA.js](../../test/shotW16NotesA.js) — Four captures: formatting and find/code in both Looks, plus the native panel.
- [test/shotW16NotesB.js](../../test/shotW16NotesB.js) — Two theme captures show the real pinned tree, tags, internal links and backlink list.
- [test/shotW16NotesC.js](../../test/shotW16NotesC.js) — Local image blocks and the export menu in a dark tab and light Notes panel.
- [test/shotW22Draw.js](../../test/shotW22Draw.js) — Four captures of the whiteboard &#40;§161&#41;: a diagram nested deep inside a shape, the canvas with a selection, a note showing a drawing, and the board…
- [test/shotW26Settings.js](../../test/shotW26Settings.js) — Settings pages &#40;317&#41;: every page in dark, the busiest again in light, the ends of the long pages, live search, Looks under each material and the…
- [test/shotW28Designs.js](../../test/shotW28Designs.js) — One mixed dashboard &#40;zoomed out to fit&#41; in each named design &#40;§165&#41;, dark and light, the dashboard Design menu and the Add-widget gallery…
- [test/shotW6Aiset.js](../../test/shotW6Aiset.js) — Three renderer-only scenes; no refresh, key write, model request or provider page.
- [test/shotW6Browse.js](../../test/shotW6Browse.js) — Visual fixtures in the disposable shot profile; no protocol request is launched.
- [test/shotW6Chat.js](../../test/shotW6Chat.js) — Four transcript scenes. Synthetic messages only, using the real chat rendering and theme tokens.
- [test/shotW6ChatUi.js](../../test/shotW6ChatUi.js) — Reuse the four transcript captures for the list, menu, inline rename, collapsed list and compact voice action.
- [test/shotW6Downloads.js](../../test/shotW6Downloads.js) — Six download scenes, confined to the shot profile and test-only renderer/list fixtures.
- [test/shotW6Mem.js](../../test/shotW6Mem.js) — Three memory scenes. Process data is a renderer-only fixture; no owner process is ended.
- [test/shotW6Reasoning.js](../../test/shotW6Reasoning.js) — One renderer-only dark picker scene. No model call, key write or refresh.
- [test/shotW6Sched.js](../../test/shotW6Sched.js) — Two schedule confirmation scenes. Main-shaped synthetic cards only; nothing is saved or run.
- [test/shotW6SchedPanel.js](../../test/shotW6SchedPanel.js) — Ten built-in panel views at the default, narrowest and widest panel widths. Synthetic local routines/results only; no run or notification starts.
- [test/shotW6Spaces.js](../../test/shotW6Spaces.js) — Existing Settings surfaces, with the shared-profile copy in both themes. No data is cleared.
- [test/shotW6Tabs.js](../../test/shotW6Tabs.js) — Nine hidden captures in a separate temporary window; no sound, canvases or external actions.
- [test/shotW6Ui.js](../../test/shotW6Ui.js) — Four hidden frames, with synthetic consent text and browser profiles only.
- [test/shotW6Widget.js](../../test/shotW6Widget.js) — One dark dashboard scene, including its tested draft and the chat&#39;s quiet step lines.
- [test/shotW7LabClean.js](../../test/shotW7LabClean.js) — One settings scene; real stores in the shot harness&#39;s temporary profile, no execution or network.
- [test/shotW7Restyle.js](../../test/shotW7Restyle.js) — Two command-catalogue scenes; no Send, provider call or page action.
- [test/shotW7Wcar.js](../../test/shotW7Wcar.js) — Four carousel scenes. Synthetic cover PNGs are served from loopback; no public site is fetched.
- [test/shotW7Wview.js](../../test/shotW7Wview.js) — Four renderer-only widget view scenes. No source refresh or provider request.
- [test/shotW7YesCards.js](../../test/shotW7YesCards.js) — Five renderer-only consent scenes. No tool, permission or external action is run.
- [test/shotW8ChatView.js](../../test/shotW8ChatView.js) — Two scenes: a real embedded fixture with six page tabs &#40;the strip scrolls, §121&#41;, then the collapsed viewer in light mode.
- [test/shotW8Google.js](../../test/shotW8Google.js) — One failed-sign-in scene. Loopback only; never opens Chrome or invokes an importer.
- [test/shotW8Mention.js](../../test/shotW8Mention.js) — One dark picker scene with renderer-only inventory. No Send, reads or network.
- [test/shotW8Restyle.js](../../test/shotW8Restyle.js) — One local Compare scene with the original on the left and the trusted draft bar.
- [test/shotW8Tabs2.js](../../test/shotW8Tabs2.js) — One research strip with sleeping-tab fading off. Loopback only, in a temporary space.
- [test/shotW8Widgets.js](../../test/shotW8Widgets.js) — Six design scenes, with synthetic loopback covers and no model or source refresh.
- [test/shotW9Docs.js](../../test/shotW9Docs.js) — Two Docs scenes, using the production shared editor and pane with profile-local fixture records.
- [test/shotWave4Local.js](../../test/shotWave4Local.js) — Nine local-widget scenes. The parent shot run owns the hidden throwaway profile.
- [test/shotWave5Base.js](../../test/shotWave5Base.js) — Two settings frames. All state belongs to the shot profile; nothing records, speaks or calls a provider.
- [test/shotWave5Image.js](../../test/shotWave5Image.js) — Seven frames in the hidden shot profile. Model output and the page are entirely synthetic/loopback.
- [test/shotWave5Listen.js](../../test/shotWave5Listen.js) — Seven frames in the hidden shot profile. Synthetic transcripts only; no real media or sound.
- [test/shotWave5Voice.js](../../test/shotWave5Voice.js) — Seven hidden, deterministic surfaces. Fake microphones/transports; no provider calls, sound or owner data.
- [test/shotWelcome.js](../../test/shotWelcome.js) — Welcome in both looks and a narrow window, plus provider/tour scenes with fake keys only.
- [test/similarity.js](../../test/similarity.js) — Clean-room check &#40;ARCHITECTURE.md 33.4&#41;: how much of Epoch&#39;s scriptlet code also appears in a reference JS file, by token n-gram overlap, per…
- [test/site-styles.js](../../test/site-styles.js) — Throwaway profiles and fake WebContents only; no Electron, Keychain or provider requests.
- [test/updatefeed.js](../../test/updatefeed.js) — Signed feed, app-wide state, install lock, Move to Applications, early builds and update history regressions &#40;§247, §249–§252&#41;.
- [test/visualizer-native-probe.js](../../test/visualizer-native-probe.js) — Hidden Electron permission and playback probe through Epoch&#39;s real tab-capture path.
- [test/visualizer-reader-shots.js](../../test/visualizer-reader-shots.js) — Composited lyric screens with an invented recording, a real preload and no network.
- [test/visualizer-shots.js](../../test/visualizer-shots.js) — Hidden fixed-clock calm, build and drop captures for all ten visualizer designs.
- [test/visualizer-sync.js](../../test/visualizer-sync.js) — Exercise the live analyser contract with synthetic drum spectra and PCM.
- [test/voice-geometry.js](../../test/voice-geometry.js) — Serialized into the hidden chat renderer by both e2e and shots.
- [test/voice-handsfree.js](../../test/voice-handsfree.js) — Device-free checks for Phase E voice browser tools, agent gates, taint rules and hands-free authority.
- [test/voice-live.js](../../test/voice-live.js) — Device-free Live signalling, accounting and session checks. Keep only synthetic counters.
- [test/w10-notes-panel.js](../../test/w10-notes-panel.js) — Production native-panel lifecycle and trust, with memory profiles and fake views; no Electron launch.
- [test/w10-notes-preload.js](../../test/w10-notes-preload.js) — The bridge never exposes folder approval; only the isolated preload&#39;s trusted click sends it.
- [test/w10-notes-round2.js](../../test/w10-notes-round2.js) — Round-2 regressions: stale placement, retryable restore and batched reorder.
- [test/w10-notes-workspace.js](../../test/w10-notes-workspace.js) — Exercise the workspace&#39;s production handlers without starting Electron.
- [test/w10-notes.js](../../test/w10-notes.js) — Pure Node checks use throwaway directories and memory profiles only.
- [test/w10-passkey.js](../../test/w10-passkey.js) — Run the actual document-start patch in isolated realms, with a controllable native credentials implementation.
- [test/w10-stt-regressions.js](../../test/w10-stt-regressions.js) — No leading header comment &#40;js&#41;.
- [test/w10-stt.js](../../test/w10-stt.js) — No leading header comment &#40;js&#41;.
- [test/w11-docs-blocks.js](../../test/w11-docs-blocks.js) — Lossless blocks, conversions, inert HTML paste and document undo; Node only.
- [test/w11-docs-editor.js](../../test/w11-docs-editor.js) — Exercise the production block editor&#39;s DOM handlers without launching Electron.
- [test/w11-docs-regressions.js](../../test/w11-docs-regressions.js) — Production-handler regressions for the editor review; Node only, with Chromium-style placeholder/control events.
- [test/w11-restyle.js](../../test/w11-restyle.js) — Pure controller, audit and capture-boundary regressions; no Electron, network or owner data.
- [test/w16-notes-a.js](../../test/w16-notes-a.js) — Lane A logic and production block handlers: no Electron, real profiles or network.
- [test/w16-notes-b.js](../../test/w16-notes-b.js) — Notes organisation, derived syntax, recovery and authority checks use disposable profiles only.
- [test/w16-notes-c.js](../../test/w16-notes-c.js) — Capture, assets and output boundaries with disposable profiles and fake native images.
- [test/w19-agent.js](../../test/w19-agent.js) — Plain Node only: §154&#39;s Yes cards on skill calls, with temp profiles and fake prompts.
- [test/w22-draw.js](../../test/w22-draw.js) — Node checks for the whiteboard &#40;§159&#41;: geometry, strokes, undo, the note block, the Notes store&#39;s drawing rules and the page bridge.
- [test/w6-aiset.js](../../test/w6-aiset.js) — Temp profiles and fake HTTP only. No Electron, owner files or credentials.
- [test/w6-browse.js](../../test/w6-browse.js) — Plain Node only: synthetic contents, injectable protocol handlers and disposable profile folders.
- [test/w6-chat.js](../../test/w6-chat.js) — Shared compaction and real chat-loop recovery, entirely offline with a disposable encrypted store.
- [test/w6-chatui.js](../../test/w6-chatui.js) — Offline list interactions and profile persistence, with disposable folders and a small DOM.
- [test/w6-consent-dom.js](../../test/w6-consent-dom.js) — Run the production sheet with a tiny DOM; no animation frames or Electron are needed.
- [test/w6-copy.js](../../test/w6-copy.js) — Copy contract only. Runtime behavior remains covered by the surface-specific checks.
- [test/w6-downloads.js](../../test/w6-downloads.js) — Node-only, temporary profiles and fake DownloadItems. No Electron, network or owner data.
- [test/w6-markdown.js](../../test/w6-markdown.js) — The production DOM parser, every streaming prefix, and offline adversarial inputs.
- [test/w6-mem.js](../../test/w6-mem.js) — Offline process accounting, fake-clock sleeping and real surface lifetimes with fake Electron views.
- [test/w6-performance.js](../../test/w6-performance.js) — The real stepper controller in a small DOM; no Electron, profiles or network.
- [test/w6-quick-settings.js](../../test/w6-quick-settings.js) — Production page actions in a small DOM; no browser, profile files or network.
- [test/w6-reasoning.js](../../test/w6-reasoning.js) — Synthetic HTTP/encryption and disposable profiles only.
- [test/w6-sched-panel.js](../../test/w6-sched-panel.js) — Offline shared-editor and IPC checks. All persistence stays in disposable directories.
- [test/w6-sched.js](../../test/w6-sched.js) — Offline schedule tools, exact owner approvals and the real chat dispatcher, with disposable profile paths.
- [test/w6-spaces.js](../../test/w6-spaces.js) — Offline cookie/store migration and fake-clock sleep checks. Every file lives in a temporary profile.
- [test/w6-steps.js](../../test/w6-steps.js) — Production transcript rendering and persistence, with a tiny DOM and disposable storage only.
- [test/w6-tabs.js](../../test/w6-tabs.js) — Offline media decisions and the real observer, with synthetic pages and no Electron windows.
- [test/w6-ui.js](../../test/w6-ui.js) — Plain Node: disposable profiles, actual import controls and the consent card&#39;s shared decisions.
- [test/w6-widget.js](../../test/w6-widget.js) — Real stores and refresh handlers, with a fake ghost/provider. No Electron, owner data or network.
- [test/w7-chattabs.js](../../test/w7-chattabs.js) — Checks owner-turn research provenance, reads and tab-edit protections.
- [test/w7-dl.js](../../test/w7-dl.js) — Node renderer and shared-state checks: no Electron, network or native file actions.
- [test/w7-labclean.js](../../test/w7-labclean.js) — Plain Node, temporary profiles and an explicit clock; no Electron or network.
- [test/w7-polish.js](../../test/w7-polish.js) — Bundled display font and packaging checks; no Electron, profiles or network.
- [test/w7-restyle.js](../../test/w7-restyle.js) — Fake pages and throwaway profiles only; no Electron, provider or external app.
- [test/w7-wcar.js](../../test/w7-wcar.js) — Carousel contracts, real temporary dashboard stores and fake recipe reads. No Electron or network.
- [test/w7-wview-ui.js](../../test/w7-wview-ui.js) — Minimal DOM for the production view controls and staged editor, without a browser or native window.
- [test/w7-wview.js](../../test/w7-wview.js) — Data transforms, real revisioned stores and temporary recipe tests. No Electron or network.
- [test/w7-yescards.js](../../test/w7-yescards.js) — No Electron, real profile, Keychain, network, notification or external app.
- [test/w8-chatview.js](../../test/w8-chatview.js) — No Electron, profiles, network or credentials: exercise the actual manager with in-memory views and timers.
- [test/w8-ctx.js](../../test/w8-ctx.js) — Bounded restyle rounds, summary caps and text-only continuations. No Electron or network.
- [test/w8-google.js](../../test/w8-google.js) — Plain Node: synthetic realms, hidden-runner policy and disposable importer fixtures only.
- [test/w8-mention.js](../../test/w8-mention.js) — In-memory window inventories, tokens and renderer events; no Electron, profiles or network.
- [test/w8-restyle.js](../../test/w8-restyle.js) — Fake renderers, translation provider and throwaway profiles; no Electron or network.
- [test/w8-tabs2.js](../../test/w8-tabs2.js) — Offline activity, session, filtering, research groups and settings against real tab managers and fake views.
- [test/w8-tabsread.js](../../test/w8-tabsread.js) — Plain Node: synthetic tabs, isolated-world extraction and the real turn-bound Yes helper.
- [test/w8-widgets.js](../../test/w8-widgets.js) — Offline checks for templates, toolbar DOM, scoped CSS, cover bounds and revisioned design edits.
- [test/w9-bgread.js](../../test/w9-bgread.js) — Synthetic pages only: no Electron, profile files or provider calls.
- [test/w9-docs-editor.js](../../test/w9-docs-editor.js) — The real shared editor against a tiny DOM and the real memory store, including in-flight save races.
- [test/w9-docs-lifecycle.js](../../test/w9-docs-lifecycle.js) — Production viewer/editor and tab manager; teardown deliberately emits no beforeunload.
- [test/w9-docs-links.js](../../test/w9-docs-links.js) — Exercise the real chat reply renderer and its inventory change listener without Electron.
- [test/w9-docs-races.js](../../test/w9-docs-races.js) — Run the production editor with delayed IPC, without Electron or real timers.
- [test/w9-docs.js](../../test/w9-docs.js) — Offline store, turn authority, strict editor IPC and the production safe DOM renderer.
- [test/w9-file-round2.js](../../test/w9-file-round2.js) — Production managers/controllers with fake Electron surfaces; no Electron launch or owner files.
- [test/w9-file.js](../../test/w9-file.js) — Node-only file navigation and actual preload trust checks; no owner files or Electron launch.
- [test/w9-shot-regressions.js](../../test/w9-shot-regressions.js) — Real shell/voice/chat renderer code with a small DOM; no Electron or provider calls.
- [test/w9-viewer2.js](../../test/w9-viewer2.js) — §121 offline: the chat&#39;s tabs move between the strip and the full chat tab&#39;s viewer, against real tab managers and fake views.
- [test/watch-page.js](../../test/watch-page.js) — Execute the production isolated-world script against a small hostile page DOM, under plain Node.
- [test/wave1.js](../../test/wave1.js) — Wave 1: run the actual replay player against delayed/missing frames and check all built-in tool names.
- [test/wave2-apps.js](../../test/wave2-apps.js) — Offline reference matrices, temporary launcher/profile data, fake windows and owner-only media/Handoff checks.
- [test/wave2-keys.js](../../test/wave2-keys.js) — Node checks use only temporary stores and fake Electron objects; no transport or OS actions.
- [test/wave2-nav.js](../../test/wave2-nav.js) — Plain Node: temp profile stores, production rules, isolated input collector and navigation controller with fake views.
- [test/wave2-ui.js](../../test/wave2-ui.js) — Run the production shell controller with a tiny DOM and an explicit clock.
- [test/wave3-ai.js](../../test/wave3-ai.js) — 70: plain Node, disposable directories and fake encryption only. Never Electron, Keychain, network or a real profile.
- [test/wave3-guard.js](../../test/wave3-guard.js) — Wave 3 &#40;ARCHITECTURE.md 69&#41; Node checks: temporary profile folders, fake WebContents, a fake resolver and a local fake range server only. No…
- [test/wave3-import.js](../../test/wave3-import.js) — Synthetic browser files and fake Safe Storage only. Never opens Electron, real browser files or the Keychain.
- [test/wave3-ui.js](../../test/wave3-ui.js) — Exercise production Import controls without Electron, real profiles or a browser dependency.
- [test/wave4-fixes.js](../../test/wave4-fixes.js) — Wave 4 integration/security regressions. Node, temporary profiles and synthetic Chromium events only.
- [test/wave4-integration.js](../../test/wave4-integration.js) — Cross-branch contracts: real registry/renderers, temporary profiles and synthetic account snapshots only.
- [test/wave4-layout.js](../../test/wave4-layout.js) — Wave 4 Layout: real temp stores, trust boundaries, registered fake sources and the production pointer/keyboard controller.
- [test/wave4-local.js](../../test/wave4-local.js) — Throwaway profiles, injected clocks and fakes only. Never starts Electron or contacts a remote service.
- [test/wave4-sources.js](../../test/wave4-sources.js) — Plain Node: temporary profiles, fake Safe Storage, local HTTPS/TLS only. Never owner profiles or services.
- [test/wave5-base.js](../../test/wave5-base.js) — Pure Node: synthetic keys/buffers, in-memory settings, local HTTP only. No Electron, Keychain or owner folders.
- [test/wave5-design.js](../../test/wave5-design.js) — Exercise the actual native layout without Electron: opening options must never move a caption line.
- [test/wave5-gemini.js](../../test/wave5-gemini.js) — Synthetic Interactions requests, in-memory key slots and loopback HTTP. No devices or profile files.
- [test/wave5-image.js](../../test/wave5-image.js) — Node only: temporary art folders, synthetic pixels/keys, bounded fake responses and local media fixture.
- [test/wave5-listen.js](../../test/wave5-listen.js) — Pure Node: temporary profiles, fake streams/models and a loopback fixture. Never Electron, owner files or hardware.
- [test/wave5-security.js](../../test/wave5-security.js) — Security regressions: synthetic pixels/keys, fake clocks and loopback provider only. Never Electron/devices/profiles.
- [test/wave5-voice.js](../../test/wave5-voice.js) — Synthetic voice, clocks, DOM and loopback HTTP. Never Electron, owner profiles, Keychain, microphone or sound.
- [test/welcome-example.js](../../test/welcome-example.js) — Offline example response, style ownership, cancellation and tab restoration. Fake session/views, no Electron.
- [test/welcome-modal.js](../../test/welcome-modal.js) — Modal regressions with production handlers, fake views and loopback sockets. No Electron or secret backend.
- [test/welcome.js](../../test/welcome.js) — Node only: tour copy/model, trusted entry points and shared key editor boundary. No Electron or keys on disk.
- [test/widgets60.js](../../test/widgets60.js) — Editable owner data, saved template approvals and structured offers; temporary profiles only, no Electron/network.
<!-- generated:files:end -->
