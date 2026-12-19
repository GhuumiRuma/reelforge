/**
 * Draws the Newsroom's graphics: a network bug, a lower third and a ticker. A graphic is a painter for a strip of
 * the frame. It draws in proportion to the canvas it is given, so the same painter serves the recording (a strip of
 * the 720 by 1280 frame) and the small preview in the graphics sheet.
 *
 * The strips keep to the middle of the frame, clear of the top and bottom edges where TikTok, Reels and Shorts put
 * their own captions. The bug and the lower third also stop short of the right edge, where those apps put their
 * buttons; the ticker runs the full width, as a ticker does, and its text crawls under that edge.
 */
import { overlayPlace, type LiveOverlay, type OverlayBox } from '../../../engine/camera/rendering/overlay';
import { fontCss, isFontReady } from '../../../lib/editor/text';
import { SEPARATOR, type GraphicsSnapshot } from './graphics';
import type { ThemeId } from '../model';

/** The frame the graphics are designed for: a vertical video 720 wide and 1280 high. */
export const FRAME = { w: 720, h: 1280 } as const;

/** Each graphic's strip, in pixels of that frame. A lower third stacks a name strip over a headline bar of up to two lines. */
const PLACE = {
  bug: { x: 29, y: 596, w: 576, h: 46 },
  lowerThird: { x: 29, y: 642, w: 576, h: 207 },
  ticker: { x: 0, y: 865, w: 720, h: 56 },
} as const;

const boxOf = (p: { x: number; y: number; w: number; h: number }): OverlayBox => ({ x: p.x / FRAME.w, y: p.y / FRAME.h, w: p.w / FRAME.w, h: p.h / FRAME.h });

/** The part of the frame the preview in the graphics sheet shows, in frame pixels: the strips and a little around them. */
export const PREVIEW = { top: 560, height: 380 } as const;

interface Face {
  family: string;
  weight: number;
}

interface Hue {
  bg: string;
  fg: string;
}

interface Style {
  /** names, headlines and tags */
  strong: Face;
  /** the line under a name, and the ticker's crawl */
  plain: Face;
  bug: Hue;
  /** the strip with the presenter's name */
  panel: Hue;
  /** the headline bar, and the stripe down the name strip's left edge */
  bar: Hue;
  ticker: Hue;
  /** the ticker's label */
  tag: Hue;
}

const STYLES: Record<ThemeId, Style> = {
  classic: {
    strong: { family: 'Inter', weight: 800 },
    plain: { family: 'Inter', weight: 600 },
    bug: { bg: 'rgba(184, 32, 48, 0.98)', fg: '#ffffff' },
    panel: { bg: 'rgba(10, 16, 24, 0.96)', fg: '#ffffff' },
    bar: { bg: 'rgba(184, 32, 48, 0.98)', fg: '#ffffff' },
    ticker: { bg: 'rgba(5, 8, 13, 0.98)', fg: '#ffffff' },
    tag: { bg: 'rgba(184, 32, 48, 0.98)', fg: '#ffffff' },
  },
  glomerulus: {
    strong: { family: 'Anton', weight: 400 },
    plain: { family: 'Oswald', weight: 500 },
    bug: { bg: 'rgba(110, 14, 38, 0.98)', fg: '#ffd54a' },
    panel: { bg: 'rgba(43, 8, 20, 0.96)', fg: '#ffe7a3' },
    bar: { bg: 'rgba(255, 200, 61, 0.98)', fg: '#3a0614' },
    ticker: { bg: 'rgba(255, 200, 61, 0.98)', fg: '#3a0614' },
    tag: { bg: 'rgba(110, 14, 38, 0.98)', fg: '#ffd54a' },
  },
};

/** The fonts a theme draws with, to load before they are needed. */
export function fontsFor(theme: ThemeId): readonly Face[] {
  const { strong, plain } = STYLES[theme];
  return [strong, plain];
}

/** What text measuring needs of a canvas context, so the helpers below work on a fake one too. */
type Measure = Pick<CanvasRenderingContext2D, 'measureText'>;

/** `text` cut short with an ellipsis so it is no wider than `maxW` in the context's current font. */
export function ellipsize(ctx: Measure, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  const chars = Array.from(text);
  const shown = (n: number) => `${chars.slice(0, n).join('').trimEnd()}…`;
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(shown(mid)).width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? shown(lo) : '…';
}

/** `text` broken into lines no wider than `maxW`, at most `maxLines` of them. What doesn't fit ends the last line as an ellipsis. */
export function wrapLines(ctx: Measure, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  let i = 0;
  for (; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i];
    if (line && ctx.measureText(next).width > maxW) {
      if (lines.length + 1 >= maxLines) break;
      lines.push(line);
      line = words[i];
    } else {
      line = next;
    }
  }
  const rest = i < words.length ? [line, ...words.slice(i)].join(' ') : line;
  if (rest) lines.push(rest);
  return lines.map((l) => ellipsize(ctx, l, maxW));
}

const ready = (...faces: Face[]) => faces.every((f) => isFontReady(f.family, f.weight));

function setFont(ctx: CanvasRenderingContext2D, face: Face, px: number) {
  ctx.font = fontCss({ font: face.family, weight: face.weight, italic: false }, px);
}

/** The font size, at most `px` and at least `min`, at which `text` fits across `maxW`. The context is left set to it. */
function sized(ctx: CanvasRenderingContext2D, face: Face, text: string, px: number, maxW: number, min: number): number {
  setFont(ctx, face, px);
  const width = ctx.measureText(text).width;
  if (width <= maxW) return px;
  const next = Math.max(min, (px * maxW) / width);
  setFont(ctx, face, next);
  return next;
}

/** The baseline that puts the capitals of a line in the middle of a row `height` tall that starts at `top`. */
function baselineIn(ctx: CanvasRenderingContext2D, px: number, top: number, height: number): number {
  const cap = ctx.measureText('H').actualBoundingBoxAscent;
  return top + (height + (cap > 0 ? cap : px * 0.72)) / 2;
}

/** The network's name in a chip at the strip's left. */
function bugPainter(style: Style, text: string) {
  return (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    if (!ready(style.strong)) return;
    const s = h / PLACE.bug.h;
    const pad = 20 * s;
    ctx.textBaseline = 'alphabetic';
    const px = sized(ctx, style.strong, text.toUpperCase(), 24 * s, w - 2 * pad, 14 * s);
    const shown = ellipsize(ctx, text.toUpperCase(), w - 2 * pad);
    ctx.fillStyle = style.bug.bg;
    ctx.fillRect(0, 0, ctx.measureText(shown).width + 2 * pad, h);
    ctx.fillStyle = style.bug.fg;
    ctx.fillText(shown, pad, baselineIn(ctx, px, 0, h));
  };
}

/** A strip with who is speaking over a bar with the headline. Either can be missing. */
function lowerThirdPainter(style: Style, card: { headline: string; presenter: string; subtitle: string }) {
  return (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    if (!ready(style.strong, style.plain)) return;
    const s = h / PLACE.lowerThird.h;
    const stripe = 10 * s;
    const left = stripe + 26 * s;
    const room = w - left - 26 * s;
    ctx.textBaseline = 'alphabetic';
    let top = 0;

    if (card.presenter || card.subtitle) {
      const height = 100 * s;
      ctx.fillStyle = style.panel.bg;
      ctx.fillRect(0, 0, w, height);
      ctx.fillStyle = style.bar.bg;
      ctx.fillRect(0, 0, stripe, height);
      ctx.fillStyle = style.panel.fg;
      if (card.presenter && card.subtitle) {
        sized(ctx, style.strong, card.presenter, 40 * s, room, 26 * s);
        ctx.fillText(ellipsize(ctx, card.presenter, room), left, 46 * s);
        sized(ctx, style.plain, card.subtitle, 26 * s, room, 18 * s);
        ctx.globalAlpha = 0.82;
        ctx.fillText(ellipsize(ctx, card.subtitle, room), left, 82 * s);
        ctx.globalAlpha = 1;
      } else {
        const only = card.presenter || card.subtitle;
        const px = sized(ctx, style.strong, only, 40 * s, room, 26 * s);
        ctx.fillText(ellipsize(ctx, only, room), left, baselineIn(ctx, px, 0, height));
      }
      top = height;
    }

    if (card.headline) {
      const px = 34 * s;
      setFont(ctx, style.strong, px);
      const lines = wrapLines(ctx, card.headline, room, 2);
      const step = 40 * s;
      const height = lines.length * step + 24 * s;
      ctx.fillStyle = style.bar.bg;
      ctx.fillRect(0, top, w, height);
      ctx.fillStyle = style.bar.fg;
      lines.forEach((line, i) => ctx.fillText(line, left, baselineIn(ctx, px, top + 12 * s + i * step, step)));
    }
  };
}

/** The ticker: a label, then the text crawling right to left, again and again. It starts at its beginning when it is first drawn. */
function tickerPainter(style: Style, ticker: { label: string; text: string; speed: number }) {
  let start: number | null = null;
  let measured: { w: number; unit: number } | null = null;
  const crawl = `${ticker.text}${SEPARATOR}`;
  return (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => {
    if (!ready(style.strong, style.plain)) return;
    const s = h / PLACE.ticker.h;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = style.ticker.bg;
    ctx.fillRect(0, 0, w, h);

    let left = 0;
    if (ticker.label) {
      const pad = 22 * s;
      const tag = ticker.label.toUpperCase();
      const px = sized(ctx, style.strong, tag, 22 * s, w * 0.4 - 2 * pad, 14 * s);
      const shown = ellipsize(ctx, tag, w * 0.4 - 2 * pad);
      left = ctx.measureText(shown).width + 2 * pad;
      ctx.fillStyle = style.tag.bg;
      ctx.fillRect(0, 0, left, h);
      ctx.fillStyle = style.tag.fg;
      ctx.fillText(shown, pad, baselineIn(ctx, px, 0, h));
    }

    const px = 28 * s;
    setFont(ctx, style.plain, px);
    if (!measured || measured.w !== w) measured = { w, unit: ctx.measureText(crawl).width };
    const unit = measured.unit;
    if (!(unit > 0)) return;
    start ??= t;
    const travelled = Math.max(0, t - start) * ticker.speed * (w / FRAME.w);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, 0, w - left, h);
    ctx.clip();
    ctx.fillStyle = style.ticker.fg;
    const baseline = baselineIn(ctx, px, 0, h);
    for (let x = left + 24 * s - (travelled % unit) - unit; x < w; x += unit) ctx.fillText(crawl, x, baseline);
    ctx.restore();
  };
}

/**
 * The graphics, one overlay each. Make an overlay again only when what it says changes: the camera makes a new canvas
 * for every new painter, and a ticker starts over with its painter. They are drawn in this order: bug, lower third, ticker.
 */
export function bugOverlay(theme: ThemeId, text: string): LiveOverlay {
  return { id: 'newsroom:bug', box: boxOf(PLACE.bug), paint: bugPainter(STYLES[theme], text) };
}

export function lowerThirdOverlay(theme: ThemeId, card: NonNullable<GraphicsSnapshot['lowerThird']>): LiveOverlay {
  return { id: 'newsroom:lower-third', box: boxOf(PLACE.lowerThird), paint: lowerThirdPainter(STYLES[theme], card) };
}

export function tickerOverlay(theme: ThemeId, ticker: NonNullable<GraphicsSnapshot['ticker']>): LiveOverlay {
  return { id: 'newsroom:ticker', box: boxOf(PLACE.ticker), paint: tickerPainter(STYLES[theme], ticker), animated: true };
}

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

/** What a preview keeps between frames: the canvas of each overlay and the painter it was drawn by, so only what moves is drawn again. */
export type PreviewLayers = Map<string, { canvas: HTMLCanvasElement; paint: LiveOverlay['paint'] }>;

/**
 * Draws overlays onto `ctx` the way the recording has them, for a preview. `ctx` is a canvas as wide as the frame, and it
 * shows the frame from `top` down; the page can scale it. `t` is the seconds the camera has been open, which only the
 * ticker reads. Pass the same `layers` for every frame of one preview: a graphic is drawn when it is new and, after that,
 * only while it is animated.
 */
export function drawOverlays(
  ctx: CanvasRenderingContext2D,
  overlays: readonly LiveOverlay[],
  layers: PreviewLayers,
  t = 0,
  top: number = PREVIEW.top,
  create: (w: number, h: number) => HTMLCanvasElement = newCanvas,
) {
  const used = new Set<string>();
  for (const overlay of overlays) {
    const place = overlayPlace(overlay.box, FRAME.w, FRAME.h);
    if (!place) continue;
    let layer = layers.get(overlay.id);
    const fresh = !layer || layer.paint !== overlay.paint || layer.canvas.width !== place.w || layer.canvas.height !== place.h;
    if (!layer || fresh) {
      layer = { canvas: create(place.w, place.h), paint: overlay.paint };
      layers.set(overlay.id, layer);
    }
    used.add(overlay.id);
    if (fresh || overlay.animated) {
      const layerCtx = layer.canvas.getContext('2d');
      if (!layerCtx) continue;
      layerCtx.clearRect(0, 0, place.w, place.h);
      overlay.paint(layerCtx, place.w, place.h, t);
    }
    ctx.drawImage(layer.canvas, place.x, place.y - top);
  }
  for (const id of [...layers.keys()]) if (!used.has(id)) layers.delete(id);
}
