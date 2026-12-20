import { afterEach } from 'vitest';

export const LIVE_ROW_HTML = `
<div class="chat-line__message" data-a-target="chat-line-message" data-user="maria">
  <div class="chat-line__username-container">
    <span class="chat-badge"><img alt="Moderator" src="https://example.test/badge.png"></span>
    <span data-a-target="chat-message-username" class="chat-line__username">maria</span>
  </div>
  <div data-a-target="chat-line-message-body" class="chat-line__message-body">
    <span class="text-fragment" data-a-target="chat-message-text">hola </span>
    <img class="chat-image" alt="KEKW" src="https://example.test/kekw.png">
    <span class="text-fragment" data-a-target="chat-message-text"> amigos </span>
    <span class="text-fragment" data-a-target="chat-message-text"><a class="chat-link" href="https://example.com">example.com</a></span>
    <span class="text-fragment" data-a-target="chat-message-text"> </span>
    <span data-a-target="chat-message-mention" class="mention-fragment">@juan</span>
    <span role="tooltip" class="bttv-tooltip">tooltip text</span>
  </div>
</div>`;

export const VOD_ROW_HTML = `
<div class="video-chat__message" data-a-target="video-chat-message">
  <div class="video-chat__message-author">maria</div>
  <div class="video-chat__message-text">
    <span class="text-fragment">: </span>
    <span class="text-fragment">hola </span>
    <span class="text-fragment">a todos</span>
  </div>
</div>`;

export const SEVENTV_ROW_HTML = `
<div class="seventv-message" data-testid="seventv-message">
  <div class="seventv-chat-user">
    <span class="seventv-chat-user-username">maria</span>
  </div>
  <div class="seventv-chat-message-body">
    <span class="seventv-chat-message-text">hola </span>
    <span class="seventv-emote-box"><img alt="Pog" src="https://example.test/pog.png"><img alt="" src="https://example.test/zw.png"></span>
    <span class="seventv-chat-message-text"> que tal</span>
  </div>
  <div class="seventv-chat-message-buttons"><button type="button">Reply</button></div>
</div>`;

export const EMOTE_ONLY_ROW_HTML = `
<div class="chat-line__message" data-a-target="chat-line-message">
  <div data-a-target="chat-line-message-body">
    <img alt="KEKW" src="https://example.test/kekw.png">
    <img alt="PogChamp" src="https://example.test/pog.png">
  </div>
</div>`;

export const CHAT_SHELL_OPEN = `
<div data-a-target="chat-scroller" class="chat-scroller">
  <div data-test-selector="chat-scrollable-area__message-container" class="chat-scrollable-area__message-container">`;
export const CHAT_SHELL_CLOSE = `</div></div>`;

export function mount(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

export function mountChat(rowsHtml: string[]): HTMLElement {
  return mount(`${CHAT_SHELL_OPEN}${rowsHtml.join('\n')}${CHAT_SHELL_CLOSE}`);
}

export function cleanupDom(): void {
  document.body.innerHTML = '';
}

afterEach(cleanupDom);
