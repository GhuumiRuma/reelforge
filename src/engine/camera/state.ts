/**
 * Everything the person has switched on in the camera: the look, the green screen and its backdrop, the frame, and the
 * stickers and text they placed. It is plain data and a reducer, so the screen, the compositor and the tests all read
 * the same thing, and the pose maths for dragging and pinching lives here rather than in a pointer handler.
 */
import type { BackgroundRemoval } from '../../types';
import type { Makeup } from '../../lib/magicMirror/magicMirror';
import { normalizeMakeup } from '../../lib/magicMirror/magicMirror';
import { normalizeBackgroundRemoval } from '../../lib/effects/background';
import { clamp, hexToRgb, uid } from '../../lib/shared/util';

export type GreenMode = BackgroundRemoval['mode'];
export type GreenState = BackgroundRemoval;

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * How far a color sits from gray in the shader's color-difference space, where the key measures its radius. Gray,
 * white and black are all exactly this far from the key, so a radius that reaches it would cut them out too.
 */
export function chromaReach(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return Math.hypot(r * -0.100644 + g * -0.338572 + b * 0.439216, r * 0.439216 + g * -0.398942 + b * -0.040274);
}

/**
 * The strength and edge softness a key color starts at. A dull cloth sits close to gray in that space, so the 0.4 that
 * suits pure #00ff00 is wider than everything in view and removes the whole picture. Half the reach clears the cloth
 * through shadows and folds, and the softness ends the fade well short of gray, so the person stays in.
 */
export function keyTolerance(hex: string): Pick<GreenState, 'similarity' | 'smoothness'> {
  const reach = Math.max(chromaReach(hex), 0.1);
  return { similarity: round2(reach * 0.5), smoothness: round2(reach * 0.25) };
}

const START_KEY = '#00b140';

/** Colors a real green screen is closest to, so the key starts near the cloth and not at pure #00ff00. */
export const DEFAULT_GREEN: GreenState = {
  mode: 'off',
  color: START_KEY,
  ...keyTolerance(START_KEY),
  feather: 0.12,
};

interface Placed {
  id: string;
  /** position of the centre, as a fraction of the picture's width and height from its middle */
  x: number;
  y: number;
  /** 1 is the size it is added at */
  scale: number;
  /** degrees, clockwise */
  rotation: number;
}

export interface StickerLive extends Placed {
  kind: 'sticker';
  effectId: string;
}

export interface TextLive extends Placed {
  kind: 'text';
  text: string;
  /** an entry in `TEXT_PRESETS` */
  presetId: string;
}

export type LiveItem = StickerLive | TextLive;

export type CameraFraming = 'fit' | 'fill';

export interface CameraState {
  /** Digital zoom applied to the camera inside the fixed 9:16 canvas. */
  zoom: number;
  /** Fit keeps the whole lens picture visible; fill crops to the 9:16 frame. */
  framing: CameraFraming;
}

export interface LiveState {
  look: string;
  /** how much of the look is applied, 0 to 1 */
  lookAmount: number;
  makeup?: Makeup;
  green: GreenState;
  /** an effect id, `none`, or `media` for the photo or video the person picked */
  backdrop: string;
  frame: string;
  mirror: boolean;
  camera: CameraState;
  items: LiveItem[];
}

/**
 * How the picture looks, apart from what is placed on it and which camera is in use: the grade, the makeup, the cutout
 * and its backdrop, the frame, and the zoom and framing. A set of these that was kept can be taken on again in one go.
 */
export type LivePicture = Pick<LiveState, 'look' | 'lookAmount' | 'makeup' | 'green' | 'backdrop' | 'frame' | 'camera'>;

/** Stickers and text together stop here, so the picture stays readable and the GPU memory bounded. */
export const MAX_ITEMS = 24;
export const MIN_SCALE = 0.2;
export const MAX_SCALE = 6;
export const MIN_CAMERA_ZOOM = 1;
export const MAX_CAMERA_ZOOM = 4;
export const AUTO_GREEN_BACKDROP = 'green-checker';

export function initialLiveState(mirror = true): LiveState {
  return {
    look: 'none',
    lookAmount: 1,
    green: { ...DEFAULT_GREEN },
    backdrop: 'none',
    frame: 'none',
    mirror,
    camera: { zoom: MIN_CAMERA_ZOOM, framing: 'fit' },
    items: [],
  };
}

/** The same state with the look, the green screen and the backdrop off, so the camera's own picture shows. */
export function pictureOnly(state: LiveState): LiveState {
  return { ...state, look: 'none', makeup: undefined, green: { ...state.green, mode: 'off' }, backdrop: 'none' };
}

export type ItemPatch = Partial<Pick<Placed, 'x' | 'y' | 'scale' | 'rotation'>> & { text?: string; presetId?: string };
export type CameraPatch = Partial<CameraState>;

export type LiveAction =
  | { type: 'look'; id: string }
  | { type: 'lookAmount'; value: number }
  | { type: 'makeup'; value: Makeup | undefined }
  | { type: 'green'; patch: Partial<GreenState> }
  | { type: 'backdrop'; id: string }
  | { type: 'frame'; id: string }
  | { type: 'mirror'; on: boolean }
  | { type: 'camera'; patch: CameraPatch }
  | { type: 'preset'; value: Partial<LivePicture> }
  | { type: 'add'; item: LiveItem }
  | { type: 'update'; id: string; patch: ItemPatch }
  | { type: 'remove'; id: string }
  | { type: 'raise'; id: string };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Applies a green screen change, keeping only values the renderer can use and clamping the rest. */
function mergeGreen(prev: GreenState, patch: Partial<GreenState>): GreenState {
  const next: GreenState = { ...prev };
  if (patch.mode === 'off' || patch.mode === 'color' || patch.mode === 'subject') next.mode = patch.mode;
  const color = typeof patch.color === 'string' && /^#[0-9a-f]{6}$/i.test(patch.color) ? patch.color.toLowerCase() : null;
  if (color !== null && color !== prev.color) {
    // Each key color has its own useful radius, so a new one starts there. A value sent with it still wins below.
    Object.assign(next, { color }, keyTolerance(color));
  }
  if (finite(patch.similarity)) next.similarity = patch.similarity;
  if (finite(patch.smoothness)) next.smoothness = patch.smoothness;
  if (finite(patch.feather)) next.feather = patch.feather;
  return normalizeBackgroundRemoval(next);
}

/** An effect id read as text, or `none` when it isn't one a person could have chosen. */
const effectId = (v: unknown): string => (typeof v === 'string' && v !== '' && v.length <= 64 ? v : 'none');

const asRecord = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

/**
 * The picture settings in a value, from a kept look or a whole state. Anything missing or unusable falls back to where
 * the camera starts, so a look names the whole picture and never inherits what was on before it. The photo or video
 * backdrop is the person's own file, kept only in the session, so it reads as no backdrop. As with the green screen and
 * backdrop actions, a cutout always has a backdrop to show and a backdrop always has a cutout to show it through.
 */
function pictureFrom(value: unknown): LivePicture {
  const v = asRecord(value);
  const cam = asRecord(v.camera);
  let green = mergeGreen({ ...DEFAULT_GREEN }, asRecord(v.green) as Partial<GreenState>);
  let backdrop = v.backdrop === 'media' ? 'none' : effectId(v.backdrop);
  if (backdrop !== 'none' && green.mode === 'off') green = mergeGreen(green, { mode: 'subject' });
  if (green.mode === 'subject' && backdrop === 'none') backdrop = AUTO_GREEN_BACKDROP;
  return {
    look: effectId(v.look),
    lookAmount: finite(v.lookAmount) ? clamp(v.lookAmount, 0, 1) : 1,
    makeup: normalizeMakeup(v.makeup),
    green,
    backdrop,
    frame: effectId(v.frame),
    camera: {
      zoom: finite(cam.zoom) ? clamp(cam.zoom, MIN_CAMERA_ZOOM, MAX_CAMERA_ZOOM) : MIN_CAMERA_ZOOM,
      framing: cam.framing === 'fill' ? 'fill' : 'fit',
    },
  };
}

/** The picture settings of a state, as a value to keep. Taking it on again makes the same picture. */
export function pictureOf(state: LiveState): LivePicture {
  return pictureFrom(state);
}

/** A picture read back from storage or a backup, or null when the value isn't an object. */
export function readPicture(raw: unknown): LivePicture | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? pictureFrom(raw) : null;
}

function patchItem(item: LiveItem, patch: ItemPatch): LiveItem {
  const pose: Pick<Placed, 'x' | 'y' | 'scale' | 'rotation'> = {
    x: finite(patch.x) ? clamp(patch.x, -0.5, 0.5) : item.x,
    y: finite(patch.y) ? clamp(patch.y, -0.5, 0.5) : item.y,
    scale: finite(patch.scale) ? clamp(patch.scale, MIN_SCALE, MAX_SCALE) : item.scale,
    rotation: finite(patch.rotation) ? wrapDegrees(patch.rotation) : item.rotation,
  };
  if (item.kind === 'text') {
    return { ...item, ...pose, text: patch.text ?? item.text, presetId: patch.presetId ?? item.presetId };
  }
  return { ...item, ...pose };
}

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case 'look':
      return state.look === action.id ? state : { ...state, look: action.id };
    case 'lookAmount':
      return { ...state, lookAmount: clamp(action.value, 0, 1) };
    case 'makeup':
      return { ...state, makeup: action.value };
    case 'green': {
      const green = mergeGreen(state.green, action.patch);
      // Auto cutout starts with a visible transparency grid. A chosen photo/video/backdrop replaces it.
      const backdrop = green.mode === 'subject' && state.backdrop === 'none' ? AUTO_GREEN_BACKDROP : state.backdrop === AUTO_GREEN_BACKDROP && green.mode !== 'subject' ? 'none' : state.backdrop;
      return { ...state, green, backdrop };
    }
    case 'backdrop': {
      // A backdrop only shows where something is cut out, so choosing one turns the cutout on.
      const needsCutout = action.id !== 'none' && state.green.mode === 'off';
      return {
        ...state,
        backdrop: action.id,
        green: needsCutout ? mergeGreen(state.green, { mode: 'subject' }) : state.green,
      };
    }
    case 'frame':
      return state.frame === action.id ? state : { ...state, frame: action.id };
    case 'mirror':
      return state.mirror === action.on ? state : { ...state, mirror: action.on };
    case 'camera': {
      const camera: CameraState = {
        framing: action.patch.framing === 'fill' || action.patch.framing === 'fit' ? action.patch.framing : state.camera.framing,
        zoom: finite(action.patch.zoom) ? clamp(action.patch.zoom, MIN_CAMERA_ZOOM, MAX_CAMERA_ZOOM) : state.camera.zoom,
      };
      return camera.framing === state.camera.framing && camera.zoom === state.camera.zoom ? state : { ...state, camera };
    }
    case 'preset':
      return { ...state, ...pictureFrom(action.value) };
    case 'add':
      if (state.items.length >= MAX_ITEMS || state.items.some((item) => item.id === action.item.id)) return state;
      // Through the same limits as an update, so no item can start outside them.
      return { ...state, items: [...state.items, patchItem(action.item, action.item)] };
    case 'update':
      return { ...state, items: state.items.map((item) => (item.id === action.id ? patchItem(item, action.patch) : item)) };
    case 'remove':
      return { ...state, items: state.items.filter((item) => item.id !== action.id) };
    case 'raise': {
      const at = state.items.findIndex((item) => item.id === action.id);
      if (at < 0 || at === state.items.length - 1) return state;
      return { ...state, items: [...state.items.filter((_, i) => i !== at), state.items[at]!] };
    }
  }
}

/** Where the next sticker goes: the middle, nudged so ones added in a row do not hide each other. */
export function spawnPosition(count: number): { x: number; y: number } {
  const step = (count % 5) - 2;
  return { x: step * 0.04, y: -0.05 + step * -0.03 };
}

export function newSticker(effectId: string, count: number): StickerLive {
  return { kind: 'sticker', id: uid('ls_'), effectId, ...spawnPosition(count), scale: 1, rotation: 0 };
}

export function newText(text: string, presetId: string, count: number): TextLive {
  return { kind: 'text', id: uid('lt_'), text, presetId, ...spawnPosition(count), scale: 1, rotation: 0 };
}

/** Applies a two-finger spread to the current camera zoom without allowing values outside what the renderer supports. */
export function cameraPinchZoom(from: number, spread: number): number {
  return clamp((finite(from) ? from : MIN_CAMERA_ZOOM) * (finite(spread) && spread > 0 ? spread : 1), MIN_CAMERA_ZOOM, MAX_CAMERA_ZOOM);
}

/** An angle in degrees brought into (-180, 180]. */
export function wrapDegrees(deg: number): number {
  const wrapped = ((((deg + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/** How a finger or two moved an item since the gesture began: pixels, a scale factor, and degrees. */
export interface Gesture {
  dx: number;
  dy: number;
  scale: number;
  rotation: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The pose an item takes after a gesture, measured from where it was when the gesture started. */
export function applyGesture(item: Pick<Placed, 'x' | 'y' | 'scale' | 'rotation'>, g: Gesture, width: number, height: number) {
  return {
    x: clamp(item.x + g.dx / width, -0.5, 0.5),
    y: clamp(item.y + g.dy / height, -0.5, 0.5),
    scale: clamp(item.scale * g.scale, MIN_SCALE, MAX_SCALE),
    rotation: wrapDegrees(item.rotation + g.rotation),
  };
}

/** What two fingers did between their start points (`a0`, `b0`) and now (`a1`, `b1`): the midpoint's move, the spread, the twist. */
export function pinchDelta(a0: Point, b0: Point, a1: Point, b1: Point): Gesture {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const turn = Math.atan2(b1.y - a1.y, b1.x - a1.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x);
  return {
    dx: (a1.x + b1.x) / 2 - (a0.x + b0.x) / 2,
    dy: (a1.y + b1.y) / 2 - (a0.y + b0.y) / 2,
    scale: d0 > 1e-6 && d1 > 1e-6 ? d1 / d0 : 1,
    rotation: wrapDegrees((turn * 180) / Math.PI),
  };
}
