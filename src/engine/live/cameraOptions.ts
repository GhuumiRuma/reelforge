export type CameraOptionKey =
  | 'brightness'
  | 'colorTemperature'
  | 'contrast'
  | 'exposureCompensation'
  | 'exposureMode'
  | 'exposureTime'
  | 'focusDistance'
  | 'focusMode'
  | 'iso'
  | 'pan'
  | 'saturation'
  | 'sharpness'
  | 'tilt'
  | 'whiteBalanceMode'
  | 'zoom';

export type CameraOptionFormat = 'number' | 'signed' | 'percent' | 'time' | 'kelvin' | 'zoom';

export interface CameraRangeOption {
  key: Exclude<CameraOptionKey, 'exposureMode' | 'focusMode' | 'whiteBalanceMode'>;
  label: string;
  kind: 'range';
  min: number;
  max: number;
  step: number;
  value: number;
  format: CameraOptionFormat;
}

export interface CameraChoiceOption {
  key: 'exposureMode' | 'focusMode' | 'whiteBalanceMode';
  label: string;
  kind: 'choice';
  choices: string[];
  value: string;
}

export type CameraOption = CameraRangeOption | CameraChoiceOption;

interface RangeDefinition {
  key: CameraRangeOption['key'];
  label: string;
  format: CameraOptionFormat;
}

const RANGE_OPTIONS: RangeDefinition[] = [
  { key: 'zoom', label: 'Lens zoom', format: 'zoom' },
  { key: 'exposureCompensation', label: 'Exposure', format: 'signed' },
  { key: 'exposureTime', label: 'Exposure time', format: 'time' },
  { key: 'iso', label: 'ISO', format: 'number' },
  { key: 'focusDistance', label: 'Focus distance', format: 'percent' },
  { key: 'colorTemperature', label: 'Color temperature', format: 'kelvin' },
  { key: 'brightness', label: 'Brightness', format: 'percent' },
  { key: 'contrast', label: 'Contrast', format: 'percent' },
  { key: 'saturation', label: 'Saturation', format: 'percent' },
  { key: 'sharpness', label: 'Sharpness', format: 'percent' },
  { key: 'pan', label: 'Lens pan', format: 'percent' },
  { key: 'tilt', label: 'Lens tilt', format: 'percent' },
];

const CHOICE_OPTIONS: { key: CameraChoiceOption['key']; label: string }[] = [
  { key: 'focusMode', label: 'Focus' },
  { key: 'exposureMode', label: 'Exposure mode' },
  { key: 'whiteBalanceMode', label: 'White balance' },
];

const finiteRange = (value: unknown): value is { min: number; max: number; step?: number } => {
  if (!value || typeof value !== 'object') return false;
  const range = value as { min?: unknown; max?: unknown };
  return typeof range.min === 'number' && Number.isFinite(range.min) && typeof range.max === 'number' && Number.isFinite(range.max) && range.max > range.min;
};

const finiteValue = (value: unknown, min: number, max: number): number => {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : min;
  return Math.min(max, Math.max(min, n));
};

/**
 * Turns the browser's reported camera capabilities into controls ReelForge can render.
 * Unsupported and read-only constraints are deliberately omitted.
 */
export function readCameraOptions(track: MediaStreamTrack | null): CameraOption[] {
  if (!track?.getCapabilities) return [];
  let caps: Record<string, unknown>;
  try {
    caps = track.getCapabilities() as unknown as Record<string, unknown>;
  } catch {
    return [];
  }
  const settings = track.getSettings() as unknown as Record<string, unknown>;
  const out: CameraOption[] = [];

  for (const def of RANGE_OPTIONS) {
    const range = caps[def.key];
    if (!finiteRange(range)) continue;
    const span = range.max - range.min;
    const step = typeof range.step === 'number' && Number.isFinite(range.step) && range.step > 0 ? range.step : Math.max(span / 100, 0.01);
    out.push({
      ...def,
      kind: 'range',
      min: range.min,
      max: range.max,
      step,
      value: finiteValue(settings[def.key], range.min, range.max),
    });
  }

  for (const def of CHOICE_OPTIONS) {
    const choices = caps[def.key];
    if (!Array.isArray(choices) || choices.length < 2 || !choices.every((item) => typeof item === 'string')) continue;
    const current = settings[def.key];
    out.push({ ...def, kind: 'choice', choices, value: typeof current === 'string' && choices.includes(current) ? current : choices[0]! });
  }

  return out;
}

/** Validates one option against the current device report before applying its browser constraint. */
export function cameraConstraint(track: MediaStreamTrack | null, key: CameraOptionKey, value: number | string): MediaTrackConstraintSet | null {
  const option = readCameraOptions(track).find((item) => item.key === key);
  if (!option) return null;
  if (option.kind === 'range') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < option.min || value > option.max) return null;
  } else if (typeof value !== 'string' || !option.choices.includes(value)) return null;
  const constraint: MediaTrackConstraintSet = {};
  Object.assign(constraint, { [key]: value });
  return constraint;
}
