# privacy-blocking

Owns site permissions, threat checks, filtering, fingerprint protection and cookie-banner policy.

## Entry points

`permissions.js`, `safe-browsing.js`, `blocker.js`, `scriptlets.js`, `privacy-guard.js`, `preload-page.js`, `site-shield.js`.

## Dependencies and consumers

Consumes profile settings and web sessions; streaming owns the single web header listener; main installs hooks and trusted settings/shield routes.

## Invariants and impact

A page cannot grant itself a permission or edit another origin. Keep threat checks active when compatibility exceptions skip cosmetic or identity patches. Never send full visited URLs to reputation lookup. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§32 owns prefix-based Safe Browsing. §33 amends earlier no-preload rules with bounded scriptlet delivery. §69 owns fingerprint/banner/DNS choices. §112 and §119 exempt verification documents and descendants while ordinary pages retain protection. §85 scopes clearing and site data to a profile.

## Verification

`node blocker.js`, `node safe-browsing.js`, `node permissions.js`, `node test/wave3-guard.js`, `node test/cloudflare.js`; suites `safe,scriptlets,w3guard,permissions,google`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [blocker.js](../../blocker.js) — Ad and tracker blocking.
- [cloudflare.js](../../cloudflare.js) — Verification documents need the engine's own APIs, not site privacy/identity shims.
- [https-only.js](../../https-only.js) — HTTPS-only mode (ARCHITECTURE.md 69). blocker.js's sole onBeforeRequest asks here first: an http:// main-frame load becomes https:// (local names…
- [pages/wave3-guard-settings.js](../../pages/wave3-guard-settings.js) — 69: Settings › Privacy (fingerprinting, cookie banners, HTTPS-only, secure DNS, site exceptions) and Settings › Passwords › Check passwords.…
- [permissions.js](../../permissions.js) — Per-site permission prompts (allow once / always / deny), remembered per origin. Everything not listed is denied.
- [preload-page.js](../../preload-page.js) — The one preload web pages get (ARCHITECTURE.md 30), registered on every web session by streaming.js; web tabs and ghosts set…
- [privacy-guard.js](../../privacy-guard.js) — Fingerprint protection and cookie-banner rejection (ARCHITECTURE.md 69). The page preload (preload-page.js) asks once per frame, synchronously,…
- [privacy.js](../../privacy.js) — Clear browsing data: history, cookies and site storage, cache; of the sender's whole profile (17.9). Settings page only, confirmed there.
- [safe-browsing.js](../../safe-browsing.js) — Local threat lists and Google's v4 Update API. No URL is sent to a reputation service; only matching 4-byte prefixes.
- [scriptlets.js](../../scriptlets.js) — Dot's scriptlets: the table of names, aliases and trust for ##+js(name, args…) filters, and their self-check.
- [secure-dns.js](../../secure-dns.js) — Secure DNS (ARCHITECTURE.md 69): the owner's DNS-over-HTTPS choice, browser-wide (settings.dns is a shared key), applied with…
- [site-shield.js](../../site-shield.js) — The shell's site popover. The target is attested again on every edit; a page cannot choose another origin.
<!-- generated:files:end -->
