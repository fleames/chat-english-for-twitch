# Reviewer notes — Chat English for Twitch 0.1.1

**What it does:** adds an inline English translation line under every foreign-language Twitch chat
message on `https://www.twitch.tv/*`. One purpose, no other features.

## Two-minute test

1. Install the extension and open any live Twitch channel with non-English chat (Spanish, French,
   Portuguese or German streamers are easiest to spot).
2. The options page opens on first run. Under **On-device**, press **Re-check**. If Opera's Web AI
   API is enabled in the review browser (`opera://settings/ai`), the on-device Translator is ready
   and translations appear under foreign chat messages automatically — no key, no network.
3. If the on-device Translator is unavailable in the review environment (it is an early-preview API
   and is not available on every platform/version), pick a provider under **Perfect English** (for
   example DeepSeek or OpenAI), paste any API key and press **Save & test**, or point the **Ollama**
   engine at a local model. Translations then appear under each foreign message within a few
   seconds. The popup shows the current engine, queue stats and on/off.
4. Optional things to look at: display modes Under / Replace / Hover in Options, clicking **✦** on a
   translated line (refine popover), mention-alert toggles, muted words and the language allow-list.

## Notes for the reviewer

- **No network by default.** The extension is silent unless the user configures a cloud NMT or AI
  provider. On-device translation never leaves the browser.
- **Permissions:** `storage` and `https://www.twitch.tv/*` only. Provider origins live in
  `optional_host_permissions` and are requested on demand when a user saves a key for that provider.
- **No remote code.** All JavaScript is bundled in the package; there is no `eval`, no `new Function`
  and no external script. The build is unminified (`pnpm build` has `minify: false`).
- **CSP** in the manifest limits `connect-src` to the listed provider endpoints.
- **Trademarks:** the name follows the "X for Y" pattern; the extension is independent and not
  affiliated with Twitch or Opera.
