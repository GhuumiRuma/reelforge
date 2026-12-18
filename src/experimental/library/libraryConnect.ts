import { throwIfAborted } from '../../lib/shared/abort';
import { parseLibrarySetup, validateSettings, type LibrarySettings } from '../../lib/cloud/storage/cloudLibrary';
import { CloudStorageError } from '../../lib/cloud/storage/cloudStorage';
import { isNativeApp } from '../../lib/shared/util';

/**
 * Stream Studio's anonymous broker endpoint that names a library's Microsoft sign-in, so Reelly? can connect from
 * the library address alone. It answers `{"version":1,"tenantId":"<guid>","clientId":"<guid>"}` and may add fields
 * later. Only brokers set up or updated (`-Update`) with Stream Studio's latest setup script have it, so the full
 * setup code always keeps working.
 */
export const LIBRARY_SETUP_PATH = 'library/connection';
const PREFIX = 'streamstudio-cloud-v1:';
const MAX_REPLY = 4 * 1024;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_READY = 'This library needs its latest update. Run the Azure setup again with -Update, or paste the whole setup code from Stream Studio.';

const looksLikeCode = (text: string) => text.includes(PREFIX) || /^\s*(Directory ID|App ID|Library address):/m.test(text);

/** Whether a pasted or scanned text is a whole Stream Studio setup code. */
export function isLibrarySetupCode(text: string): boolean {
  if (!text.includes(PREFIX)) return false;
  try { parseLibrarySetup(text); return true; } catch { return false; }
}

/** A typed library address, by Stream Studio's rule: trimmed, HTTPS, and nothing after the name. */
export function libraryAddress(text: string): URL {
  const value = text.trim();
  const invalid = () => new CloudStorageError('Enter the library address, like https://name-broker.azurewebsites.net, or paste the whole setup code from Stream Studio.');
  if (!value || value.length > 2048 || /\s/.test(value)) throw invalid();
  let url: URL;
  try { url = new URL(value); } catch { throw invalid(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new CloudStorageError('The library address should start with https:// and have nothing after the name.');
  }
  // The same trailing slash validateSettings gives, so `library/connection` resolves below the library address.
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/`;
  return url;
}

async function readSmall(response: Response): Promise<string | null> {
  if (Number(response.headers.get('content-length')) > MAX_REPLY) {
    void response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) {
    return '';
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_REPLY) { void reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder().decode(bytes);
}

/**
 * Settings for what was pasted or scanned on the connect screen: a full setup code as before, or a library address
 * looked up anonymously through {@link LIBRARY_SETUP_PATH}. The address the user typed is kept; only the IDs come from
 * the reply, which gives the same settings as that library's setup code.
 */
export async function resolveLibrarySetup(text: string, signal?: AbortSignal): Promise<LibrarySettings> {
  if (looksLikeCode(text)) return parseLibrarySetup(text);
  const address = libraryAddress(text);
  throwIfAborted(signal);
  const unreachable = (cause?: unknown) => new CloudStorageError(
    `Couldn't reach the library at ${address.host}. Check the address and your connection, or paste the whole setup code from Stream Studio.`,
    { code: 'network', cause },
  );
  const notALibrary = () => new CloudStorageError("That address didn't answer like a library. Check it, or paste the whole setup code from Stream Studio.");
  const init: RequestInit = {
    method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', signal, headers: { Accept: 'application/json' },
  };
  let response: Response;
  try {
    const url = new URL(LIBRARY_SETUP_PATH, address);
    response = isNativeApp()
      ? await (await import('../../lib/platform/native')).nativeFetchLimited(url, init, MAX_REPLY)
      : await fetch(url, init);
  } catch (error) {
    throwIfAborted(signal);
    throw unreachable(error);
  }
  throwIfAborted(signal);
  if (response.status === 404) throw new CloudStorageError(NOT_READY, { code: 'not-found' });
  if (!response.ok) throw unreachable();
  let body: string | null;
  try { body = await readSmall(response); }
  catch (error) { throwIfAborted(signal); throw unreachable(error); }
  throwIfAborted(signal);
  if (body === null) throw notALibrary();
  let raw: { version?: unknown; tenantId?: unknown; clientId?: unknown } | null;
  try { raw = JSON.parse(body); } catch { throw notALibrary(); }
  if (!raw || typeof raw !== 'object') throw notALibrary();
  if (raw.version !== 1) throw new CloudStorageError(NOT_READY);
  const tenantId = typeof raw.tenantId === 'string' ? raw.tenantId.trim() : '';
  const clientId = typeof raw.clientId === 'string' ? raw.clientId.trim() : '';
  if (!GUID.test(tenantId) || !GUID.test(clientId)) throw notALibrary();
  return validateSettings({ tenantId, clientId, serviceAddress: text.trim() });
}
