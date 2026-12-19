import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { closeTop, top } from '../../lib/navigation/overlay';
import { declarations } from '../../test/css';
import { Sheet, SheetUnderProvider } from './common';
import { Modal } from './Modal';

const layout = vi.hoisted(() => vi.fn<(run: () => void | (() => void), deps: unknown[]) => void>());
const ref = vi.hoisted(() => vi.fn((current: unknown) => ({ current })));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: ref,
  useLayoutEffect: layout,
}));
vi.mock('react-dom', () => ({ createPortal: (content: React.ReactNode) => content }));

afterEach(() => {
  ref.mockReset();
  layout.mockClear();
  vi.unstubAllGlobals();
});

it.each([
  { tall: false, busy: false, modal: false },
  { tall: false, busy: 'Stop recording first', modal: true },
  { tall: true, busy: false, modal: true },
  { tall: true, busy: 'Please wait', modal: true },
] as const)('only tall sheets dim the preview (tall=$tall, busy=$busy)', ({ tall, busy, modal }) => {
  const html = renderToStaticMarkup(<Sheet title="Tools" tall={tall} busy={busy} onClose={() => {}}>Body</Sheet>);
  expect(html).toContain('aria-labelledby=');
  expect(html.includes('aria-modal="true"')).toBe(modal);
  expect(html.includes('class="scrim"')).toBe(tall);
  expect(html.includes('class="sheet-blocker"')).toBe(!tall && !!busy);
});

it('marks the entire portaled layer, including its scrim, when its owner is covered', () => {
  const html = renderToStaticMarkup(
    <SheetUnderProvider value={true}>
      <Sheet title="Story" tall onClose={() => {}}>Draft</Sheet>
    </SheetUnderProvider>,
  );
  expect(html).toMatch(/<div role="dialog"[^>]*data-under="true"[^>]*><div class="scrim"/);
  expect(html).toContain('Draft');
  expect(declarations('.modal-layer[data-under][inert]').display).toBe('none');
});

function tab(shiftKey = false) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Tab', shiftKey });
  document.dispatchEvent(event);
  return event.defaultPrevented;
}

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
  class Layer extends Control {
    inert = false;
    first = new Control();
    last = new Control();
    append(host: typeof feedback) { host.parentElement = this; }
    contains(el: Control) { return this.querySelectorAll().includes(el); }
    querySelectorAll() {
      return [this.first, this.last, new Control(true), ...(feedback.parentElement === this ? feedback.controls : [])];
    }
  }
  const root = { inert: false };
  const body = new Layer();
  const feedback = { parentElement: body, controls: [] as Control[] };
  const opener = new Control();
  opener.focus();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { length: 1, pushState: vi.fn() });
  vi.stubGlobal('document', new class extends EventTarget {
    body = body;
    get activeElement() { return active; }
    getElementById(id: string) { return id === 'root' ? root : feedback; }
  });
  vi.stubGlobal('HTMLElement', Control);
  vi.stubGlobal('HTMLInputElement', class extends Control {});
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
  function mount(kind: 'sheet' | 'confirm' | 'prompt' | 'menu', compact = false) {
    const layer = new Layer();
    const onClose = vi.fn(() => false);
    const refs: { current: unknown }[] = [];
    const effects: { deps: unknown[]; cleanup: void | (() => void) }[] = [];
    function render(state: { busy?: boolean; under?: boolean } = {}) {
      let index = 0;
      ref.mockImplementation((current) => refs[index++] ??= { current });
      layout.mockClear();
      const { props } = Modal({ kind, compact, onClose, children: null, ...state });
      props.ref.current = layer;
      layout.mock.calls.forEach(([run, deps], i) => {
        const previous = effects[i];
        if (previous && deps.every((dep, j) => Object.is(dep, previous.deps[j]))) return;
        previous?.cleanup?.();
        effects[i] = { deps, cleanup: run() };
      });
      return props;
    }
    const props = render();
    const unmount = () => {
      for (const effect of effects) effect.cleanup?.();
      layer.first.isConnected = layer.last.isConnected = false;
    };
    return { layer, render, unmount, props, onClose };
  }
  return { root, body, feedback, opener, mount, Control };
}

it.each([false, true])('traps Tab only in modal layers and restores the opener (compact=%s)', (compact) => {
  const { root, opener, mount } = setup();
  const sheet = mount('sheet', compact);
  expect(top()?.modal).toBe(!compact);
  expect(root.inert).toBe(!compact);
  expect(document.activeElement).toBe(sheet.layer.first);
  expect(tab(true)).toBe(!compact);
  if (!compact) expect(document.activeElement).toBe(sheet.layer.last);
  sheet.layer.last.focus();
  const dialog = mount('confirm');
  expect(root.inert).toBe(true);
  expect(sheet.layer.inert).toBe(true);
  expect(document.activeElement).toBe(dialog.layer.first);
  tab(true);
  expect(document.activeElement).toBe(dialog.layer.last);
  tab();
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

it('changes busy state without blurring a surviving control or replacing its Back level', () => {
  const { root, opener, mount, body, feedback } = setup();
  const panel = mount('sheet', true);
  const restore = vi.spyOn(opener, 'focus');
  panel.layer.last.focus();
  const entry = top();
  for (const busy of [true, false]) {
    panel.render({ busy });
    expect(top()).toBe(entry);
    expect(top()?.modal).toBe(busy);
    expect(root.inert).toBe(busy);
    expect(feedback.parentElement).toBe(busy ? panel.layer : body);
    expect(document.activeElement).toBe(panel.layer.last);
    expect(restore).not.toHaveBeenCalled();
  }
  expect(history.pushState).toHaveBeenCalledOnce();
  panel.unmount();
  expect(document.activeElement).toBe(opener);
});

it('moves outside focus into a newly blocking panel but never steals it from a confirmation', () => {
  const { root, opener, mount, Control } = setup();
  const panel = mount('sheet', true);
  new Control().focus();
  panel.render({ busy: true });
  expect(document.activeElement).toBe(panel.layer.first);
  panel.layer.last.focus();
  const dialog = mount('confirm');
  panel.render({ busy: false });
  panel.render({ busy: true });
  expect(top()?.kind).toBe('confirm');
  expect(document.activeElement).toBe(dialog.layer.first);
  dialog.unmount();
  expect(root.inert).toBe(true);
  expect(document.activeElement).toBe(panel.layer.last);
  panel.unmount();
  expect(document.activeElement).toBe(opener);
});

it('uses mount order again when two panels return to equal priority', () => {
  const { mount } = setup();
  const older = mount('sheet', true);
  const newer = mount('sheet', true);
  const blocking = older.render({ busy: true });
  expect(blocking.style.zIndex).toBeGreaterThan(newer.props.style.zIndex);
  expect(top()?.element).toBe(older.layer);
  expect(newer.layer.inert).toBe(true);
  older.render({ busy: false });
  expect(top()?.element).toBe(newer.layer);
  expect(newer.layer.inert).toBe(false);
  expect(document.activeElement).toBe(newer.layer.first);
  newer.unmount();
  older.unmount();
});

it('recovers Tab from body after a focused control is removed, only for the active modal', () => {
  const { body, mount, Control } = setup();
  const sheet = mount('sheet');
  const dialog = mount('confirm');
  dialog.layer.first.isConnected = false;
  dialog.layer.first = new Control();
  body.focus();
  expect(tab()).toBe(true);
  expect(document.activeElement).toBe(dialog.layer.first);
  body.focus();
  expect(tab(true)).toBe(true);
  expect(document.activeElement).toBe(dialog.layer.last);
  dialog.unmount();
  sheet.unmount();
  expect(tab()).toBe(false);
});

it.each(['confirm', 'prompt', 'menu'] as const)('paints a late sheet below an existing %s', (kind) => {
  const { mount } = setup();
  const dialog = mount(kind);
  const sheet = mount('sheet');
  expect(dialog.props.style.zIndex).toBeGreaterThan(sheet.props.style.zIndex);
  expect(sheet.layer.inert).toBe(true);
  expect(top()?.element).toBe(dialog.layer);
  expect(document.activeElement).toBe(dialog.layer.first);
  dialog.unmount();
  expect(document.activeElement).toBe(sheet.layer.first);
  sheet.unmount();
});

it('keeps the covered sheet mounted at the same Back level and restores its focused control', () => {
  const { mount } = setup();
  const story = mount('sheet');
  story.layer.last.focus();
  const entry = top();
  story.render({ under: true });
  const script = mount('sheet');
  expect(story.layer.inert).toBe(true);
  script.unmount();
  story.render({ under: false });
  expect(top()).toBe(entry);
  expect(story.layer.inert).toBe(false);
  expect(document.activeElement).toBe(story.layer.last);
  story.unmount();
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
  tab(true);
  expect(document.activeElement).toBe(toast);
  tab();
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
