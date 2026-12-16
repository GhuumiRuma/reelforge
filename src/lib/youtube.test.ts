import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const yt = vi.hoisted(() => ({
  created: [] as Record<string, unknown>[],
  shim: {} as Record<string, unknown>,
}));

vi.mock('./native', () => ({ isNative: () => true, anyFetch: vi.fn() }));
vi.mock('youtubei.js/web', () => ({
  Platform: { shim: yt.shim },
  Innertube: {
    create: async (options: Record<string, unknown>) => {
      yt.created.push(options);
      return {
        search: async () => ({
          results: [
            { type: 'Video', video_id: 'abcdefghijk', title: 'A clip', author: { name: 'Channel' }, duration: { seconds: 61 }, thumbnails: [{ url: 'https://i.ytimg.com/small', width: 168 }, { url: 'https://i.ytimg.com/big', width: 336 }] },
            { type: 'Channel', id: 'not-a-video' },
          ],
        }),
        getBasicInfo: async () => ({ basic_info: { title: 'Details', author: 'Channel', duration: 90 } }),
      };
    },
  },
}));

/** A fresh copy of the module, so each test starts with no session. */
const load = async () => {
  vi.resetModules();
  return import('./youtube');
};

beforeEach(() => {
  yt.created.length = 0;
  delete yt.shim.eval;
});

describe('YouTube search and details', () => {
  it('lists only videos, with the smallest thumbnail that is at least 320px wide', async () => {
    const { searchYouTube } = await load();
    expect(await searchYouTube('clip')).toEqual([
      { id: 'abcdefghijk', title: 'A clip', channel: 'Channel', duration: 61, thumbnail: 'https://i.ytimg.com/big', live: undefined },
    ]);
  });

  it('never asks YouTube for its player code, so there is nothing to unscramble stream addresses with', async () => {
    const { searchYouTube, youTubeDetails } = await load();
    await searchYouTube('clip');
    expect(await youTubeDetails('abcdefghijk')).toMatchObject({ title: 'Details', duration: 90 });
    expect(yt.created).toHaveLength(1);
    expect(yt.created[0]).toMatchObject({ retrieve_player: false });
    expect(yt.shim.eval).toBeUndefined();
  });

  it('gives a downloader its own player session, which later searches then share', async () => {
    const { searchYouTube, youTubeSession } = await load();
    const evaluate = vi.fn(async () => ({}));
    await searchYouTube('clip');
    await youTubeSession({ evaluate });
    await searchYouTube('another');
    expect(yt.created.map((options) => options.retrieve_player)).toEqual([false, true]);
    expect(yt.shim.eval).toEqual(expect.any(Function));
  });
});

describe('the public build’s YouTube code', () => {
  const source = readFileSync(new URL('./youtube.ts', import.meta.url), 'utf8');

  it('has no way to download or run YouTube’s player', () => {
    expect(source).not.toMatch(/decipher|VISIONOS|sandbox|new Function|retrieve_player: true/);
  });
});
