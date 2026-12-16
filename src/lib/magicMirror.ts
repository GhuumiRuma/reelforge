export const MAKEUP_PRESETS_KEY = 'rf-magic-mirror';
export const MAKEUP_FEATURES = [
  'foundation',
  'blush',
  'contour',
  'highlight',
  'browSides',
  'lips',
  'eyeshadow',
  'eyeliner',
  'waterline',
  'lashes',
  'lowerLashes',
  'brows',
] as const;
export type Makeup = Record<typeof MAKEUP_FEATURES[number], { color: string; amount: number }>;
const LEGACY_MAKEUP_FEATURES = ['lips', 'blush', 'eyeshadow'] as const;

export const DEFAULT_MAKEUP: Makeup = {
  foundation: { color: '#e2b79a', amount: 0.3 },
  blush: { color: '#e77885', amount: 0.45 },
  contour: { color: '#8b5e4b', amount: 0.25 },
  highlight: { color: '#fff0d9', amount: 0.25 },
  browSides: { color: '#d99c8a', amount: 0.25 },
  lips: { color: '#b33f59', amount: 0.55 },
  eyeshadow: { color: '#875da1', amount: 0.35 },
  eyeliner: { color: '#1e1718', amount: 0.7 },
  waterline: { color: '#2b2022', amount: 0.6 },
  lashes: { color: '#121010', amount: 0.5 },
  lowerLashes: { color: '#121010', amount: 0.45 },
  brows: { color: '#4b3a31', amount: 0.4 },
};

function isPaint(value: unknown): value is Makeup[keyof Makeup] {
  return !!value && typeof value === 'object'
    && 'color' in value && typeof value.color === 'string' && /^#[\da-f]{6}$/i.test(value.color)
    && 'amount' in value && typeof value.amount === 'number' && value.amount >= 0 && value.amount <= 1;
}

export function isMakeup(value: unknown): value is Makeup {
  if (!value || typeof value !== 'object') return false;
  return MAKEUP_FEATURES.every((feature) => isPaint((value as Record<string, unknown>)[feature]));
}

/** Expands pre-feature-set looks with disabled new paints so their appearance stays unchanged. */
export function normalizeMakeup(value: unknown): Makeup | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Record<string, unknown>;
  if (!LEGACY_MAKEUP_FEATURES.every((feature) => isPaint(source[feature]))) return undefined;
  const normalized = {} as Makeup;
  for (const feature of MAKEUP_FEATURES) {
    const paint = source[feature];
    if (paint === undefined) normalized[feature] = { ...DEFAULT_MAKEUP[feature], amount: 0 };
    else {
      if (!isPaint(paint)) return undefined;
      normalized[feature] = { color: paint.color, amount: paint.amount };
    }
  }
  return normalized;
}

export function hasMakeup(value: unknown): boolean {
  const makeup = normalizeMakeup(value);
  return !!makeup && MAKEUP_FEATURES.some((feature) => makeup[feature].amount > 0);
}

export interface MakeupPreset {
  name: string;
  makeup: Makeup;
}

export function readMakeupPresets(): MakeupPreset[] {
  const raw = localStorage.getItem(MAKEUP_PRESETS_KEY);
  if (!raw) return [];
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value)) return [];
  const presets: MakeupPreset[] = [];
  for (const preset of value) {
    if (!preset || typeof preset !== 'object' || !('name' in preset) || typeof preset.name !== 'string' || !preset.name.trim()) continue;
    const makeup = normalizeMakeup('makeup' in preset ? preset.makeup : undefined);
    if (makeup) presets.push({ name: preset.name, makeup });
  }
  return presets;
}

export function saveMakeupPresets(presets: MakeupPreset[]) {
  localStorage.setItem(MAKEUP_PRESETS_KEY, JSON.stringify(presets));
}
