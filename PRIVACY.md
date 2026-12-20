# Privacy Policy — Chat English for Twitch

Last updated: 20 December 2026

Chat English for Twitch is a browser extension that translates Twitch chat messages into English
inside the page. There are no accounts, no analytics, no telemetry and no servers operated by the
developer.

## What the extension reads

- The text of visible Twitch chat messages, plus the emote, mention and link nodes inside them, so
  they can be translated and restored in place.
- The signed-in Twitch username shown on the page, only to recognise @mentions for mention alerts
  (this can be edited or turned off in the options).

Usernames, badges, channel names and cookies are not read for translation and are never sent
anywhere.

## On-device translation

When the on-device engine (Opera's built-in Web AI Translator) is used, translation runs locally in
your browser. No message text leaves your computer.

## Optional cloud and AI engines

If you choose to enable a cloud NMT engine (DeepL, Google Cloud Translation, Azure Translator) or a
Perfect English AI provider (DeepSeek, OpenAI, Anthropic, Google Gemini, or a local Ollama server),
the extension sends the message text being translated to that provider so it can return a
translation. For Perfect English it also sends up to the last six translated chat lines as context
(you can turn this off in the options). The request goes directly from your browser to the provider
endpoint you configured, authenticated with the API key you entered.

Those providers process the text under their own privacy policies. No request is made to any
provider until you add a key and enable that engine, and the connection test sends a fixed prompt
with no chat content.

## What is stored locally

- Settings and engine preferences, in `chrome.storage` (`storage.local` for API keys; keys are never
  synchronised and never logged).
- A translation cache that is cleared when the browser closes or when you press "Clear cache".

## What is not collected

No personal information, no browsing history, no usage statistics, no crash reports, no cookies, no
advertising identifiers. Nothing is sold or shared.

## Contact

Questions or requests: open an issue at https://github.com/fleames/chat-english-for-twitch/issues.
