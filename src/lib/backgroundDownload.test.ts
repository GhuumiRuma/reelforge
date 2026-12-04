import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackgroundDownloadJob, BackgroundDownloadPlan } from './backgroundDownload';

const fake = vi.hoisted(() => ({
  native: true,
  platform: 'android',
  permissions: 0,
  starts: [] as (BackgroundDownloadPlan & { id: string })[],
  jobs: [] as BackgroundDownloadJob[],
  chunks: [] as { offset: number; length: number }[],
  bytes: new Uint8Array([0, 1, 2, 3, 4, 5, 6]),
}));

vi.mock('@capacitor/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capacitor/core')>()),
  Capacitor: {
    isNativePlatform: () => fake.native,
    getPlatform: () => fake.platform,
  },
  registerPlugin: () => ({
    requestNotifications: async () => {
      fake.permissions++;
      return { granted: true };
    },
    start: async (plan: BackgroundDownloadPlan & { id: string }) => {
      fake.starts.push(plan);
      return {
        id: plan.id,
        title: plan.title,
        label: plan.label,
        status: 'downloading' as const,
        error: null,
        progress: null,
        downloadedBytes: 0,
        totalBytes: 0,
        createdAt: 1,
        updatedAt: 1,
        parts: [],
        metadata: plan.metadata,
      };
    },
    list: async () => ({ jobs: [...fake.jobs] }),
    cancel: async () => undefined,
    discard: async () => undefined,
    readChunk: async ({ offset, length }: { offset: number; length: number }) => {
      fake.chunks.push({ offset, length });
      const next = fake.bytes.slice(offset, offset + length);
      let binary = '';
      for (const byte of next) binary += String.fromCharCode(byte);
      return { data: btoa(binary), size: fake.bytes.length, mime: 'video/mp4', done: offset + next.length >= fake.bytes.length };
    },
  }),
}));

import {
  canBackgroundDownload,
  listBackgroundDownloads,
  readBackgroundDownload,
  startBackgroundDownload,
} from './backgroundDownload';

const plan: BackgroundDownloadPlan = {
  title: 'A video',
  label: 'Downloading video',
  parts: [{ key: 'video', urls: ['https://cdn.example/video'], mime: 'video/mp4', range: 'query', bytes: 7 }],
  metadata: { source: 'youtube', youtubeId: 'abcdefghijk', kind: 'video', quality: 720, start: 4, end: 14 },
};

const job = (): BackgroundDownloadJob => ({
  id: 'd_test',
  title: plan.title,
  label: plan.label,
  status: 'completed',
  error: null,
  progress: 1,
  downloadedBytes: fake.bytes.length,
  totalBytes: fake.bytes.length,
  createdAt: 2,
  updatedAt: 3,
  metadata: plan.metadata,
  parts: [{ key: 'video', mime: 'video/mp4', size: fake.bytes.length, state: 'done' }],
});

beforeEach(() => {
  fake.native = true;
  fake.platform = 'android';
  fake.permissions = 0;
  fake.starts.length = 0;
  fake.jobs.length = 0;
  fake.chunks.length = 0;
  fake.bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6]);
});

describe('Android background downloads', () => {
  it('asks for completion notification permission and starts a safe persistent job', async () => {
    const started = await startBackgroundDownload(plan);
    expect(started.id).toMatch(/^d_[a-z0-9]{12}$/);
    expect(fake.permissions).toBe(1);
    expect(fake.starts).toEqual([{ ...plan, id: started.id }]);
  });

  it('returns reconciled jobs newest first', async () => {
    fake.jobs = [
      { ...job(), id: 'older', createdAt: 1 },
      { ...job(), id: 'newer', createdAt: 5 },
    ];
    await expect(listBackgroundDownloads()).resolves.toMatchObject([{ id: 'newer' }, { id: 'older' }]);
  });

  it('reads a native result in bounded base64 chunks', async () => {
    const output = await readBackgroundDownload(job());
    expect(new Uint8Array(await output.video.arrayBuffer())).toEqual(fake.bytes);
    expect(output.video.type).toBe('video/mp4');
    expect(fake.chunks).toEqual([{ offset: 0, length: 256 * 1024 }]);
  });

  it('aborts before opening a native chunk', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(readBackgroundDownload(job(), { signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fake.chunks).toEqual([]);
  });

  it('does nothing on browser builds', async () => {
    fake.native = false;
    expect(canBackgroundDownload()).toBe(false);
    await expect(listBackgroundDownloads()).resolves.toEqual([]);
    await expect(startBackgroundDownload(plan)).rejects.toThrow('Android app');
    expect(fake.permissions).toBe(0);
  });
});
