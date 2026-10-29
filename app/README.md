# Dot browser (pass D1)

A small desktop web browser whose home screen is the dot-art road scene (`../road.html`). It is built on
Electron, which packages Chromium (Google Chrome's engine) inside a desktop app. The top bar has two rows: the
space and tabs on top, and one full-width, terminal-style bar below. Idle, the bar shows the page's address (the
host bright, so a look-alike address stands out); click it and the whole address is selected, so typing replaces it
with a search, a new address or a `/` command, and a second click places the caret to edit the address. An optional AI agent can
answer questions about the page you are on (`/ask`, `/tldr`) and carry out small tasks on it (`/do`).

The third pass adds the everyday browser parts: history and address suggestions, find in page, zoom, a page
right-click menu, reopening closed tabs, friendly error pages, downloads and site permissions that always ask
first, a bundled tracker blocker, four separate spaces, a settings page, more AI providers (including Ollama on
your own machine) and a packaged Mac app.

The fourth pass is the AI pass. The AI now runs on API keys only, in a **Free** or **Paid** mode with spending
counters and caps. There is a chat beside the page (or in its own tab), and AIs that use the browser work in **ghost
tabs**: hidden tabs you can always watch, stop or take over. Dot keeps its own encrypted **login vault**, imports from
Chrome-family browsers, has **bookmarks**, and outside agents such as Claude Code can drive ghost tabs through a local
**MCP** bridge (MCP, the Model Context Protocol, is the standard way AI agents call tools).

Pass 4.5 adds **browser profiles** (separate identities such as Work and Personal, each in its own window, with
your existing data moved safely into the first one), **taking over from an agent** without confusing it (pause, see,
hand back), a **search-first** bar, and start-page commands that stay out of the `/` menu until you ask for them.

The front-screen pass changes how the agent drives the browser: chat, Ask mode and `/do` now work on the **visible**
browser, so you see every step. "open youtube", "search for X" or "go to my work dashboard" happen at once, with no
model call. Using the agent's tab yourself (a click, a scroll, typing) pauses it, with **Hand back** in the chat and the
bar. Ghost tabs are now optional in chat: turn on **Background**, or say Yes when the agent asks to work in background tabs.

Pass 4.6 fixes what the first run with real keys found: OpenCode requests now carry the conversation header OpenCode
requires, spend counts what each call is worth by the provider's own report (and says "plan" when your subscription
paid), long agent tasks get a 100-step cap that pauses instead of stopping, with check-ins along the way, Command Code's
prices are read from the right page, free models only ever say "Free", and the start-page panel and ghost panel read
more clearly.

Pass 5a makes **looks and art local plugins**. Settings › Looks picks a theme, skins, background, bar position,
vertical tabs and automatic theme rules. Settings › Plugins loads unpacked folders, generates their settings,
previews code changes and restores versions. The library is shared, while enabled flags, edits and settings belong
to each profile. No marketplace or network installs. The original road and car files are untouched.

Pass D1 adds the everyday parts people expect from a daily browser: **picture in picture** (a playing video pops
out into a small always-on-top window, by hand or by itself when you switch tabs), **incognito windows** that keep
nothing, **split view** (two tabs side by side), **PDFs** in the tab with **print** and **save as PDF**, **spelling**
suggestions in web forms, and a full **ad and tracker blocker** built on the filter lists other browsers use.

How the pieces fit, what each file owns and the full message contract are in `ARCHITECTURE.md` (section 14 for
pass 3, section 16 for pass 4, section 17 for pass 4.5, section 18 for pass 4.6, section 19 for pass 5a, section 20 for pass 5b, section 21 for pass 5c, section 24 for the street start page, section 25 for pass D1, section 26 for the front-screen pass, section 27 for the tab pass, section 28 for full screen).

## Skills and the lab

Chat and `/do` load app knowledge on demand through `use_skill` and `skill_call`. The tool list stays fixed. The
built-in browsing, settings, looks, dashboards, watch, lab, bookmarks/history and logins skills are read-only.
Settings › Skills lists them and lets you approve individual declared APIs for owner plugins. Updating a plugin
invalidates those approvals. Unused instructions stay out of the conversation.

Turn on **Lab** in the chat composer or agent panel, or use `/lab <task>`. The agent can also ask **Use the lab for
this? Yes / No**. `/files` opens the lab panel: jobs, cost, command log, Stop all, Pause the agent / Show the agent what I do, and Files. Workspaces
belong to the profile at `Workspaces/<name>`, default `main`. Files opens text, CSV, JSON and images in Dot, saves
text edits, creates files and moves deletions to Trash. Export requires Yes and a Save dialog.

JavaScript uses `await workspace.read(path)`, `await workspace.write(path,text)` and a JSON return value. Python uses
`/workspace` and a final expression; pinned Pyodide 0.29.3 is bundled for offline startup. Jobs have fresh memory,
a 30-second wall limit, bounded memory/output and a kill switch. Workspace files persist. Commands run automatically
under macOS sandbox-exec with a scrubbed environment and a private job workspace; there is no unsandboxed fallback.
Successful validated files replace the workspace, while failures or concurrent owner changes preserve the old files.
Public networking is on; local web endpoints need a separate Yes. See the security limits below.

In Files, select a script and choose **Use as a computed widget**. Yes approves a stat/chart/table/list widget for
that script hash. Changing the script needs a new approval. JavaScript/Python return kit JSON; commands print it.
Refresh is manual by default or scheduled while the profile window is open. Last good data survives a failure.
Local execution has no model charge; the agent's reasoning uses the existing spending/step caps.

The leading bar icon switches **Search** and **Ask**. Search is the default; the mode is saved per profile.
In Ask, clicking into the bar gives an empty `Ask Dot…` prompt and plain words stream a reply in the chat panel;
idle, the bar still shows the address, with the icon in the accent colour. Addresses still open directly and `/`
still opens commands. ⌘L selects the address in either mode.
The commands skill can find all browser, dashboard and enabled plugin/skill commands, including hidden start-page
commands. Changes retain Yes/No cards. Key entry, key clearing and imports are owner-only.

Measured default request fixtures: plain chat **2,244 → 1,572 UTF-8 bytes**; `/do` **5,461 → 1,723 bytes**. These
include the fixed tools and exclude HTTP headers, keys and attached page content; they are not token counts.
Architecture section 21 gives the complete contract, changed-file map and native probes.

## Dashboards and widgets

`/work`, `/personal` and `/studio` are saved dashboards for this profile. `/home` returns to the start page.
`/dash new Reading desk` creates an empty dashboard; `/reading-desk` opens it from any tab. Dashboard commands always
appear in the `/` menu. **Change with chat** opens the side panel with this dashboard attached. Ask to add,
remove, move or resize widgets, rename the dashboard or change its background. **Undo** restores a prior
configuration (up to ten). Revision checks prevent a stale edit replacing a newer refresh.

Every widget needs a real source: an AI recipe, a `/watch` selection, an approved Lab script, Dot's history,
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
Passwords, one-time codes, payment fields and sensitive containers are refused. Dot saves CSS, stable attributes,
a nearby text anchor and the value pattern. Checks use a hidden ghost with the **original space's login session**;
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

`/dash your goal` asks AI to build a dashboard of kit widgets. For comparison, research, tracking or list findings,
chat and `/do` offer **Make a dashboard from this?** with **Yes / No** only for structured lists/tables, figures or schedules. Refusals, questions, failed tools, tab lists and dashboard chat never offer it; nothing is created before Yes.

Chat and Settings › **Dashboards & widgets** can save reusable widget types: named input fields, a kit renderer, a look, a Lab script and a refresh schedule. Lab Yes approves the code; new instances reference the saved type and run only after Accept. Types stay in this profile and Settings can delete them. Enabled plugins can supply validated types, with Lab approval on first use.
Settings › **Dashboards & widgets** controls default intervals, model, watch notifications and **Pause all**, and lists
watches/recipes with their schedule, last check and monthly estimate. Everything is per profile. Checks run only
while that profile's window is open, with one widget task at a time; closing it aborts work. There is no closed-app
helper or catch-up backlog.

Controls, headings, menus and placeholders use sentence case. Commands, URLs, model IDs and user content keep
their spelling. Settings and panels omit introductory prose; short hints remain for units, hidden controls,
import approval and actions that affect saved data.

Widget content can scroll while its actions stay visible. Minimum card heights and grid packing prevent controls
from being cut off or cards from overlapping. Chat edits use a 12-column grid. The dark/light kit screenshots
capture the full scrollable dashboard at the stated viewport width, with every control present.

## Run it

Needs Node 22.12 or newer. macOS is the only tested platform.

```sh
cd app
npm install
npm start
```

The Electron npm package fetches its app binary (about 270 MB) the first time it runs, not during
`npm install`. Expect the first `npm start` to pause while that downloads.

## Build the Mac app

```sh
npm run dist
```

This draws the dotted icon, then uses electron-builder (the tool that packages an Electron project into a Mac app)
to write a signed `dist/mac-arm64/Dot.app` (`dist/mac/` on Intel) and `dist/Dot-0.1.0-<arch>.dmg`. A valid Developer ID
Application signing identity must be available; packaging fails rather than silently producing an unsigned app.
Use the same identity for updates so macOS recognizes Dot when it accesses the Keychain for encrypted cookies and
saved keys. Notarization is a separate distribution step. The packaged app keeps its own data in
`~/Library/Application Support/Dot`, apart from `npm start`.

Geist and Geist Mono are bundled locally for the shell and internal pages, so a slow or unavailable font service
cannot delay browser controls or settings. Their Open Font License is included in `pages/fonts/OFL.txt`.

The packaged app is locked down with Electron fuses (switches baked into the app file): it cannot be started as
plain Node (`ELECTRON_RUN_AS_NODE`), ignores `NODE_OPTIONS` and `--inspect`, loads its code only from its own
`app.asar` and checks that file has not been edited, and encrypts cookies on disk with a key in the Keychain. So
another program running as you cannot borrow Dot to read stored keys or cookies.

## Profiles

A **profile** is a whole browser identity: its own passwords, history, bookmarks, chats, settings (Free or Paid
included), start-page settings, approved outside agents, open tabs and cookies. Each open profile has its own window,
and several can be open at once. The small coloured name at the right end of the top row is this window's profile;
click it to switch to another (its window opens or comes forward), make a new one, or manage them in Settings ›
Profiles (rename, recolour, delete, which moves the profile's folder to the macOS Trash). AI keys, the local plugin library and the downloads folder are shared by every profile; a profile can use a key of its own instead
("Use a key just for this profile" in Settings › AI keys). The whole-browser spending cap counts every profile
together, and the usage view shows each profile's share. A profile can be locked with Touch ID (off by default): its
window then asks before it opens. It is a privacy lock, not encryption.

`npm start -- --profile=<id>` (or the packaged app with `--profile=<id>`) opens that profile's window. Only the
last-used profile opens at launch.

**Your existing data.** The first launch of this version moves what earlier versions saved into the first profile,
called **main**, with its four spaces, tabs, settings, history, bookmarks, logins, chats, keys and cookies. It copies
each file, checks the copy byte for byte, switches over in one step, and then keeps the originals in a dated
`Backup-4.5-<date>` folder inside the app's data folder. Only one launch does this at a time. If anything fails
before the switch, nothing is changed and Dot says so and quits; the next launch tries again. After the switch a
launch never fails: an original that cannot be moved into the backup yet stays where it is and is moved next time,
and a file Dot cannot read at all (wrong permissions) is left in place while that store starts fresh, and you are
told. It never runs twice. If you open an older Dot on the same data afterwards, whatever it saves is kept in a dated
`Backup-4.5-late-<date>` folder (or, when it only changed an original before the backup was made, carried into main)
and Dot tells you once. Deleting the main profile also sends those backup folders to the Trash, since they hold its
old passwords and chats.

## Spaces

A profile holds spaces: each has its own tabs, history and cookies, so being signed in somewhere in one does not
carry over to another. A new profile starts with one space, **home**; the migrated profile keeps **home**, **work**,
**personal** and **studio**. `/space new <name>` adds one, `/space rename <name>` renames the current one (Settings ›
Profiles has the same). The space name sits at the left of the tab row; click it to switch, or `/space <name>`.
`/work`, `/personal` and `/studio` open dashboards. Use `/space work` to switch browser spaces.
Two profiles' spaces never share cookies, even when they have the same name.

## Tabs

- **Drag to reorder** in the tab row or the vertical tab rail. Drop a tab inside a group to add it, drag a group's
  edge tab outward to take it out, or drop it on a collapsed group's label to add it at the end. Drag a group's label
  to move the whole group. Pinned tabs reorder among themselves only. With a split on screen, drag a tab from the tab
  row down onto a pane to show it on that side, or drag one side's tab across the other to swap them. Esc cancels a
  drag. Without a mouse, the tab's right-click menu has **Move left** and **Move right**.
- **Groups**, as in Chrome: right-click a tab › **Add to new group** (then type its name) or **Add to group ›**. The
  label before the group's tabs shows its colour and name; click it to collapse or expand. Right-click the label for
  **Rename…**, **Colour ›**, **New tab in group**, **Ungroup**, **Close group** and **Move group to new window**.
  Groups belong to one space and come back after a relaunch.
- **Pinned tabs** (right-click › **Pin tab**) are small icons at the start of the row, or at the top of the rail. They
  stay through a relaunch, and **Close other tabs** and **Close tabs to the right** never close them. In a long row
  they stay in sight while the rest scrolls; a mouse wheel scrolls the row sideways, and a soft fade shows there are
  more tabs past an end. A tab dragged to an end and held there keeps the row scrolling.
- **Tab search**: the arrow button after **+**, or `/tabs [words]`, lists every tab of this window (title, address,
  group, and the space when it is another one). Type to filter, then press Enter to switch; a collapsed group opens.
  The bar's **Switch to tab** suggestions are still there.
- **The tab's menu** also has **Reload**, **Duplicate** (with its back and forward history), **Mute tab**, **Close
  other tabs**, **Close tabs to the right** and **Move to new window**. One ⌘⇧T brings back everything **Close other
  tabs**, **Close tabs to the right** or **Close group** closed, each tab in its place and in its group. A moved page keeps its state, history, sound
  and picture in picture. It opens a second window of the same profile, never another profile's, and never from or
  into an incognito window.
- **Sound**: a tab playing audio shows a speaker; click it to mute or unmute without switching to the tab. A muted
  tab shows a crossed speaker. Mute lasts while the tab is open and is not saved.
- The agent can use the same commands (`/group youtube` for "group my youtube tabs", `/pin`) in the window it started
  in, even after you move to another one. Before it closes tabs it asks, and the card says how many close. Moving a
  tab to a new window is yours only, as opening an incognito window is.

## Your tabs come back

The browser remembers which tabs are open in each space, in their order, with their pins and groups (a collapsed
group stays collapsed), which one is active in each, which space you are in, and the profile's other windows, and
reopens all of it next time, up to 500 tabs per space. It saves about a second and a half after every change (and
again when the window closes), so a crash or a force quit keeps your tabs too. On relaunch only each space's active tab
loads; the others load when you first open them, and until then show the title your history kept for them, so tab
search finds them by title. It stores only the
addresses, in `session.json` inside the app's data folder, readable only by you. No titles, form data, cookies or
page content, and never the settings page. If the file is missing or damaged, the browser starts with one home tab.

## Browsing

- **Address suggestions.** While you type in the bar, a list of up to eight rows hangs below it: what you typed (a
  search or the address itself), open tabs that match (**Switch to tab**; never the tab you are on), then your
  bookmarks and this space's history. Pages are ranked the way other browsers do it: a site whose name starts with
  what you typed comes first, then pages where your words start a word in the title or address, then pages that
  merely contain them; every word must match. Within that, pages you visit often and recently win, a visit you typed
  or picked in the bar counts four times a link click, the weight of a visit halves each month, and bookmarks get a
  boost. A site's many pages take at most three rows while other sites are waiting. History imported from another
  browser counts with its own visit counts and dates.
- **Inline completion.** When what you type starts a site you have visited (`git` → `github.com`) or a page's
  address (`github.com/ant` → the page), the bar completes it with the rest selected: keep typing to narrow it,
  Backspace or Delete removes it, Enter opens it. A paste or text with spaces is never completed. ↑ ↓ pick a row,
  Enter opens it, Shift+Delete removes the highlighted history row from history, Esc puts the address back and leaves
  the bar (so does clicking away). Focusing an empty bar (the start page, a new tab) lists your most visited sites. In
  Ask mode only a typed address gets suggestions; text starting with `/` lists commands. A blocked address stays in
  the bar with the reason beside it, so it can be fixed. After Enter the keyboard goes to the page, so space and the
  arrow keys scroll it. Everything is computed on this Mac from an in-memory index (no search-engine suggestions are
  fetched); with 50 000 pages a list takes under one frame.
- **Pop-ups.** A page may open a new tab only right after you click or press a key in it, one tab per click. The
  new tab keeps its link to the page that opened it, so "sign in with …" and payment pop-ups work.
- **Leaving a page with unsaved changes.** If a page asks to keep you (a half-written message), a small macOS sheet
  asks "Leave …?" before the address bar, back or reload take it away.
- **History.** Only web pages (http and https) are recorded, per space, without the `#` part. `/history` lists the
  latest, `/history <words>` searches; click a row to open it, × deletes it. It lives in `history.json` (up to
  50 000 pages).
- **Find in page.** ⌘F turns the command box into a find field with a `3/12` count and ‹ › buttons. Enter goes
  to the next match, Shift+Enter to the previous one, Esc closes it.
- **Zoom.** ⌘+ ⌘- ⌘0. The zoom is remembered per site; a `110%` badge appears at the right of the bar, and clicking it
  resets to 100 %.
- **Right-click menu.** Spelling suggestions on a misspelled word, open link in new tab, copy link, save image (asks
  first, like any download), copy, paste, picture in picture on a video, print, save as PDF and inspect element,
  showing only what applies.
- **Reopen a closed tab.** ⌘⇧T, up to the last 25, in the space it came from.
- **Developer tools.** ⌘⌥I opens them for the page in their own window (never for the bar itself).
- **Error pages.** A page that cannot load shows a calm dot-style page that says why: offline, the address could
  not be found, the connection is not private, the tab stopped working, or it simply did not load. ⌘R or
  "try again" retries. A certificate error has no way past it; the only button is "go back".

## Downloads and site permissions always ask

- **Downloads.** Every download stops at a card in the command row: `example.com wants to save “report.pdf” ·
  2.3 MB`, with **save to Downloads** and **cancel**. Nothing lands in your folder until you choose save; until
  then the file waits in a private staging folder, and cancel (or no answer within 60 seconds) deletes it. An
  existing file is never overwritten (`report (1).pdf`). A `↓ 42%` chip shows progress; `/downloads` lists this
  run's downloads with cancel, open and show in Finder. Scripts, installers, profiles, web pages and other risky
  file types are shown in Finder rather than opened. Every saved file is marked as downloaded (the macOS
  quarantine flag), so Gatekeeper checks it when it is opened; if the mark cannot be set, the download fails rather
  than land unchecked. File names lose invisible direction-changing characters, so a name like `invoice` + a
  right-to-left mark + `fdp.app` cannot pose as a PDF. A tab opened only to download a file closes once the
  download starts, as in Chrome.
- **Permissions.** Camera, microphone, location, notifications, clipboard reading, MIDI and screen sharing ask
  with **allow once**, **always allow** or **deny**. "Always" and "deny" are remembered per site; "once" lasts while
  that tab stays on that site. Screen sharing offers only **allow once** and **deny** and asks every time.
  Full screen and copying to the clipboard are allowed without asking. Everything else (USB, serial, HID,
  pointer lock and so on) is refused without asking, as is any request from a plain-http site other than this
  computer, or from an embedded frame of another site. The settings page lists and revokes decisions.
- **Esc** on a card picks its safe choice (cancel or deny). A card ignores clicks for its first half second, so a
  double-click on one card can never answer the next card that slides into its place. Each card's 60 seconds start
  when it is on screen, not while it waits behind another.
- **Client certificates.** A site asking for an identity certificate never gets one: Dot answers with none.

## Ad and tracker blocking

Dot blocks ads and trackers with Ghostery's open-source engine (`@ghostery/adblocker-electron`, the one library
added in pass D1) and the same filter lists uBlock Origin uses: EasyList, EasyPrivacy and four uBlock lists (filters,
privacy, unbreak, quick fixes), plus Dot's own list of about 300 tracker hosts (`data/blocklist.txt`). The lists ship
inside the app (`adblock-lists/`), so blocking works offline from the first start. While Dot is open it checks every
hour and fetches fresh lists once they are a week old (https only, no cookies sent, from the lists' own servers);
the result is kept once for the whole install in `Shared/adblock/`, shared by every profile. Any failed update keeps
the lists you have and tries again six hours later. **Settings › Blocking › Update now** fetches them at once.

- **What is blocked.** Requests the lists name, in every profile and in incognito windows. A page itself is never
  blocked, and neither is anything on a sign-in, single sign-on, captcha or payment page or host (Google, Apple and
  Microsoft sign-in, GitHub's sign-in pages, Okta, Auth0, reCAPTCHA, hCaptcha, Cloudflare's challenge, Stripe,
  PayPal, Braintree, Adyen, Klarna), and neither are the bot and fraud checks sign-in and checkout pages run (DataDome,
  PerimeterX, Sift, FingerprintJS, Forter, Riskified, ThreatMetrix, Kount), so blocking never breaks a login or a
  payment. The lists now also decide about a site's own requests (before pass D1, a site's own requests were never
  blocked). A page the lists allow as a whole (`$document` rules, such as the advertising opt-out pages) gets nothing
  blocked or hidden. Where uBlock would swap a script for a harmless stand-in, Dot has no stand-ins, so it lets that
  request through unless another rule blocks it outright.
- **Leftover ad boxes are hidden.** When a page loads, Dot adds the lists' hiding rules for it (each one is only ever
  `display: none`). The lists' scripts and restyling rules are never used, so list text can never run code in a page
  or read what you type through crafted styles.
- **The shield.** Every web page shows `⦸` in the bar, with the count when something was blocked (`⦸ 12`) and
  `⦸ off` where blocking is off. Click it for the count, **Don't block on this site** (the page reloads with nothing
  blocked) and when the lists were last updated. `/block` flips the same switch. Settings can turn blocking off
  everywhere and lists the exceptions; exceptions belong to each profile.
- **Refreshing the shipped lists** before a release is by hand: `node blocker.js --refresh-shipped` (the network).
  EasyList and EasyPrivacy are licensed GPLv3 or CC BY-SA 3.0, the uBlock lists GPLv3; they ship as data with their
  headers intact.

## Picture in picture

When the tab you are on plays a video (at least 320 × 180, so not a thumbnail or a small clip), a small
picture-in-picture button appears at the right of the bar. Click it (or `/pip`, or right-click the video) and the
video floats in Chromium's own always-on-top window, with play and pause and a button back to the tab; the tab shows
the same small mark in the strip. Click again to bring it back.

**Automatic:** switch away from a tab whose video is playing with sound (another tab, another space, ⌘T) and the video
pops out by itself; come back and it returns to the page. It only does this on a page you have clicked or typed in,
and never for a muted background video. A video you popped out by hand stays out when you come back, as in Chrome.
Settings › Browsing › **Picture in picture** turns the automatic part off (per profile). Only one video floats at a
time. It works with any `<video>` on a page (the players of YouTube, Vimeo and Twitch are built on one; the tests use
local fixture pages only). A video inside another site's embedded frame (a YouTube embed on a news page) pops out from
its own right-click menu; the button says "right-click the video to pop it out" there, and the automatic part leaves
it alone.

Popping a video out needs a click signal, and the page sees that signal as one of yours (for a few seconds it may
open a pop-up, and it may ask before you leave). So Dot hands it only to the page you are on, only after you have used
that page, and never to another site's frame inside it, which could otherwise send the whole tab somewhere else.
Sites that use the newer Document Picture-in-Picture (a whole small page, as video-call sites do) can use it
themselves; Dot's own button always pops out the video.

## Incognito windows

**New incognito window** (the app menu, the profile badge's menu or `/incognito`) opens a window with a dark violet
tint over the bar and `incognito` where the profile name was. One per profile: asking again brings it forward.

- **Nothing is kept.** Its cookies, cache and site data live in memory only, and closing the window wipes them. It
  records no history, no session to restore, no suggestions, no chats; nothing of it is written to disk.
- **Downloads** still go to your Downloads folder, as in Chrome. **Bookmarks** you make there go to your profile.
- **AI is off** in an incognito window: the agent, chat, ghost tabs and AI dashboards say "AI is off in this
  window". The badge menu's **AI in this window** turns it on for that window until it closes. Outside agents never
  reach it.
- Your look, start page and art, ad blocking and spelling work as usual (spelling without **Add to dictionary**).
  Settings opens in your profile's own window, and its spelling, picture-in-picture, blocking and search choices
  reach the open incognito window at once. Dot's own pages there (settings, dashboards, chat) also keep their data in
  that window's memory. Anything that would change your profile from there (keys, logins, plugins, profiles, spaces,
  clearing data, the downloads folder) is refused with "not in an incognito window".

## Split view

Two tabs side by side in one window: `/split` splits the current tab with the one you used last (`/split 3` or
`/split github` picks one), or right-click a tab › **Split with…**. The bar, back and forward, find, zoom, `/block`,
print and picture in picture all act on the side you last clicked in; a thin accent line under the bar marks it. Drag
the divider to resize (double-click puts it back in the middle); each side keeps at least 240 px. The tab's
right-click menu also has **Swap sides** and **Leave split**. Closing one side lets the other fill the window. The
pair shows as one joined group in the strip, works with vertical tabs, the bottom bar and the chat panel, and comes
back after a relaunch.

## Full screen

**A video's full screen** (YouTube's button, F on a player, any page's own full screen) takes the whole screen: the
window goes into macOS full screen if it was not already, and the tab row, the bar, vertical tabs, the chat panel and
the other side of a split all step away. Esc, the page's own button or leaving macOS full screen brings everything
back as it was (the split and its focused side, the auto-hidden bar, where the page was scrolled), and the window
leaves full screen again if Dot entered it only for the video. Switching tabs, ⌘T or ⌘L ends it first, as in Chrome,
and so do collapsing the tab's group and moving the tab to a new window. Each window of a profile has its own full screen.
A card that cannot wait (the agent asking to confirm, a spending cap, a takeover request) ends it first too; any other
card waits behind the video. If the agent is working in that tab it pauses, as when you click there yourself. A video
you popped out into picture in picture comes back into the page when it goes full screen.

**The window's full screen** (the green button, View › **Enter full screen**, ⌃⌘F) keeps the address bar and tabs
visible in their normal positions. Vertical tabs stay beside the page, and ordinary auto-hide waits until the window
leaves full screen. An agent at work carries on with its working line in the bar. macOS shows the window buttons
in its own strip with the menu bar, so the bar drops their space.

## PDFs, printing and spelling

- **PDFs** open in Chromium's built-in viewer inside the tab, at their own address and in history. A PDF the site
  sends as a download still asks first, like any download.
- **Print** (⌘P, `/print` or the right-click menu of a page) opens the macOS print dialog for the page. **Save as
  PDF…** (the Page menu, `/pdf` or the right-click menu) asks where to save, in Downloads by default, named after the
  page (an untitled page after its host). On the start page or a Dot page the bar asks for a web page.
- **Spelling** in web forms uses macOS's own spellchecker: right-click an underlined word for up to five suggestions
  and **Add to dictionary**. Settings › Browsing › **Check spelling in web pages** turns it off.

## Settings

`/settings` (or the app menu's Page → Settings) opens `dot://settings` in a tab. Its sections: the search engine
(DuckDuckGo, Google, Brave, Kagi or your own https URL with `%s`), the downloads folder, **browsing** (automatic picture
in picture, check spelling, hide the bar in full screen), blocking with its filter lists and exceptions,
site permissions, **AI** (free or paid, the default model, and one row per provider with its key, an optional expiry
date, its model list with prices and a refresh button), **spending caps**, **plans & usage**, **chat** (how long chats
are kept), **ghost tabs**, **passwords** (the login vault), **bookmarks & import**, **outside agents**, clearing
browsing data (history, cookies and site data, cache; for one space or all, asked twice), and version numbers.
Settings are stored in `settings.json`.

The settings page is a local file with its own tiny bridge to the app; web pages never get it, and the AI agent
can never read or drive it.

## Looks and local plugins

Open Settings › **Looks** for Dot dark (the default), Dot light, Paper on the bar/tabs, or a different installed
background. Selections preview live. Top/bottom bar, auto-hide, vertical tabs and compact mode keep the existing
keyboard commands. Automatic switching uses local day/night (07:00–19:00), macOS appearance, or your own schedule.
Pick a default transition, a random set, or an override for each `from > to` pair. Esc or **skip** ends one at once;
a crashing or stuck transition is removed after ten seconds and the destination remains available.

Settings › **Plugins** shows a local shared library. **Load unpacked…** chooses a directory with `dot-plugin.json`;
Dot watches it. Themes/skins are validated data/CSS and update live with undo. Background/transition code changes
wait for a separate sandboxed **preview**, then **Apply** or **Discard**. The last ten versions are kept separately
for each profile; any can be restored. **Remove** moves the library entry to the macOS Trash and leaves an unpacked
source folder alone. Settings and the old Start page panel both control the wrapped Road plugin. Its extra commands
stay hidden unless **Show in bar** is on.

Plugins can draw canvas, WebGL, SVG, video or HTML/CSS, but cannot read browser data, call IPC/Node, reach other
profiles, or use the network. Their only browser API is `dotPlugin.ready/done/getContext/onContext/settings/onSettings/log`,
plus `openDashboard(name)`, which Dot honours only for a start-page background right after a real click and only for
one of your own dashboards. Requested sound needs the owner's switch; interactive controls can also be switched off.
The bundled transitions are the Hong Kong street (the default), Fade (0.4 s) and Dot dissolve (about 1.5 s), which
makes dots from space names without reading page pictures.

## The start page: a Hong Kong street

The default start page looks down a night street in Hong Kong drawn in dots. Neon frames on the roofs show the time
(in your Mac's 12- or 24-hour style), the date and the weather; your dashboards hang over the street as shop signs.
Hover one to light it up, click it to open that dashboard; `/work` and the other `/` commands still work from the bar.
Going to a dashboard flies down from that same view, turns to the shop with the dashboard's name, opens its glass
doors and walks you through into the light (about 9 seconds; Esc skips). `/home` fades back. With Reduce motion on in
macOS, the street stands still and the transition is a short fade. Road is still in Settings › Looks.

**Privacy: the weather is Dot's only call for the start page.** Settings › Start page has **Show weather** (on),
**City** (blank uses your time zone's city, worked out on your Mac) and **Units**. While a start page is open, Dot asks
[Open-Meteo](https://open-meteo.com) for the current weather at that city's coordinates at most every 30 minutes,
with no key, account or cookies; typing a city and pressing Find looks its name up there once. Nothing is sent while
Dot is closed or no street is on screen, and nothing at all when Show weather is off. The last reading is kept in
your profile folder for up to two hours; offline, the sign shows a dash.

AI live editing is on by default under Plugins. **`/look a softer orange accent`** uses the configured model to return
a checked JSON look patch; the existing usage ledger counts it under **look edits**. Chat and the agent also have a
`change_look` tool. Look edits apply live; code always needs preview and Apply. Every plugin has **Undo** and its
version list, and Looks has a separate configuration history. Turn the AI switch off to block model edits; your own
local theme/CSS edits still reload. Package format, limits and the exact security contract are in section 19 of
`ARCHITECTURE.md`.

## Turn on the AI

The AI uses API keys only (no command-line AI tools are run). It has two modes, set only in Settings › AI (typing
`/mode` in the bar just points there); in Free mode a quiet `Free` label sits beside the spend at the right of the bar.

- **Free** (the default) uses only free-tier providers with your own free keys, and only free models. Every cost
  shows `$0`. When a free tier is busy the answer says so politely (`Groq is rate-limiting the free tier · try again
  shortly`) instead of failing. Free providers: Google Gemini, Groq, Cerebras, Mistral, OpenRouter's `:free` models,
  and Ollama on your own computer (offered, never picked for you). GitHub Models is left out: GitHub retired it on
  30 July 2026.
- **Paid** lets you use any model from any provider you have a key for: Anthropic, OpenAI, OpenRouter, DeepSeek,
  OpenCode, Command Code, the free-tier ones above, or any OpenAI-compatible address (https, or http on this
  computer).

**Keys.** Add them in settings (one row per provider) or with `/key` in the command box. A key is encrypted with the
macOS Keychain and saved in the app's data folder; the app only ever says whether a key is set, never shows it back.
Each key is tied to the exact site it was saved for and requests never follow a redirect. A key can have an expiry
date: Dot warns 7 days before (a card in the bar and a macOS notification), and flags a key at once if the provider
rejects it. For Anthropic, `ANTHROPIC_API_KEY` in the environment wins over a stored key.

**Models and prices.** Adding a key fetches that provider's live model list; after that it changes only when you
press refresh (it is never fetched on a timer). A few recommended models are pinned on top. Prices come from the
provider when it publishes them (OpenRouter does); otherwise refresh asks a cheap model to read the provider's own
pricing page in a ghost tab (never its own memory), checks the numbers, and keeps them with the page address and the
date (for Command Code, its models page, then its pricing-limits page if the first has no prices). The lookup uses the
cheapest suitable model you have a key for. Anything else uses a small built-in table, shown as an estimate
(`≈$3 · ≈$15`, marked `Estimated`). A free model never shows a price at all, only "Free". You can set any price or
"free" flag by hand. OpenCode tries its known addresses when you add the key and keeps the one that answers, and every
request to it names its conversation (a chat, a task, a price lookup), as OpenCode requires. Command Code and OpenCode
send Claude models to Anthropic's message format and every other model to the OpenAI format.

**Spending.** Dot counts spend per call, per task, per chat, per session, today, by provider, by model and by feature
(chat, agent, price lookups); `/usage` lists it and the bar shows today's total. A call counts what it is worth: the
provider's own figure when it reports one (OpenCode does), else the model's price. When your subscription paid for it
(OpenCode Go reports a charge of $0 for those), the amount is still shown and counted, tagged `· plan`
(`$0.011 · plan`). Calls on free models show as `Free`. Reasoning tokens count as output.
There are three caps: per task for Dot's own agent (default $0.25), per month, and for the whole browser this month.
When one is reached the task or chat **pauses**, a macOS notification goes out, and a card offers
`continue (raise cap)`, `take over` (the agent's ghost tab becomes yours) or `stop`. Settings → plans & usage holds
your allowances (Command Code about €80 a month, OpenCode Go about €60 a month, Anthropic a $200 balance), shows what
is left (OpenCode's own report of what it took from your plan where it gives one, else Dot's own count; dollars turned
into euros at a rate you can edit) and warns at 80 %.

**Long tasks.** `/do` may take up to 100 steps (one step is one model call; Settings → spending → long tasks, 10 to
1000). Every 30 steps (0 turns it off) a card and a notification check in, "the agent has taken 30 steps on … · $0.40
so far", while the agent keeps working; you can take over or stop from there. At the cap the task **pauses** on a card:
`continue (+50 steps)`, `take over` (handing back adds 50 steps) or `stop`; an unanswered card keeps it paused. The
per-task spending cap still limits the money. On long tasks Dot shortens older page reads in what it sends, so each
call stays a manageable size.

`/model` still works for a quick switch:

| Provider | Set it with |
|---|---|
| Anthropic (`claude-sonnet-5-5`, or `claude-haiku-5-5`) | `/model anthropic` or `/model anthropic claude-haiku-5-5` |
| a preset (openai, openrouter, deepseek, opencode, commandcode, gemini, groq, cerebras, mistral, ollama) | `/model <preset> <model>` |
| any OpenAI-compatible server | `/model openai-compatible <model> <base URL>` |

If you paste something that looks like a key into the bar, it is dropped on the spot and the bar says
`that looks like an API key · use /key`.

**Importing keys from a file.** Settings › AI › **Import keys from a file…** reads a `.env` file you pick (lines like
`ANTHROPIC_API_KEY=…`; also `OPENCODE_API_KEY`, `COMMANDCODE_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`,
`DEEPSEEK_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY` or `GOOGLE_API_KEY`, `CEREBRAS_API_KEY`; other
names are ignored). A card in the bar names the providers it found and asks first; Import saves each key exactly as
if you had typed it in Settings (encrypted with your Mac's keychain, shared by every profile) and fetches their model
lists. The file is never changed, and a value is never shown, logged or sent anywhere else. A file over 64 KB, or one
that is not `NAME=value` lines, is refused. The same works on the running app from a terminal:

```sh
open -n -a Dot --args --import-keys ~/.config/dot/test-keys.env   # -n: hand it to the Dot that is already open
```

## Chat

`/chat` or the speech-bubble icon at the right of the tabs opens a chat **beside the page**. `expand` turns
it into a full chat tab (`dot://chat`) with your past chats on the left (search, rename, delete). Replies stream in,
are shown as formatted text (lists, bold, links, code blocks with a copy button; never raw HTML), and each one shows
its tokens and cost. The total for the chat is pinned at the top; it adds up each message at its own model's prices,
so switching models mid-chat stays correct. Nothing from your tabs is sent unless you ask: `@page` adds the page
beside the chat (in the chat tab, the last web page you looked at), `@tab 2` or `@2` or `@github` adds another tab.
Chats are saved encrypted and deleted after 7 days; settings can change that to 1 day, 30 days, forever or never save.

Under the message box sits one row: the **model button**, Lab, Files, `@page` and Send. The button names the current
model and its provider; click it (or press ↓ on it) for a menu of the providers that have a key, each showing its
models when you point at it or press → (recommended first, a search box when the list is long; free ones say
"free"). Pick one and the menu closes. Free or Paid comes from Settings › AI; with no key yet the button
reads **Add a key** and opens Settings › AI.

## Ghost tabs

Dot's own chat, Ask mode and `/do` work on the **visible** browser by default: the tab you are on (a new tab when
that is a Dot page), and new tabs they open come to the front. Start page and blank tabs are reused; a page already
open is never opened twice. A **ghost tab** is a hidden tab an AI works in. Chat uses ghosts only with the composer's
**Background** switch on (off for every new chat), or after you say **Yes** to the agent's "Work in background tabs?"
card, which it shows only for clearly parallel research. `/do … in the background` does the same for `/do`. Plugins,
AI widgets, `/watch`, outside agents (MCP) and price lookups still always use ghost tabs. When a background task ends its
ghost tab closes with a one-line note; if it left several pages open you get **Keep these tabs** (they become normal tabs).

Ghost tabs use the current space's logins by default; settings can switch them to a throwaway session. The bar shows how
many are open (`◌ 3`); clicking it opens the ghost panel with a live picture of each one, who owns it, what it is doing
and what it has cost. `take over` pauses the agent and brings its tab to you (the `pause | show what I do` switch beside
it picks whether the agent later sees your clicks and typing, never passwords); while you drive, the card says
`paused · you’re driving` and `hand back` (with an optional note) lets the agent go on. **Watch**, on the picture, shows
the tab full size and live without pausing the agent (Esc goes back); the bar has the same **Watch** while a background
task works. **Keep this tab, end task** and **Stop** sit apart below. Dot's own agent may open at most 4 ghost tabs per
task (settings); outside agents have no limit.

## Login vault

When you sign in on a page, Dot offers to save the login (never on a payment form). Logins are encrypted with the
macOS Keychain. Settings → Passwords lists them, deletes them, and shows a password only after Touch ID. AIs never see
a password: they get a `login(site)` tool, Dot fills your saved username and password into the page itself, and the
AI only hears "signed in as <username>" or why it failed. Dot never fills or saves card or payment details. If the
1Password command-line tool `op` is installed and you turn it on in settings, Dot can ask 1Password for a login instead
(you approve it in 1Password); the same rule holds.

## Import and bookmarks

`/import` (or settings → bookmarks & import) opens `dot://import`. It finds Chrome, Brave, Edge, Arc, Vivaldi, Comet
and other Chromium browsers on this Mac, shows how many passwords, bookmarks and history entries each profile has
(with a few examples, never a password), and imports only what you tick. It reads copies of the files and never
changes the other browser; for passwords macOS asks you once to let Dot read that browser's "Safe Storage" key.
Cookies and sign-in sessions are never imported. You can also drop a passwords `.csv` or a bookmarks `.html` export
onto the bar.

⌘D bookmarks the page (⌘D again removes it). `/bookmarks [words]` lists and searches them, bookmarks show up in the
address suggestions, and settings can turn on a bookmarks bar under the command box.

## Use Dot from Claude Code (MCP)

Outside agents reach Dot through a small bridge program that talks to the running Dot over a private local socket.
Add it to Claude Code once, for every project folder (`--scope user`):

```sh
claude mcp add --scope user dot -- node ~/temp/dot-browser/app/bin/dot-mcp.js --name claude-code
# packaged app:
claude mcp add --scope user dot -- node "/Applications/Dot.app/Contents/Resources/app.asar.unpacked/bin/dot-mcp.js" --name claude-code
```

Claude Code can start before Dot: the bridge answers Claude Code's handshake itself, and a tool call made while Dot is
closed says "open Dot" instead of breaking the connection. The agent's first tool call shows an approval card in Dot's
bar; the name on it is the one the program gave itself, so allow only what you just started. A card left unanswered is
asked again on the next call (it is not a "no"). After you allow it, the bridge keeps its own token in
`~/.config/dot/mcp/claude-code.token`, and each site it signs in to with `login` asks you once more. A second Claude
Code session under the same name gets its own approval and never locks out the first. Settings → outside agents lists
approved agents and revokes them (a revoke cuts a live connection at once). Tools: `ghost_open`, `ghost_list`, `ghost_navigate`, `ghost_read`, `ghost_click`,
`ghost_type`, `ghost_screenshot`, `ghost_close` and `login`. An outside agent never sees passwords, keys, the vault or
your history, cannot type into password or card fields, and cannot press pay or buy buttons.

## Real-key test (run by hand)

Everything above was checked against local fakes. A separate script runs the real thing with your keys from
`~/.config/dot/test-keys.env` (`ANTHROPIC_API_KEY`, `OPENCODE_API_KEY`, `COMMANDCODE_API_KEY`), never printing them,
with a hard budget, in a throwaway profile, and prints a table of results, steps, time, tokens and cost (tagged
`· plan` where a subscription paid), how many OpenCode requests carried the conversation header (it should say every
one), and how much of the OpenCode Go plan OpenCode reports as used:

```sh
npx electron app/test/real-keys.js --budget 2.00 --models anthropic:claude-haiku-5-5,opencode:<model>,commandcode:<model>
npx electron app/test/real-keys.js --fake      # the same run against local fakes, $0
```

## Commands

Type `/` in the command box (or press `/` anywhere on the home screen) to open the menu. ↑ ↓ move, Enter runs, Esc
closes.

| Command | What it does |
|---|---|
| `/work`, `/personal`, `/studio` | drive there on the road (and switch to a space of that name, if there is one) |
| `/home` | back to the road (on a web tab: open the home screen) |
| `/time …`, `/weather …`, `/car …`, `/pull …` | start-page previews: hidden until Settings › Start page › Show in bar is on |
| `/new`, `/close`, `/reload` | tab basics |
| `/space [name]` | list the spaces, or switch to one |
| `/space new <name>`, `/space rename <name>` | add a space to this profile, or rename the current one |
| `/pause`, `/see` | take over from every running agent task of this profile (see below) |
| `/history [words]` | this space's history, or search it |
| `/downloads` | this run's downloads |
| `/block` | turn ad and tracker blocking off or on for this site |
| `/pip` | pop this tab's video out into picture in picture, or bring it back |
| `/split [tab]` | split this tab with another (`/split 3`, `/split github`; none: the one you used last) |
| `/tabs [words]` | search this window's tabs |
| `/pin`, `/unpin`, `/mute`, `/unmute`, `/duplicate` | this tab |
| `/group [words]` | the tabs whose title or address has every word join the group of that name (new if none); alone: this tab in a new group |
| `/ungroup [name]` | ungroup this tab's group, or the group of that name |
| `/close others`, `/close right` | close the other tabs, or those to the right (never pinned ones) |
| `/move window` | move this tab to a new window |
| `/print`, `/pdf` | print this page, or save it as a PDF |
| `/incognito` | open this profile's incognito window |
| `/settings` | open the settings page |
| `/model [provider [model]]` | show or choose the AI provider and model |
| `/usage` | what Dot has spent: today, this month, this session, by provider and feature |
| `/chat` | the chat beside the page |
| `/ghosts` | the ghost-tab panel |
| `/bookmarks [words]` | this space's bookmarks, or search them |
| `/import` | bring passwords, bookmarks and history over from another browser |
| `/look <change>` | change theme tokens or skin CSS live, with versioned undo |
| `/ask <question>` | ask about the current page; `@2` or `@github` in the question adds that tab's text (up to 4 tabs) |
| `/tldr` | a one-line gist and up to five bullets for the current page |
| `/do <task>` | let the agent do a task on the visible browser (`in the background` uses ghost tabs); "open github" and "search for X" run at once |
| `/key`, `/key clear` | add, replace or remove the key for the current provider · the shared one (every profile's) unless this profile has its own; the bar says which |

Plain text in the bar (Search mode) opens an address or searches the web, never the
chat or the agent: the chat opens with `/chat` or the chat icon, the agent with `/ask`, `/do` or `/tldr`. The
home-screen commands come from the page itself (`window.dotState()`). Its dashboards (`/work`, `/personal`,
`/studio`, `/home`) are always in the menu; the rest stay hidden until you turn on **Show in bar** (Settings › Start
page, or the **Start page** button on the home tab, which also sets time, weather, car, cursor effect and the tweak
values for this profile). Typing a hidden one says where to turn it on.

**Taking over from an agent.** While an agent task runs (chat, `/do`, or an outside agent through MCP), the bar shows
its current step ("Opening youtube.com") and one **Take over** button next to **Stop**; its menu offers **Pause the
agent** and **Show the agent what I do**. Clicking, scrolling or typing in the tab the agent is using pauses it the same
way, by itself. The agent finishes the one step it is in the middle of, then freezes: no more clicks, model calls,
spending or timeouts. Its tab comes to the front (a ghost tab shows as a normal tab), and you drive; the chat says
**Paused · you’re driving** with **Hand back** right under the answer. **Show the agent what I do** also writes down
what you do (pages, clicks, what you type into ordinary fields; never passwords, codes or card numbers, only "typed 8
chars"). **hand back** (with an optional note) gives the agent a before-and-after outline
of each page it used, what changed, your note and, after see, the list of your actions, all at once, and it carries
on from where things are now without undoing anything you did. `keep this tab` leaves the page as your tab. The agent
can also ask you to take over (for a sign-in it has no login for, a one-time code or a CAPTCHA, which it never
solves). The ghost panel's **take over** pauses that ghost; **keep this tab, end task** is the old take over.

**What `/do` asks you first.** A card appears under the command box, and nothing happens until you answer
(`allow ↵` or `cancel esc`; no answer in 60 seconds counts as no). It asks before leaving the current site, before a
click that looks like buy, send, publish, delete or submit, and before typing into a field that looks like personal
data, and before signing in with a saved login. Password, one-time-code and payment fields are refused outright. A
"no" is final for that run.

**Stopping.** While `/ask`, `/do` or `/tldr` runs, `stop esc` replaces the `/` hint. Click it or press Esc.

**Esc** does the first thing that applies: leave the `/key` field, answer a download or permission card with its
safe choice, close find, put the address back in a bar you were typing in, close the menu, close a list, decline an agent card, stop a
running agent, close the agent panel, leave the focused field.

**Keyboard:** ⌘T new tab, ⌘W close tab, ⌘⇧T reopen closed tab, ⌘L select the address, ⌘R reload, ⌘F find,
⌘D bookmark, ⌘P print, ⌘+ ⌘- ⌘0 zoom, ⌘⌥I developer tools. No others.

The bar takes URLs, `localhost:4173`, bare domains such as `example.com`, or search words (the engine
from settings). Only http, https and files inside this project folder can open.

## Checks

```sh
npm run check            # plain Node, no Electron: every module's own self-check
npm run smoke            # boots the real app hidden; prints one JSON line, exit 0 = pass
npm run e2e              # end-to-end checks through the real IPC, shell UI, pages and agent loop (hidden window)
npm run shot -- <dir>    # 87 screenshots into <dir>
npm run dist             # the Mac app and disk image (see above)
```

- Smoke, e2e and shot give the app a throwaway data folder **and** a throwaway downloads folder, so they never read
  or change your real tabs, history, settings, cookies or Downloads. They always start with no stored key and one
  home tab, and the folder is removed after the run.
- e2e uses only local test servers on 127.0.0.1. A listed tracker host is pointed at the local server and a test
  name is made unresolvable inside the test run, so nothing goes out to the network. It covers spaces and cookie
  isolation, the settings page and its sender checks, history and suggestions, find, zoom (kept across a
  relaunch), reopen, the right-click menu items, every kind of error page (a self-signed certificate made with
  `openssl` in a temp folder), the blocker, downloads, a notifications permission, clearing data, `/model` with a
  fake OpenAI-compatible server driving one `/do` tool call, `/tldr`, `@2`, packaged paths and the built
  `Dot.app`'s fuses (read from the file; no test ever launches the packaged app). It also proves the review fixes: the agent cannot
  carry page data to another site through home, a local file, an error page or a redirect; pop-ups; the leave-page
  sheet; quarantined downloads; the half-second card guard; favicons; a crashed bar or settings page coming back;
  saving soon after a change; and restored tabs loading only when shown. It relaunches the app once on its own
  throwaway folder to prove both spaces come back, and runs the screenshot mode once. Smoke, e2e and shot run with
  Chromium's mock keychain, so neither the key checks (a fake test key, stored encrypted, then removed) nor cookie
  encryption ever touch your real Keychain.
- The pass-4 part of e2e (`test/e2e4.js`) uses fake Anthropic and OpenAI-compatible servers on 127.0.0.1 and refuses
  any other address from the app's own code. It covers free and paid mode, live model lists that change only on
  refresh, prices from the provider and from a pricing page, routing by model family, the chat panel and tab
  (streaming, per-message cost, the spend counter, `@page`, encrypted history, retention, expand), the cost counters,
  every cap card choice, ghost tabs (badge, panel thumbnails, peek, stop, take over, the per-task limit), the vault
  (save offer, no offer on a payment form, `login(site)` without the password ever reaching the model, a mocked Touch
  ID reveal), key expiry and a rejected key, importing a **made-up** Chromium profile and CSV/HTML files (it checks
  that no real browser profile is opened and the `security` Keychain tool never runs), ⌘D, bookmark suggestions and
  the bookmarks bar. A separate run drives the real MCP bridge against a test-mode Dot: approval, ghost tools, a
  refused password field, card number and pay button, `login`, a call held while paused and returned with the
  hand-back, revoke. Notifications are only recorded, never shown.
- The pass-4.5 part (`test/e2e45.js`) covers the search-first bar in both rows, hidden start-page commands and the
  Show in bar switch, the start-page panel reaching the home tab and being kept per profile, takeover (a pause while
  a model reply with two tool calls is on its way: nothing runs while paused, the held calls come back as "not run",
  the hand-back has before, after, changes and the See log with password, one-time-code and card fields masked;
  screenshots only when nothing clear changed and never with a card field on screen; the agent's own request; the
  ghost panel; stop and keep this tab; the spend cap's take over), and profiles (a second window, cookies, history,
  bookmarks, settings, logins, chats, site permissions and agent approvals never crossing; shared keys and a
  per-profile key; the whole-browser cap over both; a mocked Touch ID lock; delete to a fake Trash; `--profile`
  relaunches restoring each profile's own tabs). For the move of existing data it checks out the pass-3 and pass-4
  commits into temporary git worktrees (`test/make-legacy.js`), lets that old code write a realistic data folder in
  test mode, starts this version on copies, and checks every item survives, a second start changes nothing, and a
  crash at each of the six steps recovers to the same result.
- The pass-4.6 part (`test/e2e46.js`) covers the start-page panel marking what the scene shows, OpenCode's refusal of a
  request without its conversation header and the header on every chat and `/do` request (one value per chat or task,
  never sent elsewhere), costs from OpenCode's own report tagged `plan` and its plan usage in settings, free models
  shown only as "Free", the Command Code price lookup falling back to its second page, check-ins that never pause (and
  give way at once to a card that asks), and the step cap pausing with continue, take over (the ghost card while it
  waits and while paused) and stop.
- `npm run shot` writes five scenes at 1280x800 and 1440x900 (home, `/` menu, a web page, an agent card, `/key`)
  plus twenty-one at 1280x800 (address suggestions, find, a download card, a permission card, the space list, the
  settings page, the chat panel, the chat tab, the ghost panel, a peek, the spend-cap card, the save-login card, the
  import preview, the bookmarks bar, the profile menu, Settings › Profiles and › Start page, the start-page panel,
  the paused strip, the takeover-request card, the ghost panel while paused) and five pass-4.6 ones (the step-cap card,
  a check-in card, a provider's model list with free and estimated rows, Settings › Spending with the step settings,
  plans & usage with a plan-covered spend). It runs from `app/`, so pass an absolute `<dir>`. The screenshots are drawn offscreen at 2x, so
  no window appears; macOS draws the traffic lights itself, so their space shows empty.

- The pass-D1 part (`test/e2eD1.js`) runs every new feature hidden, on throwaway data and local servers only, with
  fakes for every real OS surface: picture in picture marks the video instead of opening a floating window, the
  print dialog, save panel and macOS dictionary only record. It covers picture in picture (the button, `/pip`, auto on
  a tab switch and back, a manual one staying, auto off, `disablePictureInPicture`, a video in a cross-origin frame,
  one at a time, leaving the page, the context menu, auto in a split, never for a page you have not used, a muted or
  a small video, and never a gesture to another site's frame, including one that tries to move the tab); ad blocking (the shipped lists loading, a
  fake-clock update fetching fixture lists from 127.0.0.1 only, the cache, a third-party tracker blocked and counted,
  hidden ad boxes, no list styles or `url()` in a page, sign-in and payment hosts never blocked, the shield menu and
  Don't block on this site, a per-site unhide rule, a damaged cache falling back to the shipped lists in the relaunch
  child); incognito (the window and its look, an in-memory partition, cookies not crossing either way, no history,
  AI off until turned on for the window, refused write channels, bookmarks to the parent, the parent's settings
  reaching the window, its dashboards in an in-memory session with no cookie left in the saved one, a download, the wipe on
  close, a fresh window after, the data folder's file tree unchanged and no file holding the incognito host, cookie or
  ids); split view (bounds of both panes and the divider with the top bar, vertical tabs, the bottom bar and the chat
  dock, focus by a click, zoom, `/block` and print on the focused side, swap, the divider's IPC and a real pointer
  drag, the tab menu, `/split`, close a side, survival across a relaunch); PDFs and print (the viewer inline, an
  attachment PDF asking, `/print`, `/pdf` writing a `%PDF-` file, non-printable pages, ⌘P on the menu); spelling
  (the setting, suggestions, Add to dictionary, none in incognito). Seven new screenshot scenes bring `--shot` to
  **75 PNGs**: the picture-in-picture button, the shield menu, a split with its focus mark, a PDF in a tab, a
  misspelling in a form, the incognito window and Settings › Browsing.

The front-screen pass (`test/e2e6.js`, after D1) checks instant commands, live steps, the Take over menu, the owner's
scroll pausing the agent, Background with Watch, ghost thumbnails and Keep these tabs, and, with D1, an instant command
from the chat tab beside a page in a split acting on that page; D1's checks add that a video only the agent used never
pops out by itself. Six more scenes (the last one the agent at work in a split beside the picture-in-picture button)
bring `--shot` to **81 PNGs**.

The tab pass (`test/e2eTabs.js`, after pass 6) runs in a profile of its own, with local pages, hidden windows and
recorded menus. It uses real pointer drags in the tab row (into and out of a group, onto a collapsed label, a group's
label, pinned tabs, Esc) and in the rail. It checks every tab and group menu item, rename and recolour, collapse
moving the active tab, and tab search across two spaces. Mute is checked with Chromium's own audio state from a tab
muted before it plays a near-silent tone, so nothing is heard; picture in picture keeps both marks. It covers
duplicate with history, both close commands keeping pinned tabs, and Move to new window keeping a live page and
refusing the only tab, a tab the agent uses and incognito. It also covers moving a group, split drops and swaps, the
commands skill (`/group youtube` with no card, `/close others` with a card where No closes nothing), incognito
groups that reach no file, and another profile not seeing these groups. A child run quits with two windows, and a
relaunch brings back the order, pins, the collapsed group and the second window. Six more scenes (the strip with pins,
groups and speakers, a group's name field, a drag, tab search, the rail with groups, a drop on a split pane) bring
`--shot` to **87 PNGs**. `test/e2eTabsFix.js` then replays each fixed finding of the tab pass's reviews in a profile
of its own: 60 tabs saved, one ⌘⇧T after Close other tabs and Close group, a long row (pins in sight, the wheel, a
held drag), narrow tabs with a speaker, mute across the start page, titles before a restored tab loads, a pane drop,
a drop on a collapsed label, a rename while a tab closes, the agent's cards and window, bidi names, undraggable icons,
and deleting a profile that has two windows.

The full-screen pass (`test/e2eFS.js`, after the tab pass's two) runs hidden as always, so macOS full screen is never
entered: main fakes the window's own enter and leave events (and test windows cannot go full screen), while the page's
full screen is Chromium's real one. It checks the page filling the window above everything with no bar, Esc and the
page's own exit restoring the bar, the bounds and the scroll, a background tab refused, a video in another site's
frame, a tab switch ending it first, the window's full screen keeping the bar and horizontal/vertical tabs visible
after pointer leave and ⌘L, ordinary auto-hide suspended until exit, leaving macOS full screen during a video's,
split view, bottom bar, vertical tabs and auto-hide restored exactly, urgent cards ending it and other cards waiting, picture in picture both
ways, the agent pausing, an incognito window, and with the tab pass: pins, moves, mute and groups leaving a video in
full screen while collapsing its group or moving it to a new window ends it first (the new window not in full screen,
the tab still muted), a second window's bar never taking over as the current window, and a group's name field
focusing in the visible rail. Three scenes after the tab pass's (a video in full screen with no bar; the window in
full screen with the bar and horizontal tabs, then vertical tabs) bring `--shot` to **90 PNGs**.

The pass-5a Electron additions (`test/e2e5a.js`) are written for the main session to run outside the builder sandbox:
plugin validation and isolation, watched edits, all themed surfaces, layouts, transition skip/crash/timeout and mixing,
automatic themes, fake-provider AI edits, code previews, versions, profiles and Trash. Six new screenshot scenes bring
`--shot` to **42 PNGs**. Plain-Node checks do not prove native rendering or visual quality.

## Known gaps for the next pass

Full screen:

- **Never seen in real macOS full screen by a test** (a test may not take the screen). Not verified natively: the
  green button's and ⌃⌘F's animation with Dot's layout, whether macOS's menu bar (which slides down over the top of a
  full-screen window when the pointer reaches it) covers the tab row while it shows, the window buttons in that strip,
  and Esc on real YouTube and Vimeo players.
- An ordinary card that was already on screen when a video went full screen keeps its 60-second clock and may time out
  to its safe choice unseen.
- **Each window has its own full screen**: a card the agent shows in another window of the profile (its task started
  there) does not end a video's full screen in this one; it shows in its own window and may time out unseen.

The tab pass:

- **Profile-wide bar events follow the profile's current window** (the last one used): the ghost badge, the takeover
  strip and prompt cards show in that window only. An agent task's commands and their cards go to the window it
  started in.
- **Past 500 tabs in a space, the newest ones are not saved,** and nothing says so.
- **On the light look the group colours are faint** (Grey and Yellow nearly vanish against the bar, and an unnamed
  group's label is only its dot); the palette is tuned for the dark looks.
- **A collapsed group shows no speaker** when one of its tabs plays sound, and its menu has no mute, no collapse and no
  move left or right (drag the label instead). The rail's tab menu still says Move left, Move right and Close tabs to
  the right.
- **Esc may not cancel the drag of a tab that was not shown yet:** pressing it shows the tab, whose page then takes the
  keyboard. Moving the pointer back to where the drag started and releasing has the same effect. Untested on screen.
- **`/group <words>` from the agent answers whether any tab here matches,** with no card. It reveals nothing the
  history skill does not already give the model (the same space's titles and addresses), so it is left as is.
- **`/duplicate` from the agent is not counted** against the four new tabs a task may open.
- **A window holding only moved tabs gets a home tab first on every relaunch** (a space restores with a home tab when
  it has none).
- **No drags between windows, spaces or profiles**, no tearing a tab out into a window, and no pane drop from the rail.
  The tab menu is a native menu, so the screenshot run cannot show it.

Pass D1:

- **Picture in picture was never opened for real in a test** (the rules forbid a floating window there). Not seen by
  a person yet: auto picture in picture from a tab being hidden, the floating window's back-to-tab button, and a
  site's own Document Picture-in-Picture window (Dot's pop-up rule might open it as a tab). DRM video never gets
  picture in picture (stock Electron has no Widevine, so such sites do not play at all), a video drawn into a canvas
  has no video to pop out, and auto picture in picture does not react to hiding or minimising the window. The
  automatic part still hands the page you used a fresh click signal for a few seconds while it is hidden (it already
  had one from you), and a paused video shows no button (`/pip` still works on it).
- **The real print dialog, save panel and Add to dictionary never ran in a test.** Save as PDF from the right-click
  menu shows no "saved" line (the Page menu and `/pdf` do). The spelling switch covers web pages only: Dot's own text
  boxes (the chat composer) keep their underlines.
- **Ad blocking runs no list scripts and no restyling,** and ignores `$csp`, `$removeparam` and `$popup`, so many
  YouTube and anti-adblock ads still show. Ad boxes are hidden only in the top page, not inside frames or ghost tabs.
  A list rule written as `||host/path` misses an address with an explicit port. The weekly fetch ignores system proxy
  settings. The shipped lists add about 6.5 MB to the app. Dot has none of uBlock's stand-in scripts (Electron 45
  also refuses to swap a request for a `data:` one), so where EasyList or EasyPrivacy block Google Tag Manager,
  Analytics, the IMA video-ad SDK or the ad tag outright, Dot blocks them as AdBlock Plus would; those lists' own allow
  rules cover the sites known to break, and **Don't block on this site** covers the rest. Shipping uBlock's stand-ins
  (GPLv3) served from a Dot scheme would work in Electron 45 and is the next step if that bites. A page-wide `$document`
  allow rule also wins over `$important` rules (uBlock lets those win). The bot and fraud checks above are allowed on
  every page, so FingerprintJS and ThreatMetrix can see you wherever a site runs them.
- **Incognito:** one window per profile; spend updates do not reach its bar live; a look change is refused there
  (it would be saved into the profile); the 30-second automatic theme switch skips it when its profile's window is
  closed; a wiped in-memory session object stays until Dot quits; Electron writes tiny headers (no page data) under
  `Code Cache` and `Session Storage` for Dot's own bar views. There is no password autofill for you yet, only the
  agent's `login`, so "saved logins may be filled" means that path, with AI on. A choice changed inside the window
  (its own settings tab) lasts until the parent changes the same setting. Normal windows' Dot pages (dashboards)
  still share Electron's one saved default session across profiles, so a tracker in a dashboard image could link two
  profiles' dashboards to each other through one cookie.
- **Split view** pairs two tabs of one space only. A dashboard on the unfocused side loses its background; the
  start-page transition and a ghost peek cover only the focused side. Hidden test windows draw no frames, so the
  divider's drag is tested in an offscreen view; the focused divider also takes ← → (5 % steps).

Pass 5c:

- JavaScript runs in a Chromium V8 worker, **not a WebAssembly JavaScript interpreter**. Python runs in WebAssembly.
  V8 was accepted in the round-two brief; no additional JS interpreter dependency was introduced.
- The second native run passed smoke/56 shots; e2e had 705 passes and five failures, and sandbox probes passed
  20/23. The current follow-up fixes need a main-session rerun. Node passing
  is not native proof. Run `node test/lab-native-probes.js --native` only outside the builder sandbox; it uses fixture
  home/SSH/Library/Dot/vault files, a fake environment key and local fixture sockets.
- SBPL denies localhost and unix sockets except the exact system mDNSResponder socket needed for DNS. Dot MCP
  stays denied. SBPL cannot guarantee a raw command cannot connect to LAN/link-local IPs.
  The 192.168 probe is informational. Code requests check literal and DNS-resolved private addresses, but Chromium's
  later DNS resolution is not pinned against rebinding. Local-network Yes adds no other unix-socket access.
- Stop now sweeps own-UID descendants, random job markers and workspace cwds, including detached processes.
  It requires repeated quiet sweeps and refuses new jobs if cleanup is incomplete. Native probes cover double-fork,
  setsid, closed pipes and cleared environments. Polling is not a kernel process container: a malicious child that
  clears its marker, changes cwd and reparents between samples may evade it. Private command copies are sealed
  before adoption so no child shares the main file bridge's writable namespace. Native cleanup and limits need rerun.
- JavaScript's 384 MiB renderer memory ceiling is sampled, not a hard V8 heap quota. Python's imported Wasm memory
  has a 256 MiB maximum. Memory spikes can precede watchdog sampling. Recognized secret patterns are masked; this
  does not make arbitrary workspace text a safe place to store credentials.


Pass 5a:

- **Electron checks and visual QA are pending the main session.** This builder runs plain Node only.
- The CSS skin grammar deliberately permits decoration, while core owns layout/visibility/pointer behavior.
- Local-only assets: 8 MB per file, 24 MB per package. Ten full snapshots per plugin/profile can use substantial disk
  space; asset deduplication is deferred. Unpacked source folders stay where the owner chose them.
- Road's remote web fonts are blocked in its sandbox and fall back to local fonts. The protected art sources are
  copied unchanged; original standalone pages continue to work as before.
- Dot dissolve uses space names, keeping web-page content and screenshots outside plugins.


Pass 4.6 (real-key fixes):

- **Checked against fakes only.** The OpenCode header, its cost report and the Command Code pages are built to what the
  owner's real-key run showed; `test/real-keys.js` reruns the real thing by hand.
- **OpenCode's plan allowance is read as dollars** (OpenCode does not name the unit) and turned into euros like the rest.
- **A check-in card left unanswered goes after a minute on screen** (the notification stays), or at once when another
  card asks something; the agent never waits for it.
- **Very long tasks drop their oldest steps** from what they send once older page reads and hand-backs are shortened;
  the agent is told how many were left out and keeps your hand-back notes, but not what those steps did.
- **Only OpenCode's own cost report is used.** Other providers' cost fields are ignored and their calls are counted at
  Dot's price table; amounts priced from Dot's own table (no looked-up or reported price) show `≈`, which includes
  Anthropic models until a price lookup has run.
- **A chat on a model priced $0 is estimated at $0 before it sends,** so if the provider bills it after all, the one
  reply that crosses a cap still goes through; the next one pauses.
- **Step-cap and check-in notifications do not name the profile;** with two profiles open, the card is in the window of
  the profile that runs the task.
- **The start-page panel reads the scene's current settings from the start page's own state** (read only); a future
  start page that renames it would only lose the "current" marks.

Pass 4.5 (profiles, takeover, the search-first bar), after the review fixes:

- **Touch ID, the macOS Trash, the Keychain and 1Password were simulated in every test,** and "one Dot per data
  folder" is off in test modes. A by-hand run on the real Mac app should cover a real Touch ID prompt, a real delete
  going to the Trash, and the first launch over real saved data.
- **Only the last-used profile opens at launch,** not every profile that was open at quit.
- **An older Dot run after the update is not merged back.** What it saves is kept in `Backup-4.5-late-<date>` and
  you are told, but its history, bookmarks and logins are not combined into main by themselves. An older Dot also
  rewrites the shared spend log without the profile tag, so those rows count as main's.
- **A locked profile's open stores stay in memory after its window closes** (nothing reaches them: every IPC call
  is checked, and outside agents' tokens are checked against the file on disk), until Dot quits.
- **An outside agent counts as working for 30 seconds after its last call.** In that time a plain pause pauses it
  too (its tab stays where it is; "Go to its tab" in the strip shows it); after that it is idle and left alone, and
  the bar hides pause and see for it.
- **A held outside-agent call runs after hand back on the page as it is then,** unless its client cancelled it
  (then it never runs, and the hand-back goes with the agent's next call). A confirm card hidden during a pause
  still counts down its 60 seconds.
- **Site alerts and confirms stay off in an agent's tab,** also while you drive it and after "keep this tab"; the
  paused strip says so. Ghost views are made that way so a hidden page can never put a dialog on your screen.
- **See mode never looks inside frames from another site,** and about a second of actions just before a page
  navigates can be lost. Whether text typed into the last field before you press hand back (never leaving the
  field) is logged depends on the field losing focus, which the hidden test windows could not show. One-time codes
  are masked by the field's name and by being digits only; a code with letters in a field with an unrelated name
  would still be logged as typed.
- **No hand-back screenshot is taken of a page with a large frame from another site** (hosted card fields live in
  one) or of a page Dot could not read, so the agent gets only the text outline there.
- **A key rejected during chat is flagged on the shared key,** not on a profile's own key.
- **The old module-wide shortcuts from before profiles are still in place** for tests and the screenshot script.

Earlier passes:

- **Real APIs never called.** Every provider has only been checked against local fakes. `test/real-keys.js` is the
  first real test (run it by hand with a budget). Some addresses could not be checked against the providers' own
  docs: Groq's (its docs refused the fetch) and the older OpenCode Zen ones are marked unverified in `providers.js`.
- **Touch ID, 1Password and macOS notifications were mocked in every test.** The real prompts are untested.
- **A ghost tab you take over keeps alert dialogs switched off,** and one from a throwaway session cannot download.
- **The save offer misses sign-ins that never submit a form** (a button that signs in by script), and a two-page
  sign-in saves an empty username. Login forms inside a frame from another site are not filled.
- **An approved outside agent can take screenshots after a sign-in you allowed,** so a page with a "show password"
  button could show a filled password in a screenshot. Any program running as you can read the bridge's token file.
- **The approval card trusts the name a program gives itself.** It says so on the card, every sign-in site is asked
  separately, and a second program using the same name cannot replace or lock out the first, but Dot does not check
  which program is on the other end of the socket.
- **The vault fills only on the exact host and port a login was saved on.** A login saved on `accounts.example.com`
  is not filled on `example.com` (and never on another `github.io` or `localhost` site). Older saved logins are
  re-keyed this way when the vault loads. The vault also does not check where the sign-in form posts before it submits.
- **"Leaving the site" uses a short list of shared-hosting domains** (github.io, vercel.app, netlify.app, …), not the
  full Public Suffix List, so a rarer shared host still counts as one site for the agent's "leave this site?" question.
- **Spending caps are checked before each call with an estimate** (the input plus an answer as long as the longest so
  far), so one call with an unusually long answer can still go a little past a cap; the next call then pauses.
  A paused task's card goes back in the queue every minute until you answer it, so it can blink.
- **A real macOS Keychain "Deny" was never tried.** Tests fake it. If the Keychain refuses, Dot keeps `vault.bin`,
  `keys.bin` and `chats.bin` untouched and tries again on the next save; if the Keychain works but a file is damaged,
  the file is moved to `<name>.bad` (never deleted) and Dot starts that store fresh. A damaged `keys.bin` only shows as
  "not set" in settings; the other damaged files raise a card and a notification.
- **A ghost tab's download card names the AI behind it, but you can still save the file.** Outside agents' downloads
  are not cancelled on their own; ghost tabs never get camera, microphone, location or notification permission.
- **In the screenshot mode the chat panel and peeked ghosts are drawn at their sizes by emulation:** offscreen views
  always render at the window's size, so a few pixels may differ from the real window.
- **Window dragging, the traffic lights, the real right-click menu, devtools and the folder picker are untested
  by e2e.** They need a visible window and a mouse; every test here runs hidden.
- **Location, camera, microphone and screen sharing are untested end to end.** In the unsigned dev build a
  location request never reached the app (macOS holds it back), and allowing the others would touch real devices.
  Notifications stand in for them in e2e.
- **Small downloads finish while the card is up.** A file whose whole body arrives with the first response is
  already complete when the card shows; it waits in the private staging folder and is only moved on "save".
- **After a failed retry on a new tab's error page,** "go back" can show although there is nowhere to go (the
  page counts history before the app tidies it). Pressing it does nothing.
- **Permissions and zoom are per site across all spaces,** not per space.
- **During a `/do` run the tab stays on the sites the run may visit.** A redirect, a script jump or your own click
  to another site is stopped (the agent panel says so); the agent can still go there directly, which asks you. A
  page link that opens a new tab does nothing when the agent clicks it (pop-ups need a real click).
- **Notifications read "denied" until a site is allowed.** Electron's permission check can only say yes or no, and
  a yes would let a page show notifications without asking. Some sites then never ask. Camera, microphone and
  location read "granted" before you decide (they are still asked on use), which lets a site see your device
  names before it asks.
- **No sign in the bar while the screen is shared,** and no picker: "allow once" shares the first screen.
- **Favicons** are fetched with the tab's own session and drawn by the tab itself; an icon over 256 KB, or an SVG
  icon on a page whose own rules forbid `blob:` images, shows the plain dot instead.
- **⌘W closes a page with unsaved changes without asking** (only the address bar, back and reload ask).
- **Electron is pinned at 45.0.0.** Chromium security fixes arrive in 45.x patch releases; moving to the latest
  patch needs a download and a full re-test, so it is left for the next pass.
- **The `file://` fuse stays on.** Turning off the extra `file://` rights stops the bar, settings and error pages
  loading from inside `app.asar`. Serving them from a custom `dot:` protocol would allow it.
- **Background tabs are never unloaded** once shown, so many open tabs still cost memory.
- **A stored-key file is read at startup even when `ANTHROPIC_API_KEY` is set,** so macOS may ask about the
  Keychain then. With cookie encryption on, the packaged app also asks for its "Dot Safe Storage" Keychain item on
  first launch.
- **The start page has no Content-Security-Policy** (a browser rule that limits what a page may load). The shell,
  settings and error pages have strict ones, but `road.html` is outside this folder and was not changed.
- **Out of scope:** your own spaces, sync (of chats, keys or the vault), extensions, a password generator, card
  autofill, Firefox or Safari import, cookie import, more than one window or chat panel, tab dragging,
  auto-update and notarization, other platforms.
