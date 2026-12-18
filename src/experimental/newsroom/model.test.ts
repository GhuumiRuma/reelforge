import { describe, expect, it } from 'vitest';
import {
  BUILTIN_TYPES,
  LIMITS,
  NO_GRAPHICS,
  RETYPE_TO,
  SECONDS,
  addSection,
  addStory,
  allTypes,
  canAddType,
  cardOf,
  countWords,
  currentTakes,
  freshName,
  freshScriptName,
  moveSection,
  moveStory,
  newScript,
  newSection,
  newShow,
  newStory,
  newType,
  nextSectionType,
  plannedSeconds,
  readSeconds,
  removeSection,
  removeStory,
  removeType,
  renameScript,
  renameShow,
  renameType,
  retypeSections,
  retypeStories,
  sanitizeScript,
  sanitizeShow,
  sanitizeTake,
  sanitizeTypes,
  scriptTextFor,
  scriptUsage,
  scriptWords,
  statusOf,
  takesOf,
  typeOf,
  unlinkLook,
  unlinkScript,
  updateSection,
  updateStory,
  type RundownType,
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
  card: { typeId: 'top-story', headline: '', presenter: '', role: '', location: '', graphics: NO_GRAPHICS },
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
    expect(cardOf(story)).toEqual({ typeId: 'guest', headline: 'H', presenter: 'P', role: 'R', location: 'L', graphics: NO_GRAPHICS });
    const graphics = { theme: 'glomerulus' as const, bug: 'WXYZ', lowerThird: true, ticker: 'Top of the hour' };
    expect(cardOf(story, graphics).graphics).toEqual(graphics);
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

  it('leaves the show as it is when a change would not change a thing', () => {
    const show = newShow('S', 1);
    const story = show.stories[0];
    expect(updateStory(show, story.id, { slug: story.slug, seconds: story.seconds })).toBe(show);
    expect(updateStory(show, story.id, { seconds: 1 })).not.toBe(show);
    expect(updateStory(show, story.id, {})).toBe(show);
  });

  it('reads a type that was deleted as a plain story', () => {
    expect(typeOf('weather').name).toBe('Weather');
    expect(typeOf('mine', [{ id: 'mine', name: 'Mine', seconds: 20 }]).name).toBe('Mine');
    expect(typeOf('gone').name).toBe('Story');
    expect(newStory('gone').slug).toBe('New story');
  });

  it('starts a story with the bug and the lower third on, the ticker off and the camera left as it is', () => {
    expect(newStory()).toMatchObject({ showBug: true, showLowerThird: true, showTicker: false, lookId: null });
    const show = newShow('S', 1);
    const [first, second] = show.stories;
    const changed = updateStory(show, first.id, { showTicker: true, lookId: 'lk_1' });
    expect(changed.stories[0]).toMatchObject({ showTicker: true, lookId: 'lk_1' });
    expect(changed.stories[1]).toBe(second);
    expect(updateStory(changed, first.id, { lookId: 'x'.repeat(200) }).stories[0].lookId).toBeNull();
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

  it('reads a story’s graphics back, defaulting the bug and lower third on and the ticker off', () => {
    const [plain, set, odd] = sanitizeShow({
      id: 'sh_1',
      stories: [
        { id: 'a' },
        { id: 'b', showBug: false, showLowerThird: false, showTicker: true, lookId: 'lk_1' },
        { id: 'c', showBug: 'no', showTicker: 'yes', lookId: 7 },
      ],
    })!.stories;
    expect(plain).toMatchObject({ showBug: true, showLowerThird: true, showTicker: false, lookId: null });
    expect(set).toMatchObject({ showBug: false, showLowerThird: false, showTicker: true, lookId: 'lk_1' });
    expect(odd).toMatchObject({ showBug: true, showTicker: false, lookId: null });
  });

  it('reads a take’s graphics back, and none for a take made before there were graphics', () => {
    const card = { typeId: 'open', headline: 'H' };
    expect(sanitizeTake({ id: 't', showId: 's', storyId: 'x', card })!.card.graphics).toEqual(NO_GRAPHICS);
    const graphics = { theme: 'glomerulus', bug: '  WXYZ  ', lowerThird: true, ticker: 'x'.repeat(LIMITS.ticker + 50) };
    expect(sanitizeTake({ id: 't', showId: 's', storyId: 'x', card: { ...card, graphics } })!.card.graphics).toEqual({
      theme: 'glomerulus',
      bug: 'WXYZ',
      lowerThird: true,
      ticker: 'x'.repeat(LIMITS.ticker),
    });
    const junk = { theme: 'neon', bug: '   ', lowerThird: 'yes', ticker: 5 };
    expect(sanitizeTake({ id: 't', showId: 's', storyId: 'x', card: { ...card, graphics: junk } })!.card.graphics).toEqual(NO_GRAPHICS);
    expect(sanitizeTake({ id: 't', showId: 's', storyId: 'x', card: { ...card, graphics: 'junk' } })!.card.graphics).toEqual(NO_GRAPHICS);
  });

  it('reads back only the custom types that make sense, and never more than the cap', () => {
    expect(sanitizeTypes('junk')).toEqual([]);
    const types = sanitizeTypes([
      { id: 'ty_a', name: '  One  ' },
      { id: 'ty_a', name: 'Repeat' },
      { id: 'weather', name: 'Clash with a built-in type' },
      { id: 'ty_b', name: '   ' },
      { name: 'No id' },
      'junk',
      { id: 'ty_c', name: 'N'.repeat(500), seconds: 5 },
    ]);
    expect(types.map((t) => [t.id, t.name.length])).toEqual([
      ['ty_a', 3],
      ['ty_c', LIMITS.typeName],
    ]);
    expect(types[0].seconds).toBe(SECONDS.fallback);
    const many = sanitizeTypes(Array.from({ length: 100 }, (_, i) => ({ id: `ty_${i}`, name: `Type ${i}` })));
    expect(BUILTIN_TYPES.length + many.length).toBe(LIMITS.types);
  });
});

describe('custom types', () => {
  const mine: RundownType[] = [{ id: 'ty_a', name: 'Mine', seconds: 60 }];

  it('makes a type from a trimmed name, cut to length, and none from a name with nothing in it', () => {
    const type = newType('  Investigation  ');
    expect(type).toMatchObject({ name: 'Investigation', seconds: SECONDS.fallback });
    expect(type?.id).toMatch(/^ty_/);
    expect(newType('x'.repeat(500))?.name).toHaveLength(LIMITS.typeName);
    expect(newType('   ')).toBeNull();
  });

  it('counts the built-in types toward the cap', () => {
    const room = LIMITS.types - BUILTIN_TYPES.length;
    const full = Array.from({ length: room }, (_, i) => ({ id: `ty_${i}`, name: `Type ${i}`, seconds: 60 }));
    expect(canAddType(full.slice(1))).toBe(true);
    expect(canAddType(full)).toBe(false);
    expect(allTypes(full)).toHaveLength(LIMITS.types);
    expect(allTypes()).toEqual(BUILTIN_TYPES);
  });

  it('renames and removes only custom types, and says nothing changed when nothing did', () => {
    expect(renameType(mine, 'ty_a', '  Ours ')[0].name).toBe('Ours');
    expect(renameType(mine, 'ty_a', '   ')).toBe(mine);
    expect(renameType(mine, 'ty_a', 'Mine')).toBe(mine);
    expect(renameType(mine, 'weather', 'Rain')).toBe(mine);
    expect(removeType(mine, 'ty_a')).toEqual([]);
    expect(removeType(mine, 'weather')).toBe(mine);
  });

  it('turns what had a deleted type into a report', () => {
    const show = newShow('S', 1);
    const tagged = { ...show, stories: show.stories.map((s, i) => (i < 2 ? { ...s, typeId: 'ty_a' } : s)) };
    expect(retypeStories(tagged, 'ty_a').stories.map((s) => s.typeId)).toEqual([RETYPE_TO, RETYPE_TO, 'report', 'weather', 'close']);
    expect(retypeStories(show, 'ty_a')).toBe(show);

    const script: Script = { id: 'sc_1', name: 'S', touchedAt: 1, sections: [{ id: 'a', typeId: 'ty_a', text: 'hi' }, { id: 'b', typeId: 'open', text: '' }] };
    expect(retypeSections(script, 'ty_a').sections.map((s) => s.typeId)).toEqual([RETYPE_TO, 'open']);
    expect(retypeSections(script, 'ty_b')).toBe(script);
  });
});

describe('script sections', () => {
  const base = (): Script => ({
    id: 'sc_1',
    name: 'Tonight',
    touchedAt: 1,
    sections: [
      { id: 'a', typeId: 'open', text: 'one two' },
      { id: 'b', typeId: 'weather', text: 'three' },
    ],
  });

  it('starts a script with one empty section for a report, as StreamStudio does', () => {
    expect(newScript().sections).toMatchObject([{ typeId: 'report', text: '' }]);
  });

  it('adds, moves and removes sections without changing the original', () => {
    const script = base();
    const extra = newSection('sports', 'goal');
    const added = addSection(script, extra, 1);
    expect(added.sections.map((s) => s.id)).toEqual(['a', extra.id, 'b']);
    expect(script.sections).toHaveLength(2);
    expect(moveSection(added, extra.id, 99).sections.at(-1)?.id).toBe(extra.id);
    expect(moveSection(added, extra.id, 1)).toBe(added);
    expect(moveSection(added, 'nope', 0)).toBe(added);
    expect(removeSection(added, extra.id).sections).toHaveLength(2);
    expect(removeSection(added, 'nope')).toBe(added);
  });

  it('changes a section’s words or type, and leaves the script alone when nothing would change', () => {
    const script = base();
    expect(updateSection(script, 'a', { text: 'new' }).sections[0].text).toBe('new');
    expect(updateSection(script, 'a', { typeId: 'close' }).sections[0].typeId).toBe('close');
    expect(updateSection(script, 'a', { text: 'x'.repeat(LIMITS.text + 5) }).sections[0].text).toHaveLength(LIMITS.text);
    expect(updateSection(script, 'a', { text: 'one two' })).toBe(script);
    expect(updateSection(script, 'a', { typeId: '' })).toBe(script);
    expect(updateSection(script, 'nope', { text: 'x' })).toBe(script);
  });

  it('stops adding sections at the limit and counts the words in all of them', () => {
    const full: Script = { ...base(), sections: Array.from({ length: LIMITS.sections }, () => newSection()) };
    expect(addSection(full, newSection())).toBe(full);
    expect(scriptWords(base())).toBe(3);
  });
});

describe('the script library', () => {
  it('names a new script so that no two match, whatever their case', () => {
    expect(freshScriptName([])).toBe('New script');
    expect(freshScriptName([newScript('Other')])).toBe('New script');
    expect(freshScriptName([newScript('New script'), newScript('NEW SCRIPT 2')])).toBe('New script 3');
  });

  it('renames a script, trimmed and cut to length, and ignores a name with nothing in it', () => {
    const script = newScript('One');
    expect(renameScript(script, '  Two ').name).toBe('Two');
    expect(renameScript(script, 'x'.repeat(500)).name).toHaveLength(LIMITS.name);
    expect(renameScript(script, '   ')).toBe(script);
    expect(renameScript(script, 'One')).toBe(script);
  });

  it('sends the stories of a deleted script back to their own words, which start empty', () => {
    const show = newShow('S', 1);
    const linked = { ...show, stories: show.stories.map((s, i) => (i < 2 ? { ...s, scriptId: 'sc_1' } : s)) };
    const fixed = unlinkScript(linked, 'sc_1');
    expect(fixed.stories.slice(0, 2).every((s) => s.scriptId === null && s.script === '')).toBe(true);
    expect(fixed.stories[2].script).toBe(show.stories[2].script);
    expect(unlinkScript(show, 'sc_1')).toBe(show);
  });

  it('names anything new so that no two match, whatever their case', () => {
    expect(freshName([], 'Look')).toBe('Look');
    expect(freshName([{ name: ' LOOK ' }, { name: 'look 2' }], 'Look')).toBe('Look 3');
  });

  it('sends the stories filmed in a deleted look back to leaving the camera as it is', () => {
    const show = newShow('S', 1);
    const tagged = { ...show, stories: show.stories.map((s, i) => (i < 2 ? { ...s, lookId: 'lk_1' } : { ...s, lookId: 'lk_2' })) };
    const fixed = unlinkLook(tagged, 'lk_1');
    expect(fixed.stories.map((s) => s.lookId)).toEqual([null, null, 'lk_2', 'lk_2', 'lk_2']);
    expect(unlinkLook(show, 'lk_1')).toBe(show);
  });

  it('counts the stories that read each script, across shows', () => {
    const read = (scriptIds: (string | null)[]) => ({ ...newShow('S', 1), stories: scriptIds.map((scriptId) => newStory('report', { scriptId })) });
    const uses = scriptUsage([read(['sc_1', null, 'sc_1']), read(['sc_2', 'sc_1'])]);
    expect(uses.get('sc_1')).toBe(3);
    expect(uses.get('sc_2')).toBe(1);
    expect(uses.get('sc_3')).toBeUndefined();
  });

  it('suggests the first kind of story in the show that the script has no section for', () => {
    const show = { ...newShow('S', 1), stories: ['open', 'report', 'weather', 'report'].map((t) => newStory(t)) };
    const script = { ...newScript('Tonight', 1), sections: [newSection('open'), newSection('weather')] };
    expect(nextSectionType(script, show)).toBe('report');
    expect(nextSectionType({ ...script, sections: [...script.sections, newSection('report')] }, show)).toBe(RETYPE_TO);
    expect(nextSectionType(script, null)).toBe(RETYPE_TO);
  });
});
