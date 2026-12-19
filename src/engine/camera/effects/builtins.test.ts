import { describe, expect, it, vi } from 'vitest';
import { FILTERS } from '../../../lib/effects/filters';
import { installBuiltins } from './builtins';
import { type EffectDef, type Painter, registerEffect } from './effects';

// Everything the built-ins register is captured here, so a repeated id (which the registry would quietly merge) shows up.
vi.mock('./effects', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./effects')>();
  return { ...actual, registerEffect: vi.fn(actual.registerEffect) };
});

installBuiltins();
const defs: EffectDef[] = vi.mocked(registerEffect).mock.calls.map(([def]) => def);

type Painted = Extract<EffectDef, { paint?: Painter }> & { paint: Painter };
const painted = defs.filter((d): d is Painted => 'paint' in d && typeof d.paint === 'function');
const label = (d: EffectDef) => `${d.kind}:${d.id}`;

/** A 2D context that records what is drawn and refuses what a real canvas would throw on. */
function fakeContext() {
  const defaults: Record<string, unknown> = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowBlur: 0,
    shadowColor: 'rgba(0, 0, 0, 0)',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    transforms: 0,
    clips: 0,
  };
  const log: string[] = [];
  let state: Record<string, unknown> = { ...defaults };
  const saved: Record<string, unknown>[] = [];
  // arguments that must not be negative, by method
  const radii: Record<string, number[]> = { arc: [2], arcTo: [4], createRadialGradient: [2, 5] };

  const show = (v: unknown) => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v));

  const call = (name: string, args: unknown[]) => {
    args.forEach((a, i) => {
      if (typeof a === 'number' && !Number.isFinite(a)) throw new Error(`${name} was given ${a}`);
      if (typeof a === 'number' && radii[name]?.includes(i) && a < 0) throw new Error(`${name} was given a negative radius`);
    });
    log.push(`${name}(${args.map(show).join(',')})`);
    switch (name) {
      case 'save':
        saved.push({ ...state });
        return undefined;
      case 'restore': {
        const before = saved.pop();
        if (!before) throw new Error('restore without a save');
        state = before;
        return undefined;
      }
      case 'translate':
      case 'rotate':
      case 'scale':
      case 'transform':
      case 'setTransform':
        state.transforms = (state.transforms as number) + 1;
        return undefined;
      case 'clip':
        state.clips = (state.clips as number) + 1;
        return undefined;
      case 'createLinearGradient':
      case 'createRadialGradient':
        return {
          addColorStop(at: number, color: string) {
            if (!(at >= 0 && at <= 1)) throw new Error(`a color stop at ${at}`);
            log.push(`stop(${at},${color})`);
          },
        };
      default:
        return undefined;
    }
  };

  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_t, key) => (typeof key !== 'string' ? undefined : key in state ? state[key] : (...args: unknown[]) => call(key, args)),
    // Settings are logged too: a blink or a twinkle is often nothing but a changing globalAlpha or fillStyle.
    set: (_t, key, value) => {
      if (typeof key === 'string') {
        state[key] = value;
        log.push(`${key}=${show(value)}`);
      }
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;

  return {
    ctx,
    log,
    // What would carry over into the next thing painted on this canvas. shadowColor is not listed: a canvas draws no shadow without a blur or an offset.
    leaks: () => ['globalAlpha', 'globalCompositeOperation', 'shadowBlur', 'transforms', 'clips'].filter((k) => state[k] !== defaults[k]),
    unclosedSaves: () => saved.length,
  };
}

/** The size the camera paints an effect at. */
function sizeOf(def: Painted): [number, number] {
  if (def.kind === 'sticker') {
    const aspect = def.aspect && def.aspect > 0 ? def.aspect : 1;
    return aspect >= 1 ? [512, Math.round(512 / aspect)] : [Math.round(512 * aspect), 512];
  }
  return def.kind === 'backdrop' && def.animated ? [540, 960] : [720, 1280];
}

const TIMES = [0, 0.31, 0.77, 1.37, 2.9];

describe('the built-in effects', () => {
  it('registers every effect once, so none is quietly replaced by another with the same kind and id', () => {
    const keys = defs.map(label);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('installing again adds nothing', () => {
    const before = vi.mocked(registerEffect).mock.calls.length;
    installBuiltins();
    expect(vi.mocked(registerEffect).mock.calls.length).toBe(before);
  });

  it('offers every color grade in the editor, with Normal for the plain picture', () => {
    const looks = defs.filter((d) => d.kind === 'look');
    expect(looks.map((l) => l.id)).toEqual(FILTERS.map((f) => f.id));
    expect(looks[0]).toMatchObject({ id: 'none', name: 'Normal' });
  });

  it('gives every backdrop exactly one way to fill the cut-out, and valid colors', () => {
    const backdrops = defs.filter((d) => d.kind === 'backdrop');
    expect(backdrops.length).toBeGreaterThan(4);
    for (const b of backdrops) {
      const ways = [b.paint, b.color, b.blurred].filter(Boolean);
      expect(ways, label(b)).toHaveLength(1);
      if (b.color) expect(b.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('has some of each kind to pick from', () => {
    for (const kind of ['look', 'backdrop', 'sticker', 'frame'] as const) {
      expect(defs.filter((d) => d.kind === kind).length, kind).toBeGreaterThan(3);
    }
  });

  it('keeps names short enough for the tile under the picture', () => {
    for (const d of defs) {
      expect(d.name.length, label(d)).toBeGreaterThan(0);
      expect(d.name.length, label(d)).toBeLessThanOrEqual(16);
    }
  });
});

describe('what the built-in painters draw', () => {
  it('has painters to check', () => {
    expect(painted.length).toBeGreaterThan(20);
  });

  it.each(painted.map((d) => [label(d), d] as const))('%s draws, at two sizes and over time, without anything a canvas would reject', (_name, def) => {
    const [w, h] = sizeOf(def);
    for (const [pw, ph] of [[w, h], [Math.round(w / 2), Math.round(h / 2)]]) {
      for (const t of TIMES) {
        const fake = fakeContext();
        def.paint(fake.ctx, pw!, ph!, t);
        expect(fake.log.length).toBeGreaterThan(0);
        expect(fake.unclosedSaves()).toBe(0);
      }
    }
  });

  it.each(painted.map((d) => [label(d), d] as const))('%s leaves the canvas as it found it, so the next repaint starts clean', (_name, def) => {
    const [w, h] = sizeOf(def);
    for (const t of TIMES) {
      const fake = fakeContext();
      def.paint(fake.ctx, w, h, t);
      expect(fake.leaks()).toEqual([]);
    }
  });

  it.each(painted.map((d) => [label(d), d] as const))('%s is marked animated exactly when time changes what it draws', (_name, def) => {
    const [w, h] = sizeOf(def);
    const drawings = new Set(
      TIMES.map((t) => {
        const fake = fakeContext();
        def.paint(fake.ctx, w, h, t);
        return fake.log.join('\n');
      }),
    );
    // A still effect is painted once and kept, so it must not depend on time; an animated one is repainted every frame, so it must.
    expect(drawings.size > 1).toBe(!!def.animated);
  });
});
