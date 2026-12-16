import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ScreenRecorder } from './ScreenRecorder';
import { openStudioSource } from '../lib/route';
import { toast } from '../state/store';

const harness = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[] }));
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
vi.mock('../lib/route', () => ({ openStudioSource: vi.fn() }));
vi.mock('../state/store', () => ({ toast: vi.fn() }));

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

beforeEach(() => {
  harness.slots = [];
  harness.effects = [];
  vi.clearAllMocks();
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => vi.unstubAllGlobals());

it('records the selected screen, stops its tracks and opens the result in studio', async () => {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  const capture = { getTracks: () => [track], getVideoTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: vi.fn(async () => capture) } });
  vi.stubGlobal('MediaRecorder', MockRecorder);
  render();
  window.dispatchEvent(new Event('reelforgeRecordScreen'));
  await vi.waitFor(() => expect(render()).not.toBeNull());
  track.dispatchEvent(new Event('ended'));
  expect(track.stop).toHaveBeenCalledOnce();
  expect(openStudioSource).toHaveBeenCalledOnce();
  const file = vi.mocked(openStudioSource).mock.calls[0][0];
  expect(file.name).toBe('Screen recording.webm');
  expect(file.type).toBe('video/webm');
  expect(render()).toBeNull();
});

it('explains when screen capture is unavailable', () => {
  vi.stubGlobal('navigator', {});
  render();
  window.dispatchEvent(new Event('reelforgeRecordScreen'));
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('not available'), 'error');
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
