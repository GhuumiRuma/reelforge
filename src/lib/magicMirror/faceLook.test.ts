import { expect, it } from 'vitest';
import { activeLook, readFaceLook } from './faceLook';

it.each([
  ['makeup', 'foundation', { coverage: 0 }, 'coverage', 0.5],
  ...['blush', 'contour', 'highlight', 'browSides', 'eyeliner', 'lashes', 'lowerLashes', 'brows']
    .map((key) => ['makeup', key, { opacity: 0 }, 'opacity', 0.5] as const),
  ['makeup', 'waterline', { opacity: 0, length: 1 }, 'opacity', 0.5],
  ...['opacity', 'liner', 'gloss'].map((field) =>
    ['makeup', 'lips', { opacity: 0, liner: 0, gloss: 0 }, field, 0.5] as const),
  ...['opacity', 'shimmer', 'innerAmount', 'cornerAmount'].map((field) =>
    ['makeup', 'eyeshadow', { opacity: 0, shimmer: 0, innerAmount: 0, cornerAmount: 0 }, field, 0.5] as const),
  ...['smoothing', 'tone', 'glow', 'shine', 'warmth']
    .map((key) => ['touchUp', key, { amount: 0 }, 'amount', key === 'warmth' ? -0.5 : 0.5] as const),
  ...['brighten', 'smooth'].map((field) =>
    ['touchUp', 'underEyes', { brighten: 0, smooth: 0 }, field, 0.5] as const),
  ...['brighten', 'sharpen'].map((field) =>
    ['touchUp', 'eyes', { brighten: 0, sharpen: 0 }, field, 0.5] as const),
  ['touchUp', 'teeth', { whiten: 0 }, 'whiten', 0.5],
] as const)('tracks effective %s %s with %j and %s', (group, feature, zero, field, value) => {
  const make = (on: boolean, strength: number, intensity = 1) => readFaceLook({
    kind: 'face-look', intensity, [group]: { [feature]: { ...zero, on, [field]: strength } },
  })!;
  expect(activeLook(make(true, 0))).toBe(false);
  expect(activeLook(make(false, value))).toBe(false);
  expect(activeLook(make(true, value, 0))).toBe(false);
  expect(activeLook(make(true, value))).toBe(true);
});

it('ignores geometry and strengths that cannot render', () => {
  const look = readFaceLook({
    kind: 'face-look',
    makeup: {
      lips: { on: true, opacity: 0, liner: 0, gloss: 1, finish: 'matte', fullness: 1 },
      eyeshadow: { on: true, opacity: 0, shimmer: 0, innerAmount: 0, cornerAmount: 0, spread: 1 },
      waterline: { on: true, opacity: 1, length: 0 },
    },
    touchUp: { smoothing: { on: true, amount: 0, texture: 1 }, warmth: { on: true, amount: 0 } },
  })!;
  expect(activeLook(look)).toBe(false);
});
