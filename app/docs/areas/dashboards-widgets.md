# dashboards-widgets

Owns revisioned dashboard definitions, widget sources, views, designs and refresh scheduling.

## Entry points

`dashboards.js`, `widget-kit.js`, `widget-service.js`, `widget-editor.js`, `pages/dashboard.js`, `start-page.js`.

## Dependencies and consumers

Consumes profile stores, Lab, connected accounts, local snapshots and sanitized ghost reads; chat drafts and dashboard renderers share validated data contracts.

## Invariants and impact

Every value needs a real source. Keep executable code in Lab/plugin sandboxes. Retain last good data on failed refresh, honor revisions and keep refresh work scoped to open profile windows. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§74 overrides §29’s chat-only layout rule with direct edits. §94 tests draft widgets through real refresh paths. §101 transforms displayed rows without mutating definitions. §102 validates carousels and uses deterministic missing covers. §109 separates visual templates from saved widget-type ids. §60 preserves owner notes/checklists.

§132 amends §60 by removing the automatic “Make a dashboard from this?” offer from chat and `/do`, including structured research results. Explicit `/dash` and owner-requested dashboard tools retain normal draft, Accept/Discard and Lab gates. Keep research notes and finished reports in [Notes](internal-pages-docs.md); saved types and owner checklist/note widgets remain available.

## Verification

`node widget-kit.js`, `node test/w6-widget.js`, `node test/w7-wview.js`, `node test/w7-wcar.js`, `node test/w8-widgets.js`; suites `dash,widgets60,widget,wview,wcar,wdesign,w4layout,w4sources,w4local`. See [test selection](../testing.md).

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
- [start-page.js](../../start-page.js) — The start page &#40;road.html&#41; as the first command source: its dashboard commands &#40;/work /personal /studio /home&#41; always show in the bar; the rest…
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
