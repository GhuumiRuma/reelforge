/**
 * The Newsroom's part of a backup: its shows, scripts and settings, and the takes recorded for its stories.
 *
 * The app's backup keeps this as a section of its own and knows nothing else about it. Restoring is a merge, like the
 * rest of a restore: a show or script is saved when it isn't here or is newer than the one that is, a take when it
 * isn't here yet, and a setting where the phone has none. Nothing is deleted, so a restore that stopped part way can
 * be run again to add the rest.
 */
import type { BackupExtra, ExtraCount, ExtraFiles, ExtraGathered } from '../../../lib/backup/backup';
import * as storage from './db';
import { canAddLook, sanitizeGraphics, sanitizeLooks } from '../graphics/graphics';
import { LIMITS, canAddType, isRecord, sanitizeScript, sanitizeShow, sanitizeTake, sanitizeTypes, type TakeMeta } from '../model';
import { sanitizePrefs } from '../prompter/prompter';
import { flushSavesChecked, refreshFromStorage } from '../store';

/** The settings worth carrying to another phone. Which show and story were open, and whether the note was read, are not. */
const KEPT = ['types', 'prefs', 'graphics', 'looks'] as const;

/** A backup can hold more shows and scripts than one phone lets you make, as two phones' can be joined. This only stops a flood. */
const MOST = { shows: LIMITS.shows * 5, scripts: LIMITS.scripts * 5 } as const;

async function gather(files: boolean, check: () => void): Promise<ExtraGathered> {
  // what is waiting to be saved goes into the backup too
  await flushSavesChecked();
  check();
  const all = await storage.loadAll();
  const settings: Record<string, unknown> = {};
  for (const key of KEPT) if (all.settings.has(key)) settings[key] = all.settings.get(key);

  const takes: TakeMeta[] = [];
  if (files) {
    check();
    const videos = await storage.takeBlobIds();
    // a take whose story has gone, as after an undo, belongs to nothing and is left out
    const stories = new Map(all.shows.map((show) => [show.id, new Set(show.stories.map((story) => story.id))]));
    for (const take of all.takes) {
      if (videos.has(take.id) && stories.get(take.showId)?.has(take.storyId)) takes.push(take);
    }
  }
  return {
    data: { shows: all.shows, scripts: all.scripts, takes, settings },
    counts: [
      { label: 'Newsroom shows', count: all.shows.length },
      { label: 'Newsroom scripts', count: all.scripts.length },
      { label: 'Newsroom takes', count: takes.length },
    ],
    files: takes.map((take) => ({ id: take.id, size: take.bytes })),
  };
}

/** The items of a list in a backup that can be read, and how many can't. Something that isn't a list counts as one that can't. */
function readList<T>(raw: unknown, read: (item: unknown) => T | null, most = Infinity): { items: T[]; dropped: number } {
  if (raw === undefined) return { items: [], dropped: 0 };
  if (!Array.isArray(raw)) return { items: [], dropped: 1 };
  const items = raw.slice(0, most).flatMap((item) => read(item) ?? []);
  return { items, dropped: raw.length - items.length };
}

/** How many items of a list in a backup were not kept once it was read. */
const lost = (raw: unknown, kept: number): number => (Array.isArray(raw) ? raw.length - kept : raw === undefined ? 0 : 1);

/**
 * The phone's list with each item of the backup's that it hasn't got, by id and as far as `fits` allows, and how many
 * didn't fit. Two items with the same name are not the same: a story names its type by id.
 */
function addMissing<T extends { id: string }>(mine: readonly T[], theirs: readonly T[], fits: (list: readonly T[]) => boolean): { list: T[]; left: number } {
  const list = [...mine];
  const have = new Set(list.map((item) => item.id));
  let left = 0;
  for (const item of theirs) {
    if (have.has(item.id)) continue;
    if (!fits(list)) {
      left++;
      continue;
    }
    list.push(item);
  }
  return { list, left };
}

/** Adds the backup's settings to the phone's, as far as the phone hasn't got its own. It says how many couldn't be used. */
async function mergeSettings(raw: unknown): Promise<number> {
  if (raw === undefined) return 0;
  if (!isRecord(raw)) return 1;
  let dropped = 0;

  // the prompter and the graphics are set up one way or another, so a phone that has set them up keeps them
  for (const [key, read] of [
    ['prefs', sanitizePrefs],
    ['graphics', sanitizeGraphics],
  ] as const) {
    const theirs = raw[key];
    if (theirs === undefined) continue;
    if (!isRecord(theirs)) {
      dropped++;
      continue;
    }
    if ((await storage.getSetting(key)) === undefined) await storage.putSetting(key, read(theirs));
  }

  if (raw.types !== undefined) {
    const theirs = sanitizeTypes(raw.types);
    const mine = sanitizeTypes(await storage.getSetting('types'));
    const merged = addMissing(mine, theirs, canAddType);
    dropped += lost(raw.types, theirs.length) + merged.left;
    if (merged.list.length > mine.length) await storage.putSetting('types', merged.list);
  }
  if (raw.looks !== undefined) {
    const theirs = sanitizeLooks(raw.looks);
    const mine = sanitizeLooks(await storage.getSetting('looks'));
    const merged = addMissing(mine, theirs, canAddLook);
    dropped += lost(raw.looks, theirs.length) + merged.left;
    if (merged.list.length > mine.length) await storage.putSetting('looks', merged.list);
  }
  return dropped;
}

async function restore(
  data: unknown,
  files: ExtraFiles,
  run: { check(): void; step(bytes: number): void },
): Promise<{ counts: ExtraCount[]; dropped: number }> {
  // a change that is waiting to be saved goes in first, so that it is compared with the backup as it is
  await flushSavesChecked();
  try {
    if (!isRecord(data)) return { counts: [], dropped: 1 };
    const scripts = readList(data.scripts, sanitizeScript, MOST.scripts);
    const shows = readList(data.shows, sanitizeShow, MOST.shows);
    const takes = readList(data.takes, sanitizeTake);
    let dropped = scripts.dropped + shows.dropped + takes.dropped;

    // Scripts, then shows, then takes, so that stopping part way never leaves a take without its story
    run.check();
    const savedScripts = await storage.mergeScripts(scripts.items);
    run.check();
    const savedShows = await storage.mergeShows(shows.items);

    // The backup's own choice of take for a story goes in first, and then the latest, so each story ends with one it keeps
    takes.items.sort((a, b) => Number(b.current) - Number(a.current) || b.createdAt - a.createdAt);
    let savedTakes = 0;
    for (const take of takes.items) {
      run.check();
      const video = files.open(take.id);
      if (!video) {
        dropped++;
        continue;
      }
      // a take that is here already, or whose story isn't, is left out without a word: neither is a loss
      if ((await storage.addTake(take, video)) === 'added') savedTakes++;
      run.step(video.size);
    }

    run.check();
    dropped += await mergeSettings(data.settings);
    return {
      counts: [
        { label: 'Newsroom shows restored', count: savedShows.added },
        { label: 'Newsroom shows updated', count: savedShows.updated },
        { label: 'Newsroom scripts restored', count: savedScripts.added },
        { label: 'Newsroom scripts updated', count: savedScripts.updated },
        { label: 'Newsroom takes restored', count: savedTakes },
      ],
      dropped,
    };
  } finally {
    // the Newsroom reads what is saved the next time it opens, whether the restore finished, stopped or failed
    await refreshFromStorage();
  }
}

export const newsroomBackup: BackupExtra = {
  id: 'newsroom',
  label: 'Newsroom',
  gather,
  file: (id) => storage.getTakeBlob(id),
  restore,
};
