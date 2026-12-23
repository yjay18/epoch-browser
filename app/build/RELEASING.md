# Releasing Epoch Browser for Apple silicon and Windows x64

Maintainers run these steps from `app/` on a signing Mac. Building, uploading a
draft and publishing it are separate decisions. A successful local check gives
no permission to upload or publish.

## Release inputs

- Use clean `main` at the reviewed commit. Commit a new three-part package
  version (plain numbers, for example `0.2.0`; the UI appends `alpha` from
  `pages/ui-copy.js`) and run `npm run check`. Keep that commit checked out
  for both builds. The distribution command stamps the full commit in the
  packaged metadata only for a clean checkout. Old unstamped builds must be
  rebuilt.
- Use an Apple Developer ID Application certificate and a notary profile.
  The default profile is `dot-notary`. Set `APPLE_KEYCHAIN_PROFILE` (or
  `EPOCH_NOTARY_PROFILE` / legacy `DOT_NOTARY_PROFILE`) to its name. For a
  new profile, use the Apple account's own values on the release Mac.

  ```sh
  xcrun notarytool store-credentials dot-notary \
    --key /path/to/AuthKey_KEYID.p8 --key-id KEYID --issuer ISSUER_ID
  export APPLE_KEYCHAIN_PROFILE=dot-notary
  ```

- castLabs EVS VMP signing is off by default (§425) and applies only to
  castLabs Electron builds. The current engine is upstream Electron with
  Widevine off, so leave `EPOCH_VMP` (legacy `DOT_VMP`) unset.
- Set `EPOCH_UPDATE_SIGNING_KEY` (legacy fallback `DOT_UPDATE_SIGNING_KEY`)
  to the existing Ed25519 private key path outside the checkout. Only for a
  new trust chain, `node bin/release.js keygen /path/to/new-key.pem` creates
  a private file with mode `0600`, refuses overwrite and prints the base64
  SPKI DER public key.
- Point `EPOCH_RELEASE_LOCAL` (legacy fallback `DOT_RELEASE_LOCAL`) at a
  private configuration outside the checkout. The fallback is the ignored
  `build/release.local.json`. Provide `updateKey`, `feedbackURL`,
  `feedbackKey` and `updateFeed`. Set `updateFeed` to exactly
  `https://github.com/yjay18/epoch-browser/releases/latest/download/`,
  including the final slash. `EPOCH_UPDATE_FEED`, set for the build and the
  release tool alike, replaces the file's `updateFeed`. `build/after-pack.js` writes
  `epoch-release.json` to the platform resources before signing. Keep all
  private inputs out of the repo.

## Prepare and verify both builds locally

Run the builds one at a time. Keep both unpacked outputs, the DMG and the
installer in the same `dist/` directory. Do not mix builds of the same version.

```sh
npm run dist -- --arm64
npm run dist -- --win
npm run release -- --github --verify-only --no-build --notes "Release notes"
```

The last command checks both builds, creates the update zip, signs both
manifests and prints SHA-256 checksums. It makes no remote checks, GitHub CLI
calls or uploads. Without `--no-build` the tool runs both distribution
commands first. **`--no-build` alone still allows draft creation.** Keep the
exact notes, version, commit and checksums for review.

Both packages must match the source version, full commit, baked feed and
public verification key, and carry all four configuration fields. On Mac the
release tool checks the plist version, runs strict deep code signature
verification, Gatekeeper assessment and stapler validation on the app and a
staged copy of the DMG, then uses `ditto` to archive the checked app. On
Windows it checks the x64 executable and compares the embedded NSIS payload
against `win-unpacked` by relative paths, file count, byte count and SHA-256
(`build/verify-windows.js`). The verified installer snapshot is kept until
upload finishes. These gates also apply with `--no-build`.

The Windows installer is per-user and has no Windows publisher certificate.
SmartScreen may show **Unknown publisher**. On a test PC verify
the checksum and use **More info** then **Run anyway** for the reviewed build.

## Create a GitHub draft

Use a GitHub CLI account with release access to `yjay18/epoch-browser`, and
only once this upload is approved. A maintainer must already have placed the
version tag (for example `v0.2.0`) at the exact release commit. Keep the
checkout on `main`. Do not check out the tag.

```sh
npm run release -- --github --no-build --notes "Release notes"
```

The tool checks both public channels anonymously for each platform and refuses
a stale target version or a collision with live assets. It verifies the remote
tag (dereferencing annotated tags), refuses any existing release or draft for
that tag, and invokes `gh release create` with `--verify-tag` and `--draft`.
It then verifies that GitHub reports exactly these five uploaded assets with
matching names, byte counts and `sha256:` digests, and re-checks the tag:

| Asset | Purpose |
| --- | --- |
| `Epoch-Browser-<version>-arm64.dmg` | Mac installer with a separately signed SHA-256 digest in the Mac manifest |
| `Epoch-Browser-<version>-arm64.zip` | Mac update |
| `Epoch-Browser-<version>-x64-setup.exe` | Windows installer and update |
| `epoch-update-arm64.json` | Signed Mac manifest |
| `epoch-update-win-x64.json` | Signed Windows manifest |

The Ed25519 payload includes platform, architecture, channel, version, file,
SHA-512, `vmp` and notes (plain text, control characters removed, ≤500 chars).
File versions and feedback reports stay plain numbers (no `alpha`).

### Publication boundary

The draft command stops before publication. There is no publish, overwrite,
tag-move or clean-up operation. Missing digests, partial uploads or altered
asset names fail closed and may leave a partial draft. Stop and inspect the
draft and tag manually before proceeding. A maintainer publishes the reviewed
draft by hand, marking regular releases as **Latest**. Never publish an
unverified draft.

Then let Epoch's own code read the live release, naming the version you
published:

```sh
test/electron-lock.sh ./node_modules/.bin/electron test/real-feed.js 0.2.1
```

It must end with `real feed ok`. A browser, `curl` and plain Node handle
GitHub's redirects differently, so they cannot show that updates arrive.

### Early access

Add `--early` for a pre-release draft. A maintainer must first place the
existing `early` tag at this commit and handle any previous release for that
tag separately. The tool refuses to overwrite an existing release or draft
for `early`. Early manifests are `epoch-update-early-arm64.json` and
`epoch-update-early-win-x64.json`. They and their assets are served from
`https://github.com/yjay18/epoch-browser/releases/download/early/`. Keep the
regular URL baked into the build. When the **Early builds** switch is on,
Epoch checks both feeds and takes the newer valid version; a missing early
release leaves the regular channel available.

The updater contacts only `github.com` and
`release-assets.githubusercontent.com` on GitHub feeds. It follows redirects
manually over HTTPS only, sends no credentials or cookies, enforces a
three-hop ceiling, requires a regular `latest` request to redirect only to
the same repository's `releases/download/v<major>.<minor>.<patch>/` with the
identical file name (matching the version of a named download), and accepts
final bytes only from `release-assets.githubusercontent.com` with no further
redirect.

## No bridge from Dot 0.1.4

There is no `--bridge` command. Dot 0.1.4's updater only accepts Dot-named
files, so it cannot install Epoch Browser. Existing Dot users migrate with
the Epoch installer (Mac first-launch port, §424).

## Legacy storage-host (Vercel Blob) route

The Vercel Blob route remains unchanged for deliberately Blob-configured
builds and is legacy. It rejects all redirects and uses `VERCEL_BIN`
(defaults to `vercel`), `BLOB_READ_WRITE_TOKEN` (environment only) and
`--cache-control-max-age 60`. Set both `EPOCH_SITE_DIR` and
`EPOCH_SECRET_DIR` (legacy `DOT_*` fallbacks) to also update a separate
download website on regular Mac releases and promotions. Leave both unset
for feed-only releases:

- Mac: `npm run release -- --feed --arch arm64` or `--arch x64` (plus
  `--early`, `--no-build`, `--replace`, `--notes`).
- Intel Macs use `build/electron-dist.js` (`~/Library/Caches/epoch-electron`,
  legacy fallback `~/Library/Caches/dot-electron`, §282).
- Windows x64: `npm run release -- --win` (plus `--early`, `--no-build`,
  `--replace`, `--notes`).
- Early-to-regular promotion (Mac Blob only):
  `node bin/release.js promote <version> --arch arm64`. Promotion refuses
  GitHub-configured builds.

## Checks and installation

Run `node test/github-feed.js`, `node test/release.js` and
`node test/updatefeed.js` from `app/`. `test/github-feed.js` uses an
in-memory HTTP loopback and mocked signing, packaging and CLI runners. The
release and updater suites exercise Ed25519 with disposable keys.

On Mac, Epoch keeps one app-wide update state (`update-state.json`) and
history (`update-history.json`), swaps in the new bundle with rollback on
failed launch (`launch-guard.js`, §208), offers Move only outside
`/Applications` (refusing equal/newer `/Applications/Epoch Browser.app`),
and shows `Epoch can't update itself here` without a Move button when
`/Applications` is not writable. On Windows, Epoch checks the signed installer
digest and PE header, rechecks staged bytes and starts NSIS on quit.
Never treat fixture results as evidence of a published or installed release.
