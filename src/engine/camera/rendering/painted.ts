/**
 * Keeps one canvas per painted effect and repaints it only when it has to: once for a still backdrop, frame or
 * sticker, and once per frame for one marked `animated`. The compositor uploads a canvas again only when its version
 * changes, so a still effect costs nothing after the first frame.
 */
import type { Painter } from '../effects/effects';
import type { LiveTex } from './scene';

interface Entry {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  paint: Painter;
  w: number;
  h: number;
  /** the time it was last painted at, so two uses in one frame paint once */
  t: number;
  version: number;
  used: number;
  failed: boolean;
}

export class PaintedCache {
  private entries = new Map<string, Entry>();
  private seq = 0;
  private tick = 0;

  constructor(private create: () => HTMLCanvasElement = () => document.createElement('canvas')) {}

  /**
   * The painted canvas for an effect at a size, or null when the painter threw. A painter that throws is skipped from
   * then on, so one broken effect cannot stop the camera.
   */
  get(key: string, paint: Painter, animated: boolean, w: number, h: number, t: number): LiveTex | null {
    let e = this.entries.get(key);
    if (!e || e.w !== w || e.h !== h || e.paint !== paint) {
      const canvas = this.create();
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      e = { canvas, ctx, paint, w, h, t: Number.NaN, version: 0, used: 0, failed: false };
      this.entries.set(key, e);
    }
    e.used = this.tick;
    if (e.failed) return null;
    if (e.t !== t && (animated || e.version === 0)) {
      e.ctx.clearRect(0, 0, w, h);
      try {
        paint(e.ctx, w, h, t);
      } catch (error) {
        e.failed = true;
        console.warn(`The camera effect "${key}" failed to paint and was skipped.`, error);
        return null;
      }
      e.t = t;
      e.version = ++this.seq;
    }
    return { ref: { key: `live:${key}`, source: e.canvas, version: e.version }, w, h };
  }

  /** Call once per frame. Now and then it lets go of canvases nothing has asked for in a while. */
  sweep() {
    this.tick++;
    if (this.tick % 120 !== 0) return;
    for (const [key, e] of this.entries) if (this.tick - e.used > 300) this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
  }
}
