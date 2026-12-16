import { beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadYouTube, parseSidx, prepareYouTubeDownload, sectionSegments } from './youtubeDownload';

const SIZE = 3000;

// A stand-in for YouTube: what each client says about the video, and how much of each stream it lets through.
const yt = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  /** streams YouTube cuts off after their first bytes */
  cutOff: new Set<string>(),
  requests: [] as string[],
}));

vi.mock('../lib/native', () => ({
  isNative: () => true,
  anyFetch: async (input: string) => {
    const url = new URL(input);
    const [from, to] = url.searchParams.get('range')!.split('-').map(Number);
    yt.requests.push(`${url.pathname} ${from}-${to}`);
    if (yt.cutOff.has(url.pathname) && to >= 1024) return new Response(null, { status: 403 });
    return new Response(new Uint8Array(Math.min(to, SIZE - 1) - from + 1));
  },
}));

vi.mock('youtubei.js/web', () => ({
  Platform: { shim: {} },
  Innertube: {
    create: async () => ({
      session: { player: {} },
      getBasicInfo: async (_id: string, { client }: { client: string }) => {
        const answer = yt.answers[client] ?? { playability_status: { status: 'UNPLAYABLE', reason: 'Not on this client' } };
        if (answer instanceof Error) throw answer;
        return answer;
      },
    }),
  },
}));

const stream = (path: string, mime: string, height?: number) => ({
  mime_type: mime,
  has_video: mime.startsWith('video/'),
  has_audio: mime.startsWith('audio/'),
  height,
  bitrate: 1000,
  content_length: SIZE,
  quality_label: height ? `${height}p` : undefined,
  decipher: async () => `https://gv.example${path}?expire=1`,
});

const playable = (prefix: string) => ({
  playability_status: { status: 'OK' },
  streaming_data: {
    adaptive_formats: [stream(`/${prefix}/video`, 'video/mp4; codecs="avc1.4d401f"', 720), stream(`/${prefix}/audio`, 'audio/mp4; codecs="mp4a.40.2"')],
    formats: [],
  },
  basic_info: { title: `From ${prefix}`, author: 'Channel', duration: 60 },
});

const options = { kind: 'video' as const, maxHeight: 720 };

describe('downloading from YouTube', () => {
  beforeEach(() => {
    yt.answers = {};
    yt.cutOff.clear();
    yt.requests.length = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('gets a video made for kids from the YouTube Kids client', async () => {
    yt.answers.VISIONOS = { playability_status: { status: 'UNPLAYABLE', reason: 'This video is not available' } };
    yt.answers.YTKIDS = playable('kids');
    const got = await downloadYouTube('abcdefghijk', options);
    expect(got.title).toBe('From kids');
    expect([got.video?.size, got.audio?.size]).toEqual([SIZE, SIZE]);
  });

  it('prepares direct streams for the system downloader without transferring the full files', async () => {
    yt.answers.VISIONOS = playable('native');
    const got = await prepareYouTubeDownload('abcdefghijk', options);
    expect(got).toMatchObject({
      video: { url: 'https://gv.example/native/video?expire=1', mime: 'video/mp4', bytes: SIZE },
      audio: { url: 'https://gv.example/native/audio?expire=1', mime: 'audio/mp4', bytes: SIZE },
      title: 'From native',
      channel: 'Channel',
      duration: 60,
    });
    expect(yt.requests).toHaveLength(4);
    expect(yt.requests).not.toContain(`/native/video 0-${SIZE - 1}`);
  });

  it('skips streams YouTube cuts off after the start without downloading them', async () => {
    yt.answers.VISIONOS = playable('first');
    yt.answers.YTKIDS = playable('second');
    yt.cutOff.add('/first/audio');
    const got = await downloadYouTube('abcdefghijk', options);
    expect(got.title).toBe('From second');
    expect(yt.requests.filter((r) => r.startsWith('/first/'))).toEqual(['/first/video 0-1023', '/first/video 1976-2999', '/first/audio 0-1023', '/first/audio 1976-2999']);
  });

  it('says YouTube refused the download when a client offers the video but won’t send it', async () => {
    yt.answers.VISIONOS = playable('first');
    yt.answers.YTKIDS = { playability_status: { status: 'UNPLAYABLE', reason: 'The page needs to be reloaded.' } };
    yt.cutOff.add('/first/video');
    await expect(downloadYouTube('abcdefghijk', options)).rejects.toThrow('YouTube refused the download (403).');
  });

  it('says what YouTube said when a video can’t be played at all', async () => {
    yt.answers.VISIONOS = Object.assign(new Error('This video is unavailable'), {
      info: { status: 'ERROR', reason: 'This video has been removed by the uploader' },
    });
    await expect(downloadYouTube('abcdefghijk', options)).rejects.toThrow('This video has been removed by the uploader');
  });

  it('explains YouTube’s bot check without asking to sign in', async () => {
    for (const client of ['VISIONOS', 'YTKIDS', 'IOS', 'MWEB'])
      yt.answers[client] = { playability_status: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } };
    await expect(downloadYouTube('abcdefghijk', options)).rejects.toThrow('YouTube thinks this phone might be a bot');
  });
});

describe('section downloads', () => {
  /** A version-0 sidx box with 1000 ticks/second and the given [size, ticks] references. */
  const sidx = (refs: [number, number][], firstOffset = 0) => {
    const view = new DataView(new ArrayBuffer(32 + refs.length * 12));
    view.setUint32(0, view.byteLength);
    view.setUint32(4, 0x73696478);
    view.setUint32(16, 1000);
    view.setUint32(24, firstOffset);
    view.setUint16(30, refs.length);
    refs.forEach(([size, ticks], i) => {
      view.setUint32(32 + i * 12, size);
      view.setUint32(36 + i * 12, ticks);
    });
    return view.buffer;
  };

  it('locates segments by byte offset and time', () => {
    const segments = parseSidx(sidx([[100, 5000], [200, 5000], [300, 4000]]), 1000);
    expect(segments).toEqual([
      { offset: 1000, size: 100, time: 0, duration: 5 },
      { offset: 1100, size: 200, time: 5, duration: 5 },
      { offset: 1300, size: 300, time: 10, duration: 4 },
    ]);
  });

  it('picks only the segments that overlap the requested range', () => {
    const segments = parseSidx(sidx([[100, 5000], [200, 5000], [300, 4000]]), 0);
    expect(sectionSegments(segments, 6, 9)?.map((seg) => seg.time)).toEqual([5]);
    expect(sectionSegments(segments, 4, 11)?.map((seg) => seg.time)).toEqual([0, 5, 10]);
    expect(sectionSegments(segments, 20, 30)).toBeNull();
  });

  it('rejects data that is not a segment index', () => {
    expect(() => parseSidx(new ArrayBuffer(40), 0)).toThrow('sections');
  });
});
