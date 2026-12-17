// StreamStudio FaceLook v1. Off features retain their settings, including unscaled geometry.
export const makeupDefaults = {
  foundation: { color: '#E2B79A', coverage: 0.3 },
  blush: { color: '#EE8B8B', opacity: 0.3, size: 0.5, lift: 0.5 },
  contour: { color: '#8B5E4B', opacity: 0.25 },
  highlight: { color: '#FFF0D9', opacity: 0.25, softness: 0.6 },
  browSides: { color: '#D99C8A', opacity: 0.25 },
  lips: {
    color: '#C4475D', opacity: 0.55, finish: 'satin', gloss: 0.3, liner: 0,
    linerColor: undefined as string | undefined, fullness: 0,
  },
  eyeshadow: {
    color: '#8E6B5B', color2: '#D8B89C', opacity: 0.4, shimmer: 0.3, spread: 0.5,
    innerColor: '#F1E3D3', innerAmount: 0, cornerColor: '#5A3F4A', cornerAmount: 0,
  },
  eyeliner: { color: '#1E1718', opacity: 0.7, thickness: 0.4, wing: 0.3, wingAngle: 0.25 },
  waterline: { color: '#2B2022', opacity: 0.6, length: 1 },
  lashes: { color: '#121010', opacity: 0.5, length: 0.4, style: 'natural' },
  lowerLashes: { color: '#121010', opacity: 0.45, length: 0.4 },
  brows: { color: '#4B3A31', opacity: 0.4, thickness: 0.5 },
};

export const touchDefaults = {
  smoothing: { amount: 0.4, texture: 0.5 },
  tone: { amount: 0.3 },
  glow: { amount: 0.25 },
  shine: { amount: 0.4 },
  underEyes: { brighten: 0.3, smooth: 0.4 },
  eyes: { brighten: 0.25, sharpen: 0.2 },
  teeth: { whiten: 0.35 },
  warmth: { amount: 0 },
};

export const choices: Record<string, string[]> = {
  finish: ['matte', 'satin', 'gloss', 'metallic'],
  style: ['natural', 'wispy', 'doll', 'cat', 'volume'],
};
type Features<T> = { [K in keyof T]: T[K] & { on: boolean } };
export interface FaceLook {
  kind: 'face-look';
  version: 1;
  name: string;
  intensity: number;
  who: 'main' | 'everyone';
  makeup: Features<typeof makeupDefaults>;
  touchUp: Features<typeof touchDefaults>;
}

export const MAKEUP_FEATURES = Object.keys(makeupDefaults) as (keyof FaceLook['makeup'])[];
export const MAX_LOOK_LENGTH = 64 * 1024;

export function linerColor(lipstick: string) {
  return '#' + lipstick.slice(1).replace(/../g, (hex) =>
    Math.round(parseInt(hex, 16) * 0.7).toString(16).padStart(2, '0')).toUpperCase();
}

export function lookName(name: string) {
  return name.replace(/[\s\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 40).replace(/[\ud800-\udbff]$/, '').trimEnd();
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function strength(value: unknown, fallback: number, min = 0) {
  return typeof value === 'number' && !Number.isNaN(value)
    ? Math.round(Math.max(min, Math.min(1, value)) * 10000) / 10000 : fallback;
}

function group<T extends typeof makeupDefaults | typeof touchDefaults>(defaults: T, input: unknown): Features<T> {
  const result: Record<string, Record<string, unknown>> = {};
  for (const [key, fields] of Object.entries(defaults)) {
    const raw = record(input) ? input[key] : undefined;
    const source = record(raw) ? raw : {};
    const feature: Record<string, unknown> = { on: source.on === true };
    for (const [field, fallback] of Object.entries(fields)) {
      const value = source[field];
      if (typeof fallback === 'number') {
        feature[field] = strength(value, fallback, key === 'warmth' ? -1 : 0);
      } else if (choices[field]) {
        feature[field] = typeof value === 'string' && choices[field].includes(value) ? value : fallback;
      } else {
        const color = typeof value === 'string' ? value.trim().toUpperCase() : '';
        feature[field] = /^#[\dA-F]{6}$/.test(color) ? color
          : /^#[\dA-F]{3}$/.test(color) ? color.replace(/[\dA-F]/g, '$&$&') : fallback;
      }
    }
    result[key] = feature;
  }
  return result as Features<T>;
}

export function readFaceLook(raw: unknown): FaceLook | undefined {
  if (!record(raw) || (raw.kind === undefined ? !record(raw.makeup) && !record(raw.touchUp) : raw.kind !== 'face-look')
    || (raw.version !== undefined && raw.version !== 1)) return undefined;
  return {
    kind: 'face-look', version: 1, name: lookName(typeof raw.name === 'string' ? raw.name : ''),
    intensity: strength(raw.intensity, 1), who: raw.who === 'main' ? 'main' : 'everyone',
    makeup: group(makeupDefaults, raw.makeup), touchUp: group(touchDefaults, raw.touchUp),
  };
}

export function parseFaceLook(text: string): FaceLook {
  if (text.length > MAX_LOOK_LENGTH) throw new Error('This look exceeds 65,536 characters.');
  const look = readFaceLook(JSON.parse(text));
  if (!look) throw new Error('Choose a StreamStudio FaceLook v1 JSON file.');
  return look;
}

export function activeLook(look: FaceLook) {
  const m = look.makeup;
  const t = look.touchUp;
  return look.intensity > 0 && (
    (m.foundation.on && m.foundation.coverage > 0)
    || [m.blush, m.contour, m.highlight, m.browSides, m.eyeliner, m.lashes, m.lowerLashes, m.brows]
      .some((part) => part.on && part.opacity > 0)
    || (m.waterline.on && m.waterline.opacity > 0 && m.waterline.length > 0)
    || (m.lips.on && (m.lips.opacity > 0 || m.lips.liner > 0 || (m.lips.finish !== 'matte' && m.lips.gloss > 0)))
    || (m.eyeshadow.on && (m.eyeshadow.opacity > 0 || m.eyeshadow.shimmer > 0
      || m.eyeshadow.innerAmount > 0 || m.eyeshadow.cornerAmount > 0))
    || [t.smoothing, t.tone, t.glow, t.shine].some((part) => part.on && part.amount > 0)
    || (t.warmth.on && t.warmth.amount !== 0)
    || (t.underEyes.on && (t.underEyes.brighten > 0 || t.underEyes.smooth > 0))
    || (t.eyes.on && (t.eyes.brighten > 0 || t.eyes.sharpen > 0))
    || (t.teeth.on && t.teeth.whiten > 0)
  );
}
