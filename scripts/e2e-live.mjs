/**
 * Live end-to-end check on a real Twitch channel, driven through Opera GX with the built extension loaded.
 *
 * Requires a test build that already includes the provider origin in host_permissions, because the
 * native optional-permission prompt cannot be clicked by automation:
 *   E2E_EXTRA_HOSTS="https://api.deepseek.com/*" pnpm build
 *
 * The DeepSeek key is read from DEEPSEEK_API_KEY (or a local .env) at runtime and only written into
 * the throwaway Playwright profile (.e2e-profile-live, git-ignored). It is never printed.
 */
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { readDeepseekKey, resolveOpera } from './live-env.mjs';

const CHANNEL = process.env.CXE_CHANNEL ?? 'https://www.twitch.tv/mysticblizard';
const BUSY_CHANNEL = process.env.CXE_BUSY_CHANNEL ?? 'https://www.twitch.tv/pgl';
const GATE_LABELS = [/Begynd at se/i, /Start watching/i, /Accept[ée]r( alle)?/i, /Accept all/i];
const OPERA = resolveOpera();
const extensionPath = path.resolve('.output/chrome-mv3');
const outDir = path.resolve('docs/screenshots');
const profileDir = path.resolve('.e2e-profile-live');
mkdirSync(outDir, { recursive: true });

const apiKey = readDeepseekKey();
const log = (...args) => console.log(...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
log('extension:', extensionId, '| key loaded:', apiKey.length, 'chars');

// ---- 1. Configure the extension through storage (test build has the origin granted) -------
const ext = await context.newPage();
await ext.goto(`chrome-extension://${extensionId}/options.html`);
await ext.waitForTimeout(600);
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
await ext.reload();
await ext.waitForTimeout(1800);

const optionsBody = (await ext.locator('body').innerText()).replace(/\s+/g, ' ');
log('options banner:', /(On-device translator ready|Engine connected|No engine ready yet)/.exec(optionsBody)?.[0] ?? '(none)');
log('options on-device chip:', /On-device translator (Ready|Not ready)/i.exec(optionsBody)?.[0] ?? '(none)');
await ext.screenshot({ path: path.join(outDir, 'options-live.png'), fullPage: true });

// Real connection test through the options page button.
await ext.getByRole('button', { name: /Save & test/i }).last().click();
await ext.waitForTimeout(5000);
const llmStatus = (await ext.locator('.opt-status').last().innerText()).replace(/\s+/g, ' ').trim();
log('perfect engine test:', llmStatus);
await ext.screenshot({ path: path.join(outDir, 'options-live-tested.png'), fullPage: true });

// ---- 2. Open the requested live channel --------------------------------------------------
const page = await context.newPage();
await page.goto(CHANNEL, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => log('goto:', e.message));
await page.waitForTimeout(4500);

async function dismissGates(target = page) {
  for (const label of GATE_LABELS) {
    const btn = target.getByRole('button', { name: label }).first();
    if (await btn.isVisible().catch(() => false)) {
      log('clicking gate:', String(label));
      await btn.click().catch(() => {});
      await target.waitForTimeout(1200);
    }
  }
}

function chatState() {
  return page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('div.chat-line__message'));
    const lines = Array.from(document.querySelectorAll('.cxe-line')).slice(-8).map((line) => ({
      en: line.textContent?.replace(/\s+/g, ' ').trim().slice(0, 140),
      tier: line.dataset.tier,
      engine: line.dataset.engine,
      lang: line.querySelector('.cxe-lang')?.textContent ?? null,
      source: line
        .closest('.chat-line__message')
        ?.querySelector('[data-a-target="chat-message-text"], .text-fragment')
        ?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 120),
    }));
    return {
      rows: rows.length,
      lines: document.querySelectorAll('.cxe-line').length,
      samples: lines,
      lastRows: rows.slice(-4).map((row) => row.textContent?.replace(/\s+/g, ' ').trim().slice(0, 110)),
    };
  });
}

function injectRows(items) {
  return page.evaluate((injected) => {
    const container = document.querySelector('[data-test-selector="chat-scrollable-area__message-container"]');
    if (!container) return 0;
    const esc = (value) =>
      String(value).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
    let added = 0;
    for (const item of injected) {
      const row = document.createElement('div');
      row.className = 'chat-line__message';
      row.setAttribute('data-a-target', 'chat-line-message');
      row.innerHTML =
        '<div class="chat-line__message-container" style="display:flex;gap:5px;flex-wrap:wrap;align-items:baseline">' +
        `<span class="chat-author__display-name" data-a-target="chat-message-username" style="font-weight:700;color:${item.color}">${esc(item.user)}</span>` +
        '<span class="chat-line__message--separator">: </span>' +
        '<div data-a-target="chat-line-message-body" style="display:inline">' +
        `<span class="text-fragment" data-a-target="chat-message-text">${esc(item.text)}</span>` +
        '</div></div>';
      container.append(row);
      added += 1;
    }
    const scroller = document.querySelector('[data-a-target="chat-scroller"]');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    return added;
  }, items);
}

function extensionStatus() {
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

await dismissGates();
let state = await chatState();

// Wait up to 45s for the requested channel's chat to produce messages.
for (let i = 0; i < 15 && state.rows === 0; i += 1) {
  await sleep(3000);
  await dismissGates();
  state = await chatState();
}
log(`\n[requested channel] rows:`, state.rows, '| last rows:', JSON.stringify(state.lastRows));

// Give organic messages a moment to translate (if any are foreign).
for (let i = 0; i < 5; i += 1) {
  state = await chatState();
  if (state.lines >= 1) break;
  await sleep(2000);
}
log('[requested channel] lines from organic chat:', state.lines);

// Quiet channel? Put realistic foreign rows into the real chat DOM to exercise the live pipeline.
if (state.lines < 3) {
  const added = await injectRows([
    { user: 'RosaDelMar', color: '#ff7f50', text: 'hola a todos, qué buen stream hoy' },
    { user: 'LucBertrand', color: '#1e90ff', text: 'bonjour tout le monde, ce clip est incroyable' },
    { user: 'Igor_SK', color: '#2ecc71', text: 'obrigado pela explicação, eu não sabia disso' },
  ]);
  log('injected test rows into the live chat DOM:', added);
  for (let i = 0; i < 15; i += 1) {
    state = await chatState();
    if (state.lines >= 3) break;
    await sleep(2000);
  }
}

state = await chatState();
log(`\n[requested channel] translated lines:`, state.lines, '| rows:', state.rows);
log('samples:', JSON.stringify(state.samples, null, 1));
{
  const status = await extensionStatus();
  if (status) {
    log(
      'status:',
      JSON.stringify({
        foundChat: status.foundChat,
        engineLabel: status.engineLabel,
        stats: status.stats,
        sourceLang: status.sourceLang,
        localSupported: status.local?.supported,
        pending: status.pending,
      }),
    );
  }
}

await page.screenshot({ path: path.join(outDir, 'live-chat.png') });
try {
  const pane = page.locator('.stream-chat').first();
  if (await pane.isVisible({ timeout: 1500 }).catch(() => false)) {
    await pane.screenshot({ path: path.join(outDir, 'live-chat-pane.png') });
  }
} catch {
  // ignore
}

// ---- 3. Popup with the live status (Twitch tab must be the active tab) -------------------
const popup = await context.newPage();
await popup.setViewportSize({ width: 360, height: 760 });
await popup.goto(`chrome-extension://${extensionId}/popup.html`);
await popup.waitForTimeout(400);
await page.bringToFront();
await popup.waitForTimeout(1500);
await popup.screenshot({ path: path.join(outDir, 'popup-live.png'), fullPage: true });
log('popup:', (await popup.locator('body').innerText()).replace(/\s+/g, ' | ').slice(0, 320));
await page.bringToFront();

// ---- 4. Perfect-refine popover with the real AI ------------------------------------------
try {
  const perfectButtons = page.locator('.cxe-line .cxe-perfect');
  const count = await perfectButtons.count();
  if (count > 0) {
    await perfectButtons.nth(count - 1).click({ timeout: 5000 });
    await page.waitForTimeout(5000);
    await page.screenshot({ path: path.join(outDir, 'live-refine.png') });
    log('refine popover screenshot captured');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  } else {
    log('no .cxe-perfect button available to click');
  }
} catch (error) {
  log('refine click failed:', error.message.split('\n')[0]);
}

// ---- 5. Organic check on a busier live channel (real multi-language chat) ----------------
if (process.env.CXE_SKIP_BUSY !== '1') {
  try {
    const busy = await context.newPage();
    await busy.goto(BUSY_CHANNEL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await busy.bringToFront();
    await busy.waitForTimeout(5000);
    await dismissGates(busy);
    let busyLines = 0;
    let busyRows = 0;
    for (let i = 0; i < 18; i += 1) {
      const s = await busy.evaluate(() => ({
        rows: document.querySelectorAll('div.chat-line__message').length,
        lines: document.querySelectorAll('.cxe-line').length,
      }));
      busyRows = s.rows;
      busyLines = s.lines;
      if (busyLines >= 4 && busyRows >= 10) break;
      await busy.waitForTimeout(2000);
      await dismissGates(busy);
    }
    const busySamples = await busy.evaluate(() =>
      Array.from(document.querySelectorAll('.cxe-line')).slice(-6).map((line) => ({
        en: line.textContent?.replace(/\s+/g, ' ').trim().slice(0, 140),
        engine: line.dataset.engine,
        lang: line.querySelector('.cxe-lang')?.textContent ?? null,
        source: line
          .closest('.chat-line__message')
          ?.querySelector('[data-a-target="chat-message-text"], .text-fragment, .text-token')
          ?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 120),
      })),
    );
    log(`\n[busy channel ${BUSY_CHANNEL}] rows:`, busyRows, '| translated lines:', busyLines);
    log('busy samples:', JSON.stringify(busySamples, null, 1));
    if (busyRows === 0) {
      const snippet = await busy.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 360));
      log('busy page snippet:', snippet);
    }
    await busy.bringToFront();
    const busyStatus = await extensionStatus();
    if (busyStatus && !busyStatus.error) {
      log('busy status:', JSON.stringify({ engineLabel: busyStatus.engineLabel, stats: busyStatus.stats }));
    }
    await busy.screenshot({ path: path.join(outDir, 'live-busy.png') });
    await busy.close();
  } catch (error) {
    log('busy channel check failed:', error.message.split('\n')[0]);
  }
}

log('\ndone');
await context.close();
if (process.env.CXE_KEEP_PROFILE !== '1') {
  rmSync(profileDir, { recursive: true, force: true });
  log('removed throwaway profile (and its stored test key)');
}
