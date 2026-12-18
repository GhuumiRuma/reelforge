import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TakeResult } from '../../engine/live/session';
import { LIMITS, newStory, type TakeMeta } from './model';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../../state/store', () => ({ toast }));

let opened: { flushSaves(): Promise<void>; storage: { closeDb(): Promise<void> } }[] = [];

/** A fresh copy of the store over the same database, as if the app had just started. */
async function open() {
  vi.resetModules();
  const store = await import('./store');
  const storage = await import('./db');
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
  vi.doUnmock('./db');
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
    vi.doMock('./db', async (importOriginal) => {
      const real = await importOriginal<typeof import('./db')>();
      let failures = 1;
      return {
        ...real,
        saveTake: (meta: TakeMeta, blob: Blob) =>
          failures-- > 0 ? Promise.reject(Object.assign(new Error('full'), { name: 'QuotaExceededError' })) : real.saveTake(meta, blob),
      };
    });
    const store = await import('./store');
    const storage = await import('./db');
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
    vi.doMock('./db', async (importOriginal) => ({ ...(await importOriginal<typeof import('./db')>()), saveTake: () => Promise.reject(new Error('no')) }));
    const store = await import('./store');
    opened.push({ flushSaves: store.flushSaves, storage: await import('./db') });
    const api = () => store.useNewsroom.getState();

    await api().load();
    await api().finishTake(recording());
    api().discardTake(api().unsaved[0].meta.id);
    expect(api().unsaved).toEqual([]);
  });
});
