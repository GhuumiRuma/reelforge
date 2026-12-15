export const MAKEUP_PRESETS_KEY = 'rf-magic-mirror';
export const MAKEUP_FEATURES = ['lips', 'blush', 'eyeshadow'] as const;
export type Makeup = Record<typeof MAKEUP_FEATURES[number], { color: string; amount: number }>;

export const DEFAULT_MAKEUP: Makeup = {
  lips: { color: '#b33f59', amount: 0.55 },
  blush: { color: '#e77885', amount: 0.45 },
  eyeshadow: { color: '#875da1', amount: 0.35 },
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
