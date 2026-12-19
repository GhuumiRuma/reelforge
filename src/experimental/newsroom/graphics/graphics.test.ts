import { describe, expect, it } from 'vitest';
import { initialLiveState, pictureOf } from '../../../engine/camera/state';
import {
  DEFAULT_GRAPHICS,
  GRAPHICS_LIMITS,
  SEPARATOR,
  TICKER_SPEED,
  canAddLook,
  graphicsCardOf,
  graphicsFor,
  graphicsNote,
  newLook,
  previewFor,
  removeLook,
  renameLook,
  sanitizeGraphics,
  sanitizeLooks,
  snapshotKey,
  subtitleOf,
  tickerLines,
  tickerText,
  type GraphicsPrefs,
  type SavedLook,
} from './graphics';
import { NO_GRAPHICS, LIMITS, newShow, newStory, updateStory } from '../model';

const PICTURE = pictureOf(initialLiveState());
const prefs = (over: Partial<GraphicsPrefs> = {}): GraphicsPrefs => ({ ...DEFAULT_GRAPHICS, ...over });
const look = (id: string, name = id): SavedLook => ({ id, name, picture: PICTURE });

describe('the graphics settings', () => {
  it('start with the Classic theme and a ticker tag, and keep what is valid', () => {
    expect(sanitizeGraphics(undefined)).toEqual(DEFAULT_GRAPHICS);
    expect(sanitizeGraphics('nonsense')).toEqual(DEFAULT_GRAPHICS);
    const mine = { theme: 'glomerulus', network: 'WXYZ', slogan: 'Always on', tickerLabel: '', tickerSpeed: 200, lines: 'One\nTwo' };
    expect(sanitizeGraphics(mine)).toEqual(mine);
  });

  it('mend a stored value that is the wrong kind or out of range', () => {
    const got = sanitizeGraphics({ theme: 'neon', network: 7, slogan: 'x'.repeat(500), tickerSpeed: 9999, lines: 'y'.repeat(5000) });
    expect(got.theme).toBe('classic');
    expect(got.network).toBe('');
    expect(got.slogan).toHaveLength(GRAPHICS_LIMITS.slogan);
    expect(got.tickerSpeed).toBe(TICKER_SPEED.max);
    expect(got.lines).toHaveLength(GRAPHICS_LIMITS.lines);
    expect(sanitizeGraphics({ tickerSpeed: 1 }).tickerSpeed).toBe(TICKER_SPEED.min);
    expect(sanitizeGraphics({ tickerSpeed: 'fast' }).tickerSpeed).toBe(TICKER_SPEED.fallback);
    expect(sanitizeGraphics({ tickerSpeed: 123.6 }).tickerSpeed).toBe(124);
  });

  it('leave an empty ticker tag empty, since that is how it is turned off', () => {
    expect(sanitizeGraphics({ tickerLabel: '' }).tickerLabel).toBe('');
    expect(sanitizeGraphics({}).tickerLabel).toBe(DEFAULT_GRAPHICS.tickerLabel);
  });
});

describe('saved looks', () => {
  it('are named, cut to length, and refused with no name', () => {
    expect(newLook('  Studio  ', PICTURE)).toMatchObject({ name: 'Studio', picture: PICTURE });
    expect(newLook('x'.repeat(100), PICTURE)?.name).toHaveLength(GRAPHICS_LIMITS.lookName);
    expect(newLook('   ', PICTURE)).toBeNull();
  });

  it('stop at the most a presenter can keep', () => {
    const full = Array.from({ length: GRAPHICS_LIMITS.looks }, (_, i) => look(`lk_${i}`));
    expect(canAddLook(full.slice(1))).toBe(true);
    expect(canAddLook(full)).toBe(false);
  });

  it('can be renamed and removed, and a change that does nothing returns the same list', () => {
    const list = [look('a', 'Studio'), look('b', 'Outdoor')];
    expect(renameLook(list, 'b', ' Street ').map((l) => l.name)).toEqual(['Studio', 'Street']);
    expect(renameLook(list, 'b', '   ')).toBe(list);
    expect(renameLook(list, 'b', 'Outdoor')).toBe(list);
    expect(renameLook(list, 'zzz', 'Street')).toBe(list);
    expect(removeLook(list, 'a').map((l) => l.id)).toEqual(['b']);
    expect(removeLook(list, 'zzz')).toBe(list);
  });

  it('are read back from storage without the bad ones, and made safe to apply', () => {
    const good = look('lk_1', 'Studio');
    const got = sanitizeLooks([
      good,
      good,
      { id: 'lk_2', name: '   ', picture: PICTURE },
      { id: 'lk_3', name: 'No picture' },
      { name: 'No id', picture: PICTURE },
      'junk',
      null,
      { id: 'lk_4', name: 'Odd', picture: { look: 'x'.repeat(200), lookAmount: 9, camera: { zoom: 99, framing: 'sideways' } } },
    ]);
    expect(got.map((l) => l.id)).toEqual(['lk_1', 'lk_4']);
    expect(got[1].picture.look).toBe('none');
    expect(got[1].picture.lookAmount).toBe(1);
    expect(got[1].picture.camera).toEqual({ zoom: 4, framing: 'fit' });
    expect(sanitizeLooks('nope')).toEqual([]);
    expect(sanitizeLooks(Array.from({ length: 40 }, (_, i) => look(`lk_${i}`)))).toHaveLength(GRAPHICS_LIMITS.looks);
  });
});

describe('the words of a ticker', () => {
  it('are the lines that were typed, with the blanks left out and each cut to length', () => {
    expect(tickerLines(' One \r\n\r\n  \nTwo')).toEqual(['One', 'Two']);
    expect(tickerLines('x'.repeat(500))[0]).toHaveLength(GRAPHICS_LIMITS.line);
    expect(tickerLines('')).toEqual([]);
  });

  it('open with the slogan and then run the typed headlines', () => {
    const story = newStory();
    expect(tickerText(prefs({ slogan: 'Always on', lines: 'One\nTwo' }), null, story)).toBe(`Always on${SEPARATOR}One${SEPARATOR}Two`);
  });

  it('run the headlines of the show when none were typed, so a ticker that is on has something to say', () => {
    const base = newShow('Evening', 0);
    const show = updateStory(base, base.stories[0].id, { headline: 'First' });
    const text = tickerText(prefs(), show, show.stories[0]);
    expect(text.startsWith(`First${SEPARATOR}`)).toBe(true);
    for (const s of show.stories) expect(text).toContain(s.headline);
    expect(tickerText(prefs(), null, { ...newStory(), headline: 'Alone' })).toBe('Alone');
    expect(tickerText(prefs(), null, { ...newStory(), headline: ' ' })).toBe('');
  });

  it('are cut to what a take can hold', () => {
    expect(tickerText(prefs({ lines: Array.from({ length: 50 }, () => 'y'.repeat(100)).join('\n') }), null, newStory())).toHaveLength(LIMITS.ticker);
  });
});

describe('the graphics of a story', () => {
  const show = newShow('Evening', 0);
  const story = (over: Partial<ReturnType<typeof newStory>> = {}) => ({ ...newStory(), headline: 'Big news', presenter: 'Ann Lee', role: 'Anchor', location: 'Ohio', ...over });

  it('put the network bug, the lower third and no ticker on a new story, in the theme chosen', () => {
    const got = graphicsFor(story(), prefs({ theme: 'glomerulus', network: 'WXYZ' }), show);
    expect(got).toEqual({
      theme: 'glomerulus',
      bug: 'WXYZ',
      lowerThird: { headline: 'Big news', presenter: 'Ann Lee', subtitle: `Anchor${SEPARATOR}Ohio` },
      ticker: null,
    });
  });

  it('name the bug after the show when no network name was given', () => {
    expect(graphicsFor(story(), prefs(), show).bug).toBe('Evening');
    expect(graphicsFor(story(), prefs({ network: '   ' }), show).bug).toBe('Evening');
    expect(graphicsFor(story(), prefs(), null).bug).toBeNull();
  });

  it('leave out a graphic that is switched off or has nothing to say', () => {
    const off = graphicsFor(story({ showBug: false, showLowerThird: false }), prefs(), show);
    expect(off.bug).toBeNull();
    expect(off.lowerThird).toBeNull();
    expect(graphicsFor(story({ headline: ' ', presenter: '', role: '', location: '' }), prefs(), show).lowerThird).toBeNull();
    expect(graphicsFor(story({ presenter: '', role: '', location: '' }), prefs(), show).lowerThird).toEqual({ headline: 'Big news', presenter: '', subtitle: '' });
  });

  it('carry the ticker, with its tag and speed, only on a story that has it on', () => {
    const on = graphicsFor(story({ showTicker: true }), prefs({ lines: 'One', tickerLabel: ' NEWS ', tickerSpeed: 90 }), show);
    expect(on.ticker).toEqual({ label: 'NEWS', text: 'One', speed: 90 });
    expect(graphicsFor(story(), prefs({ lines: 'One' }), show).ticker).toBeNull();
  });

  it('are none while no story is open', () => {
    expect(graphicsFor(null, prefs({ theme: 'glomerulus' }), show)).toEqual({ theme: 'glomerulus', bug: null, lowerThird: null, ticker: null });
  });

  it('give the role alone, or the place alone, when only one is known', () => {
    expect(subtitleOf('Anchor', 'Ohio')).toBe(`Anchor${SEPARATOR}Ohio`);
    expect(subtitleOf(' Anchor ', '')).toBe('Anchor');
    expect(subtitleOf('', ' Ohio ')).toBe('Ohio');
    expect(subtitleOf(' ', '')).toBe('');
  });

  it('have one key for the same words, whatever made them', () => {
    const a = graphicsFor(story(), prefs(), show);
    const b = graphicsFor(story({ script: 'Words that are never on screen', seconds: 99 }), prefs(), show);
    expect(snapshotKey(a)).toBe(snapshotKey(b));
    expect(snapshotKey(a)).not.toBe(snapshotKey(graphicsFor(story({ presenter: 'Bo' }), prefs(), show)));
  });
});

describe('the preview of the style', () => {
  const show = newShow('Evening', 0);

  it('shows all three graphics, with the story’s own words where it has them', () => {
    const off = { ...newStory(), showBug: false, showLowerThird: false, showTicker: false, presenter: 'Ann Lee' };
    const got = previewFor(off, prefs({ network: 'WXYZ', lines: 'One' }), show);
    expect(got.bug).toBe('WXYZ');
    expect(got.lowerThird?.presenter).toBe('Ann Lee');
    expect(got.ticker?.text).toBe('One');
  });

  it('is never blank: sample words stand in where there are none', () => {
    const empty = { ...newStory(), headline: '', presenter: '', role: '', location: '' };
    const got = previewFor(empty, prefs(), null);
    expect(got.bug).toBe('Your network');
    expect(got.lowerThird).toEqual({ headline: 'Headline of the story', presenter: 'Presenter name', subtitle: `Role${SEPARATOR}Place` });
    expect(got.ticker?.text).toContain('Your headlines crawl here');
    expect(previewFor(null, prefs({ theme: 'glomerulus', tickerLabel: ' LIVE ' }), null)).toMatchObject({ theme: 'glomerulus', ticker: { label: 'LIVE' } });
  });
});

describe('what a take keeps of its graphics', () => {
  it('is the theme, the bug, whether there was a lower third, and what the ticker said', () => {
    const snapshot = graphicsFor({ ...newStory(), showTicker: true }, prefs({ lines: 'One' }), newShow('Evening', 0));
    expect(graphicsCardOf(snapshot)).toEqual({ theme: 'classic', bug: 'Evening', lowerThird: true, ticker: 'One' });
    expect(graphicsCardOf(graphicsFor(null, prefs(), null))).toEqual({ theme: 'classic', bug: null, lowerThird: false, ticker: null });
  });

  it('is told in a sentence for the review', () => {
    expect(graphicsNote(NO_GRAPHICS)).toBe('No graphics are in this take.');
    expect(graphicsNote({ ...NO_GRAPHICS, bug: 'WXYZ' })).toBe('Graphics in this take: the network bug.');
    expect(graphicsNote({ ...NO_GRAPHICS, bug: 'WXYZ', lowerThird: true })).toBe('Graphics in this take: the network bug and a lower third.');
    expect(graphicsNote({ ...NO_GRAPHICS, bug: 'WXYZ', lowerThird: true, ticker: 'One' })).toBe(
      'Graphics in this take: the network bug, a lower third and the ticker.',
    );
  });
});
