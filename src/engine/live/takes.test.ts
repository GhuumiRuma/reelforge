import { describe, expect, it } from 'vitest';
import {
  COUNTDOWNS,
  DEFAULT_PREFS,
  LIMITS,
  STOP_AFTERS,
  baseMime,
  cleanPrefs,
  extensionFor,
  formatSpeed,
  outputSeconds,
  pickRecorderMime,
  remainingBudget,
  takeAllowance,
  takeFile,
  takeSpeeds,
  totalDuration,
} from './takes';

describe('the remembered camera settings', () => {
  it('keeps values the screen offers', () => {
    expect(cleanPrefs({ limit: 15, countdown: 10, stopAfter: 30 })).toEqual({ limit: 15, countdown: 10, stopAfter: 30 });
    for (const limit of LIMITS) expect(cleanPrefs({ limit }).limit).toBe(limit);
    for (const countdown of COUNTDOWNS) expect(cleanPrefs({ countdown }).countdown).toBe(countdown);
    for (const stopAfter of STOP_AFTERS) expect(cleanPrefs({ stopAfter }).stopAfter).toBe(stopAfter);
  });

  it('falls back to the defaults for anything that is not an object', () => {
    for (const raw of [null, undefined, 'x', 7, true, []]) expect(cleanPrefs(raw)).toEqual(DEFAULT_PREFS);
  });

  it('replaces a value the screen does not offer without touching the others', () => {
    expect(cleanPrefs({ limit: 15, countdown: 7, stopAfter: '10' })).toEqual({ limit: 15, countdown: DEFAULT_PREFS.countdown, stopAfter: DEFAULT_PREFS.stopAfter });
    expect(cleanPrefs({ limit: 9999, countdown: 3 })).toEqual({ ...DEFAULT_PREFS, countdown: 3 });
    expect(cleanPrefs({ limit: '60', countdown: NaN, stopAfter: null })).toEqual(DEFAULT_PREFS);
  });
});

describe('how long takes last in the finished video', () => {
  it('stretches a slow take and squeezes a fast one', () => {
    expect(outputSeconds({ seconds: 4, speed: 0.5 })).toBe(8);
    expect(outputSeconds({ seconds: 10, speed: 2 })).toBe(5);
    expect(outputSeconds({ seconds: 6, speed: 1 })).toBe(6);
  });

  it('adds takes up, each at its own speed', () => {
    expect(totalDuration([])).toBe(0);
    expect(
      totalDuration([
        { seconds: 4, speed: 0.5 },
        { seconds: 10, speed: 2 },
        { seconds: 6, speed: 1 },
      ]),
    ).toBe(19);
  });

  it('counts what is left under the limit, and never goes below zero', () => {
    expect(remainingBudget([], 60)).toBe(60);
    expect(remainingBudget([{ seconds: 20, speed: 1 }], 60)).toBe(40);
    expect(remainingBudget([{ seconds: 10, speed: 0.5 }], 15)).toBe(0);
    expect(remainingBudget([{ seconds: 30, speed: 0.5 }], 15)).toBe(0);
  });

  it('lists the speeds in the order of the takes', () => {
    expect(takeSpeeds([{ speed: 1 }, { speed: 0.3 }, { speed: 3 }])).toEqual([1, 0.3, 3]);
    expect(takeSpeeds([])).toEqual([]);
  });

  it('writes a speed the way the buttons show it', () => {
    expect(formatSpeed(0.5)).toBe('0.5×');
    expect(formatSpeed(1)).toBe('1×');
    expect(formatSpeed(3)).toBe('3×');
  });
});

describe('how long a take may run before it stops by itself', () => {
  it('runs to the end of the limit when no stop time is set', () => {
    expect(takeAllowance(1, 40, 0)).toBe(40);
  });

  it('stops at the stop time when that comes first', () => {
    expect(takeAllowance(1, 40, 10)).toBe(10);
  });

  it('stops at the limit when that comes first', () => {
    expect(takeAllowance(1, 4, 10)).toBe(4);
  });

  it('runs longer in real time for a fast take, because the video it makes is shorter', () => {
    expect(takeAllowance(2, 10, 0)).toBe(20);
    expect(takeAllowance(3, 40, 5)).toBe(15);
  });

  it('runs for less real time for a slow take', () => {
    expect(takeAllowance(0.5, 10, 0)).toBe(5);
  });

  it('allows nothing once the limit is full', () => {
    expect(takeAllowance(1, 0, 10)).toBe(0);
    expect(takeAllowance(2, 0, 0)).toBe(0);
  });
});

describe('choosing what to record', () => {
  it('prefers H.264 in MP4, which phones encode in hardware', () => {
    expect(pickRecorderMime(() => true)).toBe('video/mp4;codecs=avc1,mp4a.40.2');
  });

  it('settles for plain MP4 when it cannot name the codecs', () => {
    expect(pickRecorderMime((m) => m === 'video/mp4' || m.startsWith('video/webm'))).toBe('video/mp4');
  });

  it('uses WebM from VP9 down when MP4 is not on offer', () => {
    expect(pickRecorderMime((m) => m.startsWith('video/webm'))).toBe('video/webm;codecs=vp9,opus');
    expect(pickRecorderMime((m) => m === 'video/webm;codecs=vp8,opus' || m === 'video/webm')).toBe('video/webm;codecs=vp8,opus');
    expect(pickRecorderMime((m) => m === 'video/webm')).toBe('video/webm');
  });

  it('returns nothing when no format is on offer, so the browser picks', () => {
    expect(pickRecorderMime(() => false)).toBe('');
  });

  it('strips the codecs and the case from a format', () => {
    expect(baseMime('video/webm;codecs=vp9,opus')).toBe('video/webm');
    expect(baseMime(' Video/MP4 ; codecs=avc1')).toBe('video/mp4');
    expect(baseMime('')).toBe('');
  });

  it('names the file extension from the container, and falls back to WebM', () => {
    expect(extensionFor('video/mp4;codecs=avc1,mp4a.40.2')).toBe('mp4');
    expect(extensionFor('VIDEO/MP4')).toBe('mp4');
    expect(extensionFor('video/webm;codecs=vp9')).toBe('webm');
    expect(extensionFor('')).toBe('webm');
    expect(extensionFor('video/quicktime')).toBe('webm');
  });
});

describe('a recorded take as a file', () => {
  it('is named by its number and typed by its container, so the project import knows it is video', () => {
    const file = takeFile([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])], 'video/mp4;codecs=avc1,mp4a.40.2', 3);
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('Take 3.mp4');
    expect(file.type).toBe('video/mp4');
    expect(file.size).toBe(5);
  });

  it('is WebM when the browser did not say what it recorded', () => {
    const file = takeFile([new Uint8Array([9])], '', 1);
    expect(file.name).toBe('Take 1.webm');
    expect(file.type).toBe('video/webm');
  });
});
