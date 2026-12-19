/**
 * Still-image and animated-GIF capture from a local video source.
 *
 * GIFs are deliberately bounded to keep mobile memory and main-thread work predictable. Each frame
 * has a local palette so changing video colors do not collapse into an early frame's color range.
 */
import { throwIfAborted } from '../lib/shared/abort';
import { cropPixels, type CropRect } from '../lib/editor/clip';
import { canvasToBlob, loadVideoElement, seekElement } from '../lib/media';
import { ClipError } from './export/clip';

const GIF_MAX_SECONDS = 8;
const GIF_FPS = 10;
const GIF_MAX_EDGE = 480;
const IMAGE_MAX_EDGE = 1920;

export interface CaptureJob {
  name: string;
  crop?: CropRect;
  signal?: AbortSignal;
}

export interface CaptureResult {
  file: File;
  width: number;
  height: number;
  duration: number;
  poster: Blob | null;
}

function cancelled(signal?: AbortSignal): void {
  throwIfAborted(signal);
}

function frameBox(video: HTMLVideoElement, crop?: CropRect, maxEdge = Infinity) {
  const pixels = crop ? cropPixels(crop, video.videoWidth, video.videoHeight) : null;
  const sourceWidth = pixels?.width ?? video.videoWidth;
  const sourceHeight = pixels?.height ?? video.videoHeight;
  if (!sourceWidth || !sourceHeight) throw new ClipError('This file has no picture to capture.');
  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  return {
    sx: pixels?.left ?? 0,
    sy: pixels?.top ?? 0,
    sw: sourceWidth,
    sh: sourceHeight,
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

function makeFrameCanvas(video: HTMLVideoElement, crop?: CropRect, maxEdge = Infinity) {
  const box = frameBox(video, crop, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = box.width;
  canvas.height = box.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new ClipError('This phone could not open an image canvas.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(video, box.sx, box.sy, box.sw, box.sh, 0, 0, box.width, box.height);
  return { canvas, context };
}

async function posterOfCanvas(canvas: HTMLCanvasElement): Promise<Blob> {
  const scale = Math.min(1, 320 / Math.max(canvas.width, canvas.height));
  const preview = document.createElement('canvas');
  preview.width = Math.max(1, Math.round(canvas.width * scale));
  preview.height = Math.max(1, Math.round(canvas.height * scale));
  preview.getContext('2d')!.drawImage(canvas, 0, 0, preview.width, preview.height);
  return canvasToBlob(preview, 'image/jpeg', 0.78);
}

/** Makes a small preview without retaining a full image/GIF as list metadata. */
export async function imagePoster(source: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(source);
  try {
    const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await canvasToBlob(canvas, 'image/jpeg', 0.78);
  } finally {
    bitmap.close();
  }
}

/** Captures one cropped video frame as a phone-friendly JPEG. */
export async function captureImage(source: Blob, time: number, job: CaptureJob): Promise<CaptureResult> {
  const url = URL.createObjectURL(source);
  let video: HTMLVideoElement | null = null;
  try {
    video = await loadVideoElement(url);
    cancelled(job.signal);
    await seekElement(video, Math.max(0, Math.min(time, Math.max(0, video.duration - 0.01))));
    cancelled(job.signal);
    const { canvas } = makeFrameCanvas(video, job.crop, IMAGE_MAX_EDGE);
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
    return {
      file: new File([blob], `${job.name}.jpg`, { type: blob.type }),
      width: canvas.width,
      height: canvas.height,
      duration: 0,
      poster: await posterOfCanvas(canvas),
    };
  } finally {
    if (video) {
      video.removeAttribute('src');
      video.load();
    }
    URL.revokeObjectURL(url);
  }
}

/** Encodes a short, cropped video range as a looping GIF with a JPEG preview poster. */
export async function captureGif(source: Blob, start: number, end: number, job: CaptureJob & { onProgress?: (fraction: number) => void }): Promise<CaptureResult> {
  const duration = end - start;
  if (!Number.isFinite(duration) || duration <= 0) throw new ClipError('Choose a valid range for the GIF.');
  if (duration > GIF_MAX_SECONDS + 0.001) throw new ClipError(`GIF captures can be up to ${GIF_MAX_SECONDS} seconds long. Shorten the marked range and try again.`);

  const url = URL.createObjectURL(source);
  let video: HTMLVideoElement | null = null;
  try {
    const { GIFEncoder, applyPalette, quantize } = await import('gifenc');
    video = await loadVideoElement(url);
    cancelled(job.signal);
    const frames = Math.max(2, Math.ceil(duration * GIF_FPS));
    const delay = Math.max(20, Math.round((duration / frames) * 1000));
    const encoder = GIFEncoder();
    let width = 0;
    let height = 0;
    let poster: Blob | null = null;

    for (let index = 0; index < frames; index++) {
      cancelled(job.signal);
      const time = Math.min(Math.max(0, end - 0.001), start + (index * duration) / frames);
      await seekElement(video, time);
      cancelled(job.signal);
      const { canvas, context } = makeFrameCanvas(video, job.crop, GIF_MAX_EDGE);
      width = canvas.width;
      height = canvas.height;
      if (index === 0) poster = await posterOfCanvas(canvas);
      const rgba = context.getImageData(0, 0, width, height).data;
      const palette = quantize(rgba, 256);
      const indexed = applyPalette(rgba, palette);
      encoder.writeFrame(indexed, width, height, { palette, delay, repeat: 0 });
      job.onProgress?.((index + 1) / frames);
      if (index % 4 === 3) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    encoder.finish();
    const bytes = encoder.bytes();
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    return {
      file: new File([buffer], `${job.name}.gif`, { type: 'image/gif' }),
      width,
      height,
      duration,
      poster,
    };
  } finally {
    if (video) {
      video.removeAttribute('src');
      video.load();
    }
    URL.revokeObjectURL(url);
  }
}
