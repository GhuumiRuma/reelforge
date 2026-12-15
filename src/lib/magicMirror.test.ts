import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_MAKEUP, hasMakeup, MAKEUP_PRESETS_KEY, readMakeupPresets, saveMakeupPresets } from './magicMirror';

afterEach(() => vi.unstubAllGlobals());

it('round trips saved looks and filters unusable entries from restored preferences', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
  });
  const rose = { name: 'Rose', makeup: DEFAULT_MAKEUP };
  saveMakeupPresets([rose]);
  const stored = JSON.parse(values.get(MAKEUP_PRESETS_KEY)!);
  stored.push(null, { name: 'Broken', makeup: { ...DEFAULT_MAKEUP, lips: { color: 'red', amount: 0.6 } } });
  values.set(MAKEUP_PRESETS_KEY, JSON.stringify(stored));
  expect(readMakeupPresets()).toEqual([rose]);
});

it('does not track a face when all makeup strengths are zero', () => {
  expect(hasMakeup({
    lips: { color: '#b33f59', amount: 0 },
    blush: { color: '#e77885', amount: 0 },
    eyeshadow: { color: '#875da1', amount: 0 },
  })).toBe(false);
  expect(hasMakeup(DEFAULT_MAKEUP)).toBe(true);
});
