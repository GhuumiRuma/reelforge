import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { Makeup } from '../lib/magicMirror';
import { hasMakeup, MAKEUP_FEATURES } from '../lib/magicMirror';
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
      { baseOptions: { modelAssetPath: model, delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 1 },
    );
  })().catch((error) => {
    loading = undefined;
    throw new Error('MagicMirror could not load its face tracker. Try again on this device or turn MagicMirror off.', { cause: error });
  });
}

const OUTER_LIP = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const INNER_LIP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
const EYES = [
  { lid: [33, 246, 161, 160, 159, 158, 157, 173, 133], brow: [70, 63, 105, 66, 107], cheek: 50, side: 234 },
  { lid: [263, 466, 388, 387, 386, 385, 384, 398, 362], brow: [300, 293, 334, 296, 336], cheek: 280, side: 454 },
];

type Point = Pick<NormalizedLandmark, 'x' | 'y'>;

function paintMakeup(ctx: CanvasRenderingContext2D, points: Point[], makeup: Makeup) {
  const { width, height } = ctx.canvas;
  const at = (index: number) => ({ x: points[index].x * width, y: points[index].y * height });
  const path = (points: Point[]) => {
    ctx.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.closePath();
  };
  ctx.globalCompositeOperation = 'source-atop';
  if (makeup.lips.amount) {
    ctx.beginPath();
    path(OUTER_LIP.map(at));
    path(INNER_LIP.map(at));
    ctx.fillStyle = makeup.lips.color;
    ctx.globalAlpha = makeup.lips.amount * 0.72;
    ctx.fill('evenodd');
  }
  for (const { lid, brow, cheek, side } of EYES) {
    if (makeup.eyeshadow.amount) {
      const top = brow.map((index, i) => {
        const eye = at(lid[i * 2]);
        const above = at(index);
        const amount = i === 0 || i === 4 ? 0.15 : 0.52;
        return { x: eye.x + (above.x - eye.x) * amount, y: eye.y + (above.y - eye.y) * amount };
      });
      ctx.beginPath();
      path([...lid.map(at), ...top.reverse()]);
      ctx.fillStyle = makeup.eyeshadow.color;
      ctx.globalAlpha = makeup.eyeshadow.amount * 0.58;
      ctx.fill();
    }
    if (makeup.blush.amount) {
      const center = at(cheek);
      const edge = at(side);
      const radius = Math.hypot(center.x - edge.x, center.y - edge.y) * 0.95;
      if (radius < 1) continue;
      const tint = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius);
      tint.addColorStop(0, makeup.blush.color);
      tint.addColorStop(1, `${makeup.blush.color}00`);
      ctx.globalAlpha = makeup.blush.amount * 0.68;
      ctx.fillStyle = tint;
      ctx.fillRect(center.x - radius, center.y - radius, radius * 2, radius * 2);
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
  face?: Point[];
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
    if (!tracker || !hasMakeup(makeup)) return frame;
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
      const signature = MAKEUP_FEATURES.map((part) => `${makeup[part].color}/${makeup[part].amount}`).join(':');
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
          entry.face = tracker.detect(sample).faceLandmarks[0];
          entry.sampledAt = time;
        }
      } else if (entry.signature === signature && entry.frame) {
        return { ...frame, ...entry.frame };
      }
      entry.version = frame.version;
      entry.signature = signature;
      entry.frame = { source: frame.source, version: frame.version };
      if (entry.face?.length) {
        const output = entry.output;
        if (output.width !== width || output.height !== height) {
          output.width = width;
          output.height = height;
        }
        const ctx = output.getContext('2d')!;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(input, 0, 0, width, height);
        paintMakeup(ctx, entry.face, makeup);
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
