import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Painter } from '../effects/effects';
import { PaintedCache } from './painted';

/** A canvas that only knows what the cache asks of it, and a record of everything it was asked, in order. */
function setup(options: { context?: boolean } = {}) {
  const order: string[] = [];
  const canvases: { canvas: HTMLCanvasElement; clearRect: ReturnType<typeof vi.fn> }[] = [];
  const create = () => {
    const clearRect = vi.fn((...args: number[]) => order.push(`clear ${args.join(',')}`));
    const ctx = { clearRect };
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => (options.context === false ? null : ctx)) } as unknown as HTMLCanvasElement;
    canvases.push({ canvas, clearRect });
    return canvas;
  };
  const painter = () => vi.fn<Painter>((_ctx, w, h, t) => void order.push(`paint ${w}x${h} @${t}`));
  return { cache: new PaintedCache(create), canvases, order, painter };
}

describe('the cache of painted effects', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('paints a still effect once, however often and whenever it is asked for', () => {
    const { cache, painter } = setup();
    const paint = painter();
    const first = cache.get('frame:film', paint, false, 720, 1280, 0);
    cache.get('frame:film', paint, false, 720, 1280, 1);
    const last = cache.get('frame:film', paint, false, 720, 1280, 2.5);
    expect(paint).toHaveBeenCalledTimes(1);
    expect(last!.ref.version).toBe(first!.ref.version);
  });

  it('paints an animated effect again for each new time, but only once for the same time', () => {
    const { cache, painter } = setup();
    const paint = painter();
    for (const t of [0, 0, 1, 1, 2]) cache.get('backdrop:aurora', paint, true, 540, 960, t);
    expect(paint.mock.calls.map((call) => call[3])).toEqual([0, 1, 2]);
  });

  it('hands back the canvas as a texture the compositor can upload, sized as asked', () => {
    const { cache, canvases, painter } = setup();
    const tex = cache.get('sticker:fire', painter(), false, 512, 256, 0)!;
    expect(tex).toMatchObject({ w: 512, h: 256, ref: { key: 'live:sticker:fire', source: canvases[0]!.canvas } });
    expect(canvases[0]!.canvas).toMatchObject({ width: 512, height: 256 });
  });

  it('clears the canvas before each paint, so an animated effect does not pile up', () => {
    const { cache, order, painter } = setup();
    const paint = painter();
    cache.get('backdrop:stars', paint, true, 540, 960, 0);
    cache.get('backdrop:stars', paint, true, 540, 960, 1);
    expect(order).toEqual(['clear 0,0,540,960', 'paint 540x960 @0', 'clear 0,0,540,960', 'paint 540x960 @1']);
  });

  it('gives a canvas a new version each time it is painted, so the compositor uploads it again', () => {
    const { cache, painter } = setup();
    const a = painter();
    const b = painter();
    const v1 = cache.get('a', a, true, 10, 10, 0)!.ref.version as number;
    const vb = cache.get('b', b, false, 10, 10, 0)!.ref.version as number;
    const v2 = cache.get('a', a, true, 10, 10, 1)!.ref.version as number;
    expect(new Set([v1, vb, v2]).size).toBe(3);
    expect(v2).toBeGreaterThan(v1);
  });

  it('paints again at a new size, on a canvas of that size', () => {
    const { cache, canvases, painter } = setup();
    const paint = painter();
    cache.get('sticker:fire', paint, false, 512, 512, 0);
    const bigger = cache.get('sticker:fire', paint, false, 256, 128, 0)!;
    expect(paint).toHaveBeenCalledTimes(2);
    expect(bigger).toMatchObject({ w: 256, h: 128 });
    expect(canvases[1]!.canvas).toMatchObject({ width: 256, height: 128 });
  });

  it('paints again when the effect under the same name is replaced', () => {
    const { cache, painter } = setup();
    const before = painter();
    const after = painter();
    cache.get('sticker:fire', before, false, 64, 64, 0);
    cache.get('sticker:fire', after, false, 64, 64, 0);
    expect(before).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it('skips a painter that throws, says so once, and keeps the other effects going', () => {
    const { cache, painter } = setup();
    const broken = vi.fn<Painter>(() => {
      throw new Error('bad paint');
    });
    const fine = painter();
    expect(cache.get('sticker:broken', broken, true, 64, 64, 0)).toBeNull();
    expect(cache.get('sticker:broken', broken, true, 64, 64, 1)).toBeNull();
    expect(cache.get('sticker:broken', broken, true, 64, 64, 2)).toBeNull();
    expect(broken).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('sticker:broken');
    expect(cache.get('sticker:fine', fine, false, 64, 64, 0)).not.toBeNull();
  });

  it('tries again with a replacement for the painter that threw', () => {
    const { cache, painter } = setup();
    const broken: Painter = () => {
      throw new Error('bad paint');
    };
    const fixed = painter();
    cache.get('sticker:x', broken, false, 64, 64, 0);
    expect(cache.get('sticker:x', fixed, false, 64, 64, 0)).not.toBeNull();
    expect(fixed).toHaveBeenCalledTimes(1);
  });

  it('gives nothing back when the browser will not make a 2D canvas', () => {
    const { cache, painter } = setup({ context: false });
    const paint = painter();
    expect(cache.get('sticker:fire', paint, false, 64, 64, 0)).toBeNull();
    expect(paint).not.toHaveBeenCalled();
  });

  describe('letting go of canvases nobody asks for', () => {
    const sweep = (cache: PaintedCache, times: number, touch?: () => void) => {
      for (let i = 0; i < times; i++) {
        touch?.();
        cache.sweep();
      }
    };

    it('drops one that has gone unused for a long time and keeps one that is still in use', () => {
      const { cache, canvases, painter } = setup();
      const paint = painter();
      const keep = () => cache.get('kept', paint, false, 8, 8, 0);
      keep();
      cache.get('dropped', paint, false, 8, 8, 0);
      expect(canvases).toHaveLength(2);
      sweep(cache, 360, keep);
      keep();
      expect(canvases).toHaveLength(2);
      cache.get('dropped', paint, false, 8, 8, 0);
      expect(canvases).toHaveLength(3);
    });

    it('keeps a canvas that has only been idle a little while', () => {
      const { cache, canvases, painter } = setup();
      const paint = painter();
      cache.get('idle', paint, false, 8, 8, 0);
      sweep(cache, 240);
      cache.get('idle', paint, false, 8, 8, 0);
      expect(canvases).toHaveLength(1);
    });

    it('paints again after everything is cleared', () => {
      const { cache, canvases, painter } = setup();
      const paint = painter();
      cache.get('a', paint, false, 8, 8, 0);
      cache.clear();
      cache.get('a', paint, false, 8, 8, 0);
      expect(canvases).toHaveLength(2);
      expect(paint).toHaveBeenCalledTimes(2);
    });
  });
});
