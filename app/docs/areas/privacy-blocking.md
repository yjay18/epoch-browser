# privacy-blocking

Owns site permissions, threat checks, filtering, fingerprint protection and cookie-banner policy.

## Entry points

`permissions.js`, `safe-browsing.js`, `blocker.js`, `ai-marked.js`, `scriptlets.js`, `privacy-guard.js`, `preload-page.js`, `site-shield.js`.

## Dependencies and consumers

Consumes profile settings and web sessions; streaming owns the single web header listener; main installs hooks and trusted settings/shield routes.

## Invariants and impact

A page cannot grant itself a permission or edit another origin. Keep threat checks active when compatibility exceptions skip cosmetic or identity patches. Never send full visited URLs to reputation lookup. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. `badwareHit` has no exemption by path. A page asks about a picture once: `imgClean` remembers the address found clean.

§452. A scriptlet defines a page's property only through the kit's `accessor` in `preload-page.js`: a name nobody has used yet stays out of `for…in` and `Object.keys` until the page writes it on that object.

§450. The filter package takes a rule whole when its last option is a regex, so `adblock-lists/worker.js` drops such rules before they are read. Every engine is tried on ordinary addresses, and one that blocks any is refused. Bump `RULES_V` whenever the rules there change, or caches keep the old engine.

§447. Read a danger warning only while its page is in front; moving to another address drops it, but the flagged page itself showing first must not. Use the Apple graphics names only on a Mac. All compressed text of one picture shares one 1 MB allowance.

§442. `blocker.js` neither schedules nor runs list downloads while blocking is off in every non-private profile; changing `blocker` settings (once the engine is loaded) or `_setListUrls` re-evaluates the schedule, clearing both the hourly interval and the two-minute first-check timer when off while preserving the first-web-page wait and test hooks. `safe-browsing.js` requests the running platform's threat lists (`darwin` → `OSX`, `win32` → `WINDOWS`, `linux` → `LINUX`, others → `ANY_PLATFORM`) plus `ANY_PLATFORM` and the Android potentially-harmful-application list, with test-injected platform support.

§431. Opt-in `blocker.aiMarked` (default `false`) hides AI-marked content in the isolated preload world via `epoch:page-policy`: bundled `data/ai-sites.txt` on Google/Bing/DuckDuckGo image results, user `blocker.aiSites` (managed in Settings and the "Mark site as AI" link menu) across web/image results, HTTP-cache-only (`cache: 'only-if-cached'`, 512 KB cap, never network) image metadata inspection (`ai-marked.js`), and verified public platform labels (YouTube Watch/Shorts, Pixiv). Respects `blocker.enabled` and per-site `blocker.exceptions`.

§430. `blocker.js` includes `peter-lowe` and `ublock-badware`; top-level `ublock-badware` network blocks (`blocker.badwareHit`, respecting `@@` exceptions and blocking exceptions) open `pages/dangerous.html` via `safe-browsing.js` with `"uBlock badware risks"` attribution.

§429. While AI features are off, search result page loads open the engine's AI-free page: Google's Web view, Bing's `-ai` switch, and the noai hosts of DuckDuckGo and Brave Search. Blocking settings and site exceptions do not change it.

§425. Chromium component downloads are disabled from process startup, including smoke and shot. Keep the first-page gate for browser background jobs.

§416. A private permission choice belongs to the current session. Refuse disk retries through both Settings and the site panel.

§406. Never queue a failed Always allow grant for a later write. Apply a failed block or revocation this session and keep a retry visible, even for an origin whose last decision was removed.

§405. Site settings shows saved or requested decisions on Access. Filter remembered handlers to the exact origin. Validate the chosen handler and use the sending window for all site actions. Clear data and site reset start on Cancel.

§380. Canvas export requests frequent readback only on the private temporary surface. The page’s own context remains untouched. Keep the 1080p limit in the hidden guard suite.

§378. Feedback includes the 12-character build id shown in its sheet when a valid revision is packaged. The full commit stays local unless the owner copies build details.

§374. After the primary history commit, attempt the other selected stores separately. Settings reports the categories it could not clear and never echoes a disk error. Only clear recovery views after Resume accepts the write.

§373. Clear the profile history file before dismissing recovery and clearing related stores. A refused write returns an error to Settings and leaves the history visible.

§365. Send feedback leaves screenshot, page address and diagnostics off. Only an explicit screenshot request reads page pixels. Cancelled or stale captures cannot attach. The address switch reveals the actual sanitized address before sending. Private windows offer none of these attachments.

§357. Distinguish a one-document retry from a saved site reset. The retry changes no setting. Keep blocking enabled elsewhere and keep all other privacy and permission decisions as they were. A reviewed reset and its matching Undo write all affected preferences together.

§353. After a confirmed history clear, dismiss History and invalidate suggestions in all of that profile’s bars. Ignore results already in flight.

§347. Dismissal refuses the current request without storing a decision. Route requests to the window holding the tab or web panel. Recheck ownership on reply. Only Always block and Always allow persist. Temporary grants end on leaving the origin or closing that tab and screen grants last one use.

§343. Confirmed history clearing empties the sending profile's in-memory recently closed tabs before asynchronous cleanup. It also invalidates older Chat Undo tokens, even if an entry has rolled out of the list.

§266 checks the complete frame tree, probes reachable frames in isolated worlds and withholds a clip if any frame cannot be verified. Mic lyrics require fresh session consent and pause for audible diverted playback, including private windows and PiP.

§260 blocks lyric uploads in private windows, while AI is off, and during calls detected from device permission requests or isolated-world MediaStream playback. Mic lyrics consult all Epoch tabs and pause for audible tabs. Device permission markers last until cross-document navigation.

§257 adds a short-lived, source-bound display-capture grant and registers the exact hidden listener with the internal microphone arm.

§268 warms the annoyance engine's host scriptlet cache (`cachedFor(url, annoyanceFor(Pr, url))`) on main-frame navigation starts when annoyances apply, and extends `sitesw` to verify annoyance network rules, real `easylist-newsletters` scriptlets, `#annoyancesOn`, `#shieldAnnoyances`, and `Site broken?` clearing an active per-site `annoyances: false` override.

§261 adds default-on Hide annoyances in Settings → Privacy → Blocking and in the shield. Ad blocking and its site exceptions govern both filter engines. The shield saves a per-site override and reloads. Site broken? clears the override and turns both engines off for the site. Reload open pages after changing the profile-wide setting. Incognito follows its parent. Four EasyList components refresh with the existing daily filter update. Hidden suite `sitesw` exercises the switches on a loopback page.

§256 amends §254: error-ring lines carry `profileId` and `incognito` tags (mapped from `webContents.session` via `spaces.onSession` with `profiles.ofWebContents` fallback and fail-closed non-persistent handling) so reports include only app-wide and sending-profile lines and never private-window or other-profile lines; `replyTo` rejects `,`, `;`, `<`, `>`, `"`, whitespace and control characters.

§254 adds an off-by-default Recent errors switch backed by a memory-only 20-line main-process ring (≤300 chars/line, `~` for home, origin-only URLs, never written to disk) whose exact snapshot is shown in the sheet before sending as `errors` (≤8,192 chars); optional `replyTo` is sent only when typed. Private windows strip `errors` along with screenshot and page address.

§245: Nothing uploads a log. Send feedback sends only what the sheet shows, only on Send. Main owns the masked JPEG and URL; private windows strip both. The cookie-less epoch-http POST has a 30-second timeout, no redirects and a 4 MB cap. Preview preparation stays local and window memory clears on close/recovery. [Shell](shell-ipc.md) owns the sheet and exact-sender IPC.

§239 keeps shipped/cached blocking and threat data available at startup. The blocker schedules its first check two minutes after the first owner web navigation and then hourly. Safe Browsing database-open refresh, key/setting-triggered background refresh and its 15-minute timer wait on the same session gate. Direct fixture-backed refresh/listUrls hooks keep their test behaviour.

§32 owns prefix-based Safe Browsing. §33 amends earlier no-preload rules with bounded scriptlet delivery. §69 owns fingerprint/banner/DNS choices. §112 and §119 exempt verification documents and descendants while ordinary pages retain protection. §85 scopes clearing and site data to a profile.

§167: YouTube frames also get Epoch's own `media-ad-skip` scriptlet (an ad needs the player's ad state and ad UI; it is muted, moved to its end, skipped and hidden, then the owner's mute and speed are restored). Filter lists refresh daily.

§155: Clear history also empties resume snapshots, archived tabs, the recall index and pre-import snapshots; clearing cookies removes those snapshots too.

§156: a frame makes one blocking call. `epoch:page-policy` carries the scriptlets and privacy answers; the two older channels remain as a fallback.

§153 binds outgoing Home agent checks to a regular destination before a warning can replace a renderer. Owner Continue retains its gesture/token and session checks and routes registered tabs through the shared tab navigation boundary; returning Home checks the actual surface rather than its pending URL.

§186. Per-site JavaScript, autoplay, mobile site, dark page and hidden elements live in `site-switches.js` (settings `siteSwitches`). See §357 for the reviewed reset and temporary retry. Every request sends Global Privacy Control.

§187: screen sharing lists screens and windows in its card; the chosen one is shared.

§188: page loads lose the tracking parameters the lists' `$removeparam` rules name (`blocker.cleanUrl`); a failed load on a network behind a sign-in page opens it, with HTTPS-only paused in that tab.

§211: sites come from the Public Suffix List; local pages from broad folders read only themselves; card numbers are redacted before shorter rules.

§216: WebRTC only uses the default network's public address (`default_public_interface_only`) in every page.

§217: a site asking for a client certificate shows a Certificate card in its window (pick one, or Don't use one).

§218: autoplay off also refuses `play()` without a click, for media never added to the page.

## Verification

`node blocker.js`, `node ai-marked.js`, `node safe-browsing.js`, `node permissions.js`, `node test/wave3-guard.js`, `node test/cloudflare.js`; suites `safe,scriptlets,w3guard,permissions,google,aimarked`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [ai-marked.js](../../ai-marked.js) — Hide AI-marked content &#40;§431&#41;: built-in and user AI sites on search results, HTTP-cache-only image tags and verified platform labels.
- [blocker.js](../../blocker.js) — Ad and tracker blocking.
- [cloudflare.js](../../cloudflare.js) — Verification documents need the engine&#39;s own APIs, not site privacy/identity shims.
- [https-only.js](../../https-only.js) — HTTPS-only mode &#40;ARCHITECTURE.md 69&#41;. blocker.js&#39;s sole onBeforeRequest asks here first: an http:// main-frame load becomes https:// &#40;local names…
- [pages/wave3-guard-settings.js](../../pages/wave3-guard-settings.js) — 69: Settings › Privacy &#40;fingerprinting, cookie banners, HTTPS-only, secure DNS, site exceptions&#41; and Settings › Passwords › Check passwords.…
- [permissions.js](../../permissions.js) — Per-site permission prompts. Only explicit Always choices are remembered per origin.
- [preload-page.js](../../preload-page.js) — The one preload web pages get &#40;ARCHITECTURE.md 30&#41;, registered on every web session by streaming.js; web tabs and ghosts set…
- [privacy-guard.js](../../privacy-guard.js) — Fingerprint protection and cookie-banner rejection &#40;ARCHITECTURE.md 69&#41;. The page preload &#40;preload-page.js&#41; asks once per frame, synchronously,…
- [privacy.js](../../privacy.js) — Clear browsing data: history, cookies and site storage, cache; of the sender&#39;s whole profile &#40;17.9&#41;. Settings page only, confirmed there.
- [safe-browsing.js](../../safe-browsing.js) — Local threat lists and Google&#39;s v4 Update API. No URL is sent to a reputation service; only matching 4-byte prefixes.
- [scriptlets.js](../../scriptlets.js) — Epoch&#39;s scriptlets: the table of names, aliases and trust for &#96;&#35;&#35;+js&#40;name, args…&#41;&#96; filters, and their self-check.
- [secure-dns.js](../../secure-dns.js) — Secure DNS &#40;ARCHITECTURE.md 69&#41;: the owner&#39;s DNS-over-HTTPS choice, browser-wide &#40;settings.dns is a shared key&#41;, applied with…
- [site-shield.js](../../site-shield.js) — The shell&#39;s site popover. The target is attested again on every edit; a page cannot choose another origin.
- [site-switches.js](../../site-switches.js) — §186: the shield&#39;s per-site switches: JavaScript, autoplay, mobile site, dark page and hidden elements. Per profile in…
<!-- generated:files:end -->
