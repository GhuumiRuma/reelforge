import 'fake-indexeddb/auto';
import { runInNewContext } from 'node:vm';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import legacyExport from './legacyExport.js?raw';
import { CURRENT_WEB_ORIGIN, isMovedWebOrigin, LEGACY_WEB_ORIGIN, LEGACY_WEB_URL } from './legacy';
import { newProject } from '../editor/defaults';
import { openBackup } from '../backup/backup';
import { CLOUD_STORAGE_KEY } from '../cloud/storage/cloudStorage';
import { LIBRARY_SETTINGS_KEY, MICROSOFT_SETTINGS_KEY } from '../cloud/authentication/connectionSettings';

const memory = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
};

const asset = (id: string) => ({
  id, name: `${id}.mp4`, kind: 'video', mime: 'video/mp4', size: 4, duration: 1, width: 720, height: 1280,
  hasAudio: true, canDecodeVideo: true, canDecodeAudio: true, createdAt: 1,
});

async function seed() {
  const db = await openDB('reelforge', 2, { upgrade(database) {
    database.createObjectStore('projects', { keyPath: 'id' });
    database.createObjectStore('media');
    database.createObjectStore('clips', { keyPath: 'meta.id' });
    database.createObjectStore('folders', { keyPath: 'id' });
  } });
  const project = newProject('Legacy project');
  await db.put('projects', project);
  await db.put('folders', { id: 'folder', name: 'Old folder', createdAt: 1 });
  await db.put('media', { asset: asset('used'), blob: new Blob(['used'], { type: 'video/mp4' }) }, 'used');
  await db.put('media', { asset: asset('orphan'), blob: new Blob(['file'], { type: 'video/mp4' }) }, 'orphan');
  await db.put('clips', {
    meta: { id: 'clip', name: 'Old clip', kind: 'video', mime: 'video/mp4', fileName: 'clip.mp4', size: 4, duration: 1, width: 720, height: 1280, folderId: 'folder', start: 0, end: 1, createdAt: 1 },
    blob: new Blob(['clip'], { type: 'video/mp4' }), poster: new Blob(['post'], { type: 'image/jpeg' }),
  });
  db.close();
  return project;
}

function environment(local = memory(), session = memory()) {
  const context = {
    indexedDB, Blob, URL, TextEncoder, console: { info() {}, warn() {}, error() {} },
    localStorage: local, sessionStorage: session, REELFORGE_LEGACY_AUTO: false,
    reelforgeLegacyExport: undefined as undefined | ((options?: { includeSas?: boolean; download?: boolean }) => Promise<Blob>),
  };
  runInNewContext(legacyExport, context);
  return { local, session, export: context.reelforgeLegacyExport! };
}

async function remove(name: string) {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

beforeEach(async () => {
  await remove('reelforge');
  await remove('reelforge-newsroom');
});
afterEach(async () => {
  await remove('reelforge');
  await remove('reelforge-newsroom');
});

describe('legacy browser origin migration', () => {
  it('identifies the moved GitHub Pages origin without confusing the Android WebView', () => {
    expect(LEGACY_WEB_ORIGIN).toBe('https://ghuumiruma.github.io');
    expect(LEGACY_WEB_URL).toBe('https://ghuumiruma.github.io/reelforge/');
    expect(isMovedWebOrigin(CURRENT_WEB_ORIGIN)).toBe(true);
    expect(isMovedWebOrigin(LEGACY_WEB_ORIGIN)).toBe(false);
    expect(isMovedWebOrigin('https://localhost')).toBe(false);
  });

  it('exports old IndexedDB data, orphan media and safe settings as a backup the current app can restore', async () => {
    const project = await seed();
    const local = memory();
    local.setItem('rf-theme', 'light');
    local.setItem(MICROSOFT_SETTINGS_KEY, JSON.stringify({
      tenantId: '11111111-1111-4111-8111-111111111111', clientId: '22222222-2222-4222-8222-222222222222',
      containerUrl: 'https://old.blob.core.windows.net/backups', staySignedIn: true, accessToken: 'never-copy',
    }));
    local.setItem(LIBRARY_SETTINGS_KEY, JSON.stringify({
      tenantId: '11111111-1111-4111-8111-111111111111', clientId: '22222222-2222-4222-8222-222222222222',
      serviceAddress: 'https://library.example.test/', staySignedIn: false, refreshToken: 'never-copy',
    }));
    local.setItem('rf-shared-library-trust-v1', 'do-not-copy');
    local.setItem(CLOUD_STORAGE_KEY, JSON.stringify({ version: 1, connection: { containerUrl: 'https://old.blob.core.windows.net/backups?sig=secret' } }));

    const { export: run } = environment(local);
    const opened = await openBackup(await run({ download: false }));
    expect(opened.index.projects).toEqual([project]);
    expect(opened.index.folders).toEqual([{ id: 'folder', name: 'Old folder', createdAt: 1 }]);
    expect(opened.index.media.map((entry) => entry.asset.id).sort()).toEqual(['orphan', 'used']);
    expect(opened.index.clips).toHaveLength(1);
    expect(opened.index.settings['rf-theme']).toBe('light');
    expect(JSON.stringify(opened.index.settings)).not.toContain('never-copy');
    expect(JSON.stringify(opened.index.settings)).not.toContain('do-not-copy');
    expect(opened.legacySas).toBeUndefined();
    const used = opened.index.media.find((entry) => entry.asset.id === 'used')!;
    expect(await opened.source.slice(used.file.offset, used.file.offset + 4).text()).toBe('used');
    expect(await opened.source.slice(opened.index.clips[0].poster!.offset, opened.index.clips[0].poster!.offset + 4).text()).toBe('post');

    const again = await openDB('reelforge');
    expect(await again.get('projects', project.id)).toEqual(project);
    again.close();
  });

  it('includes an old SAS only when explicitly requested and preserves its lifetime', async () => {
    await seed();
    const local = memory();
    const session = memory();
    const url = 'https://old.blob.core.windows.net/backups?sp=rcw&sr=c&se=2099-01-01&sig=secret';
    session.setItem(CLOUD_STORAGE_KEY, JSON.stringify({ version: 1, connection: { containerUrl: url, connectedAt: 42 } }));
    const { export: run } = environment(local, session);
    expect((await openBackup(await run({ download: false }))).legacySas).toBeUndefined();
    expect((await openBackup(await run({ download: false, includeSas: true }))).legacySas).toEqual({ url, remembered: false, connectedAt: 42 });
  });

  it('does not create a missing database or silently treat its absence as data', async () => {
    const { export: run } = environment();
    const opened = await openBackup(await run({ download: false }));
    expect(opened.index.projects).toEqual([]);
    expect(opened.index.media).toEqual([]);
    expect(await indexedDB.databases()).not.toContainEqual(expect.objectContaining({ name: 'reelforge' }));
  });
});
