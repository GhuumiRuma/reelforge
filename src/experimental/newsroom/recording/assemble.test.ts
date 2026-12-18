import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assemble, assembleTake } from './assemble';
import { cardOf, newShow, type Show, type TakeMeta } from '../model';

const videos = vi.hoisted(() => new Map<string, Blob>());
vi.mock('../storage/db', () => ({ getTakeBlob: async (id: string) => videos.get(id) }));

const show = newShow('Evening news', 1_000);
const [welcome, top, report, weather, signoff] = show.stories;

function take(storyId: string, id: string, over: Partial<TakeMeta> = {}): TakeMeta {
  const story = show.stories.find((s) => s.id === storyId)!;
  return {
    id,
    showId: show.id,
    storyId,
    createdAt: 1,
    seconds: 10,
    speed: 1,
    bytes: 4,
    mime: 'video/webm',
    name: 'Take.webm',
    current: true,
    refined: false,
    card: cardOf(story),
    ...over,
  };
}

const text = (file: File) => file.text();

beforeEach(() => {
  videos.clear();
  for (const id of ['a', 'b', 'c', 'd']) videos.set(id, new Blob([`video ${id}`]));
});

describe('assembling a show', () => {
  it('gives each story’s current take in the order of the rundown, named for the story’s place in it', async () => {
    // the takes arrive in the order they were recorded, not the order of the show
    const takes = [take(signoff.id, 'c', { speed: 2 }), take(welcome.id, 'a'), take(report.id, 'b')];
    const { files, speeds, missing } = await assemble(show, takes);
    expect(files.map((f) => f.name)).toEqual(['01 Welcome.webm', '03 Report.webm', '05 Sign off.webm']);
    expect(speeds).toEqual([1, 1, 2]);
    expect(missing).toBe(0);
    expect(await Promise.all(files.map(text))).toEqual(['video a', 'video b', 'video c']);
    expect(files.every((f) => f.type === 'video/webm')).toBe(true);
  });

  it('takes the one marked current when a story has several, and keeps its file type', async () => {
    const takes = [take(top.id, 'a', { current: true, createdAt: 1, name: 'Old.mp4', mime: 'video/mp4' }), take(top.id, 'b', { current: false, createdAt: 2 })];
    const { files } = await assemble(show, takes);
    expect(files.map((f) => f.name)).toEqual(['02 Top story.mp4']);
    expect(files[0].type).toBe('video/mp4');
    expect(await text(files[0])).toBe('video a');
  });

  it('leaves out a take whose video is gone, and says how many, keeping the others where they were', async () => {
    videos.delete('b');
    const { files, speeds, missing } = await assemble(show, [take(welcome.id, 'a'), take(weather.id, 'b'), take(signoff.id, 'c')]);
    expect(files.map((f) => f.name)).toEqual(['01 Welcome.webm', '05 Sign off.webm']);
    expect(speeds).toHaveLength(2);
    expect(missing).toBe(1);
  });

  it('has nothing to give for a show with no takes, or for takes of another show', async () => {
    const empty = { files: [], speeds: [], missing: 0 };
    await expect(assemble(show, [])).resolves.toEqual(empty);
    await expect(assemble(show, [take(welcome.id, 'a', { storyId: 'st_elsewhere' })])).resolves.toEqual(empty);
  });

  it('names a file safely, whatever the story is called', async () => {
    const odd: Show = { ...show, stories: show.stories.map((s) => (s.id === welcome.id ? { ...s, slug: 'Q&A: “live”/now?' } : s.id === top.id ? { ...s, slug: '???' } : s)) };
    const { files } = await assemble(odd, [take(welcome.id, 'a'), take(top.id, 'b')]);
    expect(files.map((f) => f.name)).toEqual(['01 Q&A “live” now.webm', '02 Story.webm']);
  });
});

describe('assembling one take', () => {
  it('gives that take on its own, named for its story’s place, even when it is not the current one', async () => {
    const { files, speeds, missing } = await assembleTake(show, take(report.id, 'b', { current: false, speed: 0.5 }));
    expect(files.map((f) => f.name)).toEqual(['03 Report.webm']);
    expect(speeds).toEqual([0.5]);
    expect(missing).toBe(0);
    expect(await text(files[0])).toBe('video b');
  });

  it('counts a take as missing when its video is gone, or its story is', async () => {
    videos.delete('b');
    await expect(assembleTake(show, take(report.id, 'b'))).resolves.toEqual({ files: [], speeds: [], missing: 1 });
    await expect(assembleTake(show, take(welcome.id, 'a', { storyId: 'st_elsewhere' }))).resolves.toEqual({ files: [], speeds: [], missing: 1 });
  });
});
