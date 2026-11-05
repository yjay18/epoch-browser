# internal-pages-docs

Owns internal-page trust, editable product Docs, local-file sessions, Reader and site restyle drafts.

## Entry points

`internal-pages.js`, `docs.js`, `docs-tools.js`, `pages/docs.js`, `local-files.js`, `reading.js`, `site-styles.js`.

## Dependencies and consumers

Consumes private storage, safe Markdown and tab managers; chat uses doc tools and embeds the same editor; main selects exact installed preloads.

## Invariants and impact

Keep product Docs separate from repository docs. Check exact installed directory and main frame. Private Docs never construct disk paths. Local web files receive no Dot IPC or remote browsing cookies. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§122 owns Docs revisions, dirty locks, optimistic saves and turn-bound @/card consent; owner wording grants no doc authority. §123 owns local-file allowlists and isolated sessions. §107 overrides §61/§104 restyle cards: draft directly, Keep persists, Undo restores; private first-use confirmation remains. §49 retains Reader/translation sensitive-page and provider gates.

## Verification

`node test/w9-docs.js`, `node test/w9-file.js`, `node test/w9-file-round2.js`, `node test/w8-restyle.js`; suites `docs,file,restyle,restyle2,phaseB`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [docs-tools.js](../../docs-tools.js) — Doc text is data. Authority comes only from the current conversation, validated picks or a turn-local card.
- [docs.js](../../docs.js) — Profile-local Markdown documents; private profiles never obtain a filesystem path.
- [internal-pages.js](../../internal-pages.js) — Main decides preload trust from the exact installed app directory, never a page-name suffix.
- [local-file-session.js](../../local-file-session.js) — Each tab&#39;s file grants live in its own profile-namespaced, memory-only session.
- [local-files.js](../../local-files.js) — Owner file inputs; renderer navigations must also prove that their source is a local file.
- [pages/docs.css](../../pages/docs.css) — Shared page tokens also let the same editor sit inside chat without an iframe or a relaxed CSP.
- [pages/docs.html](../../pages/docs.html) — Markup for Docs.
- [pages/docs.js](../../pages/docs.js) — Shared editor for the Docs page and the chat viewer&#39;s lightweight doc host.
- [pages/preload-docs.js](../../pages/preload-docs.js) — Narrow owner editor API; exact document and main-frame membership are checked again in main.
- [pages/preload-internal.js](../../pages/preload-internal.js) — Preload for two internal pages: pages/settings.html and pages/import.html. Web tabs never get a preload.
- [reading-page.js](../../reading-page.js) — Self-contained owner reading runtime, injected only into world 1009. No page-world bridge or IPC.
- [reading.js](../../reading.js) — Owner-only reading commands. Page content is data; this module exposes no agent tool.
- [shell/reading.js](../../shell/reading.js) — Reading controls belong to the owner shell; page data never becomes a command.
- [shell/site-styles.js](../../shell/site-styles.js) — Trusted bar controls. The draft never places its own Keep button inside an untrusted page.
- [site-style-compare.js](../../site-style-compare.js) — Compare belongs to a live tab manager, never to a profile or saved style.
- [site-style-format.js](../../site-style-format.js) — A deliberately small CSS grammar: no fetches, generated text or positioned overlays.
- [site-styles.js](../../site-styles.js) — Owner chat drafts only. Saved bases stay on disk until the owner clicks Keep in trusted chrome.
<!-- generated:files:end -->
