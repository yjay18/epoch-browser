# Releasing Epoch Browser (macOS)

Agents never run this file's commands (`AGENTS.md`). The owner runs them on the release Mac.

## One-time setup

1. **Apple Developer ID Application** certificate in Keychain (`security find-identity -v -p codesigning`).
2. **Notary Keychain profile** (`dot-notary` in Keychain):
   ```sh
   xcrun notarytool store-credentials dot-notary \
     --key /path/to/AuthKey_<KEY_ID>.p8 \
     --key-id <KEY_ID> \
     --issuer <ISSUER_ID>
   ```
   Set `export APPLE_KEYCHAIN_PROFILE=dot-notary`.

   `npm run dist` (`build/dist.js`) checks for `dot-notary` (or `APPLE_KEYCHAIN_PROFILE` / `EPOCH_NOTARY_PROFILE`), runs `electron-builder` once per CPU flag (`-- --arm64`, `-- --x64`, or both; this Mac's CPU when none), notarises `Epoch Browser.app`, and notarises/staples/validates every current-version DMG in `app/dist`. An Intel (`--x64`) run packages castLabs' Intel Electron of the same version: `build/electron-dist.js` fetches it once from castLabs' releases, checks it against the electron package's checksums and unpacks it into `~/Library/Caches/epoch-electron` (or legacy `~/Library/Caches/dot-electron`) (§282). Release each CPU separately: `npm run release -- --feed --arch arm64 …`, then `--arch x64` with the same notes.
3. **castLabs EVS** (optional, off by default): set `EPOCH_VMP=1` if you explicitly want VMP signing (`pip3 install --user castlabs-evs && python3 -m castlabs_evs.account reauth`).
4. **Update manifest signing key** (§248, §251): generate an Ed25519 key pair once and store the private key outside the repo (`0600`, refuses overwrite; prints only the public key):
   ```sh
   cd app
   node bin/release.js keygen /path/to/epoch-update-signing.pem
   ```
   Set `export EPOCH_UPDATE_SIGNING_KEY=/path/to/epoch-update-signing.pem`.
5. **Owner release config** (§248): set `EPOCH_RELEASE_LOCAL=/path/to/release.local.json` or copy `build/release.local.example.json` to `build/release.local.json` (git-ignored — never commit real URLs or keys) with all four fields: `updateFeed`, `feedbackURL`, `feedbackKey`, and `updateKey` (the base64 SPKI DER public key printed by `keygen`). `build/after-pack.js` writes `epoch-release.json` into the platform resources folder before Apple signing (and optional `EPOCH_VMP=1` VMP signing).
6. **Vercel Blob CLI and site vault env** (§248):
   - `VERCEL_BIN` (path to the `vercel` CLI; defaults to `vercel`)
   - `BLOB_READ_WRITE_TOKEN` (environment only — never passed on a command line or baked into Epoch Browser)
   - `EPOCH_SITE_DIR` (local clone of the download site repo containing `tools/seal.mjs`)
   - `EPOCH_SECRET_DIR` (folder holding unsealed `payload.json` and `constellation.txt`)

## Release order (0.1.2)

Deploy the site's `w37-site` changes **before** publishing `0.1.2`. Dot `0.1.2` sends an `id` field in feedback payloads that the pre-`w37-site` live site rejects, and `w37-site` also adds `SEAL_PAYLOAD` support to `tools/seal.mjs`.

## Cut a feed release

Releases are feed-only (§247–§248). Every command stops at the first failure.

1. Deploy `w37-site` first (see above).
2. Bump `version` in `app/package.json`, commit on `main` (working tree must be clean), and run `cd app && npm run check`.
3. Run the one-command release:
   ```sh
   cd app
   npm run release -- --feed --arch arm64 --notes "Short plain-text release notes"
   npm run release -- --feed --early --arch arm64 --notes "Early tester build notes"
   ```
   Useful flags:
   - `--no-build`: skip `npm run dist` (and the Apple notarization env check) while still running every bundle check (`epoch-release.json` or legacy `dot-release.json`, `codesign`, `spctl`, `stapler` on bundle and DMG, and `ditto`) on the existing `app/dist` output. Use this for resuming a failed/aborted release and for dry runs.
   - `--replace`: allow overwriting an existing ZIP or DMG only when neither live channel references the release assets (prints that a CDN may serve the old bytes for up to 60 s).

   Steps executed in order:
   1. Verifies a clean git working tree on `main`, a version newer than the live feed manifest, and that neither live channel references the target assets. Existing ZIP or DMG URLs also require `--replace`.
   2. Refuses before building if owner config, signing key or required env vars are missing.
   3. Builds through `npm run dist` (unless `--no-build`), verifies `codesign`, `spctl`, `stapler` (app and DMG) and all four fields in the built bundle's `epoch-release.json` (or legacy `dot-release.json`). The bundle version, update feed and update key must match the release inputs. The tool then archives `Epoch Browser-<version>-<arch>.zip`.
   4. Writes and signs `epoch-update-<arch>.json` (or `epoch-update-early-<arch>.json`) with `platform: "darwin"`, `channel`, `notes` (≤500, control characters stripped) and Ed25519 `sig`. Early builds also include a separately signed DMG digest.
   5. Uploads the zip and then the DMG via `VERCEL_BIN blob put --cache-control-max-age 60` using `BLOB_READ_WRITE_TOKEN` from env only, and prints download sizes plus Vercel Blob's free plan limit (~10 GB/month).
   6. On regular builds, updates `payload.json` `downloads['mac-<arch>']` (keeping legacy `download` equal to `mac-arm64`), seals the site vault in `EPOCH_SITE_DIR` with `SEAL_STARS` (read from `EPOCH_SECRET_DIR/constellation.txt`) and `SEAL_PAYLOAD` (absolute path to `payload.json`) in env only, shows `git diff --stat`, and asks `y/N` before committing and pushing the site. Answering `N` or any failure before the manifest aborts without uploading the manifest and prints the exact `--no-build` resume command.
   7. Uploads the manifest last (`--cache-control-max-age 60`).
   8. Polls the live manifest for up to 3 minutes until its `sha512` matches.

## Test with fixtures

The distribution command records the full Git commit in the packaged `package.json` only for a clean checkout.
Release compares that value and the packaged version with the current source, including for `--no-build`.
Packages created before commit IDs were added require a fresh build. About shows a short ID and copies the full ID.
The update channel there describes which feeds Epoch checks, since an early package can later be promoted unchanged.

`node test/release.js` exercises release verification, vault sealing and upload
arguments using generated keys, disposable payloads, a fake Vercel runner and
fixture feed responses.

## Promote an early build

Promote verifies the live early manifest, confirms its version is newer than regular, and checks the downloaded DMG against the separately signed digest. Early manifests without a valid DMG proof cannot be promoted. After verification, promote signs the regular manifest, updates and seals the site vault, and uploads and polls the regular manifest.

```sh
cd app
node bin/release.js promote <version> --arch arm64
```

## Installing updates

Epoch keeps one app-wide update state (`update-state.json`) and history (`update-history.json`), requires an Ed25519 signature matching `updateKey`, offers Move only when running outside `/Applications` (refusing to overwrite an equal or newer `/Applications/Epoch Browser.app`), and shows `Epoch can't update itself here` with no Move button and no download when already in `/Applications` without write access. During install, the previous `Epoch Browser.app` is moved aside until the new app completes launch (`launch-guard.js`, §208) and restored automatically if launch fails.

## Windows x64 test installer

On the Mac, set EPOCH_RELEASE_LOCAL to the local release configuration and run
`npm run dist -- --win` from `app/`. The unsigned NSIS installer
is written to `dist/Epoch Browser-<version>-x64-setup.exe`. The installer is per-user and
registers Epoch Browser in Windows Default apps. Windows may display SmartScreen. On an
approved test PC, choose **More info** and **Run anyway** for this build.

## Windows x64 feed releases

The release command reads the setup executable with electron-builder’s 7-Zip tool. It checks the architecture
of `win-unpacked/Epoch Browser.exe` and compares the embedded app’s relative paths, file count, byte count and SHA-256
checksum with `dist/win-unpacked`. This also runs for `--no-build`. Keep the installer and unpacked directory
together. If the check fails, rebuild both from the same checkout. The release uses a private snapshot of the
verified installer for the upload. This check does not supply a Windows publisher signature or test installation.

Ship a Windows fix from clean main on the Mac with `npm run release -- --win`. Set EPOCH_RELEASE_LOCAL, EPOCH_UPDATE_SIGNING_KEY and BLOB_READ_WRITE_TOKEN. Increment the package version for each fix. Add `--early` for the early channel, `--notes "…"` for release notes, or `--no-build` to reuse verified dist artifacts. Use `--replace` to resume an interrupted upload of an unreferenced asset. The tool uploads the setup executable first and the signed Windows manifest last. Install the initial feed-enabled build by hand. The promote command supports macOS only.
