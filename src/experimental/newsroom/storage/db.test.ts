import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_GRAPHICS, newScript, newShow, type Script, type Show, type TakeMeta } from '../model';

let loaded: typeof import('./db') | null = null;

async function load() {
  vi.resetModules();
  loaded = await import('./db');
  return loaded;
}

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('reelforge-newsroom');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB was blocked'));
  });
});
afterEach(async () => {
  await loaded?.closeDb();
  loaded = null;
});

const take = (id: string, patch: Partial<TakeMeta> = {}): TakeMeta => ({
  id,
  showId: 'sh_1',
  storyId: 'st_1',
  createdAt: 1,
  seconds: 5,
  speed: 1,
  bytes: 3,
  mime: 'video/mp4',
  name: `${id}.mp4`,
  current: true,
  refined: false,
  card: { typeId: 'top-story', headline: 'H', presenter: 'P', role: 'R', location: '', graphics: NO_GRAPHICS },
  ...patch,
});
const video = (text: string) => new Blob([text], { type: 'video/mp4' });

describe('shows, scripts and settings', () => {
  it('saves them and reads them all back', async () => {
    const store = await load();
    const show = newShow('Evening');
    const script = newScript('Tonight');
    await store.putShow(show);
    await store.putScript(script);
    await store.putSetting('activeShowId', show.id);

    const all = await store.loadAll();
    expect(all.shows).toEqual([show]);
    expect(all.scripts).toEqual([script]);
    expect(all.settings.get('activeShowId')).toBe(show.id);
    expect(all.skipped).toBe(0);

    await store.deleteScript(script.id);
    expect((await store.loadAll()).scripts).toEqual([]);
  });

  it('skips and counts records it cannot read, and leaves them where they are', async () => {
    const store = await load();
    const show = newShow();
    await store.putShow(show);
    const connection = await store.db();
    await connection.put('shows', { id: 5 } as never);
    await connection.put('takes', { id: 'junk' } as never);

    const all = await store.loadAll();
    expect(all.shows).toEqual([show]);
    expect(all.takes).toEqual([]);
    expect(all.skipped).toBe(2);
    expect(await connection.count('shows')).toBe(2);
  });
});

describe('takes', () => {
  it('keeps one current take a story, and only for that story', async () => {
    const store = await load();
    await store.saveTake(take('a', { createdAt: 1 }), video('one'));
    await store.saveTake(take('other', { storyId: 'st_2' }), video('x'));
    const saved = await store.saveTake(take('b', { createdAt: 2 }), video('two'));

    expect(saved.storyId).toBe('st_1');
    expect(saved.takes.map((t) => [t.id, t.current]).sort()).toEqual([
      ['a', false],
      ['b', true],
    ]);
    expect((await store.loadAll()).takes.find((t) => t.id === 'other')?.current).toBe(true);
    expect(await (await store.getTakeBlob('a'))?.text()).toBe('one');
    expect(await (await store.getTakeBlob('b'))?.text()).toBe('two');
  });

  it('saves a take that is not current without changing which one is', async () => {
    const store = await load();
    await store.saveTake(take('a'), video('one'));
    const saved = await store.saveTake(take('b', { current: false }), video('two'));
    expect(saved.takes.find((t) => t.id === 'a')?.current).toBe(true);
    expect(saved.takes.find((t) => t.id === 'b')?.current).toBe(false);
  });

  it('switches the current take and marks a take refined', async () => {
    const store = await load();
    await store.saveTake(take('a', { createdAt: 1 }), video('one'));
    await store.saveTake(take('b', { createdAt: 2 }), video('two'));

    const switched = await store.setCurrentTake('a');
    expect(switched?.takes.find((t) => t.current)?.id).toBe('a');
    expect(switched?.takes.filter((t) => t.current)).toHaveLength(1);

    const refined = await store.setRefined('a', true);
    expect(refined?.takes.find((t) => t.id === 'a')?.refined).toBe(true);
    expect(await store.setCurrentTake('nope')).toBeNull();
    expect(await store.setRefined('nope', true)).toBeNull();
  });

  it('deletes a take with its video, and the latest left becomes current when the current one goes', async () => {
    const store = await load();
    await store.saveTake(take('a', { createdAt: 1 }), video('one'));
    await store.saveTake(take('b', { createdAt: 2 }), video('two'));
    await store.saveTake(take('c', { createdAt: 3 }), video('three'));
    await store.setCurrentTake('b');

    const afterOther = await store.deleteTake('a');
    expect(afterOther?.takes.find((t) => t.current)?.id).toBe('b');
    expect(await store.getTakeBlob('a')).toBeUndefined();

    const afterCurrent = await store.deleteTake('b');
    expect(afterCurrent?.takes.map((t) => [t.id, t.current])).toEqual([['c', true]]);

    const last = await store.deleteTake('c');
    expect(last).toEqual({ storyId: 'st_1', takes: [] });
    expect(await store.deleteTake('c')).toBeNull();
  });

  it('is all or nothing: a take that cannot be saved leaves the earlier one current', async () => {
    const store = await load();
    await store.saveTake(take('a'), video('one'));
    const bad = { ...take('b'), unsaveable: () => 1 } as TakeMeta;

    await expect(store.saveTake(bad, video('two'))).rejects.toThrow();
    const all = await store.loadAll();
    expect(all.takes.map((t) => [t.id, t.current])).toEqual([['a', true]]);
    expect(await store.getTakeBlob('b')).toBeUndefined();
  });
});

describe('deleting', () => {
  it('deletes a story’s takes along with it, and no one else’s', async () => {
    const store = await load();
    const show = newShow();
    await store.putShow(show);
    await store.saveTake(take('a', { storyId: show.stories[0].id, showId: show.id }), video('one'));
    await store.saveTake(take('b', { storyId: show.stories[1].id, showId: show.id }), video('two'));

    await store.deleteStory({ ...show, stories: show.stories.slice(1) }, show.stories[0].id);
    const all = await store.loadAll();
    expect(all.shows[0].stories).toHaveLength(show.stories.length - 1);
    expect(all.takes.map((t) => t.id)).toEqual(['b']);
    expect(await store.getTakeBlob('a')).toBeUndefined();
    expect(await store.getTakeBlob('b')).toBeDefined();
  });

  it('deletes a show with its takes, and keeps the scripts', async () => {
    const store = await load();
    const [one, two] = [newShow('One'), newShow('Two')];
    const script = newScript();
    await store.putShow(one);
    await store.putShow(two);
    await store.putScript(script);
    await store.saveTake(take('a', { showId: one.id }), video('one'));
    await store.saveTake(take('b', { showId: two.id, storyId: 'st_2' }), video('two'));

    await store.deleteShowData(one.id);
    const all = await store.loadAll();
    expect(all.shows.map((s) => s.id)).toEqual([two.id]);
    expect(all.takes.map((t) => t.id)).toEqual(['b']);
    expect(all.scripts).toEqual([script]);
    expect(await store.getTakeBlob('a')).toBeUndefined();
  });
});

describe('reading for a backup', () => {
  it('reads one setting, and says which takes have their video', async () => {
    const store = await load();
    expect(await store.getSetting('prefs')).toBeUndefined();
    await store.putSetting('prefs', { wpm: 120 });
    expect(await store.getSetting('prefs')).toEqual({ wpm: 120 });

    expect(await store.takeBlobIds()).toEqual(new Set());
    await store.saveTake(take('a'), video('one'));
    await (await store.db()).put('takes', take('no-video', { current: false }));
    expect(await store.takeBlobIds()).toEqual(new Set(['a']));
  });
});

describe('merging a backup in', () => {
  it('adds the shows that are missing and replaces only the ones that are older', async () => {
    const store = await load();
    const newer = newShow('Newer here', 100);
    const older = newShow('Older here', 100);
    const equal = newShow('Equal here', 100);
    for (const show of [newer, older, equal]) await store.putShow(show);
    await store.putShow({ ...newer, touchedAt: 500 });
    const fresh = newShow('Fresh', 100);

    const merged = await store.mergeShows([
      { ...newer, name: 'From the backup', touchedAt: 300 },
      { ...older, name: 'From the backup', touchedAt: 300 },
      { ...equal, name: 'From the backup', touchedAt: 100 },
      fresh,
    ]);

    expect(merged).toEqual({ added: 1, updated: 1 });
    const names = new Map((await store.loadAll()).shows.map((s) => [s.id, s.name]));
    expect(names.get(newer.id)).toBe('Newer here');
    expect(names.get(older.id)).toBe('From the backup');
    expect(names.get(equal.id)).toBe('Equal here');
    expect(names.get(fresh.id)).toBe('Fresh');
  });

  it('replaces a saved show it cannot read, and saves none when one cannot be saved', async () => {
    const store = await load();
    const show = newShow('Whole');
    await (await store.db()).put('shows', { id: show.id } as never);
    expect(await store.mergeShows([show])).toEqual({ added: 0, updated: 1 });
    expect((await store.loadAll()).shows).toEqual([show]);

    const good = newShow('Good');
    const bad = { ...newShow('Bad'), unsaveable: () => 1 } as Show;
    await expect(store.mergeShows([good, bad])).rejects.toThrow();
    expect((await store.loadAll()).shows.map((s) => s.id)).toEqual([show.id]);
  });

  it('does the same for scripts', async () => {
    const store = await load();
    const newer: Script = { ...newScript('Newer here', 100), touchedAt: 500 };
    const older = newScript('Older here', 100);
    await store.putScript(newer);
    await store.putScript(older);
    const fresh = newScript('Fresh', 100);

    const merged = await store.mergeScripts([
      { ...newer, name: 'From the backup', touchedAt: 300 },
      { ...older, name: 'From the backup', touchedAt: 300 },
      fresh,
    ]);

    expect(merged).toEqual({ added: 1, updated: 1 });
    const names = new Map((await store.loadAll()).scripts.map((s) => [s.id, s.name]));
    expect(names.get(newer.id)).toBe('Newer here');
    expect(names.get(older.id)).toBe('From the backup');
    expect(names.get(fresh.id)).toBe('Fresh');

    const bad = { ...newScript('Bad'), unsaveable: () => 1 } as Script;
    await expect(store.mergeScripts([newScript('Good'), bad])).rejects.toThrow();
    expect((await store.loadAll()).scripts).toHaveLength(3);
  });
});

describe('adding a take from a backup', () => {
  async function story() {
    const store = await load();
    const show = newShow();
    await store.putShow(show);
    const mine = (id: string, patch: Partial<TakeMeta> = {}) => take(id, { showId: show.id, storyId: show.stories[0].id, ...patch });
    return { store, show, mine };
  }

  it('saves the take and its video, and makes it current when the story has no take yet', async () => {
    const { store, mine } = await story();
    expect(await store.addTake(mine('a', { current: false }), video('one'))).toBe('added');

    const all = await store.loadAll();
    expect(all.takes.map((t) => [t.id, t.current])).toEqual([['a', true]]);
    expect(await (await store.getTakeBlob('a'))?.text()).toBe('one');
  });

  it('keeps the take that is current, and takes the backup’s choice only when the story has none', async () => {
    const { store, mine } = await story();
    await store.saveTake(mine('a'), video('one'));
    expect(await store.addTake(mine('b', { current: true }), video('two'))).toBe('added');
    expect(await store.addTake(mine('c', { current: false }), video('three'))).toBe('added');
    expect((await store.loadAll()).takes.map((t) => [t.id, t.current]).sort()).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
    ]);

    await (await store.db()).put('takes', { ...mine('a'), current: false });
    expect(await store.addTake(mine('d', { current: true }), video('four'))).toBe('added');
    expect((await store.loadAll()).takes.filter((t) => t.current).map((t) => t.id)).toEqual(['d']);
  });

  it('leaves a take that is here as it is', async () => {
    const { store, mine } = await story();
    await store.saveTake(mine('a'), video('mine'));
    expect(await store.addTake(mine('a', { name: 'theirs.mp4' }), video('theirs'))).toBe('there');

    expect((await store.loadAll()).takes.map((t) => t.name)).toEqual(['a.mp4']);
    expect(await (await store.getTakeBlob('a'))?.text()).toBe('mine');
  });

  it('leaves out a take whose story or show is not saved, so no take is left belonging to nothing', async () => {
    const { store, mine } = await story();
    expect(await store.addTake(mine('a', { storyId: 'st_gone' }), video('one'))).toBe('orphan');
    expect(await store.addTake(mine('b', { showId: 'sh_gone' }), video('two'))).toBe('orphan');

    expect((await store.loadAll()).takes).toEqual([]);
    expect(await store.takeBlobIds()).toEqual(new Set());
  });
});
