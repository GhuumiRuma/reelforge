import { parseLibrarySetup, validateSettings, type LibrarySettings } from '../lib/cloudLibrary';
import { CloudStorageError } from '../lib/cloudStorage';
import { isNativeApp } from '../lib/util';

/**
 * Stream Studio's anonymous broker endpoint that names a library's public sign-in details, so ReelForge can connect
 * from the library address alone. It replies with the setup code's JSON (`tenantId`, `clientId`, optionally
 * `version` and `serviceAddress`) or with `{ "setupCode": "streamstudio-cloud-v1:..." }`. Only brokers updated with
 * the setup script's `-Update` (or set up after it) have it, so the full setup code always keeps working.
 */
export const LIBRARY_SETUP_PATH = 'library/setup';
const PREFIX = 'streamstudio-cloud-v1:';
const MAX_REPLY = 16 * 1024;
// One Azure host label: what the setup script's -Name takes.
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const USE_CODE = "In Stream Studio, open Cloud library and use Copy setup code or the QR code under Use this library in ReelForge.";

const stop = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
};
const looksLikeCode = (text: string) => text.includes(PREFIX) || /^\s*(Directory ID|App ID|Library address):/m.test(text);

/** Whether a pasted or scanned text is a whole Stream Studio setup code. */
export function isLibrarySetupCode(text: string): boolean {
  if (!text.includes(PREFIX)) return false;
  try { parseLibrarySetup(text); return true; } catch { return false; }
}

/**
 * The broker root for a typed library address: `https://<name>-broker.azurewebsites.net`, that host without
 * `https://`, any address on it (the path is dropped) or just the library name the setup script was given.
 */
export function libraryAddress(text: string): URL {
  const value = text.trim();
  const invalid = () => new CloudStorageError(`Enter the library address, like https://name-broker.azurewebsites.net, or paste the whole setup code. ${USE_CODE}`);
  if (!value || /\s/.test(value)) throw invalid();
  const candidate = NAME.test(value) ? `https://${/-broker$/i.test(value) ? value : `${value}-broker`}.azurewebsites.net`
    : /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  let url: URL;
  try { url = new URL(candidate); } catch { throw invalid(); }
  if (url.protocol !== 'https:') throw new CloudStorageError('The library address must start with https://.');
  if (url.username || url.password || !url.hostname.includes('.')) throw invalid();
  return new URL(`${url.origin}/`);
}

/**
 * Settings for what was pasted or scanned on the connect screen: a full setup code as before, or a library address
 * looked up through {@link LIBRARY_SETUP_PATH} without signing in. Errors say to use the full code when the broker
 * doesn't have that endpoint yet.
 */
export async function resolveLibrarySetup(text: string, signal?: AbortSignal): Promise<LibrarySettings> {
  if (looksLikeCode(text)) return parseLibrarySetup(text);
  const address = libraryAddress(text);
  stop(signal);
  const url = new URL(LIBRARY_SETUP_PATH, address);
  const init: RequestInit = {
    method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', signal, headers: { Accept: 'application/json' },
  };
  let response: Response;
  try {
    response = isNativeApp() ? await (await import('../lib/native')).nativeFetch(url, init) : await fetch(url, init);
  } catch (error) {
    stop(signal);
    throw new CloudStorageError(`Could not reach ${address.host}. Check the address and your connection, or paste the whole setup code. ${USE_CODE}`, { code: 'network', cause: error });
  }
  stop(signal);
  if (response.status === 404 || response.status === 405) {
    throw new CloudStorageError(`This library can't connect from its address yet. ${USE_CODE} Running Stream Studio's setup script with -Name <name> -Update turns on address-only connect.`, { code: 'not-found' });
  }
  if (!response.ok) {
    throw new CloudStorageError(`The library could not share its setup (${response.status}). Try again, or paste the whole setup code. ${USE_CODE}`, {
      code: response.status >= 500 ? 'unavailable' : undefined,
    });
  }
  const unreadable = () => new CloudStorageError(`This address did not return Stream Studio library setup. Check the address, or paste the whole setup code. ${USE_CODE}`);
  let raw: Record<string, unknown>;
  try {
    const body = await response.text();
    if (body.length > MAX_REPLY) throw unreadable();
    raw = JSON.parse(body);
  } catch {
    stop(signal);
    throw unreadable();
  }
  if (!raw || typeof raw !== 'object') throw unreadable();
  let found: LibrarySettings;
  if (typeof raw.setupCode === 'string') {
    if (!isLibrarySetupCode(raw.setupCode)) throw unreadable();
    found = parseLibrarySetup(raw.setupCode);
  } else {
    if (raw.version !== undefined && raw.version !== 1) {
      throw new CloudStorageError('This library uses a newer setup version. Update ReelForge, or paste a version 1 setup code.');
    }
    if (typeof raw.tenantId !== 'string' || typeof raw.clientId !== 'string'
      || (raw.serviceAddress !== undefined && typeof raw.serviceAddress !== 'string')) throw unreadable();
    found = validateSettings({
      tenantId: raw.tenantId, clientId: raw.clientId, serviceAddress: (raw.serviceAddress as string | undefined) ?? address.toString(),
    });
  }
  // Sign in only where the user pointed: a reply that names another library is not trusted.
  if (new URL(found.serviceAddress).origin !== address.origin) {
    throw new CloudStorageError(`This address named a different library. Paste the whole setup code instead. ${USE_CODE}`);
  }
  return found;
}
