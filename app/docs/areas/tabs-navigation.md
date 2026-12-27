# tabs-navigation

Dragging tabs onto a visible drawing adds cards and keeps the source tabs in their strip.


Owns tab managers, safe URL input, navigation state, groups, splits and owner tab actions.

## Entry points

`tabs.js`, `navigation.js`, `tab-actions.js`, `tab-groups.js`, `tab-activity.js`, `session.js`.

## Dependencies and consumers

Consumes profile sessions, history and bookmarks; shell renders snapshots; chat and ghost adapters use attested page handles.

## Invariants and impact

Never restore form values in navigation state. Keep pinned tabs and busy/typing split units safe from bulk closes. Group and space ids belong to their window/profile. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Whatever closes several tabs, or puts one away, asks through `leavePages` first, awaited; one Stay keeps all. With several windows, repeat until none `mayLeavePages`. Whatever `activate` marks on a page brought forward only to ask, `leavePages` puts back. A tab that moves keeps `tempSession`, its volume and the address `focus.held` returns. A paused task’s tab may close but not change windows (`heldTabs`).

§456. The trail map shows what `stepsOf` returns, every page Back and Forward can reach, and the ways left. Go to one of those pages with `goStep`. Set `held` in `shell/trail.js` only when the map opens, so a press that shows nothing is still Back. Keep the press listeners on the document: a greyed button sends no click, and a pressed one shrinks away from the pointer. Put another view in a web page's place only through `afterUnload`, and let `boundaryForward` go only when the new page comes (`arrived`).

§453. Mark the current item with a neutral fill and full-strength text. Never put a coloured stripe on one side of a box; `w7-polish.js` refuses it. Orange is for a dot, a focus ring or a real status.

§451. On the Mac, vertical tabs leave no row on top: `W.sideTabs` in main and `sideTabs()` in the shell. The rail (`shell/side-tabs.css`) holds every control. Add a new bar button to one of its groups, and to `RAIL_ASKS` with `RAIL_BUTTONS` when its list opens in the bar's view. Send what it shows through `RAIL_CHANNELS`, never a channel that asks, runs or focuses something; a module that writes to `W.shellView` itself (downloads, presenting, profiles) writes to `W.tabRail` too. Only `.rail-head` may be a drag area.

§447. Closing a page the owner used runs its `beforeunload` handlers first (`leave-page.js`). Pass `quiet` for a close Epoch makes itself. Never let a silent, crashed or unaskable page hold the owner. `pages/link-rules.js` `typed` is the only grammar for typed text and `MAX_URL` the only address cap: refuse a longer one, never cut it.

§447. A tab shows a `blob:` only when its origin is the main frame’s. Tabs that show one save and reopen the page that built it (`navigation-state.js` `lasting`). An opener’s tab shows `about:blank` until Chromium reports an address. A local file that is missing or cannot be shown gets the `file` error page.

§432. With vertical tabs, New tab opens the floating address field. Confirm a URL or search to create a tab through the current window’s normal input resolver. Choosing an open tab activates its ID. Escape creates nothing. An empty Enter creates a regular Home tab. Horizontal tabs keep the immediate Home behavior.

§426. Show `epoch://` labels and accept the old `dot://` aliases through the same internal route checks. Keep persisted plugin and asset schemes unchanged. Site launchers go in `~/Applications/Epoch Apps` and use the `com.yuuv.epochbrowser.site.` bundle prefix.

§395. Reveal the selected tab when the strip resizes. Keep pinned tabs sticky only while at least one full tab still fits alongside them.

§389. Reopening part of a closed group consumes just that part. Keep the remaining tabs on the same shortcut stack, invalidate the old selection and preserve any new split. Large group closes use successive entries of at most 500 tabs.

§374. Auto-archive closes an idle tab only after saving the entry, including when a prior read refused further writes. Preserve saved highlights and time per site on failed clearing.

§363. Discard the in-memory address-bar index when history changes. Each query supplies its own bookmark set and reads the current time. Keep the existing completion and tie ordering, including across changes of space.

§362. History and bookmarks must reopen their own output up to their supported entry counts. Compact an expanded Unicode bookmark only when its canonical URL is identical.

§361. Session v1 and v2 remain supported. A newer session, history or bookmark format stops normal startup. Direct readers also mark those files to prevent a later empty write.

§359. Find tabs › Audio lists playing, recently paused and muted tabs. Activate the title to go there. Playback controls leave the current tab in place. Visualize pins a playing web tab in its own window.

§357. Only a watched page can pause ad filtering for a single reload. Report blockingPaused separately from the saved site policy. Never restore this flag from a session.

§353. History and Bookmarks keep the search in the panel. Page by 50 and clamp after deletions. History is profile-wide. Bookmarks are space-specific. Keep the existing bar suggestion limits and ranking.

§349. The search bar can find open tabs across the regular profile. Preserve ordinary tabs:all and tabs:activate scope. Only results listed in the requesting bar and still owned by the matching window can be focused. Never include a tour tab or a different profile.

§344. Bookmark matches include the folder. Rank imported copies before deduplicating URLs for the bar. The panel removes the selected id in this space. When several folders contain the active page, the bookmark shortcut opens that choice in its window.

§343. Clearing history invalidates every pending recently closed batch for this profile. A chat edit with an invalidated batch declines Undo before changing the layout.

§342. The session writer gives the selected tab and its split partner priority at 500 tabs. Shrink histories around the current entry and rebase its index when the whole snapshot would exceed 16 MiB. Compute file grants only over the final session. `node session.js` covers the limits and `home18` covers startup and a second launch.

§266 uses the visualizer pin or followed source when restoring from mini or floating via the PiP quick control.

§262 lets the speaker menu pin a web tab in visualizer PiP. Tab switches preserve the panel, cross-document navigation or source closure disposes it, and an artwork click activates the source tab in its window.

§259 can move playing full-screen visualizers to mini on active-tab changes. Bundled Home admits a single fixed visualizer subframe while the placement is active. The tab pulse follows the latest playback start within the existing profile or private-window scope.

§257 consumes media playback starts and closes the visualizer on source navigation. Removing the return tab closes its mini. It follows live tab mute changes.

§258 gives the tab speaker its own right-click menu with Mute or Unmute and Visualize. Left-click still toggles mute.

§245 extends the existing tab-key and navigation modal guards to feedback sheets. Feedback does not move owner tabs or grant welcome setup authority; [shell](shell-ipc.md) owns its lifetime and IPC.

§242 restores the starting tab before closing tour-owned tabs, avoiding native close's automatic neighbour activation. The shell awaits example exit before showing another step. Quick tours expose the plain bundled page only at Shield; only the AI Restyle step inserts its alternate CSS.

§241.1 follow up excludes tour tabs from agent inventory, tab search and page adapters, and refuses guessed ids in tab mutations. Back out of example steps closes the example and restores the starting tab. Per demonstration generations cancel pending routes and styles; late CSS keys remove only themselves.

§241.1 reserves tour:true for the internal bundled example controller. Such tabs use a temporary session, emit no history/title visits, never release the first web page gate and are excluded from persistence. The controller allows only its fixed article URL. Existing real web tab security and sender rules are unchanged. Finish, Skip, Escape and window close remove the example and newly created Settings tabs; normal completion restores the original tab.

§241 closes Peek without animation before welcome/tour entry. Navigation refuses to raise Peek or hover views while welcome is modal; main keeps the modal shell above native views and exits page fullscreen through the existing path.

§235 adds bundled Kagi bangs after owner site keywords. Only main lazily loads `bangs.json`; browser uses of `site-keywords.js` retain owner lookup alone. A standalone `!trigger` or alias matches case-insensitively anywhere, searches with the other words or opens its HTTPS domain alone. Bare keywords never select bundled entries; slash commands and explicit URLs retain precedence. The shell asks main for bang resolution in Ask mode. `bin/build-bangs.js <upstream-json>` regenerates the compact fallback from commit `af28e0bd9169fc76ada4db54536e4d72c5350a4a`, retaining safe HTTPS templates and cheap plus-space encoding; `bangs.LICENSE` keeps the MIT notice.

§237 adds a per-window MRU cycle within the current space, including Home. `tab-activity.js` snapshots `lastActiveAt` with existing `seenAt` ties; live steps change neither recency value. Control release or three seconds idle commits the landed tab. Ordinary activation, space changes and disposal end a cycle; vanished tabs are skipped. `node tabs.js` covers snapshot, reverse, landed recency, Home, scope and idle cleanup; `node test/wave2-keys.js` covers main input, legacy shortcut preservation and copy boundaries (including active warnings and all app-owned file URLs). Hidden suite `w2keys` exercises native input.

§239 reports main-frame HTTP(S) navigation starts through one shared first-web-page gate from each tab manager’s tracked listener lifecycle. Installed site-app page WebContents also report before their initial load, including site-app-only sessions. Only owner tabs and site-app page content qualify; ghosts, agent-only views, sidebar panels and site-app chrome do not report. It covers restored tabs and every owner window/profile; Home, internal/file pages, subframes and same-document changes do not release the gate.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§228 attaches the trusted navigation chrome to Looks as a shell surface and includes `W.navigationView` in refresh. Previewed web pages remain separate and receive no look. See [look propagation](extensions-plugins.md).

§153 makes Home an implicit, immutable pinned item first in each shown space. `create()` deduplicates Home, `homeTab()` uses stable identity, `destination()` hands outgoing navigation to a regular tab before agent safety checks; `navigate()` and native links share that boundary and adapter/gate binding for web destinations only. Retained adapters exclude internal pages again at execution and after asynchronous checks. Close/detach/move/pin/split/group/discard guards protect the item. Home is excluded from closable counts and saved tabs. Legacy Homes are dropped; restore explicitly remembers implicit Home selection in unvisited spaces and reapplies saved selection even in the current recovery space without constructing background Homes. Split menus exclude Home; `/split` requires another regular tab. Named group/ungroup commands may target regular tabs while Home is active. Suite `home18` covers the persistent item; the tabs self-check also runs production ghost handoffs, warning continuation, native-link gate cleanup and restore/probe regressions.

§160 adds `create({ regular: true })`: an ordinary, closable tab on the Home page beside the fixed item, never deduplicated against it. It navigates in place with Home in its back history, may be pinned, grouped, moved and split, and is dropped from session writes until it has navigated. + and ⌘T use it; Home URLs reached any other way still resolve to the fixed item.

§156 batches page-event updates (title, loading, navigation, favicon, sound) to one `onChange` per 16 ms per window; owner actions still update at once. On web pages a file drop reaches the page first and opens in Epoch only when the page left it unhandled.

§27 defines groups and reopen batches; §117 amends bulk closing and protection rules. §115 separates lastActiveAt from sleep timing. §85 replaces space isolation with a shared profile session. §66 owns Peek and archive; §123 owns local-file routing in internal-pages-docs.

§148 amends §143: the first Dotted dashboard replaces Home at the same tab id synchronously, using its own preload/session. Later opens reuse the space's dashboard renderer; a chosen default moves an existing regular dashboard document into the fixed Home identity, preserving local editor state and removing its old record; web and other internal tabs stay intact. §153 returns a hosted dashboard to Home at the fixed item id; outgoing website navigation from that item opens another tab. Dashboard-to-web navigation on regular dashboard tabs keeps the tab id with a fresh web renderer; owner files retain the existing grant/session route. Tab activation does not animate or shuffle. Topage lasts at most 360 ms and never holds navigation. See [home themes](dashboards-widgets.md).

§147 binds every theme request to one per-tab origin token, checked after geometry, unloading, navigation completion, load readiness and host playback. New navigation, activation, another request, history, reload or stop supersedes it; internal renderer/tab replacement and loading preserve it. Stale work cannot unload, replace or animate the newer page. Plain activation cancels pending moments even before load or when split views stay visible; foreground creation preserves its initial launch origin.

§148 transfers an originating request to its destination tab's pending slot and renderer record when reusing/creating a surface. New requests at that destination and lost visibility cancel it permanently. Geometry waits gate presentation only for trusted surface changes; they cannot delay the destination renderer returned by a dashboard open. Renderer-boundary Back/Forward entries save and restore dashboard identity with URL/history; capture the outgoing identity before setting the destination's.

§179: Highlight and Copy link to highlight sit in the page menu on selected text; highlights are painted with `CSS.highlights` (no DOM changes), return on later visits, and are cleared with history.

§182: holding Back or Forward (or right-clicking one) shows the tab's trail as a small diagram, branches kept; memory only.

§189: `/temporary` opens a tab with its own in-memory session (`temp-tabs.js`), shared with its pop-ups, never saved, wiped once its last page is gone.

§190: ⌘- or Shift-click picks tabs; a right-click on one shows `selectionItems` (group, bookmark, move, close for all of them).

§192: a link rule that moves a link shows "Opened in … · Undo" in the bar for 8 seconds (`tabs:routed`, `tabs:unroute`).

§193: Snooze in the tab menu closes a tab and `snooze.wake` reopens it at the chosen time (`snoozed.json`).

§194: `/outline` shows the page's headings as a native menu; the page preload's `epoch:read-mark` keeps where you stopped (memory only).

§195: Quick settings › Volume sets a tab's media volume in every frame (`tabs:volume`, `epoch:volume`).

§198: `/tile` pins a box of the page as an always-on-top window showing that part of the live page (`live-tile.js`).

§200: `/eyedropper`, `/ruler` (the tile picker measuring), right-click › Identify font, and Frame on screenshot cards (`inspector.js`).

§201: `/collect` makes one note of the space's pages with a line each; picked tabs offer Compare N tabs (a chat turn with them attached).

§223: split view refuses Reading list, Task manager and Import, like Home (`tabs.SHELL_PAGES`).

§336: A pinned live tile opens a tab only within two seconds of the owner's own click or key inside it; its own scripts and redirects open nothing and the tile keeps its page. Temporary and tour tabs are never auto-archived.

## Verification

`node tabs.js`, `node session.js`, `node test/w6-tabs.js`, `node test/w8-tabs2.js`, `node test/w9-bgread.js`; suites `tabpass,tabsfix,w6tabs,tabs2,browse,wave2nav,fs,sidetabs`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [archived-tabs.js](../../archived-tabs.js) — Auto-archived URLs belong to their profile. No page content, images or private-window history is saved.
- [bangs.LICENSE](../../bangs.LICENSE) — Kagi Search copyright and MIT permission notice for the bundled bang list.
- [bangs.json](../../bangs.json) — Generated compact HTTPS bang fallback from the pinned Kagi source; loaded only in main.
- [bookmarks.js](../../bookmarks.js) — Bookmarks: storage, the bookmarks panel/bar, /bookmarks, ⌘D, and omnibox suggestions. Per profile, per space. Not secret, so plain JSON…
- [highlights.js](../../highlights.js) — §179: highlights on web pages. The owner selects text, right-clicks, Highlight; it comes back on later visits. Painted with the CSS Custom…
- [history.js](../../history.js) — Browsing history &#40;per profile&#41; and the address bar&#39;s suggestions. No Electron at the top level.
- [inspector.js](../../inspector.js) — §200: the designer&#39;s inspector, main side. Right-click › Identify font names the font the text under the pointer is drawn in &#40;the first of its…
- [leave-page.js](../../leave-page.js) — Closing a page the owner used asks first when the page objects &#40;beforeunload&#41;, as Chrome does. Epoch closes pages at once, so it runs the page&#39;s…
- [live-tile.js](../../live-tile.js) — §198: live tiles. /tile shows the page&#39;s picture &#40;masked, as /sketch does&#41;; the owner drags a box over the part to keep and presses Pin. A small…
- [nav-extras.js](../../nav-extras.js) — Find in page, per-site zoom, page context menu, devtools, reopen closed tab. Main process.
- [navigation-page.js](../../navigation-page.js) — Runs only in an isolated world of an owner&#39;s tab. Native events wake main; there is no page IPC.
- [navigation-state.js](../../navigation-state.js) — Persist URLs and titles only: Chromium&#39;s serialized page state may contain form values.
- [navigation.js](../../navigation.js) — Owner-only navigation surfaces. Peek never enters the tab registry or an agent page adapter.
- [page-outline.js](../../page-outline.js) — §194: the page outline. /outline shows the page&#39;s headings as a native menu under the bar; a pick scrolls there. Where the owner left a long page…
- [pages/dangerous.css](../../pages/dangerous.css) — Styles for dangerous.
- [pages/dangerous.html](../../pages/dangerous.html) — Markup for Dangerous site.
- [pages/dangerous.js](../../pages/dangerous.js) — No preload or IPC. Main binds these links to this document and an owner input event.
- [pages/error.css](../../pages/error.css) — Error page.
- [pages/error.html](../../pages/error.html) — Markup for Can&#39;t load this page.
- [pages/error.js](../../pages/error.js) — Error page script.
- [pages/reading-list.html](../../pages/reading-list.html) — Markup for Reading list.
- [pages/start.css](../../pages/start.css) — Styles for start.
- [pages/start.html](../../pages/start.html) — Markup for Home.
- [pages/start.js](../../pages/start.js) — Minimal fallback start-page command/state bridge.
- [pages/tasks.html](../../pages/tasks.html) — Markup for Task manager.
- [preload-site-app.js](../../preload-site-app.js) — Only the installed app&#39;s own title bar gets this bridge.
- [reading-list.js](../../reading-list.js) — Offline copies belong to the profile; neither pages nor agents receive this store.
- [session.js](../../session.js) — Session restore: which tabs were open &#40;URL only&#41;, which one was active, per space. Main process, no Electron.
- [shell/side-tabs.css](../../shell/side-tabs.css) — Styles for side tabs on the Mac &#40;§451&#41;. The rail has the window&#39;s whole height and every control the top row had, so nothing stays on top of the…
- [shell/site-app.css](../../shell/site-app.css) — Styles for site app.
- [shell/site-app.html](../../shell/site-app.html) — Markup for Site app.
- [shell/site-app.js](../../shell/site-app.js) — Installed site-app title, Back, Reload and Open controls.
- [shell/w6-tabs.css](../../shell/w6-tabs.css) — Calm tabs, straight separators and joined group labels &#40;§105&#41;.
- [site-apps.js](../../site-apps.js) — Owner-installed site windows. They never enter the tab, agent or MCP registries.
- [site-keywords.js](../../site-keywords.js) — Site search is shared by navigation and suggestions; slash commands always win.
- [site-time.js](../../site-time.js) — Foreground dwell only. A minute journal bounds writes; idle/lock never backfill time.
- [snooze.js](../../snooze.js) — §193: snooze a tab. It closes now and comes back in its space, in the background, at the chosen time; like schedules it only reopens the page. Per…
- [space-sleep.js](../../space-sleep.js) — A space is a set of tabs. Give its pages a minute to settle before asking tabs.discard to put them to sleep.
- [split.js](../../split.js) — Split view: two tabs side by side in one window; the bar acts on the focused side. IPC and the tab context menu.
- [tab-actions.js](../../tab-actions.js) — Tab actions: the tab and group menus &#40;native, built here, shown by main&#41;, duplicate, close others / to the right, move to a new window, mute, and…
- [tab-activity.js](../../tab-activity.js) — Owner activity and turn-local research groups. No Electron, timers, storage or page content.
- [tab-collect.js](../../tab-collect.js) — §201: /collect turns the window&#39;s tabs &#40;the space on screen&#41; into one note: a link per page and one line from it &#40;its description, else its first…
- [tab-groups.js](../../tab-groups.js) — Tab groups: names, colours, the order rules and the tab model&#39;s IPC &#40;drag commits, group edits, the tab search list&#41;.
- [tabs.js](../../tabs.js) — Tab managers &#40;one per window, pass 4.5&#41; + spaces + URL rules + home bridge + error pages + agent page adapter. Main process.
- [temp-tabs.js](../../temp-tabs.js) — §189: temporary tabs. Each gets its own in-memory session &#40;cookies, storage, cache&#41;, prepared with every hook the profile&#39;s sessions get &#40;blocker,…
- [trail.js](../../trail.js) — §182, §456: the trail map. Per tab and in memory only, the pages a tab went through as a tree: going back and then somewhere new starts a branch…
<!-- generated:files:end -->

§312 keeps full-screen windows out of meld hit testing. The lifted card follows the pointer, while the target strip opens an insertion gap. A sole tab moves its normal window during the drag.
