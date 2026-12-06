import { describe, expect, it } from 'vitest';
import { formatRange } from './OptionsTray';

describe('camera option formatting', () => {
  it('converts Image Capture exposure units before formatting', () => {
    expect(formatRange(9, 0, 10000, 'time')).toBe('900 µs');
    expect(formatRange(10, 0, 10000, 'time')).toBe('1 ms');
    expect(formatRange(100, 0, 10000, 'time')).toBe('10 ms');
  });
});
