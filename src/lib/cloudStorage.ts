import { isNativeApp } from './util';
import {
  microsoftStorageHeaders,
  signInMicrosoft,
  signOutMicrosoft,
  type MicrosoftStorageSettings,
} from './azureIdentity';

export const CLOUD_STORAGE_KEY = 'rf-cloud-storage';

const AZURE_BLOB_SUFFIXES = [
  '.blob.core.windows.net',
  '.blob.core.usgovcloudapi.net',
  '.blob.core.chinacloudapi.cn',
  '.blob.core.cloudapi.de',
];
const BLOCK_BYTES = 3 * 1024 * 1024;
const MAX_BLOCKS = 50_000;

export interface AzureSasConnection {
  provider: 'azure-blob';
  auth?: 'sas';
  containerUrl: string;
  account: string;
  container: string;
  connectedAt: number;
  expiresAt: number;
  remembered: boolean;
}

export interface AzureMicrosoftConnection extends Omit<AzureSasConnection, 'auth' | 'expiresAt' | 'remembered'> {
  auth: 'microsoft';
  tenantId: string;
  clientId: string;
  remembered: false;
}

export type AzureBlobConnection = AzureSasConnection | AzureMicrosoftConnection;
let microsoftConnection: AzureMicrosoftConnection | null = null;
const MICROSOFT_SETTINGS_KEY = 'rf-microsoft-storage-settings';

interface StoredConnection {
  version: 1;
  connection: AzureSasConnection;
}

export interface UploadProgress {
  uploaded: number;
  total: number;
  block: number;
  blocks: number;
}

export interface CloudUpload {
  blobName: string;
  size: number;
}

interface UploadOptions {
  folder?: string;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgress) => void;
}

/** What went wrong, for screens that explain a specific fix instead of showing the raw message. */
export type CloudErrorCode = 'no-list-permission' | 'denied' | 'cors' | 'not-found' | 'unavailable';

export class CloudStorageError extends Error {
  readonly code?: CloudErrorCode;

  constructor(message: string, options?: ErrorOptions & { code?: CloudErrorCode }) {
    super(message, options);
    this.name = 'CloudStorageError';
    this.code = options?.code;
  }
}

/** Stops work at a cancellation boundary without relying on a concrete DOMException realm. */
function stopIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
}

/** Restricts all storage connections to HTTPS Azure Blob container endpoints. */
function containerEndpoint(raw: string): { url: URL; account: string; container: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new CloudStorageError('Paste a complete Azure Blob container URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new CloudStorageError('Use a secure Azure HTTPS container URL without embedded credentials.');
  }
  const host = url.hostname.toLowerCase();
  if (!AZURE_BLOB_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new CloudStorageError('This is not a supported Azure Blob Storage endpoint.');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 1) {
    throw new CloudStorageError('The URL must point to one container, not the whole account or a blob.');
  }
  const suffix = AZURE_BLOB_SUFFIXES.find((value) => host.endsWith(value))!;
  let container: string;
  try {
    container = decodeURIComponent(parts[0]);
  } catch {
    throw new CloudStorageError('The container name in this URL is not valid.');
  }
  return { url, account: host.slice(0, -suffix.length), container };
}

/** Validates a limited SAS credential without logging or including it in backups. */
export function parseAzureContainerUrl(raw: string, now = Date.now()): AzureSasConnection {
  const { url, account, container } = containerEndpoint(raw);
  if (!url.searchParams.get('sig')) {
    throw new CloudStorageError('This URL is not signed. Copy the complete container SAS URL from Azure.');
  }
  const permissions = url.searchParams.get('sp')?.toLowerCase() ?? '';
  if (![...('rcw')].every((permission) => permissions.includes(permission))) {
    throw new CloudStorageError('Generate the container SAS with Read, Create and Write permissions.');
  }
  const resource = url.searchParams.get('sr')?.toLowerCase();
  const resourceTypes = url.searchParams.get('srt')?.toLowerCase();
  if ((resource && resource !== 'c') || (resourceTypes && !resourceTypes.includes('c'))) {
    throw new CloudStorageError('Use a container SAS URL, not a blob- or service-scoped token.');
  }
  const expires = Date.parse(url.searchParams.get('se') ?? '');
  if (!Number.isFinite(expires)) {
    throw new CloudStorageError('The container SAS must include an expiry time.');
  }
  if (expires <= now) throw new CloudStorageError('This container SAS has expired. Generate a new one in Azure.');

  return {
    provider: 'azure-blob',
    containerUrl: url.toString(),
    account,
    container,
    connectedAt: now,
    expiresAt: expires,
    remembered: false,
  };
}

export function parseMicrosoftStorage(settings: MicrosoftStorageSettings): AzureMicrosoftConnection {
  const { url, account, container } = containerEndpoint(settings.containerUrl);
  if (url.search) throw new CloudStorageError('For Microsoft sign-in, use the container URL without a SAS or query string.');
  if (!url.hostname.endsWith('.blob.core.windows.net')) {
    throw new CloudStorageError('Microsoft sign-in currently supports Azure public-cloud storage only.');
  }
  const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const tenantId = settings.tenantId.trim();
  const clientId = settings.clientId.trim();
  if (!guid.test(tenantId) || !guid.test(clientId)) {
    throw new CloudStorageError('Enter the directory (tenant) ID and application (client) ID from Azure.');
  }
  return {
    provider: 'azure-blob', auth: 'microsoft', containerUrl: url.toString(),
    account, container, tenantId, clientId, connectedAt: Date.now(), remembered: false,
  };
}

/** Remembers only connection details, never Microsoft access or refresh tokens. */
export function readMicrosoftStorageSettings(): MicrosoftStorageSettings | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(MICROSOFT_SETTINGS_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as MicrosoftStorageSettings;
    const parsed = parseMicrosoftStorage(value);
    return { tenantId: parsed.tenantId, clientId: parsed.clientId, containerUrl: parsed.containerUrl };
  } catch {
    return null;
  }
}

export async function connectMicrosoftStorage(
  settings: MicrosoftStorageSettings, remember: boolean, signal?: AbortSignal,
): Promise<AzureMicrosoftConnection> {
  const connection = parseMicrosoftStorage(settings);
  await signInMicrosoft(connection, signal);
  try {
    stopIfCancelled(signal);
    await testCloudConnection(connection, signal);
    stopIfCancelled(signal);
    clearSavedConnection();
    try {
      if (remember) localStorage.setItem(MICROSOFT_SETTINGS_KEY, JSON.stringify({
        tenantId: connection.tenantId, clientId: connection.clientId, containerUrl: connection.containerUrl,
      }));
      else localStorage.removeItem(MICROSOFT_SETTINGS_KEY);
    } catch (error) {
      throw new CloudStorageError('The browser blocked saving connection details. Allow site storage and try again.', { cause: error });
    }
    microsoftConnection = connection;
    return connection;
  } catch (error) {
    await signOutMicrosoft();
    throw error;
  }
}

/** Reads a remembered or session connection, discarding invalid and expired credentials. */
export function readCloudConnection(now = Date.now()): AzureBlobConnection | null {
  if (microsoftConnection) return microsoftConnection;
  if (typeof window === 'undefined') return null;
  for (const [storageName, remembered] of [['sessionStorage', false], ['localStorage', true]] as const) {
    try {
      const storage = window[storageName];
      const raw = storage.getItem(CLOUD_STORAGE_KEY);
      if (!raw) continue;
      const stored = JSON.parse(raw) as StoredConnection;
      if (stored.version !== 1 || typeof stored.connection?.containerUrl !== 'string') throw new Error('invalid');
      const parsed = parseAzureContainerUrl(stored.connection.containerUrl, now);
      return { ...parsed, connectedAt: stored.connection.connectedAt || now, remembered };
    } catch {
      try {
        window[storageName].removeItem(CLOUD_STORAGE_KEY);
      } catch {
        // A blocked store cannot retain or remove a connection.
      }
    }
  }
  return null;
}

/** Persists a verified connection for this browser session or, by explicit choice, this device. */
export function saveCloudConnection(connection: AzureSasConnection, remember: boolean): AzureSasConnection {
  const parsed = { ...parseAzureContainerUrl(connection.containerUrl), connectedAt: connection.connectedAt, remembered: remember };
  try {
    localStorage.removeItem(CLOUD_STORAGE_KEY);
    sessionStorage.removeItem(CLOUD_STORAGE_KEY);
    const payload = JSON.stringify({ version: 1, connection: parsed } satisfies StoredConnection);
    (remember ? localStorage : sessionStorage).setItem(CLOUD_STORAGE_KEY, payload);
  } catch (e) {
    throw new CloudStorageError('The browser blocked storage, so the connection could not be saved.', { cause: e });
  }
  return parsed;
}

/** Removes the stored SAS URL from both storage lifetimes without touching Azure data. */
function clearSavedConnection(): void {
  let blocked = false;
  try {
    sessionStorage.removeItem(CLOUD_STORAGE_KEY);
  } catch {
    blocked = true;
  }
  try {
    localStorage.removeItem(CLOUD_STORAGE_KEY);
  } catch {
    blocked = true;
  }
  if (blocked) throw new CloudStorageError('The browser blocked removal of the connection. Clear site data to revoke it on this device.');
}

export async function disconnectCloudStorage(): Promise<void> {
  await signOutMicrosoft();
  microsoftConnection = null;
  clearSavedConnection();
}

function responseError(status: number, connection: AzureBlobConnection): CloudStorageError {
  if (status === 401 || status === 403) {
    if (connection.auth === 'microsoft') {
      return new CloudStorageError('Azure denied storage access. Confirm your signed-in user or group has Storage Blob Data Contributor on this container, then disconnect and sign in again. Access assigned only to the app service principal is not enough.');
    }
    return new CloudStorageError('Azure rejected the SAS. Check its expiry and grant Read, Create and Write permissions.');
  }
  if (status === 404) return new CloudStorageError('Azure could not find this container. Generate a SAS URL for an existing container.');
  if (status >= 500) return new CloudStorageError('Azure Storage is temporarily unavailable. Try the upload again.');
  return new CloudStorageError(`Azure Storage returned HTTP ${status}. Check the container permissions and CORS settings.`);
}

async function request(url: URL, init: RequestInit = {}): Promise<Response> {
  stopIfCancelled(init.signal ?? undefined);
  try {
    if (isNativeApp()) {
      const { nativeFetch } = await import('./native');
      return await nativeFetch(url, init);
    }
    return await fetch(url, init);
  } catch (e) {
    if ((e as { name?: string } | null)?.name === 'AbortError') throw e;
    if (!isNativeApp() && e instanceof TypeError) {
      throw new CloudStorageError(
        `The browser blocked the Azure request. Add ${window.location.origin} to this container's CORS origins with GET, PUT and OPTIONS allowed, and allow all headers.`,
        { cause: e, code: 'cors' },
      );
    }
    throw new CloudStorageError('Could not reach Azure Blob Storage. Check the connection and try again.', { cause: e });
  }
}

const CONNECTION_CHECK_BLOB = 'reelforge/.connection-check';

/**
 * Verifies that Azure accepts the current credentials and the container is reachable.
 * It reads a blob that normally doesn't exist: Get Container Properties only accepts an account SAS,
 * while Get Blob works with any container SAS that has Read and with a signed-in user. GET, not HEAD,
 * so the error code survives (Android's Capacitor HTTP gives a refused HEAD no status).
 */
export async function testCloudConnection(connection: AzureBlobConnection, signal?: AbortSignal): Promise<void> {
  const headers = await authorizationHeaders(connection);
  const response = await request(blobUrl(connection, CONNECTION_CHECK_BLOB), {
    headers: { ...headers, 'x-ms-version': '2023-11-03', 'x-ms-range': 'bytes=0-0' },
    signal,
  });
  if (response.ok) {
    await response.body?.cancel().catch(() => {});
    return;
  }
  if (response.status === 404) {
    const body = await response.text().catch(() => '');
    const code = response.headers.get('x-ms-error-code') || readTag(body, 'Code')?.text;
    // Any other 404 means Azure authorized the read and simply has no such blob.
    if (code !== 'ContainerNotFound') return;
  }
  throw responseError(response.status, connection);
}

async function authorizationHeaders(connection: AzureBlobConnection): Promise<Record<string, string>> {
  return connection.auth === 'microsoft' ? microsoftStorageHeaders() : {};
}

function cleanFileName(name: string): string {
  const clean = name.replace(/[\\/#?%:*|"<>\u0000-\u001f\u007f]/g, '_').trim().replace(/\s+/g, ' ');
  return Array.from(clean || 'file').slice(0, 180).join('');
}

/** Creates a collision-resistant, human-readable object name under the fixed ReelForge prefix. */
export function cloudBlobName(name: string, now = new Date(), folder = 'uploads'): string {
  const day = now.toISOString().slice(0, 10);
  const stamp = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const random = Math.random().toString(36).slice(2, 8);
  return `reelforge/${cleanFileName(folder)}/${day}/${stamp}-${random}-${cleanFileName(name)}`;
}

/** Builds an Azure blob URL while preserving the SAS query string. */
function blobUrl(connection: AzureBlobConnection, name: string): URL {
  const url = new URL(connection.containerUrl);
  const path = name.split('/').map(encodeURIComponent).join('/');
  url.pathname = `${url.pathname.replace(/\/$/, '')}/${path}`;
  return url;
}

function blockId(index: number): string {
  return btoa(String(index).padStart(8, '0'));
}

async function putBlock(connection: AzureBlobConnection, url: URL, chunk: Blob, signal?: AbortSignal): Promise<void> {
  stopIfCancelled(signal);
  const headers = {
    ...await authorizationHeaders(connection),
    'Content-Type': chunk.type || 'application/octet-stream', 'x-ms-version': '2023-11-03',
  };
  let response: Response;
  try {
    if (isNativeApp()) {
      const { nativePut } = await import('./native');
      response = await nativePut(url, chunk, { headers, signal });
    } else {
      response = await request(url, { method: 'PUT', headers, body: chunk, signal });
    }
  } catch (e) {
    if ((e as { name?: string } | null)?.name === 'AbortError' || e instanceof CloudStorageError) throw e;
    throw new CloudStorageError('Could not send this file to Azure Blob Storage. Check the connection and try again.', { cause: e });
  }
  stopIfCancelled(signal);
  if (!response.ok) throw responseError(response.status, connection);
}

/**
 * Uploads one file as an Azure Block Blob. Three-MiB blocks keep Android bridge
 * payloads bounded and expose useful progress; cancellation leaves only
 * uncommitted blocks, so no partial visible file is published.
 */
export async function uploadAzureBlob(
  connection: AzureBlobConnection,
  blob: Blob,
  fileName: string,
  options: UploadOptions = {},
): Promise<CloudUpload> {
  const name = cloudBlobName(fileName, new Date(), options.folder);
  const blocks = Math.max(1, Math.ceil(blob.size / BLOCK_BYTES));
  if (blocks > MAX_BLOCKS) throw new CloudStorageError('This file is too large to upload as one Azure blob.');
  const target = blobUrl(connection, name);
  const ids: string[] = [];
  let uploaded = 0;

  for (let index = 0; index < blocks; index++) {
    stopIfCancelled(options.signal);
    const chunk = blob.slice(index * BLOCK_BYTES, Math.min(blob.size, (index + 1) * BLOCK_BYTES));
    const id = blockId(index);
    ids.push(id);
    const blockUrl = new URL(target);
    blockUrl.searchParams.set('comp', 'block');
    blockUrl.searchParams.set('blockid', id);
    await putBlock(connection, blockUrl, chunk, options.signal);
    uploaded += chunk.size;
    options.onProgress?.({ uploaded, total: blob.size, block: index + 1, blocks });
  }

  stopIfCancelled(options.signal);
  const body = `<?xml version="1.0" encoding="utf-8"?><BlockList>${ids.map((id) => `<Latest>${id}</Latest>`).join('')}</BlockList>`;
  const commitUrl = new URL(target);
  commitUrl.searchParams.set('comp', 'blocklist');
  const response = await request(commitUrl, {
    method: 'PUT',
    headers: {
      ...await authorizationHeaders(connection),
      'Content-Type': 'application/xml',
      'x-ms-blob-content-type': blob.type || 'application/octet-stream',
      'x-ms-version': '2023-11-03',
    },
    body,
    signal: options.signal,
  });
  if (!response.ok) throw responseError(response.status, connection);
  return { blobName: name, size: blob.size };
}

// ---------------------------------------------------------------------------
// Browsing and downloading

const API_VERSION = '2023-11-03';
const LIST_PAGE = 200;
const DOWNLOAD_CHUNK = 4 * 1024 * 1024;
/** Streamed bytes are folded into a Blob this often, so a big file isn't held in the JavaScript heap. */
const FLUSH_BYTES = 8 * 1024 * 1024;

/** A folder in the container. Azure has no real folders: these are shared name prefixes ending in "/". */
export interface CloudFolder {
  kind: 'folder';
  /** last segment, e.g. "exports" */
  name: string;
  /** full prefix, e.g. "reelforge/exports/" */
  path: string;
}

export interface CloudFile {
  kind: 'file';
  /** last segment of the blob name */
  name: string;
  /** full blob name, e.g. "reelforge/exports/2026-08-03/clip.mp4" */
  path: string;
  size: number;
  /** milliseconds since the epoch, or null when Azure sent no date */
  modified: number | null;
  contentType: string;
}

export type CloudEntry = CloudFolder | CloudFile;

export interface CloudListing {
  /** the folder that was listed; "" is the container root */
  prefix: string;
  folders: CloudFolder[];
  files: CloudFile[];
  /** pass back as `marker` for the next page; null on the last page */
  nextMarker: string | null;
}

export interface ListOptions {
  /** folder to list, ending in "/"; "" or undefined is the container root */
  prefix?: string;
  /** "/" (the default) groups names into folders; null lists every blob below the prefix */
  delimiter?: '/' | null;
  marker?: string;
  pageSize?: number;
  signal?: AbortSignal;
}

export interface DownloadProgress {
  received: number;
  /** 0 when Azure didn't say how large the file is */
  total: number;
}

export interface DownloadOptions {
  /** size from the listing; gives progress and tells Android how many ranges to ask for */
  size?: number;
  contentType?: string;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
}

/** Listing needs Azure's List permission. A SAS says so in `sp`; a signed-in user's role is checked by Azure. */
export function canListCloudFiles(connection: AzureBlobConnection): boolean {
  if (connection.auth === 'microsoft') return true;
  return (new URL(connection.containerUrl).searchParams.get('sp')?.toLowerCase() ?? '').includes('l');
}

/** A direct, signed link for previews. Microsoft sign-in has no link form (it needs a header), so it gives null. */
export function signedBlobUrl(connection: AzureBlobConnection, name: string): string | null {
  return connection.auth === 'microsoft' ? null : blobUrl(connection, name).toString();
}

function transferError(status: number, connection: AzureBlobConnection, action: 'list' | 'download'): CloudStorageError {
  if (status === 401 || status === 403) {
    const listing = action === 'list';
    return connection.auth === 'microsoft'
      ? new CloudStorageError(
          `Azure would not let your signed-in user ${listing ? 'list this container' : 'read this file'}. Give your user or group Storage Blob Data Reader (or Contributor) on the container, then sign in again.`,
          { code: 'denied' },
        )
      : new CloudStorageError(
          `Azure rejected the SAS. It may have expired, or it may not allow ${listing ? 'listing' : 'reading'}. Generate a new container SAS with Read and List permissions.`,
          { code: 'denied' },
        );
  }
  if (status === 404) {
    return new CloudStorageError(
      action === 'list' ? 'Azure could not find this container or folder.' : 'This file is no longer in the container. Refresh the list.',
      { code: 'not-found' },
    );
  }
  if (status === 429 || status >= 500) {
    return new CloudStorageError('Azure Storage is busy or temporarily unavailable. Try again in a moment.', { code: 'unavailable' });
  }
  return new CloudStorageError(`Azure Storage returned HTTP ${status}. Check the container permissions and CORS settings.`);
}

async function requestHeaders(connection: AzureBlobConnection): Promise<Record<string, string>> {
  return { ...await authorizationHeaders(connection), 'x-ms-version': API_VERSION };
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decodes the five XML entities and numeric references in one pass, so "&amp;lt;" stays "&lt;". */
function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (whole, body: string) => {
    if (body[0] !== '#') return XML_ENTITIES[body];
    const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Reads the first `<tag>`: its decoded text, and whether Azure percent-encoded it (`Encoded="true"`). */
function readTag(xml: string, tag: string): { text: string; encoded: boolean } | null {
  const match = new RegExp(`<${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${tag}>)`).exec(xml);
  if (!match) return null;
  return { text: decodeXml(match[2] ?? ''), encoded: /\bEncoded\s*=\s*["']true["']/.test(match[1] ?? '') };
}

function readName(xml: string): string | null {
  const name = readTag(xml, 'Name');
  if (!name) return null;
  if (!name.encoded) return name.text;
  try {
    return decodeURIComponent(name.text);
  } catch {
    return name.text;
  }
}

const lastSegment = (path: string) => path.replace(/\/$/, '').split('/').pop() ?? path;

/**
 * Reads an Azure "List Blobs" response. The XML is read by hand: Azure sends a flat, regular shape,
 * and a DOM parser isn't available everywhere this runs (workers, tests).
 */
export function parseBlobList(xml: string, prefix = ''): Omit<CloudListing, 'prefix'> {
  const folders: CloudFolder[] = [];
  const files: CloudFile[] = [];

  for (const [, inner] of xml.matchAll(/<BlobPrefix>([\s\S]*?)<\/BlobPrefix>/g)) {
    const path = readName(inner);
    if (path && path !== prefix) folders.push({ kind: 'folder', name: lastSegment(path), path });
  }

  for (const [, inner] of xml.matchAll(/<Blob>([\s\S]*?)<\/Blob>/g)) {
    const path = readName(inner);
    // Tools that make "empty folders" leave a zero-byte blob named like the folder itself.
    if (!path || path === prefix || path.endsWith('/')) continue;
    const props = /<Properties>([\s\S]*?)<\/Properties>/.exec(inner)?.[1] ?? '';
    const modified = Date.parse(readTag(props, 'Last-Modified')?.text ?? '');
    files.push({
      kind: 'file',
      name: lastSegment(path),
      path,
      size: Number(readTag(props, 'Content-Length')?.text) || 0,
      modified: Number.isFinite(modified) ? modified : null,
      contentType: readTag(props, 'Content-Type')?.text ?? '',
    });
  }

  return { folders, files, nextMarker: readTag(xml, 'NextMarker')?.text || null };
}

/**
 * Lists one page of a folder. Azure returns blobs and, with the "/" delimiter, the folders directly
 * below the prefix. The caller pages through `nextMarker`.
 */
export async function listAzureBlobs(connection: AzureBlobConnection, options: ListOptions = {}): Promise<CloudListing> {
  stopIfCancelled(options.signal);
  if (!canListCloudFiles(connection)) {
    throw new CloudStorageError(
      'This connection can\u2019t list files yet. Generate the container SAS with the List permission too, then reconnect.',
      { code: 'no-list-permission' },
    );
  }
  const prefix = options.prefix ?? '';
  const delimiter = options.delimiter === undefined ? '/' : options.delimiter;
  const url = new URL(connection.containerUrl);
  url.searchParams.set('restype', 'container');
  url.searchParams.set('comp', 'list');
  if (prefix) url.searchParams.set('prefix', prefix);
  if (delimiter) url.searchParams.set('delimiter', delimiter);
  if (options.marker) url.searchParams.set('marker', options.marker);
  url.searchParams.set('maxresults', String(options.pageSize ?? LIST_PAGE));

  const response = await request(url, { headers: await requestHeaders(connection), signal: options.signal });
  if (!response.ok) throw transferError(response.status, connection, 'list');
  return { prefix, ...parseBlobList(await response.text(), prefix) };
}

/** Browsers stream the response into a Blob; each finished stretch is folded in so memory stays flat. */
async function streamBlob(connection: AzureBlobConnection, url: URL, options: DownloadOptions): Promise<Blob> {
  const response = await request(url, { headers: await requestHeaders(connection), signal: options.signal });
  if (!response.ok) throw transferError(response.status, connection, 'download');
  const type = response.headers.get('content-type') || options.contentType || 'application/octet-stream';
  const total = Number(response.headers.get('content-length')) || options.size || 0;
  if (!response.body) {
    const whole = await response.blob();
    options.onProgress?.({ received: whole.size, total: whole.size });
    return new Blob([whole], { type });
  }

  const reader = response.body.getReader();
  let saved = new Blob([], { type });
  let queued: Uint8Array<ArrayBuffer>[] = [];
  let queuedBytes = 0;
  let received = 0;
  try {
    for (;;) {
      stopIfCancelled(options.signal);
      const { done, value } = await reader.read();
      if (done) break;
      queued.push(value);
      queuedBytes += value.byteLength;
      received += value.byteLength;
      if (queuedBytes >= FLUSH_BYTES) {
        saved = new Blob([saved, ...queued], { type });
        queued = [];
        queuedBytes = 0;
      }
      options.onProgress?.({ received, total });
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return queued.length ? new Blob([saved, ...queued], { type }) : saved;
}

/**
 * The Android bridge returns a whole response as one base64 string, so a big file is asked for in
 * 4 MiB ranges. A server that ignores the range sends the whole file with a 200, which ends the loop.
 */
async function fetchRanges(connection: AzureBlobConnection, url: URL, options: DownloadOptions): Promise<Blob> {
  const type = options.contentType || 'application/octet-stream';
  let saved = new Blob([], { type });
  let received = 0;
  let total = options.size ?? 0;
  for (;;) {
    stopIfCancelled(options.signal);
    const last = (total > 0 ? Math.min(total, received + DOWNLOAD_CHUNK) : received + DOWNLOAD_CHUNK) - 1;
    const response = await request(url, {
      headers: { ...await requestHeaders(connection), Range: `bytes=${received}-${last}` },
      signal: options.signal,
    });
    // A range starting at or past the end of the file: an empty file, or we already have all of it.
    if (response.status === 416) break;
    if (!response.ok) throw transferError(response.status, connection, 'download');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (response.status === 200) {
      saved = new Blob([bytes], { type });
      options.onProgress?.({ received: bytes.byteLength, total: bytes.byteLength });
      break;
    }
    const size = /\/(\d+)\s*$/.exec(response.headers.get('content-range') ?? '');
    if (size) total = Number(size[1]);
    saved = new Blob([saved, bytes], { type });
    received += bytes.byteLength;
    options.onProgress?.({ received, total });
    if (bytes.byteLength === 0 || (total > 0 ? received >= total : bytes.byteLength < DOWNLOAD_CHUNK)) break;
  }
  return saved;
}

/** Downloads one blob with progress. Cancelling rejects with an `AbortError` and keeps nothing. */
export async function downloadAzureBlob(connection: AzureBlobConnection, name: string, options: DownloadOptions = {}): Promise<Blob> {
  stopIfCancelled(options.signal);
  if (options.size === 0) {
    options.onProgress?.({ received: 0, total: 0 });
    return new Blob([], { type: options.contentType || 'application/octet-stream' });
  }
  const url = blobUrl(connection, name);
  return isNativeApp() ? fetchRanges(connection, url, options) : streamBlob(connection, url, options);
}
