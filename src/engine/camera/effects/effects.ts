/**
 * The camera's effect registry. Looks, backdrops, stickers and frames are all entries here, so a new one is a single
 * `registerEffect` call: the trays list whatever is registered and the live compositor draws it. Nothing in this file
 * touches the DOM or the GPU, so it also runs under test.
 */
import type { FxParams } from '../../../lib/effects/filters';

/**
 * Draws one effect. `w` and `h` are the canvas size in pixels, so paint in fractions of them; `t` is seconds since the
 * camera opened, for effects marked `animated`. Frames and stickers start transparent: draw only what should show.
 */
export type Painter = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void;

interface EffectBase {
  /** unique within its kind */
  id: string;
  /** shown under the tile, so keep it short */
  name: string;
}

/** A color grade applied to the camera picture. The numbers are the ones in `FILTERS`. */
export interface LookEffect extends EffectBase {
  kind: 'look';
  params: Partial<FxParams>;
  /** CSS background for the tile */
  swatch: string;
}

/** What shows where the green screen or the cutout removes the room. Give it a `paint`, a `color`, or `blurred`. */
export interface BackdropEffect extends EffectBase {
  kind: 'backdrop';
  paint?: Painter;
  /** a solid fill, as a CSS hex color */
  color?: string;
  /** the camera picture itself, blurred: only meaningful when the cutout finds the person, so it needs Auto cutout */
  blurred?: boolean;
  /** repainted as time passes */
  animated?: boolean;
}

/** A graphic the person can place, drag, pinch and turn on screen. Painted square unless it sets an `aspect`. */
export interface StickerEffect extends EffectBase {
  kind: 'sticker';
  paint: Painter;
  /** width ÷ height of the canvas it is painted on; 1 when left out */
  aspect?: number;
  animated?: boolean;
}

/** An overlay across the whole picture, under the stickers and text. */
export interface FrameEffect extends EffectBase {
  kind: 'frame';
  paint: Painter;
  animated?: boolean;
}

export type EffectDef = LookEffect | BackdropEffect | StickerEffect | FrameEffect;
export type EffectKind = EffectDef['kind'];
export type EffectOf<K extends EffectKind> = Extract<EffectDef, { kind: K }>;

const registry = new Map<string, EffectDef>();
const listeners = new Set<() => void>();
let version = 0;

const keyOf = (kind: EffectKind, id: string) => `${kind}:${id}`;

function changed() {
  version++;
  for (const l of [...listeners]) l();
}

/**
 * Adds an effect, or replaces the one with the same kind and id in the same place in the list.
 * Returns a function that removes it again, and does nothing if the effect was replaced since.
 */
export function registerEffect(def: EffectDef): () => void {
  registry.set(keyOf(def.kind, def.id), def);
  changed();
  return () => {
    if (registry.get(keyOf(def.kind, def.id)) !== def) return;
    registry.delete(keyOf(def.kind, def.id));
    changed();
  };
}

/** Every effect of a kind, in the order they were registered. */
export function effectsOf<K extends EffectKind>(kind: K): EffectOf<K>[] {
  const out: EffectOf<K>[] = [];
  for (const def of registry.values()) if (def.kind === kind) out.push(def as EffectOf<K>);
  return out;
}

export function getEffect<K extends EffectKind>(kind: K, id: string): EffectOf<K> | undefined {
  return registry.get(keyOf(kind, id)) as EffectOf<K> | undefined;
}

/** Calls `listener` whenever an effect is added, replaced or removed. Returns the unsubscribe function. */
export function onEffectsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Changes whenever the registry does, which is what `useSyncExternalStore` needs as a snapshot. */
export function effectsVersion(): number {
  return version;
}
