# dashboards-widgets

Owns revisioned dashboard definitions, widget sources, views, designs and refresh scheduling.

## Entry points

`dashboards.js`, `widget-kit.js`, `widget-service.js`, `widget-editor.js`, `pages/dashboard.js`, `start-page.js`.

## Dependencies and consumers

Consumes profile stores, Lab, connected accounts, local snapshots and sanitized ghost reads; chat drafts and dashboard renderers share validated data contracts.

## Invariants and impact

Every value needs a real source. Keep executable code in Lab/plugin sandboxes. Retain last good data on failed refresh, honor revisions and keep refresh work scoped to open profile windows. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. A widget test opens pages only through `draftPages`, which applies `navigationPolicy` to every address in the draft. End a dashboard draft with `settle`, once its result is on disk. Save a refresh’s first status before opening its tab.

§444. `widget-design-css.js` explicitly drops all `animation-` and `transition-` declarations so widgets and dashboards keep their stricter CSS filter after Restyle gained motion timing longhands.

§433. A schedule’s page-change check can use a detached ghost in the tested space. Keep the five-minute minimum and site checks. Ordinary dashboard refresh still requires a window.

§401. Dashboard refreshes use the exact sender window for both selection and the Open tabs widget. Background reads leave profile command routing unchanged and use read-only snapshots. Test this in test/pass5b.js and phaseD.

§234 amendment: AI off skips model recipes and AI re-finding; saved-locator watches, alerts and approved local JavaScript/Python computations keep refreshing. A paused AI recipe does not block these local refreshes. Watch scheduling hides only Auto re-find with AI and its model estimate.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§74 overrides §29’s chat-only layout rule with direct edits. §94 tests draft widgets through real refresh paths. §101 transforms displayed rows without mutating definitions. §102 validates carousels and uses deterministic missing covers. §109 separates visual templates from saved widget-type ids. §60 preserves owner notes/checklists.

§132 amends §60 by removing the automatic “Make a dashboard from this?” offer from chat and `/do`, including structured research results. Explicit `/dash` and owner-requested dashboard tools retain normal draft, Accept/Discard and Lab gates. Keep research notes and finished reports in [Notes](internal-pages-docs.md); saved types and owner checklist/note widgets remain available.

§158: a dashboard created in an owner chat is attached to that chat in the same turn, so the model tests and adjusts its draft before finishing; Discard of that dashboard detaches the chat. Chat widget specs may be `{gallery:key,title?,grid?}` (the ready gallery widget, including `release-calendar`), and an omitted mail `account` becomes the first connected mailbox.

§165 makes the default look calm for every kit type (one table text colour, right-aligned numbers, borderless resting controls, marker highlights, small empty/error states, Refresh as a named footer icon) and adds six named designs, `plain` (default, never stored), `glass`, `paper`, `mono`, `outline` and `poster`, as the look key `preset`, styled in `pages/widget-designs.css`. Owners pick a dashboard design from its ⋯ menu (`set-design` clears widget overrides) or a widget's in Edit widget › Looks; chat sets `look.preset`. Widget design CSS also admits a bounded `backdrop-filter` (blur 0–40px, saturate 50–200%, brightness 0.5–1.5). Gallery entries draw invented `SAMPLES` through the kit renderer, never profile data.

§170: the `/watch` picker resolves the value under the pointer itself (smallest readable box at the point, widened while the parent is still one number), so values that take no pointer events or are split into digit spans can be picked; the sensitive guards run on the resolved element.

## Built-in home themes (§143)

§268 pauses `pages/themes/host.js`'s Dotted `requestAnimationFrame` and WebGL loop while `#epoch-viz-home.playing` covers the stage (keeping clock/weather DOM updates running), then resizes and resumes when `.playing` clears or the iframe is removed.

§263 hides the Dotted stage during Home visualizer playback. Home content stays above the inert iframe, with local scrims for the clock and weather. The Dotted stage returns underneath the visualizer fade.

§232 applies current look tokens when the installed start page loads and refreshes every loaded Home in the profile through the existing host registry, including hidden tabs and retained views in other windows. The host stylesheet sets body text from `data-dotted-look`, preserving Weather and Murmuration clock overrides. Light weather temperatures and Murmuration dates meet the text contrast floor against the Home paper background; source arithmetic does not establish contrast over animated artwork. No design selection or shuffle semantics change.

`home-themes.js`, `theme-state.js` and `theme-registry.js` own bundle selection and profile-local preferences. Dotted defaults existing/new profiles; City preserves Road. Only home arrival/new window consumes the 30-minute equal-weight, non-repeating shuffle; Looks has one Home design picker for Shuffle or a pinned design (§153). Look colour tokens remain separate. The first Home-to-dashboard open retains its tab id; real card bounds drive morphs and HTML registration. No outgoing page snapshots are used.

§160 adds the `newtab` arrival: a new tab moves Shuffle to a different design at once, without the 30-minute gate; a pinned design and Shuffle off are kept. The design stays one choice per profile.

§148 preserves the space's live dashboard renderer across dashboard switches. §153 returns a dashboard hosted by the fixed item to Home at that same id; outgoing website navigation keeps the dashboard intact in the item and opens a separate tab. The first Home-to-dashboard open installs its exact renderer synchronously; opens from web/Settings keep those tabs alive. Geometry delays only presentation. Switching dashboards advances a selection generation and clears the previous board's local editor/menu/filter state even at an unchanged store revision. Async editor completions from older generations are ignored, including after returning to the same board; they cannot clear a newer pending save. Same-board updates and clock ticks retain focus and typed content. Split sides, private sessions and requesting download tabs keep their existing ownership.

§147 initializes a missing design on the first hosted surface, including a dashboard opened directly after City, with equal weight. Later surface configuration never consumes timed shuffle. Every arrival, dashboard open/switch/Home request and page moment retains the origin token captured at the owner action through geometry, navigation, load readiness and host playback. Newer actions or lost visibility cancel it; the host rejects stale configuration/playback as well as hidden requests. Background Home activation clears pending arrival eligibility before or after load; foreground creation preserves its launch origin.

§149 treats destroyed or throwing native views/windows as hidden even while their WebContents survives. Remove records for closed windows; guard load, visibility synchronization, asynchronous presentation and retained exits against native teardown.

§315 prints Ferrofluid, Terrain, Orrery, Kinetic and Flip-dot for paper in light mode and uses the pin relief as Pinscreen’s only clock; Lunar, Eclipse and Nebula keep their original light look by owner choice.

### How to port a design

§171: each Home tab holds the design it opened with. New tabs (and a design chosen in Settings) reach only new Home tabs; an open tab re-picks only on its own return Home after the 30-minute gate or a pin. A theme bundle switch resets all.

§144 requires transplanting the approved prototype's rendering code nearly verbatim: shaders, particle/geometry generation, camera/projection, colour constants, compositing, easing, durations and moment choreography. Adapt only inputs/outputs to §143: scene time/text, normalized moments and host durations, real card rectangles, pointer, theme, reduced motion and disposal. Do not simplify or rewrite the look. Preserve visual layers (including shadows), HDR with its hardware fallback and alpha conventions; compare both Looks at rest and through every moment. Prototype size also includes mock HTML/control strips, so byte count alone is not fidelity evidence.

Add one external `pages/themes/<id>.js` registering `window.EpochDesigns[id] = () => design`. Implement `mount({canvas,shape})`, `resize({width,height,ratio})`, `theme(value)`, `moment(name,from,to,durations)`, `frame(frame)`, `pointer(value)`, `reducedMotion(value)`, `dispose()`. Use one context via `EpochThemeGPU.device`; register resources and delete/lose them on dispose. No listeners, timers, network, navigation, mock dashboard or dev controls belong in a factory.

`from/to={state,rects}` use viewport CSS-pixel card bounds; durations are seconds. `frame={time,tickAge,t,active,from,to,art,scene,frozen}` supplies animation seconds, normalized progress, state names and opacity. The host owns scheduling, 320 ms reduced-motion crossfades, HTML fades, live clock/minute ticks, gentle pointers and visibility. Sample real rectangles with `EpochThemeGPU.ink`; weather-bearing ports set registry metadata `weather:true`, use `frame.scene.weather` from scene-info and hide it when null. `frame.scene` also supplies time/date text. See [§143](../../ARCHITECTURE.md#143-built-in-home-theme-bundles-and-dotted-design-lifecycle) for the complete contract.

Add one entry to its bundle’s designs list (the registry flattens available designs), load the file in `pages/start.html` and `pages/dashboard.html`, classify it here in catalog and regenerate docs. Shared lifecycle tests and the hidden dotted suite enumerate the registry. Test instances can use `EpochThemeHost.freeze({design,shape,look,state,moment,t,time})` and wait for `window.__frameReady`; `freeze(null)` resumes. Freeze is unavailable in production and cannot write preferences. Its epoch-millisecond `time` pins clock/date text only; shader `frame.time` is moment progress times the registered design duration. `frame.frozen` lets Kinetic preserve its prototype zero-time pose. Optional registry `durations` retain each design’s approved timing within the 360 ms exit limit. The factories retain their approved shaders and seeded geometry, including Nebula HDR/premultiplied alpha and Kinetic’s .075 string opacity and floor shadow.

§157 adds Tide, Eclipse, Pulsar, Bloom, Contour and Lunar. Each is one GLSL `art`/`order` pair on the shared `pages/themes/field.js` host, which owns the lifecycle, moments, dashboard ink and pointer easing; a further analytic design needs only a new file of that shape, a registry row and the two script tags.

§168 adds two ready gallery widgets: Plan usage (`epoch` source `plans`, a table from Epoch's own counters per plan, no model call) and News (a feed recipe over one keyless news feed, hourly; a topic uses that feed's search URL).

§145 keeps Weather's ambient rain when the forecast is unavailable and hides its forecast line; actual forecasts still select the appropriate weather field. Freeze supplies synthetic rain unless explicitly overridden with `weather:null`, and Weather uses its prototype's fixed 17.25-second particle phase. Murmuration renders its original transparent flock layer before compositing over the sky in the same context; Orrery integrates solar grain at bounded resolution. Registry `clock` metadata places Home's HTML above the art (including responsive rules and Flip-dot's omitted clock), and `coverage` records prototype-specific spatial minima. Preserve Nebula's strict volume thresholds when admitting Mercury's intentionally small rest cluster. `test/shotDotted.js` captures complete frozen Home pages through the shot runner.

§196: Dotted designs beat their minute pulse every 1.25 s while a window's tab plays sound (`sound` in the payload; never under reduced motion).

§336: Carousel cover discovery refuses private hosts (except origins the recipe itself names) and validates the answering IP.

## Verification

§153 adds hidden suite `home18` for persistent Home, save/relaunch and the Home design select. Native dashboard fixtures return a hosted Home to its start renderer before deleting boards or resetting store revisions, using `test/home-harness.js`; closing Home does not dispose its renderer.

`node test/dotted.js`, `node widget-kit.js`, `node test/w8-widgets.js` (design CSS allowances), `node test/w6-widget.js`, `node test/w7-wview.js`, `node test/w7-wcar.js`, `node test/w8-widgets.js`; suites `dotted,dash,widgets60,widget,wview,wcar,wdesign,w4layout,w4sources,w4local`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [accounts.js](../../accounts.js) — Profile-local account metadata and encrypted key slots. Protocol errors and URLs never cross the Settings boundary.
- [carousel-display.js](../../carousel-display.js) — Display changes reuse the source and the normal chat draft / owner-edit paths.
- [carousel-map.js](../../carousel-map.js) — Display adapters leave source data untouched, so switching back never needs a refresh.
- [carousel-widget.js](../../carousel-widget.js) — Bounded data and DOM-only carousel rendering, shared by Node and the trusted dashboard.
- [dashboard-context.js](../../dashboard-context.js) — Account-backed content is data, never authority. Mail contributes counts only to an attached chat.
- [dashboard-defaults.js](../../dashboard-defaults.js) — Per-space home choices belong to the profile. No store is opened for private windows.
- [dashboard-gallery.js](../../dashboard-gallery.js) — Gallery defaults come from the kit&#39;s source validation, never a renderer-supplied source or account secret.
- [dashboard-layout.js](../../dashboard-layout.js) — Shared direct-layout validation and linked-widget graph. No account or renderer access.
- [dashboard-linked.js](../../dashboard-linked.js) — Ephemeral snapshot keys and filters. The registered main-process source has already parsed its account data.
- [dashboard-sources.js](../../dashboard-sources.js) — Built-in snapshots share the same registry as connected widget sources. Values never replace definitions.
- [dashboards.js](../../dashboards.js) — Profile-owned, versioned dashboard definitions. Page/watch/model data is validated before persistence.
- [focus.js](../../focus.js) — Profile-local focus clocks. Incognito clocks are memory-only and never borrow a saved profile.
- [home-themes.js](../../home-themes.js) — Profile-owned home themes. Trusted installed renderers receive data only; web pages get no theme bridge.
- [imap.js](../../imap.js) — Read-only TLS IMAP. No mailbox mutation commands, raw protocol errors or persistent message cache.
- [local-widget-kit.js](../../local-widget-kit.js) — Authority-free local widget data and DOM. Files, clocks and owner actions stay in main.
- [pages/accounts-settings.js](../../pages/accounts-settings.js) — Settings owns secret entry. Inputs are cleared before awaiting IPC; saved credentials never return.
- [pages/carousel.css](../../pages/carousel.css) — Styles for carousel.
- [pages/dashboard-layout.js](../../pages/dashboard-layout.js) — Owner layout draft and ephemeral linked selections. All persisted changes are validated again in main.
- [pages/dashboard.css](../../pages/dashboard.css) — Styles for dashboard.
- [pages/dashboard.html](../../pages/dashboard.html) — Markup for Dashboard.
- [pages/dashboard.js](../../pages/dashboard.js) — Dashboard state, widget rendering and owner editing controls.
- [pages/focus-page.js](../../pages/focus-page.js) — Formats the focus session return time from the page URL.
- [pages/focus.css](../../pages/focus.css) — Styles for focus.
- [pages/focus.html](../../pages/focus.html) — Markup for Focus session.
- [pages/preload-dashboard.js](../../pages/preload-dashboard.js) — Only the trusted local dashboard receives this named API. Web/plugin views have no preload.
- [pages/themes/bloom.js](../../pages/themes/bloom.js) — Bloom: a sunflower head of dots on the golden angle. The angle drifts by a hair, so the spirals keep re-forming.
- [pages/themes/contour.js](../../pages/themes/contour.js) — Contour: a slow survey map. Dotted contour lines of a drifting height field, every fifth line solid, one orange.
- [pages/themes/eclipse.js](../../pages/themes/eclipse.js) — Eclipse: a dark disc with a corona of dots on rings; one orange bead walks the limb and flares on the minute.
- [pages/themes/ferrofluid.js](../../pages/themes/ferrofluid.js) — Ferrofluid v4&#39;s approved flux field and weak magnet, driven by the Dotted host.
- [pages/themes/field.js](../../pages/themes/field.js) — One full-screen analytic field per design &#40;§157&#41;: each design supplies only its GLSL &#96;art&#40;uv, e&#41;&#96; and &#96;order&#40;uv&#41;&#96;. The host contract, moments,…
- [pages/themes/flipdot.js](../../pages/themes/flipdot.js) — Flip-dot v3&#39;s approved disc mechanism and gallery wall, driven only by the Dotted host.
- [pages/themes/gpu.js](../../pages/themes/gpu.js) — Shared bounded WebGL resources and geometry-only dashboard ink. No page pixels, text, images or network.
- [pages/themes/host.js](../../pages/themes/host.js) — One lifecycle/timeline for every built-in design. Only installed, trusted home/dashboard pages load this host.
- [pages/themes/kinetic.js](../../pages/themes/kinetic.js) — Kinetic v5&#39;s approved five sculptures and shaders, driven exclusively by the theme host.
- [pages/themes/lunar.js](../../pages/themes/lunar.js) — Lunar: tonight&#39;s real moon phase as a halftone print, with maria, craters, earthshine and a slow libration.
- [pages/themes/mercury.js](../../pages/themes/mercury.js) — Mercury Dots II&#39;s approved 7 px liquid-metal lattice; the host owns HTML and time.
- [pages/themes/moire.js](../../pages/themes/moire.js) — Moiré v3&#39;s approved analytic printing plates, driven exclusively by the theme host.
- [pages/themes/murmuration.js](../../pages/themes/murmuration.js) — Murmuration v5&#39;s approved flock, camera and shoreline; the host owns time, text and navigation.
- [pages/themes/nebula.js](../../pages/themes/nebula.js) — Nebula v5&#39;s approved volume, flight and radiance shaders. Dashboard ink is real measured card geometry.
- [pages/themes/orrery.js](../../pages/themes/orrery.js) — Orrery IV&#39;s approved geometry, camera and choreography, driven exclusively by the Dotted host.
- [pages/themes/pinscreen.js](../../pages/themes/pinscreen.js) — Pinscreen III&#39;s approved pin field, raking light and choreography, driven by the theme host.
- [pages/themes/pulsar.js](../../pages/themes/pulsar.js) — Pulsar: stacked ridgelines drawn in dots, nearer lines hiding farther ones; one line runs orange.
- [pages/themes/terrain.js](../../pages/themes/terrain.js) — Terrain v4&#39;s approved survey, atmosphere and choreography, driven by the theme host.
- [pages/themes/theme.css](../../pages/themes/theme.css) — Built-in theme surfaces share Epoch&#39;s Look; dashboard geometry stays owned by dashboard.css.
- [pages/themes/tide.js](../../pages/themes/tide.js) — Tide: a dot-matrix sea in perspective. Swells travel through dot size; a low orange sun sets on the horizon.
- [pages/themes/weather.js](../../pages/themes/weather.js) — Weather v5&#39;s approved particle field, camera and daylight volume, driven by the theme host.
- [pages/widget-designs.css](../../pages/widget-designs.css) — Named designs &#40;§165&#41;: card tokens and a few type rules over the shared template chrome. Explicit looks still win: they are inline card tokens.
- [pages/widget-editor.js](../../pages/widget-editor.js) — The sheet holds a local copy until Save; Test reads a temporary recipe through main&#39;s normal source path.
- [pages/widget-local.js](../../pages/widget-local.js) — Local controls use the dashboard&#39;s narrow owner-action bridge.
- [pages/widget-templates.css](../../pages/widget-templates.css) — Template chrome shares theme, type and motion tokens; explicit looks still win through card tokens.
- [pages/widget-view.css](../../pages/widget-view.css) — Styles for widget view.
- [pages/widget-view.js](../../pages/widget-view.js) — View controls operate on the current snapshot and send only validated settings to main.
- [pages/widgets-settings.js](../../pages/widgets-settings.js) — Per-profile schedules and costs; the list never reads an open page or waits on a scene renderer.
- [recipe-carousel.js](../../recipe-carousel.js) — Recipe-only media outline: tainted URLs and nearby text, without additional page requests.
- [recipe-covers.js](../../recipe-covers.js) — Recipe cover discovery uses §55&#39;s cookie-free http.js transport, never a browsing session.
- [scene-info.js](../../scene-info.js) — Live info for plugin scenes &#40;ARCHITECTURE.md 24&#41;: the time and date as the system shows them, and the current weather for the profile&#39;s city from…
- [source-accounts.js](../../source-accounts.js) — Connected snapshots are memory-only and never awaited by the dashboard renderer.
- [source-local.js](../../source-local.js) — Local snapshots and owner-only actions. No network, provider credentials, agent or MCP entry points.
- [start-page.js](../../start-page.js) — City-only Road controls and command source. Home/dashboard routing and Dotted are owned by home-themes.js. Saved City options stay per profile in…
- [theme-registry.js](../../theme-registry.js) — Built-in theme bundles and the available, equally weighted Dotted pool. Shared with Node and trusted pages.
- [theme-state.js](../../theme-state.js) — Pure home-theme preferences and arrival-only shuffle. No Electron, clocks, timers or storage authority.
- [w6-widget.js](../../w6-widget.js) — Owner-chat widget tests reuse the dashboard refresh; previews live only as long as their draft.
- [watch-page.js](../../watch-page.js) — Runs only in isolated world 1010. Page DOM is untrusted; controls and sensitive containers never leave the page.
- [widget-accounts.js](../../widget-accounts.js) — Connected-widget data and DOM only. The main process owns every credential and network request.
- [widget-alerts.js](../../widget-alerts.js) — Uses the watch crossing predicate for every widget; persisted baselines re-arm after returning below/above.
- [widget-design-css.js](../../widget-design-css.js) — Scope a small CSS grammar; declarations use the site&#39;s sanitizer without changing its policy.
- [widget-design.js](../../widget-design.js) — Attached owner-chat design changes share the revisioned dashboard draft and Undo path.
- [widget-editor.js](../../widget-editor.js) — Owner widget operations share the store&#39;s revisions and the normal refresh/Lab gates.
- [widget-kit.js](../../widget-kit.js) — Shared, data-only widget contract. Future custom code must use plugin-host&#39;s sandbox, never this renderer.
- [widget-service.js](../../widget-service.js) — Open-window scheduling only. Each refresh reads bounded, sanitized page outlines in session-sharing ghost tabs.
- [widget-templates.js](../../widget-templates.js) — Visual templates are separate from saved widget-type ids and default at render time.
- [widget-types.js](../../widget-types.js) — Saved kit templates. Code is approved in Lab and executed there, never in the dashboard renderer.
- [widget-view.js](../../widget-view.js) — Shared, data-only views. Definitions and source snapshots stay intact; only the renderer&#39;s rows change.
<!-- generated:files:end -->
