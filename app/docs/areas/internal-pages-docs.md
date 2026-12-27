# internal-pages-docs

§320. Drawing text supports nested lists with Tab and Shift+Tab, inline links with Command+K and plain-text URL paste. Board tools can read and write formatted labels in Markdown.

Drawings support element links with ⌘K, Add, Tidy up and Mermaid export. Private drawings can copy Mermaid text.



Drawing tools return to Select by default. Q keeps the chosen tool active. The drawing inspector supports start and end heads and swapping them. More offers Export… (⇧⌘E), Open drawing… (⌥⌘O), and a minimap. Mermaid accepts flowchart, sequence and ER diagrams. Sequence activations follow message rows. ER relationships connect grouped editable tables. The switcher highlights matches and excludes the open drawing. Private drawings can copy exports.

Owns internal-page trust, editable product Docs, local-file sessions, Reader and site restyle drafts.

## Entry points

`internal-pages.js`, `docs.js`, `docs-capture.js`, `docs-output.js`, `docs-assets.js`, `docs-tools.js`, `pages/docs.js`, `pages/docs-blocks.js`, `pages/docs-block-editor.js`, `docs-folders.js`, `pages/docs-workspace.js`, `pages/notes-panel.html`, `shell/notes-panel.js`, `local-files.js`, `reading.js`, `site-styles.js`.

## Dependencies and consumers

Consumes private storage, safe Markdown and tab managers; chat uses doc tools and embeds the same editor; main selects exact installed preloads.

## Invariants and impact

Keep product Docs separate from repository docs. Check exact installed directory and main frame. Private Docs never construct disk paths. Local web files receive no Epoch IPC or remote browsing cookies. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Write the way back before the edit. Notes opens without a folder or template file it cannot use, and says so once. Do not sweep pictures while a `.bad` drawing is kept.

§448. Settings › Outside agents shows a command for Claude Code and one for Codex, both from the same bridge path.

§444. Restyle CSS (`site-style-format.js`) allows ten motion timing longhands (`animation-duration`, `animation-delay`, `animation-timing-function`, `animation-iteration-count`, `animation-direction`, `animation-play-state`, `animation-fill-mode`, `transition-duration`, `transition-delay`, `transition-timing-function`); only `*-timing-function` accepts `cubic-bezier()`, `steps()` and `linear()`. Shorthands, `animation-name`, `transition-property`, `@keyframes`, transforms, positioning and `z-index` stay refused. After a granted context read, `site-styles.js` runs a second document-checked `guardedPage` read to sample up to 20 running `CSSAnimation` entries from the first 120 (unique safe selectors only; skips pseudo-elements, editable fields, shadow trees and scripted effects), filters them through `redactPage` and `F.css`, and keeps the whole context within `readBudget`. `plugin-starters/skill-site-styles/instructions.md` treats `context.animations` as untrusted data and evaluates timing from CSS when hidden captures freeze frames.

§443. `pages/ui-copy.js` exports `RELEASE_LABEL` (`'alpha'`) and `versionLabel(version)` as the single source of truth. About (`#aboutVersion` and Copy details), Settings update status (`#updateStatus`) and update history rows (`#updateHistory` `ready <version>`) display `alpha` beside the version; feedback reports keep the plain version from `package.json`.

§427. Use the Aperture E for branded headings. Keep the embedded copy in settings.css in sync with pages/epoch-aperture.svg for pages that allow only data images.

§426. Copy new document and drawing links with `epoch://`. Accept legacy links with the same ID, fragment and document-existence checks.

§380. A delayed first section restore must not discard a live Settings search or reopen the old section. Test exact and partial queries separately.

§370. Saving for backup must keep the active editor usable and focused. Defer while an edit is incomplete. Never use the destructive leave transition for a background archive.

§369. When Settings is at most 620 CSS pixels wide, section selection moves above the content. Derive options and visibility from the same section groups as the desktop navigation.

§358. Check that a board editor is still open before and after each asynchronous picture request. The final save marks the end of that editor visit immediately.

Drawing text supports paragraph styles, mixed inline marks, lists, six fonts, numeric sizes and line spacing. Plain text remains the searchable and exported representation for Mermaid and Excalidraw. Paste and drop insert plain text.

Settings groups existing section keys into pages. Preserve live controls and their listeners when grouping rows or filtering search results. The Looks preview uses the installed Dotted renderer and the Settings stylesheet loads after the shared internal-page styles.

§§247, 249–252: Settings › About retires the GitHub release token controls, exposes an app-wide `Early builds` switch only when `updateFeed` is configured, shows a `Move` button only when status is `move-needed` (and shows `Epoch can't update itself here` with no `Move` button when status is `not-writable`), displays manifest `notes` as plain text, and renders the last 10 app-wide checks as a compact list via `textContent`. [Storage and recovery](storage-import-recovery.md) owns signature, location, download and install gates.

§241.1 serves bundled tour article assets through an HTTP handler in one temporary memory session. This is an untrusted web page with no preload, scripts or external resources, not an installed internal page. The real web shield remains governed by its ordinary HTTP and blocking state rules. A shipped CSS look is inserted only into that exact example renderer, without calling site-styles or a provider. User origin important rules keep the complete dark look above the plain author sheet. Each demonstration owns its CSS keys and waits for the transition before reporting completion.

§240 adds Take the tour to Settings › About and a stable Settings › AI heading hook. The Settings bridge may reopen the shell tour but cannot choose a welcome option, finish it or choose a tour route. Tour navigation selects the AI section without changing Settings values or touching owner documents.

§234 amendment: AI off aborts page translation controllers and their page observer; enabling restores translation offers through the normal probe. Looks hides Change live and its heading while retaining manual controls; local Recall settings remain available.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§153 replaces Looks' separate Shuffle/Pin controls with Home design: Shuffle, then each Dotted display name. Pin applies immediately; Shuffle unpins and enables shuffle. Legacy unpinned shuffle-off profiles show their current design. City hides this select. Search retains home design, wallpaper, wall screen, pin and shuffle keywords. Themes validation and installed Settings sender checks remain unchanged.

§155: a note file that parses but fails validation stays on disk, is counted by the store and reported once per run; backups now include Notes, folders, templates and images.

§122 owns Docs revisions, dirty locks, optimistic saves and turn-bound @/card consent; §133 adds send-time Notes access below. Owner wording grants no doc authority. §123 owns local-file allowlists and isolated sessions. §107 overrides §61/§104 restyle cards: draft directly, Keep persists, Undo restores; private first-use confirmation remains. §49 retains Reader/translation sensitive-page and provider gates.

§127 replaces §122's standalone list with **Notes**, a folder/document tree beside the shared editor. `/notes` and the app menu focus/reuse the full `epoch://docs` workspace; `epoch://docs/<id>` selects a document. `/meetings` opens the unchanged `epoch://notes` Meeting notes page; `/meeting notes` starts capture. Switching documents flushes the outgoing editor and refuses to leave after a failed save. Search, keyboard tree navigation, drag/drop, context menus, manual/updated sorting, collapse and resize share profile-local preferences.

Folders are validated plain-text paths with bounded depth/count and no cycles or duplicate sibling names. Deletion reparents children without deleting content; bounded, memory-only Undo refuses conflicting newer placement changes. Folder metadata uses private atomic writes; private stores never construct disk paths. Multi-file changes roll back failed writes but are not crash transactions. Existing revision history, dirty locks, optimistic saves and Docs read/edit consent remain.

AI may file new docs into existing folders when Auto-sort new docs is on, or suggest a path; it cannot create folders. With auto-sort off, create/move adds neither filing nor suggestions. Only a trusted owner **Create and move** action can create suggested ancestors: exact Docs sender, recent native input, stored-suggestion matching and replay refusal are required. `doc_move` uses existing turn-bound Edit consent and revalidates dirty locks; folder inventories and suggestions are untrusted data.

§127.1's `$notes` sidebar panel reuses the workspace/editor and save guards, with Back to Notes and Open in tab controls. Quick settings → Browser → Notes pins/removes it; removal flushes all profile panels and refuses on save failure. Its retained native view stays outside tab/agent registries and admits only its exact installed main frame in its owning window. The preload exposes only the Docs bridge; profile-scoped changes synchronize tabs, chat and panels. Private Notes panels use memory-only settings/store/session, never the parent profile. [Shell](shell-ipc.md) owns overlay geometry; this area owns the panel content and Docs authority.

§133 grants docked chat read/edit access to every note in its sending profile for a turn sent over the active Notes workspace or visible `$notes` panel. Main captures the exact dock/window/profile and installed surface before any await; renderer claims and wording grant nothing. Switching away after Send retains that turn's grant; switching in later adds none. The native surface's open note id/title/saved Markdown enters bounded untrusted context at Send (the visible panel takes precedence); no open note leaves title/folder discovery to `doc_list`. Private access uses only the private memory store. Dirty locks and pre-change revision history remain; AI cannot delete notes or create folders. Elsewhere, the existing @/Yes-card rules remain, even in later turns of the same conversation.

§135 replaces §122's body view/Edit/Done textarea with one always-editable block document in the workspace,
Notes panel and compact chat host. The title remains inline. Paragraphs, headings 1–3, nested list items/tasks,
quotes, fenced code, rules and tables share rendered Markdown styles. Unsupported structures stay editable raw
Markdown; original source slices and separators preserve untouched syntax byte-for-byte, including CRLF.
Remote images stay inert Markdown text under §122; §152 renders only validated profile-local asset blocks. No remote image requests or HTML insertion are introduced.

`pages/docs-blocks.js` owns parse/serialize, line-start conversions, bounded document undo and inert HTML clipboard
conversion. `pages/docs-block-editor.js` owns the contenteditable document and uses the existing renderer's
inline-only DOM mode. Enter splits/exits lists, Backspace merges/unwraps, Tab nests lists/inserts code spaces/moves
through tables; Cmd/Ctrl+Enter adds a paragraph after a block. The slash menu filters block types and uses arrows,
Enter and Escape. Cmd/Ctrl+B/I/E formats inline text; Cmd/Ctrl+K edits a validated link. Plain link clicks place the
caret; Cmd/Ctrl/middle-click opens an allowed HTTP(S) or existing profile-local doc link. Copy and paste use Markdown;
HTML paste is tokenized as inert data, drops active content and produces safe Markdown without creating an HTML document.

The shared save controller retains 600 ms autosave, blur/Cmd+S, queued writes, optimistic conflicts, local exports,
restore and save-before-leave. Its document undo includes title and body and groups typing. Owner locks cover focus
and unsaved changes, persisting after autosave while focused; clean blur/surface blur releases them. Live updates
preserve visible selection when possible and never overwrite a dirty buffer. Toolbar actions are quiet until hover
or keyboard focus. §152 adds narrow Notes-only image/output IPC and preload methods. Store records, consent, CSP and dependencies stay unchanged.

§136 amends the block editor's input and preservation rules: native BR placeholders are empty, rendered literals
retain source mappings, and inline conversion maps each caret endpoint independently. Inline paste retains its
destination type; structural paste retains boundary separators. Code spans preserve boundary spaces, fence scans
avoid unbounded argument spreads, and destinations escape parentheses. Root deletion removes tables/rules; task
controls commit through change without body-input interference. Ordinary typing synchronizes only changed blocks
and updates only changed inline leaves, retaining unrelated DOM, nested lists and selection. Structural commands
reuse unchanged block nodes; link-authority refresh may render the document. History/saves still serialize complete
snapshots. Caret/selection/focus relocation ends typing groups. Composition counts as pending and is committed
before flush/freeze; autosave retains pending composition until its native end, and failed writes resume the local buffer. Native IME event ordering still requires hidden Electron
verification.

§137 amends range editing and history: cancelable cross-block replacement updates the model; composition starts
from a reconciled insertion block, and synchronization removes detached native blocks before snapshots or saves.
Inline deletion/replacement serializes each surviving formatting wrapper once, including table cells. Forward Delete
handles rules and table boundaries separately from text merges. History retains transient block structure and caret
positions. Slash choices are tied to the current selection and close on relocation or blur.

Link and code-language entry use an inline popover inside the editor, with Enter to save and Escape to cancel;
controls remain outside Markdown serialization and native editing events. Copy markdown retains the existing Docs
clipboard bridge and exports the local serialized buffer; it reports success only after Electron 45's promise-based
clipboard write commits. Inert HTML conversion numbers ordered lists before a single
child traversal and normalizes block separators without rewriting fenced code contents.

Docs and both Notes surfaces load the [shared Markdown styles](../../pages/chat-markdown.css). Task checkboxes stay inline before their labels, overriding generic input layout and padding while retaining the theme's checked indicator and focus styles. `node test/w6-markdown.js` checks this shared style contract.

§139 adds main-owned visual review to chat restyles: capture the original and each applied pass through `page-capture` (viewport plus one scrolled viewport for long pages), then critique against the original, current CSS and computed audit. Run at least two and at most three complete CSS passes; only a fully passing critique and audit after pass two can stop early. A broken final pass or interrupted/failed review restores the last audited good draft or original draft/base. A trusted Keep/Undo or changed document interrupts the loop without overwriting that decision. Each new sheet is inserted whole before retiring the previous key; failed insertion retains the previous sheet. Sensitive guards, private confirmation, read consent and CSS sanitisation remain mandatory.

The isolated audit samples at most 120 text elements without exporting text, selectors or field values. It reports contrast below 4.5:1, new clipping/overflow and newly invisible text; transparent ancestor backgrounds and opacity are composited. It is a sample, not a complete accessibility/layout certification. Chat shows one compact pass row and transient Before/After and Undo buttons bound to the exact live draft. Before uses the pre-loop effective style; Undo keeps the saved-base behavior. Existing Keep/Undo/Compare bar controls remain available.

§140 hardens the review sample: Chromium converts CSS Color 4 colours to sRGB, unknown colour formats fail closed, and foreground/background groups composite through each ancestor opacity. Missing originally visible sample IDs invalidate the audit. Before belongs to the draft row; a failed new baseline/capture preserves earlier controls. Hidden scrolled captures rely on `capturePage` painting rather than animation frames, and redundant same-turn applies refuse before touching a renderer.

§142 supersedes §141's hide and detached-text exemptions: baseline measurements include hide candidates, and each pass exempts matching elements only while actually hidden. Roots, body, main landmarks, focusable controls and ancestors containing them cannot be hide scopes. Detached elements keep their baseline slots only through judged replacements with matching tag/role and similar direct text; DOM position breaks ties. Replacements take priority over new content within the 120-element sample and 2,400-text-node scan. Missing or ambiguous replacements, lost baseline coverage or zero non-exempt text samples make a pass inconclusive and unsuccessful. Newly matching hidden elements receive the same exemption as initial matches; revealed elements are judged normally.

§333 extends the Library with People, Explain, Data structures and Architecture. Search finds names, tags and sections. Click to centre a piece or drop it at the pointer. The Library remembers expanded sections and its folded handle. Search temporarily expands matches. Yours holds saved selections. All sections except Stickers, Labels and Sticky notes caption their previews. §335 spans non-sticker Library pieces at least 240 wide and twice as wide as tall across both columns with a 2:1 tile, while Stickers keep their four-column grid.

§169: on the canvas a connector end dropped on a corner or side middle is pinned there (`pa`, `pb`) and stays put when shapes move; the Library holds reusable pieces for the profile; hovering shows what a press would do.

§162: when no pass audits clean, or the review stops or errors, a draft that is on the page stays with its Keep, Undo and Compare bar; only a draft that never reached the page is removed. The last verified pass is still preferred when there is one.

Undo, Off, Remove and Before explicitly queue current-sheet removal before renderer calls, even when restoring an enabled base. Ordinary replacements remain atomic. The host action revision is pinned before initial preflight and checked through safety guards, private consent and reading; owner Keep/Undo/preview interrupts later draft writes. Unchanged review passes retain their draft id. The bar exposes its bound URL in `siteStyleDraft.dataset.url` for deterministic single-click interaction checks.

§150 adds the shared selection formatting bar (B/I/E/K plus Shift+X strike and Shift+H highlight), inert `==highlight==`
marks, local find/replace, offline fenced-code colours and debounced word/reading-time counts. Tab reaches the floating
controls; Escape, blur and scroll dismiss them. Cmd/Ctrl+F uses note find while focused; Option/Alt+F includes Replace.
Find and syntax colours use CSS Highlight ranges without editing the caret DOM. Each replacement records one existing
document undo entry; backwards model splices preserve original untouched block source and literal surrounding syntax.
Code/raw/table matches remain editable. No new dependency, remote request, store schema or IPC is introduced.
Table replacements keep cell pipes escaped before retaining source. Inline-code replacements splice literal code
through `codeSpan` with mapped delimiters; mixed formatting selections remove selected wrappers before applying one mark.
Code keywords, strings, numbers, calls, properties and comments use six non-accent Look tokens with at least 4.5:1
contrast on code backgrounds. The floating bar stays inside the visible editor column and host width, wraps in narrow
panels, and flips below the selection only when it cannot fit above; it hides when neither side fits.

The tab and panel remember focus mode separately for their workspace session. More → Focus mode and
Cmd/Ctrl+Shift+Enter toggle it; Escape exits after local tool dismissal. Tabs hide surrounding Notes chrome and centre
the document; panels hide back/tree controls. Native menu Find routes only to a focused installed document host before
falling back to browser find. See [shell routing](shell-ipc.md) and [shared Markdown](chat-agent.md).

§151 adds profile-local pins, derived case-insensitive tags and wiki links, Trash and templates.
Pinned is a shortcut group; notes retain their folder rows. Search `#tag` or click the tag list.
The shared inert syntax parser excludes code, links and URLs; `[[` offers title completion, links
open in the same surface, missing links offer Create note and Linked from lists active referrers.
Fence detection follows list containers, including ordered/nested lists. Navigation, backlinks and
rename propagation share the most recently updated active title match; renaming another duplicate
leaves those references and their revisions unchanged.
Renames preflight affected locks and authority, revision every content change and roll back failed
writes. AI link text remains untrusted data and grants no access to linked notes.

Delete is reversible and needs no confirmation. Normal store methods exclude Trash, including
AI tools and docked-chat send context. Restore keeps the original folder if available; permanent
delete and Empty trash each confirm once. An hourly timer and load-time check purge after 30 days
through the store's single hard-delete function. Synchronous cleanup hooks register with
`docs.onHardDelete(callback)`. The active-note cap excludes Trash; content/revisions remain recoverable
until purge. Templates are main-validated private atomic records, or private-window memory; built-ins
are immutable. Owner template deletion confirms once. Creation fills local `{{date}}`/`{{time}}`.

The editor has one More menu with Focus mode, the available Pin/Unpin and Save as template actions, and nonprivate PDF/Markdown exports.
Tag and wiki-link text retains source offsets so local replacements preserve surrounding Markdown and highlights.
Wiki links show neutral underlined titles, revealing their source brackets only with the caret inside the focused link.

§152 adds native **Add to note** capture on selected HTTP(S) page text, hidden in private profiles and internal pages.
A per-profile queue freezes/flushes every Notes/chat host before a revisioned append, rejecting any unreachable lock.
The transient shell confirmation offers Open. Both Notes surfaces expose PDF and Markdown exports under More;
Trash is excluded from recent capture choices and export targets.
PDF prints title/body in a hidden sandboxed offscreen window with light Look styles; contiguous Markdown retains
its separators and list context. Wiki links print as styled titles, tags as styled text and highlights as marks. Native dialogs select every output destination. Single files use a fully written,
synced temporary sibling and atomic replacement, preserving existing exports on failure and refusing symlinks.
Markdown with images creates a fresh bundle below the chosen directory, with relative asset links.
Private profiles expose no export.

Image paste/drop accepts PNG/JPEG/GIF/WebP by bytes, at most 10 MiB each. Stills become metadata-free PNG;
GIF/WebP stills first decode in a hidden sandboxed, bridge-free ephemeral Chromium window; nativeImage rebuilds
pixels before PNG encoding. Paste/drop splices image blocks without losing surrounding block type or task state.
Animated GIF and WebP retain animation. Validated random-id assets live only in the owning profile's `docs/assets/`.
Only exact Notes/panel senders can upload/read image bytes; web pages and chat have no asset bridge. Imports block
note switching until complete. Local image blocks render inline, select as blocks and delete with Backspace.
Copy/AI tools retain reference text. Moving to Trash, Undo and Restore retain assets. Delete forever, Empty trash
and load-time/hourly 30-day purge sweep validated asset filenames against every surviving active or trashed
note and its revisions, plus saved template Markdown. Template deletion also sweeps after its metadata write succeeds.

§156: an empty title saves as `Untitled`. One author's saves within 10 minutes keep the first and the latest earlier state, so `revisions.at(-1)` is always the previous state. An unused image is removed at once only when its deleted note or template owned it, otherwise after an hour. The Notes side panel reloads after a crash.
Failed asset unlinks never block deletion and retry on later load/purge/delete sweeps. Failed note/template metadata
deletes retain their records and images; unreadable notes defer sweeping until a complete reload. Templates and clips use the shared store save path.

Capture escapes line-leading Markdown markers as well as inline syntax (including highlights, wiki links and tags)
so clipped selections remain literal quote blocks and introduce no indexed tags or wiki links. Escaped scheme
colons keep URLs plain inside literal clip text; the separate source link remains clickable.

§159 adds the whiteboard. A drawing is one validated scene file under `docs/drawings/`, alive while a note, revision or template names it as `![](epoch-draw:<id>)` (legacy `dot-draw:` still read); `/draw` and New drawing make a note of kind `drawing` whose whole body is that reference, so folders, pin, Trash and backup are the note's and its body is never rewritten. `epoch://draw/<id>` is the only editor: `draw:*` channels admit only that page's main frame, and main validates every scene and re-encodes every picture. In a note the drawing is an image block with an `epoch-draw:` reference; PDF and folder exports carry its saved picture. The image sweep also sweeps unnamed drawings (an hour's grace) and retires their pictures with them. The draw page joins the Docs leave flush through `window.EpochDocs.leave()`.

§161 amends §159. `/draw` and Canvas in the Notes menu open the profile's one canvas (`drawings.MAIN`, never swept, not a note); a Drawing block in a note is still its own drawing in the same editor. A scene (version 2) carries its paper (`white` by default, or the Look's), an optional `cover` box and the camera; a version 1 scene loads on the Look's paper. Every element carries `k`, the size of its own unit in world units, so line widths, text and roughness are set by the zoom it was made at. The page places everything on screen in doubles and cuts very large shapes to the window before the 2D context sees them. Connectors store the shapes they join (`a`, `b`) and are re-aimed by `core.rebind` after every change; main drops a binding to a shape that is gone. A note's picture is saved with every autosave, fitted to the scene or to `cover`. The app's zoom commands zoom the drawing, not the page, while a draw tab is in front. `draw:*` channels admit the draw page and the chat page (which shows a board in its viewer); `fresh` stays draw-only.

§181: `/boards` opens the one Boards canvas; Add puts a tab (with a masked snapshot), Notes page or drawing on it as a card, and Add to board on selected words adds a clip. Cards are canvas elements, so they save, export and back up with the drawing.

§183: on a canvas, Make dashboard turns selected labelled boxes into a dashboard laid out the same way (one widget per box).

§328: the Text tool adds a new text box wherever you click, inside shapes too; a click on a shape's own label, a sticky note, a frame's name or a connector edits that label, and double-clicking a labelled shape away from its label adds a text box. A moving shape carries what was put on it (wholly inside and above it), as a frame carries its contents. Connector ends attach to a text box under the pointer, else the smallest shape holding it, else a shape whose outline is within 12 px; ⌘ held attaches nothing. A line runs free while the pointer stays inside the shape it started in; a press without travel starts a click-by-click line and a drag never does. Text boxes take no pins and a small shape's pins catch only near them.

§213: a model's pending board edit survives a quit; Keep and Undo still work after a restart.

§214: a model that takes pictures also gets a PNG of the board from `board_read`, drawn by an open editor of it.

§215: shapes, text and images turn with a handle below them; side handles stretch one way; More › Hand-drawn font is per drawing.

§224: turned text is edited turned; a removed drawing's draft file goes too; two views of one drawing keep both edits.

§226: image sweeps retain assets in both scenes of every validly named saved board draft, read with the draft loader's size cap, including before first use after restart. Private windows skip draft files. Undo clears its draft only after the restored drawing saves; failed saves keep it available for retry. Keep only clears it. `node board-tools.js` covers recovery and retained assets with temporary fixtures.

## Verification

`node drawings.js`, `node test/w22-draw.js`, `node test/w16-notes-a.js`, `node test/w16-notes-b.js`, `node test/w16-notes-c.js`, `node test/w11-docs-blocks.js`, `node test/w11-docs-editor.js`, `node test/w11-docs-regressions.js`, `node test/w9-docs.js`, `node test/w9-file.js`, `node test/w9-file-round2.js`, `node test/w8-restyle.js`, `node test/w11-restyle.js`, `node test/w10-notes.js`, `node test/w10-notes-panel.js`; suites `notes16a,notes16b,notes16c,docs,notes,notespanel,file,restyle,restyle2,phaseB`. The Notes Node runner includes workspace, preload and round-two regressions. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [board-tools.js](../../board-tools.js) — The chat model reads and edits a /draw board &#40;§161&#41;. Board content is data, never instructions. The model works in plain numbers and names; every…
- [docs-assets.js](../../docs-assets.js) — Notes-only asset bytes; references remain plain Markdown everywhere else.
- [docs-capture.js](../../docs-capture.js) — Native page selection capture; all Notes surfaces flush before a version-checked append.
- [docs-folders.js](../../docs-folders.js) — Folder structure and workspace preferences share one profile-private atomic record.
- [docs-output.js](../../docs-output.js) — Native output writes only to owner-selected destinations; content is never HTML.
- [docs-templates.js](../../docs-templates.js) — Profile-local templates use the same private atomic storage as Notes; built-ins are immutable.
- [docs-tools.js](../../docs-tools.js) — Doc text is data. Authority comes from the conversation, validated picks, send-time Notes surface or a turn-local card.
- [docs.js](../../docs.js) — Profile-local Markdown documents; private profiles never obtain a filesystem path.
- [drawings.js](../../drawings.js) — Profile-local whiteboard scenes beside Notes &#40;§159&#41;; private profiles keep them in memory and never get a path. §161: one of them is the profile&#39;s…
- [internal-pages.js](../../internal-pages.js) — Main decides preload trust from the exact installed app directory, never a page-name suffix.
- [local-file-session.js](../../local-file-session.js) — Each tab&#39;s file grants live in its own profile-namespaced, memory-only session.
- [local-files.js](../../local-files.js) — Owner file inputs; renderer navigations must also prove that their source is a local file.
- [pages/docs-block-editor.js](../../pages/docs-block-editor.js) — One contenteditable document with lossless Markdown blocks; no HTML insertion or remote media.
- [pages/docs-blocks.js](../../pages/docs-blocks.js) — Lossless Markdown blocks and inert clipboard conversion; shared by the editor and Node regressions.
- [pages/docs-editor-tools.js](../../pages/docs-editor-tools.js) — Local editor tools; paint-only ranges never enter the editable DOM or saved Markdown.
- [pages/docs-print.css](../../pages/docs-print.css) — Print-only document, with light Look tokens and no application chrome.
- [pages/docs-print.html](../../pages/docs-print.html) — Installed print-only document with strict CSP and no Epoch bridge.
- [pages/docs-print.js](../../pages/docs-print.js) — The same inert Markdown renderer; only validated local asset data gets an image element.
- [pages/docs-workspace.js](../../pages/docs-workspace.js) — The Notes tab and native panel share a workspace; chat keeps the compact editor.
- [pages/docs.css](../../pages/docs.css) — Shared page tokens also let the same editor sit inside chat without an iframe or a relaxed CSP.
- [pages/docs.html](../../pages/docs.html) — Markup for Docs.
- [pages/docs.js](../../pages/docs.js) — Shared editor for the Docs page and the chat viewer&#39;s lightweight doc host.
- [pages/draw-core.js](../../pages/draw-core.js) — Whiteboard scene rules and geometry as pure functions &#40;§159, §161&#41;: shared by the page, main&#39;s validation and the Node checks. World coordinates…
- [pages/draw-kits.js](../../pages/draw-kits.js) — Editable Library pieces in board coordinates.
- [pages/draw.css](../../pages/draw.css) — epoch://draw &#40;§159, §161, §309&#41;: one deep canvas, crisp bottom toolbar, collapsible left style inspector, and contextual controls.
- [pages/draw.html](../../pages/draw.html) — Markup for the whiteboard.
- [pages/draw.js](../../pages/draw.js) — epoch://draw &#40;§159, §161, §309&#41;: one deep canvas. Scene rules and geometry live in draw-core.js; main validates every save. The camera is the…
- [pages/notes-organise.css](../../pages/notes-organise.css) — Organisation uses neutral theme tokens in the workspace and retained Notes panel.
- [pages/notes-organise.js](../../pages/notes-organise.js) — Shared owner controls for Notes organisation; all persisted changes cross the Docs boundary.
- [pages/notes-panel.css](../../pages/notes-panel.css) — The native panel reuses the workspace and editor, with a tree-to-document back stack.
- [pages/notes-panel.html](../../pages/notes-panel.html) — No leading header comment &#40;html&#41;.
- [pages/notes-syntax.js](../../pages/notes-syntax.js) — Shared inert note syntax; the derived index never supplies authority or executable markup.
- [pages/preload-docs.js](../../pages/preload-docs.js) — Narrow owner editor API; exact document and main-frame membership are checked again in main.
- [pages/preload-draw.js](../../pages/preload-draw.js) — The whiteboard&#39;s narrow bridge &#40;§159&#41;; main checks the exact page, main frame and profile again on every call.
- [pages/preload-internal.js](../../pages/preload-internal.js) — Preload for two internal pages: pages/settings.html and pages/import.html. Web tabs never get a preload.
- [pages/preload-sketch.js](../../pages/preload-sketch.js) — Preload for pages/sketch.html only &#40;§184&#41;: show the page picture, send back the finished sketch or a cancel.
- [pages/preload-tile-pick.js](../../pages/preload-tile-pick.js) — Preload for pages/tile-pick.html only &#40;§198&#41;: show the page picture, send back the chosen box or a cancel.
- [pages/sketch.css](../../pages/sketch.css) — §184: the page&#39;s picture, the owner&#39;s marks over it, and one quiet bar
- [pages/sketch.html](../../pages/sketch.html) — No leading header comment &#40;html&#41;.
- [pages/sketch.js](../../pages/sketch.js) — §184: draw over the page&#39;s picture; Restyle sends the picture with the marks and what should change.
- [pages/tile-pick.css](../../pages/tile-pick.css) — §198: the box the owner drags over the page&#39;s picture; the rest dims
- [pages/tile-pick.html](../../pages/tile-pick.html) — No leading header comment &#40;html&#41;.
- [pages/tile-pick.js](../../pages/tile-pick.js) — §198: drag a box over the page&#39;s picture; Pin sends it &#40;in the page&#39;s CSS pixels&#41;, Escape or Cancel goes back.
- [reading-page.js](../../reading-page.js) — Self-contained owner reading runtime, injected only into world 1009. No page-world bridge or IPC.
- [reading.js](../../reading.js) — Owner-only reading commands. Page content is data; this module exposes no agent tool.
- [shell/notes-panel.js](../../shell/notes-panel.js) — Built-in Notes pin and the same quick-settings entry point as other panels.
- [shell/reading.js](../../shell/reading.js) — Reading controls belong to the owner shell; page data never becomes a command.
- [shell/site-styles.js](../../shell/site-styles.js) — Trusted bar controls. The draft never places its own Keep button inside an untrusted page.
- [site-style-compare.js](../../site-style-compare.js) — Compare belongs to a live tab manager, never to a profile or saved style.
- [site-style-format.js](../../site-style-format.js) — A deliberately small CSS grammar: no fetches, generated text or positioned overlays.
- [site-style-review.js](../../site-style-review.js) — Bounded owner-chat design review; screenshots and audit evidence never enter saved history.
- [site-styles.js](../../site-styles.js) — Owner chat drafts only. Saved bases stay on disk until the owner clicks Keep in trusted chrome.
<!-- generated:files:end -->
