import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { closeTop, top } from '../../lib/navigation/overlay';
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

it.each([
  { tall: false, busy: false, modal: false },
  { tall: false, busy: 'Stop recording first', modal: true },
  { tall: true, busy: false, modal: true },
] as const)('only tall or busy sheets are modal (tall=$tall, busy=$busy)', ({ tall, busy, modal }) => {
  const html = renderToStaticMarkup(<Sheet title="Tools" tall={tall} busy={busy} onClose={() => {}}>Body</Sheet>);
  expect(html).toContain('aria-labelledby=');
  expect(html.includes('aria-modal="true"')).toBe(modal);
  expect(html.includes('class="scrim"')).toBe(modal);
});

function setup() {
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
  class Layer extends EventTarget {
    inert = false;
    first = new Control();
    last = new Control();
    append(host: typeof feedback) { host.parentElement = this; }
    contains(el: Control) { return this.querySelectorAll().includes(el); }
    querySelectorAll() {
      return [this.first, this.last, new Control(true), ...(feedback.parentElement === this ? feedback.controls : [])];
    }
    tab(shiftKey = false) {
      const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Tab', shiftKey });
      this.dispatchEvent(event);
      return event.defaultPrevented;
    }
  }
  const root = { inert: false };
  const body = new Layer();
  const feedback = { parentElement: body, controls: [] as Control[] };
  const opener = new Control();
  opener.focus();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { length: 1, pushState: vi.fn() });
  vi.stubGlobal('document', {
    body,
    get activeElement() { return active; },
    getElementById: (id: string) => id === 'root' ? root : feedback,
  });
  vi.stubGlobal('HTMLElement', Control);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
  function mount(kind: 'sheet' | 'confirm' | 'menu', compact = false, layer = new Layer()) {
    const onClose = vi.fn(() => false);
    const { props } = Modal({ kind, compact, onClose, children: null });
    props.ref.current = layer;
    const cleanup = layout();
    const unmount = () => {
      cleanup();
      layer.first.isConnected = layer.last.isConnected = false;
    };
    return { layer, cleanup, unmount, props, onClose };
  }
  return { root, body, feedback, opener, mount, Control };
}

it.each([false, true])('traps Tab only in modal layers and restores the opener (compact=%s)', (compact) => {
  const { root, opener, mount } = setup();
  const sheet = mount('sheet', compact);
  expect(top()?.modal).toBe(!compact);
  expect(root.inert).toBe(!compact);
  expect(document.activeElement).toBe(sheet.layer.first);
  expect(sheet.layer.tab(true)).toBe(!compact);
  if (!compact) expect(document.activeElement).toBe(sheet.layer.last);
  sheet.layer.last.focus();
  const dialog = mount('confirm');
  expect(root.inert).toBe(true);
  expect(sheet.layer.inert).toBe(true);
  expect(document.activeElement).toBe(dialog.layer.first);
  dialog.layer.tab(true);
  expect(document.activeElement).toBe(dialog.layer.last);
  dialog.layer.tab();
  expect(document.activeElement).toBe(dialog.layer.first);
  dialog.unmount();
  expect(sheet.layer.inert).toBe(false);
  expect(root.inert).toBe(!compact);
  expect(document.activeElement).toBe(sheet.layer.last);
  sheet.unmount();
  expect(root.inert).toBe(false);
  expect(document.activeElement).toBe(opener);
});

it('leaves focus on the transport when closing a compact tool from outside it', async () => {
  const { mount, Control } = setup();
  const sheet = mount('sheet', true);
  const play = new Control();
  play.focus();
  expect(await closeTop()).toBe(false);
  expect(top()?.kind).toBe('sheet');
  const dialog = mount('confirm');
  dialog.unmount();
  expect(document.activeElement).toBe(play);
  sheet.unmount();
  expect(document.activeElement).toBe(play);
});

it.each([false, true])('restores the launcher after lower-first cleanup (compact=%s)', (compact) => {
  const { root, opener, mount } = setup();
  const sheet = mount('sheet', compact);
  const dialog = mount('confirm');
  sheet.unmount();
  expect(root.inert).toBe(true);
  expect(document.activeElement).toBe(dialog.layer.first);
  dialog.unmount();
  expect(root.inert).toBe(false);
  expect(document.activeElement).toBe(opener);
});

it('keeps a busy panel below its confirmation and remembers the original launcher', () => {
  const { root, opener, mount } = setup();
  const panel = mount('sheet', true);
  const dialog = mount('confirm');
  panel.cleanup();
  const busy = mount('sheet', false, panel.layer);
  expect(top()?.kind).toBe('confirm');
  expect(document.activeElement).toBe(dialog.layer.first);
  dialog.unmount();
  expect(root.inert).toBe(true);
  expect(document.activeElement).toBe(panel.layer.first);
  busy.cleanup();
  // React may restore the focused control between layout effect cleanup and setup.
  panel.layer.first.focus();
  const idle = mount('sheet', true, panel.layer);
  expect(root.inert).toBe(false);
  idle.unmount();
  expect(document.activeElement).toBe(opener);
});

it('keeps feedback and recording controls in the active modal and its Tab cycle', () => {
  const { body, feedback, mount, Control } = setup();
  const stop = new Control();
  const toast = new Control();
  feedback.controls.push(stop, toast);
  const sheet = mount('sheet');
  expect(feedback.parentElement).toBe(sheet.layer);
  const dialog = mount('confirm');
  expect(feedback.parentElement).toBe(dialog.layer);
  dialog.layer.tab(true);
  expect(document.activeElement).toBe(toast);
  dialog.layer.tab();
  expect(document.activeElement).toBe(dialog.layer.first);
  dialog.unmount();
  expect(feedback.parentElement).toBe(sheet.layer);
  sheet.unmount();
  expect(feedback.parentElement).toBe(body);
});

it.each(['sheet', 'menu'] as const)('dismisses a %s from the scrim, not a retargeted layer click', (kind) => {
  const { mount } = setup();
  const { props, onClose, layer, unmount } = mount(kind);
  props.onClick?.({ target: layer, currentTarget: layer });
  expect(onClose).not.toHaveBeenCalled();
  props.children[0].props.onClick();
  expect(onClose).toHaveBeenCalledOnce();
  unmount();
});
