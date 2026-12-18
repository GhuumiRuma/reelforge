import { afterEach, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAKEUP, hasMakeup, normalizeMakeup, MAKEUP_PRESETS_KEY, readMakeupPresets, saveMakeupPresets,
} from './magicMirror';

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

it('migrates saved legacy looks without changing their original paints', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
  });
  const legacy = {
    lips: { color: '#aa2244', amount: 0.7 },
    blush: { color: '#ee7788', amount: 0.4 },
    eyeshadow: { color: '#7755aa', amount: 0.3 },
  };
  values.set(MAKEUP_PRESETS_KEY, JSON.stringify([{ name: 'Legacy', makeup: legacy }]));

  const makeup = normalizeMakeup(legacy)!;
  expect(makeup).toMatchObject(legacy);
  if ('kind' in makeup) throw new Error('Expected legacy makeup');
  expect(makeup.foundation.amount).toBe(0);
  expect(makeup.eyeliner.amount).toBe(0);
  expect(readMakeupPresets()).toEqual([{ name: 'Legacy', makeup }]);
});

it('does not track a face when all makeup strengths are zero', () => {
  expect(hasMakeup({
    lips: { color: '#b33f59', amount: 0 },
    blush: { color: '#e77885', amount: 0 },
    eyeshadow: { color: '#875da1', amount: 0 },
  })).toBe(false);
  expect(normalizeMakeup({ lips: { color: 'red', amount: 0.5 } })).toBeUndefined();
  expect(hasMakeup(DEFAULT_MAKEUP)).toBe(true);
});
