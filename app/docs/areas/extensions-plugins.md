# extensions-plugins

Owns verified Chrome extensions and local Epoch look/skill/art plugin packages.

## Entry points

`colour.js`, `extensions.js`, `crx.js`, `plugins.js`, `plugin-format.js`, `plugin-host.js`, `looks.js`, `plugin-starters/`.

## Dependencies and consumers

Consumes profile sessions, settings and approved skill APIs; shell/internal pages consume validated styles and plugin snapshots. Keep Chrome extension and Epoch plugin trust separate.

## Invariants and impact

Validate packages and permissions before activation. Local plugin art receives no page content or secret bridge. Updates invalidate affected skill approvals. Private windows refuse extension installation. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Load the folder of the version in the list (`folderOf`), not the newest one. An unpacked extension that is refused or switched off must not stay running. Save the list before an extension or an update counts as added. Unload a second folder with the same id everywhere before the listed one loads.

§449. `extensions.js` `clean` keeps `declined`, so a refused update stays refused after a restart.

§442. The Chrome Web Store bridge exposes only `kind === 'store'` extensions across `storeCall(..., 'list')`, `storeAllowed` snapshot initialization and `storeNotify` (`epoch:store-event`). Unpacked, developer, built-in and any other kinds never reach the store page.

§426. Show the bundled Epoch labels for exact matches to previous starter themes. Keep local edits, unpacked folders and pending versions intact.

§394. Settings lists each extension’s declared access, distinct from effective support. Enter on a row opens details. Pin, enable and removal commit the profile record before changing live state. Developer tools groups the separate extension and plugin folder pickers. `extensions:browse` accepts only an empty Settings request and opens the store home in the same window.

§388. Each bar reads its own active tab on a badge invalidation. An older response cannot overwrite a later refresh. Settings refreshes its extension list only for list changes.

§383. Capture the window that started a plugin transition. An explicit request to focus that window’s bar ends the transition before focusing. Skip, Escape and window close from another window cannot end it. Finishing must preserve existing bar focus.

§364. Refresh every loaded Resume, Recall, reading list and Task Manager when the profile Look changes, just as on initial load.

§239 starts extension store background timers only after the session’s first owner web navigation: first check one minute later, then daily. Explicit checks and _setStore fixture hooks are unchanged.

§234 amendment: AI off also hides the Change live heading/form; manual Looks remain available. Recall settings remain available because Recall uses local text search.

§234 stamps the shared AI enable state alongside material/theme on trusted surfaces. AI-only controls disappear live; bundled non-model Home art stays.

§233 adds validated partial light/dark token modes, profile mode (Match Mac by default) and up to 50 per-theme main/second overrides, persisted with look Undo. Variant merge precedes main and material-strength surface tint, then the 4.5:1 fg/muted and Ink/Phosphor accent guard; `colour.js` owns numeric hex/rgb(a) operations (hsl(a) remains valid grammar and is left unchanged by that guard). Ink retains one ink and one paper. Theme list entries with modes project effective `colours` for Settings; absence hides the Mode and colour controls. Configure rejects non-plain/empty patches and prototype-related keys; colours require installed themes, stale saved theme entries drop individually and removal clears loaded profile colours. Older look versions reset mode/colours to their defaults. Partial variants default their scheme before merging, and AI patches also update matching active-variant keys. Translucent panels and low-alpha menus score over bg; menus at alpha ≥ 0.85 score over white/black pages. Nudges start from visible alpha composites, prefer a reachable same-side pole and keep the best result when contrast is unreachable. Pickers coalesce writes to 100 ms and consecutive colour-only history within one second; Reset removes only that theme, including queued input. `.starters-v7` renews only exact shipped §227/§232 snapshots, additionally checking manifest bytes, extra files and folder symlinks; cached profile edits/pending code and all choices stay, including Undo/Restore after renewal on later list/look calls. Classic without modes/overrides stays byte-identical. See [scheme paint](shell-ipc.md) and [capture checks](tests.md).

§232 adds `home-themes.lookContents(P)` to live look refresh before the main-window lookup, with host sync alongside it even without a profile window, covering loaded Home tabs and retained Home views across windows. The existing host registry filters by profile, load readiness, native lifetime and exact installed start page; lazy, navigated and plugin content receive no tokens. The Home load callback also applies surface `start` after its installed-page check. Per-tab designs remain unchanged.

§229–§231 add Instrument, Ink and red Phosphor through core CSS only. Starter token changes: Instrument darkens `warn` to `#9a3412`; Ink uses ink for muted/soft/warn/line and paper for panel/hover; Phosphor lifts `muted` to `#c2938c`, keeping `fg` and `sans` neutral for reading. Edited owner theme folders are never overwritten; §233 renews only exact untouched shipped copies. Material styles never redefine user-origin tokens or alter Classic output.

§228 adds Smoked styling without overriding user-origin theme tokens. `looks.refresh(P)` also reaches live autofill and site-app chrome through profile-filtered registry accessors (including standalone site apps), plus `W.navigationView`; navigation chrome attaches as `shell` on creation. Previewed web contents receive no look. Classic CSS output remains unchanged.

§19 owns local plugins and theme grammar; §21 owns approved skill APIs. §31 owns verified CRX loading and §41 adds the store’s narrowly scoped shim. §104 preserves two extension-install approvals before download and activation. §85 loads extensions once per profile session.

§227 adds the optional `material` token (`classic`, `smoked`, `instrument`, `ink`, `phosphor`): themes name core CSS, never supply material rules. Classic remains unchanged; `.starters-v6` adds the four starters once without replacing existing folders or changing the active theme. The four default to enabled when missing from saved profile entries, like the other starter themes, so automatic theme selection can use them immediately; saved enabled choices stay unchanged.

§139's built-in Site styles apply runs the main-owned review loop. The skill supplies one complete stylesheet per owner turn; later same-turn apply calls cannot create additional review loops. External skills/plugins still cannot acquire owner-turn authority. §444 updates `plugin-starters/skill-site-styles/instructions.md` for untrusted `context.animations` timing data and frozen-frame review. See [restyle](internal-pages-docs.md).

§143 adds Home theme (Dotted or City), Shuffle and Pin in Looks, independent of colour/token Looks. Dotted overrides legacy plugin home/transition defaults; City selects Road. City controls/commands are hidden for Dotted. See [home themes](dashboards-widgets.md).

§147 marks the City-only Start page section `data-unavailable` and refreshes shared Settings filtering. Navigation, deep links and search keep it hidden under Dotted; City restores availability while preserving section selection and search.

§152 round 1 binds preview load, crash and Escape cleanup to its exact preview record. Retired callbacks cannot
close a newer preview or prevent Apply. The lane regression simulates a delayed rejection after replacement.

§176: a store update that asks for more access (API, sites or content-script reach) waits for the owner's Update; the old version keeps running, and a declined version is not asked again. An extension turned off while loading is unloaded.

## Verification

`node colour.js`, `node plugin-format.js`, `node plugins.js`, `node crx.js`, `node extensions.js`, `node test/plugins-settings.js`; suites `pass5a,ext,store`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [colour.js](../../colour.js) — Small sRGB colour operations for theme variants and owner colour overrides. No Electron.
- [crx.js](../../crx.js) — Chrome Web Store packages &#40;CRX3&#41;: download, signature check, a safe unzip, the store&#39;s update check. No Electron, no dependency.
- [extensions.js](../../extensions.js) — Chrome extensions, per profile: installed from the Chrome Web Store &#40;crx.js&#41; or loaded unpacked, loaded into each of the profile&#39;s shared session,…
- [look-editor.js](../../look-editor.js) — The model only receives the selected plugin&#39;s public look data, never a tab, key or another profile.
- [looks.js](../../looks.js) — Applies only validated tokens and decorative, surface-prefixed skin rules to trusted app views.
- [pages/extensions-settings.js](../../pages/extensions-settings.js) — Settings › Extensions &#40;ARCHITECTURE.md 31&#41;: this profile&#39;s Chrome extensions.
- [pages/plugins-settings.js](../../pages/plugins-settings.js) — Settings-only controls. Package/model text always becomes text nodes, never HTML.
- [plugin-format.js](../../plugin-format.js) — Untrusted plugin packages and AI patches meet the same small, deliberately restrictive grammar.
- [plugin-host.js](../../plugin-host.js) — No plugin preload, IPC, default session or browsing partition. The only bridge is browser postMessage.
- [plugin-starters/dot-dark/epoch-plugin.json](../../plugin-starters/dot-dark/epoch-plugin.json) — Bundled plugin manifest: Epoch dark.
- [plugin-starters/dot-dark/tokens.json](../../plugin-starters/dot-dark/tokens.json) — Theme color and typography tokens for dot-dark.
- [plugin-starters/dot-dissolve/epoch-plugin.json](../../plugin-starters/dot-dissolve/epoch-plugin.json) — Bundled plugin manifest: Epoch dissolve.
- [plugin-starters/dot-dissolve/transition.css](../../plugin-starters/dot-dissolve/transition.css) — Styles for transition in the dot-dissolve plugin.
- [plugin-starters/dot-dissolve/transition.html](../../plugin-starters/dot-dissolve/transition.html) — Markup for Epoch dissolve in the dot-dissolve plugin.
- [plugin-starters/dot-dissolve/transition.js](../../plugin-starters/dot-dissolve/transition.js) — Only the two space names become dots. No page picture or page text enters this sandbox.
- [plugin-starters/dot-ink/epoch-plugin.json](../../plugin-starters/dot-ink/epoch-plugin.json) — Bundled plugin manifest: Ink.
- [plugin-starters/dot-ink/tokens.json](../../plugin-starters/dot-ink/tokens.json) — Theme color, typography and material tokens for dot-ink.
- [plugin-starters/dot-instrument/epoch-plugin.json](../../plugin-starters/dot-instrument/epoch-plugin.json) — Bundled plugin manifest: Instrument.
- [plugin-starters/dot-instrument/tokens.json](../../plugin-starters/dot-instrument/tokens.json) — Theme color, typography and material tokens for dot-instrument.
- [plugin-starters/dot-light/epoch-plugin.json](../../plugin-starters/dot-light/epoch-plugin.json) — Bundled plugin manifest: Epoch light.
- [plugin-starters/dot-light/tokens.json](../../plugin-starters/dot-light/tokens.json) — Theme color and typography tokens for dot-light.
- [plugin-starters/dot-phosphor/epoch-plugin.json](../../plugin-starters/dot-phosphor/epoch-plugin.json) — Bundled plugin manifest: Phosphor.
- [plugin-starters/dot-phosphor/tokens.json](../../plugin-starters/dot-phosphor/tokens.json) — Theme color, typography and material tokens for dot-phosphor.
- [plugin-starters/dot-smoked/epoch-plugin.json](../../plugin-starters/dot-smoked/epoch-plugin.json) — Bundled plugin manifest: Smoked.
- [plugin-starters/dot-smoked/tokens.json](../../plugin-starters/dot-smoked/tokens.json) — Theme color, typography and material tokens for dot-smoked.
- [plugin-starters/fade/epoch-plugin.json](../../plugin-starters/fade/epoch-plugin.json) — Bundled plugin manifest: Fade.
- [plugin-starters/fade/transition.css](../../plugin-starters/fade/transition.css) — Styles for transition in the fade plugin.
- [plugin-starters/fade/transition.html](../../plugin-starters/fade/transition.html) — Markup for Fade in the fade plugin.
- [plugin-starters/fade/transition.js](../../plugin-starters/fade/transition.js) — One-shot fade animation using the plugin context and completion bridge.
- [plugin-starters/hk-street/background.html](../../plugin-starters/hk-street/background.html) — Markup for Hong Kong street in the hk-street plugin.
- [plugin-starters/hk-street/epoch-plugin.json](../../plugin-starters/hk-street/epoch-plugin.json) — Bundled plugin manifest: Hong Kong street.
- [plugin-starters/hk-street/preview.html](../../plugin-starters/hk-street/preview.html) — Markup for Hong Kong street · preview in the hk-street plugin.
- [plugin-starters/hk-street/street.css](../../plugin-starters/hk-street/street.css) — Styles for street in the hk-street plugin.
- [plugin-starters/hk-street/street.js](../../plugin-starters/hk-street/street.js) — Hong Kong street: a night street drawn as halftone dots in real perspective, for two slots of one plugin. background: the start page, seen from…
- [plugin-starters/hk-street/transition.html](../../plugin-starters/hk-street/transition.html) — Markup for Hong Kong street in the hk-street plugin.
- [plugin-starters/paper/bar.css](../../plugin-starters/paper/bar.css) — Styles for bar in the paper plugin.
- [plugin-starters/paper/epoch-plugin.json](../../plugin-starters/paper/epoch-plugin.json) — Bundled plugin manifest: Paper.
- [plugin-starters/paper/tabs.css](../../plugin-starters/paper/tabs.css) — Styles for tabs in the paper plugin.
- [plugin-starters/road/background.html](../../plugin-starters/road/background.html) — Markup for Road in the road plugin.
- [plugin-starters/road/epoch-plugin.json](../../plugin-starters/road/epoch-plugin.json) — Bundled plugin manifest: Road.
- [plugin-starters/skill-bookmarks-history/epoch-plugin.json](../../plugin-starters/skill-bookmarks-history/epoch-plugin.json) — Bundled plugin manifest: Bookmarks &#38; history.
- [plugin-starters/skill-bookmarks-history/instructions.md](../../plugin-starters/skill-bookmarks-history/instructions.md) — On-demand bookmarks-history skill instructions and API usage.
- [plugin-starters/skill-browsing/epoch-plugin.json](../../plugin-starters/skill-browsing/epoch-plugin.json) — Bundled plugin manifest: Browsing.
- [plugin-starters/skill-browsing/instructions.md](../../plugin-starters/skill-browsing/instructions.md) — On-demand browsing skill instructions and API usage.
- [plugin-starters/skill-commands/epoch-plugin.json](../../plugin-starters/skill-commands/epoch-plugin.json) — Bundled plugin manifest: Commands.
- [plugin-starters/skill-commands/instructions.md](../../plugin-starters/skill-commands/instructions.md) — On-demand commands skill instructions and API usage.
- [plugin-starters/skill-dashboards/epoch-plugin.json](../../plugin-starters/skill-dashboards/epoch-plugin.json) — Bundled plugin manifest: Dashboards.
- [plugin-starters/skill-dashboards/instructions.md](../../plugin-starters/skill-dashboards/instructions.md) — On-demand dashboards skill instructions and API usage.
- [plugin-starters/skill-lab/epoch-plugin.json](../../plugin-starters/skill-lab/epoch-plugin.json) — Bundled plugin manifest: Lab.
- [plugin-starters/skill-lab/instructions.md](../../plugin-starters/skill-lab/instructions.md) — On-demand lab skill instructions and API usage.
- [plugin-starters/skill-logins/epoch-plugin.json](../../plugin-starters/skill-logins/epoch-plugin.json) — Bundled plugin manifest: Logins.
- [plugin-starters/skill-logins/instructions.md](../../plugin-starters/skill-logins/instructions.md) — On-demand logins skill instructions and API usage.
- [plugin-starters/skill-looks/epoch-plugin.json](../../plugin-starters/skill-looks/epoch-plugin.json) — Bundled plugin manifest: Looks.
- [plugin-starters/skill-looks/instructions.md](../../plugin-starters/skill-looks/instructions.md) — On-demand looks skill instructions and API usage.
- [plugin-starters/skill-settings/epoch-plugin.json](../../plugin-starters/skill-settings/epoch-plugin.json) — Bundled plugin manifest: Settings.
- [plugin-starters/skill-settings/instructions.md](../../plugin-starters/skill-settings/instructions.md) — On-demand settings skill instructions and API usage.
- [plugin-starters/skill-site-styles/epoch-plugin.json](../../plugin-starters/skill-site-styles/epoch-plugin.json) — Bundled plugin manifest: Site styles.
- [plugin-starters/skill-site-styles/instructions.md](../../plugin-starters/skill-site-styles/instructions.md) — On-demand site-styles skill instructions and API usage.
- [plugin-starters/skill-watch/epoch-plugin.json](../../plugin-starters/skill-watch/epoch-plugin.json) — Bundled plugin manifest: Watch.
- [plugin-starters/skill-watch/instructions.md](../../plugin-starters/skill-watch/instructions.md) — On-demand watch skill instructions and API usage.
- [plugins.js](../../plugins.js) — Local shared library; all selections, settings, edits and undo stacks belong to the calling profile.
<!-- generated:files:end -->
