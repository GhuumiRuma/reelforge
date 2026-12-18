import { beforeEach, describe, expect, it, vi } from 'vitest';
import { overlayPlace, type LiveOverlay } from '../../../engine/camera/rendering/overlay';
import { SEPARATOR } from './graphics';

const fonts = vi.hoisted(() => ({ ready: true, asked: [] as string[] }));
vi.mock('../../../lib/editor/text', () => ({
  fontCss: (style: { font: string; weight: number }, px: number) => `${style.weight} ${px}px ${style.font}`,
  isFontReady: (family: string, weight: number) => {
    fonts.asked.push(`${family} ${weight}`);
    return fonts.ready;
  },
}));

const { FRAME, PREVIEW, bugOverlay, drawOverlays, ellipsize, fontsFor, lowerThirdOverlay, tickerOverlay, wrapLines } = await import('./graphicsPaint');

const pxOf = (font: string) => Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 10);

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Word {
  text: string;
  x: number;
  y: number;
  px: number;
  font: string;
}

/** A context that writes down what is drawn on it. Text is half as wide as it is tall, a character at a time. */
function recorder() {
  const rects: Rect[] = [];
  const words: Word[] = [];
  const log: string[] = [];
  const ctx = {
    font: '',
    fillStyle: '',
    textBaseline: '',
    globalAlpha: 1,
    measureText: (text: string) => ({ width: text.length * pxOf(ctx.font) * 0.5, actualBoundingBoxAscent: pxOf(ctx.font) * 0.7 }),
    fillRect: (x: number, y: number, w: number, h: number) => rects.push({ x, y, w, h }),
    fillText: (text: string, x: number, y: number) => words.push({ text, x, y, px: pxOf(ctx.font), font: ctx.font }),
    clearRect: () => log.push('clear'),
    save: () => log.push('save'),
    restore: () => log.push('restore'),
    beginPath: () => log.push('begin'),
    rect: (x: number, y: number, w: number, h: number) => log.push(`rect ${x} ${y} ${w} ${h}`),
    clip: () => log.push('clip'),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, rects, words, log };
}

/** What an overlay draws on a canvas as big as its place in the frame, at `t` seconds. */
function paintOnce(overlay: LiveOverlay, t = 0) {
  const place = overlayPlace(overlay.box, FRAME.w, FRAME.h);
  if (!place) throw new Error('the overlay is off the frame');
  const out = recorder();
  overlay.paint(out.ctx, place.w, place.h, t);
  return { ...out, place };
}

beforeEach(() => {
  fonts.ready = true;
  fonts.asked = [];
});

describe('fitting text in a strip', () => {
  const m = { measureText: (text: string) => ({ width: text.length * 10 }) } as unknown as CanvasRenderingContext2D;

  it('leaves text that fits and ends text that doesn’t with an ellipsis that fits too', () => {
    expect(ellipsize(m, 'Hello', 100)).toBe('Hello');
    expect(ellipsize(m, 'Hello world, good evening', 100)).toBe('Hello wor…');
  });

  it('doesn’t leave a space before the ellipsis, or cut a character in half', () => {
    expect(ellipsize(m, 'Hello world', 70)).toBe('Hello…');
    expect(ellipsize(m, 'a😀b😀c', 50)).toBe('a😀b…');
    expect(ellipsize(m, 'Hello', 5)).toBe('…');
  });

  it('breaks a headline into lines, the last ending in an ellipsis if it has to hold more than it can', () => {
    expect(wrapLines(m, 'one two three four', 90, 3)).toEqual(['one two', 'three', 'four']);
    expect(wrapLines(m, 'one two three four', 90, 2)).toEqual(['one two', 'three fo…']);
    expect(wrapLines(m, 'short', 90, 2)).toEqual(['short']);
    expect(wrapLines(m, 'Supercalifragilistic', 90, 2)).toEqual(['Supercal…']);
    expect(wrapLines(m, '   ', 90, 2)).toEqual([]);
  });
});

describe('the graphics', () => {
  const lowerThird = { headline: 'Big news tonight', presenter: 'Ann Lee', subtitle: `Anchor${SEPARATOR}Ohio` };
  const ticker = { label: 'headlines', text: 'One', speed: 100 };

  it('are three overlays that each have a texture of their own, of which only the ticker moves', () => {
    const all = [bugOverlay('classic', 'WXYZ'), lowerThirdOverlay('classic', lowerThird), tickerOverlay('classic', ticker)];
    expect(new Set(all.map((o) => o.id)).size).toBe(3);
    expect(all.map((o) => !!o.animated)).toEqual([false, false, true]);
  });

  it('sit in the middle of the frame, clear of where the apps put their own captions, and not on each other', () => {
    const places = [bugOverlay('classic', 'x'), lowerThirdOverlay('classic', lowerThird), tickerOverlay('classic', ticker)].map((o) => overlayPlace(o.box, FRAME.w, FRAME.h)!);
    for (const p of places) {
      expect(p.y).toBeGreaterThanOrEqual(FRAME.h * 0.1);
      expect(p.y + p.h).toBeLessThanOrEqual(FRAME.h * 0.75);
      expect(p.x + p.w).toBeLessThanOrEqual(FRAME.w);
    }
    places.slice(1).forEach((p, i) => expect(p.y).toBeGreaterThanOrEqual(places[i].y + places[i].h));
  });

  it('are shown by the preview, which starts above the first and ends below the last', () => {
    const first = overlayPlace(bugOverlay('classic', 'x').box, FRAME.w, FRAME.h)!;
    const last = overlayPlace(tickerOverlay('classic', ticker).box, FRAME.w, FRAME.h)!;
    expect(PREVIEW.top).toBeLessThanOrEqual(first.y);
    expect(PREVIEW.top + PREVIEW.height).toBeGreaterThanOrEqual(last.y + last.h);
  });

  it('draw nothing until the fonts they use have loaded, and wait for the ones the theme lists', () => {
    fonts.ready = false;
    for (const overlay of [bugOverlay('classic', 'WXYZ'), lowerThirdOverlay('classic', lowerThird), tickerOverlay('classic', ticker)]) {
      const out = paintOnce(overlay);
      expect(out.rects).toEqual([]);
      expect(out.words).toEqual([]);
    }
    fonts.ready = true;
    for (const theme of ['classic', 'glomerulus'] as const) {
      fonts.asked = [];
      paintOnce(lowerThirdOverlay(theme, lowerThird));
      expect(new Set(fonts.asked)).toEqual(new Set(fontsFor(theme).map((f) => `${f.family} ${f.weight}`)));
    }
  });

  it('draw in the font of their theme', () => {
    expect(paintOnce(bugOverlay('classic', 'WXYZ')).words[0].font).toContain('Inter');
    expect(paintOnce(bugOverlay('glomerulus', 'WXYZ')).words[0].font).toContain('Anton');
  });
});

describe('the network bug', () => {
  it('is the network’s name, in capitals, in a chip as wide as the name and no wider', () => {
    const { rects, words, place } = paintOnce(bugOverlay('classic', 'Evening News'));
    expect(words.map((w) => w.text)).toEqual(['EVENING NEWS']);
    expect(rects).toHaveLength(1);
    expect(rects[0]).toMatchObject({ x: 0, y: 0, h: place.h });
    expect(rects[0].w).toBeCloseTo(12 * words[0].px * 0.5 + 40);
    expect(rects[0].w).toBeLessThan(place.w);
    expect(words[0].y).toBeGreaterThan(0);
    expect(words[0].y).toBeLessThan(place.h);
  });

  it('shrinks a long name, then cuts it, to stay inside its strip', () => {
    const { rects, words, place } = paintOnce(bugOverlay('classic', 'x'.repeat(100)));
    expect(words[0].text.endsWith('…')).toBe(true);
    expect(words[0].px).toBeLessThan(24);
    expect(rects[0].w).toBeLessThanOrEqual(place.w);
  });
});

describe('the lower third', () => {
  const full = { headline: 'Big news tonight', presenter: 'Ann Lee', subtitle: `Anchor${SEPARATOR}Ohio` };

  it('puts who is speaking over the headline, in a strip and a bar that don’t overlap', () => {
    const { rects, words, place } = paintOnce(lowerThirdOverlay('classic', full));
    expect(words.map((w) => w.text)).toEqual(['Ann Lee', full.subtitle, 'Big news tonight']);
    const [panel, stripe, bar] = rects;
    expect(panel).toMatchObject({ x: 0, y: 0, w: place.w });
    expect(stripe).toMatchObject({ x: 0, y: 0, h: panel.h });
    expect(bar.y).toBe(panel.h);
    expect(bar.y + bar.h).toBeLessThanOrEqual(place.h);
    expect(words[0].y).toBeLessThan(words[1].y);
    expect(words[1].y).toBeLessThanOrEqual(panel.h);
    expect(words[2].y).toBeGreaterThan(bar.y);
    expect(words[2].y).toBeLessThan(bar.y + bar.h);
  });

  it('lets the name strip and the headline bar stand alone', () => {
    const bar = paintOnce(lowerThirdOverlay('classic', { headline: 'Big news', presenter: '', subtitle: '' }));
    expect(bar.words.map((w) => w.text)).toEqual(['Big news']);
    expect(bar.rects).toHaveLength(1);
    expect(bar.rects[0].y).toBe(0);

    const name = paintOnce(lowerThirdOverlay('classic', { headline: '', presenter: 'Ann Lee', subtitle: '' }));
    expect(name.words.map((w) => w.text)).toEqual(['Ann Lee']);
    expect(name.rects).toHaveLength(2);

    const role = paintOnce(lowerThirdOverlay('classic', { headline: '', presenter: '', subtitle: 'Anchor' }));
    expect(role.words.map((w) => w.text)).toEqual(['Anchor']);
  });

  it('runs a long headline to two lines and then stops, with the bar growing to hold them', () => {
    const long = Array.from({ length: 40 }, () => 'word').join(' ');
    const one = paintOnce(lowerThirdOverlay('classic', { headline: 'Short', presenter: '', subtitle: '' }));
    const two = paintOnce(lowerThirdOverlay('classic', { headline: long, presenter: '', subtitle: '' }));
    expect(two.words).toHaveLength(2);
    expect(two.words[1].text.endsWith('…')).toBe(true);
    expect(two.rects[0].h).toBeGreaterThan(one.rects[0].h);
    expect(two.rects[0].h).toBeLessThanOrEqual(two.place.h);
  });
});

describe('the ticker', () => {
  const crawl = (out: { words: Word[] }) => out.words.filter((w) => w.text.startsWith('One'));

  it('has a tag at its left end and the text crawling beside it, clipped so it never runs under the tag', () => {
    const { rects, words, log, place } = paintOnce(tickerOverlay('classic', { label: 'headlines', text: 'One', speed: 100 }));
    expect(words[0].text).toBe('HEADLINES');
    const [bar, tag] = rects;
    expect(bar).toMatchObject({ x: 0, y: 0, w: place.w, h: place.h });
    expect(tag).toMatchObject({ x: 0, y: 0, h: place.h });
    expect(tag.w).toBeLessThan(place.w * 0.5);
    expect(log).toContain(`rect ${tag.w} 0 ${place.w - tag.w} ${place.h}`);
    expect(log.indexOf('clip')).toBeLessThan(log.lastIndexOf('restore'));
    expect(crawl({ words }).length).toBeGreaterThan(1);
  });

  it('has no tag when there is no label', () => {
    const out = paintOnce(tickerOverlay('classic', { label: '', text: 'One', speed: 100 }));
    expect(out.rects).toHaveLength(1);
    expect(out.words.every((w) => w.text.startsWith('One'))).toBe(true);
  });

  it('crawls to the left as time passes, at the speed asked for', () => {
    const painter = tickerOverlay('classic', { label: 'headlines', text: 'One', speed: 100 });
    const place = overlayPlace(painter.box, FRAME.w, FRAME.h)!;
    const at = (t: number) => {
      const out = recorder();
      painter.paint(out.ctx, place.w, place.h, t);
      return out.words.filter((w) => w.text.startsWith('One'))[0].x;
    };
    const start = at(0);
    expect(at(0.25)).toBeCloseTo(start - 25);
    expect(at(0.5)).toBeCloseTo(start - 50);
  });

  it('starts at its beginning when it is first drawn, whatever the camera’s clock says', () => {
    const fresh = tickerOverlay('classic', { label: 'headlines', text: 'One', speed: 100 });
    const late = tickerOverlay('classic', { label: 'headlines', text: 'One', speed: 100 });
    expect(crawl(paintOnce(late, 40))[0].x).toBe(crawl(paintOnce(fresh, 0))[0].x);
  });

  it('keeps going past one length of its text, so there is never a gap', () => {
    const painter = tickerOverlay('classic', { label: '', text: 'One', speed: 100 });
    const place = overlayPlace(painter.box, FRAME.w, FRAME.h)!;
    for (const t of [0, 1.234, 7, 61.5]) {
      const out = recorder();
      painter.paint(out.ctx, place.w, place.h, t);
      const xs = out.words.map((w) => w.x);
      expect(Math.min(...xs)).toBeLessThanOrEqual(0);
      expect(Math.max(...xs)).toBeLessThan(place.w);
      expect(Math.max(...xs) + 8 * 28 * 0.5).toBeGreaterThanOrEqual(place.w);
    }
  });
});

describe('drawing the graphics on a preview', () => {
  /** An overlay that is `w` by `h` fractions of the frame, with a painter that is a spy. */
  const overlay = (id: string, over: Partial<LiveOverlay> = {}): LiveOverlay => ({ id, box: { x: 0.1, y: 0.5, w: 0.5, h: 0.1 }, paint: vi.fn(), ...over });

  /** Canvases that are made for the preview, and what each was drawn with. */
  function canvases(hasContext = true) {
    const made: { canvas: HTMLCanvasElement; ctx: ReturnType<typeof recorder> | null }[] = [];
    const create = (w: number, h: number) => {
      const ctx = hasContext ? recorder() : null;
      const canvas = { width: w, height: h, getContext: () => ctx?.ctx ?? null } as unknown as HTMLCanvasElement;
      made.push({ canvas, ctx });
      return canvas;
    };
    return { made, create };
  }

  const target = () => {
    const drawImage = vi.fn();
    return { ctx: { drawImage } as unknown as CanvasRenderingContext2D, drawImage };
  };

  it('puts each graphic where it is in the frame, measured from the top of what the preview shows', () => {
    const { ctx, drawImage } = target();
    const { made, create } = canvases();
    drawOverlays(ctx, [overlay('a')], new Map(), 0, 600, create);
    expect(made).toHaveLength(1);
    expect(made[0].canvas).toMatchObject({ width: 360, height: 128 });
    expect(drawImage).toHaveBeenCalledWith(made[0].canvas, 72, 40);
    drawOverlays(ctx, [overlay('a')], new Map(), 0, undefined, create);
    expect(drawImage).toHaveBeenLastCalledWith(made[1].canvas, 72, 640 - PREVIEW.top);
  });

  it('draws a still graphic once, and a moving one every frame with the time', () => {
    const { ctx, drawImage } = target();
    const { made, create } = canvases();
    const layers = new Map();
    const still = overlay('still');
    const moving = overlay('moving', { animated: true });
    for (const t of [0, 1, 2]) drawOverlays(ctx, [still, moving], layers, t, 0, create);
    expect(still.paint).toHaveBeenCalledTimes(1);
    expect(moving.paint).toHaveBeenCalledTimes(3);
    expect((moving.paint as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[3])).toEqual([0, 1, 2]);
    expect(made).toHaveLength(2);
    expect(drawImage).toHaveBeenCalledTimes(6);
    expect(made[1].ctx?.log.filter((l) => l === 'clear')).toHaveLength(3);
  });

  it('starts a graphic over when what it says changes, and when the preview is a different size', () => {
    const { ctx } = target();
    const { made, create } = canvases();
    const layers = new Map();
    drawOverlays(ctx, [overlay('a')], layers, 0, 0, create);
    const next = overlay('a');
    drawOverlays(ctx, [next], layers, 0, 0, create);
    expect(made).toHaveLength(2);
    expect(next.paint).toHaveBeenCalledTimes(1);

    drawOverlays(ctx, [{ ...next, box: { x: 0.1, y: 0.5, w: 0.25, h: 0.1 } }], layers, 0, 0, create);
    expect(made).toHaveLength(3);
    expect(made[2].canvas).toMatchObject({ width: 180 });
  });

  it('lets go of a graphic that is no longer shown', () => {
    const { ctx } = target();
    const { create } = canvases();
    const layers = new Map();
    drawOverlays(ctx, [overlay('a'), overlay('b')], layers, 0, 0, create);
    expect([...layers.keys()]).toEqual(['a', 'b']);
    drawOverlays(ctx, [overlay('a')], layers, 0, 0, create);
    expect([...layers.keys()]).toEqual(['a']);
    drawOverlays(ctx, [], layers, 0, 0, create);
    expect(layers.size).toBe(0);
  });

  it('skips a graphic that is off the frame, or whose canvas can’t be drawn on', () => {
    const { ctx, drawImage } = target();
    const off = canvases();
    drawOverlays(ctx, [overlay('off', { box: { x: 2, y: 2, w: 1, h: 1 } })], new Map(), 0, 0, off.create);
    expect(off.made).toHaveLength(0);
    const none = canvases(false);
    const blind = overlay('blind');
    expect(() => drawOverlays(ctx, [blind], new Map(), 0, 0, none.create)).not.toThrow();
    expect(blind.paint).not.toHaveBeenCalled();
    expect(drawImage).not.toHaveBeenCalled();
  });
});
