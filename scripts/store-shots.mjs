/**
 * Capture clean Opera Add-ons store screenshots from a throwaway Opera GX profile.
 *
 *   node scripts/store-shots.mjs                      # ES, PT, FR channels from CXE_SHOT_CHANNELS
 *   CXE_SHOT_CHANNELS="es:thegrefg,pt:gaules" node scripts/store-shots.mjs
 *
 * Raw captures land in store-assets/opera/raw (chat panes, popup, options); the composed 612×408
 * listing images come from scripts/make-store-assets.mjs. The DeepSeek key comes from
 * DEEPSEEK_API_KEY (or a local .env) at runtime, is stored only in the throwaway Playwright
 * profile, and that profile is deleted when the run ends. It is never printed.
 */
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { readDeepseekKey, resolveOpera } from './live-env.mjs';

const OPERA = resolveOpera();
const extensionPath = path.resolve('.output/chrome-mv3');
const outDir = path.resolve('store-assets/opera/raw');
const profileDir = path.resolve('.e2e-profile-store');
mkdirSync(outDir, { recursive: true });

const channels = (process.env.CXE_SHOT_CHANNELS ?? 'es:thegrefg,pt:gaules,fr:otplol_')
  .split(',')
  .map((pair) => {
    const [key, login] = pair.split(':');
    return { key: key.trim(), login: login.trim() };
  });

const apiKey = readDeepseekKey();
const log = (...args) => console.log(...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const GATE_LABELS = [/Begynd at se/i, /Start watching/i, /Accept[ée]r( alle)?/i, /Accept all/i];

const context = await chromium.launchPersistentContext(profileDir, {
  executablePath: OPERA,
  headless: false,
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
    '--no-first-run',
  ],
});
let [serviceWorker] = context.serviceWorkers();
if (!serviceWorker) serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
const extensionId = new URL(serviceWorker.url()).host;

// Seed: Perfect AI (DeepSeek) for every message, Under display.
const ext = await context.newPage();
await ext.goto(`chrome-extension://${extensionId}/options.html`);
await ext.waitForTimeout(500);
await ext.evaluate(
  async ({ key }) => {
    await chrome.storage.sync.set({
      settings: {
        enabled: true,
        displayMode: 'under',
        engine: 'perfect',
        perfectAuto: false,
        perfectContext: true,
        skipCommands: true,
        mutedWords: [],
        onlyLanguages: [],
        theme: 'gx',
        textScale: 100,
        reduceMotion: false,
        cloudProvider: null,
        azureRegion: '',
        llmProvider: 'deepseek',
        llmModel: 'deepseek-flash',
      },
    });
    await chrome.storage.local.set({ secrets: { llmKey: key } });
  },
  { key: apiKey },
);
await ext.close();

async function dismissGates(page) {
  for (const label of GATE_LABELS) {
    const btn = page.getByRole('button', { name: label }).first();
    if (await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => {});
      await page.waitForTimeout(800);
    }
  }
}

function countLines(page) {
  return page.evaluate(() => ({
    rows: document.querySelectorAll('div.chat-line__message').length,
    lines: document.querySelectorAll('.cxe-line').length,
  }));
}

for (const channel of channels) {
  const url = `https://www.twitch.tv/${channel.login}`;
  log(`\n=== ${channel.key.toUpperCase()} · ${url}`);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => log('  goto:', e.message));
  await page.bringToFront();
  await page.waitForTimeout(5000);
  await dismissGates(page);

  let state = await countLines(page);
  const started = Date.now();
  while (Date.now() - started < 75000) {
    state = await countLines(page);
    log(`  ... rows ${state.rows} lines ${state.lines}`);
    if (state.lines >= 6) break;
    await sleep(2500);
    await dismissGates(page);
  }
  state = await countLines(page);
  log(`  rows: ${state.rows} | lines: ${state.lines}`);
  if (state.lines < 3) {
    log('  SKIP: not enough translated lines');
    await page.close();
    continue;
  }

  const pane = page.locator('.stream-chat').first();
  const target = (await pane.isVisible({ timeout: 1500 }).catch(() => false)) ? pane : null;
  if (target) await target.screenshot({ path: path.join(outDir, `chat-${channel.key}.png`) });
  else await page.screenshot({ path: path.join(outDir, `chat-${channel.key}.png`) });
  // A wider shot showing the page context (chat beside the stream) for reference.
  await page.screenshot({ path: path.join(outDir, `page-${channel.key}.png`) });
  await page.close();
}

// Popup and options surfaces (clean, no browser chrome).
const popup = await context.newPage();
await popup.setViewportSize({ width: 360, height: 780 });
await popup.goto(`chrome-extension://${extensionId}/popup.html`);
await popup.waitForTimeout(900);
await popup.screenshot({ path: path.join(outDir, 'popup.png') });
await popup.close();

const options = await context.newPage();
await options.setViewportSize({ width: 1440, height: 900 });
await options.goto(`chrome-extension://${extensionId}/options.html`);
await options.waitForTimeout(900);
await options.screenshot({ path: path.join(outDir, 'options.png') });
await options.close();

await context.close();
rmSync(profileDir, { recursive: true, force: true });
log('\nprofile removed; raw captures in', outDir);
