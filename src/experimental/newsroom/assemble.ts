import { safeFileName, splitExtension } from '../../lib/util';
import { getTakeBlob } from './db';
import { currentTakes, type Show, type TakeMeta } from './model';

export interface Assembled {
  /** the current take of each story that has one, in the order of the show */
  files: File[];
  /** how fast each file plays, in the same order */
  speeds: number[];
  /** takes whose video could not be read, which are left out */
  missing: number;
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
    const blob = await getTakeBlob(take.id);
    if (!blob) {
      missing++;
      continue;
    }
    const name = `${String(i + 1).padStart(2, '0')} ${safeFileName(story.slug, 'Story')}${splitExtension(take.name)[1]}`;
    files.push(new File([blob], name, { type: take.mime }));
    speeds.push(take.speed);
  }
  return { files, speeds, missing };
}
