# dot browser (third pass)

A small desktop web browser whose home screen is the dot-art road scene (`../road.html`). It is built on
Electron, which packages Chromium (Google Chrome's engine) inside a desktop app. The top bar has two rows: the
space, tabs and address field on top, and a full-width, terminal-style command box below. An optional AI agent can
answer questions about the page you are on (`/ask`, `/tldr`) and carry out small tasks on it (`/do`).

The third pass adds the everyday browser parts: history and address suggestions, find in page, zoom, a page
right-click menu, reopening closed tabs, friendly error pages, downloads and site permissions that always ask
first, a bundled tracker blocker, four separate spaces, a settings page, more AI providers (including Ollama on
your own machine) and a packaged Mac app.

How the pieces fit, what each file owns and the full message contract are in `ARCHITECTURE.md` (section 14 for
this pass).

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
to write an unsigned `dist/mac-arm64/Dot.app` (`dist/mac/` on Intel) and `dist/Dot-0.1.0-<arch>.dmg`. The app is
not signed, so the first time you open it macOS refuses: right-click `Dot.app`, choose **Open**, then **Open**
again. The packaged app keeps its own data in `~/Library/Application Support/Dot`, apart from `npm start`.

The packaged app is locked down with Electron fuses (switches baked into the app file): it cannot be started as
plain Node (`ELECTRON_RUN_AS_NODE`), ignores `NODE_OPTIONS` and `--inspect`, loads its code only from its own
`app.asar` and checks that file has not been edited, and encrypts cookies on disk with a key in the Keychain. So
another program running as you cannot borrow Dot to read stored keys or cookies.

## Spaces

There are four fixed spaces: **home** (the default), **work**, **personal** and **studio**, the start page's
dashboards. Each has its own tabs, history, cookies and site storage, so being signed in somewhere in work does not
carry over to personal. The space name sits at the left of the tab row; click it to switch. `/space work` does the
same, and `/work`, `/personal` and `/studio` also drive there on the road. The tab row only ever shows the current
space's tabs.

Site permissions and per-site zoom are shared by all spaces.

## Your tabs come back

The browser remembers which tabs are open in each space, which one is active in each, and which space you are in,
and reopens all of it next time. It saves about a second and a half after every change (and again when the window
closes), so a crash or a force quit keeps your tabs too. On relaunch only each space's active tab loads; the
others load when you first open them. It stores only the
addresses, in `session.json` inside the app's data folder, readable only by you. No titles, form data, cookies or
page content, and never the settings page. If the file is missing or damaged, the browser starts with one home tab.

## Browsing

- **Address suggestions.** While you type in the address field, a list hangs below it: what you typed (as an
  address or a search), up to three open tabs that match, then pages from this space's history. When what you type
  starts a site you have visited (`git` → github.com), that site comes first and is already highlighted, so Enter
  goes there; ↑ un-highlights it to search for the words instead. ↑ ↓ pick one, Enter opens it, Esc closes the
  list (a second Esc puts the address back). Text starting with `/` lists commands. After Enter the keyboard goes to
  the page, so space and the arrow keys scroll it.
- **Pop-ups.** A page may open a new tab only right after you click or press a key in it, one tab per click. The
  new tab keeps its link to the page that opened it, so "sign in with …" and payment pop-ups work.
- **Leaving a page with unsaved changes.** If a page asks to keep you (a half-written message), a small macOS sheet
  asks "Leave …?" before the address bar, back or reload take it away.
- **History.** Only web pages (http and https) are recorded, per space, without the `#` part. `/history` lists the
  latest, `/history <words>` searches; click a row to open it, × deletes it. It lives in `history.json` (up to
  20 000 pages).
- **Find in page.** ⌘F turns the command box into a find field with a `3/12` count and ‹ › buttons. Enter goes
  to the next match, Shift+Enter to the previous one, Esc closes it.
- **Zoom.** ⌘+ ⌘- ⌘0. The zoom is remembered per site; a `110%` badge appears in the address field, and clicking it
  resets to 100 %.
- **Right-click menu.** Open link in new tab, copy link, save image (asks first, like any download), copy, paste
  and inspect element, showing only what applies.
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

## Tracker blocking

A bundled list of about 300 ad and tracker hosts (in `data/blocklist.txt`, never fetched from the network) is
blocked on every page. A site's own requests are never blocked, and the list leaves out content networks, sign-in,
payment and captcha hosts. The address field shows `⦸ 12` when something was blocked on the page; clicking it, or
`/block`, turns blocking off for that site (and reloads); again turns it back on. Settings can switch blocking off
everywhere and list the exceptions; while it is off everywhere, `/block` says so instead of changing anything.

## Settings

`/settings` (or the app menu's Page → Settings) opens `dot://settings` in a tab. It has seven sections: the
search engine (DuckDuckGo, Google, Brave, Kagi or your own https URL with `%s`), the downloads folder, blocking
and its exceptions, site permissions, AI provider, model and key, clearing browsing data (history, cookies and site
data, cache; for one space or all, asked twice), and version numbers. Settings are stored in `settings.json`.

The settings page is a local file with its own tiny bridge to the app; web pages never get it, and the AI agent
can never read or drive it.

## Turn on the AI

`/model` shows the current provider and model and the choices. There are two kinds of provider:

| Provider | Set it with | Key |
|---|---|---|
| Anthropic (default, `claude-sonnet-5-5`) | `/model anthropic` or `/model anthropic claude-haiku-5-5` | needed |
| OpenAI | `/model openai <model>` | needed |
| OpenRouter | `/model openrouter <model>`, for example `/model openrouter anthropic/claude-sonnet-5-5` | needed |
| Ollama on this computer | `/model ollama <model>`, for example `/model ollama llama3.2` (Ollama must be running) | none |
| any OpenAI-compatible server | `/model openai-compatible <model> <base URL>` (https, or http on this computer) | depends |

The settings page has the same choices, with the three presets as buttons.

**Keys.** Type `/key` and press Enter. The command box turns into a hidden password field that names the provider
(`paste your OpenRouter API key …`). Paste and press Enter. The key is encrypted with the macOS Keychain and saved in
the app's data folder; the app only ever says whether a key is set, never shows it back. `/key clear` removes the
current provider's key. Each key is tied to the exact site it was saved for, so an OpenRouter key is never sent to
OpenAI or anywhere else, and requests never follow a redirect. For Anthropic, `ANTHROPIC_API_KEY` in the
environment wins over a stored key:

```sh
export ANTHROPIC_API_KEY=sk-ant-...
npm start
```

If you paste something that looks like a key into the address field or the command box, it is dropped on the spot
(nothing is searched or sent) and the bar says `that looks like an API key · use /key`. With no key, `/ask`, `/do`
and `/tldr` reply `no API key · type /key to add one`, and everything else works as normal.

## Commands

Type `/` in the command box (or press `/` anywhere on the home screen) to open the menu. ↑ ↓ move, Enter runs, Esc
closes.

| Command | What it does |
|---|---|
| `/work`, `/personal`, `/studio` | switch to that space and drive there on the road |
| `/home` | back to the road (on a web tab: open the home screen) |
| `/time …`, `/weather …`, `/car …`, `/pull …` | home-screen previews (listed in the menu on the home tab) |
| `/new`, `/close`, `/reload` | tab basics |
| `/space [name]` | list the spaces, or switch to one |
| `/history [words]` | this space's history, or search it |
| `/downloads` | this run's downloads |
| `/block` | turn tracker blocking off or on for this site |
| `/settings` | open the settings page |
| `/model [provider [model]]` | show or choose the AI provider and model |
| `/ask <question>` | ask about the current page; `@2` or `@github` in the question adds that tab's text (up to 4 tabs) |
| `/tldr` | a one-line gist and up to five bullets for the current page |
| `/do <task>` | let the agent act on the current page |
| `/key`, `/key clear` | add, replace or remove the key for the current provider |

Plain text that is not an address works like `/ask`. The home-screen commands come from the page itself
(`window.dotState()`), so new ones show up in the menu with no change to the shell.

**What `/do` asks you first.** A card appears under the command box, and nothing happens until you answer
(`allow ↵` or `cancel esc`; no answer in 60 seconds counts as no). It asks before leaving the current site, before a
click that looks like buy, send, publish, delete or submit, and before typing into a field that looks like personal
data. Password, one-time-code and payment fields are refused outright. A "no" is final for that run.

**Stopping.** While `/ask`, `/do` or `/tldr` runs, `stop esc` replaces the `/` hint. Click it or press Esc.

**Esc** does the first thing that applies: leave the `/key` field, answer a download or permission card with its
safe choice, close find, close the address suggestions, close the menu, close a list, decline an agent card, stop a
running agent, close the agent panel, leave the focused field.

**Keyboard:** ⌘T new tab, ⌘W close tab, ⌘⇧T reopen closed tab, ⌘L address field, ⌘R reload, ⌘F find,
⌘+ ⌘- ⌘0 zoom, ⌘⌥I developer tools. No others.

The address field takes URLs, `localhost:4173`, bare domains such as `example.com`, or search words (the engine
from settings). Only http, https and files inside this project folder can open.

## Checks

```sh
npm run check            # plain Node, no Electron: every module's own self-check
npm run smoke            # boots the real app hidden; prints one JSON line, exit 0 = pass
npm run e2e              # end-to-end checks through the real IPC, shell UI, pages and agent loop (hidden window)
npm run shot -- <dir>    # 16 screenshots of the bar into <dir>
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
  `Dot.app`'s smoke test and its fuses (run `npm run dist` first). It also proves the review fixes: the agent cannot
  carry page data to another site through home, a local file, an error page or a redirect; pop-ups; the leave-page
  sheet; quarantined downloads; the half-second card guard; favicons; a crashed bar or settings page coming back;
  saving soon after a change; and restored tabs loading only when shown. It relaunches the app once on its own
  throwaway folder to prove both spaces come back, and runs the screenshot mode once. Smoke, e2e and shot run with
  Chromium's mock keychain, so neither the key checks (a fake test key, stored encrypted, then removed) nor cookie
  encryption ever touch your real Keychain.
- `npm run shot` writes five scenes at 1280x800 and 1440x900 (home, `/` menu, a web page, an agent card, `/key`)
  plus six at 1280x800 (address suggestions, find, a download card, a permission card, the space list, the
  settings page). It runs from `app/`, so pass an absolute `<dir>`. The screenshots are drawn offscreen at 2x, so
  no window appears; macOS draws the traffic lights itself, so their space shows empty.

## Known gaps for the next pass

- **Real APIs never called.** Anthropic, OpenAI, OpenRouter and Ollama have only been checked against fakes and a
  local fake server. The first real `/ask` with each is the real test.
- **Window dragging, the traffic lights, the real right-click menu, devtools and the folder picker are untested
  by e2e.** They need a visible window and a mouse; every test here runs hidden.
- **Location, camera, microphone and screen sharing are untested end to end.** In the unsigned dev build a
  location request never reached the app (macOS holds it back), and allowing the others would touch real devices.
  Notifications stand in for them in e2e.
- **The blocked badge cannot say "blocking is off here".** Nothing tells the bar whether the current site is an
  exception, so `⦸` only appears when something was actually blocked.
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
- **Out of scope:** bookmarks, your own spaces, sync, extensions, passwords and autofill, printing, more than one
  window, tab dragging, streamed agent output, auto-update, signing and notarization, other platforms.
