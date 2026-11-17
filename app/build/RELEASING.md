# Private Mac releases

No paid service or new dependency is used. Apple notarization requires the owner's existing Developer ID membership and certificate. This workflow never buys one.

Once, in the owner's terminal (Dot never runs this):

```sh
xcrun notarytool store-credentials "dot-notary" --apple-id "YOUR_APPLE_ID" --team-id "YOUR_TEAM_ID"
```

Enter an app-specific password at the prompt. Then export `APPLE_KEYCHAIN_PROFILE=dot-notary`; optionally set `APPLE_KEYCHAIN` to a keychain path. Alternatively provide the complete `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` environment trio, or `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`. Dot's build does not read credential files or sign in. electron-builder 26.15.3 skips notarization without credentials; a release script requires them. See [electron-builder v26 notarization](https://www.electron.build/v26/docs/notarization/).

1. Install the existing Developer ID certificate and castLabs EVS tooling, and authenticate EVS yourself if its `--no-ask` build step requests it. Run `gh auth login` yourself for an account with write access to `yjay18/dot-browser`.
2. Set the version in `package.json`. Run `npm run check`. Have the integrator run hidden e2e and screenshot checks.
3. From `app/`, run `node bin/release.js arm64` (and `x64` on a suitable builder). This runs build → after-pack fuses and **VMP** → Apple signing → notarization/stapling via electron-builder → codesign/spctl/stapler checks → SHA-512 manifest → `gh release create/upload`. VMP precedes Apple signing because it changes signed resources. A skipped/failed VMP or notarization cannot release.
4. In Dot Settings › About, store a fine-grained GitHub token limited to this repository with **Contents: read-only**. It is encrypted through keys.js, stays out of prompts and backups, and is sent only to the GitHub API. Revoke it on GitHub when no longer needed.
5. Check for updates. The updater checks/downloads daily while Dot is open, verifies SHA-512, code signature, the installed developer's Team ID, bundle ID, version, Gatekeeper acceptance and the signed VMP marker. Choose Install and restart after agent work ends. The install folder must be writable by the owner. A failed swap puts the old app back; the old bundle remains beside it for manual recovery after a successful swap.

No release/build/signing/notarization/upload command is run by implementing Phase F. Beta/prerelease versions and non-Mac installs are not updated. Updates intentionally require notarized release builds even though ordinary local builds can skip notarization. The release script does not overwrite an existing asset.

`npm run dist` (§210) notarises by itself whenever the `dot-notary` Keychain profile above exists (or the one named by `APPLE_KEYCHAIN_PROFILE` / `DOT_NOTARY_PROFILE`), and prints whether it did. Check an installed build with `spctl -a -vv -t exec /Applications/Dot.app`: it should say `source=Notarized Developer ID`.
