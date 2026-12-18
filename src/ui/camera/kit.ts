import type { ComponentType } from 'react';
import type { RecordingInfo, TakeResult } from '../../engine/live/session';

/** What the parts of a kit can see of the camera while they are on screen. */
export interface CameraKitState {
  /** a take is being recorded */
  recording: RecordingInfo | null;
  /** the countdown before a take is running */
  counting: boolean;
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
  /** What the button that ends filming says to see and to hear. */
  doneLabel: string;
  /** A take has just started. */
  onBegin?(): void;
  /** A take has finished and its file is in hand. The camera keeps nothing of it. */
  onTake(take: TakeResult): void;
  /** The creator is done. A take in progress has ended and reached `onTake` first. */
  onExit(): void;
}
