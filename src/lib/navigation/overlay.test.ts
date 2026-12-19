import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const pop = () => window.dispatchEvent(new Event('popstate'));

function historyAt(state: unknown) {
  const browser = {
    state,
    length: 4,
    back: vi.fn(),
    pushState: vi.fn((next: unknown) => { browser.state = next; }),
    replaceState: vi.fn((next: unknown) => { browser.state = next; }),
  };
  vi.stubGlobal('history', browser);
  Object.assign(window, { history: browser });
  return browser;
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { pushState: vi.fn(), back: vi.fn() });
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frame(0));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('asks only the active modal to close on Escape, even if the screen registered later', async () => {
  const { openOverlay, handleEscape, top } = await import('./overlay');
  window.addEventListener('keydown', handleEscape);
  const escape = (repeat = false) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape', repeat });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const closeSheet = vi.fn().mockReturnValueOnce(false);
  const leave = vi.fn();
  openOverlay({ kind: 'sheet', modal: true, onClose: closeSheet });
  openOverlay({ kind: 'guard', modal: false, onClose: leave });

  expect(escape()).toBe(true);
  expect(escape(true)).toBe(true);
  expect(closeSheet).toHaveBeenCalledOnce();
  expect(top()?.kind).toBe('sheet');
  expect(history.back).not.toHaveBeenCalled();
  expect(escape()).toBe(true);
  expect(closeSheet).toHaveBeenCalledTimes(2);
  expect(history.back).toHaveBeenCalledOnce();
  pop();
  expect(escape()).toBe(false);
  expect(leave).not.toHaveBeenCalled();
});

it('closes a compact panel before a screen handler that mounted later', async () => {
  const { openOverlay, closeTop } = await import('./overlay');
  const closePanel = vi.fn();
  const closeScreen = vi.fn();
  openOverlay({ kind: 'sheet', modal: false, onClose: closePanel });
  openOverlay({ kind: 'surface', modal: false, onClose: closeScreen });
  await closeTop();
  pop();
  expect(closePanel).toHaveBeenCalledOnce();
  expect(closeScreen).not.toHaveBeenCalled();
  pop();
  expect(closeScreen).toHaveBeenCalledOnce();
});

it('drains orphaned markers on reload and Forward, stopping at the route', async () => {
  const browser = historyAt({ rfBack: 7 });
  const { settled, rewinding } = await import('./overlay');
  expect(browser.back).toHaveBeenCalledOnce();
  browser.state = { rfBack: 3 };
  pop();
  expect(browser.back).toHaveBeenCalledTimes(2);
  browser.state = null;
  pop();
  await settled();
  expect(rewinding()).toBe(false);
  browser.state = { rfBack: 3 };
  pop();
  expect(browser.back).toHaveBeenCalledTimes(3);
  browser.state = null;
  pop();
  expect(rewinding()).toBe(false);
});

it('finishes draining legacy IDs before arming a guard mounted during reload', async () => {
  const browser = historyAt({ rfBack: 22 });
  const { openOverlay, settled } = await import('./overlay');
  const leave = vi.fn();
  openOverlay({ kind: 'guard', modal: false, onClose: leave });
  for (const rfBack of [21, 20]) {
    browser.state = { rfBack };
    pop();
  }
  expect(browser.back).toHaveBeenCalledTimes(3);
  expect(browser.pushState).not.toHaveBeenCalled();
  browser.state = null;
  pop();
  await settled();
  expect(browser.state).toEqual({ rfBack: 1 });
  expect(leave).not.toHaveBeenCalled();
  browser.state = null;
  pop();
  expect(leave).toHaveBeenCalledOnce();
});

it('clears a stranded first marker when only Forward entries remain and unblocks handoffs', async () => {
  vi.useFakeTimers();
  const browser = historyAt({ rfBack: 21, route: 'camera' });
  const { openOverlay, rewinding, afterClosed, whenBackStackClear } = await import('./overlay');
  const ready = vi.fn();
  whenBackStackClear(ready);
  const closed = afterClosed();
  expect(rewinding()).toBe(true);
  await vi.runAllTimersAsync();
  expect(rewinding()).toBe(false);
  await closed;
  expect(browser.state).toEqual({ route: 'camera' });
  expect(browser.back).toHaveBeenCalledOnce();
  expect(ready).toHaveBeenCalledOnce();

  const close = vi.fn();
  openOverlay({ kind: 'sheet', modal: true, onClose: close });
  browser.state = { route: 'camera' };
  pop();
  expect(close).toHaveBeenCalledOnce();
});

it.each([1, 4])('removes only the marker at a known Back boundary (length %i)', async (length) => {
  const browser = historyAt({ rfBack: 8, route: 'editor' });
  browser.length = length;
  if (length > 1) Object.assign(window, { navigation: { canGoBack: false } });
  const { rewinding } = await import('./overlay');
  expect(browser.state).toEqual({ route: 'editor' });
  expect(browser.back).not.toHaveBeenCalled();
  expect(rewinding()).toBe(false);
});

it('reconciles a silent traversal without letting its late pop close a replacement', async () => {
  vi.useFakeTimers();
  const browser = historyAt(null);
  const { openOverlay, rewinding } = await import('./overlay');
  const close = vi.fn();
  const sheet = { kind: 'sheet', modal: true, onClose: close } as const;
  const release = openOverlay(sheet);
  release();
  browser.state = null;
  const releaseReplacement = openOverlay(sheet);
  await vi.runAllTimersAsync();
  expect(rewinding()).toBe(false);
  expect(browser.state).toEqual({ rfBack: 1 });
  window.dispatchEvent(Object.assign(new Event('popstate'), { state: null }));
  expect(close).not.toHaveBeenCalled();
  releaseReplacement();
  expect(rewinding()).toBe(true);
  browser.state = null;
  pop();
  expect(rewinding()).toBe(false);
});

it('closes top down, stopping at a veto and never dismissing the native guard', async () => {
  const { openOverlay, top, depth, closeAll, closeTop } = await import('./overlay');
  const calls: string[] = [];
  openOverlay({ kind: 'guard', modal: false, onClose: () => { calls.push('guard'); } });
  const release = openOverlay({ kind: 'sheet', modal: true, onClose: () => { calls.push('sheet'); return false; } });
  openOverlay({ kind: 'menu', modal: true, onClose: () => { calls.push('menu'); } });
  expect(depth()).toBe(2);
  await closeAll();
  expect(calls).toEqual(['menu', 'sheet']);
  expect(top()?.kind).toBe('sheet');
  release();
  release();
  expect(await closeTop()).toBe(false);
  expect(depth()).toBe(0);
  expect(top()?.kind).toBe('guard');
  pop();
  pop();
  expect(calls).toEqual(['menu', 'sheet']);
  pop();
  expect(calls).toEqual(['menu', 'sheet', 'guard']);
});

it('waits for every rewind, including React cleanup, without popping a replacement', async () => {
  const { openOverlay, afterClosed, depth } = await import('./overlay');
  const onClose = vi.fn();
  const sheet = { kind: 'sheet', modal: true, onClose } as const;
  const lower = openOverlay(sheet);
  const upper = openOverlay(sheet);
  const done = vi.fn();
  const closed = afterClosed().then(done);
  lower();
  upper();
  await Promise.resolve();
  await Promise.resolve();
  expect(history.back).toHaveBeenCalledOnce();
  pop();
  expect(history.back).toHaveBeenCalledTimes(2);
  openOverlay(sheet);
  await Promise.resolve();
  expect(done).not.toHaveBeenCalled();
  expect(history.pushState).toHaveBeenCalledTimes(2);
  pop();
  await closed;
  expect(history.pushState).toHaveBeenCalledTimes(3);
  expect(onClose).not.toHaveBeenCalled();
  pop();
  expect(onClose).toHaveBeenCalledOnce();
  expect(depth()).toBe(0);
  expect(history.back).toHaveBeenCalledTimes(2);
});

it('defers a recording handoff through a replacement modal and its final rewind', async () => {
  const { openOverlay, afterClosed } = await import('./overlay');
  const { whenBackStackClear } = await import('./back');
  const openRecording = vi.fn();
  const release = openOverlay({ kind: 'sheet', modal: true, onClose: vi.fn() });
  whenBackStackClear(openRecording);
  await afterClosed();
  release();
  const dismiss = openOverlay({ kind: 'confirm', modal: true, onClose: vi.fn() });
  pop();
  await afterClosed();
  expect(openRecording).not.toHaveBeenCalled();
  dismiss();
  expect(openRecording).not.toHaveBeenCalled();
  pop();
  await afterClosed();
  expect(openRecording).toHaveBeenCalledOnce();
});

it('skips a dismissed child on Forward without dismissing the parent', async () => {
  const { openOverlay, depth, settled } = await import('./overlay');
  const onClose = vi.fn();
  openOverlay({ kind: 'sheet', modal: true, onClose });
  openOverlay({ kind: 'confirm', modal: true, onClose: vi.fn() });
  const visit = (rfBack: number) => window.dispatchEvent(Object.assign(new Event('popstate'), { state: { rfBack } }));
  visit(1);
  visit(2);
  expect(history.back).toHaveBeenCalledOnce();
  visit(1);
  await settled();
  expect(onClose).not.toHaveBeenCalled();
  expect(depth()).toBe(1);
});

it('keeps a pending veto below a new overlay without invoking it twice', async () => {
  const { openOverlay, closeTop, top, depth } = await import('./overlay');
  let cancel!: () => void;
  const onClose = vi.fn(() => new Promise<boolean>((resolve) => { cancel = () => resolve(false); }));
  openOverlay({ kind: 'sheet', modal: true, onClose });
  const result = closeTop();
  expect(await closeTop()).toBe(false);
  openOverlay({ kind: 'confirm', modal: true, onClose: vi.fn() });
  cancel();
  expect(await result).toBe(false);
  expect(top()?.kind).toBe('confirm');
  expect(depth()).toBe(2);
  expect(onClose).toHaveBeenCalledOnce();
  pop();
  expect(top()?.kind).toBe('sheet');
});
