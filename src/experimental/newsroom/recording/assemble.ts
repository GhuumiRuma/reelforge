import { safeFileName, splitExtension } from '../../../lib/shared/util';
import { getTakeBlob } from '../storage/db';
import { currentTakes, type Show, type TakeMeta } from '../model';

export interface Assembled {
  /** the current take of each story that has one, in the order of the show */
  files: File[];
  /** how fast each file plays, in the same order */
  speeds: number[];
  /** takes whose video could not be read, which are left out */
  missing: number;
}

/** A take's video as the file the editor takes, named for the story's place in the show, or null when it can't be read. */
async function fileFor(take: TakeMeta, place: number, slug: string): Promise<File | null> {
  const blob = await getTakeBlob(take.id);
  if (!blob) return null;
  const name = `${String(place).padStart(2, '0')} ${safeFileName(slug, 'Story')}${splitExtension(take.name)[1]}`;
  return new File([blob], name, { type: take.mime });
}

/**
 * The show as the editor takes it: each story's current take, in the order of the rundown, named for the story's place
 * in it. Stories without a take are skipped, and the numbers keep their place so a gap shows where one is missing.
 */
export async function assemble(show: Show, takes: readonly TakeMeta[]): Promise<Assembled> {
  const current = currentTakes(takes);
  const files: File[] = [];
  const speeds: number[] = [];
  let missing = 0;
  for (const [i, story] of show.stories.entries()) {
    const take = current.get(story.id);
    if (!take) continue;
    const file = await fileFor(take, i + 1, story.slug);
    if (!file) {
      missing++;
      continue;
    }
    files.push(file);
    speeds.push(take.speed);
  }
  return { files, speeds, missing };
}

/** One take of one of the show's stories, as the editor takes it, to work on that take on its own. */
export async function assembleTake(show: Show, take: TakeMeta): Promise<Assembled> {
  const at = show.stories.findIndex((s) => s.id === take.storyId);
  const file = at < 0 ? null : await fileFor(take, at + 1, show.stories[at].slug);
  return file ? { files: [file], speeds: [take.speed], missing: 0 } : { files: [], speeds: [], missing: 1 };
}
