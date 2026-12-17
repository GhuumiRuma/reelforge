import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import { toFaceLook, type Makeup } from '../lib/magicMirror';
import { activeLook, linerColor, type FaceLook } from '../lib/faceLook';
import { clamp } from '../lib/util';
import type { FrameSource } from './scene';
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
  {
    lid: [33, 246, 161, 160, 159, 158, 157, 173, 133], lowerLid: [133, 155, 154, 153, 145, 144, 163, 7, 33],
    brow: [70, 63, 105, 66, 107], lowerBrow: [46, 53, 52, 65, 55], cheek: 50, side: 234,
  },
  {
    lid: [263, 466, 388, 387, 386, 385, 384, 398, 362], lowerLid: [362, 382, 381, 380, 374, 373, 390, 249, 263],
    brow: [300, 293, 334, 296, 336], lowerBrow: [276, 283, 282, 295, 285], cheek: 280, side: 454,
  },
];

type Point = Pick<NormalizedLandmark, 'x' | 'y'>;

function closedPath(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.closePath();
}

function lipPath(ctx: CanvasRenderingContext2D, points: Point[]) {
  const start = mix(points[points.length - 1], points[0], 0.5);
  ctx.moveTo(start.x, start.y);
  points.forEach((point, i) => {
    const end = mix(point, points[(i + 1) % points.length], 0.5);
    ctx.quadraticCurveTo(point.x, point.y, end.x, end.y);
  });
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
  if (!alpha) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) {
    const end = mix(points[i], points[i + 1], 0.5);
    ctx.quadraticCurveTo(points[i].x, points[i].y, end.x, end.y);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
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
    const inner = INNER_LIP.map(at);
    // Grow each lip from its own inner edge rather than stretching the entire mouth when it opens.
    const outer = OUTER_LIP.map((index, i) => mix(inner[i], at(index), 1 + lips.fullness * 0.35));
    ctx.beginPath();
    lipPath(ctx, outer);
    lipPath(ctx, inner);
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
    if (lips.liner) {
      ctx.beginPath();
      lipPath(ctx, outer);
      ctx.strokeStyle = lips.linerColor ?? linerColor(lips.color);
      ctx.globalAlpha = lips.liner;
      ctx.lineWidth = strokeWidth(0.006);
      ctx.stroke();
    }
  }
  const eyes = EYES.map((eye) => {
    const outer = at(eye.lid[0]);
    const inner = at(eye.lid[8]);
    return { ...eye, outer, inner, span: Math.hypot(outer.x - inner.x, outer.y - inner.y) };
  });
  const widest = Math.max(...eyes.map((eye) => eye.span));
  for (const { lid, brow, lowerBrow, cheek, side, lowerLid, outer, inner, span } of eyes) {
    // A profile can still return a mesh for the hidden eye. Fade it as its projected width collapses.
    const visible = widest ? clamp((span / widest - 0.55) / 0.25, 0, 1) : 0;
    if (!visible) continue;
    const upperMid = at(lid[4]);
    const lowerMid = at(lowerLid[4]);
    const gap = Math.hypot(upperMid.x - lowerMid.x, upperMid.y - lowerMid.y);
    const open = clamp((gap / span - 0.07) / 0.2, 0, 1);
    const arch = brow.map((index, i) => mix(at(index), at(lowerBrow[i]), 0.5));
    const under = [...lowerLid, ...(cheek === 50 ? [130, 226, 31, 228, 229, 230, 231, 232, 233] : [359, 446, 261, 448, 449, 450, 451, 452, 453])];
    filterRegion(under, blur(0.008), touch.underEyes.smooth * visible);
    filterRegion(under, 'brightness(135%)', touch.underEyes.brighten * visible);
    filterRegion([...lid, ...lowerLid], 'brightness(125%) saturate(65%)', touch.eyes.brighten * visible * open);
    filterRegion([...lid, ...lowerLid], 'contrast(145%)', touch.eyes.sharpen * visible * open);
    const shadow = makeup.eyeshadow;
    if (shadow.opacity || shadow.shimmer || shadow.innerAmount || shadow.cornerAmount) {
      const top = lowerBrow.map((index, i) => {
        const eye = at(lid[i * 2]);
        const above = at(index);
        return mix(eye, above, (i === 0 || i === 4 ? 0.15 : 0.52) * (0.5 + shadow.spread));
      });
      ctx.beginPath();
      closedPath(ctx, [...lid.map(at), ...top.slice().reverse()]);
      const shade = ctx.createLinearGradient(upperMid.x, upperMid.y, top[2].x, top[2].y);
      shade.addColorStop(0, shadow.color);
      shade.addColorStop(0.6, shadow.color2);
      shade.addColorStop(1, `${shadow.color2}00`);
      ctx.fillStyle = shade;
      ctx.globalAlpha = shadow.opacity * 0.58 * visible;
      ctx.fill();
      ctx.save();
      ctx.clip();
      if (shadow.shimmer) paintSoftBlend(ctx, mix(upperMid, top[2], 0.5), faceWidth * 0.04, '#ffffff', shadow.shimmer * visible);
      if (shadow.innerAmount) paintSoftBlend(ctx, inner, faceWidth * 0.07, shadow.innerColor, shadow.innerAmount * visible);
      if (shadow.cornerAmount) paintSoftBlend(ctx, outer, faceWidth * 0.08, shadow.cornerColor, shadow.cornerAmount * visible);
      ctx.restore();
    }
    if (makeup.browSides.opacity) {
      paintStroke(ctx, arch.slice(0, 3), makeup.browSides.color, makeup.browSides.opacity * 0.8 * visible, strokeWidth(0.016));
    }
    if (makeup.brows.opacity) {
      paintStroke(ctx, arch, makeup.brows.color, makeup.brows.opacity * 0.8 * visible, strokeWidth(0.004 + makeup.brows.thickness * 0.016));
    }
    const liner = makeup.eyeliner;
    if (liner.opacity) {
      const line = lid.map(at);
      if (liner.wing) line.unshift(mix(line[0], mix(at(side), at(brow[0]), 0.25 + liner.wingAngle * 0.75), liner.wing * 0.6));
      paintStroke(ctx, line, liner.color, liner.opacity * 0.8 * visible, strokeWidth(0.002 + liner.thickness * 0.02));
    }
    const water = makeup.waterline;
    if (water.opacity && water.length) {
      const line = lowerLid.map(at).reverse();
      const end = water.length * (line.length - 1);
      const path = line.slice(0, Math.floor(end) + 1);
      if (end % 1) path.push(mix(path[path.length - 1], line[path.length], end % 1));
      paintStroke(ctx, path, water.color, water.opacity * 0.55 * visible * open, strokeWidth(0.006));
    }
    for (const upper of [true, false]) {
      const lashes = upper ? makeup.lashes : makeup.lowerLashes;
      const opacity = lashes.opacity * visible * (upper ? 1 : open);
      if (!opacity) continue;
      const line = (upper ? lid : lowerLid).map(at);
      paintStroke(ctx, line, lashes.color, opacity * (upper ? 0.65 : 0.35), strokeWidth(upper ? 0.007 : 0.004));
      if (!lashes.length) continue;
      const style = upper ? makeup.lashes.style : 'natural';
      const count = style === 'volume' ? 24 : 14;
      const dx = outer.x - inner.x;
      const dy = outer.y - inner.y;
      const direction = (cheek === 50 ? -1 : 1) * (upper ? 1 : -1);
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const j = Math.floor(t * 8);
        const base = mix(line[j], line[j + 1], t * 8 - j);
        const weight = style === 'cat' ? 1.6 - t : style === 'doll' ? 0.5 + Math.sin(t * Math.PI)
          : style === 'wispy' ? (i % 2 ? 0.5 : 1.4) : 1;
        // Fan along the eye's own axes, tapering at both corners even when the head tilts.
        const length = lashes.length * weight * (upper ? 0.35 : 0.17) * Math.sin(t * Math.PI);
        const fan = (upper ? 1 - t : t) - 0.3;
        const tip = { x: base.x + (dy * direction + dx * fan) * length, y: base.y + (-dx * direction + dy * fan) * length };
        paintStroke(ctx, [base, tip], lashes.color, opacity * 0.8, strokeWidth(0.0025));
      }
    }
    if (makeup.blush.opacity) {
      const center = mix(at(cheek), at(lid[4]), makeup.blush.lift - 0.5);
      const edge = at(side);
      const radius = Math.hypot(at(cheek).x - edge.x, at(cheek).y - edge.y) * (0.45 + makeup.blush.size);
      if (radius < 1) continue;
      paintSoftBlend(ctx, center, radius, makeup.blush.color, makeup.blush.opacity * 0.68 * visible);
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

type Entry = {
  output: HTMLCanvasElement;
  source: TexImageSource;
  version?: FrameSource['version'];
  signature?: string;
  frame?: FrameSource;
  faces?: Point[][];
  used?: boolean;
};

let paintVersion = 0;
const MAX_INFERENCE_SIDE = 384;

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
        for (const face of faces) paintMakeup(ctx, face, paint);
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
