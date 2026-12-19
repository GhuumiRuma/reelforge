import { describe, expect, it } from 'vitest';
import { DEFAULT_ADJUST } from '../editor/defaults';
import { ADJUST_KEYS, FILTERS, computeFx, fxFromPreset } from './filters';

const only = (key: string, value: number) => ({ ...DEFAULT_ADJUST, [key]: value });

describe('turning a look into render parameters', () => {
  it('changes nothing for no look, or a look that does nothing', () => {
    expect(fxFromPreset(undefined, 1)).toBeNull();
    expect(fxFromPreset({}, 1)).toBeNull();
    expect(fxFromPreset({ saturation: 0.4 }, 0)).toBeNull();
  });

  it('scales each tonal value by the amount', () => {
    expect(fxFromPreset({ saturation: 0.4, contrast: -0.2 }, 1)).toMatchObject({ saturation: 0.4, contrast: -0.2, brightness: 0 });
    expect(fxFromPreset({ saturation: 0.4, contrast: -0.2 }, 0.5)).toMatchObject({ saturation: 0.2, contrast: -0.1 });
  });

  it('gives every adjustment a value, so the renderer never reads a missing one', () => {
    const fx = fxFromPreset({ vignette: 0.3 }, 1)!;
    for (const key of ADJUST_KEYS) expect(typeof fx[key]).toBe('number');
  });

  it('adds the adjustments on top, and they still apply with no look at all', () => {
    expect(fxFromPreset({ saturation: 0.4 }, 0.5, { saturation: 0.1 })).toMatchObject({ saturation: expect.closeTo(0.3, 6) });
    expect(fxFromPreset(undefined, 1, { exposure: 0.2 })).toMatchObject({ exposure: 0.2, saturation: 0 });
    expect(fxFromPreset({ saturation: 0.4 }, 0, { exposure: 0.2 })).toMatchObject({ saturation: 0, exposure: 0.2 });
  });

  it('counts sepia alone, or a split tone with some strength, as a change', () => {
    expect(fxFromPreset({ sepia: 0.4 }, 1)).toMatchObject({ sepia: 0.4 });
    expect(fxFromPreset({ splitAmount: 0.4 }, 0.5)).toMatchObject({ splitAmount: 0.2 });
  });

  it('does not count split-tone colors with no strength as a change', () => {
    expect(fxFromPreset({ splitShadow: [0, 0, 1], splitHighlight: [1, 0, 0] }, 1)).toBeNull();
  });

  it('keeps split-tone colors as given, or neutral grey, and never scales them', () => {
    expect(fxFromPreset({ splitShadow: [0.1, 0.2, 0.3], splitHighlight: [0.9, 0.8, 0.7], splitAmount: 0.5 }, 0.5)).toMatchObject({
      splitShadow: [0.1, 0.2, 0.3],
      splitHighlight: [0.9, 0.8, 0.7],
    });
    expect(fxFromPreset({ contrast: 0.2 }, 1)).toMatchObject({ splitShadow: [0.5, 0.5, 0.5], splitHighlight: [0.5, 0.5, 0.5], splitAmount: 0 });
  });

  it('ignores a change too small to see', () => {
    expect(fxFromPreset({ saturation: 0.00005 }, 1)).toBeNull();
    expect(fxFromPreset(undefined, 1, { saturation: -0.00005 })).toBeNull();
  });
});

describe('turning a clip into render parameters', () => {
  it('changes nothing for the None filter or one that does not exist, until something is adjusted', () => {
    expect(computeFx({ filter: 'none', filterAmount: 1, adjust: DEFAULT_ADJUST })).toBeNull();
    expect(computeFx({ filter: 'missing', filterAmount: 1, adjust: DEFAULT_ADJUST })).toBeNull();
    expect(computeFx({ filter: 'none', filterAmount: 1, adjust: only('exposure', 0.3) })).toMatchObject({ exposure: 0.3 });
    expect(computeFx({ filter: 'missing', filterAmount: 1, adjust: only('exposure', 0.3) })).toMatchObject({ exposure: 0.3 });
  });

  it('applies a filter by its amount, with the adjustments on top', () => {
    const vivid = FILTERS.find((f) => f.id === 'vivid')!.params;
    expect(computeFx({ filter: 'vivid', filterAmount: 1, adjust: DEFAULT_ADJUST })).toMatchObject(vivid);
    expect(computeFx({ filter: 'vivid', filterAmount: 0.5, adjust: only('saturation', 0.1) })).toMatchObject({
      saturation: expect.closeTo(vivid.saturation! * 0.5 + 0.1, 6),
      contrast: expect.closeTo(vivid.contrast! * 0.5, 6),
    });
  });

  it('gives every filter but None something to render', () => {
    for (const filter of FILTERS) {
      const fx = computeFx({ filter: filter.id, filterAmount: 1, adjust: DEFAULT_ADJUST });
      expect(fx === null, filter.id).toBe(filter.id === 'none');
    }
  });
});
