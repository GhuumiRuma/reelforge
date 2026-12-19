import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const pop = () => window.dispatchEvent(new Event('popstate'));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { pushState: vi.fn(), back: vi.fn() });
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frame(0));
});

afterEach(() => vi.unstubAllGlobals());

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

it('drains orphaned markers on reload and Forward, stopping at the route', async () => {
  const browser = { state: { rfBack: 7 } as { rfBack: number } | null, length: 4, back: vi.fn() };
  vi.stubGlobal('history', browser);
  Object.assign(window, { history: browser });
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
