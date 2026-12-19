import { afterEach, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  effects: [] as (() => void | (() => void))[],
  cleanups: [] as (() => void)[],
  stateValues: ['ready', false, false] as unknown[],
  selectedId: 'clip' as string | null,
  undo: vi.fn(),
  select: vi.fn((id: string | null) => { harness.selectedId = id; }),
}));

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: () => [harness.stateValues.shift(), vi.fn()],
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => void | (() => void)) => harness.effects.push(effect),
}));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return { ...actual, Capacitor: { ...actual.Capacitor, getPlatform: () => 'android' } };
});
vi.mock('../../state/editor/store', () => ({
  useEditor: {
    getState: () => ({
      selectedId: harness.selectedId, select: harness.select, undo: harness.undo,
      past: ['edit'], gestureBase: null,
    }),
  },
}));
vi.mock('../../lib/navigation/route', () => ({ useRoute: () => ({ name: 'editor', id: 'project' }), goHome: vi.fn() }));
vi.mock('../camera/Camera', () => ({ Camera: () => null }));
vi.mock('../cloud/explorer/CloudExplorer', () => ({ CloudExplorer: () => null }));
vi.mock('../home/Home', () => ({ Home: () => null }));
vi.mock('../Studio', () => ({ Studio: () => null }));
vi.mock('./Preview', () => ({ Preview: () => null }));
vi.mock('./timeline/Timeline', () => ({ Timeline: () => null }));
vi.mock('./Toolbar', () => ({ Toolbar: () => null }));
vi.mock('./SheetHost', () => ({ SheetHost: () => null }));
vi.mock('../shared/dialog', () => ({ DialogHost: () => null, promptDialog: vi.fn() }));

afterEach(() => {
  for (const cleanup of harness.cleanups.splice(0)) cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('clears selection on Escape with the Android guard, but closes a surface first', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('Element', class {});
  vi.stubGlobal('HTMLElement', class {});
  const historyBack = vi.fn();
  vi.stubGlobal('history', { pushState: vi.fn(), back: historyBack });
  const { Editor } = await import('./Editor');
  const { App } = await import('../../App');
  const { pushBack } = await import('../../lib/navigation/back');
  const { openOverlay } = await import('../../lib/navigation/overlay');

  Editor({ id: 'project' });
  harness.effects.shift(); // Skip project loading; exercise the mounted editor's handlers.
  for (const effect of harness.effects.splice(0)) {
    const cleanup = effect();
    if (cleanup) harness.cleanups.push(cleanup);
  }
  App();
  for (const effect of harness.effects.splice(0)) {
    const cleanup = effect();
    if (cleanup) harness.cleanups.push(cleanup);
  }

  const escape = () => {
    const event = new Event('keydown', { cancelable: true });
    Object.defineProperty(event, 'key', { value: 'Escape' });
    window.dispatchEvent(event);
    return event;
  };
  const closeSurface = vi.fn();
  pushBack(closeSurface);
  const cancel = vi.fn();
  openOverlay({ kind: 'confirm', modal: true, onClose: cancel });
  window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'z', ctrlKey: true }));
  expect(harness.undo).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('popstate'));
  expect(cancel).toHaveBeenCalledOnce();
  expect(closeSurface).not.toHaveBeenCalled();

  expect(escape().defaultPrevented).toBe(true);
  expect(closeSurface).toHaveBeenCalledOnce();
  expect(historyBack).toHaveBeenCalledOnce();
  expect(harness.select).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('popstate'));
  expect(closeSurface).toHaveBeenCalledOnce();

  expect(escape().defaultPrevented).toBe(true);
  expect(harness.select).toHaveBeenCalledExactlyOnceWith(null);
  expect(historyBack).toHaveBeenCalledOnce();
  expect(harness.undo).not.toHaveBeenCalled();
});
