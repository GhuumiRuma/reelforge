import { describe, expect, it } from 'vitest';
import type { TexRef } from '../../rendering/gl';
import { fxFromPreset } from '../../../lib/effects/filters';
import { hexToRgb } from '../../../lib/shared/util';
import { CLEAR, STICKER_SIZE, type LiveAssets, type LiveQuad, type LiveTex, buildLiveFrame, cameraSize, coverSize, frameToSource, hitTopmost, itemSize } from './scene';
import { DEFAULT_GREEN, type LiveItem, type LiveState, initialLiveState } from '../state';

const W = 720;
const H = 1280;

const texRef = (key: string) => ({ key, source: null, version: 1 }) as unknown as TexRef;
const tex = (key: string, w: number, h: number): LiveTex => ({ ref: texRef(key), w, h });

const camera = tex('camera', 1920, 1080);
const assets = (over: Partial<LiveAssets> = {}): LiveAssets => ({ camera, matte: null, look: undefined, backdrop: null, frame: null, item: () => null, ...over });
const stateOf = (over: Partial<LiveState> = {}, green: Partial<LiveState['green']> = {}): LiveState => ({
  ...initialLiveState(),
  ...over,
  green: { ...DEFAULT_GREEN, ...green },
});
const sticker = (id: string, over: Partial<LiveItem> = {}) => ({ kind: 'sticker', id, effectId: 'fire', x: 0, y: 0, scale: 1, rotation: 0, ...over }) as LiveItem;
const text = (id: string, over: Partial<LiveItem> = {}) => ({ kind: 'text', id, text: 'Hi', presetId: 'plain', x: 0, y: 0, scale: 1, rotation: 0, ...over }) as LiveItem;

describe('filling the frame with a picture', () => {
  it('scales a wide picture up until it covers a tall frame, cropping the sides', () => {
    const [w, h] = coverSize(1920, 1080, W, H);
    expect(h).toBeCloseTo(1280);
    expect(w).toBeCloseTo(2275.56, 1);
  });

  it('scales a tall picture to the width of the frame', () => {
    const [w, h] = coverSize(1080, 2400, W, H);
    expect(w).toBeCloseTo(720);
    expect(h).toBeCloseTo(1600);
  });

  it('fits a picture of the same shape exactly', () => {
    expect(coverSize(360, 640, W, H)).toEqual([W, H]);
  });

  it('always leaves no gap, whatever the picture', () => {
    for (const [sw, sh] of [[640, 480], [1920, 1080], [1080, 1920], [500, 500], [3840, 2160], [1, 1]] as const) {
      const [w, h] = coverSize(sw, sh, W, H);
      expect(w).toBeGreaterThanOrEqual(W - 1e-6);
      expect(h).toBeGreaterThanOrEqual(H - 1e-6);
      expect(w / h).toBeCloseTo(sw / sh);
    }
  });

  it('fills the frame when it does not know the size of the picture yet', () => {
    expect(coverSize(0, 0, W, H)).toEqual([W, H]);
    expect(coverSize(100, 0, W, H)).toEqual([W, H]);
    expect(coverSize(-5, 100, W, H)).toEqual([W, H]);
  });

  it('fits the whole camera picture at 1x and zooms from its center', () => {
    expect(cameraSize(1920, 1080, W, H, 'fit', 1)).toEqual([720, 405]);
    expect(cameraSize(1920, 1080, W, H, 'fit', 2)).toEqual([1440, 810]);
    expect(cameraSize(1920, 1080, W, H, 'fill', 1)).toEqual([2275.5555555555557, H]);
  });
});

describe('how big a sticker or text is in the frame', () => {
  it('sets a text at the size it was drawn, times its scale', () => {
    expect(itemSize(text('t', { scale: 1.5 }), tex('t', 200, 50), W, H)).toEqual([300, 75]);
  });

  it('sets the longer side of a sticker from the shorter side of the frame', () => {
    const side = STICKER_SIZE * W;
    expect(itemSize(sticker('s'), tex('s', 512, 512), W, H)).toEqual([side, side]);
    expect(itemSize(sticker('s', { scale: 2 }), tex('s', 512, 512), W, H)).toEqual([side * 2, side * 2]);
  });

  it('keeps the shape of the sticker', () => {
    const side = STICKER_SIZE * W;
    const [wide, wideH] = itemSize(sticker('s'), tex('s', 500, 200), W, H);
    expect([wide, wideH]).toEqual([side, side / 2.5]);
    const [tallW, tall] = itemSize(sticker('s'), tex('s', 100, 200), W, H);
    expect([tallW, tall]).toEqual([side / 2, side]);
  });

  it('treats a texture of no size as square', () => {
    const side = STICKER_SIZE * W;
    expect(itemSize(sticker('s'), tex('s', 0, 0), W, H)).toEqual([side, side]);
  });
});

describe('building a frame from the camera state', () => {
  it('shows nothing of the picture until the camera has one, and still builds a valid frame', () => {
    const { spec, quads } = buildLiveFrame(stateOf(), assets({ camera: null }), W, H);
    expect(spec).toMatchObject({ width: W, height: H, clear: CLEAR, transition: null, layers: [] });
    expect(spec.pages).toEqual([{ background: null, layers: [] }]);
    expect(quads).toEqual([]);
  });

  it('puts the whole camera in the middle with a blurred fill behind its open edges', () => {
    const page = buildLiveFrame(stateOf({ mirror: true }), assets(), W, H).spec.pages[0]!;
    const mirrored = page.layers[0]!;
    expect(mirrored).toMatchObject({ tex: camera.ref, cx: W / 2, cy: H / 2, rot: 0, uv: [1, 0, 0, 1], opacity: 1, chroma: null, cutout: null });
    expect(mirrored.w).toBeCloseTo(W);
    expect(mirrored.h).toBeCloseTo(405);
    expect(page.background).toMatchObject({ blur: 0.7, layer: { tex: camera.ref, w: expect.any(Number), h: H } });
    const plain = buildLiveFrame(stateOf({ mirror: false }), assets(), W, H).spec.pages[0]!.layers[0]!;
    expect(plain.uv).toEqual([0, 0, 1, 1]);
  });

  it('can fill the frame when the creator deliberately chooses a close crop', () => {
    const page = buildLiveFrame(stateOf({ camera: { framing: 'fill', zoom: 1 } }), assets(), W, H).spec.pages[0]!;
    expect(page.background).toBeNull();
    expect(page.layers[0]).toMatchObject({ w: 2275.5555555555557, h: H });
  });

  it('applies the look by the amount chosen', () => {
    const look = { saturation: 1.6, contrast: 1.2 };
    for (const lookAmount of [1, 0.5]) {
      const picture = buildLiveFrame(stateOf({ lookAmount }), assets({ look }), W, H).spec.pages[0]!.layers[0]!;
      expect(picture.fx).toEqual(fxFromPreset(look, lookAmount));
    }
    expect(buildLiveFrame(stateOf(), assets({ look: undefined }), W, H).spec.pages[0]!.layers[0]!.fx).toBeNull();
  });

  describe('with the green screen off', () => {
    it('ignores a backdrop and a matte, because nothing is cut out', () => {
      const { spec } = buildLiveFrame(stateOf({ backdrop: 'aurora' }), assets({ backdrop: { kind: 'color', color: '#ff0000' }, matte: texRef('matte') }), W, H);
      expect(spec.pages[0]!.layers).toHaveLength(1);
      expect(spec.pages[0]!.layers[0]).toMatchObject({ chroma: null, cutout: null });
      expect(spec.pages[0]!.background?.layer.color).toEqual([1, 1, 1]);
    });
  });

  describe('keying out a color', () => {
    const green = { mode: 'color' as const, color: '#00ff00', similarity: 0.5, smoothness: 0.1 };

    it('lays a solid color behind a keyed picture', () => {
      const { spec } = buildLiveFrame(stateOf({}, green), assets({ backdrop: { kind: 'color', color: '#ff8800' } }), W, H);
      const [behind, picture] = spec.pages[0]!.layers;
      expect(behind).toMatchObject({ tex: null, color: hexToRgb('#ff8800'), cx: W / 2, cy: H / 2, w: W, h: H });
      expect(picture).toMatchObject({ tex: camera.ref, chroma: { color: hexToRgb('#00ff00'), similarity: 0.5, smoothness: 0.1 }, cutout: null });
    });

    it('lays a picture behind it, filling the frame', () => {
      const { spec } = buildLiveFrame(stateOf({}, green), assets({ backdrop: { kind: 'tex', tex: tex('beach', 1000, 1000) } }), W, H);
      const [behind, picture] = spec.pages[0]!.layers;
      expect(behind).toMatchObject({ tex: expect.objectContaining({ key: 'beach' }), cx: W / 2, cy: H / 2 });
      expect(behind!.w).toBeCloseTo(1280);
      expect(behind!.h).toBeCloseTo(1280);
      expect(picture!.chroma).not.toBeNull();
    });

    it('keys the picture even when there is no backdrop yet', () => {
      const { spec } = buildLiveFrame(stateOf({}, green), assets(), W, H);
      expect(spec.pages[0]!.layers).toHaveLength(1);
      expect(spec.pages[0]!.layers[0]!.chroma).toMatchObject({ similarity: 0.5 });
    });
  });

  describe('cutting out the person', () => {
    const subject = { mode: 'subject' as const, feather: 0.2 };

    it('uses the matte to cut the person out, in front of the backdrop', () => {
      const matte = texRef('matte');
      const { spec } = buildLiveFrame(stateOf({}, subject), assets({ matte, backdrop: { kind: 'color', color: '#112233' } }), W, H);
      const [behind, person] = spec.pages[0]!.layers;
      expect(behind).toMatchObject({ tex: null, color: hexToRgb('#112233') });
      expect(person).toMatchObject({ cutout: { matte, feather: 0.2, edge: [0, 0.08] }, chroma: null });
    });

    it('leaves a full-frame lens sharp and only feathers the side a letterbox actually creates', () => {
      const matte = texRef('matte');
      const full = buildLiveFrame(
        stateOf({ camera: { framing: 'fill', zoom: 1 } }, subject),
        assets({ camera: tex('portrait', 720, 1280), matte, backdrop: { kind: 'color', color: '#112233' } }),
        W,
        H,
      ).spec.pages[0]!.layers.at(-1)!;
      expect(full.cutout?.edge).toEqual([0, 0]);
    });

    it('shows the plain picture until the first matte arrives', () => {
      const { spec } = buildLiveFrame(stateOf({}, subject), assets({ backdrop: { kind: 'color', color: '#112233' } }), W, H);
      expect(spec.pages[0]!.layers.at(-1)).toMatchObject({ cutout: null, chroma: null });
    });

    it('blurs the room behind the person from a copy of the picture as it was before the cut', () => {
      const matte = texRef('matte');
      const { spec } = buildLiveFrame(stateOf({}, subject), assets({ matte, backdrop: { kind: 'blur' } }), W, H);
      const page = spec.pages[0]!;
      expect(page.layers).toHaveLength(1);
      expect(page.layers[0]).toMatchObject({ tex: camera.ref, cutout: { matte } });
      expect(page.background).toMatchObject({ blur: 0.7, layer: { tex: camera.ref, cutout: null, chroma: null, uv: [1, 0, 0, 1] } });
    });

    it('cannot blur the room behind a color key, which has no room to blur', () => {
      const { spec } = buildLiveFrame(stateOf({}, { mode: 'color' }), assets({ backdrop: { kind: 'blur' } }), W, H);
      expect(spec.pages[0]!.background).toBeNull();
    });
  });

  describe('frames, stickers and text', () => {
    it('draws the frame first and the items after it in order, so later ones are on top', () => {
      const frame = tex('frame', 720, 1280);
      const textures: Record<string, LiveTex> = { a: tex('a', 100, 100), b: tex('b', 200, 50) };
      const { spec } = buildLiveFrame(
        stateOf({ items: [sticker('a'), text('b')] }),
        assets({ frame, item: (item) => textures[item.id] ?? null }),
        W,
        H,
      );
      expect(spec.layers.map((l) => l.tex?.key)).toEqual(['frame', 'a', 'b']);
      expect(spec.layers[0]).toMatchObject({ cx: W / 2, cy: H / 2, w: W, h: H });
    });

    it('places an item by its offset from the middle, turned in radians', () => {
      const { spec, quads } = buildLiveFrame(
        stateOf({ items: [sticker('a', { x: 0.25, y: -0.1, rotation: 90, scale: 2 })] }),
        assets({ item: () => tex('a', 100, 100) }),
        W,
        H,
      );
      const side = STICKER_SIZE * W * 2;
      expect(quads).toEqual([{ id: 'a', cx: W / 2 + 0.25 * W, cy: H / 2 - 0.1 * H, w: side, h: side, rot: Math.PI / 2 }]);
      expect(spec.layers[0]).toMatchObject({ cx: quads[0]!.cx, cy: quads[0]!.cy, rot: Math.PI / 2 });
    });

    it('leaves out an item whose picture is not ready, without losing the others', () => {
      const { spec, quads } = buildLiveFrame(
        stateOf({ items: [sticker('a'), sticker('b'), sticker('c')] }),
        assets({ item: (item) => (item.id === 'b' ? null : tex(item.id, 10, 10)) }),
        W,
        H,
      );
      expect(quads.map((q) => q.id)).toEqual(['a', 'c']);
      expect(spec.layers).toHaveLength(2);
    });

    it('draws stickers even before the camera has a picture', () => {
      const { spec, quads } = buildLiveFrame(stateOf({ items: [sticker('a')] }), assets({ camera: null, item: () => tex('a', 10, 10) }), W, H);
      expect(spec.pages[0]!.layers).toEqual([]);
      expect(quads).toHaveLength(1);
    });
  });

  describe('graphics over the picture', () => {
    const bug = { tex: tex('bug', 331, 64), box: { x: 0.5, y: 0.08, w: 0.46, h: 0.05 } };
    const lower = { tex: tex('lower', 648, 147), box: { x: 0.05, y: 0.585, w: 0.9, h: 0.115 } };

    it('draws them over the frame and under the stickers and text, in the order given', () => {
      const frame = tex('frame', 720, 1280);
      const { spec } = buildLiveFrame(
        stateOf({ items: [sticker('a'), text('b')] }),
        assets({ frame, overlays: [bug, lower], item: (item) => tex(item.id, 100, 100) }),
        W,
        H,
      );
      expect(spec.layers.map((l) => l.tex?.key)).toEqual(['frame', 'bug', 'lower', 'a', 'b']);
    });

    it('lays each one on the whole pixels its box covers, so its picture is drawn at its own size', () => {
      const { spec } = buildLiveFrame(stateOf(), assets({ overlays: [bug, lower] }), W, H);
      expect(spec.layers[0]).toMatchObject({ cx: 525.5, cy: 134, w: 331, h: 64, rot: 0, opacity: 1 });
      expect(spec.layers[1]).toMatchObject({ cx: 360, cy: 822.5, w: 648, h: 147 });
    });

    it('leaves them out of the pieces a finger can select', () => {
      const { quads } = buildLiveFrame(stateOf({ items: [sticker('a')] }), assets({ overlays: [bug], item: () => tex('a', 10, 10) }), W, H);
      expect(quads.map((q) => q.id)).toEqual(['a']);
    });

    it('draws them before the camera has a picture, and skips a box that is off the frame', () => {
      const away = { tex: tex('away', 10, 10), box: { x: 1.2, y: 0.1, w: 0.1, h: 0.1 } };
      const { spec } = buildLiveFrame(stateOf(), assets({ camera: null, overlays: [bug, away] }), W, H);
      expect(spec.layers.map((l) => l.tex?.key)).toEqual(['bug']);
    });

    it('is the same frame as before when there are none', () => {
      const bare = buildLiveFrame(stateOf(), assets(), W, H).spec;
      expect(buildLiveFrame(stateOf(), assets({ overlays: [] }), W, H).spec).toEqual(bare);
    });
  });
});

describe('finding the item under a finger', () => {
  const quad = (id: string, cx: number, cy: number, size = 100, rot = 0): LiveQuad => ({ id, cx, cy, w: size, h: size, rot });

  it('picks the item drawn on top where two overlap', () => {
    const quads = [quad('under', 200, 200), quad('over', 230, 200)];
    expect(hitTopmost(quads, 215, 200)).toBe('over');
    expect(hitTopmost(quads, 160, 200)).toBe('under');
  });

  it('finds nothing on an empty spot', () => {
    expect(hitTopmost([quad('a', 200, 200)], 500, 500)).toBeNull();
    expect(hitTopmost([], 0, 0)).toBeNull();
  });

  it('counts a margin around an item as a hit, so a small one is easy to grab', () => {
    const quads = [quad('a', 200, 200)];
    expect(hitTopmost(quads, 270, 200)).toBeNull();
    expect(hitTopmost(quads, 270, 200, 24)).toBe('a');
  });

  it('follows an item that is turned', () => {
    const tall: LiveQuad = { id: 'a', cx: 200, cy: 200, w: 40, h: 200, rot: Math.PI / 2 };
    expect(hitTopmost([tall], 290, 200)).toBe('a');
    expect(hitTopmost([tall], 200, 290)).toBeNull();
  });
});

describe('mapping a point on the picture back to the camera image', () => {
  it('finds the middle of the image from the middle of the frame', () => {
    expect(frameToSource(W / 2, H / 2, W, H, 1920, 1080, false)).toEqual({ x: 960, y: 540 });
    expect(frameToSource(W / 2, H / 2, W, H, 1920, 1080, true)).toEqual({ x: 960, y: 540 });
  });

  it('undoes the crop at the edges of the frame', () => {
    // a square image scaled to 1280 wide shows only its middle 720 of 1280 pixels, so the left edge is 21.875% in
    expect(frameToSource(0, H / 2, W, H, 1000, 1000, false)).toEqual({ x: 218, y: 500 });
    expect(frameToSource(W, H / 2, W, H, 1000, 1000, false)).toEqual({ x: 781, y: 500 });
  });

  it('undoes the mirror', () => {
    expect(frameToSource(0, H / 2, W, H, 1000, 1000, true)).toEqual({ x: 781, y: 500 });
    expect(frameToSource(W, H / 2, W, H, 1000, 1000, true)).toEqual({ x: 218, y: 500 });
  });

  it('stays inside the image for a point outside the frame', () => {
    expect(frameToSource(-5000, -5000, W, H, 1920, 1080, false)).toEqual({ x: 0, y: 0 });
    expect(frameToSource(5000, 5000, W, H, 1920, 1080, false)).toEqual({ x: 1919, y: 1079 });
    expect(frameToSource(5000, 5000, W, H, 1920, 1080, true)).toEqual({ x: 0, y: 1079 });
  });
});
