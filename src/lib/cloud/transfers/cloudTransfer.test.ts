import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudStorageError, downloadAzureBlob, type AzureMicrosoftConnection, type CloudFile } from '../storage/cloudStorage';
import { downloadSummary, downloadToDevice, fetchAsFiles, overallFraction, type TransferProgress } from './cloudTransfer';
import { nativeSave, nativeSavedFileExists } from '../../platform/native';
import { downloadBlob, isNativeApp } from '../../shared/util';

vi.mock('../storage/cloudStorage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage/cloudStorage')>()),
  downloadAzureBlob: vi.fn(),
}));
vi.mock('../../platform/native', () => ({ nativeSave: vi.fn(), nativeSavedFileExists: vi.fn() }));
vi.mock('../../shared/util', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/util')>()),
  downloadBlob: vi.fn(),
  isNativeApp: vi.fn(),
}));

const connection: AzureMicrosoftConnection = {
  provider: 'azure-blob',
  auth: 'microsoft',
  containerUrl: 'https://acct.blob.core.windows.net/media',
  account: 'acct',
  container: 'media',
  connectedAt: 1,
  tenantId: 'tenant',
  clientId: 'client',
  remembered: false,
};

const file = (name: string, size = 10, extra: Partial<CloudFile> = {}): CloudFile => ({
  kind: 'file',
  name,
  path: `folder/${name}`,
  size,
  modified: 1_700_000_000_000,
  contentType: 'application/octet-stream',
  ...extra,
});

const gone = () => new CloudStorageError('That file is not in the container.', { code: 'not-found' });

const download = vi.mocked(downloadAzureBlob);
const save = vi.mocked(nativeSave);
const exists = vi.mocked(nativeSavedFileExists);

beforeEach(() => {
  vi.clearAllMocks();
  download.mockReset();
  download.mockImplementation(async (_c, name, opts) => new Blob([name], { type: opts?.contentType }));
  exists.mockReset();
  exists.mockResolvedValue(false);
  vi.mocked(isNativeApp).mockReturnValue(false);
});

describe('how far a transfer has come', () => {
  const at = (over: Partial<TransferProgress>): TransferProgress => ({
    index: 0, count: 1, name: 'a', size: 100, received: 0, total: 100, doneBytes: 0, allBytes: 100, finished: 0, ...over,
  });

  it('counts finished bytes plus the part of the current file that has arrived', () => {
    expect(overallFraction(at({ allBytes: 100, doneBytes: 40, size: 40, received: 20 }))).toBeCloseTo(0.6);
  });

  it('never counts more of a file than its listed size, nor more than the whole', () => {
    expect(overallFraction(at({ allBytes: 100, doneBytes: 40, size: 40, received: 500 }))).toBeCloseTo(0.8);
    expect(overallFraction(at({ allBytes: 100, doneBytes: 100, size: 10, received: 10 }))).toBe(1);
  });

  it('goes by files and the reported total when the listing gave no sizes', () => {
    expect(overallFraction(at({ allBytes: 0, size: 0, count: 4, index: 1, received: 50, total: 100 }))).toBeCloseTo(0.375);
    expect(overallFraction(at({ allBytes: 0, size: 0, count: 4, index: 0, received: 5, total: 0 }))).toBe(0);
  });
});

describe('summarising a download', () => {
  it('says where Android saved the files and where a browser did not say', () => {
    expect(downloadSummary({ saved: 3, missing: [], folder: 'Documents/ReelForge/Cloud' })).toBe('Saved 3 files to Documents/ReelForge/Cloud');
    expect(downloadSummary({ saved: 1, missing: [], folder: null })).toBe('Downloaded 1 file');
  });

  it('mentions files that had left the container, even when nothing else was saved', () => {
    expect(downloadSummary({ saved: 2, missing: [file('a.mp4')], folder: null })).toBe(
      'Downloaded 2 files. 1 file no longer in the container, so refresh the list',
    );
    expect(downloadSummary({ saved: 0, missing: [file('a.mp4'), file('b.mp4')], folder: null })).toBe(
      '2 files no longer in the container, so refresh the list',
    );
    expect(downloadSummary({ saved: 0, missing: [], folder: null })).toBe('Nothing was downloaded');
  });
});

describe('downloading to the device', () => {
  it('hands each file to the browser under a readable name, never two the same', async () => {
    const files = [file('20260803140908-k3j9x2-clip.mp4'), file('clip.mp4', 10, { path: 'other/clip.mp4' })];
    const result = await downloadToDevice(connection, files);
    expect(vi.mocked(downloadBlob).mock.calls.map(([, name]) => name)).toEqual(['clip.mp4', 'clip (2).mp4']);
    expect(download.mock.calls.map(([, path]) => path)).toEqual(['folder/20260803140908-k3j9x2-clip.mp4', 'other/clip.mp4']);
    expect(result).toEqual({ saved: 2, missing: [], folder: null });
  });

  it('saves into Documents/ReelForge/Cloud on Android without replacing an earlier download', async () => {
    vi.mocked(isNativeApp).mockReturnValue(true);
    exists.mockImplementation(async (name) => name === 'Cloud/clip.mp4' || name === 'Cloud/clip (2).mp4');
    const controller = new AbortController();
    const result = await downloadToDevice(connection, [file('clip.mp4'), file('song.mp3')], { signal: controller.signal });
    expect(save.mock.calls.map(([, name]) => name)).toEqual(['Cloud/clip (3).mp4', 'Cloud/song.mp3']);
    expect(save.mock.calls[0][2]).toEqual({ signal: controller.signal });
    expect(vi.mocked(downloadBlob)).not.toHaveBeenCalled();
    expect(result).toEqual({ saved: 2, missing: [], folder: 'Documents/ReelForge/Cloud' });
  });

  it('skips a file that has left the container and still saves the rest', async () => {
    const files = [file('a.mp4'), file('b.mp4'), file('c.mp4')];
    download.mockImplementation(async (_c, name) => {
      if (name.endsWith('b.mp4')) throw gone();
      return new Blob([name]);
    });
    const result = await downloadToDevice(connection, files);
    expect(vi.mocked(downloadBlob).mock.calls.map(([, name]) => name)).toEqual(['a.mp4', 'c.mp4']);
    expect(result.saved).toBe(2);
    expect(result.missing).toEqual([files[1]]);
  });

  it('stops on any other failure and leaves the later files alone', async () => {
    download.mockImplementation(async (_c, name) => {
      if (name.endsWith('a.mp4')) throw new CloudStorageError('No access.', { code: 'denied' });
      return new Blob([name]);
    });
    await expect(downloadToDevice(connection, [file('a.mp4'), file('b.mp4')])).rejects.toMatchObject({ code: 'denied' });
    expect(download).toHaveBeenCalledTimes(1);
    expect(vi.mocked(downloadBlob)).not.toHaveBeenCalled();
  });

  it('stops between files when cancelled', async () => {
    const controller = new AbortController();
    vi.mocked(downloadBlob).mockImplementation(() => controller.abort());
    await expect(downloadToDevice(connection, [file('a.mp4'), file('b.mp4')], { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('reports only completed saves, even when a later file fails', async () => {
    const files = [file('a.mp4'), file('gone.mp4'), file('failed.mp4')];
    const onSaved = vi.fn();
    download.mockImplementation(async (_connection, path) => {
      if (path.endsWith('gone.mp4')) throw gone();
      if (path.endsWith('failed.mp4')) throw new Error('Offline');
      return new Blob(['video']);
    });
    await expect(downloadToDevice(connection, files, { onSaved })).rejects.toThrow('Offline');
    expect(onSaved.mock.calls).toEqual([[files[0]]]);
  });

  it('does not report a download when saving to the device fails', async () => {
    vi.mocked(isNativeApp).mockReturnValue(true);
    save.mockRejectedValueOnce(new Error('Device full'));
    const onSaved = vi.fn();
    await expect(downloadToDevice(connection, [file('a.mp4')], { onSaved })).rejects.toThrow('Device full');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('reports progress at the start and end of each file, not for every chunk', async () => {
    const seen: TransferProgress[] = [];
    download.mockImplementation(async (_c, name, opts) => {
      for (let received = 1; received <= 50; received++) opts?.onProgress?.({ received, total: 50 });
      return new Blob([name]);
    });
    await downloadToDevice(connection, [file('a.mp4', 50), file('b.mp4', 30)], { onProgress: (p) => seen.push(p) });
    expect(seen.length).toBeLessThan(10);
    expect(seen[0]).toMatchObject({ index: 0, count: 2, name: 'a.mp4', received: 0, doneBytes: 0, allBytes: 80, finished: 0 });
    expect(seen.at(-1)).toMatchObject({ index: 1, received: 30, doneBytes: 50, allBytes: 80, finished: 2 });
    expect(overallFraction(seen.at(-1)!)).toBe(1);
  });
});

describe('fetching files for a project', () => {
  it('labels each file with a content type the editor recognises, even from an unlabelled container', async () => {
    const { files, missing } = await fetchAsFiles(connection, [file('clip.mp4'), file('pic.JPG'), file('note.txt')]);
    expect(missing).toEqual([]);
    expect(files.map((f) => [f.name, f.type])).toEqual([
      ['clip.mp4', 'video/mp4'],
      ['pic.JPG', 'image/jpeg'],
      ['note.txt', 'application/octet-stream'],
    ]);
    expect(files[0].lastModified).toBe(1_700_000_000_000);
  });

  it('keeps a content type the container already gave', async () => {
    const { files } = await fetchAsFiles(connection, [file('clip.bin', 10, { contentType: 'video/webm' })]);
    expect(files[0].type).toBe('video/webm');
  });

  it('names files readably and returns the ones that were missing', async () => {
    const files = [file('20260803140908-k3j9x2-take.mp4'), file('gone.mp4'), file('take.mp4', 10, { path: 'x/take.mp4' })];
    download.mockImplementation(async (_c, name) => {
      if (name.endsWith('gone.mp4')) throw gone();
      return new Blob([name]);
    });
    const result = await fetchAsFiles(connection, files);
    expect(result.files.map((f) => f.name)).toEqual(['take.mp4', 'take (2).mp4']);
    expect(result.missing).toEqual([files[1]]);
  });
});
