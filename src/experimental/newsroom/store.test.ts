import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialLiveState, pictureOf } from '../../engine/camera/state';
import type { TakeResult } from '../../engine/camera/session';
import { DEFAULT_GRAPHICS, GRAPHICS_LIMITS, TICKER_SPEED } from './graphics/graphics';
import { BUILTIN_TYPES, LIMITS, newScript, newSection, newShow, newStory, type TakeMeta } from './model';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../../state/editor/store', () => ({ toast }));

let opened: { flushSaves(): Promise<void>; storage: { closeDb(): Promise<void> } }[] = [];

/** A fresh copy of the store over the same database, as if the app had just started. */
async function open() {
  vi.resetModules();
  const store = await import('./store');
  const storage = await import('./storage/db');
  const o = { ...store, storage, api: () => store.useNewsroom.getState() };
  opened.push(o);
  return o;
}

async function wipe() {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('reelforge-newsroom');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB was blocked'));
  });
}

beforeEach(async () => {
  toast.mockClear();
  await wipe();
});
afterEach(async () => {
  for (const o of opened) {
    await o.flushSaves();
    await o.storage.closeDb();
  }
  opened = [];
  vi.doUnmock('./storage/db');
});

const recording = (name = 'Take 1.mp4'): TakeResult => ({ file: new File(['video'], name, { type: 'video/mp4' }), speed: 1, seconds: 4.5 });

describe('opening', () => {
  it('starts a first show with example words, and saves it', async () => {
    const o = await open();
    await o.api().load();

    expect(o.api().status).toBe('ready');
    expect(o.api().shows).toHaveLength(1);
    expect(o.api().storyId).toBe(o.api().shows[0].stories[0].id);
    expect(o.api().shows[0].stories.every((s) => s.script !== '')).toBe(true);
    expect((await o.storage.loadAll()).shows.map((s) => s.id)).toEqual([o.api().showId]);
  });

  it('comes back to the show, the story and the prompter settings it was left with', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(1_000);
      const first = await open();
      await first.api().load();
      vi.setSystemTime(2_000);
      const second = first.api().createShow('Late news')!;
      first.api().selectStory(first.activeShow(first.api())!.stories[2].id);
      first.api().setPrefs({ wpm: 200, mirror: true });
      await first.flushSaves();
      await first.storage.closeDb();

      const again = await open();
      await again.api().load();
      expect(again.api().showId).toBe(second);
      expect(again.api().storyId).toBe(again.activeShow(again.api())!.stories[2].id);
      expect(again.api().prefs).toMatchObject({ wpm: 200, mirror: true });
      expect(again.api().shows.map((s) => s.name)).toEqual(['Late news', 'My show']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says how many saved items it could not read', async () => {
    const o = await open();
    await (await o.storage.db()).put('shows', { id: 5 } as never);
    await o.api().load();
    expect(o.api().status).toBe('ready');
    expect(o.api().problem).toBe("1 saved item couldn't be read and was left alone.");
  });

  it('says so when it cannot open, and opens once it can', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('reelforge-newsroom', 5);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    const o = await open();
    await o.api().load();
    expect(o.api().status).toBe('failed');
    expect(o.api().problem).toBeTruthy();

    await wipe();
    await o.api().load();
    expect(o.api().status).toBe('ready');
    expect(o.api().problem).toBeNull();
  });
});

describe('the rundown', () => {
  it('adds, edits, moves and removes stories, and saves them', async () => {
    const o = await open();
    await o.api().load();
    const ids = () => o.activeShow(o.api())!.stories.map((s) => s.id);
    const original = ids();

    const added = o.api().addStory('sports')!;
    expect(ids()).toEqual([...original, added]);
    const inserted = o.api().addStory('weather', 1)!;
    expect(ids()[1]).toBe(inserted);

    o.api().updateStory(added, { headline: 'Scores', seconds: 2 });
    expect(o.activeShow(o.api())!.stories.find((s) => s.id === added)).toMatchObject({ headline: 'Scores', seconds: 5 });
    o.api().moveStory(added, 0);
    expect(ids()[0]).toBe(added);
    o.api().removeStory(inserted);
    expect(ids()).not.toContain(inserted);

    await o.flushSaves();
    const saved = (await o.storage.loadAll()).shows[0];
    expect(saved.stories.map((s) => s.id)).toEqual(ids());
    expect(saved.stories[0].headline).toBe('Scores');
  });

  it('moves the selection on when the selected story is removed, and leaves it otherwise', async () => {
    const o = await open();
    await o.api().load();
    const ids = () => o.activeShow(o.api())!.stories.map((s) => s.id);
    const [a, b, c, d, e] = ids();

    o.api().selectStory(b);
    o.api().removeStory(d);
    expect(o.api().storyId).toBe(b);
    o.api().removeStory(b);
    expect(o.api().storyId).toBe(c);
    o.api().selectStory(e);
    o.api().removeStory(e);
    expect(o.api().storyId).toBe(c);
    o.api().selectStory('nope');
    expect(o.api().storyId).toBe(c);
    expect(ids()).toEqual([a, c]);
  });

  it('stops at the story limit, and says so', async () => {
    const o = await open();
    await o.api().load();
    const show = o.activeShow(o.api())!;
    o.useNewsroom.setState({ shows: [{ ...show, stories: Array.from({ length: LIMITS.stories }, () => newStory()) }] });

    expect(o.api().addStory()).toBeNull();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining(`${LIMITS.stories} stories`));
  });
});

describe('shows', () => {
  it('creates, renames and switches shows, and always keeps one', async () => {
    const o = await open();
    await o.api().load();
    const first = o.api().showId!;

    const second = o.api().createShow('  Late news ')!;
    expect(o.api().showId).toBe(second);
    expect(o.activeShow(o.api())!.name).toBe('Late news');
    expect(o.activeShow(o.api())!.stories.every((s) => s.script === '')).toBe(true);
    expect(o.api().storyId).toBe(o.activeShow(o.api())!.stories[0].id);

    o.api().renameShow(second, 'Late edition');
    expect(o.activeShow(o.api())!.name).toBe('Late edition');
    o.api().selectShow(first);
    expect(o.api().showId).toBe(first);

    o.api().deleteShow(first);
    expect(o.api().showId).toBe(second);
    o.api().deleteShow(second);
    expect(o.api().shows).toHaveLength(1);
    expect(o.api().shows[0].id).not.toBe(second);
    expect(o.api().showId).toBe(o.api().shows[0].id);

    await o.flushSaves();
    expect((await o.storage.loadAll()).shows.map((s) => s.id)).toEqual([o.api().showId]);
  });

  it('stops at the show limit, and says so', async () => {
    const o = await open();
    await o.api().load();
    const show = o.activeShow(o.api())!;
    o.useNewsroom.setState({ shows: Array.from({ length: LIMITS.shows }, (_, i) => ({ ...show, id: `sh_${i}` })) });

    expect(o.api().createShow()).toBeNull();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining(`${LIMITS.shows} shows`));
  });
});

describe('recording', () => {
  it('keeps each take with the story it was started for, and the newest one current', async () => {
    const o = await open();
    await o.api().load();
    const [a, b] = o.activeShow(o.api())!.stories.map((s) => s.id);

    o.api().selectStory(a);
    o.api().beginTake();
    // the screen doesn't allow this while recording, but the take must stay with the story it began on
    o.api().selectStory(b);
    await o.api().finishTake(recording('Take 1.mp4'));

    expect(o.api().unsaved).toEqual([]);
    expect(o.api().takes).toHaveLength(1);
    expect(o.api().takes[0]).toMatchObject({
      storyId: a,
      current: true,
      refined: false,
      name: 'Take 1.mp4',
      bytes: 5,
      mime: 'video/mp4',
      seconds: 4.5,
      speed: 1,
      card: { typeId: 'open', headline: 'Good evening' },
    });
    expect(await (await o.storage.getTakeBlob(o.api().takes[0].id))?.text()).toBe('video');

    o.api().selectStory(a);
    o.api().beginTake();
    await o.api().finishTake(recording('Take 2.mp4'));
    const mine = o.api().takes.filter((t) => t.storyId === a);
    expect(mine).toHaveLength(2);
    expect(mine.filter((t) => t.current).map((t) => t.name)).toEqual(['Take 2.mp4']);
  });

  it('puts a take that has no recorded start in the selected story', async () => {
    const o = await open();
    await o.api().load();
    await o.api().finishTake(recording());
    expect(o.api().takes.map((t) => t.storyId)).toEqual([o.api().storyId]);
  });

  it('removes a story’s takes with it, even one still being saved', async () => {
    const o = await open();
    await o.api().load();
    const story = o.api().storyId!;
    o.api().beginTake();
    await o.api().finishTake(recording('Take 1.mp4'));
    o.api().beginTake();
    const saving = o.api().finishTake(recording('Take 2.mp4'));
    o.api().removeStory(story);
    await saving;
    await o.flushSaves();

    expect(o.api().takes).toEqual([]);
    expect(o.api().unsaved).toEqual([]);
    expect((await o.storage.loadAll()).takes).toEqual([]);
  });

  it('keeps a take that could not be saved, and saves it when tried again', async () => {
    vi.resetModules();
    vi.doMock('./storage/db', async (importOriginal) => {
      const real = await importOriginal<typeof import('./storage/db')>();
      let failures = 1;
      return {
        ...real,
        saveTake: (meta: TakeMeta, blob: Blob) =>
          failures-- > 0 ? Promise.reject(Object.assign(new Error('full'), { name: 'QuotaExceededError' })) : real.saveTake(meta, blob),
      };
    });
    const store = await import('./store');
    const storage = await import('./storage/db');
    opened.push({ flushSaves: store.flushSaves, storage });
    const api = () => store.useNewsroom.getState();

    await api().load();
    api().beginTake();
    await api().finishTake(recording());
    expect(api().takes).toEqual([]);
    expect(api().unsaved).toHaveLength(1);
    expect(api().unsaved[0]).toMatchObject({ saving: false, error: 'There is not enough storage left.' });
    expect(toast).toHaveBeenCalledWith("Couldn't save your take. There is not enough storage left.", 'error');

    await api().retryTake(api().unsaved[0].meta.id);
    expect(api().unsaved).toEqual([]);
    expect(api().takes).toHaveLength(1);
    expect(await (await storage.getTakeBlob(api().takes[0].id))?.text()).toBe('video');
  });

  it('lets a take that could not be saved be given up on', async () => {
    vi.resetModules();
    vi.doMock('./storage/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('./storage/db')>()), saveTake: () => Promise.reject(new Error('no')) }));
    const store = await import('./store');
    opened.push({ flushSaves: store.flushSaves, storage: await import('./storage/db') });
    const api = () => store.useNewsroom.getState();

    await api().load();
    await api().finishTake(recording());
    api().discardTake(api().unsaved[0].meta.id);
    expect(api().unsaved).toEqual([]);
  });
});

type Opened = Awaited<ReturnType<typeof open>>;
const storyOf = (o: Opened, id: string) => o.activeShow(o.api())!.stories.find((s) => s.id === id)!;
const storyIds = (o: Opened) => o.activeShow(o.api())!.stories.map((s) => s.id);

/** Runs `run` with only the clock held, so the pauses between edits are the test's to decide. */
async function atTimes(run: (at: (ms: number) => void) => Promise<void>) {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    await run((ms) => vi.setSystemTime(ms));
  } finally {
    vi.useRealTimers();
  }
}

describe('undo and redo', () => {
  it('takes back the latest change and puts it back, saving each, and names what it would change', async () => {
    const o = await open();
    await o.api().load();
    const id = o.api().storyId!;
    expect(o.api().undoLabel).toBeNull();
    expect(o.api().redoLabel).toBeNull();

    o.api().updateStory(id, { typeId: 'sports' });
    expect(o.api().undoLabel).toBe('Change type');
    o.api().undo();
    expect(storyOf(o, id).typeId).toBe('open');
    expect([o.api().undoLabel, o.api().redoLabel]).toEqual([null, 'Change type']);
    await o.flushSaves();
    expect((await o.storage.loadAll()).shows[0].stories[0].typeId).toBe('open');

    o.api().redo();
    expect(storyOf(o, id).typeId).toBe('sports');
    expect([o.api().undoLabel, o.api().redoLabel]).toEqual(['Change type', null]);
    await o.flushSaves();
    expect((await o.storage.loadAll()).shows[0].stories[0].typeId).toBe('sports');

    // with nothing left to do, they do nothing
    o.api().redo();
    o.api().undo();
    o.api().undo();
    expect(storyOf(o, id).typeId).toBe('open');
  });

  it('keeps a run of typing as one step, and starts another after a pause', async () => {
    await atTimes(async (at) => {
      at(10_000);
      const o = await open();
      await o.api().load();
      const id = o.api().storyId!;
      const own = storyOf(o, id).script;

      o.api().updateStory(id, { script: 'a' });
      at(10_800);
      o.api().updateStory(id, { script: 'ab' });
      at(11_600);
      o.api().updateStory(id, { script: 'abc' });
      expect(o.api().undoLabel).toBe('Edit script');
      at(20_000);
      o.api().updateStory(id, { script: 'abcd' });

      o.api().undo();
      expect(storyOf(o, id).script).toBe('abc');
      o.api().undo();
      expect(storyOf(o, id).script).toBe(own);
      expect(o.api().undoLabel).toBeNull();
    });
  });

  it('counts changes to different fields as different steps', async () => {
    await atTimes(async (at) => {
      at(10_000);
      const o = await open();
      await o.api().load();
      const id = o.api().storyId!;
      const before = storyOf(o, id);

      o.api().updateStory(id, { slug: 'Renamed' });
      at(10_100);
      o.api().updateStory(id, { seconds: 90 });
      expect(o.api().undoLabel).toBe('Change planned time');
      o.api().undo();
      expect(storyOf(o, id)).toMatchObject({ slug: 'Renamed', seconds: before.seconds });
      expect(o.api().undoLabel).toBe('Rename story');
      o.api().undo();
      expect(storyOf(o, id).slug).toBe(before.slug);
    });
  });

  it('forgets what could be redone once something new is changed, and records nothing for a change that changes nothing', async () => {
    const o = await open();
    await o.api().load();
    const id = o.api().storyId!;

    o.api().updateStory(id, { slug: storyOf(o, id).slug });
    o.api().moveStory(id, 0);
    o.api().renameShow(o.api().showId!, o.activeShow(o.api())!.name);
    expect(o.api().undoLabel).toBeNull();

    o.api().updateStory(id, { typeId: 'sports' });
    o.api().undo();
    expect(o.api().redoLabel).toBe('Change type');
    o.api().updateStory(id, { typeId: 'close' });
    expect(o.api().redoLabel).toBeNull();
  });

  it('brings back a deleted story in its place, and moves the open story off one that is taken away', async () => {
    const o = await open();
    await o.api().load();
    const [a, b, c] = storyIds(o);

    o.api().removeStory(b);
    expect(o.api().undoLabel).toBe('Delete story');
    o.api().undo();
    expect(storyIds(o).slice(0, 3)).toEqual([a, b, c]);
    await o.flushSaves();
    expect((await o.storage.loadAll()).shows[0].stories.map((s) => s.id)).toEqual(storyIds(o));

    const added = o.api().addStory('sports')!;
    o.api().selectStory(added);
    o.api().undo();
    expect(storyIds(o)).not.toContain(added);
    expect(o.api().storyId).toBe(a);
    o.api().redo();
    expect(storyIds(o)).toContain(added);
  });

  it('undoes a show’s new name', async () => {
    const o = await open();
    await o.api().load();
    const show = o.api().showId!;
    o.api().renameShow(show, 'Late news');
    expect(o.api().undoLabel).toBe('Rename show');
    o.api().undo();
    expect(o.activeShow(o.api())!.name).toBe('My show');
  });

  it('is only for the show that is open, so it starts again with another one', async () => {
    const o = await open();
    await o.api().load();
    const first = o.api().showId!;
    o.api().updateStory(o.api().storyId!, { typeId: 'sports' });
    expect(o.api().undoLabel).toBe('Change type');

    const second = o.api().createShow('Late news')!;
    expect(o.api().undoLabel).toBeNull();
    o.api().updateStory(o.api().storyId!, { typeId: 'close' });
    o.api().selectShow(first);
    expect(o.api().undoLabel).toBeNull();
    o.api().undo();
    expect(o.api().shows.find((s) => s.id === second)!.stories[0].typeId).toBe('close');

    o.api().updateStory(o.api().storyId!, { typeId: 'close' });
    o.api().renameShow(first, 'Renamed');
    o.api().deleteShow(second);
    expect(o.api().undoLabel).toBeNull();
  });
});

describe('the script library', () => {
  it('adds scripts with names that differ, renames them, and keeps them', async () => {
    const o = await open();
    await o.api().load();
    const a = o.api().createScript()!;
    const b = o.api().createScript()!;
    expect(o.api().scripts.map((s) => s.name)).toEqual(['New script', 'New script 2']);
    expect(o.api().scripts[0].sections).toMatchObject([{ typeId: 'report', text: '' }]);
    o.api().renameScript(b, '  Evening  ');
    await o.flushSaves();
    await o.storage.closeDb();

    const again = await open();
    await again.api().load();
    expect(again.api().scripts.find((s) => s.id === a)?.name).toBe('New script');
    expect(again.api().scripts.find((s) => s.id === b)?.name).toBe('Evening');
  });

  it('adds, edits, moves and removes sections, and saves them', async () => {
    const o = await open();
    await o.api().load();
    const script = o.api().createScript()!;
    const first = o.api().scripts[0].sections[0].id;
    const second = o.api().addSection(script, 'weather')!;
    o.api().updateSection(script, first, { text: 'Good evening.' });
    o.api().updateSection(script, second, { text: 'Sunny.', typeId: 'sports' });
    o.api().moveSection(script, second, 0);
    const sections = () => o.api().scripts[0].sections;
    expect(sections().map((s) => [s.id, s.typeId, s.text])).toEqual([
      [second, 'sports', 'Sunny.'],
      [first, 'report', 'Good evening.'],
    ]);
    o.api().removeSection(script, first);
    expect(sections().map((s) => s.id)).toEqual([second]);
    await o.flushSaves();
    expect((await o.storage.loadAll()).scripts[0].sections.map((s) => s.id)).toEqual([second]);
  });

  it('reads a script’s words for the story that is linked to it', async () => {
    const o = await open();
    await o.api().load();
    const id = o.api().storyId!;
    const script = o.api().createScript()!;
    o.api().updateSection(script, o.api().scripts[0].sections[0].id, { text: 'From the library.' });
    o.api().updateStory(id, { scriptId: script });
    expect(o.api().undoLabel).toBe('Change script');
    expect(storyOf(o, id).scriptId).toBe(script);
  });

  it('sends the stories of a deleted script, in every show, back to their own words, and undo brings it all back', async () => {
    const o = await open();
    await o.api().load();
    const first = o.api().showId!;
    const script = o.api().createScript()!;
    const own = storyOf(o, o.api().storyId!).script;
    o.api().updateStory(o.api().storyId!, { scriptId: script });
    const second = o.api().createShow('Late news')!;
    o.api().updateStory(o.api().storyId!, { scriptId: script });
    o.api().selectShow(first);

    o.api().deleteScript(script);
    expect(o.api().undoLabel).toBe('Delete script');
    expect(o.api().scripts).toEqual([]);
    for (const show of o.api().shows) expect(show.stories[0]).toMatchObject({ scriptId: null, script: '' });
    await o.flushSaves();
    const saved = await o.storage.loadAll();
    expect(saved.scripts).toEqual([]);
    expect(saved.shows.every((s) => s.stories[0].scriptId === null)).toBe(true);

    o.api().undo();
    expect(o.api().scripts.map((s) => s.id)).toEqual([script]);
    expect(o.api().shows.find((s) => s.id === first)!.stories[0]).toMatchObject({ scriptId: script, script: own });
    expect(o.api().shows.find((s) => s.id === second)!.stories[0].scriptId).toBe(script);
    await o.flushSaves();
    expect((await o.storage.loadAll()).scripts.map((s) => s.id)).toEqual([script]);
  });

  it('takes a new script back with undo, and deletes it from storage', async () => {
    const o = await open();
    await o.api().load();
    o.api().createScript();
    await o.flushSaves();
    expect((await o.storage.loadAll()).scripts).toHaveLength(1);
    o.api().undo();
    expect(o.api().scripts).toEqual([]);
    await o.flushSaves();
    expect((await o.storage.loadAll()).scripts).toEqual([]);
  });

  it('stops at the script and section limits, and says so', async () => {
    const o = await open();
    await o.api().load();
    o.useNewsroom.setState({ scripts: Array.from({ length: LIMITS.scripts }, (_, i) => ({ ...newScript(`Script ${i}`), id: `sc_${i}` })) });
    expect(o.api().createScript()).toBeNull();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining(`${LIMITS.scripts} scripts`));

    const full = { ...newScript('Full'), id: 'sc_full', sections: Array.from({ length: LIMITS.sections }, () => newSection()) };
    o.useNewsroom.setState({ scripts: [full] });
    expect(o.api().addSection('sc_full')).toBeNull();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining(`${LIMITS.sections} sections`));
    expect(o.api().addSection('nope')).toBeNull();
  });
});

describe('custom types', () => {
  it('adds, renames and keeps types, gives their stories the type’s name, and turns them into reports when a type goes', async () => {
    const o = await open();
    await o.api().load();
    const type = o.api().addType('  Investigation ')!;
    expect(o.api().types).toMatchObject([{ id: type, name: 'Investigation' }]);
    const story = o.api().addStory(type)!;
    expect(storyOf(o, story)).toMatchObject({ typeId: type, slug: 'Investigation' });
    const script = o.api().createScript()!;
    const section = o.api().addSection(script, type)!;
    o.api().renameType(type, 'Deep dive');
    await o.flushSaves();
    await o.storage.closeDb();

    const again = await open();
    await again.api().load();
    expect(again.api().types.map((t) => t.name)).toEqual(['Deep dive']);
    expect(storyOf(again, story).typeId).toBe(type);

    again.api().removeType(type);
    expect(again.api().types).toEqual([]);
    expect(storyOf(again, story).typeId).toBe('report');
    expect(again.api().scripts[0].sections.find((s) => s.id === section)?.typeId).toBe('report');
    await again.flushSaves();
    expect((await again.storage.loadAll()).settings.get('types')).toEqual([]);

    again.api().undo();
    expect(again.api().types.map((t) => t.id)).toEqual([type]);
    expect(storyOf(again, story).typeId).toBe(type);
    expect(again.api().scripts[0].sections.find((s) => s.id === section)?.typeId).toBe(type);
  });

  it('refuses an empty name, and any type past the cap that counts the built-in ones', async () => {
    const o = await open();
    await o.api().load();
    expect(o.api().addType('   ')).toBeNull();
    for (let i = 0; i < LIMITS.types - BUILTIN_TYPES.length; i++) expect(o.api().addType(`Type ${i}`)).not.toBeNull();
    expect(o.api().addType('One too many')).toBeNull();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining(`${LIMITS.types} types`));
    expect(o.api().types).toHaveLength(LIMITS.types - BUILTIN_TYPES.length);
  });

  it('leaves built-in types and unknown ones alone', async () => {
    const o = await open();
    await o.api().load();
    const type = o.api().addType('Mine')!;
    o.api().renameType('weather', 'Rain');
    o.api().removeType('weather');
    o.api().removeType('nope');
    expect(o.api().types.map((t) => t.id)).toEqual([type]);
    expect(o.api().undoLabel).toBe('Add type');
  });
});

describe('looking over takes', () => {
  /** Records one take for the open story and gives its id. */
  async function record(o: Opened, name: string) {
    o.api().beginTake();
    await o.api().finishTake(recording(name));
    return o.api().takes.find((t) => t.name === name)!.id;
  }
  const flags = (o: Opened) => o.api().takes.map((t) => [t.name, t.current, t.refined]);

  it('makes another take the one kept, and marks one as refined, saving each', async () => {
    const o = await open();
    await o.api().load();
    const one = await record(o, 'Take 1.mp4');
    await record(o, 'Take 2.mp4');
    await o.api().setCurrentTake(one);
    expect(flags(o)).toEqual(expect.arrayContaining([['Take 1.mp4', true, false], ['Take 2.mp4', false, false]]));
    await o.api().setRefined(one, true);
    expect(o.api().takes.find((t) => t.id === one)?.refined).toBe(true);
    await o.api().setRefined(one, false);
    expect(o.api().takes.find((t) => t.id === one)?.refined).toBe(false);
    expect((await o.storage.loadAll()).takes.find((t) => t.id === one)?.current).toBe(true);
  });

  it('deletes a take and its video, and keeps the latest of the others when it was the kept one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(1_000);
      const o = await open();
      await o.api().load();
      const one = await record(o, 'Take 1.mp4');
      vi.setSystemTime(2_000);
      const two = await record(o, 'Take 2.mp4');
      vi.setSystemTime(3_000);
      const three = await record(o, 'Take 3.mp4');

      await o.api().deleteTake(three);
      expect(o.api().takes.map((t) => t.id).sort()).toEqual([one, two].sort());
      expect(o.api().takes.find((t) => t.current)?.id).toBe(two);
      expect(await o.storage.getTakeBlob(three)).toBeUndefined();

      await o.api().deleteTake(one);
      await o.api().deleteTake(two);
      expect(o.api().takes).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets a take that is not saved any more, and says when a change could not be made', async () => {
    const o = await open();
    await o.api().load();
    const one = await record(o, 'Take 1.mp4');
    await (await o.storage.db()).delete('takes', one);
    await o.api().setRefined(one, true);
    expect(o.api().takes).toEqual([]);

    vi.resetModules();
    vi.doMock('./storage/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('./storage/db')>()), setRefined: () => Promise.reject(new Error('no')) }));
    const store = await import('./store');
    opened.push({ flushSaves: store.flushSaves, storage: await import('./storage/db') });
    await store.useNewsroom.getState().load();
    await store.useNewsroom.getState().setRefined('tk_x', true);
    expect(toast).toHaveBeenCalledWith("Couldn't change the take. no", 'error');
  });
});

describe('the first-time note', () => {
  it('stays dismissed once it has been', async () => {
    const o = await open();
    await o.api().load();
    expect(o.api().seenIntro).toBe(false);
    o.api().dismissIntro();
    expect(o.api().seenIntro).toBe(true);
    await o.flushSaves();
    await o.storage.closeDb();

    const again = await open();
    await again.api().load();
    expect(again.api().seenIntro).toBe(true);
  });
});

describe('graphics and looks', () => {
  const plain = pictureOf(initialLiveState(true));
  const noir = { ...plain, look: 'noir', lookAmount: 0.6 };

  it('keeps the style of the graphics, and brings it back made safe', async () => {
    const first = await open();
    await first.api().load();
    expect(first.api().graphics).toEqual(DEFAULT_GRAPHICS);
    first.api().setGraphics({ theme: 'glomerulus', network: 'GNN', tickerSpeed: 9_000 });
    expect(first.api().graphics).toEqual({ ...DEFAULT_GRAPHICS, theme: 'glomerulus', network: 'GNN', tickerSpeed: TICKER_SPEED.max });
    await first.flushSaves();
    await first.storage.closeDb();

    const again = await open();
    await again.api().load();
    expect(again.api().graphics).toMatchObject({ theme: 'glomerulus', network: 'GNN', tickerSpeed: TICKER_SPEED.max });
    await (await again.storage.db()).put('settings', { key: 'graphics', value: { theme: 'nope', tickerSpeed: 'fast', network: 5 } });
    await again.storage.closeDb();

    const third = await open();
    await third.api().load();
    expect(third.api().graphics).toEqual(DEFAULT_GRAPHICS);
  });

  it('keeps each look under a name of its own, and renames, deletes and remembers them', async () => {
    const o = await open();
    await o.api().load();
    const studio = o.api().saveLook('  Studio ', noir)!;
    const second = o.api().saveLook('studio', plain)!;
    expect(o.api().looks.map((l) => l.name)).toEqual(['Studio', 'studio 2']);
    expect(o.api().looks[0].picture).toEqual(noir);
    expect(o.api().saveLook('   ', plain)).toBeNull();
    expect(o.api().looks).toHaveLength(2);

    o.api().renameLook(second, 'Outdoor');
    o.api().renameLook(second, '  ');
    o.api().renameLook('lk_missing', 'Nothing');
    expect(o.api().looks.map((l) => l.name)).toEqual(['Studio', 'Outdoor']);
    await o.flushSaves();
    await o.storage.closeDb();

    const again = await open();
    await again.api().load();
    expect(again.api().looks.map((l) => [l.id, l.name])).toEqual([
      [studio, 'Studio'],
      [second, 'Outdoor'],
    ]);
    expect(again.api().looks[0].picture).toEqual(noir);

    again.api().deleteLook(studio);
    again.api().deleteLook(studio);
    expect(again.api().looks.map((l) => l.id)).toEqual([second]);
    await again.flushSaves();
    expect((await again.storage.loadAll()).settings.get('looks')).toEqual([expect.objectContaining({ id: second })]);
  });

  it('stops at the look limit, and says so', async () => {
    const o = await open();
    await o.api().load();
    o.useNewsroom.setState({ looks: Array.from({ length: GRAPHICS_LIMITS.looks }, (_, i) => ({ id: `lk_${i}`, name: `Look ${i}`, picture: plain })) });
    expect(o.api().saveLook('One more', plain)).toBeNull();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining(`${GRAPHICS_LIMITS.looks} looks`));
    expect(o.api().looks).toHaveLength(GRAPHICS_LIMITS.looks);
  });

  it('leaves a deleted look’s stories as they were with the camera, in every show, and keeps that out of undo', async () => {
    const o = await open();
    await o.api().load();
    const look = o.api().saveLook('Studio', noir)!;
    o.api().createShow('Late news');
    o.api().updateStory(storyIds(o)[0], { lookId: look });
    expect(o.api().undoLabel).toBe('Change look');
    const first = o.api().shows.find((s) => s.name !== 'Late news')!.id;
    o.api().selectShow(first);
    o.api().updateStory(storyIds(o)[1], { lookId: look });
    expect(o.api().undoLabel).toBe('Change look');

    o.api().deleteLook(look);
    expect(o.api().looks).toEqual([]);
    for (const show of o.api().shows) expect(show.stories.every((s) => s.lookId === null)).toBe(true);
    expect(o.api().undoLabel).toBe('Change look');
    await o.flushSaves();
    expect((await o.storage.loadAll()).shows.every((s) => s.stories.every((st) => st.lookId === null))).toBe(true);
  });

  it('films a story with the graphics it has when recording starts, and keeps them with the take', async () => {
    const o = await open();
    await o.api().load();
    const [a] = storyIds(o);
    o.api().setGraphics({ theme: 'glomerulus', network: 'GNN', lines: 'First\nSecond' });
    o.api().updateStory(a, { headline: 'Big news', presenter: 'Ana', role: 'Anchor', location: 'Studio', showTicker: true });
    o.api().beginTake();
    // the screen locks the story while recording, but a take keeps what it was recorded with
    o.api().updateStory(a, { showBug: false, headline: 'Later' });
    await o.api().finishTake(recording());

    expect(o.api().takes[0].card).toEqual({
      typeId: 'open',
      headline: 'Big news',
      presenter: 'Ana',
      role: 'Anchor',
      location: 'Studio',
      graphics: { theme: 'glomerulus', bug: 'GNN', lowerThird: true, ticker: expect.stringContaining('First') },
    });
    await o.flushSaves();
    expect((await o.storage.loadAll()).takes[0].card.graphics).toMatchObject({ theme: 'glomerulus', bug: 'GNN' });
  });

  it('names what a change to the graphics does for undo', async () => {
    const o = await open();
    await o.api().load();
    o.api().updateStory(storyIds(o)[0], { showTicker: true });
    expect(o.api().undoLabel).toBe('Change graphics');
    o.api().updateStory(storyIds(o)[0], { headline: 'A new one' });
    expect(o.api().undoLabel).toBe('Edit headline');
  });
});

describe('after a backup is restored', () => {
  it('reads what is saved again the next time it opens, and no longer undoes into what was there', async () => {
    const o = await open();
    await o.api().load();
    o.api().updateStory(o.api().storyId!, { typeId: 'sports' });
    expect(o.api().undoLabel).toBe('Change type');
    await o.flushSaves();

    // a restore saves a show behind the store's back
    const restored = newShow('Restored');
    await o.storage.putShow(restored);
    await o.refreshFromStorage();

    expect(o.api().status).toBe('idle');
    expect(o.api().undoLabel).toBeNull();
    await o.api().load();
    expect(o.api().status).toBe('ready');
    expect(o.api().shows.map((s) => s.id)).toContain(restored.id);
    expect(o.api().shows).toHaveLength(2);
  });

  it('waits for the Newsroom to finish opening, so it is not left looking opened', async () => {
    const o = await open();
    const opening = o.api().load();
    await o.refreshFromStorage();
    await opening;
    expect(o.api().status).toBe('idle');
  });
});
