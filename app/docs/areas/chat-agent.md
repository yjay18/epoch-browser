# chat-agent

§320. Board reads expose formatted drawing text as Markdown. Send either markdown or text per edited element.

Drawing actions open the adjacent chat. Clean up sketch and Expand use the existing board edit draft workflow.


Owns model turns, tool authority, context budgets, consent rendering and chat persistence.

## Entry points

`agent.js`, `chat-store.js`, `page-context.js`, `context-compact.js`, `chat-consent.js`, `pages/chat.js`.

## Dependencies and consumers

Consumes providers, spend, skills, page adapters and profile stores; supplies dock/full-chat renderers, document tools and ghost-viewer turns.

## Invariants and impact

Treat page/tool/doc text as untrusted data. Keep secrets and field values outside model context. Bind tool authority to the live turn and attested target; Stop revokes waits. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. A reply is finished only when the provider says why it stopped. Any other end is `the stream broke off`: keep the text and run none of its tools, nor those of a reply cut off by its length, a filter or the chat’s own limit. Never pick a server on this computer for the owner. `/model` uses the lists Chat shows and switches nothing before a model is picked.

§448. Every tool call in a saved context needs a result: pass the wire through `answerCalls` before leaving and before continuing a chat. A prompt that can repeat names `gone`, its answer with no window. `/do` holds the profile’s agent slot, so it never offers saved schedules. A new chat’s draft is kept under `new` while another chat is open; New chat on a new chat clears it.

§445. Build an agent task's system text once. Claude refuses its own earlier thinking when the system text, tools or messages before it change, so never edit them mid-task. Chat allows 16,000 output tokens, thinking included. Send no automatic effort to Haiku 4.5 or Sonnet 4.5.

§441. Voice `click` and `type` build a fresh `agent.browserTools` session per call on the front tab, sharing the voice session's `tabState` and abort signal with the owner's latest transcript as `goal` and `ownerMessage`. Agent confirmations pause on the voice Yes card (supporting chained gates) and never accept a spoken "yes"; password and payment fields stay refused.

§440. Realtime and Live take the selected voice and style at startup. Keep Standard on the ordinary
chat path. Style affects tone and pacing only. Main retains all tool and confirmation checks.

§439. Live voice uses the Realtime transcript store and main tool checks. Keep owner confirmations on screen. Gemini duplex bounds tool waits and excludes ask_agent. Stop invalidates pending taps before final usage drains.

§438. Main handles Gemini tool calls with the same argument limits, taint checks and owner taps as OpenAI. A cancellation invalidates the pending tap. Only the bound session can update redacted voice history. Keep the typed chat model independent of the assistant voice model.

§435. The model menu lists Favourites first: starred models of every keyed provider. A row's star (or F) stars or unstars it; the custom endpoint has none.

§433. Chat may propose whole-minute intervals. Chat cannot enable automatic starts. All timed runs, including those without a browser window, keep the unattended and sensitive-action guards.

§415. Toolbar Steer can return to an existing turn in the original window, panel and conversation. Preserve local input, revalidate the task and reply after asynchronous work, and keep the focus action separate from any send or answer.

§400. Preview is local. Show the stored crop and literal text, constrain zoom to the dialog and clear both on dismissal or draft change. Preserve the active attachment and draft.

§399. Tie file reads and page picks to an individual composer attempt, even before a chat ID exists. Keep typing and Cancel available, block Send and retire pending requests on a draft change.

§387. Show the count of available recordings on a completed reply or command receipt. Resolve the exact reply or current window receipt in main. Recording IDs and associations stay out of transcripts, model calls and public results.

§372. Corrections remain pending until the next model dispatch passes the step, context and cost checks. Leave them out of saved context until then. A stopped or blocked turn returns them to the composer for that reply, including a recently switched-away chat in the same view. Preserve long drafts and block sends over 16,000 characters.

§371. After a correction, let an in-progress action finish and skip all remaining actions in that reply. Preserve tool id order and send the note on the next step. After a takeover, include the hand-back once and hold the entire stale batch.

§356. For a refused or failed /ask read, send only a numbered unavailable-page marker. Keep valid citations numbered as originally requested. Use local text for HTTP and streamed provider errors.

§345. Chat and interactive or scheduled agent requests recheck the original model and current mode at send and retry. A price change can stop a pending request. It cannot authorize a different recipient.

§341. A Ghost tab sends an owner correction to the same turn as its chat reply or /do panel, only while the matching task and page are live. Declining a pending request still requires an explicit action in the originating chat or panel.

Outside agents attach checked local file snapshots to top-level file inputs. Settings → Outside agents lists removable folder grants for each agent. Files outside granted folders require owner approval.

- /do can read console messages, network requests and element styles, run code and send protocol commands on its current web page. One card records the owner’s decision per host for the run.

- §323. Developer tools (console, network, inspect, run code, protocol commands) need one Yes per host per turn and are refused in incognito, on non-web, account, bank or payment pages and while a password or card field is filled. Protocol commands are limited to page-level domains; cookie-wide, download, interception and browser-reaching methods are refused. The turn's end undoes overrides and releases the debugger. Chat omits the output from saved history.

§322. New consent cards record their position in the reply. A steering note declines waiting cards and joins the next model step.

§340. Full and docked chat bind steering to a reply id. Refuse a stale, cancelled or over-limit correction before answering any outstanding cards. Review scrolls to the request and focuses No. Preserve unsubmitted conversation drafts and their mention tokens only in the current renderer. New chat starts empty. A live note only sends text. Keep Lab available to turn off during work.

§241.1 excludes the bundled tour tab from list_tabs, mentions and numbered page context. Tab mutations, switching and page adapters refuse tour targets, including guessed ids and group members, before consent or side effects. Chat Undo also skips tour tabs when restoring layout and focus.

§234 amendment: Standalone one-shot calls and active reading translation controllers abort on disable; translation callbacks cannot prompt for caps or record usage while AI is off.

§234 adds browser-wide AI features. Shared changes reach trusted views live; model calls refuse before network/spend and AI controls hide while off. Saved content stays. Node check: `node test/aioff.js`; hidden suite `aioff`; captures `passAiOff`.

§153 keeps Home persistent during agent navigation. The shared tab navigation boundary opens a destination tab; its page adapter follows that destination id and carries the existing navigation gate before loading. Instant replies use the resulting id, and document checks and sensitive grants still apply. See [tabs](tabs-navigation.md).

§155: the chat store's size guard counts bytes, tells the owner once when the oldest chats stop being saved, and exposes `saving()`/`flush()` so a closing window waits for a save in flight.

§104 owns main-created Yes cards, trusted clicks and exact target binding; §107 overrides its restyle gates. §108 compacts wire context without rewriting the transcript. §110 bounds owner-tab reads and preserves current-turn permission for other owner tabs; §111 validates @ picks; §120 settles chat-opened tabs before reading. Owner requests do not bypass these read gates or the [Docs](internal-pages-docs.md) and [viewer transfer](ghost-viewer.md) consent policies. §99 renders Markdown with DOM nodes, never model HTML. §135 adds an inline-only renderer path for the shared [Notes editor](internal-pages-docs.md); ordinary chat replies keep the existing block renderer. §136 adds editor-only literal source/caret mappings and escaped link-destination parsing through the same URL validation. §150 adds inert `mark` rendering for `==highlight==`; the compact document host loads the same local formatting/find/code/count tools as Notes. The shared CSS highlight registry separates live editor hosts without changing reply DOM or doc authority.

§132 removes automatic dashboard offers from chat and `/do`; old chats drop retired offer metadata while preserving messages. Explicit dashboard requests retain existing draft/approval behavior. Research notes and reports use [Notes](internal-pages-docs.md), with §122/§127 read/edit consent and dirty-lock checks, amended by §133 for docked chat sent over Notes. §127 folder names and suggestions are data, never authority; AI cannot create folders, and only the trusted Notes owner action approves a suggested path.

§158: after a tool call sets `state.dashboardId` (a dashboard the turn created), `chat-store` attaches it like Change with chat, rebuilds the turn's tools and emits `dashboard-attached`; `dashboardGone(id)` detaches chats when Discard removes that dashboard.

§161 gives owner chat turns `board_read` and `board_edit` ([board-tools.js](../../board-tools.js), listed with the Docs tools). The model sends plain element descriptions; main rebuilds each from allowed fields, lays out labels and connectors, and validates the result as a scene. A board that is neither in front of the docked chat at Send (main's own window state) nor already open beside the chat asks one Yes card per turn; edits themselves never ask, because each is a draft the owner Keeps or Undoes on the board. Undo restores the scene from before the first edit of the draft and re-applies what the owner changed since, joined by element. Board content is untrusted data and taints the turn like a page read. Never in a private window.

§133 captures Notes authority from main-owned state before the first Send await: the sending dock is open over its window's active Notes workspace or visible `$notes` panel, with exact installed surface and profile checks. Only that turn's doc tools receive the grant reason (`notes-workspace`/`notes-panel`), skipping Read/Edit cards for the profile's notes. The open note is attached as bounded untrusted data and taints context; no open note leaves `doc_list` available. Mid-turn switches do not change the grant. Later sends elsewhere keep existing consent. Typing refusal, revision history, private AI gating and owner-approved folder creation remain; no note-delete tool is exposed.

§166: every chat, `/do`, `/ask` and `/tldr` system prompt ends with today's date at day precision; widget recipe fills receive it per call. The answer panel shows Lab and Files only for `/do`, and `/tldr` and `/ask` answers take follow-ups that carry up to four earlier exchanges.

§139 keeps restyle review evidence out of chat history and saved context. A single progress row reports the current pass; final Before/After and Undo actions use a chat-only IPC endpoint with main-owned message/manager/URL/draft binding. Stale drafts and streaming reply actions are refused. The selected model stays unchanged, with images only for image-capable models and a computed-audit/CSS critique otherwise. See [restyle](internal-pages-docs.md) for the loop and [spend](providers-spend.md) for accounting.

The inert Markdown renderer retains contiguous list numbering and nested items, including two-space children
under numbered items, as required by [Notes PDF output](internal-pages-docs.md) (§152 round 1).

§154 adds owner Yes cards where model text could start something that cannot be undone: a model-run `/ask`, `/do`, `/lab` or `/tldr`, a `settings.set` (the bookmarks bar excepted), non-link clicks on a site the task reached by itself (once per site; saved routines excepted), and history, bookmark, note-title and recall reads once a turn holds untrusted text (once per turn). Address and search text written by the model is budgeted per registrable site and per task. `/do`, `/ask` and `/tldr` read through `agent.guardedRead`: chat's refusal for the owner's tab, a password or payment field scan either side of the read (skipped on a page the owner pointed the task at: the asked page, the start site, sites named in the goal or approved for navigation), and chat's redaction; `/do` asks once per host for an account page and never reads bank or payment sites. `node test/w19-agent.js` and `node command-sources.js` cover the cards.

§172: a Yes to reading a tab (or a page the chat opened itself) holds for the rest of that chat on that tab and site, in memory only; account and billing pages ask every turn.

§173, amended by §322: main handles Send while the open chat's reply runs: the note joins the conversation at the model's next step, streaming text stops at that point, and the note shows inside the reply. Notes carry no extra authority.

§184: `/sketch` lets the owner draw over a masked picture of the page; Restyle sends it with the note to chat's /restyle beside the page (Keep and Undo as usual).

§202: Rewrite names the field and host it writes into and shows the draft as a word-level change.

§203: a `/do` run ends with a receipt: sites visited, fields typed into, sign-ins, cards allowed and declined.

§204: each approved outside agent can be set to Signed out (`mcp:set`), so its ghost tabs use a temporary session.

§205: answers cite `[n "exact words"]`; only quotes found on the page become links that select those words in its tab.

§206: `/rehearse` shows the planned steps to edit; Run sends the task and edited plan to `/do`.

§212: a picture dropped on chat or pasted into its box is attached (Ask and Remove only); a model that cannot see pictures is refused before sending.

§221 extends the same attachment to UTF-8 text files up to 200 KB and PDFs up to 20 MB. Text enters untrusted context with its filename for every model; PDFs use a document block only on the turn's resolved Anthropic Messages route, with other routes refused before sending. Text/PDF chips have no image; binary attachments stay out of saved chat wire and summary text.

The page checks file size before reading bytes or sending IPC; main independently validates the attachment. Non-Anthropic wires strip document blocks, including tool-result content, regardless of picture support. Compaction recognizes attachment text after leading whitespace and budgets each PDF as at least one picture or its base64 length divided by five, whichever is larger; pictures retain their fixed budget.

§226: a new attachment replaces the previous one in its window; WebP chips may have no picture. [Selection and viewer](ghost-viewer.md) owns attachment pruning, byte validation and thumbnail rules. Provider gates and saved-chat exclusions remain as above.

§336: `devtools_cdp` also refuses raw request and response bodies (the network tool redacts them), raw pixels and page archives (`Page.captureScreenshot`, `captureSnapshot`, `printToPDF`, `startScreencast`), `DOM.setFileInputFiles` and `Page.addScriptToEvaluateOnLoad`. An MCP tool re-checks the AI switch after an approval or takeover wait.

## Verification

`agent.setProvider()` returns the prior test override for exact restoration by nested fixtures; built-in providers and null still select the configured provider.

`node agent.js --selftest`, `node test/w7-yescards.js`, `node test/w8-ctx.js`, `node test/w8-tabsread.js`, `node test/w9-bgread.js`; `node test/w6-markdown.js` checks Markdown parsing and the inline task-checkbox styles shared with Docs/Notes. `node chat-store.js` and `node test/w10-notes.js` cover send-time Notes access; the hidden `notes` suite covers docked no-card edits/history and web-tab consent. Suites `chat,context,asks,permissions,yescards,ctx,tabsread,mention,bgread,markdown`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [agent-confirm.js](../../agent-confirm.js) — Shared card/native answer race. Electron is injected so Node checks never send real notifications.
- [agent.js](../../agent.js) — AI module, runs in the main process &#40;API keys never reach a renderer&#41;.
- [chat-consent.js](../../chat-consent.js) — Turn-bound owner decisions. Only chat-store&#39;s checked chat sender can settle a waiting card.
- [chat-layout.js](../../chat-layout.js) — Chat list geometry belongs to the sending profile, never to a web page&#39;s storage.
- [chat-mention.js](../../chat-mention.js) — Window-local mention metadata and attachment validation. No reads, storage or network.
- [chat-steps.js](../../chat-steps.js) — Bounded transcript metadata, shared by the store and the chat renderer.
- [chat-store.js](../../chat-store.js) — Encrypted local chat storage + the chat send/stream IPC. Chats are saved with safeStorage &#40;like keys.bin&#41;, auto-deleted after a retention window…
- [chat-title.js](../../chat-title.js) — Request-only chat titles: never part of the pinned prompt or retained transcript.
- [contents-wait.js](../../contents-wait.js) — Bound a WebContents operation to its renderer lifetime; late answers cannot complete it twice.
- [context-compact.js](../../context-compact.js) — Shared request compaction. The default /do path retains its original ordering and hand-back rules.
- [devtools.js](../../devtools.js) — §323: developer tools for agents. One debugger attachment per page shared with other modules &#40;never detached here, like page-capture&#41;; console and…
- [page-context.js](../../page-context.js) — Chat metadata and automatic reads are separate from the browsing agent&#39;s field-only read policy.
- [page-document.js](../../page-document.js) — Main-frame commits define a document; History API and fragment changes do not.
- [pages/chat-consent.css](../../pages/chat-consent.css) — §322: a Yes/No card reads as part of Epoch&#39;s reply: no box or accent bar, an orange dot while Epoch waits, one capsule for No and Yes
- [pages/chat-consent.js](../../pages/chat-consent.js) — Structured main-owned cards only. Reply Markdown cannot create a permission control.
- [pages/chat-context.css](../../pages/chat-context.css) — Styles for chat context.
- [pages/chat-context.js](../../pages/chat-context.js) — Quiet context recovery inside the existing transcript; no page text or summary reaches this view.
- [pages/chat-list.css](../../pages/chat-list.css) — History titles keep the row width; the options trigger sits beside the metadata.
- [pages/chat-list.js](../../pages/chat-list.js) — Full-tab list preferences and the history row menu; docked history remains a temporary drawer.
- [pages/chat-markdown.css](../../pages/chat-markdown.css) — Reply content stays still as chunks arrive &#40;§76&#41;.
- [pages/chat-markdown.js](../../pages/chat-markdown.js) — Reply Markdown only: model text never becomes HTML, attributes or image requests.
- [pages/chat-mention.css](../../pages/chat-mention.css) — Caret popover; the page&#39;s shared tokens supply both themes and reduced motion.
- [pages/chat-mention.js](../../pages/chat-mention.js) — Composer-only tokens and caret-anchored page picker. Nothing survives the draft.
- [pages/chat-steps.css](../../pages/chat-steps.css) — Styles for chat steps.
- [pages/chat-steps.js](../../pages/chat-steps.js) — One disclosure above each tool-using answer; its open state belongs only to this DOM node.
- [pages/chat.css](../../pages/chat.css) — epoch://chat and the docked chat panel.
- [pages/chat.html](../../pages/chat.html) — Markup for Chat.
- [pages/chat.js](../../pages/chat.js) — epoch://chat and the docked chat panel &#40;?dock=1&#41;: history sidebar, one model button &#40;Free/Paid follows Settings&#41;, streaming replies, safe…
- [pages/preload-chat.js](../../pages/preload-chat.js) — Preload for the chat internal page &#40;pages/chat.html&#41; only. Web tabs never get a preload.
- [pages/skills-settings.js](../../pages/skills-settings.js) — Settings list and approval controls for enabled skill APIs.
- [sensitive-page.js](../../sensitive-page.js) — §70&#39;s single page/field policy. Sent as source to isolated worlds; never returns field values.
- [shell/consent-sheet.css](../../shell/consent-sheet.css) — A prompt keeps its IDs and reply controls when it moves out of the one-line bar.
- [shell/consent-sheet.js](../../shell/consent-sheet.js) — The existing prompt owns the queue and replies; this only gives long questions room to be read.
- [sketch-page.js](../../sketch-page.js) — §184: Sketch to change. /sketch lays a trusted view over the page showing its masked snapshot; the owner draws on it and says what should change,…
- [skill-format.js](../../skill-format.js) — Bounded JSON Schema subset, shared by package validation and calls at the core API boundary.
- [skills.js](../../skills.js) — Two fixed tools. A conversation pins its index; instructions arrive only in use&#95;skill results.
- [source-jump.js](../../source-jump.js) — §205: sources that jump. /ask and Ask about this space tell the model to cite each claim as &#91;n &#34;exact words&#34;&#93;; Epoch keeps a quote only when those…
- [tab-aliases.js](../../tab-aliases.js) — Owner words only: these aliases never come from page content or model tool arguments.
- [tab-read-redaction.js](../../tab-read-redaction.js) — Self-contained for the isolated-world guard; no field values are read.
- [w7-chattabs.js](../../w7-chattabs.js) — Turn-local provenance for research tabs; it never reaches a profile store or renderer.
- [write-ai.js](../../write-ai.js) — AI where you type &#40;70&#41;: rewrite a field&#39;s text, ask about the tabs of a space, summarise a video from its own captions. Owner-only: the trusted…
<!-- generated:files:end -->
