import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  background: vi.fn(() => Promise.resolve()),
  goHome: vi.fn(),
  pause: vi.fn(),
  flushSave: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../platform/native', () => ({ backgroundNativeApp: mocks.background }));
vi.mock('./route', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route')>()),
  goHome: mocks.goHome,
}));
vi.mock('../../state/editor/runtime', () => ({ pause: mocks.pause }));
vi.mock('../../state/editor/store', () => ({ flushSave: mocks.flushSave, toast: mocks.toast }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { pushState: vi.fn(), back: vi.fn() });
  vi.stubGlobal('location', { hash: '#/' });
});

afterEach(() => vi.unstubAllGlobals());

it('closes the topmost registered surface before navigating', async () => {
  const { pushBack } = await import('./back');
  const { androidBack } = await import('./androidBack');
  const lower = vi.fn();
  const upper = vi.fn();
  pushBack(lower);
  pushBack(upper);
  androidBack();
  androidBack();
  expect(history.back).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('popstate'));
  expect(upper).toHaveBeenCalledOnce();
  expect(lower).not.toHaveBeenCalled();
  expect(mocks.background).not.toHaveBeenCalled();
});

it('does not navigate while a programmatic rewind is pending', async () => {
  const { pushBack } = await import('./back');
  const { androidBack } = await import('./androidBack');
  const release = pushBack(vi.fn());
  release();
  androidBack();
  expect(history.back).toHaveBeenCalledOnce();
  expect(mocks.background).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('popstate'));
});

it('dispatches Back to a non-surface editor guard without treating it as Escape depth', async () => {
  const { pushBack, backDepth } = await import('./back');
  const { androidBack } = await import('./androidBack');
  const undo = vi.fn();
  location.hash = '#/p/project';
  pushBack(undo, false);
  expect(backDepth()).toBe(0);
  androidBack();
  expect(history.back).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('popstate'));
  expect(undo).toHaveBeenCalledOnce();
  expect(mocks.goHome).not.toHaveBeenCalled();
});

it('saves and pauses before returning from the editor', async () => {
  const { androidBack } = await import('./androidBack');
  location.hash = '#/p/project';
  androidBack();
  expect(mocks.pause).toHaveBeenCalledOnce();
  expect(mocks.flushSave).toHaveBeenCalledOnce();
  expect(mocks.goHome).toHaveBeenCalledOnce();
});

it('returns from a screen, backgrounds Home, and does not interrupt a starting camera', async () => {
  const { androidBack } = await import('./androidBack');
  location.hash = '#/studio';
  androidBack();
  expect(mocks.goHome).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('hashchange'));
  location.hash = '#/';
  androidBack();
  expect(mocks.background).toHaveBeenCalledOnce();
  location.hash = '#/camera';
  androidBack();
  expect(mocks.goHome).toHaveBeenCalledOnce();
  expect(mocks.background).toHaveBeenCalledOnce();
});
