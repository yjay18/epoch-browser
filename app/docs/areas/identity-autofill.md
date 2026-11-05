# identity-autofill

Owns encrypted credentials, owner autofill, agent sign-in grants and identity compatibility.

## Entry points

`vault.js`, `wallet.js`, `owner-fill.js`, `autofill.js`, `trusted-signin.js`, `google-signin.js`, `onepassword.js`.

## Dependencies and consumers

Consumes safeStorage, profile binding and isolated page probes; main supplies checked owner routes and streaming supplies web headers.

## Invariants and impact

Passwords, card numbers and OTP secrets never reach AI. Fill only exact approved origins and scoped fields. Never wrap ordinary workers. Compatibility changes must preserve isolation and site protection boundaries. Changes affect the consumers above; include their boundary checks when selecting tests.

## Current rules

§42 owns owner address/card fill; §48 grants exact-site sign-in and masked verification. §112 with §118 owns Chrome identity; §119 retains verification exemptions. §124 restricts worker bootstrap to enabled Google hosts. §125 captures SPA outcomes and multi-step usernames only within the same form/container; ordinary typing alone saves nothing.

## Verification

`node test/autofill-spa.js`, `node test/credential-masking.js`, `node test/onepassword-workers.js`, `node test/w8-google.js`; suites `fill,phaseC,google,onepassword`. See [test selection](../testing.md).

## Files

<!-- generated:files:start -->
- [autofill.js](../../autofill.js) — Save-login detection + credential fill. MAIN fills username/password into the page's own fields; the model/renderer only ever learns "signed in as…
- [credential-fields.js](../../credential-fields.js) — Shared classification for credential capture/fill, owner autofill and AI masking. Functions are injected as source.
- [google-signin.js](../../google-signin.js) — Google sign-in identity and owner-only recovery (ARCHITECTURE.md 112). Also the sandboxed frame/worker preload.
- [onepassword.js](../../onepassword.js) — Optional 1Password bridge: when the op CLI is installed and the owner enables it in settings, Dot asks 1Password to supply a credential (the…
- [owner-fill.js](../../owner-fill.js) — The owner's own autofill of saved addresses and cards (ARCHITECTURE.md 42). A real click (or ArrowDown) in a web tab's address or card field shows…
- [passkeys.js](../../passkeys.js) — Electron 45's native WebAuthn path. Signing capabilities come from the running app, never page text or settings.
- [password-health.js](../../password-health.js) — Password health (ARCHITECTURE.md 69): which saved logins are weak, reused or in a known breach. Worked out in main only, never in a renderer and…
- [shell/fill.css](../../shell/fill.css) — The owner's autofill list (ARCHITECTURE.md 42): rows of 44 px in a 6 px frame (= ROW_H and PAD in owner-fill.js).
- [shell/fill.html](../../shell/fill.html) — Markup for Autofill.
- [shell/fill.js](../../shell/fill.js) — The owner's autofill list (ARCHITECTURE.md 42). Main sends { items: [{title, sub}], sel } and moves the selection from the page's arrow keys; a…
- [shell/google-signin.css](../../shell/google-signin.css) — googleSignInBar { display: flex; align-items: center; flex: none; gap: 6px; max-width: 60%; padding: 0 2px 0 6px; color: var(--accent); z-index:…
- [shell/google-signin.js](../../shell/google-signin.js) — A failed Google sign-in has one owner action, scoped to the active tab.
- [shell/preload-fill.js](../../shell/preload-fill.js) — Preload for the owner's autofill list (fill.html) only: one call (pick an entry) and one event (what to show). The list never holds a card number…
- [totp.js](../../totp.js) — RFC 6238 codes. Secrets and generated codes stay in main except the owner's Touch-ID-gated view.
- [trusted-signin.js](../../trusted-signin.js) — Main-only grant policy and value-free verification probe. Pages can request attention, never permission.
- [twofactor.js](../../twofactor.js) — Owner-only page menu actions. QR pixels and setup keys stay in main and autofill world 1003.
- [vault.js](../../vault.js) — Login vault: Dot's own encrypted store of site logins (safeStorage, like keys.bin), one per profile. Passwords are NEVER shown to any AI and NEVER…
- [wallet.js](../../wallet.js) — Saved addresses and payment cards for the owner's own autofill (ARCHITECTURE.md 42): one safeStorage-encrypted file per base profile, like…
<!-- generated:files:end -->
