import { isNativeApp } from './util';

export const CLOUD_STORAGE_KEY = 'rf-cloud-storage';

const AZURE_BLOB_SUFFIXES = [
  '.blob.core.windows.net',
  '.blob.core.usgovcloudapi.net',
  '.blob.core.chinacloudapi.cn',
  '.blob.core.cloudapi.de',
];
const BLOCK_BYTES = 3 * 1024 * 1024;
const MAX_BLOCKS = 50_000;

export interface AzureBlobConnection {
  provider: 'azure-blob';
  containerUrl: string;
  account: string;
  container: string;
  connectedAt: number;
  expiresAt: number;
  remembered: boolean;
}

interface StoredConnection {
  version: 1;
  connection: AzureBlobConnection;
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

export class CloudStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CloudStorageError';
  }
}

/** Stops work at a cancellation boundary without relying on a concrete DOMException realm. */
function stopIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
}

/**
 * Validates a container-level Azure SAS URL and extracts only display-safe
 * account/container metadata. The signed URL itself remains an authentication
 * credential and is never logged or added to backups.
 */
export function parseAzureContainerUrl(raw: string, now = Date.now()): AzureBlobConnection {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new CloudStorageError('Paste a complete Azure Blob container SAS URL.');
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
    throw new CloudStorageError('The SAS URL must point to one container, not the whole account or a blob.');
  }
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

  const suffix = AZURE_BLOB_SUFFIXES.find((value) => host.endsWith(value))!;
  let container: string;
  try {
    container = decodeURIComponent(parts[0]);
  } catch {
    throw new CloudStorageError('The container name in this URL is not valid.');
  }
  return {
    provider: 'azure-blob',
    containerUrl: url.toString(),
    account: host.slice(0, -suffix.length),
    container,
    connectedAt: now,
    expiresAt: expires,
    remembered: false,
  };
}

/** Reads a remembered or session connection, discarding invalid and expired credentials. */
export function readCloudConnection(now = Date.now()): AzureBlobConnection | null {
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
export function saveCloudConnection(connection: AzureBlobConnection, remember: boolean): AzureBlobConnection {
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
export function disconnectCloudStorage(): void {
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

function responseError(status: number): CloudStorageError {
  if (status === 401 || status === 403) {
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
        `The browser blocked the Azure request. Add ${window.location.origin} to this container's CORS origins with GET, HEAD, PUT and OPTIONS allowed, and allow all headers.`,
        { cause: e },
      );
    }
    throw new CloudStorageError('Could not reach Azure Blob Storage. Check the connection and try again.', { cause: e });
  }
}

function containerPropertiesUrl(connection: AzureBlobConnection): URL {
  const url = new URL(connection.containerUrl);
  url.searchParams.set('restype', 'container');
  return url;
}

/** Verifies that Azure accepts the SAS and the container is reachable. */
export async function testCloudConnection(connection: AzureBlobConnection, signal?: AbortSignal): Promise<void> {
  const response = await request(containerPropertiesUrl(connection), {
    method: 'HEAD',
    headers: { 'x-ms-version': '2023-11-03' },
    signal,
  });
  if (!response.ok) throw responseError(response.status);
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

async function putBlock(url: URL, chunk: Blob, signal?: AbortSignal): Promise<void> {
  stopIfCancelled(signal);
  const headers = { 'Content-Type': chunk.type || 'application/octet-stream', 'x-ms-version': '2023-11-03' };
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
  if (!response.ok) throw responseError(response.status);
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
    await putBlock(blockUrl, chunk, options.signal);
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
      'Content-Type': 'application/xml',
      'x-ms-blob-content-type': blob.type || 'application/octet-stream',
      'x-ms-version': '2023-11-03',
    },
    body,
    signal: options.signal,
  });
  if (!response.ok) throw responseError(response.status);
  return { blobName: name, size: blob.size };
}
