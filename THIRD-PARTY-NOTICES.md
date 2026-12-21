# Third-party notices

Epoch Browser’s MIT licence covers the project’s own code. These projects supply software, fonts, data and services under their own terms.

## Browser

- [Electron 45.7.0](https://github.com/electron/electron/tree/v45.7.0). [Electron contributors and GitHub, MIT licence](licences/Electron.txt).
- [Chromium 156.0.8078.129](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.129/). [BSD licence](licences/Chromium.txt) and [component credits from the Mac runtime](licences/LICENSES.chromium.html).

## Filter lists

[The EasyList authors](https://easylist.to/) publish EasyList, EasyPrivacy and the four widget and notice lists below. Their [licence](https://easylist.to/pages/licence.html) allows either GNU GPL version 3 or later, or Creative Commons Attribution-ShareAlike 3.0 Unported or later. The four widget and notice files come through a mirror maintained by uBlock Origin.

The [uAssets contributors](https://github.com/uBlockOrigin/uAssets) publish the five uBlock lists under the [GNU GPL version 3](https://github.com/uBlockOrigin/uAssets/blob/master/LICENSE). The lists come without warranty. [Peter Lowe’s list](https://pgl.yoyo.org/adservers/) is published without a stated licence.

Each date is when Epoch fetched the copy in this repository. Follow its short SHA-256 to read the rules and original headers. The [manifest](app/adblock-lists/SOURCES.json) records full digests and times. Epoch also checks for updates from the linked addresses.

| Upstream list | Fetched (UTC) | Copy in Epoch | Licence |
| --- | --- | --- | --- |
| [EasyList](https://easylist.to/easylist/easylist.txt) | 2026-10-25 | [`8b78adbe8173`](app/adblock-lists/easylist.txt) | [GPL 3+](licences/GPL-3.0.txt) or [CC BY-SA 3.0+](licences/CC-by-sa-3.0.txt) |
| [EasyPrivacy](https://easylist.to/easylist/easyprivacy.txt) | 2026-10-25 | [`92913e71fe4a`](app/adblock-lists/easyprivacy.txt) | [GPL 3+](licences/GPL-3.0.txt) or [CC BY-SA 3.0+](licences/CC-by-sa-3.0.txt) |
| [uBlock filters](https://ublockorigin.github.io/uAssets/filters/filters.txt) | 2026-10-25 | [`c7aecf86b8e1`](app/adblock-lists/ublock-filters.txt) | [GPL 3](licences/GPL-3.0.txt) |
| [uBlock filters – Privacy](https://ublockorigin.github.io/uAssets/filters/privacy.txt) | 2026-10-25 | [`463924a4bb6b`](app/adblock-lists/ublock-privacy.txt) | [GPL 3](licences/GPL-3.0.txt) |
| [uBlock filters – Unbreak](https://ublockorigin.github.io/uAssets/filters/unbreak.txt) | 2026-10-25 | [`1d495eceed9a`](app/adblock-lists/ublock-unbreak.txt) | [GPL 3](licences/GPL-3.0.txt) |
| [uBlock₀ filters – Quick fixes](https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt) | 2026-10-25 | [`94e6b0e85ea5`](app/adblock-lists/ublock-quick-fixes.txt) | [GPL 3](licences/GPL-3.0.txt) |
| [EasyList – Social Widgets](https://ublockorigin.github.io/uAssets/thirdparties/easylist-social.txt) | 2026-11-26 | [`c12aa9cdf3d8`](app/adblock-lists/easylist-social.txt) | [GPL 3+](licences/GPL-3.0.txt) or [CC BY-SA 3.0+](licences/CC-by-sa-3.0.txt) |
| [EasyList – Chat Widgets](https://ublockorigin.github.io/uAssets/thirdparties/easylist-chat.txt) | 2026-11-26 | [`7a7edfe85e87`](app/adblock-lists/easylist-chat.txt) | [GPL 3+](licences/GPL-3.0.txt) or [CC BY-SA 3.0+](licences/CC-by-sa-3.0.txt) |
| [EasyList – Newsletter Notices](https://ublockorigin.github.io/uAssets/thirdparties/easylist-newsletters.txt) | 2026-11-26 | [`673a968330f2`](app/adblock-lists/easylist-newsletters.txt) | [GPL 3+](licences/GPL-3.0.txt) or [CC BY-SA 3.0+](licences/CC-by-sa-3.0.txt) |
| [EasyList – Notifications](https://ublockorigin.github.io/uAssets/thirdparties/easylist-notifications.txt) | 2026-11-26 | [`4240d95fa2f3`](app/adblock-lists/easylist-notifications.txt) | [GPL 3+](licences/GPL-3.0.txt) or [CC BY-SA 3.0+](licences/CC-by-sa-3.0.txt) |
| [uBlock filters – Badware risks](https://ublockorigin.github.io/uAssets/filters/badware.txt) | 2026-12-18 | [`eb55688798ee`](app/adblock-lists/ublock-badware.txt) | [GPL 3](licences/GPL-3.0.txt) |
| [Peter Lowe’s list](https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext) | 2026-12-18 | [`49785b5f707c`](app/adblock-lists/peter-lowe.txt) | Published without a stated licence |

On 25 October 2026 Epoch [expanded file includes](app/blocker.js) in uBlock filters (2020–2026, Link shorteners and Mobile) and Privacy (Resource abuse). The expanded copies retain the included headers and use the same GPL terms.

Epoch’s [fallback domain list](app/data/blocklist.txt) credits EasyList, EasyPrivacy, [Peter Lowe’s list](https://pgl.yoyo.org/adservers/) and [Disconnect](https://github.com/disconnectme/disconnect-tracking-protection) as references. Disconnect publishes its list under [CC BY-NC-SA 4.0](licences/CC-by-nc-sa-4.0.txt).

## Filtering software

You can obtain the source of each Mozilla Public License component from the linked revision. The [package lock](app/package-lock.json) identifies the published packages.

| Source | Version | Licence |
| --- | --- | --- |
| [@ghostery/adblocker](https://github.com/ghostery/adblocker/tree/c18718adc33e82a086d996d0b0f75deb3d01745a) | 2.20.1 | [MPL-2.0](licences/ghostery-adblocker.txt) |
| [@ghostery/adblocker-content](https://github.com/ghostery/adblocker/tree/c18718adc33e82a086d996d0b0f75deb3d01745a) | 2.20.1 | [MPL-2.0](licences/ghostery-adblocker-content.txt) |
| [@ghostery/adblocker-electron](https://github.com/ghostery/adblocker/tree/c18718adc33e82a086d996d0b0f75deb3d01745a) | 2.20.1 | [MPL-2.0](licences/ghostery-adblocker-electron.txt) |
| [@ghostery/adblocker-electron-preload](https://github.com/ghostery/adblocker/tree/c18718adc33e82a086d996d0b0f75deb3d01745a) | 2.20.1 | [MPL-2.0](licences/ghostery-adblocker-electron-preload.txt) |
| [@ghostery/adblocker-extended-selectors](https://github.com/ghostery/adblocker/tree/c18718adc33e82a086d996d0b0f75deb3d01745a) | 2.20.1 | [MPL-2.0](licences/ghostery-adblocker-extended-selectors.txt) |
| [@ghostery/url-parser](https://github.com/ghostery/url-parser/tree/d866962e2d65f03fc461425801b603d905cb4bbc) | 1.3.1 | [MPL-2.0](licences/ghostery-url-parser.txt) |
| [@remusao/guess-url-type](https://github.com/remusao/mono/tree/27c72bf6f12f8e500b19509eef5eb14445e6e2d5) | 2.1.0 | [MPL-2.0](licences/remusao-guess-url-type.txt) |
| [@remusao/small](https://github.com/remusao/mono/tree/27c72bf6f12f8e500b19509eef5eb14445e6e2d5) | 2.1.0 | [MPL-2.0](licences/remusao-small.txt) |
| [@remusao/smaz](https://github.com/remusao/mono/tree/27c72bf6f12f8e500b19509eef5eb14445e6e2d5) | 2.2.0 | [MPL-2.0](licences/remusao-smaz.txt) |
| [@remusao/smaz-compress](https://github.com/remusao/mono/tree/27c72bf6f12f8e500b19509eef5eb14445e6e2d5) | 2.2.0 | [MPL-2.0](licences/remusao-smaz-compress.txt) |
| [@remusao/smaz-decompress](https://github.com/remusao/mono/tree/27c72bf6f12f8e500b19509eef5eb14445e6e2d5) | 2.2.0 | [MPL-2.0](licences/remusao-smaz-decompress.txt) |
| [@remusao/trie](https://github.com/remusao/mono/tree/27c72bf6f12f8e500b19509eef5eb14445e6e2d5) | 2.1.0 | [MPL-2.0](licences/remusao-trie.txt) |

## Extensions, domain names and site apps

| Source | Version | Licence |
| --- | --- | --- |
| [@xmldom/xmldom](https://github.com/xmldom/xmldom) | 0.8.15 | [MIT](licences/xmldom-xmldom.txt) |
| [base64-js](https://github.com/beatgammit/base64-js) | 1.5.1 | [MIT](licences/base64-js.txt) |
| [debug](https://github.com/debug-js/debug) | 4.4.3 | [MIT](licences/debug.txt) |
| [electron-chrome-extensions](https://github.com/samuelmaddock/electron-browser-shell) | 4.10.0 | [MIT](licences/electron-chrome-extensions.txt) |
| [ms](https://github.com/vercel/ms) | 2.1.3 | [MIT](licences/ms.txt) |
| [plist](https://github.com/TooTallNate/node-plist) | 3.1.0 | [MIT](licences/plist.txt) |
| [tldts-core](https://github.com/remusao/tldts/tree/3ac3c4cd3161b0e56383ff93c23a79a7e5e91508) | 7.4.18 | [MIT](licences/tldts-core.txt) |
| [tldts-experimental](https://github.com/remusao/tldts/tree/3ac3c4cd3161b0e56383ff93c23a79a7e5e91508) | 7.4.18 | [MIT](licences/tldts-experimental.txt) |
| [xmlbuilder](https://github.com/oozcitak/xmlbuilder-js) | 15.1.1 | [MIT](licences/xmlbuilder.txt) |

## Electron download tools and supporting packages

These entries cover additional packages in the dependency lock. Which files reach an installation depends on the platform and packaging step.

| Source | Version | Licence |
| --- | --- | --- |
| [@electron-internal/extract-zip](https://github.com/electron/extract-zip) | 1.0.6 | [MIT](licences/electron-internal-extract-zip.txt) |
| [@electron/get](https://github.com/electron/get) | 5.1.0 | [MIT](licences/electron-get.txt) |
| [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped) | 24.19.2 | [MIT](licences/types-node.txt) |
| [env-paths](https://github.com/sindresorhus/env-paths) | 3.0.0 | [MIT](licences/env-paths.txt) |
| [graceful-fs](https://github.com/isaacs/node-graceful-fs) | 4.2.11 | [ISC](licences/graceful-fs.txt) |
| [progress](https://github.com/visionmedia/node-progress) | 2.0.3 | [MIT](licences/progress.txt) |
| [semver](https://github.com/npm/node-semver) | 7.8.5 | [ISC](licences/semver.txt) |
| [sumchecker](https://github.com/malept/sumchecker) | 3.0.1 | [Apache-2.0](licences/sumchecker.txt) |
| [undici](https://github.com/nodejs/undici) | 7.30.1 | [MIT](licences/undici.txt) |
| [undici-types](https://github.com/nodejs/undici) | 7.24.6 | [MIT](licences/undici-types.txt) |

## Python in Lab

- [Pyodide 0.29.3 source](https://github.com/pyodide/pyodide/tree/0.29.3) under the [Mozilla Public License 2.0](app/lab-runtime/pyodide/LICENSE). Epoch includes the JavaScript loader, WebAssembly runtime, package index and standard library from the [recorded npm archive](app/lab-runtime/provenance.json).
- [CPython 3.13.2](https://github.com/python/cpython/tree/v3.13.2) with [Pyodide’s WebAssembly patches](https://github.com/pyodide/pyodide/tree/0.29.3/cpython/patches). See the [Python Software Foundation licence version 2 and earlier notices](app/lab-runtime/pyodide/PYTHON-LICENSE).
- [Optik 1.5.3](https://github.com/python/cpython/blob/v3.13.2/Lib/optparse.py) by Gregory P. Ward and the Python Software Foundation, included as `optparse`. [BSD licence](licences/Optik.txt).

## Search and browsing data

- [Kagi bangs, revision af28e0b](https://github.com/kagisearch/bangs/tree/af28e0bd9169fc76ada4db54536e4d72c5350a4a). Epoch [checks the search templates and groups their shortcuts](app/bin/build-bangs.js) to make the [local copy](app/bangs.json). [MIT licence](app/bangs.LICENSE).
- [URLhaus](https://urlhaus.abuse.ch/api/) by abuse.ch, [CC0 1.0](licences/CC0-1.0.txt). Epoch includes the [online list](app/data/safe-browsing/urlhaus.txt.gz) dated 27 October 2026 at 00:10:17 UTC and checks the [malware-filter mirror](https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt) for updates. The [mirror project](https://gitlab.com/malware-filter/urlhaus-filter#license) lists CC0 and [MIT](licences/urlhaus-filter-MIT.txt) and credits its other inputs separately.
- [OpenPhish Community Feed](https://github.com/openphish/public_feed). Epoch fetches the current feed at runtime. [OpenPhish terms of use](https://openphish.com/terms.html) apply.
- [Google Safe Browsing Update API v4](https://developers.google.com/safe-browsing/v4/update-api). Live list updates are subject to [Google’s terms](https://developers.google.com/safe-browsing/terms).
- [Huge AI Blocklist](https://github.com/laylavish/uBlockOrigin-HUGE-AI-Blocklist/tree/9bb188e2701138e03f73bacebd6b19b181ca0012) (commit `9bb188e2701138e03f73bacebd6b19b181ca0012`, 2 October 2025), [CC0 1.0](licences/CC0-1.0.txt). Epoch bundles host and path entries in [`app/data/ai-sites.txt`](app/data/ai-sites.txt) with the header comment retained.

## Weather and music

Weather data by [Open-Meteo](https://open-meteo.com/), [CC BY 4.0](licences/CC-by-4.0.txt). Epoch rounds temperatures and turns weather codes into words and icons. It uses the current [forecast](https://open-meteo.com/en/docs) and [place search](https://open-meteo.com/en/docs/geocoding-api) APIs (v1). Location data comes from [GeoNames](https://www.geonames.org/), [CC BY 4.0](licences/CC-by-4.0.txt). [API terms](https://open-meteo.com/en/terms) apply separately.

[LRCLIB](https://lrclib.net/) supplies plain and synchronised lyrics on request through its [live API](https://lrclib.net/docs). Lyrics remain subject to the rights of their respective holders. Epoch grants no rights to reuse them.

## Fonts

All six files use the SIL Open Font License 1.1. The linked texts include the authors’ notices.

| Font | Version | Licence |
| --- | --- | --- |
| [Geist](https://github.com/vercel/geist-font/tree/3c80bfcc1ba4988ece0eda46a282e15d29e61bbf) | 1.5.1 distribution, face 1.400 | [Geist OFL](app/pages/fonts/OFL.txt) |
| [Geist Mono](https://github.com/vercel/geist-font/tree/3c80bfcc1ba4988ece0eda46a282e15d29e61bbf) | 1.5.1 distribution, face 1.400 | [Geist OFL](app/pages/fonts/OFL.txt) |
| [Doto](https://github.com/oliverlalan/Doto) | 1.000, Latin subset | [Doto OFL](app/pages/fonts/Doto-OFL.txt) |
| [Nunito](https://github.com/googlefonts/nunito) | 3.602, Google Fonts v32 Latin | [Nunito OFL](app/pages/fonts/Nunito-OFL.txt) |
| [Nunito Italic](https://github.com/googlefonts/nunito) | 3.602, Google Fonts v32 Latin | [Nunito OFL](app/pages/fonts/Nunito-OFL.txt) |
| [Excalifont](https://github.com/excalidraw/excalidraw) by Excalidraw | 1.000 regular | [Excalifont OFL](app/pages/fonts/Excalifont-OFL.txt) |

The standalone art pages also request current versions of Geist, Geist Mono or Doto from [Google Fonts](https://fonts.google.com/).

## Icons and images

Epoch’s [icon drawing code](app/build/make-icon.js) renders the [Aperture E](app/pages/epoch-aperture.svg). It makes the ten PNG sizes in the [icon set](app/build/icon.iconset), the [Mac icon](app/build/icon.icns) and the [Windows icon](app/build/icon.ico). The interface uses dot patterns in [Epoch’s data files](app/data), including the download symbol used for the drag image. The [visualiser gallery](app/pages/visualizer/scenes.webp) shows [frames rendered from Epoch’s scenes](app/test/visualizer-reader-shots.js).

Sites supply their own tab icons. The [release calendar](app/recipe-carousel.js) reads cover and trailer links from [GameSpot’s release schedule](https://www.gamespot.com/articles/2026-upcoming-games-release-schedule/1100-6534941/). These images can change with the source pages. Rights in remote artwork remain with the respective holders.
