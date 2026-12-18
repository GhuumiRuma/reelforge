import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  addStory,
  cardOf,
  countWords,
  currentTakes,
  moveStory,
  newScript,
  newShow,
  newStory,
  plannedSeconds,
  readSeconds,
  removeStory,
  renameShow,
  sanitizeScript,
  sanitizeShow,
  sanitizeTake,
  scriptTextFor,
  statusOf,
  takesOf,
  typeOf,
  updateStory,
  type Script,
  type TakeMeta,
} from './model';

const take = (patch: Partial<TakeMeta> = {}): TakeMeta => ({
  id: 'tk_1',
  showId: 'sh_1',
  storyId: 'st_1',
  createdAt: 100,
  seconds: 10,
  speed: 1,
  bytes: 1000,
  mime: 'video/mp4',
  name: 'Take.mp4',
  current: false,
  refined: false,
  card: { typeId: 'top-story', headline: '', presenter: '', role: '', location: '' },
  ...patch,
});

describe('words and time', () => {
  it('counts the words a reader would, across any spacing', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('  one  two\n\nthree\tfour ')).toBe(4);
  });

  it('turns a word count into reading time at a pace', () => {
    expect(readSeconds(150, 150)).toBe(60);
    expect(readSeconds(75, 150)).toBe(30);
    expect(readSeconds(0, 150)).toBe(0);
    expect(readSeconds(50, 0)).toBe(0);
  });
});

describe('scriptTextFor', () => {
  const script: Script = {
    id: 'sc_1',
    name: 'Tonight',
    touchedAt: 1,
    sections: [
      { id: 'a', typeId: 'open', text: ' Welcome. ' },
      { id: 'b', typeId: 'weather', text: 'Sunny.' },
      { id: 'c', typeId: 'weather', text: '   ' },
      { id: 'd', typeId: 'weather', text: 'Warm.' },
    ],
  };

  it('reads the story’s own words unless a script that still exists is linked', () => {
    const own = newStory('weather', { script: 'My words' });
    expect(scriptTextFor(own, [script])).toBe('My words');
    expect(scriptTextFor({ ...own, scriptId: 'gone' }, [script])).toBe('My words');
  });

  it('takes the linked script’s sections for the story’s type, skipping empty ones', () => {
    const story = newStory('weather', { scriptId: 'sc_1' });
    expect(scriptTextFor(story, [script])).toBe('Sunny.\n\nWarm.');
  });

  it('reads every filled section when none is for the story’s type', () => {
    const story = newStory('sports', { scriptId: 'sc_1' });
    expect(scriptTextFor(story, [script])).toBe('Welcome.\n\nSunny.\n\nWarm.');
    expect(scriptTextFor(story, [{ ...script, sections: [] }])).toBe('');
  });
});

describe('takes', () => {
  it('picks each story’s flagged take, and the latest one when none is flagged', () => {
    const takes = [
      take({ id: 'a', storyId: 's1', createdAt: 1, current: true }),
      take({ id: 'b', storyId: 's1', createdAt: 5 }),
      take({ id: 'c', storyId: 's2', createdAt: 2 }),
      take({ id: 'd', storyId: 's2', createdAt: 9 }),
    ];
    const pick = currentTakes(takes);
    expect(pick.get('s1')?.id).toBe('a');
    expect(pick.get('s2')?.id).toBe('d');
    expect(takesOf(takes, 's1').map((t) => t.id)).toEqual(['b', 'a']);
  });

  it('is Draft with no take, Edit with a take, and Ready once it is refined', () => {
    expect(statusOf(undefined)).toBe('draft');
    expect(statusOf(take())).toBe('edit');
    expect(statusOf(take({ refined: true }))).toBe('ready');
  });

  it('keeps the story’s words and name for the take', () => {
    const story = newStory('guest', { headline: 'H', presenter: 'P', role: 'R', location: 'L' });
    expect(cardOf(story)).toEqual({ typeId: 'guest', headline: 'H', presenter: 'P', role: 'R', location: 'L' });
  });
});

describe('the running order', () => {
  it('starts with a sample show whose stories each have words to read', () => {
    const show = newShow('Evening');
    expect(show.name).toBe('Evening');
    expect(show.stories.map((s) => s.typeId)).toEqual(['open', 'top-story', 'report', 'weather', 'close']);
    expect(show.stories.every((s) => s.script !== '' && s.seconds >= 5)).toBe(true);
    expect(plannedSeconds(show)).toBe(15 + 60 + 60 + 30 + 15);
    expect(newShow('Later', 1, false).stories.every((s) => s.script === '')).toBe(true);
  });

  it('adds, edits, moves and removes stories without changing the original', () => {
    const show = newShow();
    const ids = show.stories.map((s) => s.id);
    const extra = newStory('sports');
    const added = addStory(show, extra, 1);
    expect(added.stories.map((s) => s.id)).toEqual([ids[0], extra.id, ...ids.slice(1)]);
    expect(show.stories).toHaveLength(5);

    const moved = moveStory(added, extra.id, 99);
    expect(moved.stories.at(-1)?.id).toBe(extra.id);
    expect(moveStory(added, 'nope', 0)).toBe(added);

    const edited = updateStory(show, ids[0], { slug: 'x'.repeat(500), seconds: 99_999 });
    expect(edited.stories[0].slug).toHaveLength(LIMITS.name);
    expect(edited.stories[0].seconds).toBe(3600);
    expect(updateStory(show, 'nope', { slug: 'a' })).toBe(show);

    expect(removeStory(show, ids[2]).stories).toHaveLength(4);
    expect(removeStory(show, 'nope')).toBe(show);
  });

  it('renames a show, trimmed and cut to length, and ignores a name with nothing in it', () => {
    const show = newShow('One');
    expect(renameShow(show, '  Two  ').name).toBe('Two');
    expect(renameShow(show, 'x'.repeat(500)).name).toHaveLength(LIMITS.name);
    expect(renameShow(show, '   ')).toBe(show);
    expect(renameShow(show, 'One')).toBe(show);
    expect(newShow('  ').name).toBe('My show');
  });

  it('stops adding stories at the limit', () => {
    let show = newShow();
    show = { ...show, stories: Array.from({ length: LIMITS.stories }, () => newStory()) };
    expect(addStory(show, newStory())).toBe(show);
  });

  it('reads a type that was deleted as a plain story', () => {
    expect(typeOf('weather').name).toBe('Weather');
    expect(typeOf('mine', [{ id: 'mine', name: 'Mine', seconds: 20 }]).name).toBe('Mine');
    expect(typeOf('gone').name).toBe('Story');
    expect(newStory('gone').slug).toBe('New story');
  });
});

describe('reading data back', () => {
  it('drops what is not a show, bad stories and repeated ids, and cuts text to length', () => {
    expect(sanitizeShow(null)).toBeNull();
    expect(sanitizeShow({ name: 'no id' })).toBeNull();
    const show = sanitizeShow({
      id: 'sh_1',
      name: 'N'.repeat(500),
      stories: [
        { id: 'a', slug: 'One', seconds: 'soon', script: 5 },
        { id: 'a', slug: 'Repeat' },
        { slug: 'No id' },
        'junk',
        { id: 'b', slug: `${'x'.repeat(LIMITS.name - 1)}\u{1F600}`, seconds: 2 },
      ],
    });
    expect(show?.name).toHaveLength(LIMITS.name);
    expect(show?.stories.map((s) => s.id)).toEqual(['a', 'b']);
    expect(show?.stories[0]).toMatchObject({ slug: 'One', seconds: 60, script: '', scriptId: null });
    // the cut falls inside the emoji, so none of it is kept
    expect(show?.stories[1].slug).toHaveLength(LIMITS.name - 1);
    expect(show?.stories[1].seconds).toBe(5);
  });

  it('keeps a script’s sections up to the limit and a take’s numbers sane', () => {
    const script = sanitizeScript({
      id: 'sc_1',
      sections: Array.from({ length: LIMITS.sections + 5 }, (_, i) => ({ id: `s${i}`, typeId: 'open', text: 'hi' })),
    });
    expect(script?.sections).toHaveLength(LIMITS.sections);
    expect(sanitizeScript({ id: '' })).toBeNull();
    expect(newScript().sections).toHaveLength(1);

    expect(sanitizeTake({ id: 't', showId: 's', storyId: 'x', seconds: -4, speed: 0, bytes: 'many' })).toMatchObject({
      seconds: 0,
      speed: 1,
      bytes: 0,
      current: false,
      refined: false,
    });
    expect(sanitizeTake({ id: 't' })).toBeNull();
  });
});
