import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sheet } from './common';
import { Modal } from './Modal';

const layout = vi.hoisted(() => vi.fn<() => () => void>());
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (current: unknown) => ({ current }),
  useLayoutEffect: (mount: () => () => void) => layout.mockImplementation(mount),
}));
vi.mock('react-dom', () => ({ createPortal: (content: React.ReactNode) => content }));

afterEach(() => vi.unstubAllGlobals());

it.each([false, true])('renders a labelled modal with a scrim (tall=%s)', (tall) => {
  const html = renderToStaticMarkup(<Sheet title="Tools" tall={tall} onClose={() => {}}>Body</Sheet>);
  expect(html).toContain('aria-modal="true"');
  expect(html).toContain('aria-labelledby=');
  expect(html).toContain('class="scrim');
});

it('wraps Tab in both directions, skips disabled controls and restores the opener', () => {
  let active: Control;
  class Control {
    constructor(public disabled = false) {}
    tabIndex = 0;
    isConnected = true;
    matches() { return this.disabled; }
    closest() { return null; }
    getClientRects() { return [{}]; }
    focus() { active = this; }
  }
  const root = { inert: false };
  const opener = new Control();
  const first = new Control();
  const last = new Control();
  const layer = {
    inert: false,
    contains: (el: Control) => el === first || el === last,
    querySelectorAll: () => [first, last, new Control(true)],
  };
  opener.focus();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { pushState: vi.fn(), back: vi.fn() });
  vi.stubGlobal('document', { get activeElement() { return active; }, getElementById: () => root });
  vi.stubGlobal('HTMLElement', Control);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
  const { props } = Modal({ kind: 'sheet', onClose: vi.fn(), children: null });
  props.ref.current = layer;
  const unmount = layout();
  const tab = (shiftKey: boolean) => props.onKeyDown({ key: 'Tab', shiftKey, currentTarget: layer, preventDefault: vi.fn() });
  expect(root.inert).toBe(true);
  expect(document.activeElement).toBe(first);
  tab(true);
  expect(document.activeElement).toBe(last);
  const cancel = new Control();
  const dialog = Modal({ kind: 'confirm', onClose: vi.fn(), children: null });
  dialog.props.ref.current = { querySelectorAll: () => [cancel] };
  const dismiss = layout();
  expect(layer.inert).toBe(true);
  expect(document.activeElement).toBe(cancel);
  dismiss();
  expect(layer.inert).toBe(false);
  expect(root.inert).toBe(true);
  expect(document.activeElement).toBe(last);
  tab(false);
  expect(document.activeElement).toBe(first);
  unmount();
  expect(root.inert).toBe(false);
  expect(document.activeElement).toBe(opener);
});
