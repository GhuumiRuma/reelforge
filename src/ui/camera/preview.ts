import type { CSSProperties } from 'react';
import type { EffectDef, Painter } from '../../engine/camera/effects/effects';

/** Tiles are painted once at this size: sharp enough on a phone, and cheap enough to paint dozens of. */
const TILE = 96;
/** Animated effects have no still frame, so the tile shows how they look a moment after the camera opens. */
const SAMPLE_SECONDS = 1.2;
const BACKING = ['#3a3a48', '#20202a'];

const cache = new WeakMap<EffectDef, CSSProperties | null>();

function paintedStyle(paint: Painter, w: number, h: number, t: number, backing: boolean, fit: 'cover' | 'contain'): CSSProperties | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (backing) {
      const fill = ctx.createLinearGradient(0, 0, w, h);
      fill.addColorStop(0, BACKING[0]!);
      fill.addColorStop(1, BACKING[1]!);
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, w, h);
    }
    paint(ctx, w, h, t);
    return { backgroundImage: `url(${canvas.toDataURL('image/png')})`, backgroundSize: fit, backgroundPosition: 'center', backgroundRepeat: 'no-repeat' };
  } catch {
    return null;
  }
}

function artFor(def: EffectDef): CSSProperties | null {
  switch (def.kind) {
    case 'look':
      return { background: def.swatch };
    case 'backdrop':
      if (def.color) return { background: def.color };
      return def.paint ? paintedStyle(def.paint, TILE, TILE, SAMPLE_SECONDS, false, 'cover') : null;
    case 'frame':
      return paintedStyle(def.paint, TILE, TILE, SAMPLE_SECONDS, true, 'cover');
    case 'sticker': {
      const aspect = def.aspect && def.aspect > 0 ? def.aspect : 1;
      const w = aspect >= 1 ? TILE : Math.max(1, Math.round(TILE * aspect));
      const h = aspect >= 1 ? Math.max(1, Math.round(TILE / aspect)) : TILE;
      return paintedStyle(def.paint, w, h, SAMPLE_SECONDS, false, 'contain');
    }
  }
}

/**
 * The picture a tray tile shows for an effect, as inline style. It paints the effect itself, so an effect someone
 * registers later gets a tile without drawing a thumbnail of its own. Undefined when there is nothing to paint, and the
 * caller shows an icon instead.
 */
export function tileArt(def: EffectDef): CSSProperties | undefined {
  let style = cache.get(def);
  if (style === undefined) {
    style = artFor(def);
    cache.set(def, style);
  }
  return style ?? undefined;
}
