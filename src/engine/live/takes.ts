/**
 * The arithmetic of recording in takes: which format to record, what the files are called, and how much of the length
 * limit is left. Pure, so it runs under test.
 */

/** Speeds a take can play at in the project. Recording itself always runs in real time. */
export const SPEEDS = [0.3, 0.5, 1, 2, 3] as const;

/** Longest a recording can be, in seconds of finished video. */
export const LIMITS = [15, 60, 180] as const;

/** A take shorter than this is a slipped thumb, so it is not kept. */
export const MIN_TAKE = 0.5;

/** Seconds the camera counts down before a take starts. 0 starts it at once. */
export const COUNTDOWNS = [0, 3, 10] as const;

/** Seconds of finished video after which a take stops by itself. 0 leaves it to the person. */
export const STOP_AFTERS = [0, 5, 10, 15, 30] as const;

/** What the camera remembers between visits. The speed is not kept: slow motion should be a choice each time. */
export interface CameraPrefs {
  limit: number;
  countdown: number;
  stopAfter: number;
}

export const DEFAULT_PREFS: CameraPrefs = { limit: 60, countdown: 0, stopAfter: 0 };

const oneOf = (list: readonly number[], value: unknown, fallback: number) => list.find((n) => n === value) ?? fallback;

/** Brings whatever was stored back to values the screen offers, so an old or edited entry cannot break it. */
export function cleanPrefs(raw: unknown): CameraPrefs {
  const stored = (raw !== null && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof CameraPrefs, unknown>>;
  return {
    limit: oneOf(LIMITS, stored.limit, DEFAULT_PREFS.limit),
    countdown: oneOf(COUNTDOWNS, stored.countdown, DEFAULT_PREFS.countdown),
    stopAfter: oneOf(STOP_AFTERS, stored.stopAfter, DEFAULT_PREFS.stopAfter),
  };
}

export interface Take {
  id: string;
  file: File;
  /** how fast it plays in the project */
  speed: number;
  /** seconds really recorded */
  seconds: number;
}

type Timed = Pick<Take, 'seconds' | 'speed'>;

/** How long a take lasts in the finished video. */
export const outputSeconds = (take: Timed) => take.seconds / take.speed;

export const totalDuration = (takes: readonly Timed[]) => takes.reduce((sum, take) => sum + outputSeconds(take), 0);

/** Seconds of finished video that still fit under the limit. */
export const remainingBudget = (takes: readonly Timed[], limit: number) => Math.max(0, limit - totalDuration(takes));

/** The speed of each take in order, as the project import wants them. */
export const takeSpeeds = (takes: readonly Pick<Take, 'speed'>[]) => takes.map((take) => take.speed);

/**
 * Real seconds a take may run before it stops by itself: when the length limit is full, or after the timer's
 * "stop after" is up. Both are in seconds of finished video, so a faster take runs longer in real time.
 */
export function takeAllowance(speed: number, remaining: number, stopAfter: number): number {
  const finished = stopAfter > 0 ? Math.min(remaining, stopAfter) : remaining;
  return finished * speed;
}

export const formatSpeed = (speed: number) => `${speed}×`;

/** Containers to try, best first: H.264 in MP4 is hardware-encoded on phones, then WebM from VP9 down. */
const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

/** The first format the browser can record, or an empty string to let it choose. */
export function pickRecorderMime(isSupported: (mime: string) => boolean): string {
  return MIME_CANDIDATES.find((mime) => isSupported(mime)) ?? '';
}

/** `video/webm;codecs=vp9` becomes `video/webm`. */
export const baseMime = (mime: string) => mime.split(';')[0]!.trim().toLowerCase();

export const extensionFor = (mime: string) => (baseMime(mime) === 'video/mp4' ? 'mp4' : 'webm');

/** The recorded pieces as a named file, so the project import recognises it as video. */
export function takeFile(chunks: BlobPart[], mime: string, index: number): File {
  const type = baseMime(mime) || 'video/webm';
  return new File(chunks, `Take ${index}.${extensionFor(type)}`, { type });
}
