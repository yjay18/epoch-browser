# profiles-spaces

Private drawing drops keep cards in memory. Private tabs supply neither card snapshots nor lift-preview thumbnails.


Owns browser identity folders, unlock/window binding, shared space sessions and private windows.

## Entry points

`profiles.js`, `spaces.js`, `space-merge.js`, `incognito.js`.

## Dependencies and consumers

Consumes storage/migration helpers; tabs, panels, site apps and web-session hooks use its profile identity. Identity and settings stores remain profile-bound.

## Invariants and impact

Profiles never share browsing sessions. Private windows use memory sessions and no migration. Failed space consolidation prevents the profile window opening; retain source partitions for recovery. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Deleting a space asks its pages first. A deleted profile’s spending rows stay up to 100 days, because the shared limits count them; `PRIVACY.md` says so.

§447. When a profile locks or is deleted, set `W.quiet` before closing its windows: no page or download question may keep them open. Reset it if the delete is refused.

§439. Both Live modes require the same private grants as Realtime. Recheck grants on tools, transcript, usage and heartbeat. Keep private usage transient.

§438. Gate Realtime microphone packets on private AI, the bound sender and both unexpired private voice grants. Keep private usage transient and transcripts in memory.

§381. The visualizer’s saved recording IDs are profile-local. Do not copy them into the private settings seed. Treat them as identifying preference data, including in backups.

§379. The profile list sent to Settings includes canLock. Show the locked state independently of the ability to change it. Never treat this display property as approval.

§366. Failed shared or per-profile settings writes leave memory, other windows and other profiles unchanged. An unreadable browser-wide AI choice is off until recovered.

§361. Unknown newer registry, profile metadata and spaces formats cannot be rebuilt from defaults. Recovery checks all ordinary profile folders before opening one, including the last-used and other profiles.

§349. Regular tab search can focus a tab in another window of that same profile. A private window has only its own open tabs. Keep archived tabs and tabs:focus-result unavailable there.

§342. When the saved space list is missing or damaged, recover valid ids from the primary and secondary session windows before restoring tabs. The same profile limit and id checks apply.

§283 hides Touch ID locks on Windows and uses native path separators for private storage checks.

§256 amends §254: recent-error lines are tagged by `profileId` and `incognito` (resolving `render-process-gone` `webContents` through its `session` via `spaces.onSession` and `profiles.ofWebContents`) so a normal profile's report only receives app-wide lines and its own profile's lines, never private-window or other-profile lines.

§254 keeps private-window feedback stripped of auto-captured browser state: main omits screenshot, page address and recent errors in private windows while retaining the report ID, note, optional typed reply email and version/system/chip metadata.

§245 permits explicit feedback in private windows, with only note and version/system/chip metadata. Main never prepares or sends an image or page address there; feedback state stays in window memory. The four feedback IPC channels are explicitly classified by the private-window channel audit.

§241.1 gives the bundled tour example its own isolated temporary session in private windows too. Owner requests for ordinary temporary tabs remain refused there. The quick tour can demonstrate the real shield without leaving the private session boundary or contacting a provider.

§240 permits reopening the quick tour in private windows without saving completion. Welcome choices and shared tour setting writes are refused there. AI setup and the Settings AI tour route remain unavailable in private windows.

§153 gives each window/space its own persistent Home, created lazily when shown. Restore never adds legacy Home records as regular tabs; writers omit the implicit item and preserve Home-active selection through inactive regular rows, including saves made before a background space is visited. Recovery explicitly applies the restored selection even when its space is already current. Private windows keep memory-only sessions and themes. Space deletion excludes Home from tab counts/moves and disposes it only after removing the space.

§85 overrides §14.6 and §17.3.4 isolation: every space in a saved profile shares Home’s sign-ins, history and site storage. Spaces organize tabs/bookmarks/dashboard metadata. §17 retains unlock and sender ownership; §25 retains private-window restrictions.

§143 stores home-theme.json with profile preferences; absent choices default existing/new profiles to Dotted. Private profiles use memory-only choices and never write the saved profile. See [home themes](dashboards-widgets.md).

§175: deleting a profile stops, changing nothing, while any of its windows is still open.

## Verification

`node profiles.js`, `node spaces.js`, `node incognito.js`, `node test/w6-spaces.js`; suites `pass45,spaces,d1,migration,relaunch`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [incognito.js](../../incognito.js) — Incognito windows: one per saved profile, an in-memory session, nothing written to disk, AI and agents off until the owner turns them on for that…
- [profiles.js](../../profiles.js) — Browser profiles &#40;Chromium-style, one window per profile&#41;: the registry, folders, window binding, sender -&#62; profile,…
- [space-merge.js](../../space-merge.js) — One-time move to the profile&#39;s Home session. Old Chromium partitions stay on disk for recovery.
- [spaces.js](../../spaces.js) — Spaces: named sets of tabs inside a profile, sharing its Home browsing session and sign-ins. Each has a home tab. Each profile keeps its own list…
<!-- generated:files:end -->
