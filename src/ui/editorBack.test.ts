import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const effects = vi.hoisted(() => [] as (() => void)[]);
const editor = vi.hoisted(() => ({
  past: [] as string[],
  gestureBase: null as string | null,
  endGesture: vi.fn(),
  undo: vi.fn(),
}));

vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: (mount: () => (() => void) | undefined) => {
    const cleanup = mount();
    if (cleanup) effects.push(cleanup);
  },
}));
vi.mock('../state/store', () => ({ useEditor: { getState: () => editor } }));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { pushState: vi.fn(), back: vi.fn() });
  editor.past = [];
  editor.gestureBase = null;
  editor.undo.mockReset().mockImplementation(() => editor.past.pop());
  editor.endGesture.mockReset().mockImplementation(() => {
    editor.gestureBase = null;
    editor.past.push('gesture');
  });
});

afterEach(() => {
  effects.length = 0;
  vi.unstubAllGlobals();
});

const back = () => window.dispatchEvent(new Event('popstate'));

it('closes a sheet first, undoes each edit, then leaves when history is empty', async () => {
  const { useEditorBack } = await import('./editorBack');
  const { pushBack, backDepth } = await import('../lib/back');
  const leave = vi.fn();
  const closeSheet = vi.fn();
  editor.past = ['first', 'second'];
  useEditorBack(true, leave);
  expect(backDepth()).toBe(0);
  pushBack(closeSheet);
  expect(backDepth()).toBe(1);

  back();
  expect(closeSheet).toHaveBeenCalledOnce();
  expect(backDepth()).toBe(0);
  expect(editor.undo).not.toHaveBeenCalled();
  back();
  back();
  expect(editor.undo).toHaveBeenCalledTimes(2);
  expect(leave).not.toHaveBeenCalled();
  back();
  expect(leave).toHaveBeenCalledOnce();
});

it('stops active pointer handlers before committing and undoing, and releases them on unmount', async () => {
  const { useEditorBack } = await import('./editorBack');
  const { registerEditorPointerCancel } = await import('./editorPointers');
  const cancel = vi.fn();
  const unregister = registerEditorPointerCancel(cancel);
  editor.gestureBase = 'before';
  editor.endGesture.mockImplementation(() => {
    expect(cancel).toHaveBeenCalledOnce();
    editor.gestureBase = null;
    editor.past.push('gesture');
  });
  useEditorBack(true, vi.fn());
  back();
  expect(editor.undo).toHaveBeenCalledOnce();
  unregister();
  back();
  expect(cancel).toHaveBeenCalledOnce();
});

it('commits and undoes an active gesture', async () => {
  const { useEditorBack } = await import('./editorBack');
  editor.gestureBase = 'before';
  useEditorBack(true, vi.fn());
  back();
  expect(editor.endGesture).toHaveBeenCalledOnce();
  expect(editor.undo).toHaveBeenCalledOnce();
  expect(editor.past).toEqual([]);
});

it('does not register an inactive editor', async () => {
  const { useEditorBack } = await import('./editorBack');
  const leave = vi.fn();
  useEditorBack(false, leave);
  back();
  expect(history.pushState).not.toHaveBeenCalled();
  expect(leave).not.toHaveBeenCalled();
});
