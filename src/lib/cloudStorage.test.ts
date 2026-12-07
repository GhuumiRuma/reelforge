import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { microsoftStorageHeaders, signInMicrosoft, signOutMicrosoft } from './azureIdentity';
import {
  CLOUD_STORAGE_KEY,
  CloudStorageError,
  canListCloudFiles,
  cloudBlobName,
  connectMicrosoftStorage,
  disconnectCloudStorage,
  downloadAzureBlob,
  listAzureBlobs,
  parseAzureContainerUrl,
  parseBlobList,
  parseMicrosoftStorage,
  readCloudConnection,
  readMicrosoftStorageSettings,
  saveCloudConnection,
  signedBlobUrl,
  testCloudConnection,
  uploadAzureBlob,
  type AzureMicrosoftConnection,
  type DownloadProgress,
} from './cloudStorage';
import { nativeFetch } from './native';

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
      expect.any(URL), expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-access-token' }) }),
    );
    expect(vi.mocked(nativeFetch).mock.calls[0][1]?.method).toBeUndefined();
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
  it('verifies the container with a signed read that a container SAS allows', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    await testCloudConnection(parseAzureContainerUrl(SAS));

    const [input, init] = fetch.mock.calls[0];
    const url = new URL(String(input));
    expect(url.pathname).toBe('/backups/reelforge/.connection-check');
    expect(url.searchParams.get('restype')).toBeNull();
    expect(url.searchParams.get('sig')).toBe('fake-signature');
    expect(init?.method ?? 'GET').toBe('GET');
  });

  it('accepts a missing check blob as proof the SAS can read', async () => {
    const notFound = '<?xml version="1.0" encoding="utf-8"?><Error><Code>BlobNotFound</Code><Message>The specified blob does not exist.</Message></Error>';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(notFound, { status: 404 })));
    await expect(testCloudConnection(parseAzureContainerUrl(SAS))).resolves.toBeUndefined();
  });

  it.each([
    ['body', () => new Response('<?xml version="1.0" encoding="utf-8"?><Error><Code>ContainerNotFound</Code></Error>', { status: 404 })],
    ['header', () => new Response(null, { status: 404, headers: { 'x-ms-error-code': 'ContainerNotFound' } })],
  ])('reports a missing container from the error %s', async (_, response) => {
    vi.stubGlobal('fetch', vi.fn(async () => response()));
    await expect(testCloudConnection(parseAzureContainerUrl(SAS))).rejects.toThrow(/could not find this container/i);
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

const LIST_SAS = SAS.replace('sp=rcw', 'sp=racwl');

/** What a signed-in connection really looks like: a plain container URL with no SAS. */
const signedIn = (): AzureMicrosoftConnection => ({
  provider: 'azure-blob',
  auth: 'microsoft',
  containerUrl: MICROSOFT.containerUrl,
  account: 'reelforge',
  container: 'backups',
  connectedAt: 0,
  tenantId: MICROSOFT.tenantId,
  clientId: MICROSOFT.clientId,
  remembered: false,
});

const listXml = (blobs: string, marker = '') =>
  `<?xml version="1.0" encoding="utf-8"?><EnumerationResults ServiceEndpoint="https://reelforge.blob.core.windows.net/" ContainerName="backups"><Blobs>${blobs}</Blobs>${marker ? `<NextMarker>${marker}</NextMarker>` : '<NextMarker />'}</EnumerationResults>`;

const blobXml = (name: string, size: number, type = 'video/mp4', modified = 'Mon, 03 Aug 2026 14:09:08 GMT') =>
  `<Blob><Name>${name}</Name><Properties><Last-Modified>${modified}</Last-Modified><Content-Length>${size}</Content-Length><Content-Type>${type}</Content-Type><Content-Encoding /></Properties></Blob>`;

describe('Azure file listing', () => {
  it('lists files only when the connection can list', () => {
    expect(canListCloudFiles(parseAzureContainerUrl(SAS))).toBe(false);
    expect(canListCloudFiles(parseAzureContainerUrl(LIST_SAS))).toBe(true);
    expect(canListCloudFiles(signedIn())).toBe(true);
  });

  it('explains the missing List permission without sending a request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(listAzureBlobs(parseAzureContainerUrl(SAS))).rejects.toMatchObject({
      name: 'CloudStorageError',
      code: 'no-list-permission',
      message: expect.stringMatching(/List permission/i),
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks Azure for one folder with the signed request and reads folders and files', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(listXml(
      `<BlobPrefix><Name>reelforge/exports/</Name></BlobPrefix>${blobXml('reelforge/final.mp4', 2048)}`,
      'next-page',
    ), { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    const listing = await listAzureBlobs(parseAzureContainerUrl(LIST_SAS), { prefix: 'reelforge/', marker: 'abc' });

    const [input, init] = fetch.mock.calls[0];
    const url = new URL(String(input));
    expect(url.searchParams.get('restype')).toBe('container');
    expect(url.searchParams.get('comp')).toBe('list');
    expect(url.searchParams.get('prefix')).toBe('reelforge/');
    expect(url.searchParams.get('delimiter')).toBe('/');
    expect(url.searchParams.get('marker')).toBe('abc');
    expect(url.searchParams.get('maxresults')).toBe('200');
    expect(url.searchParams.get('sig')).toBe('fake-signature');
    expect(init?.headers).toMatchObject({ 'x-ms-version': expect.any(String) });
    expect(listing).toEqual({
      prefix: 'reelforge/',
      folders: [{ kind: 'folder', name: 'exports', path: 'reelforge/exports/' }],
      files: [{ kind: 'file', name: 'final.mp4', path: 'reelforge/final.mp4', size: 2048, modified: Date.UTC(2026, 7, 3, 14, 9, 8), contentType: 'video/mp4' }],
      nextMarker: 'next-page',
    });
  });

  it('lists every file below a folder without grouping when the delimiter is dropped', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL) => new Response(listXml(blobXml('a/b/c.mp4', 1)), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await listAzureBlobs(parseAzureContainerUrl(LIST_SAS), { delimiter: null, pageSize: 50 });
    const url = new URL(String(fetch.mock.calls[0][0]));
    expect(url.searchParams.has('delimiter')).toBe(false);
    expect(url.searchParams.has('prefix')).toBe(false);
    expect(url.searchParams.get('maxresults')).toBe('50');
  });

  it('sends the signed-in user\u2019s token instead of a SAS', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const connection = await connectMicrosoftStorage(MICROSOFT, false);
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(listXml(''), { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    await listAzureBlobs(connection);

    expect(String(fetch.mock.calls[0][0])).not.toContain('sig=');
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer test-access-token' });
  });

  it.each([
    [403, 'sas', 'denied', /Read and List/],
    [403, 'microsoft', 'denied', /Storage Blob Data Reader/],
    [404, 'sas', 'not-found', /could not find/],
    [503, 'sas', 'unavailable', /busy or temporarily unavailable/],
  ] as const)('maps HTTP %i for a %s connection to a specific error', async (status, auth, code, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })));
    const connection = auth === 'sas' ? parseAzureContainerUrl(LIST_SAS) : signedIn();
    await expect(listAzureBlobs(connection)).rejects.toMatchObject({ code, message: expect.stringMatching(message) });
  });

  it('names the origin to allow when the browser blocks the request', async () => {
    vi.stubGlobal('window', { ...window, location: { origin: 'https://app.example' } });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(listAzureBlobs(parseAzureContainerUrl(LIST_SAS))).rejects.toMatchObject({
      code: 'cors',
      message: expect.stringContaining('https://app.example'),
    });
  });

  it('stops before the request when already cancelled', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    controller.abort();
    await expect(listAzureBlobs(parseAzureContainerUrl(LIST_SAS), { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Azure list parsing', () => {
  it('decodes names, escapes and percent-encoded names', () => {
    const { files, folders } = parseBlobList(listXml(
      `<BlobPrefix><Name>caf&#233;/</Name></BlobPrefix>`
      + `<Blob><Name>Tom &amp; Jerry &lt;1&gt;.mp4</Name><Properties><Content-Length>5</Content-Length></Properties></Blob>`
      + `<Blob><Name Encoded="true">odd%01name%20here.mp4</Name><Properties><Content-Length>6</Content-Length></Properties></Blob>`
      + `<Blob><Name>&amp;lt;.txt</Name></Blob>`,
    ));
    expect(folders).toEqual([{ kind: 'folder', name: 'caf\u00e9', path: 'caf\u00e9/' }]);
    expect(files.map((file) => file.name)).toEqual(['Tom & Jerry <1>.mp4', 'odd\u0001name here.mp4', '&lt;.txt']);
    expect(files[2]).toMatchObject({ size: 0, modified: null, contentType: '' });
  });

  it('skips the folder marker blobs that other tools create', () => {
    const { files } = parseBlobList(listXml(
      `${blobXml('reelforge/exports/', 0)}${blobXml('reelforge/exports', 0, 'application/octet-stream')}${blobXml('reelforge/exports/a.mp4', 9)}`,
    ), 'reelforge/exports');
    expect(files.map((file) => file.path)).toEqual(['reelforge/exports/a.mp4']);
  });

  it('treats an empty or missing NextMarker as the last page', () => {
    expect(parseBlobList(listXml(blobXml('a.mp4', 1))).nextMarker).toBeNull();
    expect(parseBlobList('<EnumerationResults><Blobs /></EnumerationResults>')).toEqual({ folders: [], files: [], nextMarker: null });
  });

  it('keeps the file name\u2019s last segment for a nested path', () => {
    const [file] = parseBlobList(listXml(blobXml('reelforge/exports/2026-08-03/clip.mp4', 3))).files;
    expect(file).toMatchObject({ name: 'clip.mp4', path: 'reelforge/exports/2026-08-03/clip.mp4' });
  });
});

describe('Azure downloads', () => {
  const stream = (chunks: Uint8Array<ArrayBuffer>[], headers: Record<string, string> = {}) => new Response(
    new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
    { status: 200, headers },
  );

  it('builds a signed link only for a SAS connection', async () => {
    const url = signedBlobUrl(parseAzureContainerUrl(LIST_SAS), 'reelforge/my clip #1.mp4');
    expect(url).toContain('/backups/reelforge/my%20clip%20%231.mp4?');
    expect(url).toContain('sig=fake-signature');
    expect(signedBlobUrl(signedIn(), 'a.mp4')).toBeNull();
  });

  it('streams a browser download with progress and keeps the content type', async () => {
    const chunks = [new Uint8Array(5 * 1024 * 1024).fill(1), new Uint8Array(5 * 1024 * 1024).fill(2), new Uint8Array(10).fill(3)];
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      stream(chunks, { 'content-type': 'video/mp4', 'content-length': String(total) }));
    vi.stubGlobal('fetch', fetch);
    const progress: DownloadProgress[] = [];

    const blob = await downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'reelforge/my clip.mp4', {
      onProgress: (update) => progress.push(update),
    });

    expect(String(fetch.mock.calls[0][0])).toContain('/backups/reelforge/my%20clip.mp4?');
    expect(blob.size).toBe(total);
    expect(blob.type).toBe('video/mp4');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([bytes[0], bytes[5 * 1024 * 1024], bytes[total - 1]]).toEqual([1, 2, 3]);
    expect(progress.map((update) => update.received)).toEqual([5 * 1024 * 1024, 10 * 1024 * 1024, total]);
    expect(progress.every((update) => update.total === total)).toBe(true);
  });

  it('falls back to the listed size and type when Azure omits them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => stream([new Uint8Array(4)])));
    const progress: DownloadProgress[] = [];
    const blob = await downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'a.mp4', {
      size: 4, contentType: 'video/mp4', onProgress: (update) => progress.push(update),
    });
    expect(blob.type).toBe('video/mp4');
    expect(progress).toEqual([{ received: 4, total: 4 }]);
  });

  it('does not ask Azure for an empty file', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const blob = await downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'empty.txt', { size: 0, contentType: 'text/plain' });
    expect(blob.size).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stops and keeps nothing when cancelled mid-download', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => stream([new Uint8Array(8), new Uint8Array(8), new Uint8Array(8)])));
    const controller = new AbortController();
    const seen: number[] = [];
    await expect(downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'a.mp4', {
      signal: controller.signal,
      onProgress: ({ received }) => {
        seen.push(received);
        controller.abort();
      },
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toEqual([8]);
  });

  it.each([
    [404, 'not-found', /no longer in the container/],
    [403, 'denied', /Read and List/],
  ] as const)('explains HTTP %i for a file', async (status, code, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })));
    await expect(downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'gone.mp4')).rejects.toMatchObject({ code, message: expect.stringMatching(message) });
  });

  describe('on Android', () => {
    afterEach(() => vi.mocked(nativeFetch).mockReset());

    const native = () => vi.stubGlobal('window', { ...window, Capacitor: { isNativePlatform: () => true } });

    it('asks for 4 MiB ranges and joins them in order', async () => {
      native();
      const source = new Uint8Array(4 * 1024 * 1024 + 100).map((_, i) => i % 251);
      const ranges: string[] = [];
      vi.mocked(nativeFetch).mockImplementation(async (_input, init) => {
        const [, from, to] = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('range') ?? '')!;
        ranges.push(`${from}-${to}`);
        const end = Math.min(Number(to), source.length - 1);
        return new Response(source.slice(Number(from), end + 1), {
          status: 206,
          headers: { 'content-range': `bytes ${from}-${end}/${source.length}` },
        });
      });
      const progress: DownloadProgress[] = [];

      const blob = await downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'reelforge/clip.mp4', {
        size: source.length, contentType: 'video/mp4', onProgress: (update) => progress.push(update),
      });

      expect(ranges).toEqual([`0-${4 * 1024 * 1024 - 1}`, `${4 * 1024 * 1024}-${source.length - 1}`]);
      expect(blob.type).toBe('video/mp4');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      expect(bytes.length).toBe(source.length);
      expect(bytes.every((value, index) => value === source[index])).toBe(true);
      expect(progress.at(-1)).toEqual({ received: source.length, total: source.length });
    });

    it('learns the size from Content-Range when the listing has none', async () => {
      native();
      const source = new Uint8Array(6 * 1024 * 1024).fill(7);
      const ranges: string[] = [];
      vi.mocked(nativeFetch).mockImplementation(async (_input, init) => {
        const [, from, to] = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('range') ?? '')!;
        ranges.push(`${from}-${to}`);
        const end = Math.min(Number(to), source.length - 1);
        return new Response(source.slice(Number(from), end + 1), {
          status: 206,
          headers: { 'content-range': `bytes ${from}-${end}/${source.length}` },
        });
      });
      const blob = await downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'a.mp4');
      expect(blob.size).toBe(source.length);
      expect(ranges).toHaveLength(2);
    });

    it('takes the whole body when the server ignores the range', async () => {
      native();
      vi.mocked(nativeFetch).mockImplementation(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
      const blob = await downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'a.bin', { contentType: 'application/octet-stream' });
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
      expect(vi.mocked(nativeFetch)).toHaveBeenCalledTimes(1);
    });

    it('ends cleanly when the range starts past the end', async () => {
      native();
      vi.mocked(nativeFetch).mockImplementation(async () => new Response(null, { status: 416 }));
      expect((await downloadAzureBlob(parseAzureContainerUrl(LIST_SAS), 'a.bin')).size).toBe(0);
    });

    it('sends the signed-in user\u2019s token with every range', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
      const connection = await connectMicrosoftStorage(MICROSOFT, false);
      native();
      vi.mocked(nativeFetch).mockImplementation(async () => new Response(new Uint8Array(2), { status: 206, headers: { 'content-range': 'bytes 0-1/2' } }));
      await downloadAzureBlob(connection, 'a.bin', { size: 2 });
      expect(vi.mocked(nativeFetch).mock.calls[0][1]?.headers).toMatchObject({
        Authorization: 'Bearer test-access-token',
        Range: 'bytes=0-1',
      });
    });
  });
});
