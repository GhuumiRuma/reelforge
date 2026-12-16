import { expect, it } from 'vitest';
import { errorMessage } from './errors';
import { formatPercent, plural } from './format';

it('rounds fractions to a whole percent', () => {
  expect(formatPercent(0)).toBe('0%');
  expect(formatPercent(0.456)).toBe('46%');
  expect(formatPercent(1.5)).toBe('150%');
});

it('pluralizes by count, with an irregular form when given', () => {
  expect(plural(1, 'clip')).toBe('1 clip');
  expect(plural(0, 'clip')).toBe('0 clips');
  expect(plural(2, 'box', 'boxes')).toBe('2 boxes');
});

it('reads an Error message, else the fallback, else the value as text', () => {
  expect(errorMessage(new Error('disk full'), 'Failed')).toBe('disk full');
  expect(errorMessage('plain', 'Failed')).toBe('Failed');
  expect(errorMessage('plain')).toBe('plain');
  expect(errorMessage(undefined)).toBe('');
  expect(errorMessage(null)).toBe('');
});
