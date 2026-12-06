import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NATIVE_LIBRARY_FILE, nativeFetch, nativeFileInfo, nativePut, nativeReadFile, nativeReplaceFile, nativeSavedFileExists, nativeShare } from './native';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// The plugins only exist on a phone. These stand in for them and note what was asked, in order.
const fake = vi.hoisted(() => ({
  log: [] as string[],
  files: [] as { name: string; type: 'file' | 'directory'; mtime: number }[],
  saved: [] as string[],
  contents: {} as Record<string, string>,
  listFails: false,
  deleteFails: false,
  requests: [] as { url: string; headers: Record<string, string>; method?: string; data?: unknown; dataType?: string }[],
  reply: null as null | { status: number; headers: Record<string, string>; data: unknown },
}));

vi.mock('@capacitor/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capacitor/core')>()),
  CapacitorHttp: {
    request: async (o: { url: string; headers: Record<string, string> }) => {
      fake.requests.push(o);
      return { url: o.url, ...(fake.reply ?? { status: 200, headers: {}, data: '' }) };
    },
  },
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE', Documents: 'DOCUMENTS' },
  Filesystem: {
    readdir: async ({ path }: { path: string }) => {
      fake.log.push(`list ${path}`);
      if (fake.listFails) throw new Error('Folder does not exist');
      return { files: fake.files };
    },
    deleteFile: async ({ path }: { path: string }) => {
      fake.log.push(`delete ${path}`);
      if (fake.deleteFails) throw new Error('Could not delete');
      fake.saved = fake.saved.filter((item) => item !== path);
    },
    writeFile: async ({ path }: { path: string }) => {
      fake.log.push(`write ${path}`);
      fake.saved.push(path);
    },
    appendFile: async () => undefined,
    stat: async ({ path }: { path: string }) => {
      if (!fake.saved.includes(path)) throw new Error('File does not exist');
      return { type: 'file', size: 1, mtime: 0, uri: `file:///documents/${path}` };
    },
    readFile: async ({ path }: { path: string }) => {
      if (!fake.saved.includes(path)) throw new Error('File does not exist');
      return { data: fake.contents[path] ?? '' };
    },
    rename: async ({ from, to }: { from: string; to: string }) => {
      fake.log.push(`rename ${from} ${to}`);
      if (!fake.saved.includes(from)) throw new Error('File does not exist');
      fake.saved = fake.saved.filter((item) => item !== from);
      fake.saved.push(to);
    },
    getUri: async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` }),
  },
}));

vi.mock('@capacitor/share', () => ({
  Share: { share: async ({ files }: { files: string[] }) => void fake.log.push(`share ${files[0]}`) },
}));

describe('sharing a file from the Android app', () => {
  const file = () => new File(['backup'], 'new.rfbackup');
  const newCopy = ['write share/new.rfbackup', 'share file:///cache/share/new.rfbackup'];

  beforeEach(() => {
    fake.log.length = 0;
    fake.files = [];
    fake.listFails = false;
    fake.deleteFails = false;
  });

  it('clears copies from earlier shares that are over a day old before writing the new one', async () => {
    const now = Date.now();
    fake.files = [
      { name: 'old.rfbackup', type: 'file', mtime: now - 2 * DAY },
      { name: 'recent.rfbackup', type: 'file', mtime: now - HOUR },
      { name: 'folder', type: 'directory', mtime: now - 3 * DAY },
    ];
    await expect(nativeShare(file(), 'ReelForge backup')).resolves.toBe('shared');
    expect(fake.log).toEqual(['list share', 'delete share/old.rfbackup', ...newCopy]);
  });

  it('still shares when nothing has been shared before', async () => {
    fake.listFails = true;
    await expect(nativeShare(file(), 'ReelForge backup')).resolves.toBe('shared');
    expect(fake.log).toEqual(['list share', ...newCopy]);
  });

  it('still shares when an old copy cannot be removed', async () => {
    fake.files = [{ name: 'old.rfbackup', type: 'file', mtime: Date.now() - 2 * DAY }];
    fake.deleteFails = true;
    await expect(nativeShare(file(), 'ReelForge backup')).resolves.toBe('shared');
    expect(fake.log).toEqual(['list share', 'delete share/old.rfbackup', ...newCopy]);
  });
});

describe('checking for a file already saved on the phone', () => {
  beforeEach(() => {
    fake.saved = [];
  });

  describe('the shared Android recovery file', () => {
    beforeEach(() => {
      fake.log.length = 0;
      fake.saved = [];
      fake.contents = {};
      fake.deleteFails = false;
    });

    it('uses Documents/ReelForge/Library as the normalized future-aware location', async () => {
      expect(NATIVE_LIBRARY_FILE).toBe('ReelForge/Library/ReelForge-library.rfbackup');
      fake.saved = [NATIVE_LIBRARY_FILE];
      await expect(nativeFileInfo(NATIVE_LIBRARY_FILE)).resolves.toEqual({ size: 1, mtime: 0 });
    });

    it('reads a complete recovery file as owned bytes', async () => {
      fake.saved = [NATIVE_LIBRARY_FILE];
      fake.contents[NATIVE_LIBRARY_FILE] = btoa('library');
      await expect((await nativeReadFile(NATIVE_LIBRARY_FILE))?.text()).resolves.toBe('library');
    });

    it('keeps the old recovery copy until a streamed replacement is complete', async () => {
      fake.saved = [NATIVE_LIBRARY_FILE];
      const result = await nativeReplaceFile(NATIVE_LIBRARY_FILE, async (sink) => {
        await sink.write(new Blob(['backup']));
        return 4;
      });
      expect(result).toBe(4);
      expect(fake.log).toContain(`rename ${NATIVE_LIBRARY_FILE} ${NATIVE_LIBRARY_FILE}.previous`);
      expect(fake.log).toContain(`rename ${NATIVE_LIBRARY_FILE}.writing ${NATIVE_LIBRARY_FILE}`);
      expect(fake.log.at(-1)).toBe(`delete ${NATIVE_LIBRARY_FILE}.previous`);
      expect(fake.saved).toContain(NATIVE_LIBRARY_FILE);
    });
  });

  it('finds files under Documents/ReelForge and reports the rest as absent', async () => {
    fake.saved = ['ReelForge/Cloud/clip.mp4'];
    await expect(nativeSavedFileExists('Cloud/clip.mp4')).resolves.toBe(true);
    await expect(nativeSavedFileExists('Cloud/clip (2).mp4')).resolves.toBe(false);
    await expect(nativeSavedFileExists('clip.mp4')).resolves.toBe(false);
  });
});

describe('fetching through the phone’s own networking', () => {
  beforeEach(() => {
    fake.reply = null;
  });

  it('sends the User-Agent and Referer a WebView Request drops, and leaves cookies to the phone’s cookie jar', async () => {
    // Android's WebView (Chromium) quietly removes these from a Request; Node keeps them, so remove them here too.
    class WebViewRequest extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, init);
        for (const h of ['user-agent', 'referer', 'origin', 'cookie']) this.headers.delete(h);
      }
    }
    vi.stubGlobal('Request', WebViewRequest);
    try {
      await nativeFetch('https://v.example/clip.mp4', {
        headers: { 'User-Agent': 'Desktop browser', Referer: 'https://www.tiktok.com/', Cookie: 'made=up', Range: 'bytes=0-9' },
      });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fake.requests.at(-1)?.headers).toEqual({ 'user-agent': 'Desktop browser', referer: 'https://www.tiktok.com/', range: 'bytes=0-9' });
  });

  // CapacitorHttp sends text, not base64, for anything labelled JSON (parsed when it can be) and for error bodies.
  it('reads bodies the phone sends as text as text', async () => {
    const read = async (reply: NonNullable<typeof fake.reply>) => {
      fake.reply = reply;
      const res = await nativeFetch('https://www.youtube.com/sw.js_data');
      return [res.status, await res.text()];
    };
    expect(await read({ status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, data: ")]}'\n[[1]]" })).toEqual([200, ")]}'\n[[1]]"]);
    expect(await read({ status: 200, headers: { 'content-type': 'application/json' }, data: { ok: true } })).toEqual([200, '{"ok":true}']);
    expect(await read({ status: 403, headers: { 'Content-Type': 'text/plain' }, data: 'Forbidden' })).toEqual([403, 'Forbidden']);
    expect(await read({ status: 206, headers: { 'Content-Type': 'video/mp4' }, data: btoa('mp4 bytes') })).toEqual([206, 'mp4 bytes']);
  });

  it('base64-encodes bounded binary uploads for the native bridge', async () => {
    fake.reply = { status: 201, headers: {}, data: '' };
    await nativePut('https://account.blob.core.windows.net/container/file?sig=token', new Blob([new Uint8Array([0, 255, 16])]), {
      headers: { 'Content-Type': 'video/mp4' },
    });

    expect(fake.requests.at(-1)).toMatchObject({
      method: 'PUT',
      headers: { 'content-type': 'video/mp4' },
      data: 'AP8Q',
      dataType: 'file',
    });
  });
});
