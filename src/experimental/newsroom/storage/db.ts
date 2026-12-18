/**
 * The Newsroom's own IndexedDB database, `reelforge-newsroom`.
 *
 * It is kept apart from the editor's `reelforge` database so the Newsroom never changes that schema, and so leaving
 * the Experimental build behind never leaves the editor's data to be migrated. Shows and scripts are small records
 * saved whole. A take's details and its video bytes are saved under the same id in two stores, so listing takes never
 * reads a video. Every change that spans more than one record runs in one transaction and is all or nothing.
 */
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { sanitizeScript, sanitizeShow, sanitizeTake, type Script, type Show, type TakeMeta } from '../model';

const NAME = 'reelforge-newsroom';
const VERSION = 1;

interface NewsroomSchema extends DBSchema {
  shows: { key: string; value: Show };
  scripts: { key: string; value: Script };
  takes: { key: string; value: TakeMeta; indexes: { storyId: string; showId: string } };
  takeBlobs: { key: string; value: { id: string; blob: Blob } };
  settings: { key: string; value: { key: string; value: unknown } };
}

type Connection = IDBPDatabase<NewsroomSchema>;

let dbp: Promise<Connection> | null = null;

/** The open database. The connection is opened once and shared, and opened again after it fails or is cut off. */
export function db(): Promise<Connection> {
  if (dbp) return dbp;
  const opening: Promise<Connection> = openDB<NewsroomSchema>(NAME, VERSION, {
    upgrade(d) {
      d.createObjectStore('shows', { keyPath: 'id' });
      d.createObjectStore('scripts', { keyPath: 'id' });
      const takes = d.createObjectStore('takes', { keyPath: 'id' });
      takes.createIndex('storyId', 'storyId');
      takes.createIndex('showId', 'showId');
      d.createObjectStore('takeBlobs', { keyPath: 'id' });
      d.createObjectStore('settings', { keyPath: 'key' });
    },
    // a newer version of the app is waiting to upgrade the database, so let go of it
    blocking() {
      if (dbp === opening) dbp = null;
      void opening.then((d) => d.close());
    },
    terminated() {
      if (dbp === opening) dbp = null;
    },
  });
  dbp = opening;
  opening.catch(() => {
    if (dbp === opening) dbp = null;
  });
  return opening;
}

/** Closes the connection, so a test can delete the database. */
export async function closeDb(): Promise<void> {
  const open = dbp;
  dbp = null;
  (await open?.catch(() => null))?.close();
}

/**
 * Runs `work` in a read-write transaction and gives back what it returns once the transaction has committed. If `work`
 * throws, the transaction is abandoned, so a change that stopped part way leaves nothing behind.
 */
async function write<N extends StoreNames<NewsroomSchema>[], T>(
  names: N,
  work: (tx: IDBPTransaction<NewsroomSchema, N, 'readwrite'>) => Promise<T>,
): Promise<T> {
  const tx = (await db()).transaction(names, 'readwrite');
  const done = work(tx).catch((error: unknown) => {
    try {
      tx.abort();
    } catch {
      // the transaction had already finished
    }
    throw error;
  });
  const [result] = await Promise.all([done, tx.done]);
  return result;
}

/** A story's takes after a change to one of them. */
export interface StoryTakes {
  storyId: string;
  takes: TakeMeta[];
}

function readTakes(raw: unknown[]): TakeMeta[] {
  return raw.flatMap((r) => sanitizeTake(r) ?? []);
}

/** Everything the Newsroom has saved, read in one transaction. */
export interface Loaded {
  shows: Show[];
  scripts: Script[];
  takes: TakeMeta[];
  settings: Map<string, unknown>;
  /** how many records were not in a form that could be read, and were left alone */
  skipped: number;
}

export async function loadAll(): Promise<Loaded> {
  const tx = (await db()).transaction(['shows', 'scripts', 'takes', 'settings'], 'readonly');
  const [shows, scripts, takes, settings] = await Promise.all([
    tx.objectStore('shows').getAll(),
    tx.objectStore('scripts').getAll(),
    tx.objectStore('takes').getAll(),
    tx.objectStore('settings').getAll(),
    tx.done,
  ]);
  let skipped = 0;
  const keep = <T>(raw: unknown[], read: (r: unknown) => T | null): T[] =>
    raw.flatMap((r) => {
      const item = read(r);
      if (!item) skipped++;
      return item ? [item] : [];
    });
  return {
    shows: keep(shows, sanitizeShow),
    scripts: keep(scripts, sanitizeScript),
    takes: keep(takes, sanitizeTake),
    settings: new Map(settings.flatMap((s) => (typeof s?.key === 'string' ? [[s.key, s.value] as const] : []))),
    skipped,
  };
}

export async function putShow(show: Show): Promise<void> {
  await (await db()).put('shows', show);
}

export async function putScript(script: Script): Promise<void> {
  await (await db()).put('scripts', script);
}

export async function deleteScript(id: string): Promise<void> {
  await (await db()).delete('scripts', id);
}

export async function putSetting(key: string, value: unknown): Promise<void> {
  await (await db()).put('settings', { key, value });
}

/**
 * Saves a take and its video. A take saved as current takes the flag from the story's earlier current take, so a story
 * never has two. Gives back all of the story's takes as they now stand.
 */
export function saveTake(meta: TakeMeta, blob: Blob): Promise<StoryTakes> {
  return write(['takes', 'takeBlobs'], async (tx) => {
    const takes = tx.objectStore('takes');
    const byStory = takes.index('storyId');
    if (meta.current) {
      for (const old of await byStory.getAll(meta.storyId)) {
        if (old.current && old.id !== meta.id) await takes.put({ ...old, current: false });
      }
    }
    await takes.put(meta);
    await tx.objectStore('takeBlobs').put({ id: meta.id, blob });
    return { storyId: meta.storyId, takes: readTakes(await byStory.getAll(meta.storyId)) };
  });
}

/** Makes this take the one its story keeps. It is null when the take no longer exists. */
export function setCurrentTake(id: string): Promise<StoryTakes | null> {
  return write(['takes'], async (tx) => {
    const takes = tx.objectStore('takes');
    const take = await takes.get(id);
    if (!take) return null;
    for (const t of await takes.index('storyId').getAll(take.storyId)) {
      if (t.current !== (t.id === id)) await takes.put({ ...t, current: t.id === id });
    }
    return { storyId: take.storyId, takes: readTakes(await takes.index('storyId').getAll(take.storyId)) };
  });
}

/** Marks a take as looked over and ready for the show, or not. It is null when the take no longer exists. */
export function setRefined(id: string, refined: boolean): Promise<StoryTakes | null> {
  return write(['takes'], async (tx) => {
    const takes = tx.objectStore('takes');
    const take = await takes.get(id);
    if (!take) return null;
    await takes.put({ ...take, refined });
    return { storyId: take.storyId, takes: readTakes(await takes.index('storyId').getAll(take.storyId)) };
  });
}

/**
 * Deletes a take and its video. If it was the story's current take, the latest of the others becomes current. It is
 * null when the take no longer exists.
 */
export function deleteTake(id: string): Promise<StoryTakes | null> {
  return write(['takes', 'takeBlobs'], async (tx) => {
    const takes = tx.objectStore('takes');
    const take = await takes.get(id);
    if (!take) return null;
    await takes.delete(id);
    await tx.objectStore('takeBlobs').delete(id);
    const rest = readTakes(await takes.index('storyId').getAll(take.storyId));
    if (take.current && rest.length && !rest.some((t) => t.current)) {
      const latest = rest.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
      latest.current = true;
      await takes.put(latest);
    }
    return { storyId: take.storyId, takes: rest };
  });
}

/** Saves the show without the story, and deletes the story's takes and their video, together. */
export function deleteStory(show: Show, storyId: string): Promise<void> {
  return write(['shows', 'takes', 'takeBlobs'], async (tx) => {
    await tx.objectStore('shows').put(show);
    const takes = tx.objectStore('takes');
    const blobs = tx.objectStore('takeBlobs');
    for (const key of await takes.index('storyId').getAllKeys(storyId)) {
      await takes.delete(key);
      await blobs.delete(key);
    }
  });
}

/** Deletes a show with all of its takes and their video. Scripts are kept, as other shows may use them. */
export function deleteShowData(showId: string): Promise<void> {
  return write(['shows', 'takes', 'takeBlobs'], async (tx) => {
    const takes = tx.objectStore('takes');
    const blobs = tx.objectStore('takeBlobs');
    for (const key of await takes.index('showId').getAllKeys(showId)) {
      await takes.delete(key);
      await blobs.delete(key);
    }
    await tx.objectStore('shows').delete(showId);
  });
}

/** The recorded video for a take. */
export async function getTakeBlob(id: string): Promise<Blob | undefined> {
  return (await (await db()).get('takeBlobs', id))?.blob;
}

/** What is saved under a setting's name, or undefined when nothing is. */
export async function getSetting(key: string): Promise<unknown> {
  return (await (await db()).get('settings', key))?.value;
}

/** The ids of the takes that have their video saved. */
export async function takeBlobIds(): Promise<Set<string>> {
  return new Set(await (await db()).getAllKeys('takeBlobs'));
}

// ---------------------------------------------------------------------------
// Restoring a backup. These only add: nothing that is saved is deleted, so a restore can be repeated or resumed.

/** What merging shows or scripts into the saved ones did. */
export interface Merged {
  added: number;
  updated: number;
}

/**
 * Saves each show that isn't saved yet, and each that is newer than the saved one, and leaves the others as they are.
 * A saved show that can't be read counts as one that isn't there. It is all or nothing.
 */
export function mergeShows(shows: readonly Show[]): Promise<Merged> {
  return write(['shows'], async (tx) => {
    const store = tx.objectStore('shows');
    const merged: Merged = { added: 0, updated: 0 };
    for (const show of shows) {
      const saved = await store.get(show.id);
      const mine = sanitizeShow(saved);
      if (mine && mine.touchedAt >= show.touchedAt) continue;
      await store.put(show);
      merged[saved === undefined ? 'added' : 'updated']++;
    }
    return merged;
  });
}

/** Saves each script that isn't saved yet, and each that is newer than the saved one. It is all or nothing. */
export function mergeScripts(scripts: readonly Script[]): Promise<Merged> {
  return write(['scripts'], async (tx) => {
    const store = tx.objectStore('scripts');
    const merged: Merged = { added: 0, updated: 0 };
    for (const script of scripts) {
      const saved = await store.get(script.id);
      const mine = sanitizeScript(saved);
      if (mine && mine.touchedAt >= script.touchedAt) continue;
      await store.put(script);
      merged[saved === undefined ? 'added' : 'updated']++;
    }
    return merged;
  });
}

/**
 * Saves a take and its video from a backup, unless the take is already here, and says which it was.
 *
 * - `added`: saved. It becomes the story's current take if it is the first take of the story here, or was the current
 *   one in the backup and the story has none, so a story never has two.
 * - `there`: a take with this id is saved, so it is left as it is.
 * - `orphan`: the saved show has no such story, so the take would belong to nothing and is left out.
 */
export function addTake(meta: TakeMeta, blob: Blob): Promise<'added' | 'there' | 'orphan'> {
  return write(['shows', 'takes', 'takeBlobs'], async (tx) => {
    const takes = tx.objectStore('takes');
    if (await takes.get(meta.id)) return 'there';
    const show = sanitizeShow(await tx.objectStore('shows').get(meta.showId));
    if (!show?.stories.some((s) => s.id === meta.storyId)) return 'orphan';
    const mine = await takes.index('storyId').getAll(meta.storyId);
    const current = mine.length === 0 || (meta.current && !mine.some((t) => t.current));
    await takes.put({ ...meta, current });
    await tx.objectStore('takeBlobs').put({ id: meta.id, blob });
    return 'added';
  });
}
