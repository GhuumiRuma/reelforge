import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const yt = vi.hoisted(() => ({
  created: [] as Record<string, unknown>[],
  shim: {} as Record<string, unknown>,
  /** While set, a player session (retrieve_player) is not ready until this settles. */
  playerGate: null as Promise<void> | null,
}));

vi.mock('./native', () => ({ isNative: () => true, anyFetch: vi.fn() }));
vi.mock('youtubei.js/web', () => ({
  Platform: { shim: yt.shim },
  Innertube: {
    create: async (options: Record<string, unknown>) => {
      yt.created.push(options);
      if (options.retrieve_player) await yt.playerGate;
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
  yt.playerGate = null;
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

  it('does not make a search wait for a player session that is still starting', async () => {
    const { searchYouTube, youTubeSession } = await load();
    let release!: () => void;
    yt.playerGate = new Promise<void>((resolve) => (release = resolve));
    await searchYouTube('clip');
    const starting = youTubeSession({ evaluate: vi.fn(async () => ({})) });
    await vi.waitFor(() => expect(yt.created).toHaveLength(2));
    const outcome = await Promise.race([searchYouTube('another'), new Promise((resolve) => setTimeout(resolve, 50, 'still waiting'))]);
    expect(outcome).toHaveLength(1);
    expect(yt.created).toHaveLength(2);
    release();
    await starting;
  });

  it('keeps searching when the player session fails to start, and retries the player later', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { searchYouTube, youTubeSession, YouTubeError } = await load();
    const evaluate = vi.fn(async () => ({}));
    let fail!: (reason: Error) => void;
    yt.playerGate = new Promise<void>((_, reject) => (fail = reject));
    const failing = youTubeSession({ evaluate });
    const failed = expect(failing).rejects.toBeInstanceOf(YouTubeError);
    await vi.waitFor(() => expect(yt.created).toHaveLength(1));
    const searching = searchYouTube('clip');
    fail(new Error('offline'));
    await failed;
    expect(await searching).toHaveLength(1);
    yt.playerGate = null;
    await youTubeSession({ evaluate });
    expect(yt.created.map((options) => options.retrieve_player)).toEqual([true, false, true]);
    warn.mockRestore();
  });
});

describe('the public build’s YouTube code', () => {
  const source = readFileSync(new URL('./youtube.ts', import.meta.url), 'utf8');

  it('has no way to download or run YouTube’s player', () => {
    expect(source).not.toMatch(/decipher|VISIONOS|sandbox|new Function|retrieve_player: true/);
  });
});
