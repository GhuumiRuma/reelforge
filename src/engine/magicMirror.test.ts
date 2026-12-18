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

// A front-on face 400 px wide on a 1000 px frame, as MediaPipe's 0 to 1 landmarks.
function landmarks(shift = 0) {
  const points = Array.from({ length: 478 }, () => ({ x: (500 + shift) / 1000, y: 0.5, z: 0 }));
  const set = (index: number, x: number, y: number) => { points[index] = { x: (x + shift) / 1000, y: y / 1000, z: 0 }; };
  set(234, 300, 450);
  set(454, 700, 450);
  set(10, 500, 200);
  set(152, 500, 750);
  const eyes = [
    [[33, 246, 161, 160, 159, 158, 157, 173, 133], [33, 7, 163, 144, 145, 153, 154, 155, 133], [130, 247, 30, 29, 27, 28, 56, 190, 243], 370, 460],
    [[263, 466, 388, 387, 386, 385, 384, 398, 362], [263, 249, 390, 373, 374, 380, 381, 382, 362], [359, 467, 260, 259, 257, 258, 286, 414, 463], 630, 540],
  ] as const;
  for (const [upper, lower, fold, outer, inner] of eyes) {
    const along = (i: number) => outer + (inner - outer) * i / 8;
    lower.forEach((index, i) => set(index, along(i), 400 + 8 * Math.sin(Math.PI * i / 8)));
    fold.forEach((index, i) => set(index, along(i), 398 - 30 * Math.sin(Math.PI * i / 8)));
    upper.forEach((index, i) => set(index, along(i), 400 - 16 * Math.sin(Math.PI * i / 8)));
  }
  return points;
}

async function setup() {
  const context = {
    clearRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), putImageData: vi.fn(),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
  };
  class Canvas {
    width = 1000;
    height = 1000;
    getContext() {
      return { ...context, canvas: this };
    }
  }
  class Video {
    videoWidth = 1000;
    videoHeight = 1000;
    currentTime = 0;
  }
  const createElement = vi.fn((tag: string) => tag === 'video' ? new Video() : new Canvas());
  vi.stubGlobal('document', { createElement });
  vi.stubGlobal('HTMLVideoElement', Video);
  vi.stubGlobal('HTMLImageElement', class {});
  vi.stubGlobal('ImageData', class {});
  detect.mockReturnValue({ faceLandmarks: [landmarks()] });
  await prepareMakeup();
  return { ...context, frames: new MakeupFrames() };
}

// Where each face mask was laid over a picture: the x translation of every rotated (non-identity) transform.
const placed = (setTransform: ReturnType<typeof vi.fn>) => setTransform.mock.calls
  .filter((call) => call[1] === 0 && call[2] === -0 && call[0] === 1 && call[4] > 100).map((call) => Math.round(call[4]));

it('reuses the output canvas but repaints for each decoded frame', async () => {
  const { frames, putImageData } = await setup();
  const first = document.createElement('canvas');
  const second = document.createElement('canvas');
  second.width = 1280;
  second.height = 720;

  const a = frames.apply('clip', { source: first, version: 1 }, DEFAULT_MAKEUP);
  const painted = putImageData.mock.calls.length;
  expect(painted).toBeGreaterThan(0);
  const cached = frames.apply('clip', { source: first, version: 1 }, DEFAULT_MAKEUP);
  expect(putImageData).toHaveBeenCalledTimes(painted);
  const b = frames.apply('clip', { source: second, version: 1 }, DEFAULT_MAKEUP);
  expect(cached.source).toBe(a.source);
  expect(b.source).toBe(a.source);
  expect(b.version).not.toBe(a.version);
  expect(b.source).toMatchObject({ width: 1280, height: 720 });
  expect(detect).toHaveBeenCalledTimes(2);
  expect(putImageData.mock.calls.length).toBeGreaterThan(painted);
});

it('glints a shimmering shadow as points of light at the picture resolution that stay fixed to the lid', async () => {
  const { frames, drawImage, putImageData } = await setup();
  const source = document.createElement('canvas');
  // Each glint sheet is put into its own canvas and drawn once at the frame position it covers.
  const glints = () => drawImage.mock.calls.filter((call) => call.length === 3 && call[1] > 0).map(([sheet, left, top]) => {
    const image = putImageData.mock.calls.map((put) => put[0]).reverse()
      .find((data) => data.width === sheet.width && data.height === sheet.height);
    const lit: [number, number][] = [];
    for (let p = 0; p < image.width * image.height; p++) {
      if (image.data[p * 4 + 3]) lit.push([left + p % image.width, top + Math.floor(p / image.width)]);
    }
    return { left, top, lit, data: image.data };
  });
  const look = (shimmer: number) => readFaceLook({ makeup: { eyeshadow: { on: true, opacity: 0.6, shimmer } } });

  frames.apply('clip', { source, version: 1 }, look(1));
  const [here] = glints();
  expect(here.lit.length).toBeGreaterThan(20);
  // Pinpoints scattered over the lids, between each fold and lash line, not a tinted patch.
  expect(here.lit.length).toBeLessThan(0.25 * here.data.length / 4);
  for (const [x, y] of here.lit) {
    expect(x > 362 && x < 468 || x > 532 && x < 638).toBe(true);
    expect(y).toBeGreaterThan(362);
    expect(y).toBeLessThan(404);
  }

  drawImage.mockClear();
  putImageData.mockClear();
  detect.mockReturnValueOnce({ faceLandmarks: [landmarks(200)] });
  frames.apply('clip', { source, version: 2 }, look(1));
  const [moved] = glints();
  expect([moved.left - here.left, moved.top - here.top]).toEqual([200, 0]);
  expect(moved.data).toEqual(here.data);

  drawImage.mockClear();
  frames.apply('clip', { source, version: 3 }, look(0));
  expect(glints()).toEqual([]);
});

it('tracks the captured pixels once per camera frame and drops paint immediately on losing the face', async () => {
  const { frames, drawImage, setTransform } = await setup();
  const source = document.createElement('video');
  const look = readFaceLook({ makeup: { eyeliner: { on: true } } });
  const first = frames.apply('camera', { source, version: 1 }, look);
  expect(drawImage.mock.calls[0][0]).toBe(source);
  expect(drawImage.mock.calls[1][0]).toBe(first.source);
  expect(placed(setTransform)).toEqual([500]);

  source.currentTime += 1 / 30;
  detect.mockReturnValueOnce({ faceLandmarks: [landmarks(200)] });
  setTransform.mockClear();
  const next = frames.apply('camera', { source, version: 2 }, look);
  expect(next.version).not.toBe(first.version);
  expect(placed(setTransform)).toEqual([700]);

  source.currentTime += 1 / 30;
  detect.mockReturnValueOnce({ faceLandmarks: [] });
  setTransform.mockClear();
  const lost = { source, version: 3 };
  expect(frames.apply('camera', lost, look)).toEqual(lost);
  expect(placed(setTransform)).toEqual([]);
  expect(frames.apply('camera', { source, version: 4 }, look).source).toBe(first.source);
  const off = { source, version: 5 };
  expect(frames.apply('camera', off, undefined)).toBe(off);
  expect(detect).toHaveBeenCalledTimes(4);
});

