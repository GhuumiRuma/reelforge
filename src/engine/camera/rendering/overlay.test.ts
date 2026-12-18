import { describe, expect, it } from 'vitest';
import { type LiveOverlay, overlayPlace, uniqueOverlays } from './overlay';

describe('where an overlay lands in the frame', () => {
  it('rounds the box to whole pixels, so its picture and its place are the same size', () => {
    expect(overlayPlace({ x: 0.5, y: 0.08, w: 0.46, h: 0.05 }, 720, 1280)).toEqual({ x: 360, y: 102, w: 331, h: 64, cx: 525.5, cy: 134 });
    expect(overlayPlace({ x: 0.04, y: 0.585, w: 0.92, h: 0.115 }, 720, 1280)).toEqual({ x: 29, y: 749, w: 662, h: 147, cx: 360, cy: 822.5 });
  });

  it('fills the frame for the box of the whole frame', () => {
    expect(overlayPlace({ x: 0, y: 0, w: 1, h: 1 }, 720, 1280)).toEqual({ x: 0, y: 0, w: 720, h: 1280, cx: 360, cy: 640 });
  });

  it('trims a box that hangs over the edge to the part inside', () => {
    expect(overlayPlace({ x: 0.9, y: -0.1, w: 0.3, h: 0.2 }, 100, 100)).toEqual({ x: 90, y: 0, w: 10, h: 10, cx: 95, cy: 5 });
  });

  it('gives nothing for a box with no area, one outside the frame, or one that is not made of numbers', () => {
    expect(overlayPlace({ x: 0.1, y: 0.1, w: 0, h: 0.2 }, 720, 1280)).toBeNull();
    expect(overlayPlace({ x: 0.1, y: 0.1, w: -0.2, h: 0.2 }, 720, 1280)).toBeNull();
    expect(overlayPlace({ x: 1.2, y: 0.1, w: 0.1, h: 0.1 }, 720, 1280)).toBeNull();
    expect(overlayPlace({ x: 0.1, y: 0.1, w: 0.0001, h: 0.0001 }, 720, 1280)).toBeNull();
    expect(overlayPlace({ x: Number.NaN, y: 0, w: 1, h: 1 }, 720, 1280)).toBeNull();
    expect(overlayPlace({ x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 1 }, 720, 1280)).toBeNull();
  });
});

describe('a list of overlays', () => {
  const overlay = (id: string, x = 0): LiveOverlay => ({ id, box: { x, y: 0, w: 0.1, h: 0.1 }, paint: () => {} });

  it('keeps the first of any id used twice, so two never share a texture, and the order of the rest', () => {
    const first = overlay('bug');
    const list = [first, overlay('lower'), overlay('bug', 0.5), overlay('ticker')];
    const unique = uniqueOverlays(list);
    expect(unique.map((o) => o.id)).toEqual(['bug', 'lower', 'ticker']);
    expect(unique[0]).toBe(first);
  });

  it('gives back an empty list for none', () => {
    expect(uniqueOverlays([])).toEqual([]);
  });
});
