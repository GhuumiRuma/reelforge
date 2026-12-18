import { Pencil, X } from 'lucide-react';
import { useRef, useSyncExternalStore } from 'react';
import type { PointerEvent, WheelEvent } from 'react';
import { hitTopmost } from '../../../engine/camera/rendering/scene';
import type { LiveQuad } from '../../../engine/camera/rendering/scene';
import { OUTPUT_H, OUTPUT_W } from '../../../engine/camera/session';
import { applyGesture, cameraPinchZoom, pinchDelta } from '../../../engine/camera/state';
import type { Gesture, ItemPatch, LiveItem, Point } from '../../../engine/camera/state';
import { clamp } from '../../../lib/shared/util';
import type { QuadStore } from '../useLiveSession';

/** Reach around a sticker, in screen pixels, so a small one is still easy to grab. */
const GRAB = 16;
/** A touch that moves less than this and ends within `TAP_MS` was a tap. */
const TAP_SLOP = 10;
const TAP_MS = 500;
/** Where the little toolbar over a selection stops being able to sit above it. */
const TOOLS_ROOM = 0.1;

type Pose = Pick<LiveItem, 'x' | 'y' | 'scale' | 'rotation'>;

interface Touch {
  /** the sticker or text being moved, or null for a touch that began on empty space */
  target: string | null;
  /** where that item was when this stage of the gesture began */
  pose: Pose | null;
  a: { id: number; from: Point };
  b: { id: number; from: Point } | null;
  /** camera zoom when a second finger began on empty picture */
  zoom: number;
  moved: boolean;
  startedAt: number;
}

export interface StageProps {
  quads: QuadStore;
  items: readonly LiveItem[];
  selectedId: string | null;
  /** the next tap chooses a color from the picture */
  picking: boolean;
  /** the current camera framing zoom */
  zoom: number;
  onSelect: (id: string | null) => void;
  onRaise: (id: string) => void;
  onUpdate: (id: string, patch: ItemPatch) => void;
  onRemove: (id: string) => void;
  onEdit: (id: string) => void;
  /** a tap on the picture that touched nothing */
  onTapEmpty: () => void;
  /** where a color was chosen, as a fraction across and down the picture */
  onPick: (nx: number, ny: number) => void;
  /** a pinch on empty picture changes the camera rather than a placed item */
  onCameraZoom: (zoom: number) => void;
}

/**
 * The touch layer over the picture. A finger drags the sticker or text under it, two fingers resize and turn it, and a
 * tap on empty space puts the selection away. It only reports what changed; the camera state is the screen's.
 */
export function Stage({ quads, items, selectedId, picking, zoom, onSelect, onRaise, onUpdate, onRemove, onEdit, onTapEmpty, onPick, onCameraZoom }: StageProps) {
  const surface = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const touch = useRef<Touch | null>(null);

  const poseOf = (id: string | null): Pose | null => {
    const item = id === null ? undefined : items.find((it) => it.id === id);
    return item ? { x: item.x, y: item.y, scale: item.scale, rotation: item.rotation } : null;
  };

  const local = (e: PointerEvent<HTMLDivElement>) => {
    const rect = surface.current!.getBoundingClientRect();
    return { rect, point: { x: e.clientX - rect.left, y: e.clientY - rect.top } };
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (!surface.current || e.button > 0) return;
    const { rect, point } = local(e);
    try {
      surface.current.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    pointers.current.set(e.pointerId, point);
    const now = touch.current;
    if (!now) {
      let target: string | null = null;
      if (!picking) {
        const scale = OUTPUT_W / rect.width;
        target = hitTopmost(quads.get(), point.x * scale, point.y * (OUTPUT_H / rect.height), GRAB * scale);
        if (target) {
          onSelect(target);
          onRaise(target);
        }
      }
      touch.current = { target, pose: poseOf(target), a: { id: e.pointerId, from: point }, b: null, zoom, moved: false, startedAt: performance.now() };
      return;
    }
    if (now.b || picking) return;
    // A pinch on an item resizes it; on empty picture it operates the camera.
    const target = now.target;
    const first = pointers.current.get(now.a.id);
    if (!first) return;
    touch.current = {
      ...now,
      target,
      pose: poseOf(target),
      a: { id: now.a.id, from: first },
      b: { id: e.pointerId, from: point },
      zoom,
      moved: true,
    };
  };

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const now = touch.current;
    if (!now || !pointers.current.has(e.pointerId)) return;
    const { rect, point } = local(e);
    pointers.current.set(e.pointerId, point);
    const a = pointers.current.get(now.a.id);
    if (!a) return;
    if (!now.target || !now.pose) {
      const b = now.b ? pointers.current.get(now.b.id) : undefined;
      if (now.b && b) {
        const delta = pinchDelta(now.a.from, now.b.from, a, b);
        onCameraZoom(cameraPinchZoom(now.zoom, delta.scale));
        now.moved = true;
      } else if (Math.hypot(a.x - now.a.from.x, a.y - now.a.from.y) > TAP_SLOP) {
        now.moved = true;
      }
      return;
    }
    const b = now.b ? pointers.current.get(now.b.id) : undefined;
    const delta: Gesture =
      now.b && b ? pinchDelta(now.a.from, now.b.from, a, b) : { dx: a.x - now.a.from.x, dy: a.y - now.a.from.y, scale: 1, rotation: 0 };
    if (Math.hypot(delta.dx, delta.dy) > TAP_SLOP || delta.scale !== 1 || delta.rotation !== 0) now.moved = true;
    onUpdate(now.target, applyGesture(now.pose, delta, rect.width, rect.height));
  };

  const up = (e: PointerEvent<HTMLDivElement>) => {
    const now = touch.current;
    if (!pointers.current.delete(e.pointerId) || !now) return;
    if (now.b) {
      // One finger of a pinch lifted. The other carries on as a drag from where the item is now.
      const stays = now.a.id === e.pointerId ? now.b : now.a;
      const at = pointers.current.get(stays.id);
      if (at) {
        touch.current = { ...now, pose: poseOf(now.target), a: { id: stays.id, from: at }, b: null };
        return;
      }
    }
    touch.current = null;
    if (e.type !== 'pointerup') return;
    const { rect, point } = local(e);
    if (picking) return onPick(clamp(point.x / rect.width, 0, 1), clamp(point.y / rect.height, 0, 1));
    if (!now.moved && !now.target && performance.now() - now.startedAt < TAP_MS) {
      onSelect(null);
      onTapEmpty();
    }
  };

  // A mouse has no pinch, so its wheel resizes the selection and, with shift, turns it.
  const wheel = (e: WheelEvent<HTMLDivElement>) => {
    if (picking) return;
    const item = picking ? undefined : items.find((it) => it.id === selectedId);
    if (!item) {
      onCameraZoom(cameraPinchZoom(zoom, Math.exp(-(e.deltaY || e.deltaX) * 0.002)));
      return;
    }
    const amount = e.deltaY || e.deltaX;
    onUpdate(item.id, e.shiftKey ? { rotation: item.rotation + amount * 0.1 } : { scale: item.scale * Math.exp(-amount * 0.002) });
  };

  const selected = items.find((item) => item.id === selectedId);
  return (
    <>
      <div
        ref={surface}
        className="cam-surface"
        data-picking={picking || undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onWheel={wheel}
      />
      {selected && !picking && <Selection quads={quads} item={selected} onRemove={onRemove} onEdit={onEdit} />}
    </>
  );
}

/** The outline around the selected item and the buttons to delete it or, for text, change what it says. */
function Selection({ quads, item, onRemove, onEdit }: { quads: QuadStore; item: LiveItem; onRemove: (id: string) => void; onEdit: (id: string) => void }) {
  const all = useSyncExternalStore(quads.subscribe, quads.get);
  const quad: LiveQuad | undefined = all.find((q) => q.id === item.id);
  if (!quad) return null;
  const cos = Math.abs(Math.cos(quad.rot));
  const sin = Math.abs(Math.sin(quad.rot));
  const boxH = quad.w * sin + quad.h * cos;
  const above = quad.cy - boxH / 2 > OUTPUT_H * TOOLS_ROOM;
  const toolsX = clamp(quad.cx / OUTPUT_W, 0.16, 0.84);
  const toolsY = (above ? quad.cy - boxH / 2 : quad.cy + boxH / 2) / OUTPUT_H;
  return (
    <>
      <div
        className="cam-select"
        style={{
          left: `${(quad.cx / OUTPUT_W) * 100}%`,
          top: `${(quad.cy / OUTPUT_H) * 100}%`,
          width: `${(quad.w / OUTPUT_W) * 100}%`,
          height: `${(quad.h / OUTPUT_H) * 100}%`,
          transform: `translate(-50%, -50%) rotate(${quad.rot}rad)`,
        }}
      />
      <div className="cam-tools" data-edge={above ? 'above' : 'below'} style={{ left: `${toolsX * 100}%`, top: `${toolsY * 100}%` }}>
        {item.kind === 'text' && (
          <button type="button" className="cam-tool" aria-label="Change the text" title="Change the text" onClick={() => onEdit(item.id)}>
            <Pencil size={18} />
          </button>
        )}
        <button type="button" className="cam-tool" aria-label={item.kind === 'text' ? 'Delete the text' : 'Delete the sticker'} title="Delete" onClick={() => onRemove(item.id)}>
          <X size={18} />
        </button>
      </div>
    </>
  );
}
