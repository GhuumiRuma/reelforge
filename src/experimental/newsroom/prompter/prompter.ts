/**
 * The teleprompter's scrolling and settings, apart from the screen that draws them.
 *
 * Speed is in words a minute, the way a presenter thinks of it, and turned into pixels a second from how tall the
 * script is drawn. A position is how far, in pixels, the text has moved up past the reading line: 0 is the first line
 * at the reading line, and the end is the whole script gone past it.
 */
import { clamp } from '../../../lib/shared/util';

export const WPM = { min: 60, max: 300, step: 10, fallback: 150 } as const;
export const SIZE = { min: 20, max: 56, step: 2, fallback: 30 } as const;
export const OPACITY = { min: 0.5, max: 1, fallback: 0.85 } as const;

/** Where the reading line sits, as a share of the prompter's height. It is near the top, close to the lens. */
export const READ_LINE = 0.28;

/** The longest gap between frames that counts as time passing, in seconds, so a stalled frame doesn't make the text leap. */
export const MAX_FRAME_GAP = 0.1;

/** How much of the prompter one step moves when motion is reduced, as a share of its height. */
const PAGE = 0.7;

/** What a presenter sets for the prompter. It is kept between shows. */
export interface PrompterPrefs {
  wpm: number;
  /** the text size, in pixels */
  size: number;
  /** how solid the panel behind the text is, so a lower value lets more of the picture show through */
  opacity: number;
  /** the text is flipped left to right, for a prompter glass that reflects it */
  mirror: boolean;
  /** the line the text is read at is drawn across the prompter */
  band: boolean;
  /** the text starts to scroll as soon as a recording starts, instead of waiting for play */
  autoStart: boolean;
}

export const DEFAULT_PREFS: PrompterPrefs = {
  wpm: WPM.fallback,
  size: SIZE.fallback,
  opacity: OPACITY.fallback,
  mirror: false,
  band: true,
  autoStart: true,
};

/** Settings read back from storage. Anything missing or out of range is replaced by the usual value or the nearest limit. */
export function sanitizePrefs(raw: unknown): PrompterPrefs {
  const r = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : fallback);
  return {
    wpm: Math.round(num(r.wpm, WPM.min, WPM.max, WPM.fallback)),
    size: Math.round(num(r.size, SIZE.min, SIZE.max, SIZE.fallback)),
    opacity: num(r.opacity, OPACITY.min, OPACITY.max, OPACITY.fallback),
    mirror: r.mirror === true,
    // the two options that are on by default stay on for settings saved before they existed
    band: r.band !== false,
    autoStart: r.autoStart !== false,
  };
}

/** How fast the text moves for a pace in words a minute, given the height the whole script is drawn at. */
export function pixelsPerSecond(wpm: number, height: number, words: number): number {
  if (!(wpm > 0) || !(height > 0) || !(words > 0)) return 0;
  return (wpm / 60) * (height / words);
}

/** The pace that makes a script of this many words last `seconds`. */
export function fitWpm(words: number, seconds: number): number {
  if (!(words > 0) || !(seconds > 0)) return WPM.fallback;
  return clamp(Math.round((words / seconds) * 60), WPM.min, WPM.max);
}

/** The next pace up or down. A pace between steps, such as one fitted to a time, goes to the step beyond it. */
export function stepWpm(wpm: number, direction: 1 | -1): number {
  const grid = wpm / WPM.step;
  const next = direction > 0 ? Math.floor(grid + 1e-9) + 1 : Math.ceil(grid - 1e-9) - 1;
  return clamp(next * WPM.step, WPM.min, WPM.max);
}

/** The next text size up or down. */
export function stepSize(size: number, direction: 1 | -1): number {
  return clamp(size + direction * SIZE.step, SIZE.min, SIZE.max);
}

/** Moves the text on for the time since the last frame. The time counts only up to MAX_FRAME_GAP, and a clock that went back counts for none. */
export function stepScroll(pos: number, last: number, now: number, rate: number, max: number): { pos: number; atEnd: boolean } {
  const seconds = clamp((now - last) / 1000, 0, MAX_FRAME_GAP);
  const next = clamp(pos + rate * seconds, 0, Math.max(0, max));
  return { pos: next, atEnd: max > 0 && next >= max };
}

/** Moves the text by a drag: a finger sliding up pulls the text up, so the script goes on. */
export function nudge(pos: number, dy: number, max: number): number {
  return clamp(pos - dy, 0, Math.max(0, max));
}

/** Moves the text a page on or back, for when motion is reduced and nothing scrolls on its own. */
export function stepPage(pos: number, height: number, max: number, direction: 1 | -1): number {
  return clamp(pos + direction * height * PAGE, 0, Math.max(0, max));
}

/** How much of the script has gone past the reading line, from 0 to 1. */
export function progressOf(pos: number, max: number): number {
  return max > 0 ? clamp(pos / max, 0, 1) : 0;
}

/** How long the script has left at this speed, in seconds. */
export function secondsLeft(pos: number, max: number, rate: number): number {
  return rate > 0 ? Math.max(0, max - pos) / rate : 0;
}
