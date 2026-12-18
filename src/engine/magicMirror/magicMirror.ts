import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import { toFaceLook, type Makeup } from '../../lib/magicMirror/magicMirror';
import { activeLook, choices, linerColor, type FaceLook } from '../../lib/magicMirror/faceLook';
import { clamp } from '../../lib/shared/util';
import {
  align, cellAround, EYES as EYE_MESH, FaceMasks, faceYaw, REGIONS, smoothStep, unalign, visibleAt, type FaceCell, type FaceShape,
  type Plane,
} from './makeupMasks';
import type { FrameSource } from '../rendering/scene';
import loader from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import binary from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';
import fallbackLoader from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js?url';
import fallbackBinary from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm?url';
import model from '../../../node_modules/ptmaker-vision-models/face_landmarker.task?url';

let tracker: FaceLandmarker | undefined;
let loading: Promise<void> | undefined;
const MAX_FACES = 4;

export function makeupReady() {
  return !!tracker;
}

export function prepareMakeup(): Promise<void> {
  return loading ??= (async () => {
    const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const simd = await FilesetResolver.isSimdSupported();
    tracker = await FaceLandmarker.createFromOptions(
      { wasmLoaderPath: simd ? loader : fallbackLoader, wasmBinaryPath: simd ? binary : fallbackBinary },
      { baseOptions: { modelAssetPath: model, delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: MAX_FACES },
    );
  })().catch((error) => {
    loading = undefined;
    throw new Error('MagicMirror could not load its face tracker. Try again on this device or turn MagicMirror off.', { cause: error });
  });
}

const FACE_OVAL = REGIONS.oval;

type Point = Pick<NormalizedLandmark, 'x' | 'y'> & { z?: number };
type RGB = [number, number, number];

function faceBox(points: Point[]) {
  const xs = FACE_OVAL.map((i) => points[i].x);
  const ys = FACE_OVAL.map((i) => points[i].y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  return { area: (right - left) * (Math.max(...ys) - Math.min(...ys)), center: (left + right) / 2, points };
}

function mainFace(faces: Point[][]) {
  const boxes = faces.map(faceBox);
  const largest = Math.max(...boxes.map((box) => box.area));
  return boxes.filter((box) => box.area * 1.25 ** 2 >= largest).sort((a, b) => a.center - b.center)[0].points;
}

// Only strength fields follow intensity. Lengths, placement and texture keep their original values.
function scaleLook(look: FaceLook) {
  const strengths = ['opacity', 'coverage', 'gloss', 'liner', 'fullness', 'shimmer', 'innerAmount',
    'cornerAmount', 'amount', 'brighten', 'smooth', 'sharpen', 'whiten'];
  for (const part of [...Object.values(look.makeup), ...Object.values(look.touchUp)]) {
    for (const [key, value] of Object.entries(part)) {
      if (typeof value === 'number' && strengths.includes(key)) {
        Object.assign(part, { [key]: part.on ? value * look.intensity : 0 });
      }
    }
  }
}

/** The mask planes a (scaled) look draws with. */
function planesFor(look: FaceLook) {
  const { makeup: m, touchUp: t } = look;
  const planes = new Set<Plane>();
  const need = (on: unknown, ...names: Plane[]) => {
    if (on) for (const name of names) planes.add(name);
  };
  need(t.smoothing.amount || t.tone.amount || t.glow.amount || t.shine.amount || t.warmth.amount || m.foundation.coverage, 'skin');
  need(t.underEyes.brighten || t.underEyes.smooth, 'underEye');
  need(t.eyes.brighten, 'whites');
  need(t.eyes.sharpen, 'eyeZone');
  need(t.teeth.whiten, 'teeth');
  need(m.blush.opacity, 'blush');
  need(m.contour.opacity, 'contour');
  need(m.highlight.opacity, 'highlight');
  need(m.browSides.opacity, 'browSide');
  // Shimmer and the lip liner and gloss each have their own strength, so they go on even without any colour.
  need(m.eyeshadow.opacity || m.eyeshadow.shimmer, 'lid');
  need(m.eyeshadow.opacity, 'crease');
  need(m.eyeshadow.shimmer, 'lidSheen');
  need(m.eyeshadow.innerAmount, 'innerCorner');
  need(m.eyeshadow.cornerAmount, 'outerCorner');
  need(m.eyeliner.opacity, 'liner');
  need(m.lashes.opacity, 'lashes');
  need(m.lowerLashes.opacity, 'lowerLashes');
  need(m.waterline.opacity && m.waterline.length, 'waterline');
  need(m.brows.opacity, 'brows');
  need(m.lips.opacity, 'lips');
  need(m.lips.opacity && m.lips.fullness, 'lipFull');
  need(m.lips.liner, 'lipLine');
  need(m.lips.gloss && m.lips.finish !== 'matte', 'lipGloss');
  return planes;
}

function shapeOf({ makeup: m }: FaceLook): FaceShape {
  return {
    shadowSpread: m.eyeshadow.spread, browThickness: m.brows.thickness, linerThickness: m.eyeliner.thickness,
    linerWing: m.eyeliner.wing, linerWingAngle: m.eyeliner.wingAngle, lashStyle: m.lashes.style as FaceShape['lashStyle'],
    lashLength: m.lashes.length, lowerLashLength: m.lowerLashes.length, waterlineLength: m.waterline.length,
    blushLift: m.blush.lift, blushSize: m.blush.size, highlightSoftness: m.highlight.softness, lipFullness: m.lips.fullness,
  };
}

const rgb = (color: string): RGB => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as RGB;
const luma = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const blend = (a: RGB, b: RGB, t: number) => a.map((x, i) => x + (b[i] - x) * t) as RGB;
const saturate = (x: number) => clamp(x, 0, 1);

function withLuma(c: RGB, target: number): RGB {
  let out = c.map((x) => x + target - luma(c)) as RGB;
  const l = luma(out);
  const lo = Math.min(...out);
  const hi = Math.max(...out);
  if (lo < 0) out = out.map((x) => l + (x - l) * l / Math.max(l - lo, 1e-5)) as RGB;
  if (hi > 1) out = out.map((x) => l + (x - l) * (1 - l) / Math.max(hi - l, 1e-5)) as RGB;
  return out;
}

// StreamStudio's shader hash, for the glints in shimmering shadow and the glitter in metallic lips.
function hash(x: number, y: number) {
  const fract = (n: number) => n - Math.floor(n);
  let a = fract(x * 0.1031);
  let b = fract(y * 0.1031);
  let c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d;
  b += d;
  c += d;
  return fract((a + b) * c);
}

// Every mask is drawn at a size near the face's own, so fine liner and lashes stay crisp without wasting work.
function maskSize(cell: FaceCell) {
  return clamp(Math.round(Math.max(cell.width, cell.height) / 1.6 / 32) * 32, 128, 384);
}

function canvas(width: number, height: number, existing?: HTMLCanvasElement) {
  const result = existing ?? document.createElement('canvas');
  if (result.width !== width) result.width = width;
  if (result.height !== height) result.height = height;
  return result;
}

// A buffer for the region around a face, of which only the top-left width × height is used. It grows in coarse steps and
// shrinks only once it is over twice the size needed, so a face that drifts or turns doesn't reallocate it every frame.
function regionCanvas(width: number, height: number, existing?: HTMLCanvasElement) {
  const fit = (need: number, have = 0) => (have >= need && have <= 2 * need ? have : Math.ceil(need / 64) * 64);
  return canvas(fit(width, existing?.width), fit(height, existing?.height), existing);
}

// The whole pixels of a picture `width` × `height` that a rectangle in a face's cell covers, with `pad` more each side.
function pixelBox(cell: FaceCell, [x0, y0, x1, y1]: number[], pad: number, width: number, height: number) {
  const corners = [unalign(cell, x0, y0), unalign(cell, x1, y0), unalign(cell, x1, y1), unalign(cell, x0, y1)];
  const left = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x))) - pad);
  const top = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y))) - pad);
  return {
    left,
    top,
    width: Math.min(width, Math.ceil(Math.max(...corners.map((c) => c.x))) + pad) - left,
    height: Math.min(height, Math.ceil(Math.max(...corners.map((c) => c.y))) + pad) - top,
  };
}

/** The masks for faces of one mask size, and the buffers and canvases that go with them. */
interface SizeScratch {
  masks: FaceMasks;
  values: Float32Array;
  light?: Float32Array;
  glitter?: Float32Array;
  sample?: HTMLCanvasElement;
  plane?: HTMLCanvasElement;
  image?: ImageData;
  glints?: Float32Array;
  glintCanvas?: HTMLCanvasElement;
  glintImage?: ImageData;
}

/** Scratch shared by every face painted on this thread. */
const scratch = {
  sizes: new Map<number, SizeScratch>(),
  soft: undefined as HTMLCanvasElement | undefined,
  work: undefined as HTMLCanvasElement | undefined,
};

// The masks and buffers for a face of this size, kept for the few sizes used most recently (least recent first in the
// map). A face moving nearer or further passes through every size, and keeping them all would hold tens of megabytes; as
// many are kept as faces are tracked, so several faces of different sizes don't rebuild or reallocate them every frame.
function scratchFor(size: number) {
  const sized = scratch.sizes.get(size) ?? { masks: new FaceMasks(size), values: new Float32Array(size * size) };
  scratch.sizes.delete(size);
  scratch.sizes.set(size, sized);
  for (const stale of scratch.sizes.keys()) {
    if (scratch.sizes.size <= MAX_FACES) break;
    scratch.sizes.delete(stale);
  }
  return sized;
}

// Scattered specks of varied brightness, so metallic lips sparkle instead of forming a regular grid of dots.
function glitterFor(sized: SizeScratch) {
  const size = sized.masks.size;
  let glitter = sized.glitter;
  if (!glitter) {
    glitter = new Float32Array(size * size);
    const cells = Math.round(size / 1.5);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const gx = Math.floor(x / size * cells);
        const gy = Math.floor(y / size * cells);
        const speck = hash(gx * 1.37 + gy * 0.71, gy * 1.91 - gx * 0.53);
        glitter[y * size + x] = speck >= 0.975 ? 0.4 + 0.6 * hash(gy + 17.3, gx + 5.1) : 0;
      }
    }
    sized.glitter = glitter;
  }
  return glitter;
}

const lumaAt = (picture: Uint8ClampedArray, i: number) =>
  (0.2126 * picture[i * 4] + 0.7152 * picture[i * 4 + 1] + 0.0722 * picture[i * 4 + 2]) / 255;

// Where the bare lid catches the light, from 0 on its shaded parts to 1 on its brightest, measured against the lid's own
// average so it follows the lighting whatever the skin tone or exposure.
function litLid(sized: SizeScratch, lid: Float32Array, picture: Uint8ClampedArray) {
  const count = lid.length;
  const light = sized.light ??= new Float32Array(count);
  let sum = 0;
  let weight = 0;
  for (let i = 0; i < count; i++) {
    if (lid[i] < 0.5) continue;
    sum += lid[i] * lumaAt(picture, i);
    weight += lid[i];
  }
  const mean = weight ? sum / weight : 0.5;
  for (let i = 0; i < count; i++) light[i] = lid[i] > 0.01 ? smoothStep(mean - 0.03, mean + 0.1, lumaAt(picture, i)) : 0;
  return light;
}

interface Glints {
  cell: FaceCell;
  sized: SizeScratch;
  lid: Float32Array;
  light: Float32Array;
  sheen: Float32Array;
  // Where the glints' grid is fixed to the face, in the cell's own frame, and how the head is turned.
  anchor: { x: number; y: number };
  pose: [number, number, number];
  ink: RGB;
  amount: number;
}

/**
 * The glints of a shimmering shadow, drawn at the picture's own resolution so each is a point of light rather than a
 * blurred fleck. They sit on a grid fixed to the face, so they stay put on the lid; most are faint and a few bright, the
 * way pigment flakes catch the light; and they gather where the lid is lit. Each flake faces its own way, so they
 * twinkle as the head turns.
 */
function sparkle(ctx: CanvasRenderingContext2D, { cell, sized, lid, light, sheen, anchor, pose, ink, amount }: Glints) {
  const size = sized.masks.size;
  let c0 = size;
  let c1 = -1;
  let r0 = size;
  let r1 = -1;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (lid[r * size + c] <= 0.04) continue;
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
    }
  }
  if (c1 < 0) return;
  const x0 = (c0 / size - 0.5) * cell.width;
  const x1 = ((c1 + 1) / size - 0.5) * cell.width;
  const y0 = (r0 / size - 0.5) * cell.height;
  const y1 = ((r1 + 1) / size - 0.5) * cell.height;
  const { left, top, width, height } = pixelBox(cell, [x0, y0, x1, y1], 3, ctx.canvas.width, ctx.canvas.height);
  if (width <= 0 || height <= 0) return;
  // The sheet and its buffers are kept for faces of this size, and only their top-left width × height is used, so a lid
  // that moves or turns doesn't reallocate them.
  const sheet = sized.glintCanvas = regionCanvas(width, height, sized.glintCanvas);
  const sheetCtx = sheet.getContext('2d')!;
  const stride = sheet.width;
  if (sized.glints?.length !== stride * sheet.height * 3) sized.glints = new Float32Array(stride * sheet.height * 3);
  const glow = sized.glints;
  glow.fill(0, 0, stride * height * 3);

  const at = (plane: Float32Array, x: number, y: number) => {
    const u = (x / cell.width + 0.5) * size - 0.5;
    const w = (y / cell.height + 0.5) * size - 0.5;
    const c = Math.floor(u);
    const r = Math.floor(w);
    if (c < 0 || r < 0 || c >= size - 1 || r >= size - 1) return 0;
    const fu = u - c;
    const fw = w - r;
    const i = r * size + c;
    return (plane[i] * (1 - fu) + plane[i + 1] * fu) * (1 - fw) + (plane[i + size] * (1 - fu) + plane[i + size + 1] * fu) * fw;
  };
  const splat = (px: number, py: number, sigma: number, reach: number, strength: number, tint: RGB) => {
    const cx = Math.floor(px);
    const cy = Math.floor(py);
    for (let y = Math.max(cy - reach, 0); y <= Math.min(cy + reach, height - 1); y++) {
      for (let x = Math.max(cx - reach, 0); x <= Math.min(cx + reach, width - 1); x++) {
        const weight = strength * Math.exp(-((x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2) / (2 * sigma * sigma));
        const k = (y * stride + x) * 3;
        glow[k] += weight * tint[0];
        glow[k + 1] += weight * tint[1];
        glow[k + 2] += weight * tint[2];
      }
    }
  };

  // About 220 flakes across the width of the face.
  const step = Math.max(1.2, 0.0045 * cell.faceWidth);
  for (let j = Math.floor((y0 - anchor.y) / step); j <= Math.ceil((y1 - anchor.y) / step); j++) {
    for (let i = Math.floor((x0 - anchor.x) / step); i <= Math.ceil((x1 - anchor.x) / step); i++) {
      const x = anchor.x + (i + hash(i * 1.31 + 0.17, j * 0.73 + 4.1)) * step;
      const y = anchor.y + (j + hash(i * 0.59 + 9.3, j * 1.83 + 0.7)) * step;
      const onLid = at(lid, x, y);
      if (onLid < 0.05) continue;
      const turn = 2 * Math.PI * hash(i * 0.83 + 1.9, j * 1.27 + 8.3)
        + (hash(i * 1.13 + 2.6, j * 0.67 + 3.3) - 0.5) * 300 * pose[0]
        + (hash(i * 0.47 + 7.7, j * 1.51 + 5.2) - 0.5) * 300 * pose[1]
        + (hash(i * 1.71 + 4.4, j * 0.29 + 6.1) - 0.5) * 40 * pose[2];
      const twinkle = Math.max(0, Math.cos(turn)) ** 3;
      const bright = hash(i * 2.07 + 5.3, j * 0.41 + 13.9) ** 5;
      const facing = Math.max(at(light, x, y), at(sheen, x, y));
      // Where the shadow is packed on, not its blended edge, which would otherwise string glints along the fold.
      const strength = 1.1 * amount * smoothStep(0.15, 0.85, onLid) * (0.35 + 0.65 * facing) * (0.12 + 0.88 * bright) * twinkle;
      if (strength < 0.01) continue;
      const { x: px, y: py } = unalign(cell, x, y);
      const tint = blend(ink, [1, 1, 1], 0.3 + 0.6 * bright);
      splat(px - left, py - top, 0.5, 1, strength, tint);
      // The brightest bloom a little, as a point of light does through a camera lens.
      if (bright > 0.7) splat(px - left, py - top, 1, 2, strength * 0.6 * (bright - 0.7) / 0.3, tint);
    }
  }

  if (sized.glintImage?.width !== stride || sized.glintImage.height !== sheet.height) {
    sized.glintImage = sheetCtx.createImageData(stride, sheet.height);
  }
  const image = sized.glintImage;
  // Unlit pixels are written too, as the image still holds the last sheet.
  for (let y = 0; y < height; y++) {
    for (let p = y * stride, k = p * 3; p < y * stride + width; p++, k += 3) {
      image.data[p * 4] = Math.min(255, Math.round(glow[k] * 255));
      image.data[p * 4 + 1] = Math.min(255, Math.round(glow[k + 1] * 255));
      image.data[p * 4 + 2] = Math.min(255, Math.round(glow[k + 2] * 255));
      image.data[p * 4 + 3] = glow[k] || glow[k + 1] || glow[k + 2] ? 255 : 0;
    }
  }
  sheetCtx.putImageData(image, 0, 0, 0, 0, width, height);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(sheet, 0, 0, width, height, left, top, width, height);
  ctx.restore();
}

// StreamStudio's colour estimate: the middle colour of the spots the skin mask is sure of, then the mean of those near it,
// so a fringe or shadow doesn't pull it off. Only clear spots, such as those off the picture, are left out: getImageData
// gives the colour of partly see-through ones unpremultiplied.
function skinColour(skin: Float32Array, picture: Uint8ClampedArray, size: number): RGB | undefined {
  const spots: RGB[] = [];
  for (let gy = 0; gy < 32; gy++) {
    const row = Math.min(Math.floor((gy + 0.5) * size / 32), size - 1);
    for (let gx = 0; gx < 32; gx++) {
      const i = row * size + Math.min(Math.floor((gx + 0.5) * size / 32), size - 1);
      if (skin[i] < 0.95 || !picture[i * 4 + 3]) continue;
      spots.push([picture[i * 4] / 255, picture[i * 4 + 1] / 255, picture[i * 4 + 2] / 255]);
    }
  }
  if (spots.length < 12) return undefined;
  const median = (channel: number) => spots.map((spot) => spot[channel]).sort((a, b) => a - b)[spots.length >> 1];
  let estimate: RGB = [median(0), median(1), median(2)];
  for (let pass = 0; pass < 2; pass++) {
    const near = spots.filter((spot) => (spot[0] - estimate[0]) ** 2 + (spot[1] - estimate[1]) ** 2 + (spot[2] - estimate[2]) ** 2 <= 0.0225);
    if (!near.length) break;
    estimate = [0, 1, 2].map((c) => near.reduce((total, spot) => total + spot[c], 0) / near.length) as RGB;
  }
  return estimate;
}

// A profile can still return a mesh for the hidden eye. Fade it as its projected width collapses.
function eyeKeep(points: Float32Array): [number, number] {
  const spans = EYE_MESH.map((eye) => Math.hypot(
    points[eye.outer * 3] - points[eye.inner * 3], points[eye.outer * 3 + 1] - points[eye.inner * 3 + 1]));
  const widest = Math.max(...spans);
  return spans.map((span) => (widest ? clamp((span / widest - 0.55) / 0.25, 0, 1) : 0)) as [number, number];
}

/**
 * Paints one face the way StreamStudio's makeup effect does: each feature is a soft mask (see makeupMasks.ts) and is
 * blended into the touched-up skin in that skin's own lightness, so makeup reads as colour on the face rather than as
 * shapes laid over it.
 */
function paintMakeup(ctx: CanvasRenderingContext2D, face: Point[], look: FaceLook) {
  const { makeup: m, touchUp: t } = look;
  const { width, height } = ctx.canvas;
  if (face.length < 468) return;
  const points = new Float32Array(face.length * 3);
  face.forEach((point, i) => {
    points[i * 3] = point.x * width;
    points[i * 3 + 1] = point.y * height;
    points[i * 3 + 2] = (point.z ?? 0) * width;
  });
  const cell = cellAround(points);
  if (!cell) return;
  const fade = visibleAt(faceYaw(points, cell.roll));
  const needs = planesFor(look);
  if (fade <= 0.001 || !needs.size) return;
  const size = maskSize(cell);
  const sized = scratchFor(size);
  const masks = sized.masks;
  if (!masks.build(points, cell, needs, shapeOf(look), eyeKeep(points))) return;
  const built = masks.built;
  const count = size * size;
  const values = sized.values;
  const cos = Math.cos(cell.roll);
  const sin = Math.sin(cell.roll);
  const kx = size / cell.width;
  const ky = size / cell.height;

  // The picture under the cell, at mask size, to read the skin's colour, keep skin work off hair and teeth off lips, and
  // find where the bare lid catches the light. Copying and reading it back is costly, so only those planes do it.
  let picture: Uint8ClampedArray | undefined;
  if (built.has('skin') || built.has('teeth') || built.has('lidSheen')) {
    const sample = sized.sample ??= canvas(size, size);
    const sampler = sample.getContext('2d', { willReadFrequently: true })!;
    sampler.setTransform(1, 0, 0, 1, 0, 0);
    sampler.clearRect(0, 0, size, size);
    sampler.setTransform(kx * cos, -ky * sin, kx * sin, ky * cos,
      size / 2 - kx * (cell.cx * cos + cell.cy * sin), size / 2 - ky * (-cell.cx * sin + cell.cy * cos));
    sampler.drawImage(ctx.canvas, 0, 0);
    picture = sampler.getImageData(0, 0, size, size).data;
  }
  const skinMean = built.has('skin') && picture ? skinColour(masks.plane('skin'), picture, size) : undefined;
  const mean: RGB = skinMean ?? rgb(m.foundation.color);
  const meanLuma = luma(mean);
  if (skinMean && picture) {
    // Skin work, blush, contour and highlight all stay off anything far from this face's skin colour, such as hair.
    const gated = (['skin', 'blush', 'contour', 'highlight', 'browSide'] as Plane[]).filter((plane) => built.has(plane)).map((plane) => masks.plane(plane));
    for (let i = 0; i < count; i++) {
      const off = Math.hypot(picture[i * 4] / 255 - mean[0], picture[i * 4 + 1] / 255 - mean[1], picture[i * 4 + 2] / 255 - mean[2]);
      const gate = 1 - smoothStep(0.28, 0.55, off);
      if (gate < 1) for (const plane of gated) plane[i] *= gate;
    }
  }

  const plane = sized.plane ??= canvas(size, size);
  const planeCtx = plane.getContext('2d')!;
  const image = sized.image ??= planeCtx.createImageData(size, size);
  // Puts alpha values (each 0 to 1) in the plane canvas, in one colour.
  const upload = (alpha: Float32Array, ink: RGB) => {
    const data = image.data;
    const [r, g, b] = ink.map((c) => Math.round(saturate(c) * 255));
    let any = false;
    for (let i = 0, j = 0; i < count; i++, j += 4) {
      const a = Math.round(saturate(alpha[i]) * 255);
      data[j] = r;
      data[j + 1] = g;
      data[j + 2] = b;
      data[j + 3] = a;
      if (a) any = true;
    }
    if (any) planeCtx.putImageData(image, 0, 0);
    return any;
  };
  const place = (target: CanvasRenderingContext2D, dx = 0, dy = 0) => {
    target.setTransform(cos, sin, -sin, cos, cell.cx - dx, cell.cy - dy);
    target.drawImage(plane, -cell.width / 2, -cell.height / 2, cell.width, cell.height);
  };
  const draw = (mode: GlobalCompositeOperation, alpha: number) => {
    if (alpha <= 0.001) return;
    ctx.save();
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = saturate(alpha * fade);
    place(ctx);
    ctx.restore();
  };
  // values = mask × amount, through an optional ease and boost.
  const scaled = (mask: Float32Array, amount: number, ease = false, boost = 1) => {
    for (let i = 0; i < count; i++) {
      const x = ease ? smoothStep(0, 1, mask[i]) : mask[i];
      values[i] = saturate(x * boost) * amount;
    }
    return values;
  };
  // The shader's Paint: a tint in the skin's own lightness, deepened toward a multiply by `depth`.
  const paint = (alpha: Float32Array, ink: RGB, depth: number) => {
    if (!upload(alpha, ink)) return;
    draw('color', 1 - depth);
    draw('multiply', depth);
  };
  const solid = (alpha: Float32Array, ink: RGB, mode: GlobalCompositeOperation = 'source-over') => {
    if (upload(alpha, ink)) draw(mode, 1);
  };

  // Touch-ups work from a blurred copy of the face, so a region around the cell is lifted out of the frame.
  const { left: rx, top: ry, width: rw, height: rh } =
    pixelBox(cell, [-cell.width / 2, -cell.height / 2, cell.width / 2, cell.height / 2], 0, width, height);
  const region = (filter: string, into?: HTMLCanvasElement) => {
    const result = regionCanvas(rw, rh, into);
    const regionCtx = result.getContext('2d')!;
    regionCtx.setTransform(1, 0, 0, 1, 0, 0);
    regionCtx.globalCompositeOperation = 'source-over';
    regionCtx.clearRect(0, 0, result.width, result.height);
    regionCtx.filter = filter;
    regionCtx.drawImage(ctx.canvas, rx, ry, rw, rh, 0, 0, rw, rh);
    regionCtx.filter = 'none';
    return result;
  };
  // Lays a picture of the region (from the top left of its buffer) over the face through a mask.
  const through = (picture: HTMLCanvasElement, alpha: Float32Array, mode: GlobalCompositeOperation, amount: number) => {
    if (amount <= 0.001 || !upload(alpha, [1, 1, 1])) return;
    const work = scratch.work = regionCanvas(rw, rh, scratch.work);
    const workCtx = work.getContext('2d')!;
    workCtx.setTransform(1, 0, 0, 1, 0, 0);
    workCtx.globalCompositeOperation = 'source-over';
    workCtx.clearRect(0, 0, work.width, work.height);
    workCtx.drawImage(picture, 0, 0, rw, rh, 0, 0, rw, rh);
    workCtx.globalCompositeOperation = 'destination-in';
    place(workCtx, rx, ry);
    workCtx.setTransform(1, 0, 0, 1, 0, 0);
    workCtx.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = saturate(amount * fade);
    ctx.drawImage(work, 0, 0, rw, rh, rx, ry, rw, rh);
    ctx.restore();
  };

  if (rw > 1 && rh > 1) {
    const skin = built.has('skin') ? masks.plane('skin') : undefined;
    const under = built.has('underEye') ? masks.plane('underEye') : undefined;
    const softWanted = t.smoothing.amount + t.tone.amount + t.glow.amount + t.shine.amount + t.underEyes.smooth;
    if (softWanted > 0.001 && (skin || under)) {
      const radius = Math.max(cell.faceWidth * (0.006 + 0.012 * t.smoothing.amount + 0.008 * t.tone.amount), 1.5);
      const soft = scratch.soft = region(`blur(${(radius * 0.5).toFixed(2)}px)`, scratch.soft);
      if (skin) {
        through(soft, skin, 'source-over', saturate(t.smoothing.amount * 1.5) * (1 - t.smoothing.texture));
        through(soft, skin, 'color', t.tone.amount * 0.8);
        through(soft, skin, 'screen', t.glow.amount * 0.6);
        if (t.shine.amount && picture) {
          // Calms only the hot spots, the parts brighter than the skin's own colour.
          for (let i = 0; i < count; i++) values[i] = skin[i] * saturate((lumaAt(picture, i) - meanLuma - 0.1) * 5);
          through(soft, values, 'source-over', t.shine.amount * 0.75);
        }
      }
      if (under) through(soft, under, 'source-over', saturate(t.underEyes.smooth * 1.4) * 0.6);
    }
    if (skin && t.warmth.amount) {
      const w = t.warmth.amount;
      const tint: RGB = [1 + 0.07 * w, 1 + 0.01 * w, 1 - 0.09 * w];
      const top = Math.max(...tint);
      solid(skin, tint.map((c) => c / top) as RGB, 'multiply');
    }
    if (under && t.underEyes.brighten) {
      // Lifts what is darker than the skin around it, leaving lighter skin alone.
      solid(scaled(under, saturate(t.underEyes.brighten * 1.6)), withLuma(blend(mean, [1, 1, 1], 0.05), meanLuma + 0.03), 'lighten');
    }
    if (built.has('whites') && t.eyes.brighten) {
      const whites = scaled(masks.plane('whites'), saturate(t.eyes.brighten * 1.4));
      if (upload(whites, [0.5, 0.5, 0.5])) draw('saturation', 0.65);
      solid(whites, [0.35, 0.35, 0.35], 'lighter');
    }
    if (built.has('eyeZone') && t.eyes.sharpen) {
      // Unsharp masking: the picture over its own inverted blur is a high-pass centred on grey, and hard light adds it back.
      const detail = scratch.soft = region('none', scratch.soft);
      const detailCtx = detail.getContext('2d')!;
      detailCtx.globalAlpha = 0.5;
      detailCtx.filter = `invert(1) blur(${Math.max(cell.faceWidth * 0.004, 1).toFixed(2)}px)`;
      detailCtx.drawImage(ctx.canvas, rx, ry, rw, rh, 0, 0, rw, rh);
      detailCtx.filter = 'none';
      detailCtx.globalAlpha = 1;
      through(detail, masks.plane('eyeZone'), 'hard-light', saturate(t.eyes.sharpen * 1.6));
    }
    if (built.has('teeth') && t.teeth.whiten && picture) {
      const teeth = masks.plane('teeth');
      for (let i = 0; i < count; i++) {
        const r = picture[i * 4] / 255;
        const g = picture[i * 4 + 1] / 255;
        const b = picture[i * 4 + 2] / 255;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        values[i] = teeth[i] * saturate(t.teeth.whiten * 1.4) * saturate((lum - 0.3) * 4) * (1 - saturate((chroma - 0.12) * 8));
      }
      if (upload(values, [0.5, 0.5, 0.5])) {
        draw('saturation', 0.7);
        draw('screen', 0.25);
      }
    }
  }

  // Makeup goes on top of the touched-up skin. Deeper skin takes blush as a see-through wash and a near-white
  // highlight in its own warm tone, so neither goes chalky. A highlight colour picked on purpose is left as chosen.
  const deep = saturate((0.62 - meanLuma) * 3.5);
  if (built.has('skin') && m.foundation.coverage) {
    // Foundation evens the colour toward its own but keeps nearly all of each pixel's lightness.
    const skin = scaled(masks.plane('skin'), m.foundation.coverage);
    const foundation = rgb(m.foundation.color);
    if (upload(skin, foundation)) {
      draw('color', 1);
      draw('source-over', 0.12);
    }
  }
  const blush = built.has('blush') ? masks.plane('blush') : undefined;
  if (built.has('contour') && m.contour.opacity) {
    // Contour is mixed toward the skin's own shadow, and gives way where the blush is strongest, as far as blush is worn.
    const contour = masks.plane('contour');
    const giveWay = 0.5 * saturate(m.blush.opacity / 0.3);
    for (let i = 0; i < count; i++) {
      values[i] = m.contour.opacity * smoothStep(0, 1, contour[i]) * (1 - (blush ? giveWay * smoothStep(0, 1, blush[i]) : 0));
    }
    paint(values, blend(rgb(m.contour.color), mean.map((c) => c * 0.62) as RGB, 0.3), 0.7);
  }
  if (blush && m.blush.opacity) {
    const color = rgb(m.blush.color);
    const flush = blend(color, withLuma([mean[0] * 1.12, mean[1] * 0.92, mean[2] * 0.9], luma(color)), 0.3);
    paint(scaled(blush, m.blush.opacity), flush, 0.2 + 0.3 * deep);
  }
  if (built.has('highlight') && m.highlight.opacity) {
    const color = rgb(m.highlight.color);
    const tint = Math.max(...color) - Math.min(...color);
    const sheen = blend(color, mean.map((c) => c + (1 - c) * 0.45) as RGB, deep * 0.8 * (1 - saturate(tint * 3)));
    // A sheen rather than paint: even at full strength the skin shows through it.
    solid(scaled(masks.plane('highlight'), m.highlight.opacity * 0.6, true), sheen, 'screen');
  }
  if (built.has('browSide')) paint(scaled(masks.plane('browSide'), m.browSides.opacity), rgb(m.browSides.color), 0.5);

  const shadow = m.eyeshadow;
  if (built.has('lid')) {
    const lid = masks.plane('lid');
    paint(scaled(lid, shadow.opacity, true), rgb(shadow.color), 0.5);
    if (built.has('crease')) paint(scaled(masks.plane('crease'), shadow.opacity * 0.9, true), rgb(shadow.color2), 0.55);
    if (shadow.shimmer) {
      // The lift is in the shadow's colour, so it goes with that colour. The sheen and glints have shimmer's own strength,
      // eased in so a light shimmer stays subtle.
      solid(scaled(lid, shadow.shimmer * shadow.opacity, true), rgb(shadow.color).map((c) => c * 0.18) as RGB, 'lighter');
      const amount = 0.6 * shadow.shimmer ** (4 / 3);
      if (built.has('lidSheen') && picture) {
        // A satin sheen in the shadow's own colour that brightens the parts of the lid already catching the light, most
        // across its rounded middle, and glints of the pigment there.
        const sheen = masks.plane('lidSheen');
        const shine = blend(rgb(shadow.color), [1, 1, 1], 0.6);
        const light = litLid(sized, lid, picture);
        for (let i = 0; i < count; i++) values[i] = smoothStep(0, 1, lid[i]) * (0.35 * sheen[i] + 0.65 * light[i]) * amount * 0.45;
        solid(values, shine, 'screen');
        const point = (index: number) => align(cell, points[index * 3], points[index * 3 + 1]);
        const nose = point(REGIONS.noseTip);
        const [right, left] = EYE_MESH.map((eye) => point(eye.inner));
        sparkle(ctx, {
          cell, sized, lid, light, sheen, ink: rgb(shadow.color), amount: amount * fade,
          anchor: { x: (right.x + left.x) / 2, y: (right.y + left.y) / 2 },
          pose: [nose.x / cell.faceWidth, nose.y / cell.faceWidth, cell.roll],
        });
      }
    }
  }
  if (built.has('innerCorner')) {
    // A highlight there brightens as well as tints, as much as its colour is light.
    const color = rgb(shadow.innerColor);
    paint(scaled(masks.plane('innerCorner'), shadow.innerAmount, true), color, 0.5);
    solid(scaled(masks.plane('innerCorner'), shadow.innerAmount * 0.6 * luma(color), true), color, 'screen');
  }
  if (built.has('outerCorner')) paint(scaled(masks.plane('outerCorner'), shadow.cornerAmount, true), rgb(shadow.cornerColor), 0.55);

  // The masks are soft at their edges, so thin shapes never reach full strength; a boost makes liner and lashes solid inside.
  if (built.has('waterline')) solid(scaled(masks.plane('waterline'), m.waterline.opacity, false, 1.5), rgb(m.waterline.color));
  if (built.has('liner')) solid(scaled(masks.plane('liner'), m.eyeliner.opacity, false, 1.8), rgb(m.eyeliner.color));
  if (built.has('lashes')) solid(scaled(masks.plane('lashes'), m.lashes.opacity, false, 2), rgb(m.lashes.color));
  if (built.has('lowerLashes')) solid(scaled(masks.plane('lowerLashes'), m.lowerLashes.opacity, false, 2), rgb(m.lowerLashes.color));
  if (built.has('brows')) paint(scaled(masks.plane('brows'), m.brows.opacity), rgb(m.brows.color), 0.5);

  const lips = m.lips;
  const finish = choices.finish.indexOf(lips.finish);
  const [depth, glossy] = [[0.5, 0], [0.4, 0.35], [0.35, 1], [0.3, 0.6]][Math.max(finish, 0)];
  if (built.has('lips') && lips.opacity) {
    let ink = rgb(lips.color);
    if (lips.finish === 'metallic') ink = blend(ink, withLuma(ink, luma(ink) + 0.25), 0.6);
    const lipMask = masks.plane('lips');
    const full = built.has('lipFull') ? masks.plane('lipFull') : undefined;
    for (let i = 0; i < count; i++) values[i] = lips.opacity * (lipMask[i] + (full ? full[i] * lips.fullness : 0));
    paint(values, ink, depth);
    if (lips.finish === 'metallic') {
      const glitter = glitterFor(sized);
      for (let i = 0; i < count; i++) values[i] = glitter[i] * 0.4 * lips.opacity * lipMask[i];
      solid(values, [1, 1, 1], 'lighter');
    }
  }
  if (built.has('lipLine')) paint(scaled(masks.plane('lipLine'), lips.liner), rgb(lips.linerColor ?? linerColor(lips.color)), 0.6);
  if (built.has('lipGloss')) solid(scaled(masks.plane('lipGloss'), saturate(lips.gloss * glossy) * 0.7), [1, 1, 1], 'screen');
}

type Entry = {
  output: HTMLCanvasElement;
  source: TexImageSource;
  version?: FrameSource['version'];
  signature?: string;
  frame?: FrameSource;
  faces?: Point[][];
  // Whether the frame painted last had any pixel that wasn't opaque.
  seeThrough?: boolean;
  used?: boolean;
};

let paintVersion = 0;
const MAX_INFERENCE_SIDE = 384;

// Camera feeds and canvases made without alpha, like the preview's video frames, are never see-through.
function opaque(source: TexImageSource) {
  return source instanceof HTMLVideoElement
    || ('getContext' in source && (source as HTMLCanvasElement).getContext('2d')?.getContextAttributes?.().alpha === false);
}

// Makes the partly see-through pixels of a picture opaque in their own colours, which getImageData gives unpremultiplied.
// Clear pixels have no colour, so they stay clear and the skin sampling leaves them out. Returns whether any pixel wasn't
// opaque.
function makeOpaque(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const pixels = ctx.getImageData(0, 0, width, height);
  const data = pixels.data;
  let partly = false;
  let clear = false;
  for (let k = 3; k < data.length; k += 4) {
    if (data[k] === 255) continue;
    if (data[k]) {
      data[k] = 255;
      partly = true;
    } else {
      clear = true;
    }
  }
  if (partly) ctx.putImageData(pixels, 0, 0);
  return partly || clear;
}

/** Landmarks belong to a single source frame, never to a time window around it. */
export class MakeupFrames {
  private entries = new Map<string, Entry>();
  private sample?: HTMLCanvasElement;
  private reported = false;

  constructor(private readonly onError?: (error: unknown) => void) {}

  apply(key: string, frame: FrameSource, makeup: Makeup | undefined): FrameSource {
    if (!tracker || !makeup) return frame;
    const paint = toFaceLook(makeup);
    if (!paint || !activeLook(paint)) return frame;
    const input = frame.source;
    if (input instanceof ImageData) return frame;
    try {
      const [width, height] = input instanceof HTMLVideoElement ? [input.videoWidth, input.videoHeight]
        : input instanceof HTMLImageElement ? [input.naturalWidth, input.naturalHeight]
          : 'displayWidth' in input ? [input.displayWidth, input.displayHeight] : [input.width, input.height];
      if (!width || !height) return frame;
      let entry = this.entries.get(key);
      if (!entry || entry.source !== input || entry.output.width !== width || entry.output.height !== height) {
        entry = { output: entry?.output ?? document.createElement('canvas'), source: input };
        if (entry.output.width !== width) entry.output.width = width;
        if (entry.output.height !== height) entry.output.height = height;
        this.entries.set(key, entry);
      }
      entry.used = true;
      const signature = JSON.stringify(paint);
      if (entry.version === frame.version && entry.signature === signature && entry.frame) {
        return { ...frame, ...entry.frame };
      }

      // A live <video> can advance during detection. Sample the snapshot we will paint, not the feed twice.
      const output = entry.output;
      const ctx = output.getContext('2d')!;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(input, 0, 0, width, height);
      if (entry.version !== frame.version || input instanceof HTMLVideoElement) {
        const sample = this.sample ??= document.createElement('canvas');
        const scale = Math.min(1, MAX_INFERENCE_SIDE / Math.max(width, height));
        const sw = Math.max(1, Math.round(width * scale));
        const sh = Math.max(1, Math.round(height * scale));
        if (sample.width !== sw || sample.height !== sh) {
          sample.width = sw;
          sample.height = sh;
        }
        const small = sample.getContext('2d')!;
        small.clearRect(0, 0, sw, sh);
        small.drawImage(output, 0, 0, sw, sh);
        entry.faces = tracker.detect(sample).faceLandmarks;
      }
      if (entry.faces?.length) {
        scaleLook(paint);
        const faces = paint.who === 'main' ? [mainFace(entry.faces)] : entry.faces;
        // Blend modes mix paint with what is under it, alpha included, so on a see-through picture it would come out the
        // wrong colour and fill in the clear parts. Such a picture is painted as an opaque copy and then given its own alpha
        // back. A frame found to be opaque isn't read back again when only the look changes.
        const seeThrough = entry.seeThrough = !opaque(input)
          && (entry.version !== frame.version || entry.seeThrough !== false) && makeOpaque(ctx, width, height);
        for (const face of faces) paintMakeup(ctx, face, paint);
        if (seeThrough) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = 'destination-in';
          ctx.drawImage(input, 0, 0, width, height);
          ctx.restore();
        }
        entry.frame = { source: output, version: `makeup:${++paintVersion}` };
      } else {
        entry.frame = { source: input, version: frame.version };
      }
      entry.version = frame.version;
      entry.signature = signature;
      return { ...frame, ...entry.frame };
    } catch (error) {
      this.entries.delete(key);
      if (!this.onError) throw error;
      if (!this.reported) this.onError(error);
      this.reported = true;
      return frame;
    }
  }

  sweep() {
    for (const [key, entry] of this.entries) {
      if (entry.used) entry.used = false;
      else this.entries.delete(key);
    }
  }
}
