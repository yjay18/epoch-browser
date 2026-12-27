# Using Epoch

For implementation contracts and exceptions, use the [area router](index.md).
Available controls depend on this profile’s enabled features and configured models.

New installs show Welcome to Epoch. Minimal turns AI features off and offers a quick tour. With AI turns them on and opens provider setup. Choose a provider, paste its key and press Save to check it. Get a key opens a tab. Set up AI in the bar resumes setup while AI is on. Switching providers or closing an editor clears its input. Set up later closes setup and skips the tour. The first sheet shows **Keep AI on** or **Keep AI off**. Closing it or pressing Escape preserves that setting. Upgrades keep their existing setup.

With an available model, Continue starts a longer tour. If a checked key only offers paid models and the profile is in Free mode, Choose a paid model opens Settings → AI. Select a model, review its rates and press Use paid models to change the mode and set the Chat default. Saving a key alone leaves the mode unchanged. In Chat, a refreshed local model list is also available without a cloud key. Pick a model to use it.

The tour points to Notes and drawing commands. Its shield and Restyle steps use a built in article with a premade look, without contacting a model or saving a site style. Restyle shows the plain article first, then a dark look with bigger text. The example tab closes when you leave its steps or end the tour and returns you to your original tab. Reopen the optional tour with `/tour`, Settings → About → Take the tour, or Help → Take the tour.
Epoch's filter lists, extension store checks, Safe Browsing refresh and automatic release checks wait for your first tab or site-app web page; ready-update restart offers remain available from launch. Chromium component updates are off. Epoch does not contact Google to download Widevine at startup.

## Moving from Dot

Quit Dot before opening Epoch Browser on your Mac for the first time. Allow access to the saved storage key when macOS asks. Epoch copies your browser data and agent tokens once. Dot keeps its own copy. If the data cannot be read, choose **Start without Dot's data**; it stays where it is. Existing internal links still open. To reconnect an outside agent, use the Epoch bridge command below.

## Checking for updates

Open Settings → About for the version, build and update channels. **Copy details** copies the full commit ID on a release build, plus engine and platform information.

If Updates says **Manual**, use a new installer to update. With a configured feed, choose **Check for updates**. Early builds applies to all profiles. When a verified version is ready, choose **Install and restart** or **Later**. Finish running agent work first.

If a check or download fails, try **Check for updates** again; the update history keeps the cause. If a download fails verification, **Check again** gets a new copy. If the application folder has too little space, free up space and retry **Install and restart**. On a Mac running outside Applications, choose **Move** in About before updating.

## Search, Ask and commands

The leading bar icon switches Search and Ask; Search is the default, saved per profile.
In Search, plain words search the web and addresses open directly.
In Ask, plain words open a streamed reply in the chat; addresses and slash commands still work.
Cmd+L selects the address in either mode. Type slash in the address bar for common actions,
then type a command. Up and Down move, Enter runs and Escape closes.

Open **Menu /** (the **/** button in a narrow window) to browse commands or find a tool by
what it does. Try `lyrics`, `reopen tab` or `agent task`. In the filter, Enter focuses
the first matching action. Press it again to choose that action. **Run a task** puts
`/do` in the address bar and waits for your instructions. The menu shows recent command
names in this window. It leaves out arguments and searches.

| Command | Purpose |
| --- | --- |
| `/new`, `/close`, `/reload` | Tab basics |
| `/tabs [words]` | Search open tabs across this profile’s windows and spaces |
| `/space [name]` | List or switch spaces |
| `/space new <name>`, `/space rename <name>` | Organize this profile’s tab sets |
| `/work`, `/personal`, `/studio`, `/home` | Open dashboards or return home |
| `/history [words]`, `/bookmarks [words]` | Find saved pages |
| `/settings`, `/downloads`, `/import` | Open browser tools |
| `/chat`, `/ask <question>`, `/tldr` | Open chat or ask about the page |
| `/do <task>`, `/ghosts` | Run browser work or inspect background pages |
| `/pause`, `/see` | Pause tasks or show the agent what you do |
| `/usage`, `/model [provider [model]]` | Inspect spend or choose a model |
| `/pip`, `/split [tab]`, `/print`, `/pdf` | Page/media tools |
| `/incognito` | Open this profile’s private window |
| `/look <change>`, `/restyle <change>` | Edit browser looks or draft page styling |
| `/notes`, `/meetings`, `/meeting notes` | Open Notes, open Meeting notes, or start meeting capture |
| `/draw` | Open your canvas |
| `/files`, `/lab <task>` | Open workspace files or run a Lab task |

## Profiles and spaces

The profile menu switches identities and opens profile management in Settings.
Profiles keep separate cookies, history, bookmarks, chats, settings and saved logins.
AI keys and the local plugin library can be shared; a profile can use its own provider key.
Lock appears on Macs where Touch ID is available. It protects access to a profile without changing how its files are encrypted.
Only the last-used profile opens at launch.

A space is a named tab set. All spaces inside one profile share its sign-ins,
history and site storage; different profiles remain separate.
Use `/space work` to switch a tab set; `/work` opens the Work dashboard.
Deleting a space preserves shared site storage. Profile deletion uses the macOS Trash.

## Home themes

Each space has one permanent Home. It is not a tab in the strip: click the space's name, beside the four-box spaces button, to show it (or the space's default dashboard). It cannot close, move, join a group, split or sleep, and entering an address there opens a separate website tab. With horizontal tabs, ⌘T and + open a new tab on Home with the address bar focused. With Home design set to Shuffle each new tab shows a different design. Closing the last regular tab returns to the space's Home. Launch restores your saved websites; untouched new tabs are not restored. A tab group's name always shows in full.

With vertical tabs on a Mac, every button of the top row moves into the side bar and the page has the window's whole height. A row comes back above the page only while something in it needs you: a site's question, find in page or a running task. On Windows the row stays, because the window's own buttons are in it.

With vertical tabs, click the address at the top of the side bar or press ⌘L to edit the current address. Choose **New tab** or press ⌘T (Ctrl+T on Windows) to open the floating address bar. Enter an address or search and press Return to open it in a new tab. To switch tabs, type part of a title or address and click **Switch to tab**, or select it with the arrow keys and press Return. Escape cancels. Return with an empty field opens Home in a new tab.

Settings → Looks → Home theme chooses Dotted or City. Dotted is the default. Home design offers Shuffle followed by each Dotted design. Choose a design to pin it immediately; choose Shuffle to unpin and enable changes on Home arrival/new window, at most once every 30 minutes. Kinetic keeps one of its five shapes for that selection. City exposes its time, weather, car, cursor and tweak controls. Existing tab switches stay instant.

Opening a dashboard from a web page or Settings keeps that tab available. Dashboard commands reuse the space's dashboard surface. A dashboard opened from the space's Home uses its fixed item; the space's name returns that item to Home.

## Tabs and navigation

Drag tabs or group labels to reorder; Escape cancels the drag.
Right-click a tab to pin, duplicate, mute, group, move to another window or close a batch.
Pins stay out of Close other tabs and Close tabs to the right.
Cmd+Shift+T reopens the last closed batch with its groups and order.
Tab search starts at the active tab. It shows the window and space for tabs elsewhere. Select a match to bring the existing tab forward and expand its group. Open, Audio and Archived keep the same search words. Private windows search their own open tabs only.
Choose **Audio** to find playing, recently paused or muted tabs. Pause, play or mute a player without switching pages. Tab to a player’s controls, then use left and right to move between actions or up and down to reach a different player.
Group, split, busy-task and owner-typing protections also constrain bulk closes.

If a page you used has something unsaved, Epoch asks first when you close its tab or window, close several tabs, snooze it, delete its space or quit: **Leave** or **Stay**. Staying keeps everything open.
A window opens again where it was, at the same size.

Saved sessions restore URLs/titles, tab order, groups, pins and splits.
An invoice or preview a site built itself is gone once its tab closes; the tab returns to the page that built it.
After an unexpected quit, Restore reopens your previous windows and keeps any tabs opened while you were deciding. **Save in Resume** keeps the previous windows for later. **Choose tabs…** opens the same list without opening the sites.
Use `/resume` to search saved windows by tab, address, group or space. Opening tabs adds them to this space. Choose a subset with the checkboxes. To start separately, open a complete session as a new space. Replacing the current space asks for confirmation and stops if the tabs change. Reopen local files from disk.
In **Resume**, switch between **Sessions**, **Closed** and **Archived** without clearing the search. Choose one web tab or a whole group. Reopen keeps the other closed tabs available for Cmd+Shift+T on Mac or Ctrl+Shift+T on Windows. Groups over 500 tabs appear in batches.
Closed tabs stay in memory during this run. Saved sessions follow the retention period in Settings. Clearing history clears these sessions, recently closed tabs and archives.
Epoch saves up to 500 tabs per space in each window. If you have more, it prioritizes the selected tab, its split partner and pins. Bookmark extras before quitting.
Large sessions may keep fewer Back and Forward entries.
Only active restored tabs load immediately; background pages load on demand.
Split view places two tabs of the same space side by side; the bar controls the focused pane.
The divider can be dragged or adjusted from the keyboard.

In **Settings → Backup**, choose a folder and an archive password of at least ten characters. Backups cover **all profiles**, including their saved sessions and Notes. Passwords and autofill are optional. Keep the archive password somewhere safe. The bookmark and history exports cover only your current profile.

To start a schedule, select **Back up weekly** and save a backup. Epoch stores the password encrypted on this device while weekly backups are on. It checks at startup and hourly while running. The last success, next due date and any problems appear here. Turn off the switch to stop the schedule and forget the stored password. **Preview restore** lists what an archive will add or replace before you decide whether to restart.

Finish any active drawing gesture or text composition before making a backup. A saved drawing carries its pending **Keep** or **Undo** choice. To replace a drawing with a settled copy while you have a change waiting for review, choose Keep or Undo on the current drawing first.

Cmd+T opens a tab, Cmd+W closes it, Cmd+R reloads, Cmd+F finds and Cmd+D bookmarks.
Cmd+[ and Cmd+] go back and forward (Alt+Left and Alt+Right on Windows). Cmd+1 to Cmd+8 go to that tab and Cmd+9 to the last one (Ctrl on Windows). Cmd+, opens Settings. F5 also reloads on Windows. A shortcut you set yourself takes priority.
Cmd+Plus/Minus/0 controls zoom, Cmd+P prints and Cmd+Option+I opens developer tools.
Cmd+Shift+C copies this page’s link; Control+Tab / Control+Shift+Tab walk recent tabs in this space until you release Control (all three are rebindable in Settings › Shortcuts, and existing assignments take priority).
Use `!imdb dune` or `dune !imdb` to search a bundled site, or `!imdb` to open it; your own site keywords take priority.
Custom shortcut settings and the command menu are the current shortcut inventory.

## Downloads, permissions and privacy

For app links, **Always allow** applies to that site and link type after the app opens. Review or remove those choices in Settings › Privacy › Sites › Open other apps. If removal cannot be saved, Epoch blocks automatic opening until restart. Choose **Retry removal** to make it permanent.

If Send feedback is configured, open it from Help → Send feedback… or `/feedback`. Choosing **Send** shares your note and the version, build ID when present, system and chip shown in the sheet. A reply email is optional. Screenshot, Page address and Recent errors all start off. Each switch shows what you’ll share, including any query or fragment left in the address. Private windows leave out all three options.

Select Screenshot to capture the current page. Open Mask details and drag over anything you want to hide. You can also choose Add mask, move it with the arrow keys and resize it with Shift and the arrows. Hold Alt for smaller steps. Delete removes a mask and Undo restores your last change. Done or Escape returns to the preview.

Downloads stage privately while the save decision is pending.
Quitting while a download runs asks first. Choose **Keep downloading** to stay.
The Downloads button opens the panel; the full Downloads page has list management.
It highlights unseen activity until you open the panel, stays recent for 30 seconds, then rests muted.
Progress and the active count remain visible during downloads; an empty closed panel has no button.
Site requests appear in the browser bar of the window that owns the page. Not now and Escape refuse the current request without saving a block. Allow in this tab lasts while that tab stays on the same origin. Always allow and Always block save a preference. Screen sharing is for one use. If multiple screens or windows are available, choose one before pressing Share once.
The shield exposes blocking and site policy for the live page.
Hide annoyances filters newsletter pop-ups, social widgets, chat bubbles and prompts by default. Change it for a site in the shield or for the profile in Settings → Privacy → Blocking. Reload open pages after a Settings change. Turning off ad blocking also turns off annoyance hiding.

Choose **Reload once without blocking** to try a page without ad and tracker filters. The shield shows **Paused** for that document. Choose **Restore blocking and reload** or reload normally to return to the saved policy. Other tabs keep their own filters.

**Reset site and disable protections…** lists the settings it will save for that site. Review the site name, including any parent domain. After saving, the same tab offers **Undo site reset** while those site choices remain unchanged.
Clear browsing data applies to the profile’s shared browsing session.
Clearing history removes recently closed tabs, including those a pending chat edit could reopen with Undo. Open tabs stay open.
If Epoch cannot save recent visits, it retries in the background. A failed write of the history file leaves the visits visible and shows an error when you try to remove them.
If only part of the selection clears, Settings names what remains. A failed Resume clear keeps session recovery available. Clearing the download list leaves active transfers and files on disk alone.

Ad/tracker filters and scriptlets are bundled with update support.
Compatibility exceptions can preserve site verification while ordinary protection stays active.
Safe Browsing remains active for those verification paths.
Use private windows for memory-only browsing; their optional AI use has its own consent boundary.
Private windows do not install extensions or retain product Docs on disk.

## Media, files and reading

Background media controls appear in the sidebar mini-player when the sidebar is enabled.
Live captions is available from a tab’s context menu, `/captions` or the sidebar mini-player.
Playing video can use picture in picture; Settings controls automatic behavior.
A page’s full screen fills the content area; window full screen keeps browser chrome available.
PDFs open in Chromium’s viewer unless the site serves them as a download.
Print uses the native print dialog; Save as PDF asks for a destination.
Web-form spelling suggestions use the macOS spellchecker.

Open local HTML, images, PDFs, text and video with File → Open file, Cmd+O,
a supported file path in the address bar, or a file drop.
Local web files have an isolated session and receive no trusted Epoch bridge.
If a file has moved, or no page can show it, the tab says so. Reload opens it once it is back.
Reader and Translate are owner tools; translation uses the selected provider and its consent gate.
Restyle reviews the page through two or three passes and creates a host draft. Use Before/After in the reply to compare, Keep in the bar to save, or Undo to restore the base.
A private session asks once before its first restyle and retains no saved style on disk.

## Voice and images

In Settings › AI › Voice and images, choose models separately for speech to text, reading,
Realtime chat, Live chat and images. Each list shows providers with a saved key. If you remove a key, Epoch uses the
other provider’s default until the saved choice is available again.

Under Personality, choose Default, Warm, Concise, Playful, Coach or Custom. For Custom, describe
your preferred tone and pace in up to 600 characters. Click outside the box to save. Epoch sends
that description to your voice provider when you start a Realtime or Live conversation with Custom
selected. A personality cannot change which actions need your confirmation.

Choose Standard, Realtime or Live under Voice chat. Standard uses your usual chat model and style.
Realtime lets you interrupt a reply. Live lets both of you speak at once. OpenAI remembers separate
voices for reading, Realtime and GPT-Live. Gemini Realtime and reading share a voice. Gemini Live
Duplex (beta) uses Fola. Voice and personality changes apply to your next conversation.

Warm, Concise, Playful and Coach also guide how natural voices read aloud. Default and Custom leave
reading delivery unchanged. Speed changes playback on your device. Choose a local Mac voice to read
without sending text for speech generation.

Choose a session limit for Realtime and Live.
Mic on means your microphone is open, including while waiting for speech in Standby.
For Push to talk, hold the button or focus it and hold Space. Gemini duplex offers Chime in
instead of manual turns. To end a session, tap the voice indicator or choose End.
Speech to text picks the provider for live dictation, captions, notes and file uploads.

During Realtime and Live conversations, Epoch can list or switch tabs in the current space, scroll,
find text, play or pause media, read selected text, click visible controls, type into non-sensitive
fields, summarise pages, and (when a vision model is available) describe a masked view of the
current page. Actions that can change data, navigate after reading a page, or fill forms still
wait for an on-screen Yes or No tap.

Press **⌥⇧Space** (or run `/handsfree`, configurable in Settings › Keyboard) to start or end
hands-free mode. It runs with the side chat closed and across tab switches behind a small floating
control showing the state, **Mic on**, any pending **Yes**/**No** confirmation, and **End**. Press
the shortcut again, choose **End**, or press **Escape** while the floating control has focus to stop;
**Escape** in the address bar or a web page still belongs to them. With **Standard** saved,
hands-free uses Realtime without changing your saved choice. It is hidden when AI is off, in Private
windows, and when neither Realtime nor Live has a key.

OpenAI offers Flare and Sunburst for generation and uses Sunburst for edits. Gemini offers
Nano Banana 3 and Flash Lite Image and uses Nano Banana 3 for edits. Flash Lite Image
generation has no transparent background option. The price beside each action is an estimate.

## Transcription and site captions

Owner-started captions, meeting notes, dictation and Standard voice use streaming transcription when available,
showing interim text as it arrives. A failed streaming connection shows the chunked fallback status.
Notes with a microphone label final speech Tab or Mic; only completed speech enters saved notes.

Epoch style for site captions is separate and defaults off. Enable it in Listen settings or use a tab’s
Epoch captions menu item when usable subtitle tracks exist. It styles site cues without capturing audio or using AI.
Stop restores the site’s captions and suppresses automatic styling for that tab until navigation or a new setting action.
Site translation starts only when you choose Translate and uses the existing AI consent/spending controls.

## AI chat and browser work

Configure provider keys and model roles in Settings › AI. In **Settings › Usage › Spending**, choose
**Limit to** and a positive USD amount or choose **No limit**, then **Save limits**. Blanking the amount
keeps your previous limit. A new install starts at $0.25 per agent task and $20 per month across all
providers, with no separate monthly limit per provider. These limits apply across profiles.
Free/Paid choices and model prices come from the registry’s current information.
Estimates may differ from final provider billing; caps can pause the next call.
API credentials stay in main-process storage, outside page/model context.

Chat can live beside browsing or in a full chat tab; Expand keeps the conversation and draft.
Switching between conversations keeps up to 20 unfinished text drafts in the open chat view. Closing the view clears these drafts.
During a reply, **Steer** sends a correction. The current action can finish. Epoch skips the rest of that batch and reads your correction before starting another action.
**Review** jumps to a waiting request.
**Decline & steer** says no to waiting requests for that reply and sends your correction. **Stop** ends the reply.
If you stop before the next step or a spending limit blocks the request, an unsent correction returns to that conversation’s draft in the open view.
Chat keeps the full draft when several notes come back together. Shorten it or split it into messages of up to 16,000 characters before sending.
In the address bar, use **Steer** for a running `/do` task. For `/ask` or `/tldr`, **Queue** adds a follow-up that you can edit or remove while the answer is being written.
Press Shift+Enter for another line.
The full chat tab’s viewer holds research pages, with address, Back/Forward and Open as tab.
Expansion moves up to eight eligible chat-owned web pages in that space, including the most recently used one.
Pinned, split, audible, owner-typed or other-task-busy tabs and groups mixed with owner tabs stay in the strip.
Ordinary live transfers keep the page and history; tabs whose session runs extensions reload in an extension-free twin with restored history.
The @ picker attaches this page, selected tabs/groups/spaces/panels or Notes.
An ordinary textual @ name alone does not grant access to a saved doc.

Drop a PNG, JPEG, WebP, PDF or text file onto chat, or paste a file into its box, to attach it with Ask and Remove.
Text files can be up to 200 KB and PDFs up to 20 MB. PDFs need a model using Anthropic Messages; pictures need an image-capable model.

Browser work uses the visible page unless Background is enabled or separately approved.
Open Ghost tabs to watch, stop or take over background pages. Waiting filters the list to tasks that need attention.
Use Steer on a running Epoch task to send a correction for its next step. Escape keeps an unsent note on its card.
If the agent needs approval, choose **Review in Chat** or **Review in bar** to visit the original request. Review leaves the decision to you. You can finish your note when the task resumes.
Clicking or typing in an agent-controlled page pauses its task. You can scroll it without pausing.
Take over pauses the task. Select Show what I do in its options to record a masked demonstration.
When several tasks are paused, choose which one to resume in the bar. Each keeps its own draft and Keep tab choice.
Hand back resumes with your note and a short before/after outline. Secrets and payment fields are excluded.
After a verification check, use **Resume**.

Choose **Replay** on a task preview to see its recorded steps. Search recordings by name or step, then press Enter to pause at a match. **Inspect** enlarges the recorded picture without opening the live page. Choose **Zoom in** for details or **Fit** to see it all. Escape returns to that step. Choose **Live** to follow a running task again. Closing Ghost tabs leaves your tasks running.

When a task has a recording, choose **Replay task** under the Chat reply or the latest `/do` receipt. If the task used several recorded tabs, the button shows how many. Choose **All replays** to see the other recordings or **Ghost tabs** to return to live tasks. These shortcuts last until you quit Epoch or the recordings expire.

Use **Stop** to end a task and withdraw outstanding permission cards.
Security-sensitive operations keep their exact target and trusted-sender checks.

## Notes

Use `/notes`, the app menu or `epoch://docs` for the profile’s Markdown workspace.
Search folders/documents, move them by drag/drop or context menu, and choose updated-time or manual order.
Quick settings → Browser → Notes adds its sidebar pin; the panel shares the editor and folders,
with Back to Notes and Open in tab controls. Removing the pin waits for saves.
Auto-sort new docs lets AI file into existing folders. Suggested folders need your Create and move click;
Dismiss clears a suggestion. Folder deletion keeps its contents, with Undo for placement changes.
`/meetings` opens Meeting notes (`epoch://notes`); `/meeting notes` starts capture.
`/draw`, or Canvas in the Notes menu, opens your one canvas: white paper, as deep as you care to zoom. It reopens where you left it.
A tool stays chosen until you pick another: V select, P pen, R rectangle, A arrow, T text, E eraser; Shapes holds the rest (O ellipse, D decision, L line, N sticky note, F frame and the flowchart shapes). Esc returns to select.
Space-drag or scroll pans; pinch, ⌘+ and ⌘- zoom; the readout at the bottom left resets to 100% when clicked; ⇧1 fits everything, ⇧2 the selection. G shows a grid that follows the zoom.
Draw an arrow from one shape to another and it stays joined. Select a shape and drag one of its four dots to join it to another, or drop on empty paper for a joined copy; Tab adds the next shape, arrow keys walk along arrows, Enter edits a label.
Double-click a frame, or a shape holding things too small to see, to go inside it (⌘Enter does the same); the path at the top left, or Esc, climbs back out. ⌘F finds text anywhere on the canvas.
Hold still at the end of a pen stroke and a rough box, ring, diamond, triangle, line or arrow becomes the clean shape. Paste text such as `Cart -> Signed in? -> Pay` for a laid-out flow.
A selection shows its own small bar (colour, fill, line, path, arrowheads, text size, align) and a menu with Group, Lock, order, Copy image and exports. More holds Find, Grid, White paper, Fit all and exports.
In a note, type `/` and choose Drawing; double-click the figure to open it. The note shows the drawing as you draw. Select part of it and choose Use as cover to show just that part.
Ask chat to draw or change something on your canvas: the board opens beside the chat, the change appears with Keep and Undo, and Undo leaves whatever you drew in the meantime.
Edit the title or body directly; Notes keeps the same layout while reading and typing.
Type Markdown shortcuts or `/` for blocks. Use Tab/Shift+Tab for nested lists, Tab in code/tables,
Cmd/Ctrl+B/I/E for inline formatting, Cmd/Ctrl+K for links, and Cmd/Ctrl+Enter to add a paragraph after any block.
Enter saves the inline link field; Escape cancels it.
Select text for the floating formatting bar; Tab reaches its buttons. Cmd/Ctrl+Shift+X toggles strike;
Cmd/Ctrl+Shift+H toggles highlight (`==text==`). Fenced code uses offline language colours.
Cmd/Ctrl+F finds in the focused note; Cmd/Ctrl+Option/Alt+F opens Replace. Enter/Shift+Enter moves between
matches; Match case narrows them. Replace and Replace all each undo in one step. Escape restores editor focus.
The bottom line counts words and reading time, or the current selection.
More → Focus mode or Cmd/Ctrl+Shift+Enter hides Notes chrome; Escape or the shortcut exits.
Each Notes surface remembers its mode until that workspace closes.
Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z undo/redo the document. Markdown autosaves, with history and restore.
Owner edits are locked against AI writes while focused or dirty; version checks preserve concurrent edits.
A failed save keeps the editor open with the local buffer rather than discarding it.
Saved doc links in chat reopen that document; the @ picker provides turn-bound read/edit consent.
AI can create research notes and reports. Send from docked chat over the Notes workspace or open Notes sidebar panel to read/edit any note without a card; the open note is included as context. Edits keep version history and refuse while you are typing. This access lasts only for that turn; elsewhere owner notes need an explicit @ pick or card. Chat cannot delete notes or create folders.
Pin notes from their context menu or More; Pinned shortcuts keep their original folder placement.
Write `#tags` in prose, search `#tag`, or click a tag below the tree. Type `[[` to pick another note;
click an internal title link to open it here or create a missing note. Linked from shows referring notes.
Renames keep references in sync and retain revision history.
Delete moves a note to Trash. Restore returns it to its folder when available. Delete forever and
Empty trash confirm once; Trash automatically clears notes after 30 days and is unavailable to AI.
New from template offers Meeting notes, Checklist and your saved templates. More → Save as template
saves the current note. Rename/delete your templates in the picker; creation fills `{{date}}` and `{{time}}`.
Save as exports Markdown through the owner dialog and is unavailable in private windows.

## Skills and the lab

Chat and `/do` load app knowledge on demand through `use_skill` and `skill_call`. The tool list stays fixed. The
built-in browsing, settings, looks, dashboards, watch, lab, bookmarks/history and logins skills are read-only.
Settings › Skills lists them and lets you approve individual declared APIs for owner plugins. Updating a plugin
invalidates those approvals. Unused instructions stay out of the conversation.

Turn on **Lab** in the chat composer or agent panel, or use `/lab <task>`. The agent can also ask **Use the lab for
this? Yes / No**. `/files` opens the lab panel: jobs, cost, command log, Stop all, Pause the agent / Show the agent what I do, and Files. Workspaces
belong to the profile at `Workspaces/<name>`, default `main`. Files opens text, CSV, JSON and images in Epoch, saves
text edits, creates files and moves deletions to Trash. Export requires Yes and a Save dialog.

JavaScript uses `await workspace.read(path)`, `await workspace.write(path,text)` and a JSON return value. Python uses
`/workspace` and a final expression; pinned Pyodide 0.29.3 is bundled for offline startup. Jobs have fresh memory,
a 30-second wall limit, bounded memory/output and a kill switch. Workspace files persist. Commands run automatically
under macOS sandbox-exec with a scrubbed environment and a private job workspace; there is no unsandboxed fallback.
Successful validated files replace the workspace, while failures or concurrent owner changes preserve the old files.
Public networking is on. JavaScript/Python web requests need a separate Yes for local endpoints.
Raw commands deny localhost until that approval, but can reach LAN and link-local addresses without it.
See [Lab security limits](areas/lab.md#security-limits).

In Files, select a script and choose **Use as a computed widget**. Yes approves a stat/chart/table/list widget for
that script hash. Changing the script needs a new approval. JavaScript/Python return kit JSON; commands print it.
Refresh is manual by default or scheduled while the profile window is open. Last good data survives a failure.
Local execution has no model charge; the agent's reasoning uses the existing spending/step caps.


## Schedules

Open **Schedules** in the sidebar or type `/schedules`. Choose **New schedule**, describe the task, then choose when it runs. A minute interval accepts 1 to 1,440 whole minutes. Page-change checks have a five-minute minimum. Use **Limits** to cap time, steps or spending.

By default, Epoch asks before each run. Turn on **Run in background** to let that schedule start automatically in the space where you test it. Choose how long it may run.

- **While a window is open** works with a minimized or hidden profile window.
- **Until I quit Epoch** keeps the scheduler running after the last window closes. Use the Dock or tray to reopen or quit.
- **Reopen Epoch when due** lets the installed Mac or Windows app register a scheduled start when you quit. Stay signed in to the computer. Epoch can finish the job without reopening your tabs, then quit again.

Profiles protected by a lock require an open window. Background runs still use the agent’s site permissions and spending rules. An action requiring your approval cannot proceed on its own. If the computer sleeps through several intervals, Epoch checks once when available.

Choose **Test run**, watch the ghost tab, then **Save**. Edits require another test. Use the switch beside a schedule to pause it or **Settings › Schedules › Pause all schedules** to stop every schedule in that profile. Times that pass while a schedule is paused are skipped. Schedules due together run one after another.

## Dashboards and widgets

`/work`, `/personal` and `/studio` are saved dashboards for this profile. `/home` returns to the start page.
`/dash new Reading desk` creates an empty dashboard; `/reading-desk` opens it from any tab. Dashboard commands always
appear in the `/` menu. **Change with chat** opens the side panel with this dashboard attached. Ask to add,
remove, move or resize widgets, rename the dashboard or change its background. **Undo** restores a prior
configuration (up to ten). Revision checks prevent a stale edit replacing a newer refresh.

Every widget needs a real source: an AI recipe, a `/watch` selection, an approved Lab script, Epoch's history,
bookmarks, downloads, spend or tabs, a live clock/timer/countdown/weather source, or note text/checklist items you
give explicitly, or an empty owner note/checklist. Chat asks for a source instead of inventing figures. Existing unbacked widgets stay saved and
show **No data source · Ask chat to connect one**. New starter dashboards use the local clock, configured weather,
recent history, bookmarks and today's profile spend.

The kit includes stat with a last-value delta, SVG line/bar/sparkline charts, tables, lists, feeds, safe Markdown
notes, checklists, timers/countdowns, multi-zone clocks, weather, bookmark links, images, watches and AI summaries.
Owner checklists have + Add item (Enter), check/uncheck, double-click editing, hover delete and drag reorder. Owner notes have an editable text area. Direct edits save immediately, outside chat drafts.
All use the active theme tokens. Recipes show no figures until a successful refresh. Generated executable artifacts
are reserved for a future custom slot in the existing plugin sandbox.

On a web page, `/watch optional note` highlights the element under the pointer. Click a value; Esc cancels.
Passwords, one-time codes, payment fields and sensitive containers are refused. Epoch saves CSS, stable attributes,
a nearby text anchor and the value pattern. Checks use a hidden ghost with the **profile’s shared login session**;
the normal checks use no AI. The widget shows the last value, change time and a numeric sparkline or text history.
Its schedule is 30 minutes by default (5 minutes–24 hours), with **Check now** and change/threshold/text alert rules.
An alert has one card and, if enabled, one notification per check.

A lost watch first tries the other locator parts for free. **Re-find with AI** shows an estimated price before one
bounded extraction, then shows a proposed value for your confirmation. **Pick again** reopens the source page.
**Auto re-find with AI** is off until you enable it and uses the same spending caps.

`/widget what you want` creates a kit widget and a recipe: source URLs, extraction instructions and an output
shape. You can also explicitly ask chat to make a widget. Refresh reads sanitized page outlines in a ghost tab,
uses the cheapest available model (or your chosen widget model), validates JSON and retains the previous value on
failure. Schedules default to two hours, allow 15 minutes–one day or **Manual only**, and show an estimated monthly
cost based on model prices before a first refresh and the last ten billed refresh costs afterwards. A cap pauses the
profile's widget refreshes while its existing cap card waits. Stop retains the pause until you resume the widget.
These are bounded read-only extractions, below the agent's minimum step/check-in limits; recipes do not click or
fill forms. Page text is untrusted data.

`/dash your goal` asks AI to build a dashboard of kit widgets. Chat and `/do` keep research notes and finished reports in Notes; the automatic dashboard offer has been removed.

Chat and Settings › **Dashboards & widgets** can save reusable widget types: named input fields, a kit renderer, a look, a Lab script and a refresh schedule. Lab Yes approves the code; new instances reference the saved type and run only after Accept. Types stay in this profile and Settings can delete them. Enabled plugins can supply validated types, with Lab approval on first use.
Settings › **Dashboards & widgets** controls default intervals, model, watch notifications and **Pause all**, and lists
watches/recipes with their schedule, last check and monthly estimate. Everything is per profile. Checks run only
while that profile's window is open, with one widget task at a time; closing it aborts work. There is no closed-app
helper or catch-up backlog.

Widget content scrolls while actions stay visible. Chat edits and direct layout controls share the revisioned
dashboard definition; filters, grouping and visual templates change the displayed view without rewriting source data.

## Looks and local plugins

With vertical tabs on, use the double arrow at the top of the side bar (at the bottom on Windows) to switch between tab names and icons.

Open Settings › **Looks** for Epoch dark (the default), Epoch light, Paper on the bar/tabs, or a different installed
background. Selections preview live. Top/bottom bar, auto-hide, vertical tabs and compact mode keep the existing
keyboard commands. Automatic switching uses local day/night (07:00–19:00), macOS appearance, or your own schedule.
Pick a default transition, a random set, or an override for each `from > to` pair. Esc or **skip** ends one at once;
a crashing or stuck transition is removed after ten seconds and the destination remains available.

Settings › **Extensions** lists your browser extensions. Open **Requested access** to review
the sites, page scripts and browser permissions in an extension's manifest. Some features
may be unavailable in Epoch. You can pin an enabled extension to the toolbar, open its
options when available or turn it off. **Browse Chrome Web Store** opens the store in a
new tab. **Developer tools** contains **Load unpacked extension…** for local folders.

The **Plugins** section on that page shows your shared library. In **Developer tools**,
**Load unpacked plugin…** chooses a directory with `epoch-plugin.json` (or legacy `dot-plugin.json`).
Epoch watches it. Themes/skins are validated data/CSS and update live with undo. Background/transition code changes
wait for a separate sandboxed **preview**, then **Apply** or **Discard**. The last ten versions are kept separately
for each profile; any can be restored. **Remove** moves the library entry to the macOS Trash and leaves an unpacked
source folder alone. Settings and the old Start page panel both control the wrapped Road plugin. Its extra commands
stay hidden unless **Show in bar** is on.

Plugins can draw canvas, WebGL, SVG, video or HTML/CSS, but cannot read browser data, call IPC/Node, reach other
profiles, or use the network. Their only browser API is `epochPlugin.ready/done/getContext/onContext/settings/onSettings/log` (with legacy `dotPlugin` alias),
plus `openDashboard(name)`, which Epoch honours only for a start-page background right after a real click and only for
one of your own dashboards. Requested sound needs the owner's switch; interactive controls can also be switched off.
The bundled transitions are the Hong Kong street (the default), Fade (0.4 s) and Epoch dissolve (about 1.5 s), which
makes dots from space names without reading page pictures.

## Login vault

When you sign in on a page, Epoch offers to save the login except on payment forms. Epoch uses your operating system’s
protected storage. In Settings → Passwords you can list or delete logins. On a Mac with Touch ID available, you can
also reveal a password, transfer logins to 1Password or export a CSV. Each of these actions requires confirmation.
If Touch ID becomes unavailable, you can still review previous password checks and turn off **Re-check weekly**.
The `login(site)` tool lets Epoch fill a saved login without sending the password to the AI. It reports the username
or why it failed. Card and address autofill is separate. Full card numbers stay out of AI requests. If the
1Password command-line tool `op` is installed and you turn it on in settings, Epoch can ask 1Password for a login instead
(you approve it in 1Password); the same rule holds.

After a rejected Google sign-in on Mac, **Review Google sign-in from Chrome…** shows the source and destination.
Choosing **Import** brings Google, Gmail and YouTube sign-ins from Chrome’s Default profile to every space in the
named Epoch profile. **Cancel** or Escape leaves them alone. Switching tabs or reloading the page cancels a pending review.

## Import and bookmarks

`/import` opens the trusted import controls. Choose a source browser/profile and a target Epoch profile.
Chromium sources include Chrome, Brave, Edge, Arc, Helium, Vivaldi and Comet; Safari has a separate importer.
Select only the categories you want: passwords, bookmarks, history, cookies, addresses, cards,
search engines or extensions where the source supports them. Cookies/cards are separate opt-ins;
session-only cookies have their own option. Previews never show passwords or full card numbers.
Epoch reads disposable source copies and leaves the original browser unchanged. Encrypted Chromium data
can require owner approval to read that browser’s Safe Storage key. Safari may require macOS file access.
On Windows the browser preview offers Chrome and Edge bookmarks and history. For passwords use a CSV export.
In **From a file**, choose or drop password CSV and bookmark HTML exports, up to 20 files at a time
and 20 MB per file. Review the counts and select **Import** on each file you want.
Read the summary for failures, copy a counts-only report if needed, then select **Done** to close the tab.
Browser imports stop at 10,000 bookmarks, 10,000 passwords and 50,000 history entries.
When the source has more, the preview shows the limit and the result says **Partial import**.

⌘D bookmarks the page. Press it again to remove the bookmark. If the page is in several folders, choose which copy to remove.
Search by folder, page title or address in the bar or with `/bookmarks [words]`. Turn on the bookmarks bar in Settings.

Use `/history [words]` for visits across this profile. Bookmarks stay in the current space.
Both panels let you edit the search in place. Move through results with the arrows and open one with Enter.
Use Page Up and Page Down or the buttons beside the count to see older results.

## Use Epoch from Claude Code, Claude Desktop or Codex (MCP)

Outside agents reach Epoch through a small bridge program that talks to the running Epoch over a private local socket.
Add it to Claude Code once, for every project folder (`--scope user`):

```sh
claude mcp add --scope user epoch -- node /absolute/path/to/epoch/app/bin/epoch-mcp.js --name claude-code
# packaged app:
claude mcp add --scope user epoch -- node "/Applications/Epoch Browser.app/Contents/Resources/app.asar.unpacked/bin/epoch-mcp.js" --name claude-code
```

Claude Code can start before Epoch: the bridge answers Claude Code's handshake itself, and a tool call made while Epoch is
closed says "open Epoch" instead of breaking the connection. The agent's first tool call shows an approval card in Epoch's
bar; the name on it is the one the program gave itself, so allow only what you just started. A card left unanswered is
asked again on the next call (it is not a "no"). After you allow it, the bridge keeps its own token in
`~/.config/epoch/mcp/claude-code.token`, and each site it signs in to with `login` asks you once more. A second Claude
Code session under the same name gets its own approval and never locks out the first. Settings → outside agents lists
approved agents and revokes them (a revoke cuts a live connection at once). Tools include `ghost_open`, `ghost_list`, `ghost_navigate`, `ghost_read`, `ghost_click`,
`ghost_type`, `ghost_hover`, `ghost_press`, `ghost_scroll`, `ghost_wait`, `ghost_screenshot`, `ghost_close` and `login`.
An agent can click a point in its own screenshot, so icons, images and videos work too. An outside agent never sees
passwords, keys, the vault or your history, cannot type or press keys in password or card fields, and cannot press pay or
buy buttons. It asks you once per connection before it opens a site you marked **Always ask**.

Claude Desktop and Codex use the same bridge. Claude Desktop starts programs without your shell's `PATH`, so give the
full path that `which node` prints. In Claude Desktop's `claude_desktop_config.json`:

```json
{ "mcpServers": { "epoch": { "command": "/opt/homebrew/bin/node",
  "args": ["/Applications/Epoch Browser.app/Contents/Resources/app.asar.unpacked/bin/epoch-mcp.js", "--name", "claude-desktop"] } } }
```

```sh
codex mcp add epoch -- node "/Applications/Epoch Browser.app/Contents/Resources/app.asar.unpacked/bin/epoch-mcp.js" --name codex
```

To make Google Flow videos from chat, sign in to Google in Epoch first and ask, for example, "make an 8-second 16:9 Flow
video of a paper boat in the rain". The agent works in a ghost tab you can watch, spends your Flow credits only on
what you asked for, and each download asks you to save it to your Downloads folder.

Select text on a web page and choose **Add to note** to keep it with its source. In Notes, paste or drop an image to add it to the document. **More** offers PDF and Markdown export; **Markdown with images** saves a folder containing the document and its images.

Settings › AI › AI features hides and disables model features across profiles. Turn it on to show them again. Saved chats, keys and settings remain. While it is off, searches on Google, Bing, DuckDuckGo and Brave Search open their pages without AI answers. Google shows its Web results.

## Music visualizer

Choose **View › Visualizer** or press **⌥⌘V** to follow the latest playing tab.
Choose **Visualize** in **Find tabs › Audio**, the sidebar player or a web tab’s
speaker menu. The visualizer opens full screen pinned to that tab in its own window. Click
the speaker icon to toggle mute.
Run `/visualize` on a web tab to pin it, or `/visualize mic` to listen to the room.
Add a design name, as in `/visualize tunnel` or `/visualize mic vinyl`. Use the
left and right arrows to switch designs and up and down arrows to change palette.
Move the pointer to show the overlay controls. Press **Esc** to close the full-screen overlay.

While music plays, the playing tab’s dot pulses. With Home background enabled,
the visualizer replaces Dotted Home’s artwork while keeping its content usable.
The artwork returns as the visualizer fades over five seconds. Leave the full-screen visualizer to move it
into a mini window. Click the artwork to return to the original tab and window,
or close it with **×** or the visualizer shortcut. The newest mini replaces
the previous one. Automatic artwork fades when playback stops.

Run `/visualize pip` or `/visualize pip tunnel` to pin the current web tab in
picture in picture. Choose **Picture in picture** from a tab’s speaker menu
or use the **PiP** button in the full-screen visualizer. The panel stays open
across tabs, windows, apps and Spaces, and shows idle artwork during a pause.
It works with automatic **Mini window** off. Click the artwork to return to
the source tab, or click **×** to close it. Closing the source tab or window,
or navigating the source to another document, also closes it.

To import an ElevenLabs key, use Settings › AI › **Import keys from a file…**
with either `ELEVENLABS_API_KEY` or `XI_API_KEY` in the .env file. Settings ›
Visualizer shows when the key is saved.

Open Settings › **Visualizer** to change the design, palette, intensity and
placements, or save an ElevenLabs key. In the full visualizer, press **G**
to browse the ten designs or jump straight to any of the eight Paradox acts.
Play music in a regular tab. With automatic lyrics off, press **L** or click
**Find lyrics** to look up just this song. Edit the song or artist and choose
**Search LRCLIB**, or choose **Open file…**. Nothing goes to the catalogue
until you search. This mode skips AI, audio clips and saved choices. Turn off
the lyrics switch to clear the words, or let the next song clear them.

Turn on **Automatic lyrics for this profile** in the toolbar to look up
music as it plays in any design. Home offers **Turn on lyrics** when the
switch is off and **Show lyrics** when it’s on. Both open your chosen design
pinned to the playing tab. Before turning on automatic lyrics, check which
services are named on the switch or in the Home offer.

With automatic lyrics on, press **L** to read along. **Find lyrics** lets you search for another
recording by song or artist. Compare album, length and word or line timing.
For versions with the same title and artist on different albums, the list
shows how much longer or shorter each recording is than the player.
Epoch looks for the full set of performers before using a partial credit. If
several collaborations match the same title, press **L** to choose one.
If the video channel is getting in the way, **Search title only** retries a
miss without the artist. You choose the recording to use.
Changing the query clears previous results. With automatic lyrics on,
your choice normally lasts for this profile’s session.
If Epoch knows the source title and duration, **Remember** saves a catalogue
ID and a hash of the source details in this profile. That ID can identify the
recording. With Lyrics on, the same source can retrieve it by ID next time.
Select **Saved** to forget the choice, or **Forget & use detected** to return
to automatic matching. Settings › Looks › Visualizer lets you **Forget all**
saved versions in the current profile. Existing backups stay unchanged.
**Open file…** reads a local .lrc or .txt file up to 256 KB for this song.
Epoch keeps its contents local.

On a pinned tab, select a timed line to jump to it if the player supports
seeking. To adjust the timing instead, choose **Set timing** and select the
line you hear. **Reset** clears the adjustment. Use **[** and **]** for small
changes. Scroll to read ahead, then choose **Follow** to catch up. Escape
closes the reader or gallery first.

Automatic lookup sends the song title, artist, album and duration to LRCLIB. Tab lookup
works with AI features off. An optional **Song lookup** model can use the
media title, artist, album and duration to retry a miss. When LRCLIB has no lyrics, Epoch can send short
clips from a pinned tab to ElevenLabs if AI is on and a key is saved. When a
music video runs longer or shorter than the lyrics, Epoch sends up to three clips
to find where the lyrics sit and remembers it for that video. **Resync** in the
bottom-left label, or the R key, fixes the lyrics from where you are.
Microphone lyrics use ElevenLabs and require turning on **Lyrics** for each
mic session. Epoch pauses clips during calls on the pinned tab. Mic lyrics pause
during silence, calls or audible Epoch playback, including visualizer PiP.
Lyrics are unavailable in private windows. Transcribed minutes and estimated
charges appear in Settings › Usage › **Spending**.

Unset placements follow macOS Reduce motion, which also softens the
full-screen effects.
