# internal-pages-docs

Owns internal-page trust, editable product Docs, local-file sessions, Reader and site restyle drafts.

## Entry points

`internal-pages.js`, `docs.js`, `docs-tools.js`, `pages/docs.js`, `docs-folders.js`, `pages/docs-workspace.js`, `pages/notes-panel.html`, `shell/notes-panel.js`, `local-files.js`, `reading.js`, `site-styles.js`.

## Dependencies and consumers

Consumes private storage, safe Markdown and tab managers; chat uses doc tools and embeds the same editor; main selects exact installed preloads.

## Invariants and impact

Keep product Docs separate from repository docs. Check exact installed directory and main frame. Private Docs never construct disk paths. Local web files receive no Dot IPC or remote browsing cookies. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§122 owns Docs revisions, dirty locks, optimistic saves and turn-bound @/card consent; owner wording grants no doc authority. §123 owns local-file allowlists and isolated sessions. §107 overrides §61/§104 restyle cards: draft directly, Keep persists, Undo restores; private first-use confirmation remains. §49 retains Reader/translation sensitive-page and provider gates.

§127 replaces §122's standalone list with **Notes**, a folder/document tree beside the shared editor. `/notes` and the app menu focus/reuse the full `dot://docs` workspace; `dot://docs/<id>` selects a document. `/meetings` opens the unchanged `dot://notes` Meeting notes page; `/meeting notes` starts capture. Switching documents flushes the outgoing editor and refuses to leave after a failed save. Search, keyboard tree navigation, drag/drop, context menus, manual/updated sorting, collapse and resize share profile-local preferences.

Folders are validated plain-text paths with bounded depth/count and no cycles or duplicate sibling names. Deletion reparents children without deleting content; bounded, memory-only Undo refuses conflicting newer placement changes. Folder metadata uses private atomic writes; private stores never construct disk paths. Multi-file changes roll back failed writes but are not crash transactions. Existing revision history, dirty locks, optimistic saves and Docs read/edit consent remain.

AI may file new docs into existing folders when Auto-sort new docs is on, or suggest a path; it cannot create folders. With auto-sort off, create/move adds neither filing nor suggestions. Only a trusted owner **Create and move** action can create suggested ancestors: exact Docs sender, recent native input, stored-suggestion matching and replay refusal are required. `doc_move` uses existing turn-bound Edit consent and revalidates dirty locks; folder inventories and suggestions are untrusted data.

§127.1's `$notes` sidebar panel reuses the workspace/editor and save guards, with Back to Notes and Open in tab controls. Quick settings → Browser → Notes pins/removes it; removal flushes all profile panels and refuses on save failure. Its retained native view stays outside tab/agent registries and admits only its exact installed main frame in its owning window. The preload exposes only the Docs bridge; profile-scoped changes synchronize tabs, chat and panels. Private Notes panels use memory-only settings/store/session, never the parent profile. [Shell](shell-ipc.md) owns overlay geometry; this area owns the panel content and Docs authority.

Docs and both Notes surfaces load the [shared Markdown styles](../../pages/chat-markdown.css). Task checkboxes stay inline before their labels, overriding generic input layout and padding while retaining the theme's checked indicator and focus styles. `node test/w6-markdown.js` checks this shared style contract.

§133 adds main-owned visual review to chat restyles: capture the original and each applied pass through `page-capture` (viewport plus one scrolled viewport for long pages), then critique against the original, current CSS and computed audit. Run at least two and at most three complete CSS passes; only a fully passing critique and audit after pass two can stop early. A broken final pass or interrupted/failed review restores the last audited good draft or original draft/base. A trusted Keep/Undo or changed document interrupts the loop without overwriting that decision. Each new sheet is inserted whole before retiring the previous key; failed insertion retains the previous sheet. Sensitive guards, private confirmation, read consent and CSS sanitisation remain mandatory.

The isolated audit samples at most 120 text elements without exporting text, selectors or field values. It reports contrast below 4.5:1, new clipping/overflow and newly invisible text; transparent ancestor backgrounds and opacity are composited. It is a sample, not a complete accessibility/layout certification. Chat shows one compact pass row and transient Before/After and Undo buttons bound to the exact live draft. Before uses the pre-loop effective style; Undo keeps the saved-base behavior. Existing Keep/Undo/Compare bar controls remain available.

§134 hardens the review sample: Chromium converts CSS Color 4 colours to sRGB, unknown colour formats fail closed, and foreground/background groups composite through each ancestor opacity. Missing originally visible sample IDs invalidate the audit. Before belongs to the draft row; a failed new baseline/capture preserves earlier controls. Hidden scrolled captures rely on `capturePage` painting rather than animation frames, and redundant same-turn applies refuse before touching a renderer.

§136 supersedes §135's hide and detached-text exemptions: baseline measurements include hide candidates, and each pass exempts matching elements only while actually hidden. Roots, body, main landmarks, focusable controls and ancestors containing them cannot be hide scopes. Detached elements keep their baseline slots only through judged replacements with matching tag/role and similar direct text; DOM position breaks ties. Replacements take priority over new content within the 120-element sample and 2,400-text-node scan. Missing or ambiguous replacements, lost baseline coverage or zero non-exempt text samples make a pass inconclusive and unsuccessful. Newly matching hidden elements receive the same exemption as initial matches; revealed elements are judged normally.

Undo, Off, Remove and Before explicitly queue current-sheet removal before renderer calls, even when restoring an enabled base. Ordinary replacements remain atomic. The host action revision is pinned before initial preflight and checked through safety guards, private consent and reading; owner Keep/Undo/preview interrupts later draft writes. Unchanged review passes retain their draft id. The bar exposes its bound URL in `siteStyleDraft.dataset.url` for deterministic single-click interaction checks.

## Verification

`node test/w9-docs.js`, `node test/w9-file.js`, `node test/w9-file-round2.js`, `node test/w8-restyle.js`, `node test/w11-restyle.js`, `node test/w10-notes.js`, `node test/w10-notes-panel.js`; suites `docs,notes,notespanel,file,restyle,restyle2,phaseB`. The Notes Node runner includes workspace, preload and round-two regressions. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [docs-folders.js](../../docs-folders.js) — Folder structure and workspace preferences share one profile-private atomic record.
- [docs-tools.js](../../docs-tools.js) — Doc text is data. Authority comes only from the current conversation, validated picks or a turn-local card.
- [docs.js](../../docs.js) — Profile-local Markdown documents; private profiles never obtain a filesystem path.
- [internal-pages.js](../../internal-pages.js) — Main decides preload trust from the exact installed app directory, never a page-name suffix.
- [local-file-session.js](../../local-file-session.js) — Each tab&#39;s file grants live in its own profile-namespaced, memory-only session.
- [local-files.js](../../local-files.js) — Owner file inputs; renderer navigations must also prove that their source is a local file.
- [pages/docs-workspace.js](../../pages/docs-workspace.js) — The Notes tab and native panel share a workspace; chat keeps the compact editor.
- [pages/docs.css](../../pages/docs.css) — Shared page tokens also let the same editor sit inside chat without an iframe or a relaxed CSP.
- [pages/docs.html](../../pages/docs.html) — Markup for Docs.
- [pages/docs.js](../../pages/docs.js) — Shared editor for the Docs page and the chat viewer&#39;s lightweight doc host.
- [pages/notes-panel.css](../../pages/notes-panel.css) — The native panel reuses the workspace and editor, with a tree-to-document back stack.
- [pages/notes-panel.html](../../pages/notes-panel.html) — No leading header comment &#40;html&#41;.
- [pages/preload-docs.js](../../pages/preload-docs.js) — Narrow owner editor API; exact document and main-frame membership are checked again in main.
- [pages/preload-internal.js](../../pages/preload-internal.js) — Preload for two internal pages: pages/settings.html and pages/import.html. Web tabs never get a preload.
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
