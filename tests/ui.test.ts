import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInChatUi, type InChatUi, type RefineInput } from '@/content/ui';

let current: InChatUi | null = null;
let root: ShadowRoot;

function rect(left: number, top: number): DOMRect {
  return {
    left,
    top,
    bottom: top + 20,
    right: left + 200,
    width: 200,
    height: 20,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function mount() {
  const gesture = vi.fn();
  const ui = createInChatUi({ onGesture: gesture }, { shadowMode: 'open' });
  current = ui;
  root = document.getElementById('cxe-ui')!.shadowRoot!;
  const anchor = document.createElement('div');
  anchor.textContent = 'anchor';
  document.body.append(anchor);
  anchor.getBoundingClientRect = () => rect(100, 100);
  const onRetry = vi.fn();
  const onUse = vi.fn();
  const input: RefineInput = { source: 'hola', lang: 'es', onRetry, onUse };
  const popover = () => root.querySelector<HTMLElement>('.popover')!;
  return { ui, gesture, anchor, onRetry, onUse, input, popover };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  current?.destroy();
  current = null;
  vi.useRealTimers();
});

describe('in-chat UI', () => {
  it('shows a toast and dismisses it automatically', () => {
    vi.useFakeTimers();
    const { ui } = mount();
    ui.toast({ kind: 'warn', text: 'Heads up' });
    const toast = root.querySelector<HTMLElement>('.toast')!;
    expect(toast.hidden).toBe(false);
    expect(toast.dataset.kind).toBe('warn');
    expect(root.querySelector('.toast-text')!.textContent).toBe('Heads up');
    vi.advanceTimersByTime(6000);
    expect(toast.hidden).toBe(true);
  });

  it('runs a sticky toast action and closes on the × button', () => {
    const { ui, gesture } = mount();
    const action = vi.fn();
    ui.toast({ text: 'Enable', actionLabel: 'Enable', onAction: action, sticky: true });
    const actionButton = root.querySelector<HTMLButtonElement>('.toast-action')!;
    expect(actionButton.hidden).toBe(false);
    actionButton.click();
    expect(gesture).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLButtonElement>('.toast-close')!.click();
    expect(root.querySelector<HTMLElement>('.toast')!.hidden).toBe(true);
  });

  it('opens the refine popover, renders the result and applies it', () => {
    const { ui, anchor, input, onUse } = mount();
    const handle = ui.openRefine(anchor, input);
    expect(ui.isRefineOpen()).toBe(true);
    const popover = root.querySelector<HTMLElement>('.popover')!;
    expect(popover.hidden).toBe(false);
    expect(root.querySelector('.chip')!.textContent).toBe('ES → EN');
    expect(root.querySelector('.skeleton')).not.toBeNull();
    expect((root.querySelector('.pop-foot .btn') as HTMLButtonElement).disabled).toBe(true);

    handle.setState({ status: 'ready', text: 'hello there', lang: 'es', note: 'casual greeting' });
    expect(root.querySelector('.pop-text')!.textContent).toBe('hello there');
    expect(root.querySelector('.pop-note')!.textContent).toBe('casual greeting');
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.pop-foot .btn'));
    expect(buttons.map((button) => button.textContent)).toEqual(['Copy', 'Use this']);
    buttons[1]!.click();
    expect(onUse).toHaveBeenCalledWith('hello there');
    expect(popover.hidden).toBe(true);
    expect(ui.isRefineOpen()).toBe(false);
  });

  it('shows refine errors with a retry action', () => {
    const { ui, anchor, input, onRetry, gesture } = mount();
    const handle = ui.openRefine(anchor, input);
    handle.setState({ status: 'error', error: 'Missing API key', code: 'config' });
    expect(root.querySelector('.pop-error')!.textContent).toBe('Missing API key');
    root.querySelector<HTMLButtonElement>('.pop-foot .btn')!.click();
    expect(gesture).toHaveBeenCalled();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape, an outside pointer press, and the close button', () => {
    const { ui, anchor, input, popover } = mount();
    ui.openRefine(anchor, input);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(popover().hidden).toBe(true);

    ui.openRefine(anchor, input);
    popover().dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(popover().hidden).toBe(false);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(popover().hidden).toBe(true);

    ui.openRefine(anchor, input);
    root.querySelector<HTMLButtonElement>('.pop-close')!.click();
    expect(popover().hidden).toBe(true);
  });

  it('follows the message when chat scrolls and closes once it leaves the viewport', () => {
    const { ui, anchor, input, popover } = mount();
    ui.openRefine(anchor, input);

    anchor.getBoundingClientRect = () => rect(140, 160);
    window.dispatchEvent(new Event('scroll'));
    expect(popover().hidden).toBe(false);
    expect(popover().style.left).toBe('140px');

    anchor.getBoundingClientRect = () => rect(140, -80);
    window.dispatchEvent(new Event('scroll'));
    expect(popover().hidden).toBe(true);
  });

  it('closes when its message disappears from the page', () => {
    const { ui, anchor, input } = mount();
    ui.openRefine(anchor, input);
    anchor.remove();
    window.dispatchEvent(new Event('scroll'));
    expect(ui.isRefineOpen()).toBe(false);
  });

  it('removes the host element on destroy', () => {
    const { ui } = mount();
    ui.destroy();
    current = null;
    expect(document.getElementById('cxe-ui')).toBeNull();
  });
});
