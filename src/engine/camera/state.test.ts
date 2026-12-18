import { describe, expect, it } from 'vitest';
import { DEFAULT_MAKEUP } from '../../lib/magicMirror/magicMirror';
import { hexToRgb } from '../../lib/shared/util';
import {
  AUTO_GREEN_BACKDROP,
  DEFAULT_GREEN,
  MAX_CAMERA_ZOOM,
  MAX_ITEMS,
  MAX_SCALE,
  MIN_CAMERA_ZOOM,
  MIN_SCALE,
  type GreenState,
  type ItemPatch,
  type LiveItem,
  type LivePicture,
  type LiveState,
  type StickerLive,
  type TextLive,
  applyGesture,
  cameraPinchZoom,
  chromaReach,
  initialLiveState,
  keyTolerance,
  liveReducer,
  newSticker,
  newText,
  pictureOf,
  pictureOnly,
  pinchDelta,
  readPicture,
  spawnPosition,
  wrapDegrees,
} from './state';

const sticker = (id: string, patch: Partial<StickerLive> = {}): StickerLive => ({ kind: 'sticker', id, effectId: 'fire', x: 0, y: 0, scale: 1, rotation: 0, ...patch });
const text = (id: string, patch: Partial<TextLive> = {}): TextLive => ({ kind: 'text', id, text: 'Hi', presetId: 'plain', x: 0, y: 0, scale: 1, rotation: 0, ...patch });
const withItems = (...items: LiveItem[]): LiveState => ({ ...initialLiveState(), items });
const ids = (s: LiveState) => s.items.map((i) => i.id);

describe('the starting state of the camera', () => {
  it('shows a mirrored picture unless told otherwise, with nothing switched on', () => {
    expect(initialLiveState()).toEqual({
      look: 'none',
      lookAmount: 1,
      green: DEFAULT_GREEN,
      backdrop: 'none',
      frame: 'none',
      mirror: true,
      camera: { zoom: MIN_CAMERA_ZOOM, framing: 'fit' },
      items: [],
    });
    expect(initialLiveState(false).mirror).toBe(false);
  });

  it('gives each camera its own green screen settings', () => {
    const state = initialLiveState();
    expect(state.green).not.toBe(DEFAULT_GREEN);
    expect(state.green.mode).toBe('off');
  });
});

describe('look, frame and mirror', () => {
  it('sets the look, and keeps the same state when it does not change', () => {
    const state = initialLiveState();
    expect(liveReducer(state, { type: 'look', id: 'noir' }).look).toBe('noir');
    const noir = liveReducer(state, { type: 'look', id: 'noir' });
    expect(liveReducer(noir, { type: 'look', id: 'noir' })).toBe(noir);
  });

  it('keeps the amount of the look between none and all of it', () => {
    const state = initialLiveState();
    expect(liveReducer(state, { type: 'lookAmount', value: 0.4 }).lookAmount).toBe(0.4);
    expect(liveReducer(state, { type: 'lookAmount', value: -2 }).lookAmount).toBe(0);
    expect(liveReducer(state, { type: 'lookAmount', value: 3 }).lookAmount).toBe(1);
  });

  it('sets the frame and the mirror, and keeps the same state when they do not change', () => {
    const state = initialLiveState();
    const framed = liveReducer(state, { type: 'frame', id: 'film' });
    expect(framed.frame).toBe('film');
    expect(liveReducer(framed, { type: 'frame', id: 'film' })).toBe(framed);
    const flat = liveReducer(state, { type: 'mirror', on: false });
    expect(flat.mirror).toBe(false);
    expect(liveReducer(flat, { type: 'mirror', on: false })).toBe(flat);
  });
});

describe('the green screen', () => {
  const green = (patch: Partial<GreenState>, from = initialLiveState()) => liveReducer(from, { type: 'green', patch }).green;

  it('takes a mode, a color and the three sliders', () => {
    expect(green({ mode: 'color', color: '#00FF00', similarity: 0.6, smoothness: 0.2, feather: 0.3 })).toEqual({
      mode: 'color',
      color: '#00ff00',
      similarity: 0.6,
      smoothness: 0.2,
      feather: 0.3,
    });
  });

  it('keeps the sliders inside the range the renderer handles', () => {
    expect(green({ similarity: 9, smoothness: 9, feather: 9 })).toMatchObject({ similarity: 1, smoothness: 0.4, feather: 0.49 });
    expect(green({ similarity: -1, smoothness: -1, feather: 0 })).toMatchObject({ similarity: 0.05, smoothness: 0, feather: 0.01 });
  });

  it('ignores a value it cannot use and keeps the rest of the change', () => {
    const from = liveReducer(initialLiveState(), { type: 'green', patch: { mode: 'color', color: '#112233', similarity: 0.7 } });
    const next = green({ mode: 'bogus' as never, color: 'red', similarity: NaN, smoothness: 0.3 }, from);
    expect(next).toMatchObject({ mode: 'color', color: '#112233', similarity: 0.7, smoothness: 0.3 });
    expect(green({ color: '#12345' }, from).color).toBe('#112233');
    expect(green({ color: '#12345g' }, from).color).toBe('#112233');
    expect(green({ similarity: Infinity }, from).similarity).toBe(0.7);
  });

  it('leaves the state it was given alone', () => {
    const state = initialLiveState();
    const before = JSON.stringify(state);
    liveReducer(state, { type: 'green', patch: { mode: 'subject', similarity: 0.9 } });
    expect(JSON.stringify(state)).toBe(before);
  });

  it('retunes the strength and softness when the key color changes', () => {
    expect(green({ color: '#00FF00' })).toMatchObject({ color: '#00ff00', ...keyTolerance('#00ff00') });
  });

  it('lets a value sent with the new color win over the retuned one', () => {
    expect(green({ color: '#00ff00', similarity: 0.5 })).toMatchObject({ similarity: 0.5, smoothness: keyTolerance('#00ff00').smoothness });
  });

  it('keeps the sliders the person set when the same color is sent again', () => {
    const tuned = liveReducer(initialLiveState(), { type: 'green', patch: { similarity: 0.33, smoothness: 0.12 } });
    expect(green({ color: '#00B140' }, tuned)).toMatchObject({ color: '#00b140', similarity: 0.33, smoothness: 0.12 });
  });

  it('starts auto green screen on the replaceable green checker', () => {
    const state = liveReducer(initialLiveState(), { type: 'green', patch: { mode: 'subject' } });
    expect(state).toMatchObject({ green: { mode: 'subject' }, backdrop: AUTO_GREEN_BACKDROP });
    expect(liveReducer(state, { type: 'green', patch: { mode: 'off' } }).backdrop).toBe('none');
  });
});

describe('where the key starts', () => {
  /** The shader measures a key's radius in this plane, so the tests do the same. */
  const away = (a: string, b: string) => {
    const plane = (hex: string) => {
      const [r, g, bl] = hexToRgb(hex);
      return [r * -0.100644 + g * -0.338572 + bl * 0.439216, r * 0.439216 + g * -0.398942 + bl * -0.040274];
    };
    const [au, av] = plane(a);
    const [bu, bv] = plane(b);
    return Math.hypot(au! - bu!, av! - bv!);
  };

  it('measures how far a color sits from gray, which is how far white and black sit from it', () => {
    expect(chromaReach('#808080')).toBeCloseTo(0, 6);
    expect(chromaReach('#00b140')).toBeCloseTo(0.313, 3);
    expect(chromaReach('#00ff00')).toBeCloseTo(0.523, 3);
    for (const hex of ['#ffffff', '#000000', '#808080']) expect(away(hex, '#00b140')).toBeCloseTo(chromaReach('#00b140'), 6);
  });

  it('scales the strength and softness to that distance, and never below a usable strength', () => {
    expect(keyTolerance('#00b140')).toEqual({ similarity: 0.16, smoothness: 0.08 });
    expect(keyTolerance('#00ff00')).toEqual({ similarity: 0.26, smoothness: 0.13 });
    expect(keyTolerance('#808080').similarity).toBe(0.05);
  });

  it('cuts out the cloth, in shadow too', () => {
    const { color, similarity } = DEFAULT_GREEN;
    expect(away(color, color)).toBeLessThan(similarity);
    expect(away('#006a26', color)).toBeLessThan(similarity);
  });

  it('keeps a person in front of it, and white, gray and black with them', () => {
    const { color, similarity, smoothness } = DEFAULT_GREEN;
    for (const hex of ['#e8b48a', '#2a4d9b', '#ffffff', '#808080', '#000000']) {
      expect(away(hex, color), hex).toBeGreaterThanOrEqual(similarity + smoothness);
    }
  });
});

describe('the picture on its own', () => {
  it('switches off what changes the picture and keeps what the person placed on it', () => {
    const state: LiveState = {
      ...withItems(sticker('a')),
      look: 'noir',
      backdrop: 'aurora',
      frame: 'film',
      mirror: false,
      green: { ...DEFAULT_GREEN, mode: 'color', color: '#112233', similarity: 0.3 },
    };
    const raw = pictureOnly(state);
    expect(raw).toMatchObject({ look: 'none', backdrop: 'none', frame: 'film', mirror: false, green: { mode: 'off', color: '#112233', similarity: 0.3 } });
    expect(raw.items).toBe(state.items);
    expect(state).toMatchObject({ look: 'noir', backdrop: 'aurora', green: { mode: 'color' } });
  });
});

describe('taking on a look', () => {
  const makeup = readPicture({ makeup: DEFAULT_MAKEUP })!.makeup;
  const kept: LivePicture = {
    look: 'noir',
    lookAmount: 0.6,
    green: { ...DEFAULT_GREEN, mode: 'subject' },
    backdrop: 'aurora',
    frame: 'film',
    camera: { zoom: 2, framing: 'fill' },
  };

  it('replaces how the picture looks, and keeps what was placed on it and which way the camera faces', () => {
    const state: LiveState = { ...withItems(sticker('a')), mirror: false, look: 'sepia', frame: 'dots', makeup };
    const next = liveReducer(state, { type: 'preset', value: kept });
    expect(next).toMatchObject({ ...kept, mirror: false });
    expect(next.makeup).toBeUndefined();
    expect(next.items).toBe(state.items);
  });

  it('puts what a look leaves out back to where the camera starts, so a look never inherits the one before it', () => {
    const busy: LiveState = {
      ...initialLiveState(),
      look: 'noir',
      lookAmount: 0.2,
      makeup,
      green: { ...DEFAULT_GREEN, mode: 'color', color: '#112233' },
      backdrop: 'aurora',
      frame: 'film',
      camera: { zoom: 3, framing: 'fill' },
    };
    const next = liveReducer(busy, { type: 'preset', value: { look: 'warm' } });
    expect(next).toEqual({ ...initialLiveState(), look: 'warm' });
  });

  it('keeps the photo or video backdrop out, and shows the transparency grid in its place', () => {
    const media: LiveState = { ...initialLiveState(), backdrop: 'media', green: { ...DEFAULT_GREEN, mode: 'subject' } };
    expect(pictureOf(media)).toMatchObject({ backdrop: AUTO_GREEN_BACKDROP, green: { mode: 'subject' } });
    expect(readPicture({ backdrop: 'media' })).toMatchObject({ backdrop: 'none', green: { mode: 'off' } });
  });

  it('turns the cutout on for a backdrop and gives a cutout a backdrop, as choosing them does', () => {
    expect(readPicture({ backdrop: 'aurora' })).toMatchObject({ backdrop: 'aurora', green: { mode: 'subject' } });
    expect(readPicture({ green: { mode: 'subject' } })).toMatchObject({ backdrop: AUTO_GREEN_BACKDROP, green: { mode: 'subject' } });
    expect(readPicture({ green: { mode: 'color', color: '#112233' } })).toMatchObject({ backdrop: 'none', green: { mode: 'color', color: '#112233' } });
  });

  it('uses only what the camera can use from a value that was kept wrong', () => {
    const junk = {
      look: 42,
      lookAmount: 9,
      frame: '',
      backdrop: {},
      makeup: 'lips',
      camera: { zoom: 99, framing: 'wide' },
      green: { mode: 'sideways', color: 'red', similarity: Number.POSITIVE_INFINITY },
    };
    expect(readPicture(junk)).toEqual({
      look: 'none',
      lookAmount: 1,
      green: DEFAULT_GREEN,
      backdrop: 'none',
      frame: 'none',
      camera: { zoom: MAX_CAMERA_ZOOM, framing: 'fit' },
    });
    expect(readPicture({ look: 'x'.repeat(65), lookAmount: -1, camera: { zoom: Number.NaN } })).toMatchObject({
      look: 'none',
      lookAmount: 0,
      camera: { zoom: MIN_CAMERA_ZOOM },
    });
  });

  it('keeps makeup that is whole and drops what is not', () => {
    expect(readPicture({ makeup: DEFAULT_MAKEUP })!.makeup).toEqual(DEFAULT_MAKEUP);
    expect(readPicture({ makeup: { lips: { color: '#b33f59', amount: 2 } } })!.makeup).toBeUndefined();
  });

  it('hands back a picture that makes the same picture again, through storage too', () => {
    const state: LiveState = {
      ...withItems(sticker('a')),
      look: 'noir',
      lookAmount: 0.4,
      makeup,
      green: { ...DEFAULT_GREEN, mode: 'color', color: '#112233', similarity: 0.3 },
      backdrop: 'aurora',
      frame: 'film',
      camera: { zoom: 1.5, framing: 'fill' },
    };
    const picture = pictureOf(state);
    expect(Object.keys(picture).sort()).toEqual(['backdrop', 'camera', 'frame', 'green', 'look', 'lookAmount', 'makeup']);
    expect(picture.makeup).toEqual(makeup);
    expect(readPicture(picture)).toEqual(picture);
    expect(readPicture(JSON.parse(JSON.stringify(picture)))).toEqual(picture);
    expect(pictureOf(liveReducer(initialLiveState(), { type: 'preset', value: picture }))).toEqual(picture);
  });

  it('describes the camera as it starts, with nothing taken on', () => {
    expect(pictureOf(initialLiveState())).toEqual({
      look: 'none',
      lookAmount: 1,
      green: DEFAULT_GREEN,
      backdrop: 'none',
      frame: 'none',
      camera: { zoom: MIN_CAMERA_ZOOM, framing: 'fit' },
    });
  });

  it('reads only objects', () => {
    for (const raw of [null, undefined, 7, 'noir', true, []]) expect(readPicture(raw)).toBeNull();
    expect(readPicture({})).toEqual(pictureOf(initialLiveState()));
  });
});

describe('choosing a backdrop', () => {
  const pick = (id: string, mode: LiveState['green']['mode']) =>
    liveReducer({ ...initialLiveState(), green: { ...DEFAULT_GREEN, mode } }, { type: 'backdrop', id });

  it('turns on the cut-out, because a backdrop only shows where something is cut away', () => {
    expect(pick('aurora', 'off')).toMatchObject({ backdrop: 'aurora', green: { mode: 'subject' } });
    expect(pick('media', 'off').green.mode).toBe('subject');
  });

  describe('camera framing and zoom', () => {
    it('clamps zoom changes and accepts only known framing modes', () => {
      const state = liveReducer(initialLiveState(), { type: 'camera', patch: { zoom: 9, framing: 'fill' } });
      expect(state.camera).toEqual({ zoom: MAX_CAMERA_ZOOM, framing: 'fill' });
      expect(liveReducer(state, { type: 'camera', patch: { zoom: -2, framing: 'unexpected' as never } }).camera).toEqual({
        zoom: MIN_CAMERA_ZOOM,
        framing: 'fill',
      });
    });

    it('turns an empty-picture pinch into bounded camera zoom', () => {
      expect(cameraPinchZoom(1.5, 2)).toBe(3);
      expect(cameraPinchZoom(3, 0.1)).toBe(MIN_CAMERA_ZOOM);
      expect(cameraPinchZoom(3, 9)).toBe(MAX_CAMERA_ZOOM);
    });
  });

  it('keeps the way of cutting out the person already chose', () => {
    expect(pick('aurora', 'color').green.mode).toBe('color');
    expect(pick('aurora', 'subject').green.mode).toBe('subject');
  });

  it('takes the backdrop away without touching the cut-out', () => {
    expect(pick('none', 'off')).toMatchObject({ backdrop: 'none', green: { mode: 'off' } });
    expect(pick('none', 'color')).toMatchObject({ backdrop: 'none', green: { mode: 'color' } });
  });
});

describe('stickers and text', () => {
  it('adds an item on top of the others', () => {
    const state = liveReducer(withItems(sticker('a')), { type: 'add', item: text('b') });
    expect(ids(state)).toEqual(['a', 'b']);
  });

  it('brings a new item\'s pose inside what the picture can hold', () => {
    const [item] = liveReducer(initialLiveState(), { type: 'add', item: sticker('a', { x: 4, y: -4, scale: 99, rotation: 450 }) }).items;
    expect(item).toMatchObject({ x: 0.5, y: -0.5, scale: MAX_SCALE, rotation: 90 });
  });

  it('refuses an item with an id already in use', () => {
    const state = withItems(sticker('a'));
    expect(liveReducer(state, { type: 'add', item: sticker('a', { effectId: 'heart' }) })).toBe(state);
  });

  it('stops at the most items the picture can carry', () => {
    let state = initialLiveState();
    for (let i = 0; i < MAX_ITEMS + 5; i++) state = liveReducer(state, { type: 'add', item: sticker(`s${i}`) });
    expect(state.items).toHaveLength(MAX_ITEMS);
    expect(liveReducer(state, { type: 'add', item: sticker('one-more') })).toBe(state);
  });

  it('moves, scales and turns an item inside limits, and wraps the angle', () => {
    const state = withItems(sticker('a'));
    const move = (patch: ItemPatch) => liveReducer(state, { type: 'update', id: 'a', patch }).items[0];
    expect(move({ x: 0.2, y: -0.3 })).toMatchObject({ x: 0.2, y: -0.3 });
    expect(move({ x: 3, y: -3 })).toMatchObject({ x: 0.5, y: -0.5 });
    expect(move({ scale: 100 })).toMatchObject({ scale: MAX_SCALE });
    expect(move({ scale: 0 })).toMatchObject({ scale: MIN_SCALE });
    expect(move({ rotation: 190 })).toMatchObject({ rotation: -170 });
  });

  it('ignores a pose value that is not a number', () => {
    const state = withItems(sticker('a', { x: 0.1, scale: 2, rotation: 30 }));
    const next = liveReducer(state, { type: 'update', id: 'a', patch: { x: NaN, scale: Infinity, rotation: undefined } }).items[0];
    expect(next).toMatchObject({ x: 0.1, scale: 2, rotation: 30 });
  });

  it('changes the words and the style of a text, but a sticker has none to change', () => {
    const state = withItems(text('t'), sticker('s'));
    const edited = liveReducer(state, { type: 'update', id: 't', patch: { text: 'Hello', presetId: 'neon' } });
    expect(edited.items[0]).toMatchObject({ text: 'Hello', presetId: 'neon' });
    const same = liveReducer(state, { type: 'update', id: 's', patch: { text: 'Hello', presetId: 'neon' } });
    expect(same.items[1]).toEqual(sticker('s'));
  });

  it('only changes the item it was asked about', () => {
    const state = withItems(sticker('a'), sticker('b'));
    const next = liveReducer(state, { type: 'update', id: 'b', patch: { x: 0.25 } });
    expect(next.items[0]).toBe(state.items[0]);
    expect(next.items[1]).toMatchObject({ x: 0.25 });
  });

  it('removes an item, and does nothing for one that is not there', () => {
    const state = withItems(sticker('a'), sticker('b'), sticker('c'));
    expect(ids(liveReducer(state, { type: 'remove', id: 'b' }))).toEqual(['a', 'c']);
    expect(ids(liveReducer(state, { type: 'remove', id: 'zzz' }))).toEqual(['a', 'b', 'c']);
  });

  it('raises an item to the top', () => {
    const state = withItems(sticker('a'), sticker('b'), sticker('c'));
    expect(ids(liveReducer(state, { type: 'raise', id: 'a' }))).toEqual(['b', 'c', 'a']);
    expect(ids(liveReducer(state, { type: 'raise', id: 'b' }))).toEqual(['a', 'c', 'b']);
  });

  it('keeps the same state when raising an item that is already on top or missing', () => {
    const state = withItems(sticker('a'), sticker('b'));
    expect(liveReducer(state, { type: 'raise', id: 'b' })).toBe(state);
    expect(liveReducer(state, { type: 'raise', id: 'nope' })).toBe(state);
  });
});

describe('where a new item appears', () => {
  it('starts near the middle', () => {
    for (let n = 0; n < 12; n++) {
      const { x, y } = spawnPosition(n);
      expect(Math.abs(x)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(y)).toBeLessThanOrEqual(0.15);
    }
  });

  it('shifts each of five in a row so none hides another, then starts over', () => {
    const spots = [0, 1, 2, 3, 4].map((n) => JSON.stringify(spawnPosition(n)));
    expect(new Set(spots).size).toBe(5);
    expect(spawnPosition(5)).toEqual(spawnPosition(0));
    expect(spawnPosition(7)).toEqual(spawnPosition(2));
  });

  it('puts the third one in the middle, a little above the centre', () => {
    expect(spawnPosition(2).x).toBeCloseTo(0);
    expect(spawnPosition(2).y).toBeCloseTo(-0.05);
  });

  it('builds a sticker and a text at full size, upright, with ids of their own', () => {
    const a = newSticker('fire', 1);
    const b = newSticker('fire', 1);
    expect(a).toMatchObject({ kind: 'sticker', effectId: 'fire', scale: 1, rotation: 0, ...spawnPosition(1) });
    expect(a.id).toMatch(/^ls_/);
    expect(b.id).not.toBe(a.id);
    const t = newText('Hello', 'neon', 3);
    expect(t).toMatchObject({ kind: 'text', text: 'Hello', presetId: 'neon', scale: 1, rotation: 0, ...spawnPosition(3) });
    expect(t.id).toMatch(/^lt_/);
  });
});

describe('angles', () => {
  it('brings an angle into -180 to 180, with a half turn counted as 180', () => {
    const cases: [number, number][] = [
      [0, 0],
      [90, 90],
      [180, 180],
      [-180, 180],
      [190, -170],
      [-190, 170],
      [360, 0],
      [540, 180],
      [-540, 180],
      [725, 5],
    ];
    for (const [input, expected] of cases) expect(wrapDegrees(input), String(input)).toBeCloseTo(expected);
  });
});

describe('dragging and pinching an item', () => {
  const at = { x: 0, y: 0, scale: 1, rotation: 0 };

  it('turns a drag in pixels into a share of the picture', () => {
    expect(applyGesture(at, { dx: 72, dy: -128, scale: 1, rotation: 0 }, 720, 1280)).toEqual({ x: 0.1, y: -0.1, scale: 1, rotation: 0 });
  });

  it('measures from where the item was when the gesture began', () => {
    const next = applyGesture({ x: 0.2, y: 0.1, scale: 2, rotation: 170 }, { dx: 36, dy: 0, scale: 1.5, rotation: 20 }, 720, 1280);
    expect(next).toMatchObject({ x: 0.25, y: 0.1, scale: 3, rotation: -170 });
  });

  it('keeps the item on the picture and inside its size limits', () => {
    expect(applyGesture(at, { dx: 5000, dy: -5000, scale: 1000, rotation: 0 }, 720, 1280)).toMatchObject({ x: 0.5, y: -0.5, scale: MAX_SCALE });
    expect(applyGesture(at, { dx: 0, dy: 0, scale: 0.001, rotation: 0 }, 720, 1280).scale).toBe(MIN_SCALE);
  });

  it('reads two fingers spreading as a bigger item', () => {
    const g = pinchDelta({ x: 150, y: 300 }, { x: 250, y: 300 }, { x: 100, y: 300 }, { x: 300, y: 300 });
    expect(g.scale).toBeCloseTo(2);
    expect(g.dx).toBeCloseTo(0);
    expect(g.dy).toBeCloseTo(0);
    expect(g.rotation).toBeCloseTo(0);
  });

  it('reads both fingers sliding together as a drag', () => {
    const g = pinchDelta({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 20 }, { x: 110, y: 20 });
    expect(g).toMatchObject({ dx: 10, dy: 20 });
    expect(g.scale).toBeCloseTo(1);
    expect(g.rotation).toBeCloseTo(0);
  });

  it('reads one finger circling the other as a twist', () => {
    const g = pinchDelta({ x: -50, y: 0 }, { x: 50, y: 0 }, { x: 0, y: -50 }, { x: 0, y: 50 });
    expect(g.rotation).toBeCloseTo(90);
    expect(g.scale).toBeCloseTo(1);
  });

  it('counts a twist across the half-turn seam the short way round', () => {
    const turn = (deg: number) => ({ x: Math.cos((deg * Math.PI) / 180) * 100, y: Math.sin((deg * Math.PI) / 180) * 100 });
    const g = pinchDelta({ x: 0, y: 0 }, turn(170), { x: 0, y: 0 }, turn(-170));
    expect(g.rotation).toBeCloseTo(20);
  });

  it('does not scale when the fingers started on the same spot', () => {
    expect(pinchDelta({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 0, y: 0 }, { x: 40, y: 0 }).scale).toBe(1);
  });
});
