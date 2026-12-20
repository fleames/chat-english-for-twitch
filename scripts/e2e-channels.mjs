/**
 * Live check on busy NON-ENGLISH Twitch channels (organic chat, no injected rows).
 *
 * Test build (provider origin already granted):
 *   E2E_EXTRA_HOSTS="https://api.deepseek.com/*" pnpm build
 * Run:
 *   node scripts/e2e-channels.mjs            # ES, FR, PT, DE defaults
 *   CXE_CHANNELS="es:illojuan,ja:fps_shaka" node scripts/e2e-channels.mjs
 *
 * The DeepSeek key comes from DEEPSEEK_API_KEY (or a local .env) at runtime, is stored only in the
 * throwaway Playwright profile, and that profile is deleted when the run ends. It is never printed.
 */
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { readDeepseekKey, resolveOpera } from './live-env.mjs';

const OPERA = resolveOpera();
const extensionPath = path.resolve('.output/chrome-mv3');
const outDir = path.resolve('docs/screenshots');
const profileDir = path.resolve('.e2e-profile-channels');
mkdirSync(outDir, { recursive: true });

const DEFAULT_CHANNELS = [
  { key: 'es', login: 'illojuan' },
  { key: 'fr', login: 'squeezie' },
  { key: 'pt', login: 'alanzoka' },
  { key: 'de', login: 'gronkh' },
];
const channels = process.env.CXE_CHANNELS
  ? process.env.CXE_CHANNELS.split(',').map((pair) => {
      const [key, login] = pair.split(':');
      return { key: key.trim(), login: login.trim() };
    })
  : DEFAULT_CHANNELS;

const apiKey = readDeepseekKey();
const log = (...args) => console.log(...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const GATE_LABELS = [/Begynd at se/i, /Start watching/i, /Accept[ée]r( alle)?/i, /Accept all/i];

const context = await chromium.launchPersistentContext(profileDir, {
  executablePath: OPERA,
  headless: false,
  viewport: { width: 1440, height: 900 },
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

async function dismissGates(page) {
  for (const label of GATE_LABELS) {
    const btn = page.getByRole('button', { name: label }).first();
    if (await btn.isVisible().catch(() => false)) {
      log('  gate →', String(label));
      await btn.click().catch(() => {});
      await page.waitForTimeout(1000);
    }
  }
}

function readChat(page) {
  return page.evaluate(() => {
    const sourceOf = (line) => {
      const row = line.closest('.chat-line__message');
      if (!row) return null;
      const fragments = row.querySelectorAll(
        '[data-a-target="chat-line-message-body"] .text-fragment, [data-a-target="chat-line-message-body"] [data-a-target="chat-message-text"]',
      );
      const text = Array.from(fragments)
        .map((node) => node.textContent || '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      return text.slice(0, 140) || null;
    };
    const lines = Array.from(document.querySelectorAll('.cxe-line'));
    return {
      rows: document.querySelectorAll('div.chat-line__message').length,
      lines: lines.length,
      samples: lines.slice(-6).map((line) => ({
        en: Array.from(line.childNodes)
          .filter((node) => node.nodeType === 3)
          .map((node) => node.textContent)
          .join('')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 140),
        lang: line.querySelector('.cxe-lang')?.textContent ?? null,
        engine: line.dataset.engine ?? null,
        source: sourceOf(line),
      })),
      lastRows: Array.from(document.querySelectorAll('div.chat-line__message'))
        .slice(-3)
        .map((row) => row.textContent?.replace(/\s+/g, ' ').trim().slice(0, 100)),
    };
  });
}

function activeStatus() {
  return ext.evaluate(async () => {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!active?.id || !active.url || !active.url.startsWith('https://www.twitch.tv/')) return null;
    try {
      return await chrome.tabs.sendMessage(active.id, { type: 'cxe:status' });
    } catch (error) {
      return { error: String(error) };
    }
  });
}

const summary = [];

for (const channel of channels) {
  const url = `https://www.twitch.tv/${channel.login}`;
  log(`\n=== ${channel.key.toUpperCase()} · ${url}`);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => log('  goto:', e.message));
  await page.bringToFront();
  await page.waitForTimeout(5000);
  await dismissGates(page);

  let state = await readChat(page);
  const started = Date.now();
  while (Date.now() - started < 60000) {
    state = await readChat(page);
    if (state.lines >= 4) break;
    if (Date.now() - started > 20000 && state.rows === 0) {
      await dismissGates(page);
    }
    await sleep(2500);
    await dismissGates(page);
  }
  state = await readChat(page);
  // Let a couple more batches land so the sample is rich.
  await sleep(2500);
  state = await readChat(page);

  await page.bringToFront();
  const status = await activeStatus();
  log('  rows:', state.rows, '| lines:', state.lines, '| stats:', JSON.stringify(status?.stats ?? null), '| engine:', status?.engineLabel ?? 'n/a');
  log('  samples:', JSON.stringify(state.samples.slice(-5), null, 1));

  // Quality gate: never overwrite the committed screenshot with a capture where the chat outran
  // the engine and the visible rows are still untranslated.
  if (state.lines < 3) {
    log(`  SKIP screenshot: only ${state.lines} translated line(s) visible — chat too fast / engine lagging`);
  } else {
    try {
      const pane = page.locator('.stream-chat').first();
      if (await pane.isVisible({ timeout: 1500 }).catch(() => false)) {
        await pane.screenshot({ path: path.join(outDir, `live-chat-${channel.key}.png`) });
      } else {
        await page.screenshot({ path: path.join(outDir, `live-chat-${channel.key}.png`) });
      }
    } catch (error) {
      log('  screenshot failed:', error.message.split('\n')[0]);
    }
  }

  summary.push({
    key: channel.key,
    login: channel.login,
    rows: state.rows,
    lines: state.lines,
    stats: status?.stats ?? null,
    sourceLang: status?.sourceLang ?? null,
    samples: state.samples.slice(-5),
  });
  await page.close();
}

log('\n=== SUMMARY');
for (const item of summary) {
  log(`${item.key}: ${item.login} — rows ${item.rows}, translated ${item.stats?.translated ?? 0}, skipped ${item.stats?.skipped ?? 0}, errors ${item.stats?.errors ?? 0}`);
}

await context.close();
rmSync(profileDir, { recursive: true, force: true });
log('profile removed');
