import { afterEach, expect, it, vi } from 'vitest';
import type { Project } from '../../../types';

interface TimelineTestState {
  project: Project;
  selectedId: string;
  zoom: number;
  past: Project[];
  future: Project[];
  gestureBase: Project | null;
  beginGesture(): void;
  endGesture(): void;
  undo(): void;
  apply(fn: (project: Project) => void): void;
}

const harness = vi.hoisted(() => ({
  refs: [] as unknown[],
  effects: [] as (() => void)[],
  state: null as TimelineTestState | null,
  time: { time: 1 },
  frames: new Map<number, FrameRequestCallback>(),
  nextFrame: 0,
}));

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (initial: unknown) => ({ current: initial === null ? harness.refs.shift() : initial }),
  useEffect: (effect: () => () => void) => harness.effects.push(effect()),
}));
vi.mock('../../../state/editor/store', () => ({
  useEditor: { getState: () => harness.state!, subscribe: () => () => {} },
  useTime: { getState: () => harness.time, subscribe: () => () => {} },
}));
vi.mock('../../../state/appearance/theme', () => ({ useTheme: { subscribe: () => () => {} } }));
vi.mock('../../../state/editor/runtime', () => ({
  duration: () => 10,
  getEngine: () => null,
  now: () => harness.time.time,
  pause: () => {},
  seek: (time: number) => { harness.time.time = time; },
}));
vi.mock('../../../lib/media', () => ({
  ensurePeaks: () => {}, ensureThumbs: () => {}, getAsset: () => undefined,
  getPeaksSync: () => undefined, getThumbStrip: () => undefined, mediaEvents: new EventTarget(),
}));
vi.mock('../../../lib/platform/haptics', () => ({ haptic: () => {} }));
vi.mock('../actions', () => ({ addText: () => {}, importAndInsert: () => {} }));

afterEach(() => {
  for (const cleanup of harness.effects.splice(0)) cleanup();
  harness.frames.clear();
  vi.unstubAllGlobals();
});

it('stops a held trim and edge autoscroll before Back commits it and leaves', async () => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { devicePixelRatio: 1 }));
  vi.stubGlobal('history', { pushState: vi.fn(), back: vi.fn() });
  const { newProject, colorItem } = await import('../../../lib/editor/defaults');
  const { Timeline } = await import('./Timeline');
  const { useEditorBack } = await import('../editorBack');
  const clip = colorItem('#000000', 0, 3);
  const project = newProject('test');
  project.main = [clip];
  const before = structuredClone(project);
  let base: typeof project | null = null;
  const state: TimelineTestState = harness.state = {
    project, selectedId: clip.id, zoom: 100, past: [] as typeof project[],
    future: [] as typeof project[], gestureBase: null as typeof project | null,
    beginGesture: () => { base = structuredClone(state.project); state.gestureBase = base; },
    endGesture: () => { if (base) state.past.push(base); base = null; state.gestureBase = null; },
    undo: () => { state.future.unshift(state.project); state.project = state.past.pop()!; },
    apply: (fn: (p: typeof project) => void) => { fn(state.project); state.future = []; },
  };
  const canvas = {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    getContext: () => null,
    setPointerCapture: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  harness.refs = [{ getBoundingClientRect: () => ({ width: 400, height: 200 }) }, canvas];
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = ++harness.nextFrame;
    harness.frames.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => harness.frames.delete(id));
  harness.time.time = 1;
  const element = Timeline();
  const leave = vi.fn();
  useEditorBack(true, leave);
  const canvasElement = element.props.children[0];
  const pointer = (x: number) => ({ button: 0, pointerId: 1, clientX: x, clientY: 40, currentTarget: canvas });

  canvasElement.props.onPointerDown(pointer(100)); // selected clip's start handle
  canvasElement.props.onPointerMove(pointer(20)); // hold at edge
  expect(base).not.toBeNull();
  expect(state.project.main[0].duration).not.toBe(before.main[0].duration);
  window.dispatchEvent(new Event('popstate'));
  expect(leave).toHaveBeenCalledOnce();
  // Back commits the held trim instead of undoing it, and stops the edge autoscroll.
  const trimmed = structuredClone(state.project);
  expect(trimmed.main[0].duration).not.toBe(before.main[0].duration);
  expect(state.past).toHaveLength(1);
  expect(state.future).toHaveLength(0);

  for (const callback of [...harness.frames.values()]) callback(performance.now() + 32);
  canvasElement.props.onPointerMove(pointer(5));
  canvasElement.props.onPointerUp({ ...pointer(5), type: 'pointerup' });
  expect(state.project).toEqual(trimmed);
  expect(state.past).toHaveLength(1);
});
