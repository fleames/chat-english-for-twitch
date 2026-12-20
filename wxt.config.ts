import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

/** Provider origins the service worker is allowed to call (optional host permissions + CSP). */
export const PROVIDER_ORIGINS = [
  'https://api-free.deepl.com/*',
  'https://api.deepl.com/*',
  'https://translation.googleapis.com/*',
  'https://api.cognitive.microsofttranslator.com/*',
  'https://api.openai.com/*',
  'https://api.deepseek.com/*',
  'https://api.anthropic.com/*',
  'https://generativelanguage.googleapis.com/*',
  'http://localhost:11434/*',
];

const CONNECT_SRC = PROVIDER_ORIGINS.map((origin) => origin.replace(/\/\*$/, '')).join(' ');

/**
 * Test-only seam: when E2E_EXTRA_HOSTS is set (e.g. "https://api.deepseek.com/*"), those origins are
 * added to host_permissions so an automated live test can skip the native permission prompt.
 * Normal builds leave it unset and keep the minimal manifest.
 */
const E2E_EXTRA_HOSTS = (process.env.E2E_EXTRA_HOSTS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
    build: { minify: false },
  }),
  manifest: {
    name: 'Chat English for Twitch',
    description:
      'Translate Twitch chat into natural English automatically, inline and instantly. Not affiliated with Twitch.',
    version: '0.1.1',
    permissions: ['storage'],
    host_permissions: ['https://www.twitch.tv/*', ...E2E_EXTRA_HOSTS],
    optional_host_permissions: PROVIDER_ORIGINS,
    content_security_policy: {
      extension_pages: `script-src 'self'; object-src 'self'; connect-src 'self' ${CONNECT_SRC};`,
    },
    action: {
      default_title: 'Chat English',
    },
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
