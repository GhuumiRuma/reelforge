import { afterEach, describe, expect, it, vi } from 'vitest';
import { type EffectDef, type Painter, effectsOf, effectsVersion, getEffect, onEffectsChanged, registerEffect } from './effects';

const paint: Painter = () => {};

// The registry lives for the whole file, so every test registers under its own ids and takes them out again.
const added: (() => void)[] = [];
function add(def: EffectDef) {
  const remove = registerEffect(def);
  added.push(remove);
  return remove;
}

afterEach(() => {
  while (added.length) added.pop()!();
});

const ids = (kind: 'frame' | 'sticker') => effectsOf(kind).map((e) => e.id);

describe('the effect registry', () => {
  it('lists the effects of a kind in the order they were registered', () => {
    add({ kind: 'frame', id: 'order-a', name: 'A', paint });
    add({ kind: 'sticker', id: 'order-s', name: 'S', paint });
    add({ kind: 'frame', id: 'order-b', name: 'B', paint });
    expect(ids('frame')).toEqual(['order-a', 'order-b']);
    expect(ids('sticker')).toEqual(['order-s']);
  });

  it('finds an effect by kind and id, and keeps the same id apart across kinds', () => {
    const frame: EffectDef = { kind: 'frame', id: 'shared', name: 'Frame', paint };
    const sticker: EffectDef = { kind: 'sticker', id: 'shared', name: 'Sticker', paint };
    add(frame);
    add(sticker);
    expect(getEffect('frame', 'shared')).toBe(frame);
    expect(getEffect('sticker', 'shared')).toBe(sticker);
    expect(getEffect('backdrop', 'shared')).toBeUndefined();
  });

  it('hands out a new array each time, so a caller cannot change the registry', () => {
    add({ kind: 'frame', id: 'copy', name: 'Copy', paint });
    const list = effectsOf('frame');
    list.length = 0;
    expect(ids('frame')).toEqual(['copy']);
  });

  it('replaces an effect with the same kind and id and keeps its place in the list', () => {
    add({ kind: 'frame', id: 'place-a', name: 'A', paint });
    add({ kind: 'frame', id: 'place-b', name: 'B', paint });
    const newer: EffectDef = { kind: 'frame', id: 'place-a', name: 'A again', paint };
    add(newer);
    expect(ids('frame')).toEqual(['place-a', 'place-b']);
    expect(getEffect('frame', 'place-a')).toBe(newer);
  });

  it('removes an effect through the function registering it returned', () => {
    const remove = add({ kind: 'sticker', id: 'gone', name: 'Gone', paint });
    remove();
    expect(getEffect('sticker', 'gone')).toBeUndefined();
    expect(ids('sticker')).toEqual([]);
  });

  it('ignores the remove function of an effect that was replaced, so it cannot delete its replacement', () => {
    const removeOld = add({ kind: 'sticker', id: 'swap', name: 'Old', paint });
    const next: EffectDef = { kind: 'sticker', id: 'swap', name: 'New', paint };
    add(next);
    const before = effectsVersion();
    removeOld();
    expect(getEffect('sticker', 'swap')).toBe(next);
    expect(effectsVersion()).toBe(before);
  });

  it('tells listeners about every add, replace and remove, and changes its version each time', () => {
    const listener = vi.fn();
    const off = onEffectsChanged(listener);
    const start = effectsVersion();
    add({ kind: 'frame', id: 'watch', name: 'Watch', paint });
    const remove = add({ kind: 'frame', id: 'watch', name: 'Watch again', paint });
    remove();
    expect(listener).toHaveBeenCalledTimes(3);
    expect(effectsVersion()).toBe(start + 3);
    off();
  });

  it('stops telling a listener once it unsubscribes, even from inside its own call', () => {
    const calls: string[] = [];
    const offOnce = onEffectsChanged(() => {
      calls.push('once');
      offOnce();
    });
    const offAlways = onEffectsChanged(() => calls.push('always'));
    add({ kind: 'frame', id: 'sub-1', name: 'One', paint });
    add({ kind: 'frame', id: 'sub-2', name: 'Two', paint });
    offAlways();
    expect(calls).toEqual(['once', 'always', 'always']);
  });
});
