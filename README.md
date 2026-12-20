# Chat English for Twitch

A Manifest V3 extension for **Opera GX** (Chromium) that reads Twitch chat and translates every visible foreign message into natural English **inline, automatically and instantly** — no clicking, no full-page translation.

![Live Spanish chat with English lines](docs/screenshots/live-chat-es.png)

## What it does

- **Always on** — new chat messages are found with a `MutationObserver` and translated as they appear. Newest messages win; only rows already scrolled off-screen are dropped when chat outpaces the engine.
- **Three display modes** — *Under* the original (default), *Replace* (hover a message to peek at the original), or *Hover* (translate only the message under the pointer).
- **Native-first engines**
  - **On-device** — Opera's built-in Web AI `Translator`, when `Translator.availability()` says a language pack is usable. Free, private, offline.
  - **Cloud NMT fallback** — DeepL, Google Cloud Translation or Azure Translator with your own key.
  - **Perfect English (✦ AI)** — DeepSeek, OpenAI, Claude, Gemini or local Ollama. Click **✦** on any line to refine it with real conversational context, or switch on Perfect English for every message (batched to keep busy chats cheap). When the AI is the only engine, each line shows `✦ translating…` until the answer lands, and `✦ Retry` if it fails; when an instant engine is on, the instant line stays and the AI upgrades it in place.
- **Mention alerts** — when someone @mentions the signed-in Twitch user, a soft two-note "ding-ding" plays and a notice appears with a **Show** button; the message flashes, and the tab title counts unread mentions while the tab is in the background. The username is auto-detected on Twitch (and editable in options); sound and visual alerts can be toggled separately.
- **Skips what shouldn't be translated** — English messages, `!commands`, single-token reactions (`KEKW`, `gg`), muted words, language allow-lists, already-translated rows.
- **Emotes, mentions and links survive** — replaced with `⟦n⟧` placeholders before translation and cloned back verbatim; lost placeholders are re-appended, and translation text is only ever written with `textContent` (never HTML).
- **GX Neon UI** — shadow-DOM in-chat surfaces (toast + refine popover), a compact toolbar popup, and a full options page with three themes (GX Neon, Clean Light, AMOLED).

| Popup | Options |
| --- | --- |
| ![Popup](docs/screenshots/popup-live.png) | ![Options](docs/screenshots/options-live-tested.png) |

| French chat | Portuguese chat | German chat |
| --- | --- | --- |
| ![Live French chat](docs/screenshots/live-chat-fr.png) | ![Live Portuguese chat](docs/screenshots/live-chat-pt.png) | ![Live German chat](docs/screenshots/live-chat-de.png) |

## Install (unpacked, Opera GX)

Grab `chat-english-for-twitch-0.1.1.zip` from the [Releases](../../releases) page, unzip it into a folder, and load that folder as an unpacked extension (step 2 below) — or build from source:

1. `pnpm install && pnpm build` → output in `.output/chrome-mv3/`.
2. Open `opera://extensions`, turn on Developer mode, choose **Load unpacked** and select `.output/chrome-mv3`.
3. Open any Twitch channel. On first run the options page opens — set up an engine:
   - **On-device**: in Opera enable *Settings → Opera AI → Enable Web AI API*, then press **Re-check**. The extension only reports on-device as ready when a language pack is actually usable in this browser session.
   - Or paste your own DeepL / Google / Azure key, or a Perfect English AI key (DeepSeek, OpenAI, Claude, Gemini, or local Ollama — no key needed). AI providers are tested directly (they allow browser CORS); if a provider ever blocks CORS, a one-click **Allow network access** button appears.
4. Permissions stay minimal: `storage` + `https://www.twitch.tv/*` up front. Provider origins are in `optional_host_permissions` and are only requested when you press **Save & test** for that provider.

## Development

- Stack: WXT 0.21, TypeScript, React 19, Tailwind 4 + component CSS, Vitest + jsdom, Playwright (drives opera GX).
- `pnpm dev` — WXT dev server
- `pnpm compile` — `tsc --noEmit`
- `pnpm test` — Vitest unit suite (210 tests: gate, placeholders, pipeline, prompts, router, clients, controller, render, UI, mentions, …)
- `pnpm build` — production build into `.output/chrome-mv3/` (minify off: Opera Add-ons requires unobfuscated code)
- `node scripts/make-icons.mjs` — regenerates `public/icon/*.png` with sharp
- `node scripts/store-shots.mjs` then `node scripts/make-store-assets.mjs` — recaptures the raw live chats/popup/options from a clean profile and composes the 612×408 Opera Add-ons listing images in `store-assets/opera/` (listing copy and reviewer notes live there too)

### Live end-to-end scripts (real Twitch + real DeepSeek)

The AI providers used here allow browser CORS, so these scripts run against the normal production build. For cloud NMT providers that block CORS, a test-only build seam exists: `E2E_EXTRA_HOSTS` adds origins to `host_permissions` at build time (never set in normal builds).

```bash
pnpm build
node scripts/e2e-channels.mjs   # busy non-English channels (ES, FR, PT, DE) with organic chat
node scripts/e2e-live.mjs       # options/popup/refine + the requested channel
```

Both scripts find the Opera GX executable on their own (`CXE_OPERA=/path/to/opera.exe` to override), read `DEEPSEEK_API_KEY` from the environment or a local `.env`, store it only in a throwaway Playwright profile (`.e2e-profile-*`, git-ignored) that is deleted at the end of the run, and never print it.

## Privacy

- On-device translation never leaves your computer.
- Cloud/AI engines receive only the text being translated (plus the last few chat lines as context, if you leave that on) — never usernames, badges, channel names or cookies.
- API keys stay in `chrome.storage.local`; there are no accounts, no analytics and no servers of ours.
- Full policy: [PRIVACY.md](PRIVACY.md).
- Not affiliated with Twitch or Opera.

## License

MIT — see [LICENSE](LICENSE).
