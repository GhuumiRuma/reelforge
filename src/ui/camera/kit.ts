import type { ComponentType } from 'react';
import type { LiveOverlay } from '../../engine/camera/rendering/overlay';
import type { RecordingInfo, TakeResult } from '../../engine/camera/session';
import type { LivePicture } from '../../engine/camera/state';

/** What the parts of a kit can see of the camera while they are on screen. */
export interface CameraKitState {
  /** a take is being recorded */
  recording: RecordingInfo | null;
  /** the countdown before a take is running */
  counting: boolean;
}

/** A request to take a picture on, as a look. Each new object is a new request, even for the same picture. */
export interface CameraKitLook {
  picture: LivePicture;
}

/**
 * Lets another screen use the camera. The camera hands each finished take to the kit instead of gathering them into a
 * new project, and hands the screen back through `onExit` instead of going Home. It records at normal speed, so the
 * speed control is left out.
 *
 * The two parts are drawn over the camera but outside the picture, so nothing in them is ever recorded. They are
 * components, not elements, so they can use hooks, and they must be the same component every render or they remount.
 * The camera's controls let touches through to the picture, so a part takes the ones it needs with
 * `pointer-events: auto`.
 */
export interface CameraKit {
  /** Under the close button and the clock, which sits where the lens is on a phone. It is left out while a color is picked from the picture. */
  Top?: ComponentType<CameraKitState>;
  /** Above the effect tabs and the record button. */
  Strip?: ComponentType<CameraKitState>;
  /**
   * Graphics drawn over the picture and under the stickers, so they are in the preview and in every take. Keep the same
   * list, and the same painters in it, for as long as what they draw is the same: a new painter makes a new canvas.
   */
  overlays?: readonly LiveOverlay[];
  /**
   * A look to put on the picture: its grade, makeup, cutout, backdrop, frame and zoom. It is taken on once for each new
   * object and replaces what was chosen before, which the person can change again. It never touches the camera's saved
   * settings, and it leaves the mirror alone, which follows the camera in use.
   */
  look?: CameraKitLook | null;
  /** The picture's settings, when the camera opens and whenever they change, so the kit can keep them as a look. */
  onPicture?(picture: LivePicture): void;
  /** What the button that ends filming says to see and to hear. */
  doneLabel: string;
  /** A take has just started. */
  onBegin?(): void;
  /** A take has finished and its file is in hand. The camera keeps nothing of it. */
  onTake(take: TakeResult): void;
  /** The creator is done. A take in progress has ended and reached `onTake` first. */
  onExit(): void;
}
