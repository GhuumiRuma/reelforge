/**
 * Turns the camera's state into one compositor frame. The camera screen and the recording both draw from this, so what
 * is previewed is what is recorded. It only arranges layers; the textures (the video, the matte, the painted
 * stickers) come in through `LiveAssets`, which keeps this file free of the DOM and the GPU.
 */
import type { DrawLayer, FrameSpec, TexRef } from '../../rendering/gl';
import type { FxParams } from '../../../lib/effects/filters';
import { fxFromPreset } from '../../../lib/effects/filters';
import { hexToRgb } from '../../../lib/shared/util';
import { hitTest } from '../../rendering/scene';
import { type OverlayBox, overlayPlace } from './overlay';
import type { LiveItem, LiveState } from '../state';
import type { CameraFraming } from '../state';

const DEG = Math.PI / 180;

/** What shows where the cutout removes the room. */
export type LiveBackdrop =
  | { kind: 'color'; color: string }
  | { kind: 'tex'; tex: LiveTex }
  | { kind: 'blur' };

/** A texture and its pixel size. Text keeps its size in frame pixels at scale 1; everything else keeps its source size. */
export interface LiveTex {
  ref: TexRef;
  w: number;
  h: number;
}

/** A painted overlay, with the box it fills. The texture is as big as the box lands in the frame (see `overlayPlace`). */
export interface LiveOverlayTex {
  tex: LiveTex;
  box: OverlayBox;
}

export interface LiveAssets {
  camera: LiveTex | null;
  /** the person's outline from the AI cutout, when it has one for a recent frame */
  matte: TexRef | null;
  /** the color grade's numbers, or nothing for the plain picture */
  look: Partial<FxParams> | undefined;
  backdrop: LiveBackdrop | null;
  frame: LiveTex | null;
  /** graphics a screen draws over the frame, under the stickers. They are not selectable */
  overlays?: readonly LiveOverlayTex[];
  item(item: LiveItem): LiveTex | null;
}

/** Where an item landed in the frame, in frame pixels, for hit-testing and the selection outline. */
export interface LiveQuad {
  id: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** radians, clockwise */
  rot: number;
}

/** The colour behind everything, when no backdrop covers it. */
export const CLEAR: [number, number, number] = [0.04, 0.04, 0.06];

/** How blurred the room is behind a cut-out person, on the compositor's 0 to 1 scale. */
const ROOM_BLUR = 0.7;
/** Softens the physical lens boundary into the chosen cutout background when a camera feed is letterboxed. */
const CAMERA_EDGE_FEATHER = 0.08;

/** A sticker's longer side, as a fraction of the picture's shorter side, at scale 1. */
export const STICKER_SIZE = 0.3;

/** The size at which a picture covers the frame with nothing left empty, cropping the overflow. */
export function coverSize(sw: number, sh: number, W: number, H: number): [number, number] {
  if (sw <= 0 || sh <= 0) return [W, H];
  const s = Math.max(W / sw, H / sh);
  return [sw * s, sh * s];
}

/** The camera's source size after fitting/filling the output and applying digital zoom. */
export function cameraSize(sw: number, sh: number, W: number, H: number, framing: CameraFraming, zoom: number): [number, number] {
  if (sw <= 0 || sh <= 0) return [W * zoom, H * zoom];
  const base = framing === 'fit' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh);
  return [sw * base * zoom, sh * base * zoom];
}

function layer(tex: TexRef | null, cx: number, cy: number, w: number, h: number, rot = 0): DrawLayer {
  return {
    tex,
    color: [1, 1, 1],
    cx,
    cy,
    w,
    h,
    rot,
    uv: [0, 0, 1, 1],
    opacity: 1,
    blend: 'normal',
    fx: null,
    mask: null,
    chroma: null,
    cutout: null,
  };
}

/** The size an item takes in the frame: text at its scale, a sticker with its longer side set by `STICKER_SIZE`. */
export function itemSize(item: LiveItem, tex: LiveTex, W: number, H: number): [number, number] {
  if (item.kind === 'text') return [tex.w * item.scale, tex.h * item.scale];
  const longer = STICKER_SIZE * Math.min(W, H) * item.scale;
  const aspect = tex.w > 0 && tex.h > 0 ? tex.w / tex.h : 1;
  return aspect >= 1 ? [longer, longer / aspect] : [longer * aspect, longer];
}

export function buildLiveFrame(state: LiveState, assets: LiveAssets, W: number, H: number): { spec: FrameSpec; quads: LiveQuad[] } {
  const { green } = state;
  const cutting = green.mode !== 'off';
  const pageLayers: DrawLayer[] = [];
  let background: { blur: number; layer: DrawLayer } | null = null;

  if (assets.camera) {
    const cam = assets.camera;
    const [cw, ch] = cameraSize(cam.w, cam.h, W, H, state.camera.framing, state.camera.zoom);
    const fx = fxFromPreset(assets.look, state.lookAmount);
    const uv: DrawLayer['uv'] = state.mirror ? [1, 0, 0, 1] : [0, 0, 1, 1];
    const picture: DrawLayer = { ...layer(cam.ref, W / 2, H / 2, cw, ch), uv, fx };
    const [fullW, fullH] = coverSize(cam.w, cam.h, W, H);
    const blurredCamera = () => ({ ...layer(cam.ref, W / 2, H / 2, fullW * state.camera.zoom, fullH * state.camera.zoom), uv, fx });
    const needsFillBehind = cw < W - 1e-6 || ch < H - 1e-6;
    const cutoutEdge: [number, number] = [cw < W - 1e-6 ? CAMERA_EDGE_FEATHER : 0, ch < H - 1e-6 ? CAMERA_EDGE_FEATHER : 0];

    if (!cutting && needsFillBehind) background = { blur: ROOM_BLUR, layer: blurredCamera() };

    if (cutting && assets.backdrop) {
      const behind = assets.backdrop;
      if (behind.kind === 'color') {
        pageLayers.push({ ...layer(null, W / 2, H / 2, W, H), color: hexToRgb(behind.color) });
      } else if (behind.kind === 'tex') {
        const [bw, bh] = coverSize(behind.tex.w, behind.tex.h, W, H);
        pageLayers.push(layer(behind.tex.ref, W / 2, H / 2, bw, bh));
      } else if (green.mode === 'subject') {
        background = { blur: ROOM_BLUR, layer: blurredCamera() };
      }
    } else if (cutting && needsFillBehind && green.mode === 'subject') {
      background = { blur: ROOM_BLUR, layer: blurredCamera() };
    }

    if (green.mode === 'color') {
      picture.chroma = { color: hexToRgb(green.color), similarity: green.similarity, smoothness: green.smoothness };
    } else if (green.mode === 'subject' && assets.matte) {
      picture.cutout = { matte: assets.matte, feather: green.feather, edge: cutoutEdge };
    }
    pageLayers.push(picture);
  }

  const layers: DrawLayer[] = [];
  if (assets.frame) layers.push(layer(assets.frame.ref, W / 2, H / 2, W, H));
  for (const overlay of assets.overlays ?? []) {
    const place = overlayPlace(overlay.box, W, H);
    if (place) layers.push(layer(overlay.tex.ref, place.cx, place.cy, place.w, place.h));
  }

  const quads: LiveQuad[] = [];
  for (const item of state.items) {
    const tex = assets.item(item);
    if (!tex) continue;
    const [w, h] = itemSize(item, tex, W, H);
    const cx = W / 2 + item.x * W;
    const cy = H / 2 + item.y * H;
    const rot = item.rotation * DEG;
    layers.push(layer(tex.ref, cx, cy, w, h, rot));
    quads.push({ id: item.id, cx, cy, w, h, rot });
  }

  return {
    spec: { width: W, height: H, clear: CLEAR, pages: [{ background, layers: pageLayers }], transition: null, layers, seed: 0 },
    quads,
  };
}

/** The topmost item under a point in frame pixels, or null. Items later in the list are drawn on top. */
export function hitTopmost(quads: readonly LiveQuad[], px: number, py: number, pad = 0): string | null {
  for (let i = quads.length - 1; i >= 0; i--) if (hitTest(quads[i]!, px, py, pad)) return quads[i]!.id;
  return null;
}

/**
 * Maps a point on the picture to the matching pixel of the camera's own image, undoing framing, zoom and the mirror.
 * Used to pick the key color from where the person touched. `px` and `py` are in frame pixels.
 */
export function frameToSource(
  px: number,
  py: number,
  W: number,
  H: number,
  sw: number,
  sh: number,
  mirror: boolean,
  framing: CameraFraming = 'fill',
  zoom = 1,
): { x: number; y: number } {
  const [dw, dh] = cameraSize(sw, sh, W, H, framing, zoom);
  let u = (px - (W - dw) / 2) / dw;
  const v = (py - (H - dh) / 2) / dh;
  if (mirror) u = 1 - u;
  return {
    x: Math.min(sw - 1, Math.max(0, Math.floor(u * sw))),
    y: Math.min(sh - 1, Math.max(0, Math.floor(v * sh))),
  };
}
