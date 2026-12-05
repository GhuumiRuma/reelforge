/**
 * Why the camera might not open, and what to tell the person. Pure so it runs under test: the camera screen hands
 * whatever it caught to `classifyLiveError` and shows the result.
 */

export type LiveErrorCode = 'denied' | 'no-camera' | 'busy' | 'insecure' | 'unsupported' | 'webgl' | 'unknown';

export interface LiveProblem {
  code: LiveErrorCode;
  title: string;
  message: string;
  /** whether opening the camera again could work: when false the screen only offers to pick a video */
  retry: boolean;
}

/** An error the camera raises itself, carrying the reason so it is not guessed from the message. */
export class LiveError extends Error {
  readonly code: LiveErrorCode;
  constructor(code: LiveErrorCode, message: string) {
    super(message);
    this.name = 'LiveError';
    this.code = code;
  }
}

/** What the browser offers, as plain booleans so the check does not need a browser. */
export interface LiveEnvironment {
  mediaDevices: boolean;
  secure: boolean;
  recorder: boolean;
  captureStream: boolean;
}

/** The reason the camera cannot work here at all, or null when it can at least try. */
export function unsupportedReason(env: LiveEnvironment): LiveErrorCode | null {
  if (!env.mediaDevices) return env.secure ? 'unsupported' : 'insecure';
  if (!env.recorder || !env.captureStream) return 'unsupported';
  return null;
}

const PROBLEMS: Record<LiveErrorCode, Omit<LiveProblem, 'code'>> = {
  denied: {
    title: 'Camera access is blocked',
    message: 'ReelForge needs your camera and microphone to record. Allow both in your browser or phone settings, then try again.',
    retry: true,
  },
  'no-camera': {
    title: 'No camera found',
    message: 'ReelForge could not find a camera on this device. Connect one and try again, or pick a video instead.',
    retry: true,
  },
  busy: {
    title: 'The camera is in use',
    message: 'Another app or tab is using the camera. Close it, then try again.',
    retry: true,
  },
  insecure: {
    title: 'The camera needs a secure page',
    message: 'Browsers only allow the camera on https pages. Open ReelForge from its https address, or pick a video instead.',
    retry: false,
  },
  unsupported: {
    title: 'This browser cannot record here',
    message: 'It cannot record video from the camera. Try a recent Chrome, Edge, Safari or Firefox, or pick a video instead.',
    retry: false,
  },
  webgl: {
    title: 'Live effects need graphics acceleration',
    message: 'This device cannot draw them. Turn on hardware acceleration in your browser, or pick a video instead.',
    retry: false,
  },
  unknown: {
    title: 'The camera did not start',
    message: 'Something went wrong while opening it.',
    retry: true,
  },
};

const BY_NAME: Record<string, LiveErrorCode> = {
  NotAllowedError: 'denied',
  PermissionDeniedError: 'denied',
  SecurityError: 'denied',
  NotFoundError: 'no-camera',
  DevicesNotFoundError: 'no-camera',
  OverconstrainedError: 'no-camera',
  ConstraintNotSatisfiedError: 'no-camera',
  NotReadableError: 'busy',
  TrackStartError: 'busy',
  AbortError: 'busy',
};

function isCode(value: unknown): value is LiveErrorCode {
  return typeof value === 'string' && Object.hasOwn(PROBLEMS, value);
}

/** Turns anything thrown while opening the camera into a heading, an explanation and whether trying again can help. */
export function classifyLiveError(error: unknown): LiveProblem {
  const raw = error as { code?: unknown; name?: unknown; message?: unknown } | null | undefined;
  const message = typeof raw?.message === 'string' ? raw.message : '';
  let code: LiveErrorCode = 'unknown';
  if (isCode(raw?.code)) code = raw.code;
  else if (typeof raw?.name === 'string' && Object.hasOwn(BY_NAME, raw.name)) code = BY_NAME[raw.name]!;
  else if (/webgl/i.test(message)) code = 'webgl';
  const known = PROBLEMS[code];
  return { code, ...known, message: code === 'unknown' && message ? message : known.message };
}
