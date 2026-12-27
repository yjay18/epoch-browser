# downloads

Owns download staging, approval, history, retry and trusted list/panel IPC.

## Entry points

`downloads.js`, `downloads-ipc.js`, `downloads-recent.js`, `downloads-attention.js`, `shell/downloads-panel.js`, `pages/downloads.js`.

## Dependencies and consumers

Consumes session download events and profile ownership; shell and downloads page display sanitized records. Storage writes remain in the downloads module.

## Invariants and impact

Stage files privately until save approval. Preserve requesting profile and source identity. The panel and full page share record state; private behavior must not leak saved history. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. An image handed to the editor leaves no row in the list.

§447. Quitting asks before running downloads are lost, and so does closing the last private window. A page has at most ten save cards waiting; the rest are cancelled with one row in the list.

§374. Remove and Clear save the retained records first. On refusal, keep the old list visible and report the error. A retry leaves running and paused transfers alone. Clearing the list never deletes downloaded files.

§348. Ongoing progress sends one safe record per update. Keep uploaded or local paths out of renderer messages. Fetch full lists on structural or state changes, merge newer progress arriving during icon lookup, and preserve the active row and keyboard target across ticks. An unknown total shows bytes, with no percentage. The reveal action reads Show in folder.

Progress updates keep unchanged rows attached in the popover and downloads page.

§14 establishes download staging and permission flow. §82 introduces the Downloads button/panel. §85 preserves profile/session hook binding. §117’s bulk-close failure behavior must not discard download protections.

§131 amends §82 with three button states: **attention** for unseen events until the panel is opened, **recent** for 30 seconds after activity/acknowledgement, and muted **rest** after expiry. New activity takes priority; historical rows alone do not become unseen. Profile-owned in-memory state and monotonic revisions synchronize windows without persisting attention or crossing profile/private boundaries. Only the trusted shell can acknowledge; ordinary list refreshes do not renew the deadline. Aggregate progress/count remains independent of the state, and the button hides when no items remain and the panel is closed.

## Verification

`node downloads.js`, `node test/w6-downloads.js`, `node test/w7-dl.js`; suites `core,downloads,dl`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [downloads-attention.js](../../downloads-attention.js) — In-memory button state, owned by one profile&#39;s download service &#40;also used by UI fixtures&#41;.
- [downloads-ipc.js](../../downloads-ipc.js) — Trusted shells and epoch://downloads only; renderers supply ids, never paths or URLs.
- [downloads-recent.js](../../downloads-recent.js) — Recent downloads are profile-local. URLs and session handles never leave memory.
- [downloads.js](../../downloads.js) — Downloads: always confirmed in the bar, saved to the folder from the settings, progress, cancel, open/reveal.
- [pages/downloads-format.js](../../pages/downloads-format.js) — Shared presentation rules for the panel, page and Node checks.
- [pages/downloads-rows.css](../../pages/downloads-rows.css) — Styles for downloads rows.
- [pages/downloads-rows.js](../../pages/downloads-rows.js) — One row implementation for the bar popover and the full downloads page.
- [pages/downloads.css](../../pages/downloads.css) — downloadsPage &#123; max-width:820px; margin:48px auto; padding:0 32px 48px; &#125; downloadsPage .top &#123; display:block; &#125; downloadsPage h1 &#123; display:flex;…
- [pages/downloads.html](../../pages/downloads.html) — Markup for Downloads.
- [pages/downloads.js](../../pages/downloads.js) — Grouped searchable download history and list actions.
- [pages/preload-downloads.js](../../pages/preload-downloads.js) — epoch://downloads alone gets this id-only bridge. Main verifies the owning main frame again.
- [shell/downloads-panel.css](../../shell/downloads-panel.css) — Styles for downloads panel.
- [shell/downloads-panel.js](../../shell/downloads-panel.js) — Downloads live beside the spend meter; the bar consent card remains unchanged.
<!-- generated:files:end -->
