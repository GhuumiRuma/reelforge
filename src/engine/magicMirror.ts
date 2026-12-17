import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import { toFaceLook, type Makeup } from '../lib/magicMirror';
import { activeLook, linerColor, type FaceLook } from '../lib/faceLook';
import loader from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import binary from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';
import fallbackLoader from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js?url';
import fallbackBinary from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm?url';
import model from '../../node_modules/ptmaker-vision-models/face_landmarker.task?url';

let tracker: FaceLandmarker | undefined;
let loading: Promise<void> | undefined;

export function makeupReady() {
  return !!tracker;
}

export function prepareMakeup(): Promise<void> {
  return loading ??= (async () => {
    const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const simd = await FilesetResolver.isSimdSupported();
    tracker = await FaceLandmarker.createFromOptions(
      { wasmLoaderPath: simd ? loader : fallbackLoader, wasmBinaryPath: simd ? binary : fallbackBinary },
      { baseOptions: { modelAssetPath: model, delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 4 },
    );
  })().catch((error) => {
    loading = undefined;
    throw new Error('MagicMirror could not load its face tracker. Try again on this device or turn MagicMirror off.', { cause: error });
  });
}

const OUTER_LIP = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const INNER_LIP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
  152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
const EYES = [
  { lid: [33, 246, 161, 160, 159, 158, 157, 173, 133], brow: [70, 63, 105, 66, 107], cheek: 50, side: 234, lowerLid: [133, 155, 154, 153, 145, 144, 163, 7, 33] },
  { lid: [263, 466, 388, 387, 386, 385, 384, 398, 362], brow: [300, 293, 334, 296, 336], cheek: 280, side: 454, lowerLid: [362, 382, 381, 380, 374, 373, 390, 249, 263] },
];

type Point = Pick<NormalizedLandmark, 'x' | 'y'>;

function closedPath(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.closePath();
}

function paintSoftBlend(ctx: CanvasRenderingContext2D, center: Point, radius: number, color: string, alpha: number) {
  const tint = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius);
  tint.addColorStop(0, color);
  tint.addColorStop(1, `${color}00`);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = tint;
  ctx.fillRect(center.x - radius, center.y - radius, radius * 2, radius * 2);
}

function paintStroke(ctx: CanvasRenderingContext2D, points: Point[], color: string, alpha: number, width: number) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

function mix(a: Point, b: Point, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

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

function paintMakeup(ctx: CanvasRenderingContext2D, points: Point[], look: FaceLook) {
  const { makeup, touchUp: touch } = look;
  const { width, height } = ctx.canvas;
  const at = (index: number) => ({ x: points[index].x * width, y: points[index].y * height });
  const leftFace = at(234);
  const rightFace = at(454);
  const faceWidth = Math.hypot(leftFace.x - rightFace.x, leftFace.y - rightFace.y);
  const strokeWidth = (fraction: number) => Math.max(0.5, faceWidth * fraction);
  const average = (indices: number[]) => {
    const values = indices.map(at);
    return {
      x: values.reduce((total, value) => total + value.x, 0) / values.length,
      y: values.reduce((total, value) => total + value.y, 0) / values.length,
    };
  };
  const bounds = (indices: number[]) => {
    const values = indices.map(at);
    return {
      minX: Math.min(...values.map((point) => point.x)),
      maxX: Math.max(...values.map((point) => point.x)),
      minY: Math.min(...values.map((point) => point.y)),
      maxY: Math.max(...values.map((point) => point.y)),
    };
  };
  ctx.globalCompositeOperation = 'source-atop';
  const filterRegion = (indices: number[], filter: string, alpha: number, skin = false) => {
    if (!alpha) return;
    const box = bounds(indices);
    const pad = Math.ceil(faceWidth * 0.04);
    const x = box.minX - pad;
    const y = box.minY - pad;
    const w = box.maxX - x + pad;
    const h = box.maxY - y + pad;
    ctx.save();
    ctx.beginPath();
    closedPath(ctx, indices.map(at));
    if (skin) {
      closedPath(ctx, OUTER_LIP.map(at));
      for (const eye of EYES) closedPath(ctx, [...eye.lid, ...eye.lowerLid].map(at));
    }
    ctx.clip('evenodd');
    ctx.filter = filter;
    ctx.globalAlpha = alpha;
    ctx.drawImage(ctx.canvas, x, y, w, h, x, y, w, h);
    ctx.restore();
  };
  const blur = (size: number) => `blur(${strokeWidth(size)}px)`;
  filterRegion(FACE_OVAL, blur(0.009), touch.smoothing.amount * (1 - touch.smoothing.texture * 0.8), true);
  filterRegion(FACE_OVAL, `${blur(0.015)} saturate(65%)`, touch.tone.amount * 0.6, true);
  filterRegion(FACE_OVAL, `${blur(0.02)} brightness(140%)`, touch.glow.amount * 0.45, true);
  filterRegion(FACE_OVAL, 'contrast(78%) brightness(98%)', touch.shine.amount, true);
  if (touch.warmth.amount) {
    filterRegion(FACE_OVAL, `sepia(45%) hue-rotate(${touch.warmth.amount > 0 ? -10 : 180}deg)`, Math.abs(touch.warmth.amount), true);
  }
  filterRegion(INNER_LIP, 'saturate(20%) brightness(125%)', touch.teeth.whiten);
  if (makeup.foundation.coverage) {
    const face = bounds([0, 5, 9, 13, 16, 17, 78, 152, 234, 454]);
    const radiusX = (face.maxX - face.minX) * 0.55;
    const radiusY = (face.maxY - face.minY) * 0.58;
    const center = { x: (face.minX + face.maxX) / 2, y: (face.minY + face.maxY) / 2 };
    ctx.save();
    ctx.beginPath();
    closedPath(ctx, FACE_OVAL.map(at));
    ctx.clip();
    ctx.translate(center.x, center.y);
    ctx.scale(radiusX, radiusY);
    const tint = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    tint.addColorStop(0, makeup.foundation.color);
    tint.addColorStop(1, `${makeup.foundation.color}00`);
    ctx.globalAlpha = makeup.foundation.coverage * 0.3;
    ctx.fillStyle = tint;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  if (makeup.contour.opacity) {
    for (const { cheek, side } of EYES) {
      const center = at(cheek);
      const edge = at(side);
      const radius = Math.hypot(center.x - edge.x, center.y - edge.y) * 0.85;
      if (radius < 1) continue;
      paintSoftBlend(ctx, center, radius, makeup.contour.color, makeup.contour.opacity * 0.65);
    }
  }
  if (makeup.highlight.opacity) {
    const forehead = average([10, 151, 9]);
    const nose = average([168, 6, 4, 1]);
    const lipTop = average([61, 291, 0]);
    const highlightColor = makeup.highlight.color;
    const radius = faceWidth * (0.4 + makeup.highlight.softness);
    paintSoftBlend(ctx, forehead, radius * 0.18, highlightColor, makeup.highlight.opacity * 0.42);
    paintSoftBlend(ctx, nose, radius * 0.12, highlightColor, makeup.highlight.opacity * 0.5);
    paintSoftBlend(ctx, lipTop, radius * 0.14, highlightColor, makeup.highlight.opacity * 0.45);
  }
  const lips = makeup.lips;
  if (lips.opacity || lips.liner || lips.gloss) {
    const center = average([13, 14]);
    const outer = OUTER_LIP.map((i) => mix(center, at(i), 1 + lips.fullness * 0.12));
    ctx.beginPath();
    closedPath(ctx, outer);
    closedPath(ctx, INNER_LIP.map(at));
    ctx.fillStyle = lips.color;
    ctx.globalAlpha = lips.opacity * (lips.finish === 'matte' ? 0.9 : 0.72);
    ctx.fill('evenodd');
    if (lips.gloss && lips.finish !== 'matte') {
      ctx.save();
      ctx.clip('evenodd');
      const shine = lips.finish === 'satin' ? 0.35 : 0.85;
      paintSoftBlend(ctx, average([14, 17]), faceWidth * 0.055, '#ffffff', lips.gloss * shine);
      if (lips.finish === 'metallic') paintSoftBlend(ctx, at(0), faceWidth * 0.1, '#ffeac2', lips.gloss);
      ctx.restore();
    }
    if (lips.liner) paintStroke(ctx, [...outer, outer[0]], lips.linerColor ?? linerColor(lips.color), lips.liner, strokeWidth(0.006));
  }
  for (const { lid, brow, cheek, side, lowerLid } of EYES) {
    const under = [...lowerLid, ...(cheek === 50 ? [130, 226, 31, 228, 229, 230, 231, 232, 233] : [359, 446, 261, 448, 449, 450, 451, 452, 453])];
    filterRegion(under, blur(0.008), touch.underEyes.smooth);
    filterRegion(under, 'brightness(135%)', touch.underEyes.brighten);
    filterRegion([...lid, ...lowerLid], 'brightness(125%) saturate(65%)', touch.eyes.brighten);
    filterRegion([...lid, ...lowerLid], 'contrast(145%)', touch.eyes.sharpen);
    const shadow = makeup.eyeshadow;
    if (shadow.opacity || shadow.shimmer || shadow.innerAmount || shadow.cornerAmount) {
      const top = brow.map((index, i) => {
        const eye = at(lid[i * 2]);
        const above = at(index);
        return mix(eye, above, (i === 0 || i === 4 ? 0.15 : 0.52) * (0.5 + shadow.spread));
      });
      ctx.beginPath();
      closedPath(ctx, [...lid.map(at), ...top.slice().reverse()]);
      ctx.fillStyle = shadow.color;
      ctx.globalAlpha = shadow.opacity * 0.58;
      ctx.fill();
      ctx.save();
      ctx.clip();
      if (shadow.color2 !== shadow.color) paintStroke(ctx, top, shadow.color2, shadow.opacity * 0.7, strokeWidth(0.03));
      if (shadow.shimmer) paintSoftBlend(ctx, mix(at(lid[4]), top[2], 0.5), faceWidth * 0.04, '#ffffff', shadow.shimmer);
      if (shadow.innerAmount) paintSoftBlend(ctx, at(lid[8]), faceWidth * 0.07, shadow.innerColor, shadow.innerAmount);
      if (shadow.cornerAmount) paintSoftBlend(ctx, at(lid[0]), faceWidth * 0.08, shadow.cornerColor, shadow.cornerAmount);
      ctx.restore();
    }
    if (makeup.browSides.opacity) {
      paintStroke(ctx, brow.map(at), makeup.browSides.color, makeup.browSides.opacity * 0.8, strokeWidth(0.016));
    }
    if (makeup.brows.opacity) {
      paintStroke(ctx, brow.map(at), makeup.brows.color, makeup.brows.opacity * 0.8, strokeWidth(0.004 + makeup.brows.thickness * 0.016));
    }
    const liner = makeup.eyeliner;
    if (liner.opacity) {
      const line = lid.map(at);
      if (liner.wing) line.unshift(mix(line[0], mix(at(side), at(brow[0]), 0.25 + liner.wingAngle * 0.75), liner.wing * 0.6));
      paintStroke(ctx, line, liner.color, liner.opacity * 0.8, strokeWidth(0.002 + liner.thickness * 0.02));
    }
    const water = makeup.waterline;
    if (water.opacity && water.length) {
      const line = lowerLid.map(at).reverse();
      const end = water.length * (line.length - 1);
      const path = line.slice(0, Math.floor(end) + 1);
      if (end % 1) path.push(mix(path[path.length - 1], line[path.length], end % 1));
      paintStroke(ctx, path, water.color, water.opacity * 0.7, strokeWidth(0.007));
    }
    for (const upper of [true, false]) {
      const lashes = upper ? makeup.lashes : makeup.lowerLashes;
      if (!lashes.opacity) continue;
      const line = (upper ? lid : lowerLid).map(at);
      paintStroke(ctx, line, lashes.color, lashes.opacity * (upper ? 0.9 : 0.75), strokeWidth(upper ? 0.009 : 0.007));
      if (!lashes.length) continue;
      const style = upper ? makeup.lashes.style : 'natural';
      const count = style === 'volume' ? 24 : 14;
      for (let i = 0; i < count; i++) {
        const t = i / count;
        const j = Math.floor(t * 8);
        const base = mix(line[j], line[j + 1], t * 8 - j);
        const weight = style === 'cat' ? 1.6 - t : style === 'doll' ? 0.5 + Math.sin(t * Math.PI)
          : style === 'wispy' ? (i % 2 ? 0.5 : 1.4) : 1;
        const tip = mix(base, upper ? at(brow[Math.round(t * 4)]) : at(cheek), lashes.length * weight * (upper ? 0.65 : 0.28));
        paintStroke(ctx, [base, tip], lashes.color, lashes.opacity, strokeWidth(0.003));
      }
    }
    if (makeup.blush.opacity) {
      const center = mix(at(cheek), at(lid[4]), makeup.blush.lift - 0.5);
      const edge = at(side);
      const radius = Math.hypot(at(cheek).x - edge.x, at(cheek).y - edge.y) * (0.45 + makeup.blush.size);
      if (radius < 1) continue;
      paintSoftBlend(ctx, center, radius, makeup.blush.color, makeup.blush.opacity * 0.68);
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

type Frame = { source: TexImageSource; version: number | string };
type Entry = {
  output: HTMLCanvasElement;
  source?: TexImageSource;
  version?: Frame['version'];
  signature?: string;
  frame?: Frame;
  sampledAt?: number;
  faces?: Point[][];
  used?: boolean;
};

let paintVersion = 0;
const MAX_INFERENCE_SIDE = 384;

/** Reuses still results and bounds live inference rate; offline renders track each decoded frame. */
export class MakeupFrames {
  private entries = new Map<string, Entry>();
  private sample?: HTMLCanvasElement;
  private reported = false;

  constructor(private readonly onError?: (error: unknown) => void) {}

  apply<T extends Frame>(key: string, frame: T, makeup: Makeup | undefined, time?: number): T {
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
      if (!entry || entry.source !== input) {
        entry = { output: entry?.output ?? document.createElement('canvas'), source: input };
        this.entries.set(key, entry);
      }
      entry.used = true;
      const signature = JSON.stringify(paint);
      if (entry.version !== frame.version) {
        const step = time !== undefined && entry.sampledAt !== undefined ? time - entry.sampledAt : Infinity;
        if (step < 0 || step >= 0.08) {
          const sample = this.sample ??= document.createElement('canvas');
          const scale = Math.min(1, MAX_INFERENCE_SIDE / Math.max(width, height));
          const sw = Math.max(1, Math.round(width * scale));
          const sh = Math.max(1, Math.round(height * scale));
          if (sample.width !== sw || sample.height !== sh) {
            sample.width = sw;
            sample.height = sh;
          }
          const ctx = sample.getContext('2d')!;
          ctx.clearRect(0, 0, sw, sh);
          ctx.drawImage(input, 0, 0, sw, sh);
          entry.faces = tracker.detect(sample).faceLandmarks;
          entry.sampledAt = time;
        }
      } else if (entry.signature === signature && entry.frame) {
        return { ...frame, ...entry.frame };
      }
      entry.version = frame.version;
      entry.signature = signature;
      entry.frame = { source: frame.source, version: frame.version };
      if (entry.faces?.length) {
        const output = entry.output;
        if (output.width !== width || output.height !== height) {
          output.width = width;
          output.height = height;
        }
        const ctx = output.getContext('2d')!;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(input, 0, 0, width, height);
        scaleLook(paint);
        const faces = paint.who === 'main' ? [mainFace(entry.faces)] : entry.faces;
        for (const face of faces) paintMakeup(ctx, face, paint);
        entry.frame = { source: output, version: `makeup:${++paintVersion}` };
      }
      return { ...frame, ...entry.frame };
    } catch (error) {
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
