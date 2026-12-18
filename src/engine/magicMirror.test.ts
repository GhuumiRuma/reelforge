import { afterEach, expect, it, vi } from 'vitest';
import { readFaceLook } from '../lib/faceLook';
import { DEFAULT_MAKEUP } from '../lib/magicMirror';
import { MakeupFrames, prepareMakeup } from './magicMirror';

const detect = vi.hoisted(() => vi.fn());
vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { isSimdSupported: async () => true },
  FaceLandmarker: { createFromOptions: async () => ({ detect }) },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function setup() {
  const context = {
    clearRect: vi.fn(), drawImage: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(), closePath: vi.fn(), clip: vi.fn(), fill: vi.fn(), fillRect: vi.fn(), stroke: vi.fn(),
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(),
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
  };
  class Canvas {
    width = 1000;
    height = 1000;
    getContext() {
      return { ...context, canvas: this };
    }
  }
  class Video {
    videoWidth = 720;
    videoHeight = 1280;
    currentTime = 0;
  }
  const createElement = vi.fn((tag: string) => tag === 'video' ? new Video() : new Canvas());
  vi.stubGlobal('document', { createElement });
  vi.stubGlobal('HTMLVideoElement', Video);
  vi.stubGlobal('HTMLImageElement', class {});
  vi.stubGlobal('ImageData', class {});
  const points = Array.from({ length: 468 }, (_, index) => ({ x: index / 1000, y: index / 1000 }));
  detect.mockReturnValue({ faceLandmarks: [points] });
  await prepareMakeup();
  return { ...context, createElement, points, frames: new MakeupFrames() };
}

it('reuses the output canvas but resets source-dependent results for each decoded frame', async () => {
  const { frames, clip, createElement } = await setup();
  const first = document.createElement('canvas');
  first.width = 1920;
  first.height = 1080;
  const second = document.createElement('canvas');
  second.width = 1280;
  second.height = 720;
  createElement.mockClear();

  const a = frames.apply('clip', { source: first, version: 1 }, DEFAULT_MAKEUP);
  const firstClips = clip.mock.calls.length;
  expect(firstClips).toBeGreaterThan(0);
  const cached = frames.apply('clip', { source: first, version: 1 }, DEFAULT_MAKEUP);
  expect(clip).toHaveBeenCalledTimes(firstClips);
  const b = frames.apply('clip', { source: second, version: 1 }, DEFAULT_MAKEUP);
  expect(cached.source).toBe(a.source);
  expect(b.source).toBe(a.source);
  expect(b.version).not.toBe(a.version);
  expect(b.source).toMatchObject({ width: 1280, height: 720 });
  expect(detect).toHaveBeenCalledTimes(2);
  expect(createElement).toHaveBeenCalledTimes(2);
  expect(clip.mock.calls.length).toBeGreaterThan(firstClips);
});

it('tracks the captured pixels once per camera frame and drops paint immediately on losing the face', async () => {
  const { frames, drawImage, moveTo, points } = await setup();
  const source = document.createElement('video');
  const look = readFaceLook({ makeup: { eyeliner: { on: true, wing: 0 } } });
  const first = frames.apply('camera', { source, version: 1 }, look);
  expect(drawImage.mock.calls[0][0]).toBe(source);
  expect(drawImage.mock.calls[1][0]).toBe(first.source);
  expect(moveTo).toHaveBeenCalledWith(expect.closeTo(23.76), expect.closeTo(42.24));

  source.currentTime += 1 / 30;
  detect.mockReturnValueOnce({ faceLandmarks: [points.map(({ x, y }) => ({ x: x + 0.2, y }))] });
  moveTo.mockClear();
  const next = frames.apply('camera', { source, version: 2 }, look);
  expect(next.version).not.toBe(first.version);
  expect(moveTo).toHaveBeenCalledWith(expect.closeTo(167.76), expect.closeTo(42.24));

  source.currentTime += 1 / 30;
  detect.mockReturnValueOnce({ faceLandmarks: [] });
  moveTo.mockClear();
  const lost = { source, version: 3 };
  expect(frames.apply('camera', lost, look)).toEqual(lost);
  expect(moveTo).not.toHaveBeenCalled();
  expect(frames.apply('camera', { source, version: 4 }, look).source).toBe(first.source);
  const off = { source, version: 5 };
  expect(frames.apply('camera', off, undefined)).toBe(off);
  expect(detect).toHaveBeenCalledTimes(4);
});

it('draws lower-lash strokes as open paths along the lower eyelids', async () => {
  const { frames, closePath, moveTo } = await setup();
  const makeup = readFaceLook({ makeup: { lowerLashes: { on: true, length: 0 } } });
  frames.apply('clip', { source: document.createElement('canvas'), version: 1 }, makeup);

  expect(closePath).not.toHaveBeenCalled();
  expect(moveTo).toHaveBeenNthCalledWith(1, 133, 133);
  expect(moveTo).toHaveBeenNthCalledWith(2, 362, 362);
});

it('does not draw a second eye in profile or layer lower lashes on a closed lid', async () => {
  const { frames, points, moveTo } = await setup();
  const makeup = readFaceLook({ makeup: { lowerLashes: { on: true, length: 0 } } });
  const source = document.createElement('canvas');
  points[263] = { x: 0.312, y: 0.312 };
  frames.apply('clip', { source, version: 1 }, makeup);
  expect(moveTo).toHaveBeenCalledExactlyOnceWith(133, 133);

  points[159] = points[145];
  moveTo.mockClear();
  frames.apply('clip', { source, version: 2 }, makeup);
  expect(moveTo).not.toHaveBeenCalled();
});
