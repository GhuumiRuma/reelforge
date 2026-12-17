import { afterEach, expect, it, vi } from 'vitest';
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

it('reuses the output canvas but resets source-dependent results for each decoded frame', async () => {
  const clip = vi.fn();
  class Canvas {
    width = 0;
    height = 0;
    getContext() {
      return {
        canvas: this, clearRect: vi.fn(), drawImage: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(),
        lineTo: vi.fn(), closePath: vi.fn(), clip, fill: vi.fn(), fillRect: vi.fn(), stroke: vi.fn(),
        save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(),
        createRadialGradient: () => ({ addColorStop: vi.fn() }),
      };
    }
  }
  const createElement = vi.fn(() => new Canvas());
  vi.stubGlobal('document', { createElement });
  vi.stubGlobal('HTMLVideoElement', class {});
  vi.stubGlobal('HTMLImageElement', class {});
  vi.stubGlobal('ImageData', class {});
  detect.mockReturnValue({ faceLandmarks: [Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }))] });
  await prepareMakeup();
  const frames = new MakeupFrames();
  const first = new Canvas();
  first.width = 1920;
  first.height = 1080;
  const second = new Canvas();
  second.width = 1280;
  second.height = 720;

  const a = frames.apply('clip', { source: first as unknown as TexImageSource, version: 1 }, DEFAULT_MAKEUP, 0);
  const firstClips = clip.mock.calls.length;
  expect(firstClips).toBeGreaterThan(0);
  const cached = frames.apply('clip', { source: first as unknown as TexImageSource, version: 1 }, DEFAULT_MAKEUP, 0);
  expect(clip).toHaveBeenCalledTimes(firstClips);
  const b = frames.apply('clip', { source: second as unknown as TexImageSource, version: 1 }, DEFAULT_MAKEUP, 0.01);
  expect(cached.source).toBe(a.source);
  expect(b.source).toBe(a.source);
  expect(b.version).not.toBe(a.version);
  expect(b.source).toMatchObject({ width: 1280, height: 720 });
  expect(detect).toHaveBeenCalledTimes(2);
  expect(createElement).toHaveBeenCalledTimes(2);
  expect(clip.mock.calls.length).toBeGreaterThan(firstClips);
});

it('draws lower-lash strokes as open paths along the lower eyelids', async () => {
  const closePath = vi.fn();
  const moveTo = vi.fn();
  const context = {
    clearRect: vi.fn(), drawImage: vi.fn(), beginPath: vi.fn(), moveTo, lineTo: vi.fn(),
    closePath, clip: vi.fn(), fill: vi.fn(), fillRect: vi.fn(), stroke: vi.fn(),
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(),
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
  };
  class Canvas {
    width = 1000;
    height = 1000;
    getContext() {
      return { ...context, canvas: this };
    }
  }
  vi.stubGlobal('document', { createElement: vi.fn(() => new Canvas()) });
  vi.stubGlobal('HTMLVideoElement', class {});
  vi.stubGlobal('HTMLImageElement', class {});
  vi.stubGlobal('ImageData', class {});
  detect.mockReturnValue({
    faceLandmarks: [Array.from({ length: 468 }, (_, index) => ({ x: index / 1000, y: index / 1000 }))],
  });
  await prepareMakeup();
  const makeup = {
    ...DEFAULT_MAKEUP,
    ...Object.fromEntries(Object.keys(DEFAULT_MAKEUP).map((key) => [key, { ...DEFAULT_MAKEUP[key as keyof typeof DEFAULT_MAKEUP], amount: 0 }])),
    lowerLashes: { color: '#121010', amount: 1 },
  };
  const frames = new MakeupFrames();

  frames.apply('clip', { source: new Canvas() as unknown as TexImageSource, version: 1 }, makeup);

  expect(closePath).not.toHaveBeenCalled();
  expect(moveTo).toHaveBeenNthCalledWith(1, 133, 133);
  expect(moveTo).toHaveBeenNthCalledWith(2, 362, 362);
});
