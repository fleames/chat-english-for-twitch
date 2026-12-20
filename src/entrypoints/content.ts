import { createController } from '@/content/controller';

export default defineContentScript({
  matches: ['https://www.twitch.tv/*'],
  runAt: 'document_idle',
  main() {
    void createController().start();
  },
});
