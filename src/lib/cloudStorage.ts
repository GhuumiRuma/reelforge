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

/** Verifies that Azure accepts the current credentials and the container is reachable. */
export async function testCloudConnection(connection: AzureBlobConnection, signal?: AbortSignal): Promise<void> {
  const headers = await authorizationHeaders(connection);
  const response = await request(containerPropertiesUrl(connection), {
    method: 'HEAD',
    headers: { ...headers, 'x-ms-version': '2023-11-03' },
    signal,
  });
  if (!response.ok) throw responseError(response.status, connection);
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
