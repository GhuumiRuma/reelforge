import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFS,
  MAX_FRAME_GAP,
  WPM,
  fitWpm,
  nudge,
  pixelsPerSecond,
  progressOf,
  sanitizePrefs,
  secondsLeft,
  stepPage,
  stepScroll,
  stepSize,
  stepWpm,
} from './prompter';

describe('pace', () => {
  it('turns words a minute into pixels a second from the height of the script', () => {
    // 120 words drawn 2400px tall is 20px a word; 150 wpm is 2.5 words a second
    expect(pixelsPerSecond(150, 2400, 120)).toBeCloseTo(50);
    expect(pixelsPerSecond(300, 2400, 120)).toBeCloseTo(100);
    expect(pixelsPerSecond(150, 0, 120)).toBe(0);
    expect(pixelsPerSecond(150, 2400, 0)).toBe(0);
    expect(pixelsPerSecond(0, 2400, 120)).toBe(0);
  });

  it('fits a script to a time, within the pace limits', () => {
    expect(fitWpm(150, 60)).toBe(150);
    expect(fitWpm(100, 60)).toBe(100);
    expect(fitWpm(1000, 60)).toBe(WPM.max);
    expect(fitWpm(10, 60)).toBe(WPM.min);
    expect(fitWpm(0, 60)).toBe(WPM.fallback);
    expect(fitWpm(100, 0)).toBe(WPM.fallback);
  });

  it('steps the pace along the grid, and from between steps to the step beyond', () => {
    expect(stepWpm(150, 1)).toBe(160);
    expect(stepWpm(150, -1)).toBe(140);
    expect(stepWpm(148, 1)).toBe(150);
    expect(stepWpm(148, -1)).toBe(140);
    expect(stepWpm(WPM.max, 1)).toBe(WPM.max);
    expect(stepWpm(WPM.min, -1)).toBe(WPM.min);
    expect(stepSize(56, 1)).toBe(56);
    expect(stepSize(20, -1)).toBe(20);
    expect(stepSize(30, 1)).toBe(32);
  });
});

describe('scrolling', () => {
  it('moves by the speed over the time since the last frame', () => {
    expect(stepScroll(0, 1000, 1050, 100, 500)).toEqual({ pos: 5, atEnd: false });
    expect(stepScroll(10, 1000, 1000, 100, 500).pos).toBe(10);
  });

  it('counts no more than one capped gap for a frame that stalled, and none for a clock that went back', () => {
    expect(stepScroll(0, 0, 5000, 100, 500).pos).toBeCloseTo(100 * MAX_FRAME_GAP);
    expect(stepScroll(20, 5000, 4000, 100, 500).pos).toBe(20);
  });

  it('stops at the end, and says so', () => {
    expect(stepScroll(498, 0, 100, 100, 500)).toEqual({ pos: 500, atEnd: true });
    expect(stepScroll(500, 0, 100, 100, 500)).toEqual({ pos: 500, atEnd: true });
    // nothing to read has no end to reach
    expect(stepScroll(0, 0, 100, 100, 0)).toEqual({ pos: 0, atEnd: false });
  });

  it('follows a drag and a page step, and stays inside the script', () => {
    expect(nudge(100, -40, 500)).toBe(140);
    expect(nudge(100, 40, 500)).toBe(60);
    expect(nudge(10, 40, 500)).toBe(0);
    expect(nudge(490, -40, 500)).toBe(500);
    expect(stepPage(0, 200, 500, 1)).toBe(140);
    expect(stepPage(100, 200, 500, -1)).toBe(0);
  });

  it('reports how far through the script it is and how long is left', () => {
    expect(progressOf(250, 500)).toBe(0.5);
    expect(progressOf(600, 500)).toBe(1);
    expect(progressOf(10, 0)).toBe(0);
    expect(secondsLeft(100, 500, 50)).toBe(8);
    expect(secondsLeft(100, 500, 0)).toBe(0);
  });
});

describe('settings', () => {
  it('keeps good values, rounds the whole ones, and replaces the rest', () => {
    expect(sanitizePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(sanitizePrefs({ wpm: 149.6, size: 31.2, opacity: 0.7, mirror: true })).toEqual({ ...DEFAULT_PREFS, wpm: 150, size: 31, opacity: 0.7, mirror: true });
    expect(sanitizePrefs({ wpm: 5000, size: -3, opacity: 9, mirror: 'yes' })).toEqual({ ...DEFAULT_PREFS, wpm: WPM.max, size: 20, opacity: 1, mirror: false });
    expect(sanitizePrefs({ wpm: 'fast', size: NaN })).toEqual(DEFAULT_PREFS);
  });

  it('keeps the reading line and scrolling on record unless they were turned off', () => {
    // settings saved before these two existed have neither, and should get the behavior the prompter always had
    expect(sanitizePrefs({ wpm: 120, size: 30, opacity: 0.8, mirror: false })).toMatchObject({ band: true, autoStart: true });
    expect(sanitizePrefs({ band: false, autoStart: false })).toMatchObject({ band: false, autoStart: false });
    expect(sanitizePrefs({ band: 'no', autoStart: 0 })).toMatchObject({ band: true, autoStart: true });
  });
});
