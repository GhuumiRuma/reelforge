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

export function isMakeup(value: unknown): value is Makeup {
  if (!value || typeof value !== 'object') return false;
  return MAKEUP_FEATURES.every((feature) => {
    const paint = (value as Record<string, unknown>)[feature];
    return !!paint && typeof paint === 'object'
      && 'color' in paint && typeof paint.color === 'string' && /^#[\da-f]{6}$/i.test(paint.color)
      && 'amount' in paint && typeof paint.amount === 'number' && paint.amount >= 0 && paint.amount <= 1;
  });
}

export function hasMakeup(value: unknown): value is Makeup {
  return isMakeup(value) && MAKEUP_FEATURES.some((feature) => value[feature].amount > 0);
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
  return value.filter((preset): preset is MakeupPreset =>
    !!preset && typeof preset.name === 'string' && !!preset.name.trim() && isMakeup(preset.makeup));
}

export function saveMakeupPresets(presets: MakeupPreset[]) {
  localStorage.setItem(MAKEUP_PRESETS_KEY, JSON.stringify(presets));
}
