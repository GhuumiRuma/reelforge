import { beforeEach, afterEach, expect, it, vi } from 'vitest';

const effects = vi.hoisted(() => [] as (() => void)[]);
vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: (mount: () => () => void) => effects.push(mount()),
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { pushState: vi.fn(), back: vi.fn() });
});

afterEach(() => {
  effects.length = 0;
  vi.unstubAllGlobals();
});

const back = () => window.dispatchEvent(new Event('popstate'));

it('targets the recorder again after Back cancels its discard dialog', async () => {
  const { useBack, backDepth, pushBack } = await import('./back');
  const requestClose = vi.fn(() => new Promise<boolean>(resolve => {
    pushBack(() => resolve(false));
  }));
  useBack(true, requestClose);
  back(); // Recorder opens the dialog.
  back(); // Dialog cancels; recorder should re-arm.
  await Promise.resolve();
  expect(backDepth()).toBe(1);
  back();
  expect(requestClose).toHaveBeenCalledTimes(2);
});

it('does not re-arm an unmounted sheet after a pending close is canceled', async () => {
  const { useBack, backDepth } = await import('./back');
  let cancel!: () => void;
  useBack(true, () => new Promise<boolean>(resolve => { cancel = () => resolve(false); }));
  back();
  effects.pop()!();
  cancel();
  await Promise.resolve();
  expect(backDepth()).toBe(0);
});

it('waits through a refused Back and cancels an abandoned handoff', async () => {
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frame(0));
  const { useBack, afterClosing, whenBackStackClear } = await import('./back');
  const ready = vi.fn();
  const abandoned = vi.fn();
  const close = vi.fn().mockReturnValueOnce(false);
  useBack(true, close);
  whenBackStackClear(ready);
  const cancel = whenBackStackClear(abandoned);
  await afterClosing();
  back();
  await afterClosing();
  expect(ready).not.toHaveBeenCalled();
  cancel();
  back();
  await afterClosing();
  expect(ready).toHaveBeenCalledOnce();
  expect(abandoned).not.toHaveBeenCalled();
});
