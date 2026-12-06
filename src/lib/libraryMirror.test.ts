import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  info: null as { size: number; mtime: number } | null,
  revision: '0',
  projects: [{ id: 'p', updatedAt: 1 }],
  read: vi.fn(),
  replace: vi.fn(),
  open: vi.fn(),
  restore: vi.fn(),
  write: vi.fn(),
}));

vi.mock('./native', () => ({
  isNative: () => true,
  NATIVE_LIBRARY_FILE: 'ReelForge/Library/ReelForge-library.rfbackup',
  nativeFileInfo: async () => fake.info,
  nativeReadFile: fake.read,
  nativeReplaceFile: fake.replace,
}));

vi.mock('./db', () => ({ libraryRevision: () => fake.revision }));

vi.mock('./backupStore', () => ({
  appStore: {
    listProjects: async () => fake.projects,
    clipIds: async () => [],
  },
}));

vi.mock('./backup', () => ({
  openBackup: fake.open,
  restoreBackup: fake.restore,
  writeBackup: fake.write,
}));

vi.mock('./build', () => ({ BUILD_ID: 'test' }));

import { syncNativeLibrary } from './libraryMirror';

describe('the normalized native library', () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };

  beforeEach(() => {
    fake.info = null;
    fake.revision = '0';
    fake.projects = [{ id: 'p', updatedAt: 1 }];
    values.clear();
    fake.read.mockReset();
    fake.replace.mockReset();
    fake.open.mockReset();
    fake.restore.mockReset();
    fake.write.mockReset();
    fake.replace.mockImplementation(async (_path: string, produce: (sink: { write(): Promise<void> }) => Promise<unknown>) => {
      const result = await produce({ write: async () => undefined });
      fake.info = { size: 12, mtime: 1 };
      return result;
    });
    fake.write.mockResolvedValue({ projects: 1 });
    vi.stubGlobal('localStorage', storage);
  });

  it('writes existing projects and assets to the shared library once', async () => {
    await expect(syncNativeLibrary()).resolves.toEqual({ restored: 0, mirrored: true });
    expect(fake.replace).toHaveBeenCalledOnce();
    expect(fake.write).toHaveBeenCalledOnce();

    await expect(syncNativeLibrary()).resolves.toEqual({ restored: 0, mirrored: false });
    expect(fake.replace).toHaveBeenCalledOnce();
  });

  it('merges a snapshot from another or older install before refreshing it', async () => {
    fake.info = { size: 12, mtime: 9 };
    fake.read.mockResolvedValue(new Blob(['backup']));
    fake.open.mockResolvedValue({ index: {}, source: new Blob() });
    fake.restore.mockResolvedValue({
      projects: { added: 2, updated: 1, kept: 0 },
      media: { added: 3, kept: 0 },
      clips: { added: 1, kept: 0 },
      folders: 1,
      settings: 0,
      incomplete: 0,
      dropped: 0,
    });

    await expect(syncNativeLibrary()).resolves.toEqual({ restored: 8, mirrored: true });
    expect(fake.read).toHaveBeenCalledOnce();
    expect(fake.restore).toHaveBeenCalledOnce();
  });
});
