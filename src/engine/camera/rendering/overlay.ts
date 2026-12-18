/**
 * Graphics a screen puts over the camera's picture and under the stickers: a news bug, a lower third, a ticker. Each
 * is painted into a texture of its own, only as big as the strip of the frame it fills, so a graphic costs a strip
 * of canvas and not a second full frame. Like everything in the recording they are drawn by the same compositor
 * pass the camera previews, so what is shown is what is recorded. Nothing in this file touches the DOM or the GPU.
 */
import type { Painter } from '../effects/effects';

/** Where an overlay sits, as fractions of the output frame measured from its top left corner. */
export interface OverlayBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LiveOverlay {
  /** names the overlay's texture, so two overlays can't share one */
  id: string;
  box: OverlayBox;
  /**
   * Paints the overlay's canvas, which is the size of `box` in output pixels and starts clear. Keep the same function
   * for as long as what it draws is the same: the session makes a new canvas for each new function it is given.
   */
  paint: Painter;
  /** Repainted every frame, with `t` the seconds since the camera opened. A still overlay is painted once. */
  animated?: boolean;
}

/** An overlay's place in the output frame, in whole pixels, with its centre for the compositor. */
export interface OverlayPlace {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

/**
 * Where a box lands in a W by H frame. It is rounded to whole pixels, so the overlay's canvas and the quad it is drawn
 * on are the same size and the graphic stays sharp, and trimmed to the frame. A box with nothing left inside the
 * frame, or with a number that isn't one, gives null.
 */
export function overlayPlace(box: OverlayBox, W: number, H: number): OverlayPlace | null {
  const { x, y, w, h } = box;
  if (![x, y, w, h, W, H].every(Number.isFinite)) return null;
  const x0 = Math.min(Math.max(Math.round(x * W), 0), W);
  const y0 = Math.min(Math.max(Math.round(y * H), 0), H);
  const x1 = Math.min(Math.max(Math.round((x + w) * W), 0), W);
  const y1 = Math.min(Math.max(Math.round((y + h) * H), 0), H);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

/** The overlays with each id once, in their order. An id used twice keeps its first, so two never share a texture. */
export function uniqueOverlays(list: readonly LiveOverlay[]): LiveOverlay[] {
  const seen = new Set<string>();
  return list.filter((overlay) => {
    if (seen.has(overlay.id)) return false;
    seen.add(overlay.id);
    return true;
  });
}
