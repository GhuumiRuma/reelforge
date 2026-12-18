import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openStudioSource } from '../lib/navigation/route';
import { toast } from '../state/editor/store';

let ScreenRecorder: typeof import('./ScreenRecorder').ScreenRecorder;

const harness = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[], native: false }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => {
    const index = harness.cursor++;
    return harness.slots[index] ??= { current: initial };
  },
  useState: (initial: unknown) => {
    const index = harness.cursor++;
    if (!(index in harness.slots)) harness.slots[index] = initial;
    return [harness.slots[index], (value: unknown) => { harness.slots[index] = value; }];
  },
  useEffect: (effect: () => void) => {
    const index = harness.cursor++;
    if (!(index in harness.slots)) {
      harness.slots[index] = true;
      harness.effects.push(effect);
    }
  },
}));
vi.mock('../lib/navigation/route', () => ({ openStudioSource: vi.fn() }));
vi.mock('../state/editor/store', () => ({ toast: vi.fn() }));
vi.mock('../lib/platform/native', () => ({ isNative: () => harness.native }));

class MockRecorder {
  state = 'inactive';
  mimeType = 'video/webm';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['video'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

function render() {
  harness.cursor = 0;
  const result = ScreenRecorder();
  harness.effects.splice(0).forEach((effect) => effect());
  return result;
}

beforeEach(async () => {
  vi.resetModules();
  harness.slots = [];
  harness.effects = [];
  harness.native = false;
  vi.clearAllMocks();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('history', { pushState: vi.fn(), back: vi.fn() });
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frame(0));
  ({ ScreenRecorder } = await import('./ScreenRecorder'));
});
afterEach(() => vi.unstubAllGlobals());

async function startRecording() {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  const capture = { getTracks: () => [track], getVideoTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: vi.fn(async () => capture) } });
  vi.stubGlobal('MediaRecorder', MockRecorder);
  render();
  window.dispatchEvent(new Event('reelforgeRecordScreen'));
  await vi.waitFor(() => expect(render()).not.toBeNull());
  return track;
}

it('records the selected screen, stops its tracks and opens the result in studio', async () => {
  const track = await startRecording();
  track.dispatchEvent(new Event('ended'));
  expect(track.stop).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(openStudioSource).toHaveBeenCalledOnce());
  const [file, from] = vi.mocked(openStudioSource).mock.calls[0];
  expect(from).toBe('screen');
  expect(file.name).toBe('Screen recording.webm');
  expect(file.type).toBe('video/webm');
  expect(render()).toBeNull();
});

it('stops capture immediately but keeps the export mounted until the sheet has closed and rewound', async () => {
  const { pushBack, afterClosing } = await import('../lib/navigation/back');
  const track = await startRecording();
  const dismiss = vi.fn();
  const close = pushBack(dismiss);
  track.dispatchEvent(new Event('ended'));
  expect(track.stop).toHaveBeenCalledOnce();
  expect(render()).toBeNull();
  await afterClosing();
  expect(dismiss).not.toHaveBeenCalled();
  expect(openStudioSource).not.toHaveBeenCalled();
  close();
  expect(history.back).toHaveBeenCalledOnce();
  expect(openStudioSource).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('popstate'));
  await vi.waitFor(() => expect(openStudioSource).toHaveBeenCalledOnce());
});

it('explains when screen capture is unavailable', () => {
  vi.stubGlobal('navigator', {});
  render();
  window.dispatchEvent(new Event('reelforgeRecordScreen'));
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('not available'), 'error');
  expect(openStudioSource).not.toHaveBeenCalled();
});

it('does not offer unavailable screen capture in the native app', () => {
  harness.native = true;
  const getDisplayMedia = vi.fn(async () => ({}));
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } });
  vi.stubGlobal('MediaRecorder', MockRecorder);
  render();
  window.dispatchEvent(new Event('reelforgeRecordScreen'));
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('Use your device screen recorder and import the file'), 'error');
  expect(getDisplayMedia).not.toHaveBeenCalled();
  expect(openStudioSource).not.toHaveBeenCalled();
});

it('does not open a file when the user declines screen sharing', async () => {
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')) } });
  vi.stubGlobal('MediaRecorder', MockRecorder);
  render();
  window.dispatchEvent(new Event('reelforgeRecordScreen'));
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('cancelled or not allowed'), 'error'));
  expect(openStudioSource).not.toHaveBeenCalled();
});
