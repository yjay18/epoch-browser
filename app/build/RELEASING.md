# Releasing Dot (macOS)

Agents never run this file's commands (`AGENTS.md`). The owner runs them on the release Mac.

## One-time setup

1. **Apple Developer ID Application** certificate in Keychain (`security find-identity -v -p codesigning`).
2. **Notary Keychain profile** (`dot-notary` exists in the release Mac's Keychain; it was created with an App Store Connect API key, which `notarytool` reads directly from the Keychain):
   ```sh
   xcrun notarytool store-credentials dot-notary \
     --key /path/to/AuthKey_<KEY_ID>.p8 \
     --key-id <KEY_ID> \
     --issuer <ISSUER_ID>
   ```
   For `bin/release.js`, set `export APPLE_KEYCHAIN_PROFILE=dot-notary`.

   `npm run dist` (`build/dist.js`) checks for `dot-notary` (or `APPLE_KEYCHAIN_PROFILE` / `DOT_NOTARY_PROFILE`), passes any extra CLI flags (`-- --arm64`, `-- --x64`) through to `electron-builder`, and when the profile is present notarises `Dot.app` and then notarises (`xcrun notarytool submit --wait`), staples (`xcrun stapler staple`) and validates (`xcrun stapler validate`) every DMG produced for the current `package.json` version in `app/dist`. Without the profile, `npm run dist` still produces a Developer-ID-signed un-notarised build and prints a reminder.
3. **castLabs EVS** for Widevine VMP (`pip3 install --user castlabs-evs && python3 -m castlabs_evs.account reauth`).
4. **Build-time tester feed and feedback config** (optional, §244–§245): copy `build/release.local.example.json` to `build/release.local.json` (git-ignored — never commit real URLs or keys) or set `DOT_UPDATE_FEED`, `DOT_FEEDBACK_URL` and `DOT_FEEDBACK_KEY` in the shell. `build/after-pack.js` validates and writes `Contents/Resources/dot-release.json` before VMP signing so VMP and Apple `codesign` seal it.
5. **GitHub CLI** (`gh auth status`) with write access to the private `yjay18/dot-browser` repository when publishing a private GitHub release.

## Cut a private GitHub release

1. Bump `version` in `app/package.json` and run `cd app && npm run check`.
2. Build, VMP-sign, Apple-sign, notarise, verify and upload to GitHub:
   ```sh
   cd app
   node bin/release.js arm64
   node bin/release.js x64   # optional Intel build
   ```
`after-pack.js` writes `Contents/Resources/dot-release.json` (if configured), flips Electron fuses, runs `castlabs_evs.vmp sign-pkg` and writes `Contents/Resources/dot-vmp.json` before `electron-builder` runs `codesign` and notarisation. `bin/release.js` checks `codesign --deep --strict`, `spctl`, `stapler` and the VMP marker, zips `Dot.app` with `ditto`, writes `dot-update-<arch>.json` with the SHA-512 digest, and uploads both to the private GitHub release.

## Publish to the public tester feed (`--feed`)

Testers without a GitHub token check `<updateFeed>dot-update-<arch>.json` when `updateFeed` (`https://*.public.blob.vercel-storage.com/...`) is baked into `dot-release.json` (§244). Every local verification gate (SHA-512, zip entry safety, `codesign`, Team ID, bundle ID, `spctl` Gatekeeper, version match, `dot-vmp.json` and §208 rollback) still runs before an update becomes ready.

1. Ensure `build/release.local.json` (or `DOT_UPDATE_FEED` / `DOT_FEEDBACK_URL` / `DOT_FEEDBACK_KEY`) is set, bump `version` in `app/package.json`, and run `cd app && npm run check`.
2. Build, sign, notarise and stage the feed artifacts without touching GitHub Releases:
   ```sh
   cd app
   node bin/release.js arm64 --feed
   node bin/release.js x64 --feed   # optional Intel build
   ```
   This leaves `dist/Dot-<version>-<arch>.zip` and `dist/dot-update-<arch>.json` ready for upload.
3. Use a public Blob store; the CLI reads its `BLOB_READ_WRITE_TOKEN` locally (never bake that write token into Dot). Upload to Vercel Blob **zip first, manifest last** so testers never read a manifest whose zip is not yet live:
   ```sh
   vercel blob put dist/Dot-<version>-arm64.zip --access public --pathname feed/Dot-<version>-arm64.zip --force
   vercel blob put dist/dot-update-arm64.json --access public --pathname feed/dot-update-arm64.json --force --cache-control-max-age 60
   ```

   Keep the fixed pathnames and omit `--add-random-suffix`. See the [official Vercel Blob CLI options](https://vercel.com/docs/cli/blob).

## Owner token in Dot

Owners who want private-repo updates can still create a fine-grained Personal Access Token scoped only to `yjay18/dot-browser` with **Contents: Read-only** and paste it into **Settings › About › Updates**. When a token is saved it takes precedence over the public feed; testers with `updateFeed` configured do not need a token.

## Installing updates

Dot checks and stages updates in the background and asks before restarting. During install, the previous `Dot.app` is moved aside until the new app completes launch (`launch-guard.js`, §208) and restored automatically if launch fails.
