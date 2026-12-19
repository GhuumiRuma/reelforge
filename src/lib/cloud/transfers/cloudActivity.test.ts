import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cloudActivityKey, readCloudActivity, recordCloudActivity } from './cloudActivity';
import type { AzureSasConnection, CloudFile } from '../storage/cloudStorage';

const connection: AzureSasConnection = {
  provider: 'azure-blob', account: 'account', container: 'media', containerUrl: 'https://account.blob.core.windows.net/media',
  expiresAt: 100, connectedAt: 1, remembered: false,
};
const file: CloudFile = {
  kind: 'file', name: 'clip.mp4', path: 'Clips/clip.mp4', contentType: 'video/mp4', size: 10, modified: 100,
};
beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('persists independent download and project markers without losing either', () => {
  const key = cloudActivityKey(connection, file);
  expect(readCloudActivity(key)).toEqual({});
  const downloaded = recordCloudActivity(key, 'downloadedAt');
  expect(readCloudActivity(key)).toEqual(downloaded);
  recordCloudActivity(key, 'projectCreatedAt');
  expect(readCloudActivity(key)).toEqual({ downloadedAt: downloaded.downloadedAt, projectCreatedAt: expect.any(Number) });
});

it('isolates sources, file paths and replacements but not refreshed SAS credentials', () => {
  const key = cloudActivityKey(connection, file);
  expect(cloudActivityKey({ ...connection, containerUrl: `${connection.containerUrl}?sig=secret` }, file)).toBe(key);
  expect(key).not.toContain('secret');
  expect(cloudActivityKey({ ...connection, containerUrl: 'https://other.blob.core.windows.net/media' }, file)).not.toBe(key);
  expect(cloudActivityKey(connection, { ...file, path: 'other/clip.mp4' })).not.toBe(key);
  expect(cloudActivityKey(connection, { ...file, modified: 200 })).not.toBe(key);
});

it('surfaces invalid or unavailable local storage instead of silently reporting success', () => {
  const key = cloudActivityKey(connection, file);
  localStorage.setItem(key, '{"downloadedAt":"wrong"}');
  expect(() => readCloudActivity(key)).toThrow('Invalid local cloud activity');
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('Full'); });
  expect(() => recordCloudActivity('new-key', 'downloadedAt')).toThrow('Full');
});
