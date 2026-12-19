/** Public connection setup that can cross installs without carrying credentials or trusting a server. */
export const MICROSOFT_SETTINGS_KEY = 'rf-microsoft-storage-settings';
export const LIBRARY_SETTINGS_KEY = 'rf-shared-library';
export const LIBRARY_TRUST_KEY = 'rf-shared-library-trust-v1';
export const CLOUD_BROWSE_SOURCE_KEY = 'rf-cloud-browse-source';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AZURE_SUFFIXES = ['.blob.core.windows.net', '.blob.core.usgovcloudapi.net', '.blob.core.chinacloudapi.cn', '.blob.core.cloudapi.de'];

export interface PortableMicrosoftSettings {
  tenantId: string;
  clientId: string;
  containerUrl: string;
  staySignedIn: boolean;
}

export interface PortableLibrarySettings {
  tenantId: string;
  clientId: string;
  serviceAddress: string;
  staySignedIn: boolean;
}

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const guid = (value: unknown): value is string => typeof value === 'string' && GUID.test(value);

function address(value: unknown, azure: boolean): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    if (azure) {
      const suffix = AZURE_SUFFIXES.find((item) => url.hostname.toLowerCase().endsWith(item));
      if (!suffix || url.pathname.split('/').filter(Boolean).length !== 1) return null;
    } else {
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/`;
    }
    return url.toString();
  } catch {
    return null;
  }
}

/** An older direct connection could leave its tenant empty so Azure discovered it at sign-in. */
export function portableMicrosoftSettings(value: unknown): PortableMicrosoftSettings | null {
  if (!object(value) || (value.tenantId !== undefined && value.tenantId !== '' && !guid(value.tenantId)) || !guid(value.clientId)) return null;
  const containerUrl = address(value.containerUrl, true);
  return containerUrl ? { tenantId: typeof value.tenantId === 'string' ? value.tenantId : '', clientId: value.clientId, containerUrl, staySignedIn: value.staySignedIn === true } : null;
}

export function portableLibrarySettings(value: unknown): PortableLibrarySettings | null {
  if (!object(value) || !guid(value.tenantId) || !guid(value.clientId)) return null;
  const serviceAddress = address(value.serviceAddress, false);
  return serviceAddress ? { tenantId: value.tenantId, clientId: value.clientId, serviceAddress, staySignedIn: value.staySignedIn === true } : null;
}

/** Sanitizes known setup keys and never promotes a SAS, token or a server trust decision into a backup. */
export function portableSetting(key: string, value: string): string | null {
  if (key === CLOUD_BROWSE_SOURCE_KEY) return value === 'direct' || value === 'library' ? value : null;
  if (key !== MICROSOFT_SETTINGS_KEY && key !== LIBRARY_SETTINGS_KEY) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    const settings = key === MICROSOFT_SETTINGS_KEY ? portableMicrosoftSettings(parsed) : portableLibrarySettings(parsed);
    return settings ? JSON.stringify(settings) : null;
  } catch {
    return null;
  }
}
