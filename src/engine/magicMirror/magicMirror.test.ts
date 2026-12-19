import { afterEach, expect, it, vi } from 'vitest';
import { readFaceLook } from '../../lib/magicMirror/faceLook';
import { DEFAULT_MAKEUP } from '../../lib/magicMirror/magicMirror';
import { MakeupFrames, prepareMakeup } from './magicMirror';
import { REGIONS } from './makeupMasks';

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

// One context for every canvas, so its spies also see the canvases the engine keeps from one test to the next.
const context = {
  clearRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), putImageData: vi.fn(),
  getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })),
  createImageData: vi.fn((w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) })),
};

async function setup() {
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

// The glint sheets drawn since the spies were last cleared, each with the pixels it lights in the frame. A sheet is the only
// image put with a dirty rectangle, into the top left of a canvas kept for it, and is drawn from there once, at the frame
// position it covers.
const glintSheets = () => {
  const { calls, contexts } = context.putImageData.mock;
  const sheets = new Map(calls.flatMap((put, i) =>
    put.length === 7 ? [[(contexts[i] as { canvas: unknown }).canvas, put[0] as ImageData] as const] : []));
  return context.drawImage.mock.calls.filter((call) => call.length === 9 && sheets.has(call[0]))
    .map(([sheet, , , width, height, left, top]) => {
      const image = sheets.get(sheet)!;
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) data.set(image.data.subarray(y * image.width * 4, (y * image.width + width) * 4), y * width * 4);
      const lit: [number, number][] = [];
      for (let p = 0; p < width * height; p++) {
        if (data[p * 4 + 3]) lit.push([left + p % width, top + Math.floor(p / width)]);
      }
      return { left, top, lit, data };
    });
};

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

it('reads back the picture under a face only for the skin work, whitening and shimmer that look at it', async () => {
  const { frames, getImageData } = await setup();
  // A camera feed is never see-through, so nothing but the paint reads it back.
  const source = document.createElement('video');
  const readbacks = (version: number, look: object) => {
    getImageData.mockClear();
    frames.apply('clip', { source, version }, readFaceLook(look));
    return getImageData.mock.calls.length;
  };
  expect(readbacks(1, { makeup: { eyeliner: { on: true } } })).toBe(0);
  expect(readbacks(2, { makeup: { lashes: { on: true } } })).toBe(0);
  expect(readbacks(3, { makeup: { eyeshadow: { on: true, shimmer: 0 } } })).toBe(0);
  expect(readbacks(4, { makeup: { eyeshadow: { on: true, shimmer: 0.5 } } })).toBe(1);
  expect(readbacks(5, { touchUp: { teeth: { on: true } } })).toBe(1);
  expect(readbacks(6, { makeup: { blush: { on: true } } })).toBe(1);
});

it('glints a shimmering shadow as points of light at the picture resolution that stay fixed to the lid', async () => {
  const { frames, drawImage, putImageData } = await setup();
  const source = document.createElement('canvas');
  const look = (shimmer: number) => readFaceLook({ makeup: { eyeshadow: { on: true, opacity: 0.6, shimmer } } });

  frames.apply('clip', { source, version: 1 }, look(1));
  const [here] = glintSheets();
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
  const [moved] = glintSheets();
  expect([moved.left - here.left, moved.top - here.top]).toEqual([200, 0]);
  expect(moved.data).toEqual(here.data);

  drawImage.mockClear();
  frames.apply('clip', { source, version: 3 }, look(0));
  expect(glintSheets()).toEqual([]);
});

it('puts on shimmer, lip liner and lip gloss at their own strength without any colour under them', async () => {
  const { frames, drawImage, putImageData } = await setup();
  const source = document.createElement('canvas');
  const face = landmarks();
  // Lips below the eyes, each ring from the right corner of the mouth over the top and back along the bottom.
  const ring = (indices: number[], rx: number, ry: number) => indices.forEach((index, i) => {
    const turn = Math.PI + 2 * Math.PI * i / indices.length;
    face[index] = { x: (500 + rx * Math.cos(turn)) / 1000, y: (620 + ry * Math.sin(turn)) / 1000, z: 0 };
  });
  ring([61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146], 70, 28);
  ring([78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95], 50, 6);
  detect.mockReturnValue({ faceLandmarks: [face] });
  const put = (version: number, makeup: object) => {
    drawImage.mockClear();
    putImageData.mockClear();
    frames.apply('clip', { source, version }, readFaceLook({ makeup }));
    return putImageData.mock.calls.map(([image]) => image as ImageData);
  };
  const inked = (images: ImageData[], ink: number[]) => images.some(({ data }) =>
    data.some((alpha, k) => k % 4 === 3 && alpha > 0 && ink.every((c, j) => data[k - 3 + j] === c)));

  put(1, { eyeshadow: { on: true, opacity: 0, shimmer: 1 } });
  expect(glintSheets()[0]?.lit.length).toBeGreaterThan(20);

  expect(inked(put(2, { lips: { on: true, opacity: 0, liner: 1, linerColor: '#204060', gloss: 0 } }), [0x20, 0x40, 0x60])).toBe(true);
  expect(inked(put(3, { lips: { on: true, opacity: 0, gloss: 1, finish: 'gloss' } }), [255, 255, 255])).toBe(true);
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

it('keeps the buffers for faces of each size from one frame to the next when making up everyone', async () => {
  const { frames, getImageData, createImageData } = await setup();
  const far = landmarks().map(({ x, y, z }) => ({ x: 0.2 + (x - 0.5) * 0.5, y: 0.5 + (y - 0.5) * 0.5, z }));
  detect.mockReturnValue({ faceLandmarks: [landmarks(150), far] });
  // A camera feed is never see-through, so only the faces are read back.
  const source = document.createElement('video');
  const look = readFaceLook({ who: 'everyone', makeup: { eyeshadow: { on: true, opacity: 0.6, shimmer: 1 } } });
  frames.apply('clip', { source, version: 1 }, look);
  // Each face is read back at its own mask size, and glints.
  expect(new Set(getImageData.mock.calls.map((call) => call[2])).size).toBe(2);
  expect(glintSheets()).toHaveLength(2);
  const created = vi.mocked(document.createElement).mock.calls.length;
  createImageData.mockClear();
  frames.apply('clip', { source, version: 2 }, look);
  frames.apply('clip', { source, version: 3 }, look);
  expect(document.createElement).toHaveBeenCalledTimes(created);
  expect(createImageData).not.toHaveBeenCalled();
});

it('paints a see-through picture as an opaque copy and gives it back its own alpha, but not a camera feed, which has none', async () => {
  const { frames, drawImage, getImageData, putImageData } = await setup();
  const modes: (string | undefined)[] = [];
  drawImage.mockImplementation(function (this: { globalCompositeOperation?: string }) {
    modes.push(this.globalCompositeOperation);
  });
  // Grey at half alpha, but for one clear pixel, which has no colour.
  const pixels = new Uint8ClampedArray(1000 * 1000 * 4).fill(102);
  for (let k = 3; k < pixels.length; k += 4) pixels[k] = 128;
  pixels.fill(0, 0, 4);
  getImageData.mockImplementation((_x: number, _y: number, w: number, h: number) =>
    ({ data: w === 1000 ? pixels : new Uint8ClampedArray(w * h * 4) }));
  const look = readFaceLook({ makeup: { blush: { on: true } } });
  const picture = document.createElement('canvas');
  frames.apply('image', { source: picture, version: 1 }, look);
  // The opaque copy is put back before the face is sampled or painted, and the clear pixel stays clear.
  expect(getImageData).toHaveBeenCalledWith(0, 0, 1000, 1000);
  expect(putImageData.mock.calls[0][0].data).toBe(pixels);
  expect(putImageData.mock.invocationCallOrder[0]).toBeLessThan(drawImage.mock.invocationCallOrder[2]);
  expect([...pixels.subarray(0, 8)]).toEqual([0, 0, 0, 0, 102, 102, 102, 255]);
  expect(drawImage.mock.lastCall).toEqual([picture, 0, 0, 1000, 1000]);
  expect(modes.at(-1)).toBe('destination-in');

  modes.length = 0;
  getImageData.mockClear();
  frames.apply('camera', { source: document.createElement('video'), version: 1 }, look);
  expect(modes.length).toBeGreaterThan(1);
  expect(modes).not.toContain('destination-in');
  expect(getImageData).not.toHaveBeenCalledWith(0, 0, 1000, 1000);
  drawImage.mockReset();
  getImageData.mockReset();
});

it('keeps the eye sharpening buffer from one frame to the next', async () => {
  const { frames, drawImage } = await setup();
  let sharpened = 0;
  drawImage.mockImplementation(function (this: { filter?: string }) {
    if (this.filter?.startsWith('invert')) sharpened++;
  });
  const source = document.createElement('canvas');
  const look = readFaceLook({ touchUp: { eyes: { on: true, brighten: 0, sharpen: 0.5 } } });
  frames.apply('clip', { source, version: 1 }, look);
  const created = vi.mocked(document.createElement).mock.calls.length;
  frames.apply('clip', { source, version: 2 }, look);
  frames.apply('clip', { source, version: 3 }, look);
  expect(sharpened).toBe(3);
  expect(document.createElement).toHaveBeenCalledTimes(created);
  drawImage.mockReset();
});

it('keeps the face-region buffers at one size while the face drifts a little nearer and further', async () => {
  const { frames, drawImage } = await setup();
  type Picture = { width: number; height: number };
  const draws: [Picture, Picture, string, string, number][] = [];
  drawImage.mockImplementation(function (this: { canvas: Picture }, picture: Picture, ...at: number[]) {
    const size = ({ width, height }: Picture) => `${width}x${height}`;
    if (at.length === 8) draws.push([this.canvas, picture, size(this.canvas), size(picture), at[2]]);
  });
  const source = document.createElement('canvas');
  const look = readFaceLook({ touchUp: { smoothing: { on: true }, eyes: { on: true, brighten: 0, sharpen: 0.5 } } });
  let output: unknown;
  [1.01, 1, 1.01, 1, 1.01, 1].forEach((scale, version) => {
    // The first two frames settle the buffers for both sizes.
    if (version === 2) draws.length = 0;
    const face = landmarks().map(({ x, y, z }) => ({ x: 0.5 + (x - 0.5) * scale, y: 0.5 + (y - 0.5) * scale, z }));
    detect.mockReturnValueOnce({ faceLandmarks: [face] });
    output = frames.apply('clip', { source, version }, look).source;
  });
  // The blurred or high-pass region is drawn from the frame, and the masked work buffer onto it.
  const sizes = new Map<Picture, Set<string>>();
  const widths = new Set<number>();
  for (const [target, picture, targetSize, pictureSize, width] of draws) {
    if (picture === output) sizes.set(target, (sizes.get(target) ?? new Set()).add(targetSize));
    if (target === output) {
      sizes.set(picture, (sizes.get(picture) ?? new Set()).add(pictureSize));
      widths.add(width);
    }
  }
  expect(widths.size).toBe(2);
  expect([...sizes.values()].map((seen) => seen.size)).toEqual([1, 1]);
  drawImage.mockReset();
});

it('reads a picture back once to find it opaque, and paints it as it is until the frame changes', async () => {
  const { frames, drawImage, getImageData, putImageData } = await setup();
  getImageData.mockImplementation((_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }));
  const picture = document.createElement('canvas');
  frames.apply('image', { source: picture, version: 1 }, readFaceLook({ makeup: { blush: { on: true } } }));
  frames.apply('image', { source: picture, version: 1 }, readFaceLook({ makeup: { blush: { on: true }, contour: { on: true } } }));
  const frameReads = () => getImageData.mock.calls.filter((call) => call[2] === 1000).length;
  expect(frameReads()).toBe(1);
  expect(putImageData.mock.calls.filter(([image]) => image.data.length === 1000 * 1000 * 4)).toEqual([]);
  // The picture is drawn once for each paint, and never again to restore its alpha.
  expect(drawImage.mock.calls.filter((call) => call[0] === picture)).toHaveLength(2);
  frames.apply('image', { source: picture, version: 2 }, readFaceLook({ makeup: { blush: { on: true } } }));
  expect(frameReads()).toBe(2);
  getImageData.mockReset();
});

it('reads the skin colour from opaque and see-through samples but not clear ones, and keeps blush off hair', async () => {
  const { frames, getImageData, putImageData } = await setup();
  // The test face with an outline and lips, so it has skin and cheeks to take blush.
  const face = landmarks();
  const set = (index: number, x: number, y: number) => { face[index] = { x: x / 1000, y: y / 1000, z: 0 }; };
  REGIONS.oval.forEach((index, k) => set(index, 500 + 200 * Math.sin(Math.PI * k / 18), 475 - 275 * Math.cos(Math.PI * k / 18)));
  REGIONS.lipsOuter.forEach((index, k) => set(index, 500 - 60 * Math.cos(Math.PI * k / 10), 640 - 25 * Math.sin(Math.PI * k / 10)));
  REGIONS.lipsInner.forEach((index, k) => set(index, 500 - 45 * Math.cos(Math.PI * k / 10), 640 - 8 * Math.sin(Math.PI * k / 10)));
  detect.mockReturnValue({ faceLandmarks: [face] });
  const source = document.createElement('video');
  const look = readFaceLook({ makeup: { blush: { on: true } } });
  const skin = [200, 150, 120];
  const hair = [40, 30, 25];
  let version = 0;
  // Each mask is put from the same buffer, so it is copied as it goes up.
  const puts: ImageData[] = [];
  putImageData.mockImplementation((image: ImageData) => {
    puts.push({ ...image, data: image.data.slice() });
  });
  // The blush mask put up for a face whose sampled pixels are coloured by `colour`, with the mask's size.
  const blush = (colour: (i: number, size: number) => number[]) => {
    getImageData.mockImplementation((_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) data.set(colour(i, w), i * 4);
      return { data };
    });
    puts.length = 0;
    frames.apply('camera', { source, version: ++version }, look);
    expect(puts).toHaveLength(1);
    return { size: puts[0].width, alpha: puts[0].data.filter((_, k) => k % 4 === 3) };
  };

  for (const alpha of [255, 128]) {
    const bare = blush(() => [...skin, alpha]);
    const cheek = (i: number) => bare.alpha[i] > 0 && i % bare.size < bare.size / 2;
    expect(bare.alpha.some((_, i) => cheek(i))).toBe(true);
    // Hair over the left cheek takes the blush off it, and leaves the rest as it was.
    const combed = blush((i) => [...(cheek(i) ? hair : skin), alpha]);
    expect(combed.alpha.every((a, i) => (cheek(i) ? a === 0 : a === bare.alpha[i]))).toBe(true);
  }

  // Clear pixels, like those off the picture, read as black. Over half the face is clear, but the colour comes from the
  // rest, so the blush stays on the skin and comes off the clear part.
  const bare = blush(() => [...skin, 255]);
  const half = blush((i, size) => (i % size < size * 0.4 ? [...skin, 255] : [0, 0, 0, 0]));
  const kept = [...bare.alpha.keys()].filter((i) => bare.alpha[i] > 0 && i % bare.size < bare.size * 0.4);
  const gone = [...bare.alpha.keys()].filter((i) => bare.alpha[i] > 0 && i % bare.size >= bare.size / 2);
  expect(kept.length && gone.length).toBeGreaterThan(0);
  expect(kept.every((i) => half.alpha[i] === bare.alpha[i])).toBe(true);
  expect(gone.every((i) => half.alpha[i] === 0)).toBe(true);
  getImageData.mockReset();
  putImageData.mockReset();
});

