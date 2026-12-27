# Privacy in Epoch

Epoch for macOS and Windows · Alpha · 22 December 2026

Epoch can contact services before you search, sign in or use AI. Weather is on by default. Several other checks wait until a tab or site app starts loading its first web page.

A service you contact can generally see your public IP address and the time of the request. A private window still makes network requests. Changing a setting can stop future requests, but a request already under way may finish. Clearing local data cannot delete copies a recipient has received.

## What happens automatically

| When | Who receives what | Your choices |
| --- | --- | --- |
| A scene displays weather | Open-Meteo (`api.open-meteo.com`) gets city coordinates and unit preferences, normally about every 30 minutes. Epoch uses a city inferred from your time zone until you choose one. A city search sends the name you enter to `geocoding-api.open-meteo.com`. | Turn off **Show weather** and skip city searches. |
| An update check is due | With updates configured, Epoch checks after more than a day has passed since the last check. GitHub (`github.com`, which hands the file over from `release-assets.githubusercontent.com`) receives a file request identifying platform and processor. **Early builds** also checks the early release. A download identifies the selected build. Requests carry no cookies or credentials. | Turn off **Update automatically** in About for every regular profile. Any unlocked profile with it on can trigger a check. **Check for updates** still contacts the feed. |
| Filter lists are due | Epoch checks two minutes after the first web page and hourly thereafter. It normally refreshes daily. `easylist.to`, `ublockorigin.github.io` and `pgl.yoyo.org` receive requests for lists and sublists, sometimes with cache information. Epoch omits cookies and browsing addresses from these requests. | Turn off **Block ads and trackers** in every regular profile to stop the scheduled refreshes. **Update now** in Settings still fetches the lists when you choose it. **Hide annoyances** only controls which rules apply. |
| Safe Browsing is enabled, as it is initially | Epoch fetches whole URLhaus and OpenPhish lists from `malware-filter.gitlab.io` and `openphish.com`. Epoch checks for stale data every 15 minutes and normally refreshes after four hours. It compares addresses locally. | Turn off **Safe Browsing** in all profiles using the shared lists. This also turns off protection. |
| A page supplies a tab icon | Epoch can request the complete icon address using the tab's browsing session. The icon can come from another site and its address can contain identifiers. | There is no separate tab icon switch. |
| A page fails to connect or has a certificate error | Epoch can check for a network sign-in page using a fixed, unencrypted HTTP request to `captive.apple.com/hotspot-detect.html`. The request omits the failed address. Epoch may open the check address in the tab so the network can direct you to sign in. | There is no separate switch. This check can run with HTTPS-only browsing off. |
| A Mac window gains focus or its active tab changes | Epoch gives macOS Handoff the full eligible web address, even if you never choose to send it to a phone. Private tabs and Safe Browsing warnings are excluded. macOS handles sharing between devices. | Manage Handoff in macOS. Epoch has no separate switch. Epoch creates the phone QR code locally. |

### Optional Google Safe Browsing

If you add a Google Safe Browsing key, Epoch can also contact `safebrowsing.googleapis.com`. List updates use the key, an Epoch client identifier and version, and list state. When part of a site's address hash matches locally and Epoch needs confirmation, it sends the matching four-byte SHA-256 prefixes and list information. The address and complete hash stay out of that request. Google can associate lookups through the key, IP address and timing.

This also applies to private browsing through the parent profile. Remove the dedicated Google Safe Browsing key wherever configured to keep only the downloadable lists, or turn off **Safe Browsing**. A Gemini key alone does not enable these lookups.

## Sites, search and extensions

Sites you open, including restored tabs, site apps and web panels, can contact their own services using the relevant browsing session. Close unwanted tabs and remove unused panels. Extensions can also make their own requests. Disable or remove extensions you no longer want to run.

**Search.** Ordinary address suggestions use local information such as tabs, history and bookmarks. Epoch looks up site shortcuts and the bundled Kagi bang directory locally. Submitting a search sends it to your chosen engine, initially DuckDuckGo, or to the shortcut's site. With AI features off, Epoch can use an AI-free results page when the selected search engine supports one. Change your search engine in Settings or enter a web address directly.

**Chrome Web Store.** Opening `chromewebstore.google.com` in a regular tab lets its page ask Epoch for the names, IDs, versions and enabled states of the extensions you installed from the store. It can also receive their installation and removal events. Extensions you load yourself are never shown to it. This can happen before you choose to install anything. Avoid opening the store if you do not want to share that information.

**Extension downloads.** When you request an installation, Epoch sends the extension ID and advertised Chrome version to `clients2.google.com` and can fetch the package from a download server before you confirm installation. About a minute after the first web page and then daily, Epoch checks store extensions, including disabled ones, and also sends each installed version. Remove a store extension to stop its checks.

**Secure DNS.** Epoch uses the system resolver by default. If you choose Cloudflare (`cloudflare-dns.com`), Quad9 (`dns.quad9.net`), Google (`dns.google`), NextDNS (`dns.nextdns.io`) or a custom server, that resolver receives domain queries. NextDNS also gets your configuration ID. Turn off **Secure DNS** to return to system resolution across Epoch.

## Accounts and passwords

- **Password health** groups SHA-1 password hashes by their first five hexadecimal characters and sends each distinct five-character prefix to `api.pwnedpasswords.com`. Epoch compares the remaining characters locally. Skip the manual check and leave **Re-check weekly** off, its initial setting.
- **Use 1Password** starts off. If enabled, Epoch uses the local 1Password command-line tool to list login information, match sites locally and retrieve selected fields. A transfer can create items in your account. Turn the integration off to stop using it. 1Password handles its own synchronisation.
- On Mac, if you accept an offered Chrome sign-in import, Google, YouTube and Gmail session cookies can move into the active Epoch space. Sites can use those sessions on later visits. Decline the import to keep them separate.

## Dashboards and work in the background

A configured watch or widget can revisit a site on a schedule. The site receives a normal page request. AI widgets can send page extracts and instructions to a model. The News recipe uses `news.google.com` and the release calendar uses `www.gamespot.com`. Cover images can load from the supplied image hosts as cards appear. Playing a trailer contacts its video host. Pause dashboard refreshes or remove the widget. Skip playback to avoid the trailer request.

Connected accounts can make requests when you add them and when displayed data refreshes. Disconnect unused accounts and remove their widgets.

| Source | Information sent |
| --- | --- |
| GitHub and Linear (`api.github.com`, `api.linear.app`) | Account authentication and queries for work such as assigned issues, repositories, reviews and checks |
| 17TRACK (`api.17track.net`) | Account authentication and parcel tracking numbers |
| Calendar and mail | The subscription address sent to its calendar host, or login and mailbox requests sent to your IMAP server |

Scheduled routines can visit sites and use models while Epoch is open. A schedule whose automatic runs you have enabled can also wake Epoch in the background. Pause schedules or individual routines to stop future runs. On Mac, Epoch also starts a local connection for outside agents. An approved agent can work through the profile's signed-in sessions. Decline requests or withdraw permission in **Outside agents**. There is no separate switch to stop the local listener.

Epoch keeps encrypted pictures of the tabs an AI works in, so you can look back at what it did. They stay on this computer for one day unless you choose another time, and are never made in a private window. Set **Keep replays** to **Off** in Settings › Ghost tabs to stop this.

## AI, chat and media

**AI features** starts on. Cloud model presets need your credentials. Turn **AI features** off across Epoch to stop model calls. This leaves independent services such as weather and lyric searches available.

Adding a key or refreshing models can send authentication and a model-list request to the provider. A model request can include the model name, conversation, attachments, tool results and permitted page content, including addresses, titles, text or screenshots. OpenCode and Command Code can also receive a random conversation identifier. Agent tasks can visit sites and make further calls. On Mac, Lab code can also contact public servers and send data in its requests, and Lab commands can reach devices on your local network. Skip Lab or decline the prompt to use it if you want to avoid that traffic. A feature that selects a low-cost model may use a different provider from your chat.

| Provider | API host |
| --- | --- |
| Anthropic, OpenAI, OpenRouter | `api.anthropic.com`, `api.openai.com`, `openrouter.ai` |
| DeepSeek, OpenCode, Command Code | `api.deepseek.com`, `opencode.ai`, `api.commandcode.ai` |
| Mistral, Google Gemini | `api.mistral.ai`, `generativelanguage.googleapis.com` |
| Groq, Cerebras | `api.groq.com`, `api.cerebras.ai` |
| Ollama or custom | The Ollama preset uses `127.0.0.1:11434` on your computer. A custom endpoint receives the requests you route there. |

**Price lookup.** A model refresh can visit a provider's pricing or documentation pages at `www.anthropic.com`, `openai.com`, `openrouter.ai`, `api-docs.deepseek.com`, `opencode.ai`, `commandcode.ai`, `mistral.ai`, `ai.google.dev`, `groq.com` or `www.cerebras.ai`. Epoch can send page text and candidate model IDs to another configured model to extract prices. That call may cost money. Skip the refresh to avoid lookup. The welcome check skips pricing pages.

**Chat history.** Page reading and saved memory start on. Review the pages, files and notes you share. Turn off page reading or memory in Settings to limit context. Recall starts off and can add matching history extracts when enabled. The default local chat retention is seven days from the conversation's last activity. Saved memories are separate. Private AI starts off in each private window. If enabled, it can send requests to configured providers. Private chats stay in memory and exclude saved memories and Recall. Providers control their own copies.

**Voice and images.** Dictation, transcription and voice chat send microphone or selected tab audio to OpenAI or Google, depending on the model you choose. Natural read-aloud, on when available, sends the text to read to one of them. Image generation sends prompts to one of them and editing can also send the original image, which Epoch may retrieve through the tab's session. Image descriptions can send pixels to a selected vision provider. Stop capture, use the system voice or skip these actions.

A Realtime or Live voice call keeps the microphone connected until you end it. Standby in Live costs less but keeps the microphone connected. During a call the model can receive the titles and sites of your open tabs. With page reading on, it can also receive the page you are viewing and your selection, and your image description model can receive a picture of that page with sensitive fields covered. **Hands-free** keeps a call running while the chat panel is closed and shows a floating control for as long as it runs. It is unavailable in private windows.

**Find image source** separately sends the entire selected web image address to Google Lens (`lens.google.com`). Skip that command to avoid sharing the address.

## Lyrics

Lyrics start off and are unavailable in private windows.

- With **Lyrics** on in the manual tab visualiser, Epoch can send track, artist, album and duration as available, or a saved recording ID, to `lrclib.net`. Requests identify the Epoch version. **Find lyrics** also lets you search with automatic lyrics off. **Search LRCLIB** sends what you type. For local lyrics only, leave automatic lyrics off and use **Open file…** without searching. LRCLIB works with AI off.
- If a song is hard to identify, **Song lookup** can send title, artist, album and duration to a model. It defaults to the cheapest available option. This step uses metadata only. Turn **Song lookup** off to skip it.
- With AI and an ElevenLabs key, Epoch can send short audio clips from a pinned tab to `api.elevenlabs.io` for transcription or timing alignment. Microphone lyrics require enabling **Lyrics** for that microphone session. Leave tab and microphone lyrics off, remove the ElevenLabs key or turn AI off to prevent these uploads.

## Diagnostics and feedback

Epoch keeps spending counters locally. Optional recovery logging records process failures locally. Feedback is a separate action.

When you choose **Send**, Epoch submits your note, report ID, app version, operating system, processor architecture, update channel and available build revision to the feedback service configured for the release. You can include a reply email address. A page address, screenshot and recent errors start unchecked and are excluded in private windows. Check the preview and cover sensitive text before sharing an image. Cancel to send nothing.

The release feedback service can use the sender's IP address to limit submissions. Depending on the release configuration, it can record a report ID and delivery status to avoid duplicates and forward accepted reports to the feedback inbox. Clearing browsing data does not withdraw a report.

## Delete local data

Use **Clear browsing data** in Settings for browsing history and site data. Delete chats, saved memories and other saved content from their respective sections. Removing a local profile moves its data to the Trash or Recycle Bin, where it stays until you empty that. The amounts it spent on AI, without any content, stay in the spending counters for up to 100 days. Review exported backups and downloads separately. Service providers manage copies they have already received.

## Who is responsible

[yjay18](https://github.com/yjay18) on GitHub publishes Epoch and decides how feedback is used. Feedback is read to fix the browser and answer you. It is deleted 12 months after it arrives.

Use [GitHub's private reporting form](https://github.com/yjay18/epoch-browser/security/advisories/new) for a privacy question, to ask what is held about you, to have your feedback deleted sooner or to report a vulnerability. Give the report ID if you have it. Keep personal details out of public issues.
