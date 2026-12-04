import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { microsoftStorageHeaders, signInMicrosoft, signOutMicrosoft } from './azureIdentity';
import {
  CLOUD_STORAGE_KEY,
  CloudStorageError,
  cloudBlobName,
  connectMicrosoftStorage,
  disconnectCloudStorage,
  parseAzureContainerUrl,
  parseMicrosoftStorage,
  readCloudConnection,
  readMicrosoftStorageSettings,
  saveCloudConnection,
  testCloudConnection,
  uploadAzureBlob,
} from './cloudStorage';

vi.mock('./azureIdentity', () => ({
  signInMicrosoft: vi.fn(async () => {}),
  signOutMicrosoft: vi.fn(async () => {}),
  microsoftStorageHeaders: vi.fn(async () => ({ Authorization: 'Bearer test-access-token' })),
}));
vi.mock('./native', () => ({
  nativeFetch: vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 200 })),
  nativePut: vi.fn(async (_input: RequestInfo | URL, _body: Blob, _init?: RequestInit) => new Response(null, { status: 201 })),
}));

const FUTURE = '2099-01-02T03%3A04%3A05Z';
const SAS = `https://reelforge.blob.core.windows.net/backups?sv=2023-11-03&spr=https&st=2026-01-01T00%3A00%3A00Z&se=${FUTURE}&sr=c&sp=rcw&sig=fake-signature`;

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

beforeEach(() => {
  const sessionStorage = new MemoryStorage();
  const localStorage = new MemoryStorage();
  vi.stubGlobal('window', { sessionStorage, localStorage });
  vi.stubGlobal('sessionStorage', sessionStorage);
  vi.stubGlobal('localStorage', localStorage);
});

afterEach(async () => {
  await disconnectCloudStorage();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const MICROSOFT = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  clientId: '22222222-2222-4222-8222-222222222222',
  containerUrl: 'https://reelforge.blob.core.windows.net/backups',
};

describe('Microsoft storage connections', () => {
  it.each([
    [{ ...MICROSOFT, containerUrl: SAS }, /without a SAS/i],
    [{ ...MICROSOFT, clientId: 'not-an-application-id' }, /application \(client\) ID/i],
    [{ ...MICROSOFT, containerUrl: 'https://example.com/backups' }, /supported Azure/i],
    [{ ...MICROSOFT, containerUrl: MICROSOFT.containerUrl.replace('windows.net', 'usgovcloudapi.net') }, /public-cloud/i],
  ])('rejects invalid sign-in settings', (settings, message) => {
    expect(() => parseMicrosoftStorage(settings)).toThrow(message);
  });

  it('remembers only setup details and keeps the active connection in memory', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const connection = await connectMicrosoftStorage(MICROSOFT, true);

    expect(signInMicrosoft).toHaveBeenCalledWith(expect.objectContaining(MICROSOFT), undefined);
    expect(readCloudConnection()).toBe(connection);
    expect(readMicrosoftStorageSettings()).toEqual(MICROSOFT);
    expect(localStorage.getItem(CLOUD_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem('rf-microsoft-storage-settings')!)).toEqual(MICROSOFT);

    await disconnectCloudStorage();
    expect(signOutMicrosoft).toHaveBeenCalled();
    expect(readCloudConnection()).toBeNull();
    expect(readMicrosoftStorageSettings()).toEqual(MICROSOFT);
  });

  it('gets fresh authorization for verification, each block and the commit', async () => {
    for (let index = 0; index < 4; index++) {
      vi.mocked(microsoftStorageHeaders).mockResolvedValueOnce({ Authorization: `Bearer token-${index}` });
    }
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const connection = await connectMicrosoftStorage(MICROSOFT, false);
    await uploadAzureBlob(connection, new Blob([new Uint8Array(4 * 1024 * 1024)]), 'clip.mp4');

    expect(microsoftStorageHeaders).toHaveBeenCalledTimes(4);
    expect(fetch).toHaveBeenCalledTimes(4);
    for (const [index, [url, init]] of fetch.mock.calls.entries()) {
      expect(init?.headers).toMatchObject({ Authorization: `Bearer token-${index}` });
      expect(String(url)).not.toContain('sig=');
      expect(String(url)).not.toContain('test-access-token');
    }
    expect(readMicrosoftStorageSettings()).toBeNull();
  });

  it('authorizes native Android verification, binary blocks and the final commit', async () => {
    vi.stubGlobal('window', { ...window, Capacitor: { isNativePlatform: () => true } });
    const { nativeFetch, nativePut } = await import('./native');
    const connection = await connectMicrosoftStorage(MICROSOFT, false);
    const blob = new Blob(['video bytes'], { type: 'video/mp4' });
    await uploadAzureBlob(connection, blob, 'clip.mp4');

    expect(nativeFetch).toHaveBeenCalledWith(
      expect.any(URL), expect.objectContaining({ method: 'HEAD', headers: expect.objectContaining({ Authorization: 'Bearer test-access-token' }) }),
    );
    expect(nativePut).toHaveBeenCalledWith(
      expect.any(URL), expect.any(Blob), expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-access-token' }) }),
    );
    expect(nativeFetch).toHaveBeenLastCalledWith(
      expect.any(URL), expect.objectContaining({ method: 'PUT', headers: expect.objectContaining({ Authorization: 'Bearer test-access-token' }) }),
    );
  });

  it('clears native tokens and does not connect when storage denies the signed-in user', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
    await expect(connectMicrosoftStorage(MICROSOFT, true)).rejects.toThrow(/signed-in user or group has Storage Blob Data Contributor/i);
    expect(signOutMicrosoft).toHaveBeenCalled();
    expect(readCloudConnection()).toBeNull();
    expect(readMicrosoftStorageSettings()).toBeNull();
  });

  it('does not send an anonymous upload if refreshing a token fails', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    vi.mocked(microsoftStorageHeaders).mockRejectedValueOnce(new Error('Sign in again'));

    await expect(uploadAzureBlob(parseMicrosoftStorage(MICROSOFT), new Blob(['clip']), 'clip.mp4')).rejects.toThrow('Sign in again');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('clears tokens if cancelled after the browser returns', async () => {
    const controller = new AbortController();
    vi.mocked(signInMicrosoft).mockImplementationOnce(async () => { controller.abort(); });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(connectMicrosoftStorage(MICROSOFT, false, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(signOutMicrosoft).toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(readCloudConnection()).toBeNull();
  });
});

describe('Azure container connections', () => {
  it('extracts an account and container from a limited container SAS', () => {
    const connection = parseAzureContainerUrl(SAS);

    expect(connection).toMatchObject({
      provider: 'azure-blob',
      account: 'reelforge',
      container: 'backups',
      remembered: false,
    });
    expect(connection.expiresAt).toBe(Date.parse('2099-01-02T03:04:05Z'));
    expect(connection.containerUrl).toContain('sig=fake-signature');
  });

  it.each([
    ['public URL', 'https://reelforge.blob.core.windows.net/backups', /not signed/i],
    ['HTTP URL', SAS.replace('https:', 'http:'), /secure Azure HTTPS/i],
    ['account URL', SAS.replace('/backups?', '?'), /one container/i],
    ['blob URL', SAS.replace('/backups?', '/backups/file.mp4?'), /one container/i],
    ['wrong scope', SAS.replace('sr=c', 'sr=b'), /container SAS/i],
    ['missing permission', SAS.replace('sp=rcw', 'sp=rw'), /Read, Create and Write/i],
    ['expired SAS', SAS.replace(FUTURE, '2020-01-01T00%3A00%3A00Z'), /expired/i],
  ])('rejects a %s', (_, url, message) => {
    expect(() => parseAzureContainerUrl(url)).toThrow(message);
  });

  it('stores session connections separately from explicitly remembered connections', async () => {
    const sessionStorage = new MemoryStorage();
    const localStorage = new MemoryStorage();
    vi.stubGlobal('window', { sessionStorage, localStorage });
    vi.stubGlobal('sessionStorage', sessionStorage);
    vi.stubGlobal('localStorage', localStorage);
    const connection = parseAzureContainerUrl(SAS);

    saveCloudConnection(connection, false);
    expect(readCloudConnection()).toMatchObject({ remembered: false });
    expect(sessionStorage.getItem(CLOUD_STORAGE_KEY)).toContain('fake-signature');
    expect(localStorage.getItem(CLOUD_STORAGE_KEY)).toBeNull();

    saveCloudConnection(connection, true);
    expect(readCloudConnection()).toMatchObject({ remembered: true });
    expect(sessionStorage.getItem(CLOUD_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(CLOUD_STORAGE_KEY)).toContain('fake-signature');

    await disconnectCloudStorage();
    expect(readCloudConnection()).toBeNull();
  });

  it('discards an expired remembered connection', () => {
    const sessionStorage = new MemoryStorage();
    const localStorage = new MemoryStorage();
    vi.stubGlobal('window', { sessionStorage, localStorage });
    vi.stubGlobal('sessionStorage', sessionStorage);
    vi.stubGlobal('localStorage', localStorage);
    const expired = {
      version: 1,
      connection: parseAzureContainerUrl(SAS.replace(FUTURE, '2027-01-01T00%3A00%3A00Z')),
    };
    localStorage.setItem(CLOUD_STORAGE_KEY, JSON.stringify(expired));

    expect(readCloudConnection(Date.parse('2028-01-01T00:00:00Z'))).toBeNull();
    expect(localStorage.getItem(CLOUD_STORAGE_KEY)).toBeNull();
  });
});

describe('Azure requests', () => {
  it('verifies the container with the signed request', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    await testCloudConnection(parseAzureContainerUrl(SAS));

    const [input, init] = fetch.mock.calls[0];
    expect(String(input)).toContain('restype=container');
    expect(String(input)).toContain('sig=fake-signature');
    expect(init).toMatchObject({ method: 'HEAD' });
  });

  it('turns a rejected SAS into an actionable error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
    await expect(testCloudConnection(parseAzureContainerUrl(SAS))).rejects.toThrow(CloudStorageError);
    await expect(testCloudConnection(parseAzureContainerUrl(SAS))).rejects.toThrow(/Read, Create and Write/i);
  });

  it('uploads large files as ordered blocks and commits only the completed blob', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(null, { status: 201 });
    }));
    const connection = parseAzureContainerUrl(SAS);
    const blob = new Blob([new Uint8Array(4 * 1024 * 1024 + 1)], { type: 'video/mp4' });
    const progress: number[] = [];

    const result = await uploadAzureBlob(connection, blob, 'finished-video.mp4', {
      folder: 'exports',
      onProgress: ({ uploaded }) => progress.push(uploaded),
    });

    expect(result.blobName).toMatch(/^reelforge\/exports\/\d{4}-\d{2}-\d{2}\//);
    expect(calls).toHaveLength(3);
    expect(calls.filter(({ url }) => url.includes('comp=block&'))).toHaveLength(2);
    expect(calls[2].url).toContain('comp=blocklist');
    expect(calls[2].init.body).toContain('<Latest>');
    expect(progress.at(-1)).toBe(blob.size);
  });

  it('does not publish a blob when upload is cancelled between blocks', async () => {
    const calls: string[] = [];
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(null, { status: 201 });
    }));

    await expect(
      uploadAzureBlob(parseAzureContainerUrl(SAS), new Blob([new Uint8Array(5 * 1024 * 1024)]), 'clip.mp4', {
        signal: controller.signal,
        onProgress: () => controller.abort(),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(calls).toHaveLength(1);
    expect(calls.some((url) => url.includes('comp=blocklist'))).toBe(false);
  });

  it('creates safe, readable object names', () => {
    const name = cloudBlobName('clip/with?#chars.mp4', new Date('2026-08-03T14:09:08Z'), 'my/uploads');
    expect(name).toMatch(/^reelforge\/my_uploads\/2026-08-03\/20260803/);
    expect(name).toContain('clip_with__chars.mp4');
  });
});
