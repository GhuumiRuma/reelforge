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
vi.mock('../../state/editor/store', () => ({ useEditor: { getState: () => editor } }));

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

it('closes a sheet first, then leaves without undoing any edit', async () => {
  const { useEditorBack } = await import('./editorBack');
  const { pushBack, backDepth } = await import('../../lib/navigation/back');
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
  expect(leave).not.toHaveBeenCalled();
  back();
  expect(leave).toHaveBeenCalledOnce();
  expect(editor.undo).not.toHaveBeenCalled();
  expect(editor.past).toEqual(['first', 'second']);
});

it('stops active pointer handlers before committing a gesture and leaving', async () => {
  const { useEditorBack } = await import('./editorBack');
  const { registerEditorPointerCancel } = await import('./editorPointers');
  const cancel = vi.fn();
  registerEditorPointerCancel(cancel);
  const leave = vi.fn();
  editor.gestureBase = 'before';
  editor.endGesture.mockImplementation(() => {
    expect(cancel).toHaveBeenCalledOnce();
    editor.gestureBase = null;
    editor.past.push('gesture');
  });
  useEditorBack(true, leave);
  back();
  expect(editor.endGesture).toHaveBeenCalledOnce();
  expect(editor.undo).not.toHaveBeenCalled();
  expect(editor.past).toEqual(['gesture']);
  expect(leave).toHaveBeenCalledOnce();
});

it('does not register an inactive editor', async () => {
  const { useEditorBack } = await import('./editorBack');
  const leave = vi.fn();
  useEditorBack(false, leave);
  back();
  expect(history.pushState).not.toHaveBeenCalled();
  expect(leave).not.toHaveBeenCalled();
});
