# Releasing Dot (macOS)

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

   `npm run dist` (`build/dist.js`) checks for `dot-notary` (or `APPLE_KEYCHAIN_PROFILE` / `DOT_NOTARY_PROFILE`), forwards target flags (`-- --arm64`, `-- --x64`) to `electron-builder`, notarises `Dot.app`, and notarises/staples/validates every current-version DMG in `app/dist`.
3. **castLabs EVS** for Widevine VMP (`pip3 install --user castlabs-evs && python3 -m castlabs_evs.account reauth`).
4. **Update manifest signing key** (§248, §251): generate an Ed25519 key pair once and store the private key outside the repo (`0600`, refuses overwrite; prints only the public key):
   ```sh
   cd app
   node bin/release.js keygen /path/to/dot-update-signing.pem
   ```
   Set `export DOT_UPDATE_SIGNING_KEY=/path/to/dot-update-signing.pem`.
5. **Owner release config** (§248): set `DOT_RELEASE_LOCAL=/path/to/release.local.json` or copy `build/release.local.example.json` to `build/release.local.json` (git-ignored — never commit real URLs or keys) with all four fields: `updateFeed`, `feedbackURL`, `feedbackKey`, and `updateKey` (the base64 SPKI DER public key printed by `keygen`). `build/after-pack.js` writes `dot-release.json` into the platform resources folder before VMP and Apple signing.
6. **Vercel Blob CLI and site vault env** (§248):
   - `VERCEL_BIN` (path to the `vercel` CLI; defaults to `vercel`)
   - `BLOB_READ_WRITE_TOKEN` (environment only — never passed on a command line or baked into Dot)
   - `DOT_SITE_DIR` (local clone of the download site repo containing `tools/seal.mjs`)
   - `DOT_SECRET_DIR` (folder holding unsealed `payload.json` and `constellation.txt`)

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
   - `--no-build`: skip `npm run dist` (and the Apple notarization env check) while still running every bundle check (`dot-vmp.json`, `dot-release.json`, `codesign`, `spctl`, `stapler` on bundle and DMG, and `ditto`) on the existing `app/dist` output. Use this for resuming a failed/aborted release and for dry runs.
   - `--replace`: allow overwriting an existing zip URL for the same version on the feed (prints that a CDN may serve the old bytes for up to 60 s).

   Steps executed in order:
   1. Verifies a clean git working tree on `main`, a version newer than the live feed manifest, and that no zip already exists at the target version URL unless `--replace` is passed.
   2. Refuses before building if owner config, signing key or required env vars are missing.
   3. Builds through `npm run dist` (unless `--no-build`), verifies VMP, `codesign`, `spctl`, `stapler` (app and DMG) and all four fields in the built bundle's `dot-release.json`, and archives `Dot-<version>-<arch>.zip`.
   4. Writes and signs `dot-update-<arch>.json` (or `dot-update-early-<arch>.json`) with `platform: "darwin"`, `channel`, `notes` (≤500, control characters stripped) and Ed25519 `sig`.
   5. Uploads the zip and then the DMG via `VERCEL_BIN blob put --cache-control-max-age 60` using `BLOB_READ_WRITE_TOKEN` from env only, and prints download sizes plus Vercel Blob's free plan limit (~10 GB/month).
   6. On regular builds, updates `payload.json` `downloads['mac-<arch>']` (keeping legacy `download` equal to `mac-arm64`), seals the site vault in `DOT_SITE_DIR` with `SEAL_STARS` (read from `DOT_SECRET_DIR/constellation.txt`) and `SEAL_PAYLOAD` (absolute path to `payload.json`) in env only, shows `git diff --stat`, and asks `y/N` before committing and pushing the site. Answering `N` or any failure before the manifest aborts without uploading the manifest and prints the exact `--no-build` resume command.
   7. Uploads the manifest last (`--cache-control-max-age 60`).
   8. Polls the live manifest for up to 3 minutes until its `sha512` matches.

## Dry-run recipe

Exercise the full release verification, vault sealing and upload arguments without rebuilding or touching live Blob storage or the real site clone:

```sh
# 1. Create a fake VERCEL_BIN script that only records its arguments
cat <<'EOF' > /tmp/fake-vercel.sh
#!/bin/sh
printf 'VERCEL_ARGS: %s\n' "$*" >> /tmp/fake-vercel.log
EOF
chmod +x /tmp/fake-vercel.sh

# 2. Clone the site into a temp folder and copy secrets/payload into a temp folder
git clone /path/to/dot-site /tmp/dot-site-dryrun
cp -R /path/to/dot-secrets /tmp/dot-secrets-dryrun

# 3. Run --no-build against existing app/dist output (answer N at the push prompt)
cd app
VERCEL_BIN=/tmp/fake-vercel.sh \
BLOB_READ_WRITE_TOKEN=dry-run-placeholder \
DOT_SITE_DIR=/tmp/dot-site-dryrun \
DOT_SECRET_DIR=/tmp/dot-secrets-dryrun \
npm run release -- --feed --no-build --arch arm64 --notes "Dry run"
```

Inspect `/tmp/fake-vercel.log` and `git -C /tmp/dot-site-dryrun diff --stat`, then remove `/tmp/fake-vercel.sh`, `/tmp/fake-vercel.log`, `/tmp/dot-site-dryrun` and `/tmp/dot-secrets-dryrun`.

## Promote an early build

Re-sign a live early manifest for the regular channel, verify it is newer than the live regular manifest, run the same site vault/seal/commit/push step using the promoted version's DMG, and then upload and poll the regular manifest:

```sh
cd app
node bin/release.js promote <version> --arch arm64
```

## Installing updates

Dot keeps one app-wide update state (`update-state.json`) and history (`update-history.json`), requires an Ed25519 signature matching `updateKey`, offers Move only when running outside `/Applications` (refusing to overwrite an equal or newer `/Applications/Dot.app`), and shows `Dot can't update itself here` with no Move button and no download when already in `/Applications` without write access. During install, the previous `Dot.app` is moved aside until the new app completes launch (`launch-guard.js`, §208) and restored automatically if launch fails.
