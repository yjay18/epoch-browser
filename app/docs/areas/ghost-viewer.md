# ghost-viewer

Owns hidden agent pages, takeover, captures, selection/replay and the full-chat browser viewer.

## Entry points

`ghost.js`, `takeover.js`, `chat-viewer.js`, `pages/chat-viewer.js`, `page-capture.js`, `replays.js`.

## Dependencies and consumers

Consumes tabs and profile sessions; chat supplies turn ownership; main embeds native viewer contents and checked shell controls.

## Invariants and impact

Never expose a native page bridge to model content. Ordinary live transfers preserve the view and history without reload; adopting a tab whose session runs extensions reloads it in an extension-free twin with restored history. Pause agent actions during owner takeover; private replay remains memory-only. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. `keep` ends the recording, and a recorder samples only while an agent has the tab (`agentHas`), so not after the owner’s first click there. Look a task’s tab up with `managersOf`, never only in the window in use. A click or key press in a kept tab pauses its agent.

§448. A capture reads the page’s pixels directly, never through a PNG. The replay recorder slows down on a still page and wakes on a step, a new page or a change; keep any new sampler under the same limit.

§448. An outside agent’s ghost holds a jump to an Always ask site (`held`) until its next call has asked the owner. Clicks by place use `deep` and `up` to see through open shadow roots; a closed, unnamed component is refused.

§433. A due schedule can host a detached agent view in its saved space. Keep the same session, navigation policy, caps and replay hooks. When the last window closes, spare only the ghost and task IDs of eligible active schedules.

§415. The task indicator and Ghost Review use the same live approval callback. A composer link must never grant the ability to steer an outside task, approve a request or resume a paused one.

§410. Empty and failed replay lists remove images while keeping the selection. A failed list offers Retry, with the original target when opened from a link. Disabling retention clears both the query and the selection.

§400. The Chat preview reuses the saved masked image from the same window and profile. Never recapture or return widget tooling for a preview.

§399. Cancel the exact picker on sender loss, draft change or window close. Validate the same page and bounds after each wait. Preserve both mask scans and queue ordering on timeout and cancellation.

§390. Closing a viewer returns focus to the page only if it was open and the shell has no modal or overlay. Cleanup runs even when no viewer was open.

§387. Open result links with their scope on the first ready event. Only the matching recorded tabs belong in the detail view. Clear Watch in the opening window without pausing any live task. Never fall back to another recording for a stale link.

§386. Show the current profile’s space name on a task card. Keep its stable routing ID and the external ghost list unchanged.

§384. The visible replay list requests pixels only for the selected run. Search metadata locally. Only an explicit selection seeks a matching step. Use profile-local live associations for card links and never substitute a different image after expiry. Inspect reuses the already masked frame and drops it on close or retention changes.

§367. Approval on an interactive task replaces Steer with Review. Only the original owner may show or resolve the decision. Retain unsent text, reject stale request numbers and prevent Enter in the draft from taking any action during approval.

§355. Respect panel visibility and document visibility together. Closing Ghost tabs pauses playback and cancels polling while work continues.

§341. Ghost tabs keeps each card attached to its own page and task. Offer Steer only on live interactive Epoch tasks. The trusted panel can supply a plain-text correction but cannot use it to answer a pending approval. Escape closes a menu or draft before leaving the panel. Keep verification separate from hand-back notes. Replays honour the last seek even across late frame decodes and repeated index polls.

Outside agents can open a ghost as a background tab in their own regular profile window with ghost_open visible. The tab keeps its ghost id and session. Owner input pauses the connection until hand-back.

Outside agents attach checked local file snapshots to top-level file inputs. Settings → Outside agents lists removable folder grants for each agent. Files outside granted folders require owner approval.

- §420. Outside agents click a point of their latest screenshot, hover, press keys, scroll and wait, all as synthetic events in isolated world 1001; never trusted input. Hover makes a card's hover-only controls clickable by name. Keys are refused in secret and payment fields, and Enter never submits a form with a payment, card or password control. A wait ends when the owner asks for the wheel.
- §422. The one exception to synthetic input: `ghost_click` with `real: true` sends real mouse input through the ghost's debugger, for controls that ignore synthetic clicks (Google Flow's generate button). The page first checks the spot with the usual payment and frame refusals, refuses file fields and covered controls, and the document must not change in between. File pickers stay intercepted for 6 seconds, and the ghost's `input-event` filter keeps the click from counting as the owner's input (owner moves, takeover, https-only warnings, autofill, extension gestures).
- §423. The opaque cover over a revealed ghost is a blank, script-free `WebContentsView` in the theme colour, closed with its ghost. A plain `View` paints beneath every web view on macOS, so it let the ghost show through tabs that had not drawn yet.

- Ghost reads include choice controls, their current choice and up to 50 options. Use ghost_select for native lists, radio groups and linked pickers. Open other pickers with ghost_click and click their option. Supply within for repeated labels. Payment and secret controls are refused.

- Outside agents can read console messages, network requests and element styles, run code and send protocol commands on their own ghosts. The bridge remembers Yes and No per host until disconnect, and protocol overrides last until then. Run code is the bridge’s only script tool. For network details, pass the ghost in `id` and the request in `requestId`.

§17 defines takeover and masking. §50 owns selection/replay. §114 creates the full-chat viewer; §121 moves up to eight eligible chat-owned web pages in the chat tab’s space on expansion, including the most recently used one. Pinned, split, audible, owner-typed or other-task-busy tabs and groups mixed with owner tabs stay in the strip. Other owner tabs need the existing checked request or Yes-card consent before moving in; Open as tab reverses the move. §120 repairs redirect/read provenance. §85 preserves explicit isolated ghosts and extension-free twins.

§153 keeps adopted views and guest WebContents outside implicit Home creation. Ghost surface/takeover transfers use their website destination or explicit `about:blank`; kept pages remain regular, closable and session-persisted tabs.

§161 adds board pages to the chat viewer (`drawId`), hosted by the chat page itself like note pages: no web view, never saved with the chat's viewer addresses, promoted with Open as tab to the drawing's own tab. A docked chat has no viewer, so the board opens as a tab beside it.

§140 masks every embedded frame during capture until its contents can be independently checked in an isolated world. Main-world frame enumeration cannot attest that sensitive fields are absent. Top-level and closed-shadow masks retain their existing isolated/debugger checks. §421: a field the debugger finds but cannot hand over (another origin's frame in the same process) masks every frame instead of failing the capture.

§221: `page-selection.attachFile` validates dropped/pasted pictures, UTF-8 text and PDFs in main. The current attachment stays in memory for at most one hour, bound to its exact profile and window; §226 replaces older attachments in that window. Dropped files permit only Ask and Remove. See [chat](chat-agent.md) for turn context and wire gating.

§226: empty viewer records still release their listeners when pruned. Running sessions reacquire only pruned records before opening a page, note or board or selecting the first page; closing a chat or window invalidates its existing sessions, even if already pruned. `node test/w8-chatview.js` covers both paths.

Picking page content, attaching a page image and attaching a file share pruning: discard expired attachments and older attachments with the same window's tab manager before storing the new one. WebP file bytes bypass nativeImage and must match the RIFF length; their chip has no thumbnail. An empty nativeImage for a page image also yields no thumbnail. `node page-selection.js` verifies these rules with mocked images/capture and no windows.

## Verification

`node ghost.js`, `node takeover.js`, `node test/w8-chatview.js`, `node test/w9-viewer2.js`; suites `phaseD,pass45,chatview,viewer2,bgread`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [chat-viewer.js](../../chat-viewer.js) — Chat-owned ghost pages. Only a full chat document can bind or position its viewer.
- [ghost-upload.js](../../ghost-upload.js) — Local file snapshots for the outside-agent upload card.
- [ghost.js](../../ghost.js) — Ghost-tab manager: hidden WebContentsViews that AIs &#40;Epoch&#39;s own agent, plugins, MCP&#41; drive instead of the owner&#39;s visible tabs. Ghosts are…
- [page-capture.js](../../page-capture.js) — Shared isolated-world probe and main-process pixel masks. No field values are read.
- [page-selection.js](../../page-selection.js) — Owner-only picker in a separate trusted view. Attachment bytes stay in memory in the sending window.
- [pages/chat-viewer.css](../../pages/chat-viewer.css) — The native page fits &#35;viewerContent; all chrome stays in the chat document.
- [pages/chat-viewer.js](../../pages/chat-viewer.js) — The pane is HTML chrome; main places one sandboxed ghost view over its content rectangle.
- [pages/ghost.css](../../pages/ghost.css) — epoch://ghosts.
- [pages/ghost.html](../../pages/ghost.html) — Markup for Ghost tabs.
- [pages/ghost.js](../../pages/ghost.js) — The ghost panel &#40;epoch://ghosts&#41;: one card per ghost tab with a live thumbnail, who owns it, its current step and cost, and Watch &#40;pass 6: the old…
- [pages/preload-ghost.js](../../pages/preload-ghost.js) — Preload for the ghost-panel internal page &#40;pages/ghost.html&#41; only. Web tabs never get a preload.
- [pages/preload-selection.js](../../pages/preload-selection.js) — Exact-page selection bridge for picks and captured-image display.
- [pages/selection.css](../../pages/selection.css) — Styles for selection.
- [pages/selection.html](../../pages/selection.html) — Markup for Select on page.
- [pages/selection.js](../../pages/selection.js) — Pointer rectangle and hover selection over a captured page image.
- [replays.js](../../replays.js) — Per-profile encrypted replay frames. Nothing, including an index, is written for incognito.
- [takeover.js](../../takeover.js) — Agent takeover: the owner pauses an AI task &#40;Epoch&#39;s /do or an outside MCP agent&#41;, drives, and hands back. Snapshots &#40;before/after outlines, never…
<!-- generated:files:end -->
