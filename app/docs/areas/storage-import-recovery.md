# storage-import-recovery

Owns atomic private storage, migration, importer staging, backups, recovery and updates.

## Entry points

`store.js`, `store-transaction.js`, `migrate.js`, `importers/index.js`, `backup.js`, `recovery.js`, `updates.js`.

## Dependencies and consumers

Consumes explicit profile paths, importer fixtures and signed build metadata; profile/identity stores rely on its atomic writes and transaction rollback.

## Invariants and impact

Never run importers on real browser profiles in tests. Stage and verify before switching; preserve recovery copies. Backups exclude keys/tokens and updates verify identity before swapping bundles. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Use `savePrivate` wherever the caller then says “saved”; `writePrivate` answers `false` for a file it must not touch. A new small store joins `smaller` in `data-format.js`, so a newer Epoch’s file is left alone. An unusable file is moved aside, never replaced by an empty one; when `setAside` answers `false` it stays and nothing is written over it.

§449. Copy a Dot folder only when it holds Dot’s own stores. `port-dot.js` `canSkip` lets the owner start without it, never while Dot runs or a finished copy is moving. §447. A staged restore is removed the moment a quit is called off, and `window.json` stays out of backups.

§443. On GitHub feeds (`https://github.com/yjay18/epoch-browser/releases/latest/download/` and early `https://github.com/yjay18/epoch-browser/releases/download/early/`), `updates.js` follows HTTPS redirects manually (`redirect: 'manual'`, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, max three hops). Regular `latest` requests may redirect only to the same repository's `releases/download/v<major>.<minor>.<patch>/` with the identical filename (matching the version of a named download), and only `release-assets.githubusercontent.com` may serve the final bytes without redirecting again. Blob feeds keep the strict no-redirect rule. Signature, SHA-512, size, zip, code-signing and PE checks stay unchanged, and a refused Windows `writePrivate` fails staging explicitly. Existing early-channel fallback rules stay unchanged. Update restart prompts format versions with `alpha` from `pages/ui-copy.js` while leaving `update-state.json`, `update-history.json`, manifests and files plain numbers. Update hosts contacted on GitHub feeds: `github.com` and `release-assets.githubusercontent.com`.

§442. `updates.js` exports `channel()` backed by the live update controller: `manual` when no `updateFeed` is configured, otherwise `early` or `regular` from saved update state. Feedback reads it directly without duplicating `update-state.json` persistence.

§424. On packaged macOS first launch, `port-dot.js` clones the previous profile and connector tokens before restore. Never overwrite Epoch stores or disclose Keychain input or output. A completed stage resumes before normal startup. Run `node port-dot.js` with its injected fake runner.

§375. Keep verification mandatory on install. Discard missing or unverifiable candidates, free staging independently of update history and allow another check. Preserve a valid download on insufficient room for the Mac copy. A switch write must succeed before the channel changes. About tracks updates:changed across windows.

§373. History retains dirty state through a failed write and retries from live data, at most four times. A synchronous save supersedes queued and in-flight data only on success. Never reapply an earlier snapshot at close. Confirm removal only after the history file commits.

§370. Save open editors before archiving. Include a validated board-drafts record only with its matching board. Refuse an unmatched pending local board change during preview and staging.

§368. Treat weekly backup failures per schedule. Never advance the success date on failure or remove archives by scanning names in a folder. Save only the last four owned weekly names in the encrypted configuration. Weekly passwords are present only while enabled. The initial switch is a draft until the first successful archive.

§366. `writePrivate` returns false for a protected file. Check for this explicitly when saving settings. Do not report a protected or failed write as a success or notify listeners. Only the exact protected path is affected.

§364. Check the Resume version and verify an interrupted copy before replacing session.json. Retry failed copies on save. Clear history cancels deferred and pending recovery.

§362. Large history and bookmark v1 lists use data-format.readList with the existing count limits. Partial or unknown large input must stay in place without later writes. Do not change global JSON limits.

§361. Check critical file versions in data-format.js before migration and before applying an unstarted backup. Verify compatibility again after restore or rollback. The check is per file format. Keep v first in these writers. Never infer compatibility from an app version.

§360. Use recovery.prepare before migration. Verify the whole pending restore before live changes. Do not remove unproven additions or continue into profile writes after an uncertain rollback. Check backup.js, recovery.js, launch-guard.js and the hidden home18 child.

§352. Browser import bounds are 10,000 bookmarks, 10,000 logins and 50,000 history rows. Expose a partial result only if a source record remains beyond the bound. Keep clipboard reports counts-only and ignore untrusted limits. File exports use their own parser limits.

§351. Choose files and drops share the existing export preview. Show bounded file errors and category failures without forwarding OS exception text. Validate in the hidden ui suite and with node test/wave3-import.js using synthetic files only.

§342. `session.js` saves at most 16 MiB for all windows, including the final local-file proof. The session reader accepts older output up to 32 MiB. An oversized set of destinations alone must leave the previous good file in place. Keep the shared JSON limits unchanged.

Done closes the active Import tab from the completed report.

§283 limits direct Windows browser imports to Chrome and Edge bookmarks and history. §301 enables About update controls on packaged Windows. Windows x64 verifies the signed installer hash and MZ header, then launches NSIS at quit.

§267 clears staged early builds on opt-out and checks the current channel before staging is marked ready and at install entry. Pending restart prompts apply only to their original candidate.

§§247, 249–252 replace per-profile update state and retire the GitHub-token route completely: `updates.js` stores one app-wide state at `ctx.root/update-state.json` and the last 10 sanitized check results at `ctx.root/update-history.json`, coalesces concurrent checks into one download, enforces one install lock (`Already installing`), prompts once in the most recently focused unlocked window (`profiles.recentList()`), checks once daily when any unlocked profile has automatic updates on (after `first-web-page.seen`), and purges any legacy `github-updates` key slot across shared keys and every profile with a key file (including locked profiles via `profiles.onUnlock` as they unlock, setting `tokenCleared` only once all are purged). Every feed manifest requires the matching platform, matching `channel` (`regular` or `early`), cleaned `notes` (≤500) and a valid Ed25519 `sig` verified against `release-config`'s `updateKey`; missing keys refuse updates. `updates:early` toggles app-wide early builds (reads both manifests and takes the newer valid one; off never downgrades). On packaged macOS builds, first launch outside `/Applications` prompts `Move Epoch to Applications?` (`Not now` remembered app-wide, asked again only once when an update is ready); `Move` is offered only when `!isInApplicationsFolder()`, guards repeated clicks, releases the single-instance lock, refuses running copies (`Quit the other Epoch first`) and equal/newer `/Applications/Epoch Browser.app` versions (`A newer Epoch is already in Applications` via `Info.plist`), and re-takes `requestSingleInstanceLock()` whenever the process stays running (quitting on `false`). Already in `/Applications` without write access reports `not-writable` (`Epoch can't update itself here`) with no Move button and no download. Existing ZIP/hash/signing/identity/Gatekeeper/version/swap/rollback gates remain. Node: `node test/updatefeed.js`; hidden: `updatefeed`.

§426. The signed feed uses `epoch-update-<arch>.json` and `Epoch-Browser-<v>-<arch>.zip`. Keep the configured Blob origin and require Ed25519 signatures.

§236 adds Helium (`net.imput.helium/Default` under the supplied Application Support root) to Chromium detection and the generated Import source picker. The confirmed Keychain identity is service `Helium Storage Key`, account `Helium`; both lookup stages enforce that pair, without guessed fallbacks. Existing consent, private-window refusal, disposable copies and transaction rules apply unchanged. `importers/fixture.js` creates a synthetic Helium bookmark/login folder and a provider that requires the exact service/account pair; `node importers/chromium.js` checks detection, bookmarks, login decryption and both security CLI argument lists using fakes, and `node test/wave3-import.js` checks the import handlers. Hidden `w3import` checks the picker and fixture preview.

§238 samples absence of Profiles/profiles.json and uses migrate.hasLegacy before migration; any root legacy store or space partition excludes onboarding, including unreadable originals. §240 keeps that detector and replaces the card with welcome sheets. Shared tour.seen records an explicit dismissal or completion without changing migration eligibility. §239 gates automatic token-backed GitHub network checks until the first owner tab/site-app navigation; its timer and local offerRestart retries still run from launch. Manual update checks remain explicit.

§17 defines byte-verified profile migration and retained originals. §52 owns encrypted backup, opt-in reason-only crash logs and signed/notarized update verification. §71 expands import sources; §83 revises import presentation. §85 owns session consolidation in profiles-spaces, including retained old partitions. §155 adds Notes and five more stores to backups, prunes pre-import snapshots (newest only, seven days), syncs `writePrivate` before its rename, keeps files that failed to read or belong to a newer build's format, and removes week-old update leftovers.

§175: backups also carry accounts metadata, widget types, dashboard defaults, focus, site time, password health, captures, meeting notes, captions, downloads, bar mode, outside apps and agents, recommended models, art, spending and the /draw library; Recall and the local-file proof key stay out.

§207: two launches in a row that never finish starting turn on safe mode (no tabs reopened, extensions off) through `launch-guard.js`.
§209: Settings › Privacy › Storage shows replays, the Recall index and space snapshots beside their caps (`storage-use.js`).

§220: `store.writeSoon` saves in the background (history's timed save); `flushSoon` writes what waits before a window closes.

§226: temporary-file removal in the background writer is best effort on both failed and superseded writes. Cleanup failures cannot reject the drain or strand `flying`; `node store.js` verifies that subsequent saves still land.

§335: `importers/files.js` accepts trimmed, case-insensitive password CSV exports from Chrome, Edge, Brave, Firefox, Safari/Apple Passwords, 1Password, Epoch (`Website`), Bitwarden (`login_uri`/`login_username`/`login_password`/`login_totp`, filtering `type === 'login'`) and LastPass (`totp`), taking the first usable http(s) URL per cell. Valid `otpauth://totp/` URIs and bare base32 secrets attach through `totp.parse`; invalid TOTP values are skipped while their logins still import, and the import summary adds a `One-time codes` row only when at least one TOTP cell was present. CSV cells remain plain data.

§337: in a LastPass file (`grouping` and `extra` columns) a secure note (address `http://sn`) counts as skipped, not failed. An address without a scheme imports as https when it reads as a host (a last label starting with a letter, or a four-part IPv4 address; international names included), as 1Password, LastPass and Bitwarden keep typed addresses; a mixed Bitwarden list splits before each such address. The Trash offer for an imported CSV keeps the digest of the text that import read.

## Verification

`node store.js`, `node migrate.js`, `node importers/index.js`, `node backup.js`, `node recovery.js`, `node updates.js`, `node test/wave3-import.js`; suites `migration,crash,phaseF,w3import`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [backup.js](../../backup.js) — Portable local archives. Only Epoch-owned stores enter; browser partitions, credentials and symlinks never do.
- [data-format.js](../../data-format.js) — §361. Check the version of Epoch&#39;s profile stores before migration, restore or normal startup can rewrite them. Never open a Chromium partition or…
- [importers/chromium.js](../../importers/chromium.js) — Main-only browser readers. Every database is opened from a private, disposable copy, including its WAL/journal.
- [importers/files.js](../../importers/files.js) — File import: a passwords CSV and a bookmarks HTML export dropped onto Epoch. Pure parsers &#40;no Electron, no disk here — the caller reads the file…
- [importers/index.js](../../importers/index.js) — Main-only import orchestration. Shell IPC, fixture-only tests, one target, one backup, isolated categories.
- [importers/safari.js](../../importers/safari.js) — Main only. Safari&#39;s protected files are read from disposable copies; no Keychain access.
- [importers/source-path.js](../../importers/source-path.js) — Reject links before reading any source profile, metadata or SQLite sidecar.
- [importers/temp-copies.js](../../importers/temp-copies.js) — Only marked, private Epoch import directories are recovered; source paths never enter this registry.
- [launch-guard.js](../../launch-guard.js) — §207: crash-loop safe mode, and the &#34;it started&#34; mark an update waits for &#40;§208&#41;. Each launch is marked as starting before any window opens and as…
- [migrate.js](../../migrate.js) — The one-time, zero-loss move of the pass-3/pass-4 data at the userData root into the first profile &#40;Profiles/default&#41;: stage copies, verify them…
- [pages/import-samples.js](../../pages/import-samples.js) — Preview formatting is shared with the reader so duplicates are removed before the five-row limit.
- [pages/import.css](../../pages/import.css) — Styles for import.
- [pages/import.html](../../pages/import.html) — Markup for Import.
- [pages/import.js](../../pages/import.js) — Import controls mounted in the trusted shell. Source strings use textContent; secrets never reach this view.
- [port-dot.js](../../port-dot.js) — One-time macOS port before any profiles, sessions or encrypted stores open. Node-only checks use an injected runner.
- [recovery.js](../../recovery.js) — A per-profile dirty marker. Logs contain process reasons only, never page data, and are opt-in.
- [shell/import-view.js](../../shell/import-view.js) — Import is painted in the trusted shell; its backing tab has no bridge.
- [storage-use.js](../../storage-use.js) — §209: how much the profile&#39;s capped stores use, for Settings › Privacy › Storage: agent replays, the Recall index and space snapshots, each beside…
- [store-transaction.js](../../store-transaction.js) — Vault/wallet writes and pre-import snapshots share one profile transaction.
- [store.js](../../store.js) — Tiny shared file helpers for everything under userData.
- [updates.js](../../updates.js) — Signed app-wide feed updates &#40;§247, §249–§252&#41;. Every release passes signature, hash, zip, identity, and Gatekeeper checks.
<!-- generated:files:end -->
