# identity-autofill

Owns encrypted credentials, owner autofill, agent sign-in grants and identity compatibility.

## Entry points

`vault.js`, `wallet.js`, `owner-fill.js`, `autofill.js`, `trusted-signin.js`, `google-signin.js`, `onepassword.js`, `passkeys.js`, `preload-page.js`.

## Dependencies and consumers

Consumes safeStorage, profile binding and isolated page probes; main supplies checked owner routes and streaming supplies web headers.

## Invariants and impact

Passwords, card numbers and OTP secrets never reach AI. Fill only exact approved origins and scoped fields. Never wrap ordinary workers. Compatibility changes must preserve isolation and site protection boundaries. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§457. Fill the picked account’s name together with its password. A new password goes only into the fields `newFields` returns. Tell every login that was not saved through `notSaved`, also a new password that waits for the form, and a card or address in `offerSave`. A vault that is not `ok` gives no health result. Pass the tab’s own manager to `autofill`, never the profile’s current one.

§447. A page can answer the sign-in capture itself, so accept a capture only for the page’s own origin. A visible frame of another site counts as a payment form when filling (§48), not when offering to save.

§380. Settings listens for `onepassword:copy-progress` during its own transfer. Pass only item number and total to that exact Settings frame. Reporting can fail independently of the copy. The owner can still cancel between items.

§379. An unavailable authenticator hides new password checks and new weekly grants. Keep the existing report on Mac and let the owner turn off an existing schedule.

§376. A rejected Google sign-in opens a review before import. Cancel it when the original page or tab changes. Vault and 1Password availability may hide controls but never substitutes for checking approval for the individual operation.

§283 hides Touch ID reveal and disables direct Chromium password and cookie import on Windows.

§228 exposes `owner-fill.lookContents(P)` from the existing popup registry so theme/material changes reach live autofill chrome. It returns only webContents for that profile; fill contents and authority are unchanged. See [look propagation](extensions-plugins.md).

§42 owns owner address/card fill; §48 grants exact-site sign-in and masked verification. §112 with §118 owns Chrome identity; §119 retains verification exemptions. §124 restricts worker bootstrap to enabled Google hosts. §125 captures SPA outcomes and multi-step usernames only within the same form/container; ordinary typing alone saves nothing.

§155: a vault or wallet file in a newer build's format reads as locked and is never overwritten.

§126 overrides §48.4's platform-activation/fallback description. Platform and conditional availability probes report false, and unsupported client capabilities report false without removing unrelated Chromium capabilities. Explicit platform creation rejects with page-realm NotAllowedError. Get rejects only a nonempty allow list where every descriptor supplies nonempty transport hints drawn solely from internal, hybrid, nfc, ble or smart-card. USB-capable, missing/empty and unknown transport hints, and missing/empty allow lists, delegate to Chromium with a 15-second modal deadline that aborts native work. Conditional mediation and pre-aborted requests retain native cancellation behavior, with no Epoch deadline or toast. Convert iterable options once and preserve receiver/getter semantics. Private explicit requests retain their denial; preload exclusions remain. Hardware support is not proven by Node fixtures.

§174: a real click in a one-time code box lists fresh codes from connected mail (pattern-matched in Epoch, last ten minutes, never sent to a model) in the trusted field list; a pick fills only that box.

§334. Epoch creates new 1Password logins through stdin and opens existing items in the owner’s app. Settings selects the account and vault. Email-first fields use saved usernames only. Related-domain logins appear after exact matches. Copy, verified removal and CSV export require Touch ID. The encrypted Epoch record tracks successful transfers across restarts.

§335. Main generates 20-character passwords (`crypto.randomInt`, three 6-character groups, no ambiguous characters, one upper-case, at least one digit) for https/loopback new-password fields outside card forms and Private windows while the vault is available, and for Settings' add/edit login form (`vault:generate`). Picking `Use strong password` fills every visible new-password field (never `current-password`), presaves to Epoch's vault (replacing any earlier presave on the same form), and lets form submission update the username without duplicates while still offering 1Password when enabled. `onepassword.js` resolves `op` via `fs.realpath`, verifies its code signature (macOS `codesign` Team ID `2BUA8C4S2C`; Windows `Get-AuthenticodeSignature` via env var requiring `Valid` and a signer of exactly `O=Agilebits`, `C=CA`, `S=Ontario`, read as a whole subject of single-valued attributes (§337); other platforms refused) before any spawn including `--version`, and caches verdicts by real path, size, mtime and inode; failures surface `unverified` (`1Password CLI could not be verified`).

## Verification

`node test/autofill-spa.js`, `node test/credential-masking.js`, `node test/onepassword-workers.js`, `node test/w8-google.js`, `node test/w10-passkey.js`; suites `fill,phaseC,google,onepassword`. The `google` suite includes `test/e2eW10Passkey.js` in main/child frames; there is no separately selectable passkey suite. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [autofill.js](../../autofill.js) — Save-login detection + credential fill. MAIN fills username/password into the page&#39;s own fields; the model/renderer only ever learns &#34;signed in as…
- [credential-fields.js](../../credential-fields.js) — Shared classification for credential capture/fill, owner autofill and AI masking. Functions are injected as source.
- [google-signin.js](../../google-signin.js) — Google sign-in identity and owner-only recovery &#40;ARCHITECTURE.md 112&#41;. Also the sandboxed frame/worker preload.
- [mail-codes.js](../../mail-codes.js) — §174: one-time sign-in codes from the owner&#39;s connected mail, found by pattern inside Epoch &#40;never sent to a model&#41;. Offered only in owner-fill&#39;s…
- [onepassword.js](../../onepassword.js) — Optional 1Password bridge: when the &#96;op&#96; CLI is installed and the owner enables it in settings, Epoch can fill logins and 2FA codes on pages, save…
- [owner-fill.js](../../owner-fill.js) — The owner&#39;s own autofill of saved addresses and cards &#40;ARCHITECTURE.md 42&#41;. A real click &#40;or ArrowDown&#41; in a web tab&#39;s address or card field shows…
- [passkeys.js](../../passkeys.js) — Electron 45&#39;s roaming security-key account selection. Platform passkeys are unavailable &#40;ARCHITECTURE.md 126&#41;.
- [password-health.js](../../password-health.js) — Password health &#40;ARCHITECTURE.md 69&#41;: which saved logins are weak, reused or in a known breach. Worked out in main only, never in a renderer and…
- [shell/fill.css](../../shell/fill.css) — The owner&#39;s autofill list &#40;ARCHITECTURE.md 42&#41;: rows of 44 px in a 6 px frame &#40;= ROW&#95;H and PAD in owner-fill.js&#41;.
- [shell/fill.html](../../shell/fill.html) — Markup for Autofill.
- [shell/fill.js](../../shell/fill.js) — The owner&#39;s autofill list &#40;ARCHITECTURE.md 42&#41;. Main sends &#123; items: &#91;&#123;title, sub&#125;&#93;, sel &#125; and moves the selection from the page&#39;s arrow keys; a…
- [shell/google-signin.css](../../shell/google-signin.css) — googleSignInBar &#123; display: flex; align-items: center; flex: none; gap: 6px; max-width: 60%; padding: 0 2px 0 6px; color: var&#40;--accent&#41;; z-index:…
- [shell/google-signin.js](../../shell/google-signin.js) — A failed Google sign-in has one owner action, scoped to the active tab.
- [shell/preload-fill.js](../../shell/preload-fill.js) — Preload for the owner&#39;s autofill list &#40;fill.html&#41; only: one call &#40;pick an entry&#41; and one event &#40;what to show&#41;. The list never holds a card number…
- [totp.js](../../totp.js) — RFC 6238 codes. Secrets and generated codes stay in main except the owner&#39;s Touch-ID-gated view.
- [trusted-signin.js](../../trusted-signin.js) — Main-only grant policy and value-free verification probe. Pages can request attention, never permission.
- [twofactor.js](../../twofactor.js) — Owner-only page menu actions. QR pixels and setup keys stay in main and autofill world 1003.
- [vault.js](../../vault.js) — Login vault: Epoch&#39;s own encrypted store of site logins &#40;safeStorage, like keys.bin&#41;, one per profile. Passwords are NEVER shown to any AI and…
- [wallet.js](../../wallet.js) — Saved addresses and payment cards for the owner&#39;s own autofill &#40;ARCHITECTURE.md 42&#41;: one safeStorage-encrypted file per base profile, like…
<!-- generated:files:end -->
