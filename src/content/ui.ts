import { normalizeLang } from '@/shared/languages';

export type ToastKind = 'info' | 'warn' | 'error' | 'mention';

export interface ToastInput {
  kind?: ToastKind;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  sticky?: boolean;
}

export interface RefineInput {
  source: string;
  lang: string | null;
  onRetry: () => void;
  onUse: (text: string) => void;
}

export interface RefineState {
  status: 'loading' | 'ready' | 'error';
  text?: string;
  note?: string;
  lang?: string;
  error?: string;
  code?: string;
}

export interface RefineHandle {
  setState(state: RefineState): void;
  close(): void;
}

export interface InChatUi {
  toast(input: ToastInput): void;
  dismissToast(): void;
  openRefine(anchor: Element, input: RefineInput): RefineHandle;
  closeRefine(): void;
  isRefineOpen(): boolean;
  destroy(): void;
}

export interface InChatUiOptions {
  shadowMode?: 'open' | 'closed';
}

const UI_ID = 'cxe-ui';
const TOAST_MS = 6000;

const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
.toast, .popover { pointer-events: auto; color: #f4f1fa; font-family: "Inter", "Segoe UI", system-ui, sans-serif; }
.toast {
  position: fixed; right: 16px; bottom: 16px; display: flex; align-items: center; gap: 10px;
  max-width: min(380px, calc(100vw - 32px)); padding: 10px 12px;
  background: rgba(20, 16, 25, 0.96); border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 14px; box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.4);
  font-size: 13px; line-height: 1.4;
}
.toast .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #8a80ac; box-shadow: 0 0 0 3px rgba(138, 128, 172, 0.18); }
.toast[data-kind="warn"] .dot { background: #ffb454; box-shadow: 0 0 0 3px rgba(255, 180, 84, 0.18); }
.toast[data-kind="error"] .dot { background: #ff6b6b; box-shadow: 0 0 0 3px rgba(255, 107, 107, 0.2); }
.toast[data-kind="mention"] { border-color: rgba(250, 30, 78, 0.45); }
.toast[data-kind="mention"] .dot { background: #fa1e4e; box-shadow: 0 0 0 3px rgba(250, 30, 78, 0.22); }
.toast-text { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.toast-action {
  flex: none; padding: 6px 10px; border: 0; border-radius: 9px;
  background: linear-gradient(135deg, #fa1e4e, #ff5c7a); color: #fff;
  font: 600 12px/1.1 "Inter", "Segoe UI", system-ui, sans-serif; cursor: pointer;
}
.toast-action:hover { filter: brightness(1.08); }
.toast-close, .pop-close {
  flex: none; width: 24px; height: 24px; border: 0; border-radius: 8px; background: transparent;
  color: #b9b3c9; font-size: 18px; line-height: 1; cursor: pointer;
}
.toast-close:hover, .pop-close:hover { background: rgba(255, 255, 255, 0.08); color: #fff; }
.popover {
  position: fixed; width: 340px; max-width: calc(100vw - 16px); padding: 14px;
  background: rgba(20, 16, 25, 0.97); border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 18px; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(24px) saturate(140%);
  animation: cxe-pop 180ms cubic-bezier(0.2, 0.9, 0.25, 1.15);
}
@keyframes cxe-pop { from { opacity: 0; transform: translateY(6px) scale(0.97); } to { opacity: 1; transform: none; } }
.pop-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.chip {
  display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 999px;
  font: 600 10px/1 "JetBrains Mono", ui-monospace, monospace; letter-spacing: 0.06em; color: #b9b3c9;
  background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.08);
}
.chip.ai { color: #fff; background: linear-gradient(135deg, #fa1e4e, #ff5c7a); border-color: transparent; }
.spacer { flex: 1; }
.pop-text { margin: 0 0 10px; font-size: 16px; line-height: 1.5; color: #f4f1fa; overflow-wrap: anywhere; white-space: pre-wrap; }
.pop-error { margin: 0 0 10px; font-size: 13px; line-height: 1.5; color: #ffb4b4; overflow-wrap: anywhere; }
.pop-why {
  margin: 0 0 12px; padding: 8px 10px; border-left: 2px solid rgba(250, 30, 78, 0.6);
  background: rgba(255, 255, 255, 0.04); border-radius: 0 8px 8px 0;
}
.why-label {
  display: block; margin-bottom: 2px; font: 600 9px/1.4 "JetBrains Mono", ui-monospace, monospace;
  letter-spacing: 0.08em; color: #8a80ac;
}
.pop-note { margin: 0; font-size: 12px; line-height: 1.5; color: #b9b3c9; }
.pop-foot { display: flex; gap: 8px; justify-content: flex-end; }
.pop-foot:empty { display: none; }
.btn {
  height: 32px; padding: 0 12px; border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05); color: #f4f1fa;
  font: 600 12px/1 "Inter", "Segoe UI", system-ui, sans-serif; cursor: pointer;
}
.btn:hover { background: rgba(255, 255, 255, 0.09); }
.btn.primary {
  border-color: transparent; background: linear-gradient(135deg, #fa1e4e, #ff5c7a); color: #fff;
  box-shadow: 0 8px 24px rgba(250, 30, 78, 0.25);
}
.btn.primary:hover { filter: brightness(1.08); }
.skeleton { display: grid; gap: 8px; padding: 4px 0 12px; }
.sk-bar {
  display: block; height: 12px; border-radius: 6px;
  background: linear-gradient(90deg, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.14), rgba(255, 255, 255, 0.06));
  background-size: 200% 100%; animation: cxe-shimmer 1.2s linear infinite;
}
@keyframes cxe-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
:focus-visible { outline: 2px solid #fa1e4e; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .popover { animation: none; } .sk-bar { animation: none; } }
`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function copyText(text: string): Promise<void> {
  try {
    const clipboard = (globalThis as { navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } } })
      .navigator?.clipboard;
    if (clipboard?.writeText) await clipboard.writeText(text);
  } catch {
    // Clipboard unavailable or denied; the button still confirms the attempt.
  }
}

export function createInChatUi(
  handlers: { onGesture: () => void },
  options: InChatUiOptions = {},
): InChatUi {
  const host = document.createElement('div');
  host.id = UI_ID;
  host.setAttribute('data-cxe-ui', '');
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: options.shadowMode ?? 'closed' });

  const style = el('style');
  style.textContent = CSS;

  // ---- Toast ---------------------------------------------------------------
  const toastEl = el('div', 'toast');
  toastEl.hidden = true;
  toastEl.setAttribute('role', 'status');
  const toastDot = el('span', 'dot');
  const toastText = el('p', 'toast-text');
  const toastAction = el('button', 'toast-action');
  toastAction.type = 'button';
  toastAction.hidden = true;
  const toastClose = el('button', 'toast-close', '×');
  toastClose.type = 'button';
  toastClose.setAttribute('aria-label', 'Dismiss');
  toastEl.append(toastDot, toastText, toastAction, toastClose);

  // ---- Refine popover ------------------------------------------------------
  const popEl = el('div', 'popover');
  popEl.hidden = true;
  popEl.setAttribute('role', 'dialog');
  popEl.setAttribute('aria-label', 'Perfect English');

  const popHead = el('div', 'pop-head');
  const chip = el('span', 'chip');
  const aiChip = el('span', 'chip ai', '✦ AI');
  const spacer = el('span', 'spacer');
  const popClose = el('button', 'pop-close', '×');
  popClose.type = 'button';
  popClose.setAttribute('aria-label', 'Close');
  popHead.append(chip, aiChip, spacer, popClose);
  const popBody = el('div', 'pop-body');
  const popFoot = el('div', 'pop-foot');
  popEl.append(popHead, popBody, popFoot);

  shadow.append(style, toastEl, popEl);
  (document.documentElement ?? document.body).append(host);

  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  function dismissToast(): void {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastEl.hidden = true;
    toastAction.onclick = null;
  }

  function toast(input: ToastInput): void {
    toastEl.dataset.kind = input.kind ?? 'info';
    toastText.textContent = input.text;
    if (input.actionLabel) {
      toastAction.hidden = false;
      toastAction.textContent = input.actionLabel;
      toastAction.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        handlers.onGesture();
        input.onAction?.();
      };
    } else {
      toastAction.hidden = true;
      toastAction.onclick = null;
    }
    toastEl.hidden = false;
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = null;
    if (!input.sticky) {
      toastTimer = setTimeout(() => {
        toastTimer = null;
        toastEl.hidden = true;
      }, TOAST_MS);
    }
  }

  toastClose.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    dismissToast();
  });

  // ---- Popover state -------------------------------------------------------
  interface ActiveRefine {
    anchor: Element;
    input: RefineInput;
    state: RefineState;
    token: number;
  }
  let active: ActiveRefine | null = null;
  let sequence = 0;
  let dismissAttached = false;

  function chipLabel(lang: string | null): string {
    const code = normalizeLang(lang);
    return `${code ? code.toUpperCase() : 'AUTO'} → EN`;
  }

  function renderPopover(): void {
    if (!active) return;
    const { input, state } = active;
    chip.textContent = chipLabel(state.lang ?? input.lang);

    popBody.replaceChildren();
    popFoot.replaceChildren();

    if (state.status === 'loading') {
      const skeleton = el('div', 'skeleton');
      const widths = ['100%', '86%', '54%'];
      for (const width of widths) {
        const bar = el('span', 'sk-bar');
        bar.style.width = width;
        skeleton.append(bar);
      }
      popBody.append(skeleton);
      const use = el('button', 'btn primary', '✦ Perfecting…');
      use.type = 'button';
      use.disabled = true;
      popFoot.append(use);
      return;
    }

    if (state.status === 'error') {
      popBody.append(el('p', 'pop-error', state.error ?? 'Could not refine this message.'));
      const retry = el('button', 'btn primary', 'Retry');
      retry.type = 'button';
      retry.onclick = () => {
        handlers.onGesture();
        input.onRetry();
      };
      popFoot.append(retry);
      return;
    }

    const text = state.text ?? '';
    popBody.append(el('p', 'pop-text', text));
    if (state.note) {
      const why = el('div', 'pop-why');
      why.append(el('span', 'why-label', 'WHY THIS WORDING'), el('p', 'pop-note', state.note));
      popBody.append(why);
    }

    const copy = el('button', 'btn', 'Copy');
    copy.type = 'button';
    copy.onclick = () => {
      handlers.onGesture();
      void copyText(text).then(() => {
        copy.textContent = 'Copied ✓';
        setTimeout(() => {
          if (copy.isConnected) copy.textContent = 'Copy';
        }, 1200);
      });
    };

    const use = el('button', 'btn primary', 'Use this');
    use.type = 'button';
    use.onclick = () => {
      handlers.onGesture();
      input.onUse(text);
      closeRefine();
    };

    popFoot.append(copy, use);
  }

  function positionPopover(): void {
    if (!active) return;
    const rect = active.anchor.getBoundingClientRect();
    const width = 340;
    const height = popEl.offsetHeight || 170;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const left = Math.min(Math.max(8, rect.left), Math.max(8, vw - width - 8));
    let top = rect.bottom + 8;
    if (top + height > vh - 8) top = Math.max(8, rect.top - height - 8);
    popEl.style.left = `${Math.round(left)}px`;
    popEl.style.top = `${Math.round(top)}px`;
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && active) {
      event.stopPropagation();
      closeRefine();
    }
  };
  const onViewportChange = (): void => {
    if (!active) return;
    // Chat scrolls constantly; follow the message instead of closing on every scroll.
    if (!active.anchor.isConnected) {
      closeRefine();
      return;
    }
    const rect = active.anchor.getBoundingClientRect();
    const vh = window.innerHeight || 768;
    if (rect.bottom < 0 || rect.top > vh) {
      closeRefine();
      return;
    }
    positionPopover();
  };
  const onOutsidePointer = (event: Event): void => {
    if (!active) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (!path.includes(host)) closeRefine();
  };

  function attachDismiss(): void {
    if (dismissAttached) return;
    dismissAttached = true;
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange, true);
    document.addEventListener('pointerdown', onOutsidePointer, true);
  }

  function detachDismiss(): void {
    if (!dismissAttached) return;
    dismissAttached = false;
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('scroll', onViewportChange, true);
    window.removeEventListener('resize', onViewportChange, true);
    document.removeEventListener('pointerdown', onOutsidePointer, true);
  }

  function closeRefine(): void {
    active = null;
    popEl.hidden = true;
    popBody.replaceChildren();
    popFoot.replaceChildren();
    detachDismiss();
  }

  function openRefine(anchor: Element, input: RefineInput): RefineHandle {
    if (active) closeRefine();
    const token = (sequence += 1);
    active = { anchor, input, state: { status: 'loading' }, token };
    popEl.hidden = false;
    renderPopover();
    positionPopover();
    attachDismiss();
    return {
      setState(state: RefineState) {
        if (!active || active.token !== token) return;
        active.state = state;
        renderPopover();
        positionPopover();
      },
      close() {
        if (active?.token === token) closeRefine();
      },
    };
  }

  popClose.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeRefine();
  });

  // Keep chat/page handlers from reacting to clicks inside our surfaces.
  for (const surface of [toastEl, popEl]) {
    for (const type of ['click', 'pointerdown', 'keydown'] as const) {
      surface.addEventListener(type, (event) => event.stopPropagation());
    }
  }

  function destroy(): void {
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = null;
    detachDismiss();
    active = null;
    host.remove();
  }

  return {
    toast,
    dismissToast,
    openRefine,
    closeRefine,
    isRefineOpen: () => active !== null,
    destroy,
  };
}
