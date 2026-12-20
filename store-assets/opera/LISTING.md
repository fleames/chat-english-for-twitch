# Opera Add-ons listing — Chat English for Twitch 0.1.1

Copy for https://addons.opera.com/developer/upload/ (upload package: `chat-english-for-twitch-0.1.1-opera.zip`).

| Field | Value |
| --- | --- |
| Name | Chat English for Twitch |
| Version | 0.1.1 |
| Category | Translation (portal category list includes it) |
| License | MIT (see `LICENSE` in the repo) — submitted as License URL `https://github.com/fleames/chat-english-for-twitch/blob/main/LICENSE` |
| Package | `chat-english-for-twitch-0.1.1-opera.zip` — built from `pnpm build` (`.output/chrome-mv3`, minify off), zipped with `manifest.json` at the archive root |
| Icon | `icon-64.png` (64×64 — the portal's required size on the Media tab); `icon-128.png` kept for reference (manifest ships 16/32/48/128) |
| Screenshots | `screenshot-1-live-chat-612x408.png` (French + German chats), `screenshot-2-in-browser-612x408.png` (Twitch page: stream + translated chat), `screenshot-3-popup-612x408.png` (popup) — all 612×408, white background |
| Support page | https://github.com/fleames/chat-english-for-twitch/issues |
| Privacy policy | https://github.com/fleames/chat-english-for-twitch/blob/main/PRIVACY.md |

**Status:** submitted for moderation on 2026-12-20 — package `310944`, version `0.1.1`. Portal shows "Chat English for Twitch v0.1.1 was submitted. Awaiting moderation." Track progress under Conversation in the developer control panel (`https://addons.opera.com/developer/package/310944/`).

## Summary (one sentence)

Translates Twitch chat into natural English automatically, inline and instantly.

## Description

Chat English for Twitch translates every visible foreign-language message in Twitch chat into
natural English, right inside the chat — no clicking, no hovering, no switching tabs.

**How it works.** Open any Twitch channel and watch the chat. When a message is in another language,
an English line appears directly under it, tagged with the source language (ES, FR, PT, DE, …).
Emotes, @mentions and links stay exactly where they were. Messages that are already English,
!commands and single-word reactions are skipped.

**Engines.**

- **On-device (default when available):** Opera's built-in Web AI Translator. Free, private, offline.
- **Cloud NMT (optional):** DeepL, Google Cloud Translation or Azure Translator with your own API key.
- **Perfect English (optional AI):** DeepSeek, OpenAI, Claude, Gemini or a local Ollama model. Click
  ✦ on any line to refine it, or switch on Perfect English so every message is upgraded in place
  (batched to keep busy chats cheap). When an instant engine is on, the instant line stays and the AI
  upgrades it; when the AI is the only engine, each line shows `✦ translating…` and `✦ Retry` on
  failure.

**Display and extras.** Choose how translations appear: **Under** the message (default), **Replace**
(hover a message to see the original) or **Hover** (translate only the message under the pointer).
Mention alerts play a soft chime and show a notice when someone @mentions you, and the tab title
counts unread mentions while the tab is in the background. Options include muted words, a language
allow-list, text size and three themes.

**Privacy.** No accounts, no analytics, no telemetry and no servers of ours. On-device translation
never leaves your computer. If you enable a cloud or AI engine, only the message text being
translated (and up to the last six translated chat lines as context, which you can turn off) is sent
directly from your browser to the provider you configured, using your own key. Keys are stored
locally in `chrome.storage.local` and never synced.

**Permissions.**

- `storage` — save your settings and keys locally.
- Access to `twitch.tv` — read chat messages on Twitch and show translations there.
- Optional provider addresses (DeepL, Google, Azure, OpenAI, DeepSeek, Anthropic, Gemini, local
  Ollama) — requested only when you add a key for that provider.

Not affiliated with Twitch or Opera. MIT licensed.
