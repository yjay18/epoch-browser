# schedules-memory

Owns owner-authored memories, local recall/resume, routines, teaching and scheduled runs.

## Entry points

`memories.js`, `recall.js`, `resume.js`, `routines.js`, `teach.js`, `schedules-chat.js`, `schedules-panel.js`.

## Dependencies and consumers

Consumes profile storage, bounded skill schemas and spend controls; chat creates main-validated schedule drafts, owner settings/panel controls their definitions.

## Invariants and impact

Model memories select exact owner excerpts, never tool/page facts. Keep routine authority separate from ordinary chat. Require a tested owner choice before automatic starts. Never replay a backlog or reopen a locked profile. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Drop passed times as a pause ends. `next` skips the day of the run before, so a day has one daily run when the clocks go back. A stored time beyond `reach` starts again from now (`mend`), also where only the next wake is worked out.

§448. Schedules due together take turns; the time cap counts only a schedule’s own run. Times that pass while paused move forward. The question before a run lists every value an outside agent changed, or the run is refused.

§433. Minute intervals run every 1 to 1,440 whole minutes from save. A late check advances to the next original boundary and starts at most once. A watched test binds the draft, background mode and automatic run’s space. The default still asks. Only a due clock can start automatically. Two modes permit work without a window for profiles without a lock. Only Reopen Epoch when due authorizes the installed app to schedule a start after Quit.

§389. Resume borrows recent web tabs from the profile’s in-memory stack and archive. Do not write an extra history file. Keep request paths, local and temporary tabs, and Back and Forward entries out of these listings. Only the active trusted page can apply a selection.

§374. Clearing history only dismisses recovery after the Resume clear succeeds. A failed Recall clear reloads the remaining page records on its next search.

§364. Keep interrupted sessions in separate, bounded rows per window and space. Search and opening use original tab indices. A replacement needs the one-use review for its unchanged pages. Use the hidden phaseF suite and passRecovery for session workflows.

§241.1 excludes bundled tour tabs from local Recall capture. Their temporary snapshots are not persisted or restored.

§234 amendment: AI disable pauses Teach recording/model activity without Discard, retaining captured steps, completed drafts and successful routine test state in their existing lifecycle. Recall is local lexical search with no model: capture, settings, commands, suggestions and page entry stay available while AI is off.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§51 defines routines/Teach and bounded execution. §52 defines memory and resume; §70 keeps recall encrypted and local. §91 owns the Schedules panel and §96 adds chat draft cards: only a live validated owner answer can mutate the routine store.

§164: every routine cap is optional; an empty (`null`) cap is no limit for that cap, a saved schedule keeps its numbers, and the app-wide spend caps still apply on top. The Schedules panel is one column laid out by its own width with the document as its only scroller; a new schedule needs a goal and a trigger (name derived from the goal, daily at the next half hour by default, caps behind a closed Limits disclosure), Enabled is the list row switch, and Run now, Edit and Delete live in each row's menu.

§153 preserves implicit Home selection when Resume replaces a whole snapshot or opens it in a new space: no active regular row selects Home. Selected-tab restoration retains its first-selected-tab fallback.

## Verification

`node memories.js`, `node resume.js`, `node test/w6-mem.js`, `node test/w6-sched.js`, `node test/w6-sched-panel.js`; suites `phaseE,w3ai,mem,sched,schedpanel`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [ics.js](../../ics.js) — Bounded iCalendar expansion. Wall-clock recurrence keeps its named zone through daylight-saving changes.
- [memories.js](../../memories.js) — Owner-authored facts only. The model selects an exact excerpt; it cannot invent or import a fact from tools.
- [pages/chat-schedules.css](../../pages/chat-schedules.css) — Styles for chat schedules.
- [pages/chat-schedules.js](../../pages/chat-schedules.js) — Structured schedule cards are main-owned; Markdown and page content can never create their actions.
- [pages/notes.css](../../pages/notes.css) — Meeting notes &#40;§169&#41;: a list on the left, one note at a readable width. The shared page tokens supply both Looks.
- [pages/notes.html](../../pages/notes.html) — Markup for Meeting notes.
- [pages/notes.js](../../pages/notes.js) — Model and transcript content always render as text, never HTML.
- [pages/preload-notes.js](../../pages/preload-notes.js) — Minimal owner notes bridge; no media, agent or generic IPC access.
- [pages/preload-recall.js](../../pages/preload-recall.js) — 70: epoch://recall only. Main checks every call&#39;s sender &#40;tabs.isInternalSender &#39;recall&#39;&#41; and refuses private windows.
- [pages/preload-resume.js](../../pages/preload-resume.js) — Exact-page bridge for listing and applying saved resume states.
- [pages/recall-page.js](../../pages/recall-page.js) — 70: epoch://recall. Results are the owner&#39;s own text from main; every string is a text node, highlights are &#60;mark&#62;.
- [pages/recall.css](../../pages/recall.css) — 70: epoch://recall. The settings page&#39;s language: calm rows, one orange highlight.
- [pages/recall.html](../../pages/recall.html) — Markup for Recall.
- [pages/resume.css](../../pages/resume.css) — Keep the selected session in view while browsing the timeline.
- [pages/resume.html](../../pages/resume.html) — Markup for Resume.
- [pages/resume.js](../../pages/resume.js) — Search interrupted windows and past sessions, select saved tabs and review replacements.
- [pages/routines-editor.js](../../pages/routines-editor.js) — The Settings and sidebar editors share trigger fields, caps and the exact-test save flow.
- [pages/routines-settings.js](../../pages/routines-settings.js) — The owner reviews the exact draft, tests it in watched ghosts, then saves that version.
- [pages/routines.css](../../pages/routines.css) — routineEditor&#123;margin-top:24px&#125;&#35;routineEditor label&#91;for&#93;,&#35;routineEditor h3&#123;display:block;margin:18px 0 8px&#125;&#35;routineEditor…
- [pages/schedule-fields.js](../../pages/schedule-fields.js) — Display and start-page editing for the existing routine shape; main owns validation.
- [pages/schedules-panel.css](../../pages/schedules-panel.css) — §164: one column laid out by its own width; the document is the only scroller. Looks override these tokens.
- [pages/schedules-panel.html](../../pages/schedules-panel.html) — Markup for Schedules.
- [pages/schedules-panel.js](../../pages/schedules-panel.js) — Owner sidebar editor on the same test/save contract as Settings.
- [pages/wave3-settings.js](../../pages/wave3-settings.js) — 70: Settings › Recall through the existing validated settings writer; Clear all asks twice.
- [recall.js](../../recall.js) — Local recall &#40;70&#41;: an encrypted, on-device full-text index of pages the owner read, searched together with their own chats and history titles.…
- [resume.js](../../resume.js) — Hourly snapshots and explicitly deferred sessions, bounded by age and total bytes.
- [routine-format.js](../../routine-format.js) — Owner-authored routines use the same bounded skill schemas as bundled and plugin skills.
- [routines.js](../../routines.js) — Profile-local, owner-edited skills and schedules. Pages and models never configure this store.
- [schedule-wake.js](../../schedule-wake.js) — An explicit, tested schedule may request a single user-session wake. The OS sees the installed app and a fixed flag only. Goals, URLs and profile…
- [schedules-chat.js](../../schedules-chat.js) — Main-chat schedule drafts. Only an exact, live owner card can mutate the routine store.
- [schedules-panel.js](../../schedules-panel.js) — Built-in owner panel routing. Definitions and execution still belong to routines.js.
- [shell/routines.js](../../shell/routines.js) — Teach and routine entry points are owner controls in the agent strip.
- [shell/schedules.js](../../shell/schedules.js) — Append the built-in pin without changing the shared shell markup.
- [shell/w6-memory-ui.js](../../shell/w6-memory-ui.js) — Shared process totals and the task page use the existing shell theme and controls.
- [shell/w6-memory.css](../../shell/w6-memory.css) — Styles for w6 memory.
- [teach-page.js](../../teach-page.js) — Semantic owner events only, in a private isolated world. No page body, clipboard text or sensitive value is read.
- [teach.js](../../teach.js) — Short-lived recordings and draft routines. Only trusted shell/settings IPC can start, stop or read them.
<!-- generated:files:end -->
