import { handleRouterMessage, type RouterMessage } from '@/background/router';
import type { FetchLike } from '@/background/clients';

const fetchImpl: FetchLike = (input, init) => fetch(input, init);

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
      void browser.runtime.openOptionsPage();
    }
  });

  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const type = (message as { type?: unknown } | null)?.type;
    if (typeof type !== 'string') return undefined;

    if (type === 'cxe:openOptions') {
      void browser.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return true;
    }

    if (
      type === 'cxe:cloud.translate' ||
      type === 'cxe:llm.batch' ||
      type === 'cxe:llm.refine' ||
      type === 'cxe:test'
    ) {
      handleRouterMessage(message as RouterMessage, { fetchImpl })
        .then((response) => sendResponse(response))
        .catch((error: unknown) => {
          sendResponse({
            ok: false,
            error: {
              code: 'server',
              message: error instanceof Error ? error.message : String(error),
              fatal: false,
            },
          });
        });
      return true;
    }

    return undefined;
  });
});
