# shell-ipc

Drawing pages request fixed chat actions through draw:ai-action. Main checks the drawing, selection, AI setting and private state.


Owns app startup, trusted chrome, sender routing, command surfaces and process limits.

## Entry points

`main.js`, `preload-shell.js`, `shell/shell.js`, `settings-store.js`, `internal-pages.js` (trust helper owned by internal-pages-docs).

## Dependencies and consumers

Profiles bind each window; tabs supply the active page; feature modules register with main. Shell consumes checked snapshots and exposes a narrow bridge.

## Invariants and impact

Resolve the sender’s main frame, installed file, profile and window before dispatch. Page/model arguments cannot choose a profile or OS process. Keep native geometry in main. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. `/model <provider>` without a model shows that provider’s list. Welcome goes on with a saved key when only its check failed.

§451. With side tabs the bar has a row only while one of `BAR_NEEDS` shows; `syncBar` reports it over `ui:bar-hold` and main alone moves the page. A control that needs the owner goes in that list; anything else floats and must not move the page. Text for the owner from the rail goes through `ui:say`.

§447. `mayQuit` asks downloads, windows and app windows before anything closes, and emits `quit-cancelled` when the owner stays. Whatever waits for a quit uses `launch-guard.onQuit`; cleanup listens to `will-quit`, never `before-quit`. New fixed keys go through `spare`, so an owner shortcut wins. Commands that make sense with no window use `orOpen`.

§447. An app link gets one offer per page and type until the owner’s next click. Remembered sites open by themselves only for their own frames. Sign-in and certificate cards go through `tabCard`: one of each kind per tab, gone when the page leaves. Requests share a sign-in answer only when protocol, host, scheme and realm all match.

§442. Feedback POSTs send `x-epoch-feedback` only when `cfg.feedbackKey` is configured (never an empty header) and pass `credentials: 'omit'` explicitly. Reports include the live update `channel` (`regular`, `early` or `manual`) from `updates.channel()` via `main.js` (also on private reports and in `metaLine`); `feedback:send` rejects caller-supplied `channel` and `buildPayload` ignores `input.channel`.

§440. Settings edits the profile's custom voice style. Main limits it to 600 characters, strips controls
and refuses key-like input. Omit the description from voice state, engine replies, chat notifications
and player data. Replace only the unknown voice on load.

§439. Main resolves the Live model from saved settings and keyed presets. Both Live offers use the checked chat relay. Only gemini-live-1 accepts PCM or manual activity on the audio bridge. The Live data channels use the bound WebRTC tool, transcript and usage handlers.

§§437–438. Media capabilities list keyed providers and the effective Realtime model without credentials. Only the bound chat main frame can send Gemini audio. Accept its tools, transcripts and usage only from the main socket. Keep private confirmations bound to the same sender and operation across media providers.

§436. On load, migrate each unsupported media model and retired voice separately so valid saved choices survive. Keep new writes strict. Only trusted media senders can request natural speech. They receive a WAV and never receive the Realtime speech credentials.

§433. Closing the last window can leave an explicitly enabled schedule running. The Dock or tray provides Open and Quit. A scheduled start skips profile selection and session restore. Only the trusted schedule editors can test and save this choice.

§432. The vertical rail displays the active host and passes location and New tab requests to the same window’s shell over `ui:focus-bar`. The shell moves the existing editor and lists into the floating panel and keeps its overlay active even when the list is empty. Dismissal can return focus to the current page.

§427. Use the bundled Aperture E for the shell favicon, welcome card and mini-player fallback. Preserve site favicons and page-specific glyphs.

§424. Take the instance lock before the packaged Mac data port. A blocked launch shows one dialog after ready and exits without loading profile modules or running quit-time writers.

§413. Model list reads (`ai:providers` including the Settings-only agent projection, and `ai:models`) are passive. Opening a catalogue in a second window must not move the destination of the next shortcut or approval.

§395. Show one app-link action per request. Keep the site and link type clear and the default focus on Cancel in the consent sheet.

§393. An app-link state read must not undo newer offers or dismissals. A failed open or write cannot add an automatic allowance. If revocation cannot be saved, block automatic opens until restart and expose Retry removal in Settings.

§390. Show the live AI setting on the initial Welcome close control. Keep the existing behavior on Escape and preserve keyboard focus while the setting changes.

§388. An automatic read must leave the active window and its command target alone. Read a window’s state through the validated sender’s `W` even when another window currently owns profile actions.

§383. Preserve the caret of a command with an open menu across native deactivation only while the DOM field retains focus. A drag of the expanded splitter uses the pointer-up position before shrinking. Cancel any pending animation frame on release.

§375. Each loaded bar can mark startup complete after ten seconds. Reload, crash and destruction cancel that bar’s timer. Settings refreshes update status on updates:changed. A signal dismisses a restart offer without affecting unrelated questions.

§365. Opening Send feedback prepares no image. All attachments are off. `feedback:prepare` accepts `{}` for the report or `{report, capture}` to start or cancel its screenshot. A new capture requires the same tab, document and URL. Send waits for capture. The owner sees the exact address and can draw, move and resize masks, including with a keyboard. Toggling a prepared image off and on preserves the edits.

§364. Use the exact Resume sender and its own window for opening selected pages, reviewing a space and replacing it. Resume list is passive. Recovery uses Save in Resume as the safe choice.

§360. A failed restore rollback or startup storage error stops launch before normal window and quit-time writes. Hidden tests get a fixed reason code. Only an interactive launch uses native error UI.

§359. Only the issuing main bar can use a live tabs:audio-result key. Recheck owner, tab and committed document before playback. Treat media:state and site-styles:state as passive reads of the sending window.

§355. Use the sending W for window-specific passive reads. Avoid changing the current window for a periodic refresh or a profile notification.

§354. An exact Settings section or description-only hit opens that section. A specific row can still be operated with Return. Never count unrelated rows as matches or operate them from the section name.

§353. Use the sending window’s space for passive `bookmarks:list` and `history:search`. Changing one window’s collection may refresh another. Background reads must not retarget later commands.

§351. The trusted Import shadow root receives File objects only from owner selection or drops. Reset per-tab state when the import tab ID changes. Ignore progress and results outside their originating job.

§350. Menu / and the bare slash list share built-in destinations. Filter text never goes to a source. The first Enter from the filter focuses a result and actions requiring input still open a prompt. Keep source identity when switching to an external command. Close the menu if AI availability changes.

§349. Use the passive tabs:search only from the main bar. Clear live result bindings on close or when switching to Archived. Keep filter words on device. Arrow selection must leave the field and list in place.

§347. Show site permission choices in the bar when they fit. In an expanded request, focus Not now from the review trigger. The screen picker requires a deliberate source choice. Escape from the active request’s page or bar refuses only that request.

§346. Welcome has one active key editor. Clear the input on close and switch. Continue needs an available model. Set up later closes setup. Paid-only keys can open Settings without activating paid use.

§344. The focused window's bookmark shortcut can request the folder chooser through bookmarks:update by id. Ordinary broadcasts only refresh each window's own space. Task Manager labels a normal close as Close tab and offers no such action for a fixed Home.

§341. Resolve the panel Pause by the /do turn and task id. In the bar select one task before pausing or handing back. Keep the note and tab choice with that task through list updates. The trusted `ghosts:steer` route checks the profile, page and task before using the live correction queue.

§340. The task panel labels whether the next input steers, declines and steers, queues a question or sends a new message. Keep focus in a correction when approval arrives. Stop or failed work gives any unread notes back as drafts. Use the existing guarded prompt controls in the expanded sheet, preserving the safe choice, arming interval and native text editing.

§338. Only the current full visualizer's registered main frame can request lyrics for its own song revision. The renderer can choose an issued result or a line index. Main chooses the provider, tab, player and seek target. The screen handles Escape for its own dialogs.

Settings → Outside agents lists the folders approved for each agent. Remove withdraws that folder grant through the Settings-only mcp:set handler.

§322. The follow-up field accepts input during panel runs. /do sends bounded prior exchanges on follow-up.

§318 gives the typed slash menu, omnibox suggestions, the `/` catalog and the site shield the Settings glass look under every theme and material (`shell/glass-menus.css`, loaded after the material sheets; doubled ids, three for the shield switches). The page is another view, so these panels are opaque, never blurred. Every `role=switch` row in the shield draws the Settings switch at its right; ids, text, order and handlers stay as they were.

§325 gives the /do panel’s Yes/No card the chat card’s look (§322): no box or accent bar, an orange dot while Epoch waits, and one No | Yes capsule with Yes in the text colour under every theme and material (`shell/confirm-card.css`, loaded last; doubled ids and `!important` beat the forced orange of `.primary` and the material lead buttons).

§283 uses a native Windows title bar overlay, auto-hidden app menu, Ctrl shortcuts, argv links and local startup diagnostics.

§266 keeps full visualizer capture active during HTML full-screen layout when the shell is hidden.

§269 adds a fixed-copy Home lyrics offer. It yields to non-yielding bar cards, requires an idle and unfocused shell, and is offered at most once per source document.

§277: reaching for the bar (any `focusCmd` path: "/" on Home, ⌘L, typed commands) answers the Home lyrics offer "Not now" so the box opens at once; other cards keep the bar's row.

§268 keeps dollar totals on every Settings › Plans & usage group row (`byProfile`, `byProvider`, `byModel`, `byFeature`), showing transcribed minutes only beside dollars on `byFeature.lyrics` so logging a lyrics clip never hides dollar spend.

§259 adds the outgoing visualizer bar pulse event for the horizontal strip and tab rail and reads visibility from the owning main shell frame. The mini uses a non-activating panel and disposes its page on close. Trusted artwork clicks send restore messages through the existing exact visualizer sender checks. Escape closes the full overlay or pending mic prompt.

§257 routes View › Visualizer, ⌥⌘V and the selectable `/visualize` rows to the owner window. The native overlay stacks above HTML full-screen video and restores page focus on close.

§258 uses shell-only `tabs:menu` and `media:action` requests for pinned Visualize controls. Main checks the target HTTP(S) tab in the sender’s window.

§249 calls `updates.onLaunch(first)` after startup window creation on packaged macOS builds so first launch outside `/Applications` shows one Epoch prompt card (`Move Epoch to Applications?`, `Not now` / `Move`).

§256 amends §254: each error-ring line is tagged with its `profileId` (`null` for app-wide exceptions/rejections/child exits) and `incognito` flag (mapping `render-process-gone` `webContents` via `session` / `spaces.onSession`, falling back to `profiles.ofWebContents`), reports include only app-wide and sending-profile lines and never private-window lines, `replyTo` rejects `,`, `;`, `<`, `>`, `"`, whitespace and control characters in both main and shell, and `installErrorRing`'s `unhandledRejection` listener also writes the sanitized line to `console.error`.

§§253–255 extend Send feedback: cleaned page addresses over 2,048 characters drop query/hash or hide Page address while still capturing the screenshot, tracking the raw tab URL separately for the page-changed check. `feedback:prepare` creates a Crockford base32 report ID (`XXXX-XXXX`, reused on retry; sheet confirms `Sent · <id>`), snapshots an in-memory 20-line main-process error ring (≤300 chars/line, `~` home, origin-only URLs, never written to disk) behind an off-by-default Recent errors switch that displays the exact text (≤8,192 chars), and adds an optional Reply email field (≤254 chars). Clicking the thumbnail opens a larger in-sheet preview to drag up to 20 normalized boxes with Undo and live thumbnail refresh; main paints them solid black with 4 px padding on the full-size bitmap before JPEG encoding. `feedback:send` enforces strict type checks on `note`, `screenshot`, `address`, `replyTo`, `errors` and `boxes`.

§246 keeps feedback Send disabled until preparation resolves and publishes `data-ready` on the sheet. Pending switches and previews stay hidden; main rejects early sends and refuses to omit a selected screenshot. Feedback fields and keyboard focus use quiet foreground-based borders/rings; the switch on state retains the accent.

§245 adds Help → Send feedback… and `/feedback` only when configured. The exact owning main shell prepares a masked, memory-only preview and sends only note and boolean choices. Feedback has separate modal isolation from welcome, including native stacking/shortcuts and renderer recovery. Private windows omit screenshot/address. See [privacy](privacy-blocking.md), Node `node test/feedback.js`, hidden `feedback` and capture `passFeedback`.

§242 gives welcome a Doto title, dot hero and original decorative choice illustrations using existing look tokens. Both choices have equal treatment, visible keyboard focus and arrow/Enter control. Narrow windows stack the cards; reduced motion removes the short entrance and hover transitions. Setup lists Paid before Free in registry order. Example exit and Restyle Back invalidate old polls and await native page/style cleanup, including in-flight CSS insertion, before changing the callout; closing restores the starting tab before removing the example or tour Settings tabs. The quick tour creates no example before Shield and inserts no example CSS.

§241.1 follow up targets the visible address bar wrapper because the idle web URL makes #cmd transparent. Example activation restores native shell focus. The demo keeps a plain interval, then publishes restyled only after its complete dark look and transition finish. Its short loopback URL is session isolated, not a secret; Handoff and QR export exclude tour tabs.

§241.1 clamps callout placement along the cross axis before rejecting a side, so visible top edge controls remain spotlighted. Tour content adds Notes and drawing. Shield and Restyle routes share one isolated built in example tab; Settings navigation tracks any newly created tab so dismissal returns to the starting tab. The built in CSS demonstration runs no model and changes no saved site style. Hidden tourtargets requires every step to resolve without fallback in fresh and crowded Home states.

§241 pauses both window capture shortcuts and main shortcut/menu/native routes while welcome is modal. Modal entry closes Peek and exits page fullscreen; the shell remains above native views. Captures close without restoring address focus, which can reopen suggestions independently of welcome. Sheets and tours clear old bar echoes. Choice descriptions are explicitly requested by the owner; provider rows still have no helper subtext.

§237 registers `/copy link` (CmdOrCtrl+Shift+C), `/previous tab` (Ctrl+Tab) and `/next tab` (Ctrl+Shift+Tab) in the shared, rebindable command table, menu, Settings and shortcut sheet. Their defaults yield to saved owner assignments on the same physical key; only the conflicting new command becomes unbound, without rewriting or discarding the saved table. Menu accelerators, labels, matching and validation use the same effective binding. Clearing the collision restores the default. `tab-keys.js` handles matching before page/bar input; the existing exact-window route also handles key-up after focus moves. Shortcut recording suppresses these actions and native menus until cancelled, navigation or destruction. Copy reads the active tab's real HTTP(S)/owner-file URL, refuses Home, internal/error pages, active Safe Browsing warnings and every file address within Epoch's own app directory, works in private windows and echoes “✓ Copied link” after clipboard success. Captions retains CmdOrCtrl+Alt+Shift+C. Rebindings without Control perform a single MRU step; held Control uses the tab manager's snapshot. Node regressions in `test/wave2-keys.js` cover legacy shortcut reload, collisions and copy refusals, with an in-memory clipboard. No new IPC grant or renderer bundle is added. §235 suggestions mark explicit site searches so Ask-mode bang queries resolve in main.

§240 replaces the §238 bar card with Welcome to Epoch, a trusted modal sheet over the page area. The pre-migration fresh/legacy detector is unchanged, and smoke/shot still require main's showMinimalStart test hook. Minimal explicitly switches shared AI features off and offers the quick tour; With AI enables them and opens provider setup. Closing leaves the switch alone. The optional tour uses stable data-tour hooks, contained keyboard focus, an inert shell backdrop, viewport fitting and centered fallback. It only navigates and points. Settings › AI uses a measured page route; §241.1 adds bundled example routes; main measures its fixed installed hook without reading fields. The shared tour.seen flag remembers dismissal/completion and suppresses auto offers only; /tour, Settings › About and Help › Take the tour always reopen. Node: test/welcome.js. Hidden: welcome. Captures remain in passAiOff. §239 gates Epoch's own background jobs through one first-web-page promise when an owner tab or site-app page starts an HTTP(S) main-frame navigation in any window/profile. Home, internal/file pages, subframes and same-document changes do not release it. §425 turns off Chromium component updates in every mode.

§234 amendment: The AI-off IPC check remains after exact-sender admission and before UI mutations. It covers singular dashboard chat/generation, Looks changes, watch re-finding and model image-card actions; manual image actions, local widget refresh and local Recall remain available.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§233 stamps final `data-epoch-scheme` beside material. Scheme-scoped opposite treatments add milky light Smoked, brushed dark Instrument with a recessed address display, light halftone Ink on night paper and cream/red Phosphor print without glow/spill. Phosphor light cards/popovers have a 1px inset 25% accent ring and soft neutral shadow; non-lead buttons have an 8% accent fill. Hard-coded ink and native surface endpoints follow tokens; material rules still change no content geometry or theme tokens. Owner-colour keys get a contrasting label; Ink owner-colour fields use its paper. Native material shots pin their mode; Classic without overrides is unchanged. Settings shows Mode, Main colour and Second colour only for themes with modes, and Reset colours only with overrides. See [format, options and renewal](extensions-plugins.md).

§232 scopes contrast corrections to Ink, Instrument and Epoch light: quiet text keeps full opacity, structural separators use muted ink, disabled navigation retains 65% opacity, sleeping tab labels stay readable, and downloads counts/rings keep contrasting paint. Instrument uses dark idle LEDs and a dark ring around orange lamps while its address controls stay light on dark fields. Classic Epoch light uses accent/foreground-mixed text and primary fills with background-coloured primary labels; its corrections exclude themes naming another material. Classic dark and Smoked paint stay unchanged.

§229–§231 share the four-material selector mapping in `materials/base.css`; each material owns its values and unique artwork. Instrument uses opaque metal, pressed wells, raised keys and dark fields with light controls; Ink uses paper/ink inverse rows and outermost-only halftone shadows anchored outside scroll clips; Phosphor uses red mono chrome and static glow with neutral sans reading bodies. Their popover/row/field radii are 10/6/6, 4/2/3 and 6/3/3 px. No content geometry or theme tokens are redefined. Smoked keeps its §228 paint declarations, checked by fingerprint. Fields show focus through their surface, code-focused cards get no ring, and other controls retain quiet keyboard rings. ID-qualified inverse rows exclude submenus; primary keys override shared media paint, selected pins retain material fills and readable media indicators, Instrument button children keep light field labels, and swipe strokes follow each material. Ink extension badges use ink text. Native rendering and Ink shadow precedence remain separate verification.

§228 draws Smoked with core material variables, inner rings, solid popover/card fills and dot state indicators. Material CSS changes no layout geometry or theme tokens; Classic stays unchanged. Address dots follow text-input focus, rows retain existing lamps/icons without a second dot, and keyboard row focus adds a quiet inset ring alongside restored control rings; text fields and code-focused cards keep their exclusions. Reduced transparency makes surfaces solid background. See [theme propagation](extensions-plugins.md) and [reference captures](tests.md).

§153 renders the fixed Home first with the pinned layout and a house glyph/accessible name Home in horizontal and vertical strips. Pointer drag is disabled and its close button is hidden. A click uses the existing dashboard Home request even when already active or hosting a dashboard. ⌘T/+ activate Home and focus the bar. The smoke inspector preserves the active selection and leaves lazy background Homes unloaded. IPC sender admission is unchanged.

§160 amends §153: the fixed Home keeps its keyed node but is hidden in both strips, so pins and drags skip it while model indexes still count it. `#space` is the spaces glyph alone; `#spaceHome` shows the space label, calls the existing `dashboards:home` request and sets `aria-current="page"` while the fixed Home is active. `tabs:new` without an address and the New tab menu item open a regular Home tab through `newTab(W)`. Group labels never shrink or ellipsize; in the rail a long name wraps.

§5 and §17 establish sender/window ownership. §58 uses overlay panels. §76 gives shared motion and reduced-motion rules. §95 owns lazy view lifetimes and process inventory. §97 overrides §87: Performance uses steppers. §92 removes helper copy.

§127.1 adds the retained `$notes` overlay using the shared resize/pin/close lifecycle. It stays outside tab/agent registries; private windows allow Notes alone with memory-only settings. See [Notes](internal-pages-docs.md) for exact panel sender admission, save-before-removal, narrow preload and profile synchronization rules.

§134 removes §68’s background-media chip from the address bar, including its rendering, subscriptions, motion and responsive styles. The shared shell preload retains media state/action IPC for the sidebar mini-player. Captions/notes recording controls remain in the address row independently of that player. See [Voice and media](voice-media.md).

§143 adds the theme manager and fixed themes:get/themes:set shell/settings channels under existing exact-sender checks. Theme presentation never delays page loading; plain tab activation stays instant. See [home themes](dashboards-widgets.md).

§227 stamps `data-epoch-material` beside `data-epoch-theme`, defaulting to `classic`; only shell surfaces with non-classic materials omit the injected blanket radius rule. Internal pages retain it. Shell surfaces link core material stylesheets; rules must be scoped to the four non-classic material names. See [theme grammar](extensions-plugins.md).

§163 sets one row grammar for Settings: a short label left, its control right, a hairline above every row (`.switch-row`, `.grid` pairs, `.choice`, `.rows > li` and the module rows). Controls are filled from `--fg`, 30 px tall with a 7 px radius; selects are 200–280 px. The accent marks only keyboard focus, the current section, switches that are on and one primary action (`.btn.lead`). Section descriptions are search words, never drawn; no helper lines under controls. The sidebar is grouped by `NAV` in `settings-groups.js` without moving sections in the DOM.

§150 lets native Find hand off to the focused installed Docs/chat document host or owning Notes panel before normal page find. Only a fixed renderer entry point is executed; it returns whether an open editor handled Find. This adds no IPC channel or sender grant.

§185: Epoch declares web pages (`public.html`, `public.xhtml`) as well as web links, so macOS offers it as the default browser; `open-file` opens such a page in a tab.

§187: `app.on('login')` asks in the bar (`http-auth` card with user name and password, shell replies only); the values go to Chromium and are never kept.

§191: under auto-hide the vertical tab rail is a 4 px edge revealed over the page (`ui:rail-reveal`).
§308: the rail's bottom arrow collapses it from 184 px to a 48 px column of icons (`ui:rail-collapse`); each profile keeps the choice in settings `tabRail.collapsed`.

§199: presentation mode (sharing from Epoch, or `/present`) hides other tabs' titles and the bookmarks row, holds notifications and blurs sensitive pages.

§336: Settings always open in the parent profile's window, from a Private window's bar, menu or card alike (`openSettingsFor`). A Private window's chat dock uses the memory-only session.

## Verification

`node test/w6-mem.js`, `node test/w6-performance.js`, `node test/settings-groups.js`, `node test/overlay-panels.js`, `node test/motion-shell.js`; suites `core,panels,ui,performance,quick,sidetabs`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [command-list.js](../../command-list.js) — Shared names and help for the bar and the model&#39;s command index.
- [command-menu.js](../../command-menu.js) — Shared grouping for the owner&#39;s compact command menu. Unknown sources retain their own category.
- [command-sources.js](../../command-sources.js) — Where the bar&#39;s commands come from, and whether each source&#39;s commands show in the bar, per profile. Epoch&#39;s own commands &#40;source &#39;epoch&#39;&#41; always…
- [external-apps.js](../../external-apps.js) — External protocols are owner actions, bound to the initiating site&#39;s current document.
- [feedback.js](../../feedback.js) — Owner feedback capture, payload construction and cookie-less submission &#40;ARCHITECTURE.md §245, §253–§256, §365, §442&#41;.
- [first-web-page.js](../../first-web-page.js) — Session-wide quiet-launch gate. Owner tabs and site-app pages report navigation starts; no URLs are retained.
- [limiter.js](../../limiter.js) — Soft resource budgets. Metrics include the whole app; only this profile&#39;s safe background tabs are candidates.
- [main.js](../../main.js) — Main process entry.
- [minimal-start.js](../../minimal-start.js) — Fresh-install detection, sampled before migration creates a profile. Legacy upgrades never show welcome.
- [motion.js](../../motion.js) — Native views move at their final size; layout always owns the destination.
- [pages/epoch-aperture.svg](../../pages/epoch-aperture.svg) — Aperture E on the dark Epoch Browser plate, shared by packaging and the shell.
- [pages/external-apps.js](../../pages/external-apps.js) — App handoffs live beside the site&#39;s other remembered permissions.
- [pages/fonts.css](../../pages/fonts.css) — Geist 1.5.1, vercel/geist-font commit 3c80bfcc1ba4988ece0eda46a282e15d29e61bbf. License: fonts/OFL.txt.
- [pages/link-rules.js](../../pages/link-rules.js) — Shared by Settings, the bar and main: ordered hostname rules and what counts as an address, with no renderer or Electron authority.
- [pages/local-settings.js](../../pages/local-settings.js) — Settings checkbox for the profile site-time journal.
- [pages/motion.css](../../pages/motion.css) — Styles for motion.
- [pages/motion.js](../../pages/motion.js) — Explicit state-change motion; never observes DOM churn or holds up an action.
- [pages/panel-presets.css](../../pages/panel-presets.css) — Styles for panel presets.
- [pages/panel-presets.js](../../pages/panel-presets.js) — Shared owner-only panel picker. Symbols are dot data, never remote logo assets.
- [pages/performance-gauges.js](../../pages/performance-gauges.js) — Dot-art speedometer dials shared by the trusted Performance view and plain-Node checks.
- [pages/phase-f-settings.js](../../pages/phase-f-settings.js) — Settings controls for memory, resume, backup, crash reporting and updates.
- [pages/phase-f.css](../../pages/phase-f.css) — Styles for phase f.
- [pages/settings-controls.js](../../pages/settings-controls.js) — Enhance native settings controls while retaining their existing event handlers.
- [pages/settings-field.js](../../pages/settings-field.js) — Static halftone field behind Settings.
- [pages/settings-glass.css](../../pages/settings-glass.css) — epoch://settings glass &#40;§317&#41;. Loaded only by settings.html, after every other sheet; settings.css stays the shared row grammar for other pages.…
- [pages/settings-glyphs.js](../../pages/settings-glyphs.js) — Dot-matrix glyphs for the Settings pages &#40;317&#41;: 5×5 patterns drawn as SVG dots.
- [pages/settings-groups.js](../../pages/settings-groups.js) — Section selection stays in the window, never in profile storage. Section descriptions are search words only &#40;163&#41;.
- [pages/settings-preview.js](../../pages/settings-preview.js) — The same trusted design factories and GPU helpers used by Home.
- [pages/settings.css](../../pages/settings.css) — epoch://settings.
- [pages/settings.html](../../pages/settings.html) — Markup for Settings.
- [pages/settings.js](../../pages/settings.js) — epoch://settings. Talks to main only through window.epochInternal &#40;preload-internal.js&#41;; main checks the sender too.
- [pages/tour-example/article.html](../../pages/tour-example/article.html) — No leading header comment &#40;html&#41;.
- [pages/tour-example/plain.css](../../pages/tour-example/plain.css) — No leading header comment &#40;css&#41;.
- [pages/tour-example/restyled.css](../../pages/tour-example/restyled.css) — User origin important rules beat the linked plain sheet without altering saved site styles.
- [pages/ui-copy.js](../../pages/ui-copy.js) — Presentation for status/error prose only. Do not apply to page, model, plugin or user content.
- [pages/wave2-settings.js](../../pages/wave2-settings.js) — The existing settings writer validates the complete keyword/shortcut table before persisting it.
- [pages/wave2.css](../../pages/wave2.css) — Styles for wave2.
- [paths.js](../../paths.js) — Where things live, in development and inside the packaged app. No Electron import &#40;node tabs.js uses it&#41;.
- [phone.js](../../phone.js) — Handoff is app-wide: only the focused Epoch window may publish its active web tab.
- [preload-shell.js](../../preload-shell.js) — Preload for the shell view &#40;the top bar&#41; only. Web tabs get no preload; the settings page has its own &#40;pages/&#41;. This file is the shell&#60;-&#62;main…
- [presentation.js](../../presentation.js) — §199: presentation mode. On while a page in Epoch shares the screen &#40;from the screen card&#39;s Share until that tab goes to another page or closes&#41;…
- [qr.js](../../qr.js) — Byte-mode QR, error correction M, versions 1–15. No renderer or network dependencies.
- [settings-store.js](../../settings-store.js) — Typed settings with defaults and validation, shared by every main-process module. No Electron at the top level.
- [shell/agent-panel.css](../../shell/agent-panel.css) — One request, its activity and one live input. The history gives way to a decision.
- [shell/confirm-card.css](../../shell/confirm-card.css) — §325: the /do agent&#39;s Yes/No card reads like the chat&#39;s &#40;§322&#41;: no box or accent bar, an orange dot while Epoch waits, one No &#124; Yes capsule.…
- [shell/external-apps.css](../../shell/external-apps.css) — externalAppSheet &#123; position:fixed; z-index:135; top:calc&#40;var&#40;--bar-h&#41; + 10px&#41;; width:min&#40;420px,calc&#40;100vw - 24px&#41;&#41;; max-height:calc&#40;100vh -…
- [shell/external-apps.js](../../shell/external-apps.js) — App links wait here for an owner action; a chip never expands or launches itself.
- [shell/feedback.css](../../shell/feedback.css) — Send feedback sheet sharing Epoch&#39;s current look and material tokens.
- [shell/feedback.js](../../shell/feedback.js) — Trusted shell sheet for Send feedback &#40;ARCHITECTURE.md §245, §253–§256, §365&#41;.
- [shell/glass-menus.css](../../shell/glass-menus.css) — Glass menus &#40;§318&#41;: the typed slash menu, omnibox suggestions, the / button&#39;s catalog and the site shield in epoch://settings&#39; look &#40;§317&#41;. Loaded…
- [shell/index.html](../../shell/index.html) — Markup for Epoch.
- [shell/materials/base.css](../../shell/materials/base.css) — Shared material element mapping; values live in each material, never theme tokens.
- [shell/materials/ink.css](../../shell/materials/ink.css) — Ink: core material values and its distinctive surface treatment.
- [shell/materials/instrument.css](../../shell/materials/instrument.css) — Instrument: core material values and its distinctive surface treatment.
- [shell/materials/phosphor.css](../../shell/materials/phosphor.css) — Phosphor: core material values and its distinctive surface treatment.
- [shell/materials/smoked.css](../../shell/materials/smoked.css) — Smoked: opaque chrome, smoked surfaces and state carried by dots, never accent strokes.
- [shell/motion.css](../../shell/motion.css) — Styles for motion.
- [shell/motion.js](../../shell/motion.js) — One open gets one row entrance; typing and live snapshots never restart it.
- [shell/navigation.css](../../shell/navigation.css) — Styles for navigation.
- [shell/navigation.html](../../shell/navigation.html) — Markup for Preview.
- [shell/navigation.js](../../shell/navigation.js) — Trusted navigation chrome; page pixels live in a separate sandboxed view.
- [shell/performance-choices.css](../../shell/performance-choices.css) — performance .performance-choices &#123; display:flex; align-items:center; gap:4px; box-sizing:border-box; width:112px; max-width:100%; height:32px;…
- [shell/performance-choices.js](../../shell/performance-choices.js) — Compact owner controls, shared with plain-Node checks. Settings writes stay in phase-a.js.
- [shell/phase-a.js](../../shell/phase-a.js) — Owner UI for site settings, panel pins and resource controls. No web content enters this renderer.
- [shell/quick-settings.css](../../shell/quick-settings.css) — quickSettings .quick-note &#123; margin:4px 0 8px; color:var&#40;--muted&#41;; font:11px/1.4 var&#40;--sans&#41;; &#125; quickPageLegend &#123; max-width:100%; overflow:hidden;…
- [shell/quick-settings.js](../../shell/quick-settings.js) — Page actions and compact pickers reuse the trusted reading and sidebar handlers.
- [shell/shell.css](../../shell/shell.css) — Styles for shell.
- [shell/shell.js](../../shell/shell.js) — Top bar UI.
- [shell/tour-layout.js](../../shell/tour-layout.js) — Spotlight geometry: clamp the cross axis before rejecting a side, including controls along the top right edge.
- [shell/tour-steps.js](../../shell/tour-steps.js) — Tour content is data. Routes only navigate; targets name stable hooks on real controls.
- [shell/trail.js](../../shell/trail.js) — §182, §456: holding Back or Forward &#40;or right-clicking one&#41; shows this tab&#39;s trail as a small diagram; a page on it opens again. Page titles are…
- [shell/wave2-apps.js](../../shell/wave2-apps.js) — Owner-only phone and media UI; page strings are always text.
- [shell/wave2.css](../../shell/wave2.css) — Styles for wave2.
- [shell/wave2.js](../../shell/wave2.js) — These pages are painted by the shell. Their backing tabs have no preload, page adapter or IPC.
- [shell/wave3-ai.css](../../shell/wave3-ai.css) — 70: the AI card and the bar&#39;s Recall rows. Look tokens only, so every look and the light theme carry over.
- [shell/wave3-ai.js](../../shell/wave3-ai.js) — 70: the AI card &#40;rewrite, ask about this space, video summary&#41; and the bar&#39;s Recall rows. Model and page text are always text nodes; main keeps…
- [shell/welcome.css](../../shell/welcome.css) — Welcome sheets and the inert spotlight share Epoch&#39;s current look tokens.
- [shell/welcome.js](../../shell/welcome.js) — Trusted welcome sheets and optional spotlight. The tour only navigates and points.
- [shortcuts.js](../../shortcuts.js) — One command table drives menu accelerators, recording and the shell&#39;s shortcut hints.
- [sidebar.js](../../sidebar.js) — Owner-only web panels, outside the tab/agent registry. Panels share the profile session.
- [tab-keys.js](../../tab-keys.js) — §237: owner keyboard actions, shared by native menus and all window input surfaces.
- [task-manager.js](../../task-manager.js) — Owner-only process inventory. End resolves an opaque row again; a shell never supplies an OS PID.
- [w6-memory.js](../../w6-memory.js) — One row per OS process; view owners and idle lifetimes stay in main.
- [welcome-example.js](../../welcome-example.js) — Bundled tour page, isolated offline protocol and transient tab lifetime. Never an owner site style or model call.
- [welcome.js](../../welcome.js) — Welcome and tour entry points. Only the installed main shell may choose or finish; Settings may reopen.
<!-- generated:files:end -->
